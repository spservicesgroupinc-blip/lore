export type ModelTask = 'writing' | 'editing' | 'image' | 'transcription' | 'tts';

export type ModelApiMode =
  | 'chat'
  | 'chat_image_text'
  | 'chat_audio'
  | 'audio_speech';

export interface ModelPreset {
  id: string;
  name: string;
  provider: string;
  task: ModelTask;
  description: string;
  badge?: string;
  apiMode: ModelApiMode;
  pricing: {
    input: number;  // USD per 1M tokens, per image, or per 1M chars
    output: number; // USD per 1M tokens (0 for image/char)
    type: 'token' | 'image' | 'char';
    label: string;
  };
}

export interface ModelPreferences {
  writing: string;
  editing: string;
  image: string;
  transcription: string;
  tts: string;
}

export interface ModelBundle {
  id: string;
  name: string;
  description: string;
  models: ModelPreferences;
}

export const MODEL_TASK_META: Record<
  ModelTask,
  { title: string; subtitle: string }
> = {
  writing: {
    title: 'Writing & Outlining',
    subtitle: 'Structures outlines and writes prose — manuscript chapters and picture-book storyboards alike.',
  },
  editing: {
    title: 'Editing & Market Research',
    subtitle: 'Polishes prose and runs live web-grounded market trend research.',
  },
  image: {
    title: 'Covers & Illustrations',
    subtitle: 'Generates cover artwork and picture-book illustrations in your chosen art style.',
  },
  transcription: {
    title: 'Voice Note Transcription',
    subtitle: 'Converts recorded audio memos and uploaded recordings into clean text.',
  },
  tts: {
    title: 'Audiobook Narration (TTS)',
    subtitle: 'Reads finished chapters aloud directly inside the book reader.',
  },
};

export const FAST_GEMINI_MODEL = 'google/gemini-3.1-flash-lite';
export const FREE_CHAT_ROUTER = 'openrouter/free';
export const BALANCED_WRITING_MODEL = 'google/gemini-3.8-flash';

export function isFreeModel(id: string): boolean {
  return id === FREE_CHAT_ROUTER || id.endsWith(':free');
}

export const MODEL_PRESETS: ModelPreset[] = [
  // --- Writing & Outlining (Verified live OpenRouter IDs) ---
  {
    id: FAST_GEMINI_MODEL,
    name: 'Gemini 3.1 Flash Lite',
    provider: 'Google',
    task: 'writing',
    description: 'Fast drafting and outlining with support for image references.',
    badge: 'Recommended',
    apiMode: 'chat',
    pricing: { input: 0.25, output: 1.5, type: 'token', label: '$0.25 / $1.50 per 1M text' },
  },
  {
    id: BALANCED_WRITING_MODEL,
    name: 'Gemini 3.8 Flash',
    provider: 'Google',
    task: 'writing',
    description: 'A general-purpose draft and outline model with support for image references.',
    apiMode: 'chat',
    pricing: { input: 0.825, output: 4.125, type: 'token', label: '$0.825 / $4.125 per 1M text' },
  },
  {
    id: 'anthropic/claude-sonnet-5.5',
    name: 'Claude Sonnet 5.5',
    provider: 'Anthropic',
    task: 'writing',
    description: 'Rich literary prose, natural dialogue, and strong chapter-to-chapter continuity.',
    badge: 'Premium prose',
    apiMode: 'chat',
    pricing: { input: 2.0, output: 10.0, type: 'token', label: '$2 / $10 per 1M' },
  },
  {
    id: 'anthropic/claude-opus-5.5',
    name: 'Claude Opus 5.5',
    provider: 'Anthropic',
    task: 'writing',
    description: 'Flagship narrative depth, nuanced subtext, and complex long-form plotting.',
    badge: 'Flagship',
    apiMode: 'chat',
    pricing: { input: 4.0, output: 20.0, type: 'token', label: '$4 / $20 per 1M' },
  },
  {
    id: 'google/gemini-4-neon',
    name: 'Gemini 4 Neon',
    provider: 'Google',
    task: 'writing',
    description: 'Massive context window ideal for synthesizing lots of notes and visual references.',
    apiMode: 'chat',
    pricing: { input: 3.0, output: 15.0, type: 'token', label: '$3 / $15 per 1M' },
  },
  {
    id: 'openai/gpt-6.2-sol',
    name: 'GPT-6.2 Sol',
    provider: 'OpenAI',
    task: 'writing',
    description: 'Versatile, well-paced storytelling across both fiction and non-fiction.',
    apiMode: 'chat',
    pricing: { input: 2.0, output: 10.0, type: 'token', label: '$2 / $10 per 1M' },
  },
  {
    id: 'deepseek/deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash',
    provider: 'DeepSeek',
    task: 'writing',
    description: 'Fast, creative long-form drafting at a fraction of flagship token costs.',
    badge: 'Best Value',
    apiMode: 'chat',
    pricing: { input: 0.051, output: 0.567, type: 'token', label: '$0.051 / $0.567 per 1M' },
  },
  {
    id: 'google/gemma-4-31b-it:free',
    name: 'Gemma 4 31B',
    provider: 'Google',
    task: 'writing',
    description: 'Open-weights fiction and drafting model available on OpenRouter free tier.',
    badge: 'Free',
    apiMode: 'chat',
    pricing: { input: 0, output: 0, type: 'token', label: 'Free' },
  },

  {
    id: FREE_CHAT_ROUTER,
    name: 'OpenRouter Free Router',
    provider: 'OpenRouter',
    task: 'writing',
    description: 'Automatically selects a compatible free drafting model. Free-tier limits apply.',
    badge: 'Free',
    apiMode: 'chat',
    pricing: { input: 0, output: 0, type: 'token', label: 'Free' },
  },

  // --- Editing & Market Research (Verified live OpenRouter IDs) ---
  {
    id: FAST_GEMINI_MODEL,
    name: 'Gemini 3.1 Flash Lite',
    provider: 'Google',
    task: 'editing',
    description: 'Snappy line editing, tone rewrites, and fast web-grounded trend analysis.',
    badge: 'Recommended',
    apiMode: 'chat',
    pricing: { input: 0.25, output: 1.5, type: 'token', label: '$0.25 / $1.50 per 1M text' },
  },
  {
    id: 'anthropic/claude-haiku-5.5',
    name: 'Claude Haiku 5.5',
    provider: 'Anthropic',
    task: 'editing',
    description: 'Ultra-fast, economical editing with crisp literary instincts.',
    badge: 'Fastest',
    apiMode: 'chat',
    pricing: { input: 0.1, output: 0.5, type: 'token', label: '$0.10 / $0.50 per 1M' },
  },
  {
    id: 'anthropic/claude-sonnet-5.5',
    name: 'Claude Sonnet 5.5',
    provider: 'Anthropic',
    task: 'editing',
    description: 'Editorial-grade stylistic polishing while preserving your authorial voice.',
    apiMode: 'chat',
    pricing: { input: 2.0, output: 10.0, type: 'token', label: '$2 / $10 per 1M' },
  },
  {
    id: 'openai/gpt-6-luna',
    name: 'GPT-6 Luna',
    provider: 'OpenAI',
    task: 'editing',
    description: 'Clean grammar polish and concise market research briefs at low cost.',
    apiMode: 'chat',
    pricing: { input: 0.1, output: 0.5, type: 'token', label: '$0.10 / $0.50 per 1M' },
  },
  {
    id: 'google/gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    provider: 'Google',
    task: 'editing',
    description: 'Strong multi-source synthesis for deep publishing trend research.',
    apiMode: 'chat',
    pricing: { input: 1.5, output: 7.5, type: 'token', label: '$1.50 / $7.50 per 1M' },
  },

  {
    id: FREE_CHAT_ROUTER,
    name: 'OpenRouter Free Router',
    provider: 'OpenRouter',
    task: 'editing',
    description: 'Free text editing. Live market research uses a separate paid search service.',
    badge: 'Free',
    apiMode: 'chat',
    pricing: { input: 0, output: 0, type: 'token', label: 'Free' },
  },

  // --- Book Covers & Illustrations (Verified live OpenRouter chat image IDs) ---
  {
    id: 'google/gemini-3.1-flash-image',
    name: 'Nano Banana 2',
    provider: 'Google',
    task: 'image',
    description: 'Fast cover design with crisp title typography and clean 2D compositions.',
    badge: 'Recommended',
    apiMode: 'chat_image_text',
    pricing: { input: 0.04, output: 0, type: 'image', label: '~$0.04 / image' },
  },
  {
    id: 'google/gemini-nano-banana-2.1',
    name: 'Nano Banana 2.1',
    provider: 'Google',
    task: 'image',
    description: 'High-resolution cover artwork with refined lighting and sharp typography.',
    badge: 'High Detail',
    apiMode: 'chat_image_text',
    pricing: { input: 0.06, output: 0, type: 'image', label: '~$0.06 / image' },
  },
  {
    id: 'google/gemini-3-pro-image',
    name: 'Nano Banana Pro',
    provider: 'Google',
    task: 'image',
    description: 'Best for intricate multi-element cover scenes and detailed editorial art.',
    apiMode: 'chat_image_text',
    pricing: { input: 0.08, output: 0, type: 'image', label: '~$0.08 / image' },
  },
  {
    id: 'google/gemini-3.1-flash-lite-image',
    name: 'Nano Banana 2 Lite',
    provider: 'Google',
    task: 'image',
    description: 'Lightweight, rapid chapter sketches and cover concepts at minimal cost.',
    badge: 'Best Value',
    apiMode: 'chat_image_text',
    pricing: { input: 0.02, output: 0, type: 'image', label: '~$0.02 / image' },
  },
  {
    id: 'openai/gpt-5.4-image-2',
    name: 'GPT-5.4 Image 2',
    provider: 'OpenAI',
    task: 'image',
    description: 'Premium flagship visual composition for showcase book covers.',
    apiMode: 'chat_image_text',
    pricing: { input: 0.10, output: 0, type: 'image', label: '~$0.10 / image' },
  },

  // --- Voice Note Transcription (Verified live OpenRouter audio-input models) ---
  {
    id: FAST_GEMINI_MODEL,
    name: 'Gemini 3.1 Flash Lite Audio',
    provider: 'Google',
    task: 'transcription',
    description: 'Fast, accurate voice note transcription across WebM, MP3, and WAV.',
    badge: 'Recommended',
    apiMode: 'chat_audio',
    pricing: { input: 0.25, output: 1.5, type: 'token', label: '$0.25 / $1.50 per 1M text' },
  },
  {
    id: BALANCED_WRITING_MODEL,
    name: 'Gemini 3.8 Flash Audio',
    provider: 'Google',
    task: 'transcription',
    description: 'Speech transcription with clean formatting and punctuation.',
    apiMode: 'chat_audio',
    pricing: { input: 0.825, output: 4.125, type: 'token', label: '$0.825 / $4.125 per 1M text' },
  },
  {
    id: 'google/gemini-4-neon',
    name: 'Gemini 4 Neon Audio',
    provider: 'Google',
    task: 'transcription',
    description: 'Top-tier transcription fidelity for noisy recordings or complex names.',
    apiMode: 'chat_audio',
    pricing: { input: 3.0, output: 15.0, type: 'token', label: '$3 / $15 per 1M' },
  },

  // --- Audiobook Narration / TTS (Verified live OpenRouter /audio/speech models) ---
  {
    id: 'google/gemini-3.8-flash-lite-tts',
    name: 'Gemini 3.8 Flash Lite TTS',
    provider: 'Google',
    task: 'tts',
    description: 'Low-latency, natural audiobook narration optimized for long chapter reads.',
    badge: 'Recommended',
    apiMode: 'audio_speech',
    pricing: { input: 10.0, output: 0, type: 'char', label: '~$10 / 1M chars' },
  },
  {
    id: 'google/gemini-3.8-flash-tts',
    name: 'Gemini 3.8 Flash TTS',
    provider: 'Google',
    task: 'tts',
    description: 'Flagship expressive storytelling narration with rich vocal nuance.',
    badge: 'Expressive',
    apiMode: 'audio_speech',
    pricing: { input: 15.0, output: 0, type: 'char', label: '~$15 / 1M chars' },
  },
  {
    id: 'google/gemini-2.5-flash-tts',
    name: 'Gemini 2.5 Flash TTS',
    provider: 'Google',
    task: 'tts',
    description: 'Reliable, clear chapter narration across all prebuilt voices.',
    apiMode: 'audio_speech',
    pricing: { input: 10.0, output: 0, type: 'char', label: '~$10 / 1M chars' },
  },
  {
    id: 'google/gemini-2.5-pro-tts',
    name: 'Gemini 2.5 Pro TTS',
    provider: 'Google',
    task: 'tts',
    description: 'Studio-clarity vocal pacing tailored for dramatic prose and audiobooks.',
    badge: 'Studio HD',
    apiMode: 'audio_speech',
    pricing: { input: 20.0, output: 0, type: 'char', label: '~$20 / 1M chars' },
  },
];

export const DEFAULT_MODEL_PREFERENCES: ModelPreferences = {
  writing: FAST_GEMINI_MODEL,
  editing: FAST_GEMINI_MODEL,
  image: 'google/gemini-3.1-flash-image',
  transcription: FAST_GEMINI_MODEL,
  tts: 'google/gemini-3.8-flash-lite-tts',
};

export const MODEL_BUNDLES: ModelBundle[] = [
  {
    id: 'balanced',
    name: 'Balanced Best',
    description: 'Gemini Flash drafting and editing with Nano Banana artwork.',
    models: { ...DEFAULT_MODEL_PREFERENCES },
  },
  {
    id: 'flagship',
    name: 'Flagship Quality',
    description: 'Maximum prose depth, high-detail cover art, and studio narration.',
    models: {
      writing: 'anthropic/claude-opus-5.5',
      editing: 'anthropic/claude-sonnet-5.5',
      image: 'google/gemini-nano-banana-2.1',
      transcription: 'google/gemini-3.8-flash',
      tts: 'google/gemini-3.8-flash-tts',
    },
  },
  {
    id: 'value',
    name: 'Fast & Budget',
    description: 'High-speed drafting and minimal per-book token costs.',
    models: {
      writing: 'deepseek/deepseek-v4.1-flash',
      editing: 'anthropic/claude-haiku-5.5',
      image: 'google/gemini-3.1-flash-lite-image',
      transcription: FAST_GEMINI_MODEL,
      tts: 'google/gemini-3.8-flash-lite-tts',
    },
  },
  {
    id: 'free-draft',
    name: 'Free Drafting',
    description: 'Free manuscript drafting and editing. Images, transcription, and narration use paid presets.',
    models: {
      writing: FREE_CHAT_ROUTER,
      editing: FREE_CHAT_ROUTER,
      image: 'google/gemini-3.1-flash-lite-image',
      transcription: FAST_GEMINI_MODEL,
      tts: 'google/gemini-3.8-flash-lite-tts',
    },
  },
];

export function getPresetsForTask(task: ModelTask): ModelPreset[] {
  return MODEL_PRESETS.filter((preset) => preset.task === task);
}

export function findPreset(task: ModelTask, modelId?: string): ModelPreset {
  const taskPresets = getPresetsForTask(task);
  if (typeof modelId === 'string' && modelId) {
    const match = taskPresets.find((p) => p.id === modelId);
    if (match) return match;
    if ((task === 'writing' || task === 'editing') && isFreeModel(modelId)) {
      const freeRouter = taskPresets.find((preset) => preset.id === FREE_CHAT_ROUTER);
      if (freeRouter) return freeRouter;
    }
  }
  const defaultId = DEFAULT_MODEL_PREFERENCES[task];
  return taskPresets.find((p) => p.id === defaultId) || taskPresets[0];
}

export function getPresetById(modelId: string): ModelPreset | undefined {
  return MODEL_PRESETS.find((p) => p.id === modelId);
}

const STORAGE_KEY = 'lore_openrouter_models';
const listeners = new Set<(prefs: ModelPreferences) => void>();

export const ModelPreferencesService = {
  getPreferences(): ModelPreferences {
    if (typeof window === 'undefined') {
      return { ...DEFAULT_MODEL_PREFERENCES };
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_MODEL_PREFERENCES };
      const parsed = JSON.parse(raw) as Partial<ModelPreferences>;
      return {
        writing: findPreset('writing', parsed.writing).id,
        editing: findPreset('editing', parsed.editing).id,
        image: findPreset('image', parsed.image).id,
        transcription: findPreset('transcription', parsed.transcription).id,
        tts: findPreset('tts', parsed.tts).id,
      };
    } catch {
      return { ...DEFAULT_MODEL_PREFERENCES };
    }
  },

  savePreferences(next: Partial<ModelPreferences>): ModelPreferences {
    const current = this.getPreferences();
    const merged: ModelPreferences = {
      writing: findPreset('writing', next.writing ?? current.writing).id,
      editing: findPreset('editing', next.editing ?? current.editing).id,
      image: findPreset('image', next.image ?? current.image).id,
      transcription: findPreset('transcription', next.transcription ?? current.transcription).id,
      tts: findPreset('tts', next.tts ?? current.tts).id,
    };
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    }
    listeners.forEach((cb) => cb(merged));
    return merged;
  },

  subscribe(callback: (prefs: ModelPreferences) => void): () => void {
    listeners.add(callback);
    callback(this.getPreferences());
    return () => {
      listeners.delete(callback);
    };
  },
};
