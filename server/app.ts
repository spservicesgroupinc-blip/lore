import "dotenv/config";
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { findPreset } from "../services/models.js";
import type { ModelTask } from "../services/models.js";

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

const ALLOWED_ASPECT_RATIOS = new Set(["1:1", "3:4", "4:5", "4:3", "16:9", "9:16"]);
const ALLOWED_IMAGE_MODES = new Set([
  "cover",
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

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function getOpenRouterApiKey(): string {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) {
    const err = new Error(
      "OPENROUTER_API_KEY is not configured. Please add OPENROUTER_API_KEY to your environment variables."
    ) as Error & { status?: number };
    err.status = 500;
    throw err;
  }
  return key;
}

function getOpenRouterHeaders(isJson = true): Record<string, string> {
  const vercelOrigin = process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : undefined;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${getOpenRouterApiKey()}`,
    "HTTP-Referer":
      process.env.OPENROUTER_SITE_URL ||
      process.env.APP_URL ||
      vercelOrigin ||
      "https://lore.app",
    "X-Title": "Lore",
  };
  if (isJson) {
    headers["Content-Type"] = "application/json";
  }
  return headers;
}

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

function isFatalHttpStatus(status: number): boolean {
  return (
    status === 400 ||
    status === 401 ||
    status === 402 ||
    status === 403 ||
    status === 404
  );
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

const IS_SERVERLESS = Boolean(
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
);
const FAST_CHAT_FALLBACK_MODEL = "google/gemini-2.5-flash";
const FAST_IMAGE_FALLBACK_MODEL = "google/gemini-3.1-flash-lite-image";

function isTimeoutOrTransientError(error: any): boolean {
  const status = Number(error?.status || 0);
  const name = String(error?.name || "");
  const msg = String(error?.message || "").toLowerCase();
  if (name === "AbortError" || name === "TimeoutError") return true;
  if (status === 408 || status === 429 || status === 502 || status === 503 || status === 504 || status === 524) {
    return true;
  }
  return (
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("aborted") ||
    msg.includes("fetch failed") ||
    msg.includes("socket hang up") ||
    msg.includes("econnreset")
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const safeTimeout = Math.max(3000, timeoutMs);
  const timer = setTimeout(() => controller.abort(), safeTimeout);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err: any) {
    if (err?.name === "AbortError") {
      const timeoutErr = new Error(
        `OpenRouter request timed out after ${Math.round(safeTimeout / 1000)}s.`
      ) as Error & { status?: number };
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function openRouterPostJson(
  endpoint: string,
  body: Record<string, any>,
  timeoutMs = IS_SERVERLESS ? 44_000 : 95_000
) {
  const response = await fetchWithTimeout(
    `${OPENROUTER_BASE_URL}${endpoint}`,
    {
      method: "POST",
      headers: getOpenRouterHeaders(true),
      body: JSON.stringify(body),
    },
    timeoutMs
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const upstreamMsg =
      data?.error?.metadata?.raw ||
      data?.error?.message ||
      data?.message ||
      `OpenRouter request failed (${response.status})`;
    const err = new Error(String(upstreamMsg)) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }

  return data;
}

interface OpenRouterChatOptions {
  fallbackModel?: string;
  deadlineMs?: number;
  firstTokenTimeoutMs?: number;
  allowFallback?: boolean;
  includeReasoningLow?: boolean;
}

async function executeStreamedChat(
  body: Record<string, any>,
  totalTimeoutMs: number,
  firstTokenTimeoutMs: number
) {
  const controller = new AbortController();
  let timedOutReason = "";
  let receivedFirstContent = false;

  const overallTimer = setTimeout(() => {
    timedOutReason = `OpenRouter response exceeded ${Math.round(totalTimeoutMs / 1000)}s limit.`;
    controller.abort();
  }, Math.max(4000, totalTimeoutMs));

  let firstTokenTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    if (!receivedFirstContent) {
      timedOutReason = `Model stalled for ${Math.round(firstTokenTimeoutMs / 1000)}s before responding.`;
      controller.abort();
    }
  }, Math.max(4000, Math.min(firstTokenTimeoutMs, totalTimeoutMs)));

  const clearFirstTokenTimer = () => {
    if (firstTokenTimer) {
      clearTimeout(firstTokenTimer);
      firstTokenTimer = null;
    }
  };

  try {
    const response = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: getOpenRouterHeaders(true),
      body: JSON.stringify({
        ...body,
        stream: true,
        usage: { include: true },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const upstreamMsg =
        errData?.error?.metadata?.raw ||
        errData?.error?.message ||
        errData?.message ||
        `OpenRouter request failed (${response.status})`;
      const err = new Error(String(upstreamMsg)) as Error & { status?: number };
      err.status = response.status;
      throw err;
    }

    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    // If OpenRouter/provider returns non-streamed JSON, handle it seamlessly
    if (contentType.includes("application/json") || !response.body) {
      clearFirstTokenTimer();
      const jsonData = await response.json().catch(() => ({}));
      return jsonData;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let fullContent = "";
    let usage: any = null;
    const annotations: any[] = [];
    let streamError: string | null = null;

    const processLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line || line.startsWith(":")) return;
      if (!line.startsWith("data:")) return;
      const payloadStr = line.slice(5).trim();
      if (!payloadStr || payloadStr === "[DONE]") return;

      try {
        const chunk = JSON.parse(payloadStr);
        if (chunk?.error) {
          streamError = String(
            chunk.error?.metadata?.raw || chunk.error?.message || "OpenRouter stream error"
          );
          return;
        }
        if (chunk?.usage) {
          usage = chunk.usage;
        }
        const choice = chunk?.choices?.[0];
        const delta = choice?.delta || choice?.message;
        if (delta) {
          const piece = extractTextFromMessageContent(delta.content);
          if (piece) {
            if (!receivedFirstContent) {
              receivedFirstContent = true;
              clearFirstTokenTimer();
            }
            fullContent += piece;
          } else if (delta.reasoning || delta.reasoning_content) {
            // Reset first-token watchdog once model is actively generating, bounded by overallTimer
            if (!receivedFirstContent) {
              receivedFirstContent = true;
              clearFirstTokenTimer();
            }
          }
          if (Array.isArray(delta.annotations)) {
            annotations.push(...delta.annotations);
          }
        }
        if (Array.isArray(choice?.message?.annotations)) {
          annotations.push(...choice.message.annotations);
        }
      } catch {
        // Ignore partial/keepalive frames
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx = buffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        processLine(line);
        newlineIdx = buffer.indexOf("\n");
      }
    }

    if (buffer.trim()) {
      processLine(buffer);
    }

    if (streamError && !fullContent) {
      const err = new Error(streamError) as Error & { status?: number };
      err.status = 502;
      throw err;
    }

    return {
      choices: [
        {
          message: {
            role: "assistant",
            content: fullContent,
            annotations,
          },
        },
      ],
      usage,
    };
  } catch (err: any) {
    if (err?.name === "AbortError") {
      const timeoutErr = new Error(
        timedOutReason || "OpenRouter request timed out."
      ) as Error & { status?: number };
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(overallTimer);
    clearFirstTokenTimer();
  }
}

/**
 * Executes an OpenRouter chat completion using SSE streaming, capped reasoning effort,
 * throughput-sorted provider routing, graceful 400 parameter stripping, and automatic
 * fast fallback before serverless timeout ceilings.
 */
async function openRouterChat(
  body: Record<string, any>,
  options: OpenRouterChatOptions = {}
): Promise<{ data: any; usedModel: string }> {
  const totalBudgetMs = IS_SERVERLESS ? 51_000 : 120_000;
  const deadline = options.deadlineMs || Date.now() + totalBudgetMs;
  const fallbackModel = options.fallbackModel || FAST_CHAT_FALLBACK_MODEL;
  const allowFallback = options.allowFallback !== false;
  const includeReasoningLow = options.includeReasoningLow !== false;

  const basePayload: Record<string, any> = {
    ...body,
    provider: { sort: "throughput" },
  };
  if (includeReasoningLow && !basePayload.reasoning) {
    basePayload.reasoning = { effort: "low", exclude: true };
  }

  const runWithParamFallback = async (
    payload: Record<string, any>,
    attemptTimeoutMs: number,
    firstTokMs: number
  ) => {
    try {
      return await executeStreamedChat(payload, attemptTimeoutMs, firstTokMs);
    } catch (err: any) {
      if (Number(err?.status || 0) === 400) {
        const remaining = deadline - Date.now();
        if (remaining < 5000) throw err;
        // Strip optional tuning keys (reasoning, provider, strict response_format) and retry cleanly
        const stripped: Record<string, any> = {
          model: payload.model,
          messages: payload.messages,
        };
        if (payload.plugins) stripped.plugins = payload.plugins;
        if (payload.max_tokens) stripped.max_tokens = payload.max_tokens;
        return await executeStreamedChat(
          stripped,
          Math.min(attemptTimeoutMs, remaining - 1500),
          Math.min(firstTokMs, remaining - 2000)
        );
      }
      throw err;
    }
  };

  const remainingForPrimary = deadline - Date.now();
  const canFallbackModel =
    allowFallback &&
    Boolean(fallbackModel) &&
    String(body.model || "") !== fallbackModel;

  // Reserve ~18s for fast fallback on Vercel when the chosen model isn't already the fast fallback
  const primaryCapMs = canFallbackModel
    ? Math.max(12_000, remainingForPrimary - (IS_SERVERLESS ? 17_000 : 25_000))
    : Math.max(8_000, remainingForPrimary - 1500);
  const firstTokenMs =
    options.firstTokenTimeoutMs ||
    (canFallbackModel
      ? IS_SERVERLESS
        ? 20_000
        : 40_000
      : IS_SERVERLESS
        ? 35_000
        : 60_000);

  try {
    const data = await runWithParamFallback(basePayload, primaryCapMs, firstTokenMs);
    return { data, usedModel: String(body.model || "") };
  } catch (primaryErr: any) {
    const remaining = deadline - Date.now();
    if (
      canFallbackModel &&
      remaining >= 10_000 &&
      isTimeoutOrTransientError(primaryErr)
    ) {
      console.warn(
        `Primary model ${body.model} failed/timed out (${primaryErr?.message}); falling back to ${fallbackModel} with ${Math.round(remaining / 1000)}s remaining.`
      );
      const fallbackPayload: Record<string, any> = {
        ...basePayload,
        model: fallbackModel,
      };
      const data = await runWithParamFallback(
        fallbackPayload,
        Math.max(8_000, remaining - 1500),
        Math.max(7_000, remaining - 2500)
      );
      return { data, usedModel: fallbackModel };
    }
    throw primaryErr;
  }
}

function formatApiError(error: any, defaultMessage: string) {
  const rawMessage = String(error?.message || "");
  const rawStatus = Number(error?.status || 0);

  if (rawMessage.includes("OPENROUTER_API_KEY is not configured")) {
    return { status: 500, message: rawMessage };
  }
  if (rawStatus === 401 || rawStatus === 403) {
    return {
      status: rawStatus,
      message:
        "OpenRouter authentication failed. Please verify OPENROUTER_API_KEY in your environment variables.",
    };
  }
  if (rawStatus === 402) {
    return {
      status: 402,
      message:
        "Insufficient OpenRouter credits for this model. Switch to a lower-cost or Free preset, or add credits on OpenRouter.",
    };
  }
  if (rawStatus === 429) {
    return {
      status: 429,
      message:
        "OpenRouter rate limit reached for this model. Try again shortly or pick another preset model.",
    };
  }
  if (rawStatus === 404) {
    return {
      status: 404,
      message: `Selected model is currently unavailable on OpenRouter. Try selecting another model preset. (${rawMessage})`,
    };
  }
  if (rawStatus === 504 || rawStatus === 408 || error?.name === "AbortError") {
    return {
      status: 504,
      message:
        rawMessage ||
        "The AI request timed out on OpenRouter. Please try again or switch to a faster model preset.",
    };
  }

  return {
    status: rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500,
    message: rawMessage || defaultMessage,
  };
}

function extractTextFromMessageContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part: any) => (typeof part?.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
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

function parseJsonResponse(rawText: string) {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("Model returned invalid JSON.");
  }
}

interface SourcePayload {
  id: string;
  type: "AUDIO" | "TEXT" | "IMAGE";
  content: string;
  mimeType?: string;
  name: string;
  transcription?: string;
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
        model: preset.id,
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

      const { data, usedModel } = await openRouterChat(payload);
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
      console.error("Book agent error:", error);
      const formatted = formatApiError(error, "The book agent could not respond.");
      res.status(formatted.status).json({ error: formatted.message });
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
        model: preset.id,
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

      const { data, usedModel } = await openRouterChat(trendsSchemaPayload, {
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
      console.error("Trend research error:", error);
      const formatted = formatApiError(error, "Failed to research trends.");
      res.status(formatted.status).json({ error: formatted.message });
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
        {
          model: preset.id,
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
        { fallbackModel: "google/gemini-2.5-flash" }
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
      console.error("Transcription error:", error);
      const formatted = formatApiError(error, "Failed to transcribe audio.");
      res.status(formatted.status).json({ error: formatted.message });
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
        {
          model: preset.id,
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
        { fallbackModel: "google/gemini-2.5-flash" }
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
      console.error("Enhance transcript error:", error);
      const formatted = formatApiError(error, "Failed to enhance voice note.");
      res.status(formatted.status).json({ error: formatted.message });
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
        model: preset.id,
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

      const { data, usedModel } = await openRouterChat(payload);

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
      console.error("Character extraction error:", error);
      const formatted = formatApiError(
        error,
        "Failed to extract characters from notes."
      );
      res.status(formatted.status).json({ error: formatted.message });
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
        model: preset.id,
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

      const { data, usedModel } = await openRouterChat(payload);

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
      console.error("Photo character analysis error:", error);
      const formatted = formatApiError(
        error,
        "Failed to analyze uploaded character photo."
      );
      res.status(formatted.status).json({ error: formatted.message });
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
        model: preset.id,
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

      const { data, usedModel } = await openRouterChat(payload);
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
      console.error("Character DNA extraction error:", error);
      const formatted = formatApiError(
        error,
        "Failed to build Character Visual DNA."
      );
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 3. Book Outline & Children's Storyboard Generation
  router.post("/outline", async (req: Request, res: Response) => {
    try {
      const {
        sources = [],
        customInstruction,
        model,
        mode = "standard",
        childrensConfig,
        characterBible = [],
        preferredLayoutMode = "full-bleed",
      } = (req.body || {}) as {
        sources?: SourcePayload[];
        customInstruction?: string;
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
            : "No pre-defined character bible entries were provided; invent consistent recurring visual details (clothing, colors, hair/fur) and repeat them faithfully in every illustrationPrompt.";

        let promptText = `You are an award-winning children's picture book author and art director.
Transform the provided source materials into a complete, print-ready page-by-page Children's Book Storyboard.

TARGET FORMAT & PAGE MATH:
- Target Total Book Length: ${targetPageCount} pages (including 4 front/back matter pages: Title Page, Copyright/Dedication, and Closing End Page).
- Generate EXACTLY ${targetEntries} story ${isFacingDefault ? "spreads (each using layout \"facing-text-left-art-right\", which spans 2 interior pages so " + targetEntries + " × 2 + 4 = " + targetPageCount + " pages)" : "fully illustrated pages (EVERY SINGLE STORY PAGE MUST HAVE ITS OWN FULL-COLOR ARTWORK using \"full-bleed-text-bottom\", \"full-bleed-text-top\", or \"framed-vignette\", so " + targetEntries + " + 4 = " + targetPageCount + " pages)"}.
- Age Group: ${ageGuidance[ageGroup] || ageGuidance["3-5"]}
- Storytelling Style: ${storyStyleGuidance[storyStyle] || storyStyleGuidance["rhyming"]}
- Locked Global Art Style: ${artStylePrompt}

${characterBibleText}

STRICT RULES FOR EVERY PAGE:
1. "storyText": Clean, joyful read-aloud story text formatted with line breaks where natural for reading aloud.
2. "illustrationPrompt": Concise, vivid 2-3 sentence visual art brief describing character poses/expressions (keeping locked visual details of present characters consistent), setting, lighting, framing, and open negative space for text. MUST end with: "No text, letters, words, logos, or watermarks inside the illustration."
3. "characterIds": Array of matching IDs from the Character Bible above who appear in that scene (use [] if none from the list appear).
4. "layout": ${isFacingDefault ? 'Use "facing-text-left-art-right" on every spread so the book lands cleanly on ' + targetPageCount + " interior pages." : 'Every single page MUST be illustrated with art: choose ONLY from "full-bleed-text-bottom", "full-bleed-text-top", or "framed-vignette" (NEVER use "facing-text-left-art-right") so every page has full artwork and the book lands cleanly on ' + targetPageCount + " pages."}

Return ONLY valid JSON matching this exact schema (no markdown fences, no commentary):
{
  "title": "Enchanting children's book title",
  "description": "Warm 2-3 sentence back-cover synopsis",
  "dedication": "A sweet 1-sentence dedication (e.g., For every little dreamer who looks up at the stars.)",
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
          model: preset.id,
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
                          enum: [
                            "full-bleed-text-bottom",
                            "full-bleed-text-top",
                            "facing-text-left-art-right",
                            "framed-vignette",
                          ],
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
                required: ["title", "description", "dedication", "pages"],
                additionalProperties: false,
              },
            },
          },
        };

        const { data, usedModel } = await openRouterChat(storyboardPayload);

        const rawText = extractTextFromMessageContent(
          data?.choices?.[0]?.message?.content
        );
        if (!rawText) {
          throw new Error(
            "AI returned an empty storyboard. Please check your source notes and try again."
          );
        }

        const parsed = parseJsonResponse(rawText);
        const allowedLayouts = new Set([
          "full-bleed-text-bottom",
          "full-bleed-text-top",
          "facing-text-left-art-right",
          "framed-vignette",
        ]);

        const pages = Array.isArray(parsed?.pages)
          ? parsed.pages.map((p: any, idx: number) => {
              const rawLayout = String(p?.layout || "").trim();
              let safeLayout = allowedLayouts.has(rawLayout)
                ? rawLayout
                : isFacingDefault
                  ? "facing-text-left-art-right"
                  : "full-bleed-text-bottom";
              // Guarantee every page is illustrated with art when full-bleed mode is selected
              if (!isFacingDefault && safeLayout === "facing-text-left-art-right") {
                safeLayout = "full-bleed-text-bottom";
              }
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
                      .map((id: any) => String(id))
                      .filter((id: string) => validCharIds.has(id))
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
            pages,
          },
          usage: extractUsage(data, usedModel),
        });
        return;
      }

      // Standard book outline path (unchanged behavior)
      let promptText = `You are a professional book editor. Analyze the provided source materials to create a comprehensive book outline.

The source material may include text notes, audio transcripts, and visual references (images).
Your job is to find the narrative arc, themes, and key events to structure a cohesive non-fiction or fiction book.

STRUCTURE REQUIREMENTS:
1. Introduction: Include a distinct "Introduction" chapter first (assign it chapterNumber: 0). This section MUST set the context, tone, and hook the reader. It MUST NOT summarize the entire book's plot or ending.
2. Chapter 1: Begin the actual narrative or main content here, following the Introduction.
3. Subsequent Chapters: Develop the story/content step-by-step.

If images are provided, incorporate their visual details (settings, characters, mood) into the descriptions and summaries.

Return ONLY valid JSON matching this exact structure (no markdown fences, no commentary):
{
  "title": "A creative and engaging title for the book",
  "description": "A compelling synopsis of the book",
  "chapters": [
    { "chapterNumber": 0, "title": "Introduction title", "summary": "Detailed points to cover" },
    { "chapterNumber": 1, "title": "Chapter 1 title", "summary": "Detailed plot points to cover" }
  ]
}`;

      if (customInstruction && customInstruction.trim()) {
        promptText += `\n\nIMPORTANT SPECIAL INSTRUCTIONS:\nThe user has provided specific guidance for this outline: "${customInstruction}".\nYou must prioritize this request when structuring the book.`;
      }

      const contentParts = buildMultimodalUserParts(promptText, sources);

      const outlinePayload = {
        model: preset.id,
        messages: [{ role: "user", content: contentParts }],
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
                          "Detailed plot points to cover in this chapter.",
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

      const { data, usedModel } = await openRouterChat(outlinePayload);

      const rawText = extractTextFromMessageContent(
        data?.choices?.[0]?.message?.content
      );

      if (!rawText) {
        throw new Error(
          "AI returned an empty response. Please try again or check your source material."
        );
      }

      const outline = parseJsonResponse(rawText);

      res.json({
        outline,
        usage: extractUsage(data, usedModel),
      });
    } catch (error: any) {
      console.error("Outline generation error:", error);
      const formatted = formatApiError(error, "Failed to generate outline.");
      res.status(formatted.status).json({ error: formatted.message });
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
        finalPrompt = `Targeted image-to-image character consistency edit. Reference 1 is the current storybook page illustration whose background, lighting, framing, scenery, and open text space MUST be preserved. Any subsequent reference image(s) are authoritative character turnaround sheets—match their exact faces, left/right markings, colors, outfits, and proportions. Render ONE continuous storybook scene with ZERO split-screen grids, ZERO turnaround poses, and ZERO text/letters.\n\n${refHeaderPrefix}${finalPrompt}`;
      } else if (safeMode === "character-sheet" && safeRefs.length > 0) {
        finalPrompt = `Transform the real person, dog, or pet in the attached reference photo into an adorable, expressive illustrated children's book cartoon character that unmistakably resembles them—preserving exact fur markings, breed, ears, and collar (for pets) or hair color/style, skin tone, facial features, glasses, and outfit (for people)—rendered fully as a hand-illustrated storybook cartoon (NOT a photograph).\n\n${refHeaderPrefix}${finalPrompt}`;
      } else if (safeMode === "childrens-illustration" && safeRefs.length > 0) {
        finalPrompt = `STRICT MULTI-REFERENCE CHARACTER CONSISTENCY: Use the attached ordered turnaround reference image(s) to preserve exact character faces, left/right markings, proportions, colors, and active outfits in ONE unified storybook scene. NEVER draw a split-screen grid, turnaround lineup, or baked-in text.\n\n${refHeaderPrefix}${finalPrompt}`;
      } else if (safeMode === "cover" && safeRefs.length > 0) {
        finalPrompt = `STRICT MULTI-REFERENCE CHARACTER CONSISTENCY: Use the attached ordered turnaround reference image(s) to preserve exact character faces, left/right markings, proportions, colors, and outfits on this single flat 2D front cover scene. NEVER draw a split-screen grid or turnaround pose lineup.\n\n${refHeaderPrefix}${finalPrompt}`;
      }

      const imageDeadline = Date.now() + (IS_SERVERLESS ? 52_000 : 110_000);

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
        if (totalRefs <= 0) return [0];
        const steps = new Set<number>([totalRefs]);
        if (totalRefs > 3) steps.add(3);
        if (totalRefs > 2 && safeMode === "fix-character") steps.add(2);
        if (totalRefs > 1) steps.add(1);
        steps.add(0);
        return Array.from(steps).sort((a, b) => b - a);
      };

      const callImageModel = async (targetModelId: string, timeoutMs: number) => {
        const refSchedule = buildRefSchedule(safeRefs.length);
        let lastParamErr: any = null;

        for (let idx = 0; idx < refSchedule.length; idx++) {
          const refCount = refSchedule[idx];
          const rem = imageDeadline - Date.now();
          if (idx > 0 && rem < 6000) break;

          try {
            const result = await openRouterPostJson(
              "/chat/completions",
              buildPayload(targetModelId, refCount, true),
              Math.min(timeoutMs, Math.max(5000, rem - 1500))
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
            const isParamRejection = status === 400 || status === 422;
            if (!isParamRejection) {
              throw err;
            }
            lastParamErr = err;
          }
        }

        // Final parameter fallback: retry without explicit image_config.aspect_ratio
        const remFinal = imageDeadline - Date.now();
        if (lastParamErr && remFinal >= 6000) {
          warning =
            safeRefs.length > 0
              ? "Model fell back to default aspect ratio and text descriptors for this preset."
              : "Model fell back to default aspect ratio for this preset.";
          return await openRouterPostJson(
            "/chat/completions",
            buildPayload(targetModelId, 0, false),
            Math.min(timeoutMs, remFinal - 1500)
          );
        }

        throw lastParamErr || new Error("Image model rejected request parameters.");
      };

      let data: any;
      let warning: string | undefined;
      let usedModelId = preset.id;
      const canImageFallback = preset.id !== FAST_IMAGE_FALLBACK_MODEL;
      const primaryImageTimeout = canImageFallback
        ? IS_SERVERLESS
          ? 34_000
          : 70_000
        : IS_SERVERLESS
          ? 48_000
          : 90_000;

      try {
        data = await callImageModel(preset.id, primaryImageTimeout);
      } catch (imgErr: any) {
        const rem = imageDeadline - Date.now();
        if (canImageFallback && rem >= 12_000 && isTimeoutOrTransientError(imgErr)) {
          console.warn(
            `Image model ${preset.id} timed out/failed (${imgErr?.message}); falling back to ${FAST_IMAGE_FALLBACK_MODEL}.`
          );
          usedModelId = FAST_IMAGE_FALLBACK_MODEL;
          warning = `Switched to fast image fallback (${FAST_IMAGE_FALLBACK_MODEL}) because ${preset.name} took too long.`;
          data = await callImageModel(FAST_IMAGE_FALLBACK_MODEL, Math.max(10_000, rem - 1500));
        } else {
          throw imgErr;
        }
      }

      const message = data?.choices?.[0]?.message;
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

      if (!imageSourceUrl) {
        res
          .status(500)
          .json({ error: "No image data found in OpenRouter response." });
        return;
      }

      let base64Image = "";
      let mimeType = "image/png";

      if (imageSourceUrl.startsWith("data:")) {
        const match = imageSourceUrl.match(/^data:([^;]+);base64,(.+)$/s);
        if (!match) {
          throw new Error("Invalid base64 image data returned by OpenRouter.");
        }
        mimeType = match[1];
        base64Image = match[2];
      } else if (isSafeExternalHttpsUrl(imageSourceUrl)) {
        const imgResp = await fetchWithTimeout(
          imageSourceUrl,
          { redirect: "error" },
          Math.max(8_000, imageDeadline - Date.now())
        );
        if (!imgResp.ok) {
          throw new Error("Failed to download generated image asset.");
        }
        const rawContentType = (imgResp.headers.get("content-type") || "image/png").split(";")[0].trim().toLowerCase();
        if (!rawContentType.startsWith("image/")) {
          throw new Error("Returned asset is not a valid image.");
        }
        mimeType = rawContentType;
        const buf = Buffer.from(await imgResp.arrayBuffer());
        base64Image = buf.toString("base64");
      } else {
        throw new Error("Unsupported image URL returned by model.");
      }

      res.json({
        image: base64Image,
        mimeType,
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
      console.error("Image generation error:", error);
      const formatted = formatApiError(error, "Failed to generate image.");
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 5. Chapter Writing
  router.post("/chapter", async (req: Request, res: Response) => {
    try {
      const {
        chapter,
        outline,
        sources = [],
        style = "standard",
        model,
      } = (req.body || {}) as {
        chapter?: ChapterOutlinePayload;
        outline?: BookOutlinePayload;
        sources?: SourcePayload[];
        style?: string;
        model?: string;
      };

      if (!chapter || !outline) {
        res.status(400).json({ error: "Missing chapter or outline data." });
        return;
      }

      const preset = resolveAllowedModel("writing", model);
      const isIntro = chapter.chapterNumber === 0;
      const chapterLabel = isIntro
        ? "Introduction"
        : `Chapter ${chapter.chapterNumber}`;

      const styleInstructions: Record<string, string> = {
        standard: "Write in a clear, engaging, and professional manner.",
        literary: "Use rich descriptions, metaphors, and elevated prose.",
        humorous: "Be witty, light-hearted, and entertaining.",
        technical: "Be precise, factual, and educational.",
        simple:
          "Use simple vocabulary and direct sentence structures for high readability.",
        sarcastic:
          "Write in a highly sarcastic, witty manner with adult humor and a cynical, sharp tone. Do not be afraid to be edgy.",
      };

      const contextIntro = `You are a best-selling author. Write the full content for the ${chapterLabel}: "${chapter.title}".
         
Book Title: ${outline.title}
Book Description: ${outline.description}

Summary/Goals for this section: ${chapter.summary}

Writing Style: ${styleInstructions[style] || styleInstructions["standard"]}

Instructions:
- Write in an engaging, high-quality literary style matching the requested tone.
- Ensure continuity with the overall book theme.
- Use the source material as the factual/narrative basis but expand creatively.
- Format with Markdown (headers, paragraphs). Do NOT repeat the chapter title as an H1 heading at the very top.
- If images are provided in the source material, use them to vividly describe scenes, characters, or items.
${
  isIntro
    ? "- IMPORTANT: This is the Introduction. Focus on setting the stage, introducing the world/characters, and hooking the reader. Do NOT summarize the entire plot."
    : ""
}`;

      const contentParts = buildMultimodalUserParts(contextIntro, sources, 5000);

      const chapterDeadline = Date.now() + (IS_SERVERLESS ? 52_000 : 120_000);
      const { data, usedModel } = await openRouterChat(
        {
          model: preset.id,
          messages: [{ role: "user", content: contentParts }],
        },
        { deadlineMs: chapterDeadline }
      );

      const content = extractTextFromMessageContent(
        data?.choices?.[0]?.message?.content
      );

      res.json({
        content,
        usage: extractUsage(data, usedModel),
      });
    } catch (error: any) {
      console.error("Chapter writing error:", error);
      const formatted = formatApiError(error, "Failed to write chapter.");
      res.status(formatted.status).json({ error: formatted.message });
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
      } = (req.body || {}) as {
        currentContent?: string;
        instruction?: string;
        model?: string;
        mode?: "standard" | "childrens-page";
        storyStyle?: string;
        ageGroup?: string;
      };

      if (typeof currentContent !== "string" || !currentContent.trim() || typeof instruction !== "string" || !instruction.trim()) {
        res.status(400).json({ error: "Missing content or instruction." });
        return;
      }

      const preset = resolveAllowedModel("editing", model);
      const isChildrensPage = mode === "childrens-page";

      const prompt = isChildrensPage
        ? `You are an expert children's picture book editor.
Target Age Group: ${ageGroup || "3-5"}
Storytelling Style: ${storyStyle || "rhyming"}

Task: ${instruction}

Current Page Text:
${currentContent}

Rules:
- Keep the text concise, punchy, and tailored for reading aloud to ages ${ageGroup || "3-5"} (typically 1-4 short sentences).
- ${storyStyle === "rhyming" ? "Preserve natural, musical rhyme and bouncy read-aloud meter." : "Keep warm, clear read-aloud rhythm."}
- Return ONLY the rewritten story page text with no markdown headings, quotes, or conversational filler.`
        : `You are an expert book editor.

Task: ${instruction}

Current Text:
${currentContent}

Return ONLY the rewritten text in Markdown format. Do not add conversational filler.`;

      const { data, usedModel } = await openRouterChat({
        model: preset.id,
        messages: [
          {
            role: "user",
            content: prompt,
          },
        ],
      });

      const content =
        extractTextFromMessageContent(data?.choices?.[0]?.message?.content) ||
        currentContent;

      res.json({
        content: content.trim(),
        usage: extractUsage(data, usedModel),
      });
    } catch (error: any) {
      console.error("Refine text error:", error);
      const formatted = formatApiError(error, "Failed to refine chapter text.");
      res.status(formatted.status).json({ error: formatted.message });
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

      const response = await fetchWithTimeout(
        `${OPENROUTER_BASE_URL}/audio/speech`,
        {
          method: "POST",
          headers: getOpenRouterHeaders(true),
          body: JSON.stringify({
            model: preset.id,
            input: text.slice(0, 4096),
            voice: safeVoice,
            response_format: "wav",
          }),
        },
        IS_SERVERLESS ? 48_000 : 90_000
      );

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        const err = new Error(
          errData?.error?.message ||
            `Speech generation failed (${response.status})`
        ) as Error & { status?: number };
        err.status = response.status;
        throw err;
      }

      const audioBuffer = Buffer.from(await response.arrayBuffer());
      if (audioBuffer.length === 0) {
        res.status(500).json({ error: "No audio data generated." });
        return;
      }

      res.json({
        audio: audioBuffer.toString("base64"),
        mimeType: response.headers.get("content-type") || "audio/wav",
        usage: {
          model: preset.id,
          inputCount: text.length,
          outputCount: 0,
        },
      });
    } catch (error: any) {
      console.error("TTS generation error:", error);
      const formatted = formatApiError(error, "Failed to generate speech.");
      res.status(formatted.status).json({ error: formatted.message });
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
