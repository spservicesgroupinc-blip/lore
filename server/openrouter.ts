import {
  BALANCED_WRITING_MODEL,
  DEFAULT_MODEL_PREFERENCES,
  FAST_GEMINI_MODEL,
  FREE_CHAT_ROUTER,
  MODEL_PRESETS,
  isFreeModel,
} from "../services/models.js";
import type { ModelPreset, ModelTask } from "../services/models.js";

const BASE_URL = "https://openrouter.ai/api/v1";
export const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
export const AI_REQUEST_BUDGET_MS = IS_SERVERLESS ? 52_000 : 120_000;

export class OpenRouterError extends Error {
  attemptedModels?: string[];

  constructor(
    readonly status: number,
    message: string,
    readonly retryAfter?: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "OpenRouterError";
  }
}

function headers() {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) {
    throw new OpenRouterError(500, "OPENROUTER_API_KEY is not configured on the server.", undefined, "configuration");
  }
  return {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    "HTTP-Referer": process.env.OPENROUTER_SITE_URL || process.env.APP_URL ||
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "https://lore.app"),
    "X-Title": "Lore",
  };
}

function upstreamError(status: number, error: any, retryAfter?: string | null, rateLimitReset?: string | null) {
  const code = Number(error?.code);
  const resolved = status >= 400 ? status : code >= 400 && code < 600 ? code : 502;
  const raw = typeof error?.message === "string" ? error.message : "";
  const limitSource = error?.metadata?.limit_source;
  let reason = resolved >= 500 ? "provider_unavailable" : "invalid_request";
  let message = `OpenRouter could not complete the request (${resolved}).`;
  if ((resolved === 400 || resolved === 422) && /content.filter|moderat|safety polic/i.test(raw)) {
    reason = "content_filtered";
    message = "The provider blocked this response. Review the content and try again.";
  } else if (resolved === 400 || resolved === 422) {
    message = /context|too (long|large)|token limit/i.test(raw)
      ? "This request exceeds the model's input limit. Try a shorter section or fewer attachments."
      : "OpenRouter rejected the request. Check the input or try another model in AI settings.";
  } else if (resolved === 401 || resolved === 403) {
    reason = "access_denied";
    message = "OpenRouter denied the request. Check the API key and account permissions.";
  } else if (resolved === 402) {
    const busy = limitSource === "openrouter_in_flight_budget" || error?.metadata?.reason === "in_flight_budget_exhausted";
    reason = busy ? "account_busy" : "insufficient_credits";
    message = busy ? "OpenRouter is already processing too many paid requests. Wait for those requests to finish." :
      "OpenRouter credits or the key spending limit are insufficient. Choose a free preset where available or check your OpenRouter balance.";
  } else if (resolved === 404) {
    reason = "provider_unavailable";
    message = "OpenRouter has no available provider for this model. Try a different model in AI settings.";
  } else if (resolved === 429) {
    const providerLimit = limitSource === "upstream_provider_shared_pool" || (!limitSource && /upstream|provider/i.test(raw));
    const accountLimit = !providerLimit && (Boolean(limitSource || retryAfter) || /quota|per.day|account|daily/i.test(raw));
    reason = accountLimit ? "account_rate_limit" : "provider_rate_limit";
    message = accountLimit ? "OpenRouter's account rate limit was reached. Wait before retrying and check your quota if it persists." :
      "The model's provider is rate-limited. Try again shortly.";
    if (!retryAfter && accountLimit && rateLimitReset && /^\d{13}$/.test(rateLimitReset)) {
      const seconds = Math.ceil((Number(rateLimitReset) - Date.now()) / 1000);
      if (seconds > 0) retryAfter = String(seconds);
    }
  } else if (resolved === 408 || resolved === 504 || resolved === 524) {
    reason = "upstream_timeout";
    message = "OpenRouter or its provider timed out. Try again shortly or choose a faster preset.";
  }
  const retry = retryAfter && (/^\d{1,8}$/.test(retryAfter) || Number.isFinite(Date.parse(retryAfter)))
    ? retryAfter : undefined;
  return new OpenRouterError(resolved, message, retry, reason);
}

async function readResponseError(response: Response) {
  const data = await response.json().catch(() => null);
  return upstreamError(response.status, data?.error, response.headers.get("retry-after"), response.headers.get("x-ratelimit-reset"));
}

export async function fetchAndRead<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  read: (response: Response, receivedContent: () => void) => Promise<T>,
  firstContentMs?: number,
): Promise<T> {
  const controller = new AbortController();
  const timeout = (firstOutput = false) => firstOutput
    ? new OpenRouterError(504, "The model took too long to start responding.", undefined, "first_output_timeout")
    : new OpenRouterError(504, "The model did not finish within Lore's request limit. Try a shorter section or a faster preset.", undefined, "request_timeout");
  if (timeoutMs <= 0) throw timeout();
  const timer = setTimeout(() => controller.abort(timeout()), timeoutMs);
  const firstTimer = firstContentMs === undefined ? undefined : setTimeout(() => controller.abort(timeout(true)), firstContentMs);
  const receivedContent = () => clearTimeout(firstTimer);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const result = await read(response, receivedContent);
    if (controller.signal.aborted) throw controller.signal.reason;
    return result;
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason;
    if (error instanceof TypeError) {
      throw new OpenRouterError(502, "The connection to OpenRouter was interrupted. Try again shortly.", undefined, "provider_unavailable");
    }
    throw error;
  } finally {
    clearTimeout(timer);
    receivedContent();
  }
}

function post<T>(
  endpoint: string,
  body: Record<string, unknown>,
  timeoutMs: number,
  read: (response: Response, receivedContent: () => void) => Promise<T>,
  firstContentMs?: number,
) {
  return fetchAndRead(`${BASE_URL}${endpoint}`, {
    method: "POST", headers: headers(), body: JSON.stringify(body),
  }, timeoutMs, async (response, receivedContent) => {
    if (!response.ok) throw await readResponseError(response);
    return read(response, receivedContent);
  }, firstContentMs);
}

async function readJson(response: Response) {
  const data = await response.json().catch(() => null);
  if (data?.error) throw upstreamError(response.status, data.error, response.headers.get("retry-after"), response.headers.get("x-ratelimit-reset"));
  if (!data || typeof data !== "object") {
    throw new OpenRouterError(502, "OpenRouter returned an unreadable response. Try again shortly.");
  }
  return data;
}

export function openRouterPostJson(endpoint: string, body: Record<string, unknown>, timeoutMs: number) {
  return post(endpoint, body, timeoutMs, readJson);
}

export function openRouterSpeech(body: Record<string, unknown>, timeoutMs: number) {
  return post("/audio/speech", body, timeoutMs, async (response) => {
    const mimeType = response.headers.get("content-type") || "audio/wav";
    if (mimeType.includes("json")) {
      await readJson(response);
      throw new OpenRouterError(502, "OpenRouter returned no playable narration.");
    }
    const audio = Buffer.from(await response.arrayBuffer());
    if (audio.length === 0 || (!mimeType.startsWith("audio/") && !mimeType.startsWith("application/octet-stream"))) {
      throw new OpenRouterError(502, "OpenRouter returned no playable narration.");
    }
    return { audio, mimeType };
  });
}

interface CatalogModel {
  id: string;
  architecture?: { input_modalities?: string[]; output_modalities?: string[] };
  pricing?: { prompt?: string; completion?: string };
  supported_parameters?: string[];
}

const catalogs = new Map<boolean, {
  models?: Map<string, CatalogModel>;
  checkedAt?: number;
  refreshAt: number;
  pending?: Promise<Map<string, CatalogModel> | undefined>;
}>();
const unavailableUntil = new Map<string, number>();
const slowUntil = new Map<string, number>();

async function getCatalog(speech: boolean) {
  let cache = catalogs.get(speech);
  if (!cache) {
    cache = { refreshAt: 0 };
    catalogs.set(speech, cache);
  }
  if (cache.pending) return cache.pending;
  if (Date.now() < cache.refreshAt) return cache.models;
  const entry = cache;
  entry.pending = (async () => {
    try {
      const path = speech ? "/models?output_modalities=speech" : "/models";
      const models = await fetchAndRead(`${BASE_URL}${path}`, {}, 2_000, async (response) => {
        if (!response.ok) throw new Error("Catalog unavailable");
        const { data } = await response.json();
        if (!Array.isArray(data) || !data.length) throw new Error("Catalog unavailable");
        return new Map<string, CatalogModel>(data.filter((model) => typeof model?.id === "string").map((model) => [model.id, model]));
      });
      if (!models.size) throw new Error("Catalog unavailable");
      entry.models = models;
      entry.checkedAt = Date.now();
      entry.refreshAt = Date.now() + 5 * 60_000;
    } catch {
      if (Date.now() - (entry.checkedAt ?? 0) > 30 * 60_000) entry.models = undefined;
      entry.refreshAt = Date.now() + 30_000;
    }
    return entry.models;
  })().finally(() => { entry.pending = undefined; });
  return entry.pending;
}

const PAID_FALLBACKS: Record<ModelTask, string[]> = {
  writing: [FAST_GEMINI_MODEL, "deepseek/deepseek-v4.1-flash", BALANCED_WRITING_MODEL],
  editing: [FAST_GEMINI_MODEL, BALANCED_WRITING_MODEL, "deepseek/deepseek-v4.1-flash"],
  transcription: [FAST_GEMINI_MODEL, BALANCED_WRITING_MODEL],
  image: ["google/gemini-3.1-flash-lite-image", DEFAULT_MODEL_PREFERENCES.image, "openai/gpt-5.4-image-2"],
  tts: [DEFAULT_MODEL_PREFERENCES.tts, "google/gemini-3.8-flash-tts", "google/gemini-2.5-flash-tts"],
};
const FREE_WRITING_MODEL = "google/gemma-4-31b-it:free";

function modelAvailable(
  catalog: Map<string, CatalogModel> | undefined,
  id: string,
  output: string,
  inputs: string[],
) {
  if ((unavailableUntil.get(id) ?? 0) > Date.now()) return false;
  if (!catalog) return true;
  const model = catalog.get(id);
  return Boolean(model?.architecture?.output_modalities?.includes(output)
    && inputs.every((input) => model.architecture?.input_modalities?.includes(input))
    && (!isFreeModel(id) || (Number(model.pricing?.prompt) === 0 && Number(model.pricing?.completion) === 0)));
}

function outputForTask(task: ModelTask) {
  return task === "tts" ? "speech" : task === "image" ? "image" : "text";
}

export async function getUnavailablePresets() {
  const [chat, speech] = await Promise.all([getCatalog(false), getCatalog(true)]);
  return MODEL_PRESETS.filter(({ id, task }) => !modelAvailable(
    task === "tts" ? speech : chat, id, outputForTask(task),
    task === "transcription" ? ["audio", "text"] : ["text"],
  )).map(({ id, task }) => ({ id, task }));
}

function recoverable(error: unknown): error is OpenRouterError {
  if (!(error instanceof OpenRouterError) || error.code === "account_rate_limit") return false;
  if (error.status === 429) return error.code === "provider_rate_limit";
  return [404, 408].includes(error.status) || (error.status >= 500 && error.status < 600);
}

export async function runWithModels<T>(
  preset: ModelPreset,
  requiredInput: string[],
  run: (model: string, timeout: number, params?: string[]) => Promise<{ data: T; actualModel?: string }>,
  budgetMs = AI_REQUEST_BUDGET_MS,
) {
  headers(); // Fail locally when credentials are missing.
  const deadline = Date.now() + budgetMs;
  const { task } = preset;
  const free = isFreeModel(preset.id);
  const catalog = await getCatalog(task === "tts");
  const output = outputForTask(task);
  const alternatives = free
    ? [FREE_CHAT_ROUTER, FREE_WRITING_MODEL, "google/gemma-4-26b-a4b-it:free"]
    : PAID_FALLBACKS[task];
  const routeKey = (id: string) => [task, ...requiredInput.slice().sort(), id].join(":");
  const coolingDown = (id: string) => (slowUntil.get(routeKey(id)) ?? 0) > Date.now();
  const compatible = [...new Set([preset.id, ...alternatives])]
    .filter((id) => isFreeModel(id) === free && modelAvailable(catalog, id, output, requiredInput));
  const available = compatible.filter((id) => !coolingDown(id));
  const candidates = (available.length ? available : compatible).slice(0, 3);
  if (!candidates.length) {
    throw new OpenRouterError(503, "OpenRouter has no compatible Lore preset available for this request. Try again shortly or choose another preset.", undefined, "provider_unavailable");
  }

  const attemptedModels: string[] = [];
  const timedOutModels: string[] = [];
  for (const [index, id] of candidates.entries()) {
    const remaining = deadline - Date.now();
    const next = candidates[index + 1];
    const reserve = next ? Math.floor(Math.min(remaining / 2, IS_SERVERLESS ? 24_000 : 40_000)) : 0;
    attemptedModels.push(id);
    const startedAt = Date.now();
    try {
      const { data, actualModel } = await run(id, remaining - reserve, catalog?.get(id)?.supported_parameters);
      const usedModel = actualModel || id;
      for (const timedOut of timedOutModels) slowUntil.set(routeKey(timedOut), Date.now() + 60_000);
      if (id !== preset.id) {
        console.info("OpenRouter used a compatible model", { task, selectedModel: preset.id, usedModel, attemptedModels, elapsedMs: Date.now() - startedAt });
      }
      return { data, usedModel, routeModel: id };
    } catch (error) {
      if (!(error instanceof OpenRouterError)) throw error;
      if (error.status === 404) unavailableUntil.set(id, Date.now() + 5 * 60_000);
      if ([408, 504, 524].includes(error.status)) timedOutModels.push(id);
      const recover = recoverable(error);
      if (!next || !recover || deadline - Date.now() < 6_000) {
        error.attemptedModels = attemptedModels;
        if (recover && attemptedModels.length > 1) {
          error.message = `Tried ${attemptedModels.length} compatible models. ${error.message}`;
          console.warn("OpenRouter fallback attempts exhausted", { task, attemptedModels, status: error.status, code: error.code });
        }
        throw error;
      }
      console.warn("OpenRouter trying a compatible fallback", { task, model: id, nextModel: next, status: error.status, code: error.code, elapsedMs: Date.now() - startedAt });
    }
  }
  throw new OpenRouterError(503, "OpenRouter could not find an available model.", undefined, "provider_unavailable");
}

export function extractTextFromMessageContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => typeof part?.text === "string" ? part.text : "").filter(Boolean).join("\n");
}

export function parseJsonResponse(rawText: string) {
  const cleaned = rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error("Model returned invalid JSON.");
  }
}

function assertComplete(content: string, finishReason?: string, complete = true) {
  if (finishReason === "length") {
    throw new OpenRouterError(502, "The model cut short its reply at the output limit. Try a shorter section.", undefined, "output_limit");
  }
  if (finishReason === "content_filter") {
    throw new OpenRouterError(422, "The provider blocked this response. Review the content and try again.", undefined, "content_filtered");
  }
  if (!complete || finishReason === "error" || finishReason === "tool_calls") {
    throw new OpenRouterError(502, "OpenRouter interrupted the reply before it finished.");
  }
  if (!content.trim()) {
    throw new OpenRouterError(502, "OpenRouter returned an empty reply. Try again shortly.");
  }
}

async function streamedChat(payload: Record<string, unknown>, timeout: number, firstTokenTimeout: number) {
  return post("/chat/completions", { ...payload, stream: true, usage: { include: true } }, timeout, async (response, receivedContent) => {
    if (!response.headers.get("content-type")?.includes("text/event-stream") || !response.body) {
      const data = await readJson(response);
      const choice = data?.choices?.[0];
      assertComplete(extractTextFromMessageContent(choice?.message?.content), choice?.finish_reason);
      return data;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    let doneMarker = false;
    let finishReason: string | undefined;
    let model: string | undefined;
    let usage: unknown;
    const annotations: unknown[] = [];
    const readLine = (line: string) => {
      if (!line.startsWith("data:")) return;
      const value = line.slice(5).trim();
      if (value === "[DONE]") {
        doneMarker = true;
        return;
      }
      if (!value) return;
      let chunk: any;
      try {
        chunk = JSON.parse(value);
      } catch {
        throw new OpenRouterError(502, "OpenRouter returned an unreadable streaming reply.");
      }
      if (chunk?.error) throw upstreamError(response.status, chunk.error, response.headers.get("retry-after"), response.headers.get("x-ratelimit-reset"));
      model = chunk.model || model;
      usage = chunk.usage ?? usage;
      const choice = chunk.choices?.[0];
      finishReason = choice?.finish_reason || finishReason;
      const delta = choice?.delta || choice?.message;
      const piece = extractTextFromMessageContent(delta?.content);
      if (piece.trim() || delta?.reasoning || delta?.reasoning_content) receivedContent();
      content += piece;
      if (Array.isArray(delta?.annotations)) annotations.push(...delta.annotations);
    };

    try {
      while (!doneMarker) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) readLine(line);
      }
      if (!doneMarker) {
        buffer += decoder.decode();
        if (buffer) readLine(buffer);
      }
      assertComplete(content, finishReason, doneMarker || Boolean(finishReason));
      return { model, choices: [{ message: { content, annotations }, finish_reason: finishReason }], usage };
    } finally {
      void reader.cancel().catch(() => {});
    }
  }, firstTokenTimeout);
}

export function openRouterChat(
  preset: ModelPreset,
  body: Record<string, any>,
  options: {
    firstTokenTimeoutMs?: number;
    validateStructuredResult?: (result: unknown) => void;
    outputLimitRecovery?: { max_tokens: number; messages: Array<{ role: string; content: string }> };
  } = {},
) {
  const free = isFreeModel(preset.id);
  if (free && body.plugins?.length) {
    throw new OpenRouterError(400, "Live market research uses paid web search. Choose a paid editing preset in AI settings to run it.");
  }
  const inputs = new Set(["text"]);
  for (const message of body.messages) {
    if (!Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (part.type === "image_url") inputs.add("image");
      if (part.type === "input_audio") inputs.add("audio");
    }
  }
  const recovery = options.outputLimitRecovery;
  let useRecovery = false;
  return runWithModels(preset, [...inputs], async (model, timeout, params) => {
    const deadline = Date.now() + timeout;
    const payload: Record<string, any> = {
      ...body, model,
      provider: free ? { max_price: { prompt: 0, completion: 0, request: 0 } } : { sort: "throughput" },
    };
    if (params?.length && body.response_format?.type === "json_schema" && !params.includes("structured_outputs")) {
      // The prompts supply their expected shape. Keep JSON mode where advertised.
      if (params.includes("response_format")) payload.response_format = { type: "json_object" };
      else delete payload.response_format;
    }
    if (params?.length && !params.includes("temperature")) delete payload.temperature;
    if (payload.reasoning && !params?.includes("reasoning")) delete payload.reasoning;
    const firstTokenTimeout = options.firstTokenTimeoutMs ?? (IS_SERVERLESS ? 22_000 : 32_000);
    const request = () => {
      const remaining = deadline - Date.now();
      const requestBody = useRecovery ? { ...payload, ...recovery } : payload;
      return streamedChat(requestBody, remaining, Math.min(remaining, firstTokenTimeout));
    };
    let data;
    try {
      data = await request();
    } catch (error) {
      if (!recovery || useRecovery || !(error instanceof OpenRouterError) || error.code !== "output_limit") throw error;
      useRecovery = true;
      if (deadline - Date.now() < 6_000) throw error;
      console.info("OpenRouter retrying a truncated structured reply", { model, maxTokens: recovery.max_tokens });
      data = await request();
    }
    if (body.response_format?.type === "json_schema") {
      try {
        const result = parseJsonResponse(extractTextFromMessageContent(data.choices[0].message.content));
        const required = body.response_format.json_schema?.schema?.required ?? [];
        if (!result || typeof result !== "object" || Array.isArray(result)
          || required.some((key: string) => !Object.hasOwn(result, key))) {
          throw new Error("Missing required fields");
        }
        options.validateStructuredResult?.(result);
      } catch {
        throw new OpenRouterError(502, "The model returned an incomplete or invalid result. Try again or choose a different preset.", undefined, "invalid_response");
      }
    }
    return { data, actualModel: typeof data.model === "string" ? data.model : undefined };
  });
}
