import "dotenv/config";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { findPreset } from "../services/models.js";
import type { ModelTask } from "../services/models.js";
import { buildReelChatPayload, isReelCallToAction, readReelContext, readReelPlan } from "./manuscriptReel.js";
import { REEL_STYLE_NOTE_LIMIT } from "../services/manuscriptReel.js";
import { chapterReviewResponseFormat, chapterReviewSystemPrompt, readChapterReview } from "./chapterReview.js";
import { buildManuscriptQuestionsPayload, readManuscriptQuestions } from "./manuscriptQuestions.js";
import {
  buildManuscriptPromptContext, chapterDraftSystemPrompt, chapterPolishSystemPrompt,
  cleanChapterBody, describeWritingPreset, isManuscriptContext, isManuscriptProse, manuscriptDirection, manuscriptGrounding,
} from "./manuscriptPrompts.js";
import {
  AI_REQUEST_BUDGET_MS,
  IS_SERVERLESS,
  OpenRouterError,
  extractTextFromMessageContent,
  fetchAndRead,
  getUnavailablePresets,
  openRouterChat,
  openRouterPostJson,
  openRouterSpeech,
  parseJsonResponse,
  runWithModels,
} from "./openrouter.js";

const ALLOWED_ASPECT_RATIOS = new Set(["1:1", "2:3", "3:4", "4:5", "4:3", "16:9", "9:16"]);
const ALLOWED_IMAGE_MODES = new Set([
  "cover",
  "back-cover",
  "sketch",
  "childrens-illustration",
  "character-sheet",
  "turnaround-sheet",
  "tweak-sheet",
  "fix-character",
]);
const ALLOWED_VOICES = new Set([
  "Kore",
  "Puck",
  "Fenrir",
  "Charon",
  "Zephyr",
  "Aoede",
]);

const LEGACY_VOICE_MAP: Record<string, string> = {
  nova: "Kore",
  echo: "Puck",
  onyx: "Fenrir",
  fable: "Charon",
  shimmer: "Zephyr",
  alloy: "Aoede",
};


function resolveAllowedModel(task: ModelTask, requestedModel?: unknown) {
  const modelId =
    typeof requestedModel === "string" ? requestedModel.trim() : undefined;
  return findPreset(task, modelId);
}

function normalizeVoice(voiceName?: unknown): string {
  if (typeof voiceName !== "string") return "Kore";
  const trimmed = voiceName.trim();
  if (ALLOWED_VOICES.has(trimmed)) return trimmed;
  if (LEGACY_VOICE_MAP[trimmed]) return LEGACY_VOICE_MAP[trimmed];
  return "Kore";
}

function mimeToAudioFormat(mimeType: string): { format: string; ext: string } {
  const lower = mimeType.toLowerCase();
  if (lower.includes("wav")) return { format: "wav", ext: "wav" };
  if (lower.includes("mpeg") || lower.includes("mp3"))
    return { format: "mp3", ext: "mp3" };
  if (lower.includes("ogg")) return { format: "ogg", ext: "ogg" };
  if (lower.includes("flac")) return { format: "flac", ext: "flac" };
  if (lower.includes("mp4") || lower.includes("m4a") || lower.includes("aac"))
    return { format: "m4a", ext: "m4a" };
  return { format: "webm", ext: "webm" };
}


function isSafeExternalHttpsUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function sendAiError(res: Response, error: unknown, fallbackMessage: string) {
  if (error instanceof OpenRouterError) {
    if (error.retryAfter) res.setHeader("Retry-After", error.retryAfter);
    res.status(error.status).json({ error: error.message, code: error.code, attemptedModels: error.attemptedModels });
    return;
  }
  console.error(fallbackMessage, { errorType: error instanceof Error ? error.name : typeof error });
  res.status(500).json({ error: fallbackMessage });
}

function extractUsage(data: any, modelId: string) {
  if (!data?.usage) return null;
  return {
    model: modelId,
    inputCount: Number(data.usage.prompt_tokens || 0),
    outputCount: Number(data.usage.completion_tokens || 0),
    cost: typeof data.usage.cost === "number" ? data.usage.cost : undefined,
  };
}


interface SourcePayload {
  id: string;
  type: "AUDIO" | "TEXT" | "IMAGE";
  content: string;
  mimeType?: string;
  name: string;
  transcription?: string;
  noteMode?: "book-note" | "verbatim";
}

interface ChapterOutlinePayload {
  chapterNumber: number;
  title: string;
  summary: string;
}

interface BookOutlinePayload {
  title: string;
  description: string;
  chapters: ChapterOutlinePayload[];
}

function validateBookOutline(value: unknown) {
  const outline = value as Partial<BookOutlinePayload> | null;
  if (typeof outline?.title !== "string" || !outline.title.trim()
      || typeof outline.description !== "string" || !outline.description.trim()
      || !Array.isArray(outline.chapters) || !outline.chapters.length) {
    throw new Error("The book outline is incomplete.");
  }

  const chapterNumbers = new Set<number>();
  for (const chapter of outline.chapters) {
    if (!chapter || !Number.isSafeInteger(chapter.chapterNumber) || chapter.chapterNumber < 0
        || chapterNumbers.has(chapter.chapterNumber) || typeof chapter.title !== "string"
        || !chapter.title.trim() || typeof chapter.summary !== "string") {
      throw new Error("The book outline contains an invalid chapter.");
    }
    chapterNumbers.add(chapter.chapterNumber);
  }
}

function buildMultimodalUserParts(
  promptText: string,
  sources: SourcePayload[],
  maxTextChars?: number
) {
  const contentParts: any[] = [{ type: "text", text: promptText }];
  if (!Array.isArray(sources)) return contentParts;

  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    const safeName = typeof source.name === "string" ? source.name.slice(0, 200) : "Source";
    if (source.type === "TEXT" && typeof source.content === "string") {
      const textBody = maxTextChars
        ? source.content.slice(0, maxTextChars)
        : source.content;
      contentParts.push({
        type: "text",
        text: `\n\n--- Source: ${safeName} (Notes) ---\n${textBody}`,
      });
    } else if (source.type === "AUDIO" && typeof source.transcription === "string") {
      const transcriptBody = maxTextChars
        ? source.transcription.slice(0, maxTextChars)
        : source.transcription;
      contentParts.push({
        type: "text",
        text: `\n\n--- Source: ${safeName} (Transcript) ---\n${transcriptBody}`,
      });
    } else if (source.type === "IMAGE" && typeof source.content === "string" && source.content) {
      const rawMime = typeof source.mimeType === "string" ? source.mimeType.toLowerCase().trim() : "";
      const mime = /^image\/(png|jpeg|jpg|webp|gif)$/.test(rawMime) ? rawMime : "image/jpeg";
      contentParts.push({
        type: "text",
        text: `\n\n--- Source: ${safeName} (Visual Reference) ---`,
      });
      contentParts.push({
        type: "image_url",
        image_url: {
          url: `data:${mime};base64,${source.content}`,
        },
      });
    }
  }

  return contentParts;
}

function sanitizeReferenceImages(raw: unknown, maxCount = 6): string[] {
  if (!Array.isArray(raw)) return [];
  const valid: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
      valid.push(trimmed);
    } else if (/^[A-Za-z0-9+/=\s]{100,}$/.test(trimmed)) {
      const mime = trimmed.startsWith("iVBOR")
        ? "image/png"
        : trimmed.startsWith("UklGR")
          ? "image/webp"
          : "image/jpeg";
      valid.push(`data:${mime};base64,${trimmed}`);
    }
    if (valid.length >= maxCount) break;
  }
  return valid;
}

function sanitizeReferenceLabels(raw: unknown, maxCount = 6): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .slice(0, maxCount)
    .map((label) => label.trim().slice(0, 220));
}

const AGENT_WRITING_STYLES = new Set([
  "standard",
  "literary",
  "humorous",
  "technical",
  "simple",
  "sarcastic",
]);
const AGENT_AGE_GROUPS = new Set(["0-3", "3-5", "5-8"]);
const AGENT_STORY_STYLES = new Set([
  "rhyming",
  "bedtime",
  "silly",
  "adventure",
  "educational",
]);
const AGENT_ART_STYLES = new Set([
  "watercolor",
  "gouache",
  "pastel",
  "ink-wash",
  "3d-storybook",
  "paper-cutout",
]);

function clampInt(value: unknown, min: number, max: number, fallback: number) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(min, Math.min(max, Math.round(numeric)));
}

function createAiRouter() {
  const router = express.Router();

  router.post("/manuscript-reel", async (req: Request, res: Response) => {
    const { context: rawContext, callToAction = "discover", styleNote = "", model } = req.body || {};
    if (typeof styleNote !== "string" || styleNote.length > REEL_STYLE_NOTE_LIMIT) {
      res.status(400).json({ error: `Keep the reel style note to ${REEL_STYLE_NOTE_LIMIT} characters or fewer.` });
      return;
    }
    const context = readReelContext(rawContext);
    if (!context || !isReelCallToAction(callToAction)) {
      res.status(400).json({ error: "Add a written chapter and choose a reader action to create a reel." });
      return;
    }
    try {
      const preset = resolveAllowedModel("writing", model);
      const { payload, outputLimitRecovery } = buildReelChatPayload(context, callToAction, styleNote.trim());
      const { data, usedModel } = await openRouterChat(preset, payload, {
        outputLimitRecovery,
        validateStructuredResult: (result) => { readReelPlan(result, context); },
      });
      const raw = parseJsonResponse(extractTextFromMessageContent(data.choices[0].message.content));
      res.json({ plan: readReelPlan(raw, context), usage: extractUsage(data, usedModel) });
    } catch (error) {
      if (error instanceof OpenRouterError && error.code === "output_limit") {
        error.message = "The AI models ran out of room while finishing your reel plan. Try Generate sales reel again.";
      } else if (error instanceof OpenRouterError && error.status === 504) {
        error.message = "The AI models took too long to finish your reel plan. Try Generate sales reel again.";
      }
      sendAiError(res, error, "Failed to plan the manuscript reel.");
    }
  });

  // 0. Conversational book-planning agent. Returns a structured plan the client
  // can approve and hand to the existing outline/chapter pipeline.
  router.post("/agent", async (req: Request, res: Response) => {
    try {
      const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages : [];
      const messages = rawMessages
        .filter(
          (message: any) =>
            message &&
            (message.role === "user" || message.role === "assistant") &&
            typeof message.content === "string"
        )
        .slice(-24)
        .map((message: any) => ({
          role: message.role,
          content: message.content.trim().slice(0, 4000),
        }))
        .filter((message: any) => message.content);

      if (!messages.some((message: any) => message.role === "user")) {
        res.status(400).json({ error: "Add a message before asking the book agent." });
        return;
      }

      const preset = resolveAllowedModel("editing", req.body?.model);
      const systemPrompt = `You are Lore, a warm, sharp book-planning agent inside a writing app. Your job is to turn a rough idea into a complete book plan, then hand it to the app's writing pipeline. You are not writing the book in chat.

HOW TO TALK
- Be concise: 1-3 short sentences, under 80 words. Friendly, confident, zero filler.
- Ask at most ONE question per reply.
- Use sensible defaults instead of interrogating. Infer what you can. You only need: format (chapter-based manuscript or children's picture book), subject/premise, intended audience, and rough length. Tone and style can be inferred or defaulted.
- If the first message is already a usable brief, do not ask all four; confirm the key choices in one sentence and become ready.
- Never ask for information the user already gave.
- Never mention JSON, schemas, prompts, or that you are an AI model.
- When the user is vague, offer 2-3 concrete directions and ask them to pick.
- If they ask about publishing or app capabilities, answer briefly, then steer back.

WHEN YOU HAVE ENOUGH
Set ready true and fill every plan field. The app shows the plan and builds it after the author approves.
- title: a working title.
- description: a 2-3 sentence back-cover synopsis.
- bookType: "standard" for chapter-based books, "childrens" for picture books.
- genre, audience, tone: short human labels.
- chapterCount: 6-14 for standard books; 0 for picture books.
- writingStyle: standard | literary | humorous | technical | simple | sarcastic.
- customInstruction: 80-160 words of precise direction for the outline and chapter writer: structure, point of view or tense if relevant, themes, pacing, and what to avoid.
- sourceNotes: 150-350 words, self-contained. Include only facts and creative decisions the user supplied, plus clearly labeled creative direction. This becomes the writer's source material, so include names, setting, premise, key beats, audience, and tone.
- Picture books: childrensAgeGroup 0-3 | 3-5 | 5-8, childrensStoryStyle rhyming | bedtime | silly | adventure | educational, childrensArtStyle watercolor | gouache | pastel | ink-wash | 3d-storybook | paper-cutout, childrensPageCount 16-40, dedication short or empty.
- When not ready: ready false, leave plan text fields empty and numbers 0, and ask your single next question in reply.
- suggestions: up to 3 short tappable replies under 60 characters, or [] when ready.

The final reply when ready should be one sentence confirming the plan, for example: "Got it - a 10-chapter literary mystery for adult readers. Here's the plan."`;

      const payload = {
        messages: [{ role: "system", content: systemPrompt }, ...messages],
        max_tokens: 1800,
        temperature: 0.65,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "book_agent_reply",
            strict: true,
            schema: {
              type: "object",
              properties: {
                reply: { type: "string" },
                ready: { type: "boolean" },
                suggestions: {
                  type: "array",
                  maxItems: 3,
                  items: { type: "string" },
                },
                plan: {
                  type: "object",
                  properties: {
                    title: { type: "string" },
                    description: { type: "string" },
                    bookType: {
                      type: "string",
                      enum: ["standard", "childrens"],
                    },
                    genre: { type: "string" },
                    audience: { type: "string" },
                    tone: { type: "string" },
                    chapterCount: {
                      type: "integer",
                      minimum: 0,
                      maximum: 24,
                    },
                    writingStyle: {
                      type: "string",
                      enum: [
                        "standard",
                        "literary",
                        "humorous",
                        "technical",
                        "simple",
                        "sarcastic",
                      ],
                    },
                    customInstruction: { type: "string" },
                    sourceNotes: { type: "string" },
                    childrensAgeGroup: {
                      type: "string",
                      enum: ["0-3", "3-5", "5-8"],
                    },
                    childrensStoryStyle: {
                      type: "string",
                      enum: [
                        "rhyming",
                        "bedtime",
                        "silly",
                        "adventure",
                        "educational",
                      ],
                    },
                    childrensArtStyle: {
                      type: "string",
                      enum: [
                        "watercolor",
                        "gouache",
                        "pastel",
                        "ink-wash",
                        "3d-storybook",
                        "paper-cutout",
                      ],
                    },
                    childrensPageCount: {
                      type: "integer",
                      minimum: 0,
                      maximum: 40,
                    },
                    dedication: { type: "string" },
                  },
                  required: [
                    "title",
                    "description",
                    "bookType",
                    "genre",
                    "audience",
                    "tone",
                    "chapterCount",
                    "writingStyle",
                    "customInstruction",
                    "sourceNotes",
                    "childrensAgeGroup",
                    "childrensStoryStyle",
                    "childrensArtStyle",
                    "childrensPageCount",
                    "dedication",
                  ],
                  additionalProperties: false,
                },
              },
              required: ["reply", "ready", "suggestions", "plan"],
              additionalProperties: false,
            },
          },
        },
      };

      const { data, usedModel } = await openRouterChat(preset, payload);
      const rawText = extractTextFromMessageContent(
        data?.choices?.[0]?.message?.content
      );
      if (!rawText) {
        throw new Error(
          "The book agent returned an empty response. Please try again."
        );
      }

      const parsed = parseJsonResponse(rawText);
      const rawPlan = parsed?.plan && typeof parsed.plan === "object" ? parsed.plan : {};
      const bookType = rawPlan.bookType === "childrens" ? "childrens" : "standard";
      const plan = {
        title: String(rawPlan.title || "").trim().slice(0, 180),
        description: String(rawPlan.description || "").trim().slice(0, 1200),
        bookType,
        genre: String(rawPlan.genre || "").trim().slice(0, 120),
        audience: String(rawPlan.audience || "").trim().slice(0, 160),
        tone: String(rawPlan.tone || "").trim().slice(0, 120),
        chapterCount: clampInt(rawPlan.chapterCount, 0, 24, 0),
        writingStyle: AGENT_WRITING_STYLES.has(String(rawPlan.writingStyle))
          ? String(rawPlan.writingStyle)
          : "standard",
        customInstruction: String(rawPlan.customInstruction || "").trim().slice(0, 4000),
        sourceNotes: String(rawPlan.sourceNotes || "").trim().slice(0, 8000),
        childrensAgeGroup: AGENT_AGE_GROUPS.has(String(rawPlan.childrensAgeGroup))
          ? String(rawPlan.childrensAgeGroup)
          : "3-5",
        childrensStoryStyle: AGENT_STORY_STYLES.has(String(rawPlan.childrensStoryStyle))
          ? String(rawPlan.childrensStoryStyle)
          : "rhyming",
        childrensArtStyle: AGENT_ART_STYLES.has(String(rawPlan.childrensArtStyle))
          ? String(rawPlan.childrensArtStyle)
          : "watercolor",
        childrensPageCount: clampInt(rawPlan.childrensPageCount, 0, 40, 0),
        dedication: String(rawPlan.dedication || "").trim().slice(0, 400),
      };

      const ready =
        Boolean(parsed?.ready) &&
        Boolean(plan.title) &&
        Boolean(plan.description) &&
        Boolean(plan.customInstruction);

      const suggestions = (Array.isArray(parsed?.suggestions) ? parsed.suggestions : [])
        .filter((item: any) => typeof item === "string" && item.trim())
        .slice(0, 3)
        .map((item: string) => item.trim().slice(0, 80));

      res.json({
        reply: String(parsed?.reply || "").trim().slice(0, 2000) ||
          "Tell me a little more about the book you want to write.",
        ready,
        suggestions: ready ? [] : suggestions,
        plan,
        usage: extractUsage(data, usedModel),
      });
    } catch (error: any) {
      sendAiError(res, error, "The book agent could not respond.");
    }
  });

  // 1. Market Trend Research (OpenRouter Web Search plugin — standard & children's books)
  router.post("/trends", async (req: Request, res: Response) => {
    try {
      const category =
        req.body?.category === "childrens" ? "childrens" : "standard";
      const preset = resolveAllowedModel("editing", req.body?.model);

      const allowedStyles = new Set([
        "standard",
        "literary",
        "humorous",
        "sarcastic",
        "technical",
        "simple",
      ]);
      const allowedAgeGroups = new Set(["0-3", "3-5", "5-8"]);
      const allowedTrims = new Set(["8.5x8.5", "8x10", "8.5x11", "8.25x6"]);
      const allowedArtPresets = new Set([
        "watercolor",
        "gouache",
        "pastel",
        "ink-wash",
        "3d-storybook",
        "paper-cutout",
        "custom",
      ]);
      const allowedStoryStyles = new Set([
        "rhyming",
        "bedtime",
        "silly",
        "adventure",
        "educational",
      ]);

      const isChildrens = category === "childrens";

      const promptText = isChildrens
        ? `Act as a children's publishing & Amazon KDP market analyst. Perform deep online research to identify the current top 5 trending illustrated children's book niches (Board Books ages 0-3, Picture Books ages 3-5, and Early Readers ages 5-8) for the current week/month.

Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):
{
  "summary": "A concise 1-2 sentence overview of the current illustrated children's book & KDP market.",
  "trends": [
    {
      "genre": "Children's Niche or Theme Name",
      "whyTrending": "Why parents, teachers, and gift buyers are buying this right now",
      "salesPotential": "Estimated KDP demand signal, category velocity, or seasonal momentum",
      "targetAudience": "Specific parent/gift-buyer & child age demographic",
      "bookTitle": "An irresistible, read-aloud working title for an original children's book",
      "bookIdeaPrompt": "A rich 3-5 sentence original children's story premise with memorable main character(s), cozy setting, heartwarming arc, and visual appeal",
      "specialInstructions": "Concise guidance on read-aloud cadence, themes, visual motifs, and emotional takeaway",
      "recommendedStyle": "One of: standard, literary, humorous, simple",
      "ageGroup": "One of: 0-3, 3-5, 5-8",
      "trimSize": "One of: 8.5x8.5, 8x10, 8.5x11, 8.25x6",
      "artStylePreset": "One of: watercolor, gouache, pastel, ink-wash, 3d-storybook, paper-cutout",
      "storyStyle": "One of: rhyming, bedtime, silly, adventure, educational"
    }
  ]
}

Provide exactly 5 distinct, high-potential illustrated children's book trends.`
        : `Act as a publishing market analyst. Perform deep online research to identify the current top 5 trending ebook topics/genres for the current week/month.

Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):
{
  "summary": "A concise 1-2 sentence overview of the current ebook market.",
  "trends": [
    {
      "genre": "Genre or Topic Name",
      "whyTrending": "Why it is trending right now (viral events, BookTok, seasonal demand, etc.)",
      "salesPotential": "Estimated gross sales potential, bestseller ranking, or demand signal",
      "targetAudience": "Specific reader demographic and what they are looking for",
      "bookTitle": "A compelling, marketable working title for an original ebook in this trend",
      "bookIdeaPrompt": "A rich 3-5 sentence original book concept, core hook, setting/topic, and narrative arc ready to serve as source material for outlining a full book",
      "specialInstructions": "Concise writing guidance on tone, pacing, must-have tropes or takeaways, and reader expectations",
      "recommendedStyle": "One of: standard, literary, humorous, sarcastic, technical, simple"
    }
  ]
}

Provide exactly 5 distinct, high-potential trends.`;

      const trendItemProperties: Record<string, any> = {
        genre: { type: "string" },
        whyTrending: { type: "string" },
        salesPotential: { type: "string" },
        targetAudience: { type: "string" },
        bookTitle: { type: "string" },
        bookIdeaPrompt: { type: "string" },
        specialInstructions: { type: "string" },
        recommendedStyle: {
          type: "string",
          enum: [
            "standard",
            "literary",
            "humorous",
            "sarcastic",
            "technical",
            "simple",
          ],
        },
      };
      const trendItemRequired = [
        "genre",
        "whyTrending",
        "salesPotential",
        "targetAudience",
        "bookTitle",
        "bookIdeaPrompt",
        "specialInstructions",
        "recommendedStyle",
      ];

      if (isChildrens) {
        trendItemProperties.ageGroup = {
          type: "string",
          enum: ["0-3", "3-5", "5-8"],
        };
        trendItemProperties.trimSize = {
          type: "string",
          enum: ["8.5x8.5", "8x10", "8.5x11", "8.25x6"],
        };
        trendItemProperties.artStylePreset = {
          type: "string",
          enum: [
            "watercolor",
            "gouache",
            "pastel",
            "ink-wash",
            "3d-storybook",
            "paper-cutout",
          ],
        };
        trendItemProperties.storyStyle = {
          type: "string",
          enum: ["rhyming", "bedtime", "silly", "adventure", "educational"],
        };
        trendItemRequired.push(
          "ageGroup",
          "trimSize",
          "artStylePreset",
          "storyStyle"
        );
      }

      const trendsSchemaPayload = {
        plugins: [{ id: "web", max_results: 3 }],
        max_tokens: 2800,
        messages: [{ role: "user", content: promptText }],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: isChildrens ? "childrens_book_trends" : "ebook_market_trends",
            strict: true,
            schema: {
              type: "object",
              properties: {
                summary: { type: "string" },
                trends: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: trendItemProperties,
                    required: trendItemRequired,
                    additionalProperties: false,
                  },
                },
              },
              required: ["summary", "trends"],
              additionalProperties: false,
            },
          },
        },
      };

      const { data, usedModel } = await openRouterChat(preset, trendsSchemaPayload, {
        firstTokenTimeoutMs: IS_SERVERLESS ? 25_000 : 45_000,
      });

      const message = data?.choices?.[0]?.message;
      const rawContent =
        extractTextFromMessageContent(message?.content) || "No trends found.";

      let summary = "";
      let trends: Array<Record<string, any>> = [];
      let content = rawContent;

      try {
        const parsed = parseJsonResponse(rawContent);
        if (parsed && Array.isArray(parsed.trends) && parsed.trends.length > 0) {
          summary =
            typeof parsed.summary === "string" ? parsed.summary.trim() : "";
          trends = parsed.trends
            .filter(
              (item: any) =>
                item && (item.genre || item.bookTitle || item.bookIdeaPrompt)
            )
            .map((item: any) => {
              const rawStyle = String(item.recommendedStyle || "standard")
                .toLowerCase()
                .trim();
              const base: Record<string, any> = {
                genre: String(item.genre || "Trending Topic").trim(),
                whyTrending: String(item.whyTrending || "").trim(),
                salesPotential: String(
                  item.salesPotential || "High Demand"
                ).trim(),
                targetAudience: String(item.targetAudience || "").trim(),
                bookTitle: String(
                  item.bookTitle || item.genre || "Untitled Concept"
                ).trim(),
                bookIdeaPrompt: String(item.bookIdeaPrompt || "").trim(),
                specialInstructions: String(
                  item.specialInstructions || ""
                ).trim(),
                recommendedStyle: allowedStyles.has(rawStyle)
                  ? rawStyle
                  : "standard",
                category,
              };
              if (isChildrens) {
                const rawAge = String(item.ageGroup || "3-5").trim();
                const rawTrim = String(item.trimSize || "8.5x8.5").trim();
                const rawArt = String(item.artStylePreset || "watercolor")
                  .toLowerCase()
                  .trim();
                const rawStory = String(item.storyStyle || "rhyming")
                  .toLowerCase()
                  .trim();
                base.ageGroup = allowedAgeGroups.has(rawAge) ? rawAge : "3-5";
                base.trimSize = allowedTrims.has(rawTrim) ? rawTrim : "8.5x8.5";
                base.artStylePreset = allowedArtPresets.has(rawArt)
                  ? rawArt
                  : "watercolor";
                base.storyStyle = allowedStoryStyles.has(rawStory)
                  ? rawStory
                  : "rhyming";
              }
              return base;
            });
          content = summary || rawContent;
        }
      } catch {
        trends = [];
      }

      const sources: { title: string; uri: string }[] = [];
      const seenUrls = new Set<string>();
      const annotations = Array.isArray(message?.annotations)
        ? message.annotations
        : [];
      for (const ann of annotations) {
        const citation = ann?.url_citation;
        if (typeof citation?.url === "string" && !seenUrls.has(citation.url)) {
          try {
            const parsedUrl = new URL(citation.url);
            if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
              continue;
            }
          } catch {
            continue;
          }
          seenUrls.add(citation.url);
          sources.push({
            title: String(citation.title || citation.url),
            uri: citation.url,
          });
        }
      }

      res.json({
        summary,
        trends,
        content,
        sources,
        usage: extractUsage(data, usedModel),
      });
    } catch (error: any) {
      sendAiError(res, error, "Failed to research trends.");
    }
  });

  // 2. Audio Transcription & Book Note Crafting
  router.post("/transcribe", async (req: Request, res: Response) => {
    try {
      const { base64Audio, mimeType, model, mode = "book-note" } = (req.body || {}) as {
        base64Audio?: string;
        mimeType?: string;
        model?: string;
        mode?: "book-note" | "verbatim";
      };

      if (typeof base64Audio !== "string" || !base64Audio.trim() || !mimeType) {
        res.status(400).json({ error: "Missing audio data or MIME type." });
        return;
      }

      const cleanedBase64 = base64Audio
        .trim()
        .replace(/^data:[^;]+;base64,/i, "")
        .replace(/\s+/g, "");

      if (!cleanedBase64 || cleanedBase64.length < 32) {
        res.status(400).json({ error: "Recorded audio clip was empty." });
        return;
      }

      if (cleanedBase64.length > 12_000_000) {
        res.status(413).json({
          error: "Audio segment is too large to transcribe in one request.",
        });
        return;
      }

      const safeMode: "book-note" | "verbatim" =
        mode === "verbatim" ? "verbatim" : "book-note";
      const preset = resolveAllowedModel("transcription", model);
      const { format } = mimeToAudioFormat(mimeType);

      const instructionPrompt =
        safeMode === "book-note"
          ? `You are an expert literary assistant transcribing an author's voice note for book generation.

CRITICAL ACCURACY & ANTI-HALLUCINATION RULES:
1. Transcribe ONLY the actual human speech present in the audio.
2. If the audio is silent, contains only background noise, or has no intelligible human speech, set "noSpeech": true and return empty strings for the other fields. NEVER invent, guess, or output generic filler phrases like "Hey everyone, in this video", "Thank you for watching", or "Subscribe".
3. NEVER invent characters, plot points, or facts the speaker did not actually say.

OUTPUT TASKS (when speech IS present):
- "suggestedTitle": A crisp, descriptive 3 to 7 word title summarizing what the author discussed (plain Title Case, no quotes or punctuation at the end).
- "rawTranscript": A faithful, accurately punctuated verbatim transcript of everything spoken.
- "cleanedNote": Transform the spoken ideas into a clear, high-signal Book Generation Note ready to feed an outline and manuscript generator:
  • Remove verbal fillers ("um", "uh", "like", "you know"), false starts, and accidental repetitions.
  • If the author corrects themselves mid-sentence (e.g., "make him a fox—actually no, a golden retriever"), keep the final intended decision cleanly.
  • Preserve EVERY specific character name, physical trait, relationship, setting, scene beat, dialogue snippet, theme, target audience, and tone note the author mentioned.
  • If the note is brief (1-3 sentences), present it as crisp, polished prose. If the note covers multiple story elements, organize cleanly with short headings (only include headings actually discussed, such as **Core Idea**, **Characters & Details**, **Plot & Scenes**, **Tone & Style**).

Return ONLY valid JSON matching this schema (no markdown fences, no commentary):
{
  "noSpeech": false,
  "suggestedTitle": "Short Descriptive Title",
  "rawTranscript": "Exact punctuated words spoken by the author.",
  "cleanedNote": "Polished, structured book note capturing every detail the author shared."
}`
          : `Transcribe the attached human speech accurately with proper punctuation and paragraphing.

CRITICAL ANTI-HALLUCINATION RULE:
- Transcribe ONLY actual human speech in the audio.
- If the audio is silent, muffled, or has no intelligible speech, set "noSpeech": true and return empty strings. NEVER fabricate phrases like "Hey everyone, in this video" or "Thank you for watching".

Return ONLY valid JSON matching this schema (no markdown fences, no commentary):
{
  "noSpeech": false,
  "suggestedTitle": "Short 3 to 7 word descriptive title of the note",
  "rawTranscript": "Accurate verbatim transcript.",
  "cleanedNote": "Accurate verbatim transcript."
}`;

      const { data, usedModel } = await openRouterChat(
        preset,
        {
          temperature: 0.1,
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "input_audio",
                  input_audio: {
                    data: cleanedBase64,
                    format,
                  },
                },
                {
                  type: "text",
                  text: instructionPrompt,
                },
              ],
            },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "audio_book_note",
              strict: true,
              schema: {
                type: "object",
                properties: {
                  noSpeech: { type: "boolean" },
                  suggestedTitle: { type: "string" },
                  rawTranscript: { type: "string" },
                  cleanedNote: { type: "string" },
                },
                required: [
                  "noSpeech",
                  "suggestedTitle",
                  "rawTranscript",
                  "cleanedNote",
                ],
                additionalProperties: false,
              },
            },
          },
        },
      );

      const rawResponse = extractTextFromMessageContent(
        data?.choices?.[0]?.message?.content
      ).trim();

      let noSpeech = false;
      let suggestedTitle = "";
      let rawTranscript = "";
      let cleanedNote = "";

      try {
        const parsed = parseJsonResponse(rawResponse) as {
          noSpeech?: boolean;
          suggestedTitle?: string;
          rawTranscript?: string;
          cleanedNote?: string;
        };
        noSpeech = Boolean(parsed?.noSpeech);
        suggestedTitle = String(parsed?.suggestedTitle || "").trim().slice(0, 120);
        rawTranscript = String(parsed?.rawTranscript || "").trim();
        cleanedNote = String(parsed?.cleanedNote || "").trim();
      } catch {
        // Fallback if provider returned plain text instead of JSON
        rawTranscript = rawResponse;
        cleanedNote = rawResponse;
        noSpeech = !rawResponse;
      }

      if (!rawTranscript && !cleanedNote) {
        noSpeech = true;
      }

      const finalText = noSpeech
        ? ""
        : safeMode === "verbatim"
          ? rawTranscript || cleanedNote
          : cleanedNote || rawTranscript;

      res.json({
        text: finalText,
        cleanedNote: noSpeech ? "" : cleanedNote || rawTranscript,
        rawTranscript: noSpeech ? "" : rawTranscript || cleanedNote,
        suggestedTitle: noSpeech ? "" : suggestedTitle,
        noSpeech,
        usage: extractUsage(data, usedModel),
      });
    } catch (error: any) {
      sendAiError(res, error, "Failed to transcribe audio.");
    }
  });

  // 2a. Synthesize / Polish Raw Transcript into a High-Quality Book Generation Note
  router.post("/enhance-transcript", async (req: Request, res: Response) => {
    try {
      const { rawTranscript, model } = (req.body || {}) as {
        rawTranscript?: string;
        model?: string;
      };

      const cleanedInput = String(rawTranscript || "").trim();
      if (!cleanedInput) {
        res.status(400).json({ error: "Missing transcript text to enhance." });
        return;
      }

      const boundedTranscript = cleanedInput.slice(0, 60_000);
      const preset = resolveAllowedModel("editing", model);

      const prompt = `You are an expert book editor converting an author's raw spoken voice transcript into a crisp, high-signal Book Generation Note.

RULES:
1. Preserve EVERY specific idea, character name, physical description, relationship, setting, scene beat, dialogue line, theme, and tone note from the transcript.
2. Remove verbal fillers ("um", "uh", "like", "you know"), stutters, and false starts. Resolve mid-thought self-corrections to the author's final decision.
3. NEVER invent facts, characters, or plot twists that the author did not mention.
4. For short transcripts (1-3 sentences), produce clean polished prose. For longer brainstorms, organize neatly using short bold headings (only for categories actually discussed, e.g., **Core Premise**, **Characters & Details**, **Plot Beats & Scenes**, **Tone & Style**).
5. Provide a crisp 3 to 7 word "suggestedTitle" in Title Case summarizing the note (no quotes).

RAW SPOKEN TRANSCRIPT:
${boundedTranscript}

Return ONLY valid JSON matching this schema:
{
  "suggestedTitle": "Short Descriptive Title",
  "cleanedNote": "Polished, high-signal book note."
}`;

      const { data, usedModel } = await openRouterChat(
        preset,
        {
          temperature: 0.2,
          messages: [{ role: "user", content: prompt }],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "enhanced_book_note",
              strict: true,
              schema: {
                type: "object",
                properties: {
                  suggestedTitle: { type: "string" },
                  cleanedNote: { type: "string" },
                },
                required: ["suggestedTitle", "cleanedNote"],
                additionalProperties: false,
              },
            },
          },
        },
      );

      const rawOutput = extractTextFromMessageContent(
        data?.choices?.[0]?.message?.content
      ).trim();

      let suggestedTitle = "";
      let cleanedNote = "";

      try {
        const parsed = parseJsonResponse(rawOutput) as {
          suggestedTitle?: string;
          cleanedNote?: string;
        };
        suggestedTitle = String(parsed?.suggestedTitle || "").trim().slice(0, 120);
        cleanedNote = String(parsed?.cleanedNote || "").trim();
      } catch {
        cleanedNote = rawOutput || boundedTranscript;
      }

      res.json({
        suggestedTitle,
        cleanedNote: cleanedNote || boundedTranscript,
        usage: extractUsage(data, usedModel),
      });
    } catch (error: any) {
      sendAiError(res, error, "Failed to enhance voice note.");
    }
  });

  // 2b. Auto-Extract Characters from Notes (Children's Book Character Bible)
  router.post("/characters", async (req: Request, res: Response) => {
    try {
      const { sources = [], childrensConfig, model } = (req.body || {}) as {
        sources?: SourcePayload[];
        childrensConfig?: Record<string, any>;
        model?: string;
      };

      const preset = resolveAllowedModel("writing", model);
      const ageGroup = String(childrensConfig?.ageGroup || "3-5");
      const artStylePrompt = String(childrensConfig?.artStylePrompt || "");

      const promptText = `You are a children's book art director and character designer. Analyze the provided story notes, transcripts, and images to propose 2 to 5 recurring characters for a Children's Book Character Bible (Ages ${ageGroup}).

For each character, write a concrete, locked "visualDescriptor" that an illustrator can draw identically on every page: specify exact species or approximate age, skin/fur/feather tone, hair style & color, exact clothing items & colors, shoes, and signature accessories or props.
${artStylePrompt ? `Book art direction context: ${artStylePrompt}` : ""}

Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):
{
  "characters": [
    {
      "name": "Character Name",
      "role": "e.g., Main Character, Best Friend, Wise Sidekick, Parent",
      "visualDescriptor": "Concrete locked visual appearance including species/age, hair/fur, exact clothing, colors, and signature accessories."
    }
  ]
}`;

      const contentParts = buildMultimodalUserParts(promptText, sources, 8000);

      const payload = {
        messages: [{ role: "user", content: contentParts }],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "character_bible_extraction",
            strict: true,
            schema: {
              type: "object",
              properties: {
                characters: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      name: { type: "string" },
                      role: { type: "string" },
                      visualDescriptor: { type: "string" },
                    },
                    required: ["name", "role", "visualDescriptor"],
                    additionalProperties: false,
                  },
                },
              },
              required: ["characters"],
              additionalProperties: false,
            },
          },
        },
      };

      const { data, usedModel } = await openRouterChat(preset, payload);

      const rawText = extractTextFromMessageContent(
        data?.choices?.[0]?.message?.content
      );
      if (!rawText) {
        throw new Error("AI returned an empty character list.");
      }

      const parsed = parseJsonResponse(rawText);
      const characters = Array.isArray(parsed?.characters)
        ? parsed.characters
            .filter((c: any) => c && c.name)
            .map((c: any) => ({
              name: String(c.name || "").trim(),
              role: String(c.role || "Character").trim(),
              visualDescriptor: String(c.visualDescriptor || "").trim(),
            }))
        : [];

      res.json({
        characters,
        usage: extractUsage(data, usedModel),
      });
    } catch (error: any) {
      sendAiError(res, error, "Failed to extract characters from notes.");
    }
  });

  // 2c. Analyze Uploaded Photo (Dog/Pet or Person) to Create Cartoon Character Descriptor
  router.post("/character-from-photo", async (req: Request, res: Response) => {
    try {
      const { photoBase64, name, role, artStylePrompt, model } = (req.body || {}) as {
        photoBase64?: string;
        name?: string;
        role?: string;
        artStylePrompt?: string;
        model?: string;
      };

      const safePhotos = sanitizeReferenceImages(
        typeof photoBase64 === "string" ? [photoBase64] : []
      );
      if (safePhotos.length === 0) {
        res.status(400).json({ error: "Please upload a valid image file (PNG, JPG, or WebP)." });
        return;
      }

      const preset = resolveAllowedModel("writing", model);
      const safeName = typeof name === "string" ? name.trim().slice(0, 120) : "";
      const safeRole = typeof role === "string" ? role.trim().slice(0, 120) : "";
      const safeArtStyle =
        typeof artStylePrompt === "string" ? artStylePrompt.trim().slice(0, 1000) : "";

      const promptText = `You are a master children's book character designer. Look closely at the uploaded photo of a real dog, pet, or person and write a concrete, unmistakable locked visual character description so an illustrator can draw a charming cartoon character that closely resembles them on every page of a children's book.

${safeName ? `Character Name: ${safeName}` : "Also suggest a warm, memorable children's book name if one isn't provided."}
${safeRole ? `Character Role: ${safeRole}` : ""}
${safeArtStyle ? `Book Art Style Context: ${safeArtStyle}` : ""}

What to capture accurately from the photo:
- If it is a DOG or PET: exact breed/mix look, coat color(s) and distinctive markings (patches, spots, muzzle, chest, paws), fur texture (fluffy, curly, sleek, scruffy), ear shape (floppy, pointy, folded), eye color & expression, tail type, collar/harness/bandana color, and playful storybook charm.
- If it is a PERSON: approximate age group (toddler, young child, parent, grandparent, etc.), skin tone, hair color/length/texture/style (curls, braids, bangs, etc.), eye shape/color, glasses or freckles if present, exact clothing colors/items visible (or cozy storybook-friendly outfit matching the photo), and warm friendly smile/expression.
- Keep it joyful, respectful, child-friendly, concrete, and repeatable across illustrations.

Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):
{
  "suggestedName": "Warm storybook character name",
  "subjectType": "pet | person | character",
  "visualDescriptor": "Detailed 2-4 sentence locked visual appearance capturing exact likeness from the photo."
}`;

      const contentParts: any[] = [
        { type: "image_url", image_url: { url: safePhotos[0] } },
        { type: "text", text: promptText },
      ];

      const payload = {
        messages: [{ role: "user", content: contentParts }],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "photo_character_descriptor",
            strict: true,
            schema: {
              type: "object",
              properties: {
                suggestedName: { type: "string" },
                subjectType: {
                  type: "string",
                  enum: ["pet", "person", "character"],
                },
                visualDescriptor: { type: "string" },
              },
              required: ["suggestedName", "subjectType", "visualDescriptor"],
              additionalProperties: false,
            },
          },
        },
      };

      const { data, usedModel } = await openRouterChat(preset, payload);

      const rawText = extractTextFromMessageContent(
        data?.choices?.[0]?.message?.content
      );
      if (!rawText) {
        throw new Error("AI could not analyze the uploaded photo.");
      }

      const parsed = parseJsonResponse(rawText);
      const rawSubject = String(parsed?.subjectType || "character").trim().toLowerCase();
      const subjectType =
        rawSubject === "pet" || rawSubject === "person" ? rawSubject : "character";

      res.json({
        suggestedName:
          safeName ||
          String(parsed?.suggestedName || "Storybook Friend").trim().slice(0, 120),
        subjectType,
        visualDescriptor: String(parsed?.visualDescriptor || "").trim(),
        usage: extractUsage(data, usedModel),
      });
    } catch (error: any) {
      sendAiError(res, error, "Failed to analyze uploaded character photo.");
    }
  });

  // 2d. Build Structured Character Visual DNA from Text Description and/or 1-3 Real Photos
  router.post("/character-dna", async (req: Request, res: Response) => {
    try {
      const {
        description = "",
        photos = [],
        name = "",
        role = "",
        artStylePrompt = "",
        model,
      } = (req.body || {}) as {
        description?: string;
        photos?: string[];
        name?: string;
        role?: string;
        artStylePrompt?: string;
        model?: string;
      };

      const safeDesc = typeof description === "string" ? description.trim().slice(0, 3000) : "";
      const safePhotos = sanitizeReferenceImages(photos, 3);

      if (!safeDesc && safePhotos.length === 0) {
        res.status(400).json({
          error: "Please enter a character description or upload 1 to 3 reference photos.",
        });
        return;
      }

      const preset = resolveAllowedModel("writing", model);
      const safeName = typeof name === "string" ? name.trim().slice(0, 120) : "";
      const safeRole = typeof role === "string" ? role.trim().slice(0, 120) : "";
      const safeArtStyle =
        typeof artStylePrompt === "string" ? artStylePrompt.trim().slice(0, 1000) : "";

      const promptText = `You are a lead children's picture book character designer building a strict, reusable Character Visual DNA sheet so an illustrator can draw this EXACT character identically across an entire multi-book series.

${safeName ? `Character Name: ${safeName}` : "Suggest a warm, memorable children's book character name."}
${safeRole ? `Character Role: ${safeRole}` : "Suggest a fitting role (e.g., Main Character, Best Friend, Beloved Pet)."}
${safeDesc ? `Author's Text Notes:\n${safeDesc}` : ""}
${safePhotos.length > 0 ? `Attached Reference Photos: ${safePhotos.length} real photo(s) of the subject. Study every detail closely across all attached photo(s).` : ""}
${safeArtStyle ? `Target Locked Art Style: ${safeArtStyle}` : ""}

CRITICAL CONTINUITY INSTRUCTIONS:
1. "buildAndScale": Specify exact species/breed or child/adult age, approximate height/size category (e.g., "small stocky 16-inch corgi puppy" or "petite 5-year-old girl, 3.5 heads tall"), body build, posture, and proportions so relative size stays accurate when placed next to other characters.
2. "faceAndFeatures": Specify face shape, eye color/shape, nose/snout shape, exact ear shape/flop, hair/fur length & texture, tail shape (if pet), and signature warm expression.
3. "exactMarkings": Be hyper-explicit about LEFT vs. RIGHT side anatomy! Explicitly note which side has patches, spots, freckles, blaze, collar tag, paw socks, ear tip colors, or hair part (e.g., "cinnamon patch over LEFT eye only, white diamond on forehead, white socks on BOTH front paws and RIGHT hind paw"). If none, state "No asymmetrical markings; even coat/skin tone throughout."
4. "colors": Give exact, repeatable color names for fur/skin, hair, eyes, nose, and core accents.
5. "signatureDetails": List iconic recurring details (glasses shape, collar/bandana/charm, bow, gap-tooth grin, favorite tiny backpack, etc.).
6. "neverChangeRules": Write 3 to 5 strict, imperative continuity rules that MUST NEVER drift between pages or books (e.g., "LEFT eye always has the brown patch—never mirror it to the right; ears are always half-flopped; brass star tag always hangs from the red collar").
7. "outfits": Propose 3 distinct, practical storybook outfits (first MUST be "Everyday", followed by 2 useful alternates like "Pajamas" and "Winter" or "Rainy Day") tailored to this character (for pets, use collar/bandana/sweater/raincoat outfits).

Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):
{
  "suggestedName": "Warm storybook name",
  "suggestedRole": "Role",
  "visualDNA": {
    "buildAndScale": "...",
    "faceAndFeatures": "...",
    "exactMarkings": "...",
    "colors": "...",
    "signatureDetails": "...",
    "neverChangeRules": "..."
  },
  "outfits": [
    { "name": "Everyday", "description": "..." },
    { "name": "Pajamas", "description": "..." },
    { "name": "Winter", "description": "..." }
  ]
}`;

      const contentParts: any[] = [
        ...safePhotos.map((url) => ({
          type: "image_url",
          image_url: { url },
        })),
        { type: "text", text: promptText },
      ];

      const payload = {
        messages: [{ role: "user", content: contentParts }],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "vault_character_dna",
            strict: true,
            schema: {
              type: "object",
              properties: {
                suggestedName: { type: "string" },
                suggestedRole: { type: "string" },
                visualDNA: {
                  type: "object",
                  properties: {
                    buildAndScale: { type: "string" },
                    faceAndFeatures: { type: "string" },
                    exactMarkings: { type: "string" },
                    colors: { type: "string" },
                    signatureDetails: { type: "string" },
                    neverChangeRules: { type: "string" },
                  },
                  required: [
                    "buildAndScale",
                    "faceAndFeatures",
                    "exactMarkings",
                    "colors",
                    "signatureDetails",
                    "neverChangeRules",
                  ],
                  additionalProperties: false,
                },
                outfits: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      name: { type: "string" },
                      description: { type: "string" },
                    },
                    required: ["name", "description"],
                    additionalProperties: false,
                  },
                },
              },
              required: ["suggestedName", "suggestedRole", "visualDNA", "outfits"],
              additionalProperties: false,
            },
          },
        },
      };

      const { data, usedModel } = await openRouterChat(preset, payload);
      const rawText = extractTextFromMessageContent(
        data?.choices?.[0]?.message?.content
      );
      if (!rawText) {
        throw new Error("AI returned an empty Visual DNA profile.");
      }

      const parsed = parseJsonResponse(rawText);
      const dnaRaw = parsed?.visualDNA || {};
      const visualDNA = {
        buildAndScale: String(dnaRaw.buildAndScale || "").trim(),
        faceAndFeatures: String(dnaRaw.faceAndFeatures || "").trim(),
        exactMarkings: String(dnaRaw.exactMarkings || "").trim(),
        colors: String(dnaRaw.colors || "").trim(),
        signatureDetails: String(dnaRaw.signatureDetails || "").trim(),
        neverChangeRules: String(dnaRaw.neverChangeRules || "").trim(),
      };

      const outfits = Array.isArray(parsed?.outfits)
        ? parsed.outfits
            .filter((o: any) => o && (o.name || o.description))
            .slice(0, 6)
            .map((o: any) => ({
              name: String(o.name || "Outfit").trim().slice(0, 60),
              description: String(o.description || "").trim().slice(0, 400),
            }))
        : [];

      res.json({
        suggestedName:
          safeName ||
          String(parsed?.suggestedName || "Storybook Friend").trim().slice(0, 120),
        suggestedRole:
          safeRole ||
          String(parsed?.suggestedRole || "Main Character").trim().slice(0, 120),
        visualDNA,
        outfits,
        usage: extractUsage(data, usedModel),
      });
    } catch (error: any) {
      sendAiError(res, error, "Failed to build Character Visual DNA.");
    }
  });

  // 3. Book Outline & Children's Storyboard Generation
  router.post("/outline", async (req: Request, res: Response) => {
    try {
      const {
        sources = [],
        customInstruction,
        style,
        model,
        mode = "standard",
        childrensConfig,
        characterBible = [],
        preferredLayoutMode = "full-bleed",
      } = (req.body || {}) as {
        sources?: SourcePayload[];
        customInstruction?: string;
        style?: string;
        model?: string;
        mode?: "standard" | "childrens-storyboard";
        childrensConfig?: {
          ageGroup?: string;
          trimSize?: string;
          targetPageCount?: number;
          storyStyle?: string;
          artStylePreset?: string;
          artStylePrompt?: string;
          dedication?: string;
        };
        characterBible?: Array<{
          id: string;
          name: string;
          role: string;
          visualDescriptor: string;
        }>;
        preferredLayoutMode?: "facing" | "full-bleed";
      };

      const preset = resolveAllowedModel("writing", model);

      if (mode === "childrens-storyboard") {
        const requestedPages = Number(childrensConfig?.targetPageCount);
        const targetPageCount =
          Number.isFinite(requestedPages) && requestedPages >= 6
            ? Math.max(6, Math.min(48, Math.round(requestedPages)))
            : 16;
        const ageGroup = String(childrensConfig?.ageGroup || "3-5");
        const storyStyle = String(childrensConfig?.storyStyle || "rhyming");
        const artStylePrompt = String(
          childrensConfig?.artStylePrompt ||
            "Whimsical full-color children's watercolor picture book illustration."
        );

        // Account for 4 front/back matter pages (Title Page, Copyright/Dedication, End Page + Parity)
        const storyInteriorSlots = Math.max(2, targetPageCount - 4);
        const isFacingDefault = preferredLayoutMode === "facing";
        const targetEntries = isFacingDefault
          ? Math.max(2, Math.floor(storyInteriorSlots / 2))
          : storyInteriorSlots;

        const ageGuidance: Record<string, string> = {
          "0-3":
            "Board Book (Ages 0-3): Very short 1-2 joyful sentences per page (5-15 words), concrete familiar objects, rhythmic repetition, gentle comforting warmth.",
          "3-5":
            "Picture Book (Ages 3-5): 2-4 punchy read-aloud sentences per page (15-40 words), vivid sensory verbs, clear emotional arc and satisfying resolution.",
          "5-8":
            "Early Reader (Ages 5-8): 3-5 engaging sentences per page (35-70 words), expressive dialogue, curiosity, humor, and rich world-building.",
        };

        const storyStyleGuidance: Record<string, string> = {
          rhyming:
            "STRICT RHYMING COUPLETS OR QUATRAINS: Write every page in musical, natural read-aloud rhyme with consistent bouncy meter (anapestic or trochaic rhythm). Never force awkward rhymes or break the beat.",
          bedtime:
            "GENTLE BEDTIME LULLABY: Calm, dreamy, soothing read-aloud cadence that gradually slows down toward cozy sleep by the final page.",
          silly:
            "SILLY & PLAYFUL: Fun read-aloud sound effects, whimsical surprises, and giggle-worthy visual comedy.",
          adventure:
            "READ-ALOUD ADVENTURE: Exciting discovery, brave problem-solving, momentum across page turns, and heartwarming triumph.",
          educational:
            "SOCIAL-EMOTIONAL / EDUCATIONAL: Warm story-first exploration of feelings, kindness, curiosity, or nature without feeling preachy.",
        };

        const validCharIds = new Set(
          (Array.isArray(characterBible) ? characterBible : [])
            .map((c) => String(c.id || ""))
            .filter(Boolean)
        );

        const characterBibleText =
          Array.isArray(characterBible) && characterBible.length > 0
            ? `CHARACTER BIBLE (You MUST use these exact character IDs in characterIds and copy their locked visual appearance faithfully into every illustrationPrompt where they appear):\n${characterBible
                .map(
                  (c) =>
                    `- ID: "${c.id}" | Name: ${c.name} (${c.role}) | Locked Visuals: ${c.visualDescriptor}`
                )
                .join("\n")}`
            : "No pre-defined character bible entries were provided; derive the recurring cast from the story and source material.";

        let promptText = `You are an award-winning children's picture book author and art director.
Transform the provided source materials into a complete, print-ready page-by-page Children's Book Storyboard.

TARGET FORMAT & PAGE MATH:
- Target Total Book Length: ${targetPageCount} pages (including 4 front/back matter pages: Title Page, Copyright/Dedication, and Closing End Page).
- Generate EXACTLY ${targetEntries} story ${isFacingDefault ? "spreads (each using layout \"facing-text-left-art-right\", which spans 2 interior pages so " + targetEntries + " × 2 + 4 = " + targetPageCount + " pages)" : "fully illustrated pages (EVERY SINGLE STORY PAGE MUST HAVE ITS OWN FULL-COLOR ARTWORK using \"full-bleed-text-bottom\" or \"full-bleed-text-top\", so " + targetEntries + " + 4 = " + targetPageCount + " pages)"}.
- Age Group: ${ageGuidance[ageGroup] || ageGuidance["3-5"]}
- Storytelling Style: ${storyStyleGuidance[storyStyle] || storyStyleGuidance["rhyming"]}
- Locked Global Art Style: ${artStylePrompt}

${characterBibleText}

List each additional recurring character in "newCharacters" once with a unique ID, name, role and a short visualDescriptor specifying stable silhouette, features, colors, markings, clothing and relative size. Use provided characters and their IDs whenever applicable. Return [] if no additions are needed. Tag every appearance with the corresponding characterIds, including later reappearances.

STRICT RULES FOR EVERY PAGE:
1. "storyText": Clean, joyful read-aloud story text formatted with line breaks where natural for reading aloud.
2. "illustrationPrompt": Concise, vivid 2-3 sentence visual art brief describing character poses/expressions (keeping locked visual details of present characters consistent), setting, lighting, framing, and open negative space for text. MUST end with: "No text, letters, words, logos, or watermarks inside the illustration."
3. "characterIds": IDs of all visible characters from the provided bible and newCharacters. Use [] for a scene without any of them.
4. "layout": ${isFacingDefault ? 'Use "facing-text-left-art-right" on every spread so the book lands cleanly on ' + targetPageCount + " interior pages." : 'Every single page MUST be illustrated with art: choose "full-bleed-text-bottom" or "full-bleed-text-top". Describe scenery continuing to all four edges, including behind the lettering. Exclude white footers, blank panels, frames and fades to paper so every page has full artwork and the book lands cleanly on ' + targetPageCount + " pages."}

Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):
{
  "title": "Enchanting children's book title",
  "description": "Warm 2-3 sentence back-cover synopsis",
  "dedication": "A sweet 1-sentence dedication (e.g., For every little dreamer who looks up at the stars.)",
  "newCharacters": [],
  "pages": [
    {
      "pageNumber": 1,
      "storyText": "Read-aloud text for this page/spread",
      "illustrationPrompt": "Detailed scene prompt with locked character appearances, lighting, framing, negative space, and: No text, letters, words, logos, or watermarks inside the illustration.",
      "characterIds": [],
      "layout": "${isFacingDefault ? "facing-text-left-art-right" : "full-bleed-text-bottom"}"
    }
  ]
}`;

        if (customInstruction && customInstruction.trim()) {
          promptText += `\n\nIMPORTANT SPECIAL INSTRUCTIONS:\n"${customInstruction.trim()}"`;
        }

        const contentParts = buildMultimodalUserParts(promptText, sources, 8000);
        const storyboardPayload = {
          messages: [{ role: "user", content: contentParts }],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "childrens_book_storyboard",
              strict: true,
              schema: {
                type: "object",
                properties: {
                  title: { type: "string" },
                  description: { type: "string" },
                  dedication: { type: "string" },
                  newCharacters: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        id: { type: "string" }, name: { type: "string" },
                        role: { type: "string" }, visualDescriptor: { type: "string" },
                      },
                      required: ["id", "name", "role", "visualDescriptor"],
                      additionalProperties: false,
                    },
                  },
                  pages: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        pageNumber: { type: "integer" },
                        storyText: { type: "string" },
                        illustrationPrompt: { type: "string" },
                        characterIds: {
                          type: "array",
                          items: { type: "string" },
                        },
                        layout: {
                          type: "string",
                          enum: isFacingDefault ? ["facing-text-left-art-right"] : ["full-bleed-text-bottom", "full-bleed-text-top"],
                        },
                      },
                      required: [
                        "pageNumber",
                        "storyText",
                        "illustrationPrompt",
                        "characterIds",
                        "layout",
                      ],
                      additionalProperties: false,
                    },
                  },
                },
                required: ["title", "description", "dedication", "newCharacters", "pages"],
                additionalProperties: false,
              },
            },
          },
        };

        const { data, usedModel } = await openRouterChat(preset, storyboardPayload);

        const rawText = extractTextFromMessageContent(
          data?.choices?.[0]?.message?.content
        );
        if (!rawText) {
          throw new Error(
            "AI returned an empty storyboard. Please check your source notes and try again."
          );
        }

        const parsed = parseJsonResponse(rawText);
        const newCharacters: { id: string; name: string; role: string; visualDescriptor: string }[] = [];
        const newIds = new Map<string, string>();
        for (const entry of Array.isArray(parsed?.newCharacters) ? parsed.newCharacters : []) {
          const key = String(entry?.id || "").trim();
          const name = String(entry?.name || "").trim();
          const visualDescriptor = String(entry?.visualDescriptor || "").trim();
          if (!key || !name || !visualDescriptor || validCharIds.has(key) || newIds.has(key)) continue;
          const id = crypto.randomUUID();
          newIds.set(key, id);
          newCharacters.push({ id, name, role: String(entry.role || "Character"), visualDescriptor });
        }

        const pages = Array.isArray(parsed?.pages)
          ? parsed.pages.map((p: any, idx: number) => {
              const safeLayout = isFacingDefault ? "facing-text-left-art-right"
                : p?.layout === "full-bleed-text-top" ? "full-bleed-text-top" : "full-bleed-text-bottom";
              const rawPrompt = String(p?.illustrationPrompt || "").trim();
              const hasNoTextClause = /no text|no letters|no words/i.test(rawPrompt);
              const illustrationPrompt = hasNoTextClause
                ? rawPrompt
                : `${rawPrompt} No text, letters, words, logos, or watermarks inside the illustration.`.trim();

              return {
                pageNumber: idx + 1,
                storyText: String(p?.storyText || "").trim(),
                illustrationPrompt,
                characterIds: Array.isArray(p?.characterIds)
                  ? p.characterIds
                      .map((id: unknown) => String(id).trim())
                      .filter((id: string) => validCharIds.has(id) || newIds.has(id))
                      .map((id: string) => newIds.get(id) ?? id)
                  : [],
                layout: safeLayout,
              };
            })
          : [];

        res.json({
          storyboard: {
            title: String(parsed?.title || "Untitled Storybook").trim(),
            description: String(parsed?.description || "").trim(),
            dedication: String(
              parsed?.dedication || childrensConfig?.dedication || ""
            ).trim(),
            newCharacters,
            pages,
          },
          usage: extractUsage(data, usedModel),
        });
        return;
      }

      // Standard book outline
      const outlineSystemPrompt = `Build a cohesive manuscript outline from the writer's directions and reference material.
${manuscriptDirection}
${manuscriptGrounding}
Honor the writer's chapter count and structure. By default, start with an Introduction numbered 0 that sets the context and hooks the reader before Chapter 1. When the writer asks to omit a separate introduction, begin at Chapter 1. Keep subsequent chapter numbers consecutive.
Write each summary as a compact drafting brief. State the chapter's purpose, its ordered developments or argument, and the reader payoff. For narrative work, show what changes over the chapter. For explanatory work, build from the reader's starting question to a concrete takeaway.
Name the source-specific details that carry the chapter and where they belong, including distinctive examples, scenes, names, or exact phrases when significant. Identify a source by name when it helps locate the material. Assign details to the chapter where they do the most work. Use images as visual references where relevant.
Describe the ending or handoff, state any reveal that must wait, and include the writer's requested length when supplied. In memoir or nonfiction, name any consequential unresolved facts or missing evidence in the planning brief without inventing details to fill the gaps.
Return ONLY valid JSON matching this exact structure (no Markdown fences, no commentary):
{
  "title": "A creative and engaging title for the book",
  "description": "A compelling synopsis of the book",
  "chapters": [
    { "chapterNumber": 1, "title": "Chapter 1 title", "summary": "Compact drafting brief covering purpose, progression, source material, and ending" }
  ]
}`;
      const contentParts = buildMultimodalUserParts(JSON.stringify({
        instructions: typeof customInstruction === "string" ? customInstruction.trim() : "",
        preset: describeWritingPreset(style),
      }), sources);

      const outlinePayload = {
        messages: [{ role: "system", content: outlineSystemPrompt }, { role: "user", content: contentParts }],
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "book_outline",
            strict: true,
            schema: {
              type: "object",
              properties: {
                title: {
                  type: "string",
                  description: "A creative and engaging title for the book.",
                },
                description: {
                  type: "string",
                  description: "A synopsis of the book.",
                },
                chapters: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      chapterNumber: { type: "integer" },
                      title: { type: "string" },
                      summary: {
                        type: "string",
                        description:
                          "Compact drafting brief with purpose, ordered beats or argument, source-specific details, reader payoff, ending, and any relevant length or source limitations.",
                      },
                    },
                    required: ["chapterNumber", "title", "summary"],
                    additionalProperties: false,
                  },
                },
              },
              required: ["title", "description", "chapters"],
              additionalProperties: false,
            },
          },
        },
      };

      const { data, usedModel } = await openRouterChat(preset, outlinePayload, {
        validateStructuredResult: validateBookOutline,
      });
      const outline = parseJsonResponse(extractTextFromMessageContent(data.choices[0].message.content));

      res.json({
        outline,
        usage: extractUsage(data, usedModel),
      });
    } catch (error: any) {
      sendAiError(res, error, "Failed to generate outline.");
    }
  });

  // 4. Image Generation (Covers, Standard Sketches, Children's Illustrations, Turnaround Sheets, Sheet Tweaks & 1-Click Character Fixes)
  router.post("/image", async (req: Request, res: Response) => {
    try {
      const {
        prompt,
        aspectRatio = "1:1",
        model,
        mode = "cover",
        referenceImages = [],
        referenceLabels = [],
      } = (req.body || {}) as {
        prompt?: string;
        aspectRatio?: string;
        model?: string;
        mode?:
          | "cover"
          | "back-cover"
          | "sketch"
          | "childrens-illustration"
          | "character-sheet"
          | "turnaround-sheet"
          | "tweak-sheet"
          | "fix-character";
        referenceImages?: string[];
        referenceLabels?: string[];
      };

      if (!prompt || typeof prompt !== "string") {
        res.status(400).json({ error: "Missing image prompt." });
        return;
      }

      const safeMode = ALLOWED_IMAGE_MODES.has(mode) ? mode : "cover";
      const safeAspectRatio = ALLOWED_ASPECT_RATIOS.has(aspectRatio)
        ? aspectRatio
        : "1:1";
      const preset = resolveAllowedModel("image", model);
      const safeRefs = sanitizeReferenceImages(referenceImages, 6);
      const safeLabels = sanitizeReferenceLabels(referenceLabels, safeRefs.length);
      const storyArt = safeMode === "childrens-illustration" || safeMode === "fix-character";
      if (storyArt && (!Array.isArray(referenceImages) || safeRefs.length !== referenceImages.length)) {
        res.status(400).json({ error: "An illustration reference could not be read. Check the reference artwork and retry." });
        return;
      }
      const keepReferences = storyArt && safeRefs.length > 0;

      let finalPrompt = prompt.trim().slice(0, 14000);
      const hasExplicitRefMap = /ORDERED REFERENCE IMAGE MAP|Reference 1\s*=/i.test(finalPrompt);
      const refHeaderPrefix =
        safeLabels.length > 0 && !hasExplicitRefMap
          ? `ORDERED REFERENCE IMAGE MAP:\n${safeLabels.join("\n")}\n\n`
          : "";

      if (safeMode === "turnaround-sheet") {
        finalPrompt = `Generate ONE clean 3-view full-body character turnaround model sheet (Front view on left, 3/4 view in center, Back view on right) standing on a pure plain solid white (#FFFFFF) background with ZERO text, ZERO labels, ZERO letters, ZERO color swatches, and ZERO watermarks.\n\n${refHeaderPrefix}${finalPrompt}`;
      } else if (safeMode === "tweak-sheet" && safeRefs.length > 0) {
        finalPrompt = `Edit the attached 3-view character turnaround model sheet (Reference 1). Preserve the exact Front / 3/4 / Back horizontal layout, plain solid white (#FFFFFF) background, character identity, proportions, and locked art style while applying ONLY the requested tweak across all three views. ZERO text, ZERO labels, ZERO letters, and ZERO watermarks.\n\n${refHeaderPrefix}${finalPrompt}`;
      } else if (safeMode === "fix-character" && safeRefs.length > 0) {
        finalPrompt = `Edit the current illustration in Reference 1. Preserve its background, framing, lighting and lettering space. Follow the reference labels for character identity and style, and the specified active outfits. Render one continuous scene without grids, turnaround poses or text.\n\n${refHeaderPrefix}${finalPrompt}`;
      } else if (safeMode === "character-sheet" && safeRefs.length > 0) {
        finalPrompt = `Transform the real person, dog, or pet in the attached reference photo into an adorable, expressive illustrated children's book cartoon character that unmistakably resembles them—preserving exact fur markings, breed, ears, and collar (for pets) or hair color/style, skin tone, facial features, glasses, and outfit (for people)—rendered fully as a hand-illustrated storybook cartoon (NOT a photograph).\n\n${refHeaderPrefix}${finalPrompt}`;
      } else if (safeMode === "childrens-illustration" && safeRefs.length > 0) {
        finalPrompt = `Follow the ordered reference labels. Character sheets and photos establish identity. Match returning characters in prior scene or cover artwork while drawing the new scene. Follow this page's active outfits. Ignore lettering, framing and poses from references.\n\n${refHeaderPrefix}${finalPrompt}`;
      } else if (safeMode === "cover" && safeRefs.length > 0) {
        finalPrompt = `STRICT MULTI-REFERENCE CHARACTER CONSISTENCY: Use the attached ordered turnaround reference image(s) to preserve exact character faces, left/right markings, proportions, colors, and outfits on this single flat 2D front cover scene. NEVER draw a split-screen grid or turnaround pose lineup.\n\n${refHeaderPrefix}${finalPrompt}`;
      } else if (safeMode === "back-cover" && safeRefs.length > 0) {
        finalPrompt = `Create one flat 2D back cover. Use Reference 1 for the book’s visual identity. If any character turnaround sheets are available, preserve the characters’ designs and outfits.\n\n${refHeaderPrefix}${finalPrompt}`;
      }

      const imageDeadline = Date.now() + AI_REQUEST_BUDGET_MS;

      const buildPayload = (
        targetModelId: string,
        refCount: number,
        includeAspectRatio: boolean
      ) => {
        const usedRefs = safeRefs.slice(0, Math.max(0, refCount));
        const userContent: any =
          usedRefs.length > 0
            ? [
                ...usedRefs.map((url) => ({
                  type: "image_url",
                  image_url: { url },
                })),
                { type: "text", text: finalPrompt },
              ]
            : finalPrompt;

        const body: Record<string, any> = {
          model: targetModelId,
          modalities: ["image", "text"],
          provider: { sort: "throughput" },
          messages: [
            {
              role: "user",
              content: userContent,
            },
          ],
        };

        if (includeAspectRatio) {
          body.image_config = {
            aspect_ratio: safeAspectRatio,
          };
        }

        return body;
      };

      // Build graceful descending reference-count schedule so models with lower reference caps
      // step down smoothly (e.g. 5 -> 3 -> 1 -> 0) instead of failing outright.
      const buildRefSchedule = (totalRefs: number): number[] => {
        if (keepReferences) return [totalRefs];
        if (totalRefs <= 0) return [0];
        const steps = new Set<number>([totalRefs]);
        if (totalRefs > 3) steps.add(3);
        if (totalRefs > 2 && safeMode === "fix-character") steps.add(2);
        if (totalRefs > 1) steps.add(1);
        steps.add(0);
        return Array.from(steps).sort((a, b) => b - a);
      };

      const callImageModel = async (targetModelId: string, timeoutMs: number) => {
        const attemptDeadline = Date.now() + timeoutMs;
        const refSchedule = buildRefSchedule(safeRefs.length);
        let lastParamErr: any = null;

        for (let idx = 0; idx < refSchedule.length; idx++) {
          const refCount = refSchedule[idx];
          const rem = attemptDeadline - Date.now();
          if (idx > 0 && rem < 6000) break;

          try {
            const result = await openRouterPostJson(
              "/chat/completions",
              buildPayload(targetModelId, refCount, true),
              rem
            );
            if (safeRefs.length > 0 && refCount < safeRefs.length) {
              warning =
                refCount === 0
                  ? "Model fell back to text-only character descriptors because reference images were not accepted by this preset."
                  : `This image model accepted ${refCount} of ${safeRefs.length} reference images; prioritized the primary reference(s) with full Visual DNA text.`;
            }
            return result;
          } catch (err: any) {
            const status = Number(err?.status || 0);
            const isParamRejection = (status === 400 || status === 422) && err?.code !== 'content_filtered';
            if (!isParamRejection) {
              throw err;
            }
            lastParamErr = err;
          }
        }

        // Final parameter fallback: retry without explicit image_config.aspect_ratio
        const remFinal = attemptDeadline - Date.now();
        if (lastParamErr && remFinal >= 6000) {
          warning =
            safeRefs.length > 0 && !keepReferences
              ? "Model fell back to default aspect ratio and text descriptors for this preset."
              : "Model fell back to default aspect ratio for this preset.";
          try {
            return await openRouterPostJson(
              "/chat/completions",
              buildPayload(targetModelId, keepReferences ? safeRefs.length : 0, false),
              remFinal
            );
          } catch (error) {
            if (keepReferences && error instanceof OpenRouterError && [400, 422].includes(error.status)
                && error.code !== 'content_filtered') {
              throw new OpenRouterError(502, "The image provider rejected the referenced illustration request. Try another image model.", undefined, "reference_request_rejected");
            }
            throw error;
          }
        }

        throw lastParamErr || new Error("Image model rejected request parameters.");
      };

      let warning: string | undefined;
      const readGeneratedImage = async (data: any, attemptDeadline: number) => {
        const choice = data?.choices?.[0];
        if (choice?.finish_reason === 'content_filter') {
          throw new OpenRouterError(422, 'The provider blocked this artwork. Review the prompt and try again.', undefined, 'content_filtered');
        }
        const message = choice?.message;
        let imageSourceUrl: string | undefined;

        if (Array.isArray(message?.images) && message.images.length > 0) {
          const firstImg = message.images[0];
          imageSourceUrl =
            firstImg?.image_url?.url ||
            firstImg?.url ||
            (firstImg?.b64_json
              ? `data:image/png;base64,${firstImg.b64_json}`
              : undefined);
        }

        if (!imageSourceUrl && Array.isArray(message?.content)) {
          for (const part of message.content) {
            if (part?.type === "image_url" && part?.image_url?.url) {
              imageSourceUrl = part.image_url.url;
              break;
            }
          }
        }

        if (typeof imageSourceUrl !== "string" || !imageSourceUrl) {
          throw new OpenRouterError(502, "OpenRouter returned no artwork.", undefined, "invalid_response");
        }

        let base64Image = "";
        let mimeType = "image/png";

        if (imageSourceUrl.startsWith("data:")) {
          const match = imageSourceUrl.match(/^data:([^;]+);base64,(.+)$/s);
          if (!match || !match[1].startsWith("image/") || !Buffer.from(match[2], "base64").length) {
            throw new OpenRouterError(502, "OpenRouter returned invalid artwork.");
          }
          mimeType = match[1];
          base64Image = match[2];
        } else if (isSafeExternalHttpsUrl(imageSourceUrl)) {
          const asset = await fetchAndRead(imageSourceUrl, { redirect: "error" }, attemptDeadline - Date.now(), async (response) => {
            if (!response.ok) throw new OpenRouterError(502, "The generated image could not be downloaded.");
            const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
            if (!contentType.startsWith("image/")) {
              throw new OpenRouterError(502, "The generated asset was not a valid image.");
            }
            return { mimeType: contentType, bytes: Buffer.from(await response.arrayBuffer()) };
          });
          if (!asset.bytes.length) throw new OpenRouterError(502, "OpenRouter returned an empty image.");
          mimeType = asset.mimeType;
          base64Image = asset.bytes.toString("base64");
        } else {
          throw new OpenRouterError(502, "OpenRouter returned an unsupported artwork URL.");
        }
        return { base64Image, mimeType, usage: data.usage };
      };

      const { data, usedModel: usedModelId } = await runWithModels(
        preset,
        safeRefs.length ? ["text", "image"] : ["text"],
        async (target, timeout) => {
          warning = undefined;
          const attemptDeadline = Date.now() + timeout;
          const result = await callImageModel(target, timeout);
          return {
            data: await readGeneratedImage(result, attemptDeadline),
            actualModel: typeof result.model === "string" ? result.model : undefined,
          };
        },
        imageDeadline - Date.now() - 3_000,
      );
      if (usedModelId !== preset.id) {
        warning = [`Used ${usedModelId} because the selected image model could not complete the request.`, warning]
          .filter(Boolean).join(" ");
      }

      res.json({
        image: data.base64Image,
        mimeType: data.mimeType,
        warning,
        usage: {
          model: usedModelId,
          inputCount: 1,
          outputCount: 0,
          cost:
            typeof data?.usage?.cost === "number" ? data.usage.cost : undefined,
        },
      });
    } catch (error: any) {
      sendAiError(res, error, "Failed to generate image.");
    }
  });

  router.post("/manuscript-questions", async (req: Request, res: Response) => {
    const { outline, sources, customInstruction, style, model } = req.body || {};
    try {
      validateBookOutline(outline);
    } catch {
      res.status(400).json({ error: "Add an outline before asking for writing direction." });
      return;
    }

    try {
      const payload = buildManuscriptQuestionsPayload(outline, Array.isArray(sources) ? sources : [], customInstruction, style);
      const { data, usedModel } = await openRouterChat(resolveAllowedModel("editing", model), payload, {
        validateStructuredResult: readManuscriptQuestions,
      });
      const questions = readManuscriptQuestions(parseJsonResponse(extractTextFromMessageContent(data.choices[0].message.content)));
      res.json({ questions, usage: extractUsage(data, usedModel) });
    } catch (error: unknown) {
      sendAiError(res, error, "Failed to generate writing direction questions.");
    }
  });

  // 5. Chapter Writing
  router.post("/chapter", async (req: Request, res: Response) => {
    try {
      const context: unknown = req.body;
      if (!isManuscriptContext(context)) {
        res.status(400).json({ error: "Missing chapter or outline data." });
        return;
      }

      const sources: SourcePayload[] = Array.isArray(req.body.sources) ? req.body.sources : [];
      const prompt = buildManuscriptPromptContext(context, sources);
      const images = sources.filter(source => source?.type === "IMAGE");
      const preset = resolveAllowedModel("writing", req.body.model);
      const { data, usedModel } = await openRouterChat(preset, {
        messages: [
          { role: "system", content: chapterDraftSystemPrompt },
          { role: "user", content: buildMultimodalUserParts(JSON.stringify(prompt), images) },
        ],
      });

      const content = cleanChapterBody(extractTextFromMessageContent(data?.choices?.[0]?.message?.content), context.chapter);
      if (!isManuscriptProse(content)) {
        throw new OpenRouterError(502, "The model returned no chapter prose. Try again.", undefined, "invalid_response");
      }

      res.json({
        content,
        usage: extractUsage(data, usedModel),
      });
    } catch (error: any) {
      sendAiError(res, error, "Failed to write chapter.");
    }
  });

  // 6. Chapter & Children's Page Refinement / Polishing
  router.post("/refine", async (req: Request, res: Response) => {
    try {
      const {
        currentContent,
        instruction,
        model,
        mode = "standard",
        storyStyle,
        ageGroup,
        context,
        sources,
      } = (req.body || {}) as {
        currentContent?: string;
        instruction?: string;
        model?: string;
        mode?: "standard" | "childrens-page";
        storyStyle?: string;
        ageGroup?: string;
        context?: unknown;
        sources?: SourcePayload[];
      };

      if (typeof currentContent !== "string" || !currentContent.trim() || typeof instruction !== "string" || !instruction.trim()) {
        res.status(400).json({ error: "Missing content or instruction." });
        return;
      }

      const preset = resolveAllowedModel("editing", model);
      const isChildrensPage = mode === "childrens-page";

      const childrenPrompt = `You are an expert children's picture book editor.
Target Age Group: ${ageGroup || "3-5"}
Storytelling Style: ${storyStyle || "rhyming"}

Task: ${instruction}

Current Page Text:
${currentContent}

Rules:
- Keep the text concise, punchy, and tailored for reading aloud to ages ${ageGroup || "3-5"} (typically 1-4 short sentences).
- ${storyStyle === "rhyming" ? "Preserve natural, musical rhyme and bouncy read-aloud meter." : "Keep warm, clear read-aloud rhythm."}
- Return ONLY the rewritten story page text with no markdown headings, quotes, or conversational filler.`;
      const manuscriptPrompt = !isChildrensPage && isManuscriptContext(context)
        ? buildManuscriptPromptContext(context, Array.isArray(sources) ? sources : [], currentContent)
        : undefined;

      const { data, usedModel } = await openRouterChat(preset, {
        messages: isChildrensPage ? [{ role: "user", content: childrenPrompt }] : [
          { role: "system", content: chapterPolishSystemPrompt },
          { role: "user", content: JSON.stringify({ ...manuscriptPrompt, editRequest: instruction, currentContent }) },
        ],
      });

      const content = extractTextFromMessageContent(data?.choices?.[0]?.message?.content);
      if (!isChildrensPage && content !== currentContent && !isManuscriptProse(content)) {
        throw new OpenRouterError(502, "The model returned no revised text. Your draft is still available.", undefined, "invalid_response");
      }

      res.json({
        content: isChildrensPage ? (content || currentContent).trim() : content,
        usage: extractUsage(data, usedModel),
      });
    } catch (error: any) {
      sendAiError(res, error, "Failed to refine chapter text.");
    }
  });

  router.post("/chapter-review", async (req: Request, res: Response) => {
    try {
      const { currentContent, context, sources, model } = req.body || {};
      if (typeof currentContent !== "string" || !currentContent.trim() || !isManuscriptContext(context)) {
        res.status(400).json({ error: "Add chapter text before running a review." });
        return;
      }

      const materials: SourcePayload[] = Array.isArray(sources) ? sources : [];
      const prompt = buildManuscriptPromptContext(context, materials, currentContent);
      const evidence = new Map<string, { reference: string; text: string }>();
      for (const { id, reference, text } of prompt.sources) evidence.set(id, { reference, text });
      if (prompt.instructions) evidence.set("instructions", { reference: "Special instructions", text: prompt.instructions });
      prompt.writingAnswers.forEach(({ question, answer }, index) => {
        evidence.set(`writing-answer-${index + 1}`, { reference: question, text: answer });
      });
      if (prompt.voiceSample) evidence.set("voice-sample", { reference: prompt.voiceSample.title, text: prompt.voiceSample.excerpt });
      for (const beat of [prompt.chapter, ...prompt.outline.chapters]) {
        if (beat.summary.trim()) evidence.set(beat.id, { reference: `Outline: ${beat.title}`, text: beat.summary });
      }
      for (const neighbor of [prompt.preceding, prompt.following]) {
        if (neighbor) evidence.set(neighbor.id, { reference: neighbor.title, text: neighbor.excerpt });
      }

      const readReview = (result: unknown) => readChapterReview(result, currentContent, evidence, prompt.contextExcerpted);
      const images = materials.filter(source => source?.type === "IMAGE");
      const { data, usedModel } = await openRouterChat(resolveAllowedModel("editing", model), {
        messages: [
          { role: "system", content: chapterReviewSystemPrompt },
          { role: "user", content: buildMultimodalUserParts(JSON.stringify({
            ...prompt, currentContent,
            evidence: [...evidence].map(([id, { reference }]) => ({ id, reference })),
          }), images) },
        ],
        response_format: chapterReviewResponseFormat,
      }, { validateStructuredResult: readReview });

      const review = readReview(parseJsonResponse(extractTextFromMessageContent(data.choices[0].message.content)));
      res.json({ review, usage: extractUsage(data, usedModel) });
    } catch (error: unknown) {
      sendAiError(res, error, "Failed to review this chapter.");
    }
  });

  // 7. Text-to-Speech via OpenRouter /audio/speech
  router.post("/speech", async (req: Request, res: Response) => {
    try {
      const { text, voiceName = "Kore", model } = (req.body || {}) as {
        text?: string;
        voiceName?: string;
        model?: string;
      };

      if (!text || typeof text !== "string") {
        res.status(400).json({ error: "Missing text for speech generation." });
        return;
      }

      const preset = resolveAllowedModel("tts", model);
      const safeVoice = normalizeVoice(voiceName);

      const input = text.slice(0, 4096);
      const { data, usedModel } = await runWithModels(preset, ["text"], async (target, timeout) => ({
        data: await openRouterSpeech({
          model: target, input, voice: safeVoice, response_format: "wav",
        }, timeout),
      }));

      res.json({
        audio: data.audio.toString("base64"),
        mimeType: data.mimeType,
        usage: { model: usedModel, inputCount: input.length, outputCount: 0 },
      });
    } catch (error: any) {
      sendAiError(res, error, "Failed to generate speech.");
    }
  });

  return router;
}

const SAFE_REWRITTEN_API_PATH_RE = /^[a-zA-Z0-9/_-]+$/;

export function createApiApp(): express.Express {
  const app = express();
  const jsonParser = express.json({ limit: "50mb" });

  // Restore /api/* paths when Vercel rewrites /api/(.*) -> /api/index?__path=$1
  app.use((req: Request, res: Response, next: NextFunction) => {
    const rawUrl = req.url || "/";
    let parsed: URL;
    try {
      parsed = new URL(rawUrl, "http://localhost");
    } catch {
      res.status(400).json({ error: "Malformed request URL." });
      return;
    }

    const rewrittenPath = parsed.searchParams.get("__path");
    if (rewrittenPath !== null) {
      const cleaned = rewrittenPath.replace(/^\/+/, "");
      if (
        !cleaned ||
        cleaned.includes("..") ||
        cleaned.includes("//") ||
        !SAFE_REWRITTEN_API_PATH_RE.test(cleaned)
      ) {
        res.status(400).json({ error: "Invalid API route path." });
        return;
      }

      parsed.searchParams.delete("__path");
      const remainingQuery = parsed.searchParams.toString();
      req.url = `/api/${cleaned}${remainingQuery ? `?${remainingQuery}` : ""}`;
    }

    next();
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    // On Vercel serverless (@vercel/node), req.body is already populated before Express runs.
    // Checking req.body !== undefined FIRST guarantees body-parser never hangs waiting for
    // stream 'end' events that Vercel already consumed.
    const rawReq = req as Request & { body?: unknown; _body?: boolean };
    if (rawReq.body !== undefined) {
      if (Buffer.isBuffer(rawReq.body)) {
        const text = rawReq.body.toString("utf8").trim();
        if (text) {
          try {
            rawReq.body = JSON.parse(text);
          } catch {
            res.status(400).json({ error: "Invalid JSON request body." });
            return;
          }
        } else {
          rawReq.body = {};
        }
      } else if (typeof rawReq.body === "string") {
        const text = rawReq.body.trim();
        if (text) {
          try {
            rawReq.body = JSON.parse(text);
          } catch {
            res.status(400).json({ error: "Invalid JSON request body." });
            return;
          }
        } else {
          rawReq.body = {};
        }
      }
      rawReq._body = true;
      next();
      return;
    }

    if (req.readableEnded) {
      rawReq.body = {};
      rawReq._body = true;
      next();
      return;
    }

    jsonParser(req, res, next);
  });

  const aiRouter = createAiRouter();
  app.get("/api/ai/models", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ unavailable: await getUnavailablePresets() });
  });
  app.use("/api/ai", aiRouter);
  app.use("/ai", aiRouter);

  const handleHealth = (_req: Request, res: Response) => {
    res.json({
      ok: true,
      configured: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
    });
  };

  app.get("/api/health", handleHealth);
  app.get("/health", handleHealth);

  app.use("/api", (_req: Request, res: Response) => {
    res.status(404).json({ error: "API endpoint not found." });
  });

  app.use(
    (
      err: any,
      req: Request,
      res: Response,
      next: NextFunction
    ) => {
      if (!err) {
        next();
        return;
      }
      if (res.headersSent) {
        next(err);
        return;
      }
      const status = Number(err.status || err.statusCode || 500);
      if (err.type === "entity.too.large" || status === 413) {
        res.status(413).json({
          error:
            "Request payload is too large. Try using fewer or smaller images.",
        });
        return;
      }
      if (err.type === "entity.parse.failed" || (err instanceof SyntaxError && status === 400)) {
        res.status(400).json({ error: "Invalid JSON request payload." });
        return;
      }
      if (req.path.startsWith("/api") || req.path.startsWith("/ai")) {
        res.status(status >= 400 && status < 600 ? status : 500).json({
          error:
            typeof err.message === "string" && err.message
              ? err.message
              : "Unexpected server error.",
        });
        return;
      }
      next(err);
    }
  );

  return app;
}
