import {
  AudioNoteMode,
  BookAgentMessage,
  BookAgentPlan,
  BookOutline,
  CharacterBibleEntry,
  CharacterVisualDNA,
  ChildrensAgeGroup,
  ChildrensArtStylePreset,
  ChildrensConfig,
  ChildrensStoryStyle,
  ManuscriptQuestion,
  MarketTrendIdea,
  PicturePageLayout,
  Source,
  WritingStyle,
} from '../types';
import { PricingService } from './pricing';
import { ModelPreferencesService } from './models';
import { ImageAspectRatio } from './kidsPresets';
import type { ManuscriptReelContext, ManuscriptReelPlan, ReelCallToAction } from './manuscriptReel';
import { buildManuscriptContext, readSavedManuscriptDirection } from './manuscript';
import type { ChapterReview, ManuscriptWritingProject } from './manuscript';

export interface TrendResult {
  summary?: string;
  trends: MarketTrendIdea[];
  content: string;
  sources: { title: string; uri: string }[];
}

export interface GeneratedStoryboardResult {
  newCharacters?: CharacterBibleEntry[];
  title: string;
  description: string;
  dedication: string;
  pages: Array<{
    pageNumber: number;
    storyText: string;
    illustrationPrompt: string;
    characterIds: string[];
    layout: PicturePageLayout;
  }>;
}

export interface GeneratedImageResult {
  image: string;
  mimeType?: string;
  warning?: string;
}

export type ImageGenerationMode =
  | 'cover'
  | 'back-cover'
  | 'sketch'
  | 'childrens-illustration'
  | 'character-sheet'
  | 'turnaround-sheet'
  | 'tweak-sheet'
  | 'fix-character';

interface UsagePayload {
  model: string;
  inputCount: number;
  outputCount: number;
  cost?: number;
}

async function compactImageForUpload(
  input: string,
  maxDimension = 768,
  quality = 0.76
): Promise<string> {
  if (typeof input !== 'string' || !input.trim()) return input;
  // Skip small images (< ~140KB base64) or non-browser environments
  if (input.length < 185_000 || typeof document === 'undefined' || typeof Image === 'undefined') {
    return input;
  }

  const isDataUrl = /^data:image\//i.test(input);
  const srcUrl = isDataUrl ? input : `data:image/jpeg;base64,${input}`;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const largest = Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height);
        const scale = largest > maxDimension ? maxDimension / largest : 1;
        const targetW = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
        const targetH = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(input);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
        if (isDataUrl) {
          resolve(compressedDataUrl.length < input.length ? compressedDataUrl : input);
        } else {
          const commaIdx = compressedDataUrl.indexOf(',');
          const rawB64 = commaIdx !== -1 ? compressedDataUrl.slice(commaIdx + 1) : compressedDataUrl;
          resolve(rawB64.length < input.length ? rawB64 : input);
        }
      } catch {
        resolve(input);
      }
    };
    img.onerror = () => resolve(input);
    img.src = srcUrl;
  });
}

async function prepareSourcesForApi(sources: Source[]): Promise<Source[]> {
  if (!Array.isArray(sources) || sources.length === 0) return [];
  return Promise.all(
    sources.map(async (source) => {
      if (!source) return source;
      if (source.type === 'AUDIO') {
        // Use the editable note or transcript selected in Materials.
        const { rawTranscript: _archivedTranscript, ...activeSource } = source;
        return { ...activeSource, content: '' };
      }
      if (source.type === 'IMAGE' && source.content) {
        const compacted = await compactImageForUpload(source.content, 896, 0.78);
        return {
          ...source,
          content: compacted,
          mimeType: compacted !== source.content ? 'image/jpeg' : source.mimeType,
        };
      }
      return source;
    })
  );
}

async function postAI<T extends { usage?: UsagePayload | null }>(
  endpoint: string,
  payload: unknown = {},
  cancellation?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(130_000);
  const signal = cancellation ? AbortSignal.any([timeout, cancellation]) : timeout;
  let response: Response;
  let rawText: string;
  try {
    response = await fetch(`/api/ai/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
    rawText = await response.text();
  } catch {
    cancellation?.throwIfAborted();
    if (timeout.aborted) {
      throw Object.assign(new Error('The AI request timed out. Try a shorter section or a faster preset.'), { status: 504 });
    }
    throw Object.assign(new Error('Lore could not reach its AI server. Check your connection and try again.'), { status: 503 });
  }
  let data: any = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch { /* Server and platform errors may be plain text. */ }
  }

  if (!response.ok) {
    let message = typeof data?.error === 'string' && data.error.trim() ? data.error.trim() : '';
    if (!message) {
      if (response.status === 413) {
        message =
          'The upload is too large. Try fewer or smaller images, or a shorter audio clip.';
      } else if (response.status === 504) {
        message =
          'The AI request timed out on the server. Please try again or switch to a faster model preset.';
      } else if (response.status === 404) {
        message =
          `AI API route /api/ai/${endpoint} was not found (404). Please redeploy the backend API.`;
      } else if (response.status === 500 && (response.headers.get('x-vercel-error') === 'FUNCTION_INVOCATION_FAILED'
          || rawText.includes('FUNCTION_INVOCATION_FAILED'))) {
        message = 'Lore’s AI server could not start. Try again in a moment.';
      } else if (rawText && !rawText.trimStart().startsWith('<')) {
        message = `${rawText.trim().slice(0, 220)} (${response.status})`;
      } else {
        message = `Lore's AI server returned an error (${response.status}). Try again shortly.`;
      }
    }
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter) {
      const seconds = /^\d+$/.test(retryAfter)
        ? Number(retryAfter)
        : Math.ceil((Date.parse(retryAfter) - Date.now()) / 1000);
      if (seconds > 0) message += ` Retry in about ${seconds < 60 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`}.`;
    }
    throw Object.assign(new Error(message), { status: response.status, code: data?.code });
  }

  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.error === 'string') {
    throw new Error(data?.error || 'Lore received an unreadable AI response. Try again.');
  }

  if (data?.usage) {
    PricingService.trackUsage(
      data.usage.model,
      data.usage.inputCount || 0,
      data.usage.outputCount || 0,
      data.usage.cost
    );
  }

  return data as T;
}

export function shouldPauseAiBatch(error: unknown): boolean {
  const failure = error as { status?: number; code?: string; message?: string } | null;
  return [401, 402, 403, 429, 503, 504].includes(failure?.status ?? 0)
    || failure?.code === 'configuration'
    || failure?.code === 'provider_unavailable'
    || failure?.code === 'reference_request_rejected'
    || failure?.code === 'upstream_timeout'
    || (typeof failure?.message === 'string' && failure.message.includes('OPENROUTER_API_KEY'));
}

export interface BookAgentReply {
  reply: string;
  ready: boolean;
  suggestions: string[];
  plan: BookAgentPlan;
}

const AGENT_WRITING_STYLES: WritingStyle[] = [
  'standard',
  'literary',
  'humorous',
  'technical',
  'simple',
  'sarcastic',
];
const AGENT_AGE_GROUPS: ChildrensAgeGroup[] = ['0-3', '3-5', '5-8'];
const AGENT_STORY_STYLES: ChildrensStoryStyle[] = [
  'rhyming',
  'bedtime',
  'silly',
  'adventure',
  'educational',
];
const AGENT_ART_STYLES: ChildrensArtStylePreset[] = [
  'watercolor',
  'gouache',
  'pastel',
  'ink-wash',
  '3d-storybook',
  'paper-cutout',
];

function clampAgentNumber(value: unknown, min: number, max: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(min, Math.min(max, Math.round(numeric)));
}

/**
 * Ask Lore's conversational planning agent for the next reply and, once it has
 * enough context, a structured plan the app can build.
 */
export const askBookAgent = async (
  messages: BookAgentMessage[],
  modelOverride?: string
): Promise<BookAgentReply> => {
  const model = modelOverride || ModelPreferencesService.getPreferences().editing;
  const data = await postAI<{
    reply?: string;
    ready?: boolean;
    suggestions?: string[];
    plan?: Partial<BookAgentPlan>;
    usage?: UsagePayload | null;
  }>('agent', {
    messages: messages
      .filter((message) => message.content.trim())
      .slice(-24)
      .map((message) => ({
        role: message.role,
        content: message.content.trim().slice(0, 4000),
      })),
    model,
  });

  const raw = data.plan || {};
  const plan: BookAgentPlan = {
    title: String(raw.title || '').trim(),
    description: String(raw.description || '').trim(),
    bookType: raw.bookType === 'childrens' ? 'childrens' : 'standard',
    genre: String(raw.genre || '').trim(),
    audience: String(raw.audience || '').trim(),
    tone: String(raw.tone || '').trim(),
    chapterCount: clampAgentNumber(raw.chapterCount, 0, 24),
    writingStyle: AGENT_WRITING_STYLES.includes(raw.writingStyle as WritingStyle)
      ? (raw.writingStyle as WritingStyle)
      : 'standard',
    customInstruction: String(raw.customInstruction || '').trim(),
    sourceNotes: String(raw.sourceNotes || '').trim(),
    childrensAgeGroup: AGENT_AGE_GROUPS.includes(raw.childrensAgeGroup as ChildrensAgeGroup)
      ? (raw.childrensAgeGroup as ChildrensAgeGroup)
      : '3-5',
    childrensStoryStyle: AGENT_STORY_STYLES.includes(
      raw.childrensStoryStyle as ChildrensStoryStyle
    )
      ? (raw.childrensStoryStyle as ChildrensStoryStyle)
      : 'rhyming',
    childrensArtStyle: AGENT_ART_STYLES.includes(
      raw.childrensArtStyle as ChildrensArtStylePreset
    )
      ? (raw.childrensArtStyle as ChildrensArtStylePreset)
      : 'watercolor',
    childrensPageCount: clampAgentNumber(raw.childrensPageCount, 0, 40),
    dedication: String(raw.dedication || '').trim(),
  };

  const ready =
    Boolean(data.ready) &&
    Boolean(plan.title) &&
    Boolean(plan.description) &&
    Boolean(plan.customInstruction);

  return {
    reply:
      String(data.reply || '').trim() ||
      'Tell me a little more about the book you want to write.',
    ready,
    suggestions: ready
      ? []
      : (Array.isArray(data.suggestions) ? data.suggestions : [])
          .filter((suggestion) => typeof suggestion === 'string' && suggestion.trim())
          .slice(0, 3),
    plan,
  };
};

export const researchBookTrends = async (
  categoryOrModel?: 'standard' | 'childrens' | string,
  modelOverride?: string
): Promise<TrendResult> => {
  const isCategory =
    categoryOrModel === 'standard' || categoryOrModel === 'childrens';
  const category: 'standard' | 'childrens' = isCategory
    ? categoryOrModel
    : 'standard';
  const model =
    (isCategory ? modelOverride : categoryOrModel) ||
    ModelPreferencesService.getPreferences().editing;

  const data = await postAI<{
    summary?: string;
    trends?: MarketTrendIdea[];
    content: string;
    sources: { title: string; uri: string }[];
    usage?: UsagePayload | null;
  }>('trends', { model, category });

  return {
    summary: data.summary || '',
    trends: Array.isArray(data.trends) ? data.trends : [],
    content: data.content || 'No trends found.',
    sources: data.sources || [],
  };
};

export interface AudioNoteTranscriptionResult {
  text: string;
  cleanedNote: string;
  rawTranscript: string;
  suggestedTitle: string;
  noSpeech: boolean;
}

export const transcribeAudioEnhanced = async (
  base64Audio: string,
  mimeType: string,
  options?: { mode?: AudioNoteMode; modelOverride?: string }
): Promise<AudioNoteTranscriptionResult> => {
  const model =
    options?.modelOverride || ModelPreferencesService.getPreferences().transcription;
  const mode: AudioNoteMode = options?.mode === 'verbatim' ? 'verbatim' : 'book-note';

  const data = await postAI<{
    text?: string;
    cleanedNote?: string;
    rawTranscript?: string;
    suggestedTitle?: string;
    noSpeech?: boolean;
    usage?: UsagePayload | null;
  }>('transcribe', { base64Audio, mimeType, model, mode });

  const noSpeech = Boolean(data.noSpeech);
  const rawTranscript = (data.rawTranscript || data.text || '').trim();
  const cleanedNote = (data.cleanedNote || data.text || rawTranscript).trim();
  const text = (data.text || (mode === 'verbatim' ? rawTranscript : cleanedNote)).trim();

  return {
    text: noSpeech ? '' : text,
    cleanedNote: noSpeech ? '' : cleanedNote,
    rawTranscript: noSpeech ? '' : rawTranscript,
    suggestedTitle: noSpeech ? '' : (data.suggestedTitle || '').trim(),
    noSpeech: noSpeech || !text,
  };
};

export const enhanceTranscriptToBookNote = async (
  rawTranscript: string,
  modelOverride?: string
): Promise<{ suggestedTitle: string; cleanedNote: string }> => {
  const model =
    modelOverride || ModelPreferencesService.getPreferences().editing;
  const data = await postAI<{
    suggestedTitle?: string;
    cleanedNote?: string;
    usage?: UsagePayload | null;
  }>('enhance-transcript', { rawTranscript, model });

  return {
    suggestedTitle: (data.suggestedTitle || '').trim(),
    cleanedNote: (data.cleanedNote || rawTranscript).trim(),
  };
};

export const transcribeAudio = async (
  base64Audio: string,
  mimeType: string,
  modelOverride?: string
): Promise<string> => {
  const result = await transcribeAudioEnhanced(base64Audio, mimeType, {
    mode: 'book-note',
    modelOverride,
  });
  return result.text || '';
};

export const extractCharactersFromNotes = async (
  sources: Source[],
  childrensConfig?: ChildrensConfig,
  modelOverride?: string
): Promise<Array<{ name: string; role: string; visualDescriptor: string }>> => {
  const model = modelOverride || ModelPreferencesService.getPreferences().writing;
  const safeSources = await prepareSourcesForApi(sources);
  const data = await postAI<{
    characters: Array<{ name: string; role: string; visualDescriptor: string }>;
    usage?: UsagePayload | null;
  }>('characters', { sources: safeSources, childrensConfig, model });
  return Array.isArray(data.characters) ? data.characters : [];
};

export interface PhotoCharacterDescription {
  suggestedName: string;
  subjectType: 'pet' | 'person' | 'character';
  visualDescriptor: string;
}

export const describeCharacterFromPhoto = async (
  photoBase64: string,
  options?: {
    name?: string;
    role?: string;
    artStylePrompt?: string;
    modelOverride?: string;
  }
): Promise<PhotoCharacterDescription> => {
  const model =
    options?.modelOverride || ModelPreferencesService.getPreferences().writing;
  const compactedPhoto = await compactImageForUpload(photoBase64, 1024, 0.82);
  const data = await postAI<{
    suggestedName: string;
    subjectType: 'pet' | 'person' | 'character';
    visualDescriptor: string;
    usage?: UsagePayload | null;
  }>('character-from-photo', {
    photoBase64: compactedPhoto,
    name: options?.name,
    role: options?.role,
    artStylePrompt: options?.artStylePrompt,
    model,
  });
  return {
    suggestedName: data.suggestedName || options?.name || 'Storybook Friend',
    subjectType: data.subjectType || 'character',
    visualDescriptor: data.visualDescriptor || '',
  };
};

export interface GeneratedCharacterDNAResult {
  suggestedName: string;
  suggestedRole: string;
  visualDNA: CharacterVisualDNA;
  outfits: Array<{ name: string; description: string }>;
}

export const generateCharacterVisualDNA = async (input: {
  description?: string;
  photos?: string[];
  name?: string;
  role?: string;
  artStylePrompt?: string;
  modelOverride?: string;
}): Promise<GeneratedCharacterDNAResult> => {
  const model =
    input.modelOverride || ModelPreferencesService.getPreferences().writing;
  const compactedPhotos = Array.isArray(input.photos)
    ? await Promise.all(
        input.photos
          .slice(0, 3)
          .map((photo) => compactImageForUpload(photo, 896, 0.8))
      )
    : [];

  const data = await postAI<{
    suggestedName: string;
    suggestedRole: string;
    visualDNA: CharacterVisualDNA;
    outfits: Array<{ name: string; description: string }>;
    usage?: UsagePayload | null;
  }>('character-dna', {
    description: input.description || '',
    photos: compactedPhotos,
    name: input.name || '',
    role: input.role || '',
    artStylePrompt: input.artStylePrompt || '',
    model,
  });

  return {
    suggestedName: data.suggestedName || input.name || 'Storybook Friend',
    suggestedRole: data.suggestedRole || input.role || 'Main Character',
    visualDNA: {
      buildAndScale: data.visualDNA?.buildAndScale || '',
      faceAndFeatures: data.visualDNA?.faceAndFeatures || '',
      exactMarkings: data.visualDNA?.exactMarkings || '',
      colors: data.visualDNA?.colors || '',
      signatureDetails: data.visualDNA?.signatureDetails || '',
      neverChangeRules: data.visualDNA?.neverChangeRules || '',
    },
    outfits: Array.isArray(data.outfits) ? data.outfits : [],
  };
};

export const generateOutline = async (
  sources: Source[],
  options?: { customInstruction?: string; style?: WritingStyle; modelOverride?: string },
): Promise<BookOutline> => {
  const model = options?.modelOverride || ModelPreferencesService.getPreferences().writing;
  const safeSources = await prepareSourcesForApi(sources);
  const data = await postAI<{
    outline: BookOutline;
    usage?: UsagePayload | null;
  }>('outline', {
    sources: safeSources, customInstruction: options?.customInstruction, style: options?.style, model, mode: 'standard',
  });
  return data.outline;
};

export async function generateManuscriptQuestions(
  project: Pick<ManuscriptWritingProject, 'outline' | 'sources' | 'customInstruction' | 'writingStyle'>,
  signal: AbortSignal,
): Promise<ManuscriptQuestion[]> {
  if (!project.outline) throw new Error('Add an outline first.');
  const { title, description, chapters } = project.outline;
  const sources = project.sources.filter(source => source?.type === 'TEXT' || source?.type === 'AUDIO')
    .map(({ name, type, content, transcription }) => ({ name, type, content: type === 'TEXT' ? content : undefined, transcription }));
  const { questions } = await postAI<{ questions: ManuscriptQuestion[]; usage?: UsagePayload | null }>('manuscript-questions', {
    outline: { title, description, chapters }, sources, customInstruction: project.customInstruction,
    style: project.writingStyle, model: ModelPreferencesService.getPreferences().editing,
  }, signal);
  const direction = readSavedManuscriptDirection({ questions });
  if (!direction) throw new Error('Lore could not read the writing questions. Try again.');
  return direction.questions;
}

export const generateChildrensStoryboard = async (
  sources: Source[],
  childrensConfig: ChildrensConfig,
  characterBible: CharacterBibleEntry[],
  customInstruction?: string,
  preferredLayoutMode: 'facing' | 'full-bleed' = 'full-bleed',
  modelOverride?: string
): Promise<GeneratedStoryboardResult> => {
  const model = modelOverride || ModelPreferencesService.getPreferences().writing;
  const safeSources = await prepareSourcesForApi(sources);
  const compactBible = characterBible.map((c) => ({
    id: c.id,
    name: c.name,
    role: c.role,
    visualDescriptor: c.visualDescriptor,
  }));
  const letteringDirection = preferredLayoutMode === 'facing'
    ? 'Give every spread complete read-aloud text for its dedicated facing text page.'
    : 'Give every page complete read-aloud text. In full-bleed art briefs, reserve a continuous low-detail lettering zone across the top or bottom third matching the page layout. Keep faces, key props, and action outside it. Use full-bleed-text-top or full-bleed-text-bottom on every page. Keep the illustration edge-to-edge and leave an uninterrupted area for Lore to place lettering over the artwork. For long passages expand that area without creating a separate text panel.';
  const data = await postAI<{
    storyboard: GeneratedStoryboardResult;
    usage?: UsagePayload | null;
  }>('outline', {
    sources: safeSources,
    customInstruction: [customInstruction?.trim(), letteringDirection].filter(Boolean).join('\n\n'),
    model,
    mode: 'childrens-storyboard',
    childrensConfig,
    characterBible: compactBible,
    preferredLayoutMode,
  });
  if (!data.storyboard?.pages?.length || data.storyboard.pages.some((page) => !page.storyText?.trim())) {
    throw new Error('The writing model left one or more story pages blank. Try generating the storyboard again.');
  }
  return {
    ...data.storyboard,
    pages: data.storyboard.pages.map((page) => ({
      ...page,
      layout: preferredLayoutMode === 'facing' ? 'facing-text-left-art-right'
        : page.layout === 'full-bleed-text-top' ? 'full-bleed-text-top' : 'full-bleed-text-bottom',
    })),
  };
};

export const generateImageWithMeta = async (
  prompt: string,
  aspectRatio: ImageAspectRatio = '1:1',
  options?: {
    modelOverride?: string;
    mode?: ImageGenerationMode;
    referenceImages?: string[];
    referenceLabels?: string[];
    signal?: AbortSignal;
  }
): Promise<GeneratedImageResult> => {
  const model =
    options?.modelOverride || ModelPreferencesService.getPreferences().image;
  const rawRefs = Array.isArray(options?.referenceImages)
    ? options!.referenceImages.slice(0, 6)
    : [];
  const maxDim = rawRefs.length >= 3 ? 680 : 768;
  const quality = rawRefs.length >= 3 ? 0.74 : 0.78;
  const compactedRefs =
    rawRefs.length > 0
      ? await Promise.all(
          rawRefs.map((img) => compactImageForUpload(img, maxDim, quality))
        )
      : [];
  const data = await postAI<{
    image: string;
    mimeType?: string;
    warning?: string;
    usage?: UsagePayload | null;
  }>('image', {
    prompt,
    aspectRatio,
    model,
    mode: options?.mode || 'cover',
    referenceImages: compactedRefs,
    referenceLabels: Array.isArray(options?.referenceLabels)
      ? options!.referenceLabels.slice(0, compactedRefs.length)
      : undefined,
  }, options?.signal);
  return {
    image: data.image,
    mimeType: data.mimeType,
    warning: data.warning,
  };
};

export const generateImage = async (
  prompt: string,
  aspectRatio: ImageAspectRatio = '1:1',
  modelOverride?: string
): Promise<string> => {
  const result = await generateImageWithMeta(prompt, aspectRatio, {
    modelOverride,
    mode: 'cover',
  });
  return result.image;
};

export const writeChapter = async (
  project: ManuscriptWritingProject,
  chapterNumber: number,
  completedDuringRun?: ReadonlyMap<number, string>,
): Promise<string> => {
  const model = ModelPreferencesService.getPreferences().writing;
  const context = buildManuscriptContext(project, chapterNumber, completedDuringRun);
  const sources = await prepareSourcesForApi(project.sources);
  const data = await postAI<{
    content: string;
    usage?: UsagePayload | null;
  }>('chapter', { ...context, sources, model });
  if (typeof data.content !== 'string' || !data.content.trim()) throw new Error('The model returned an empty chapter.');
  return data.content;
};

export const refineChapterText = async (
  currentContent: string,
  instruction: string,
  modelOverride?: string,
  options?: {
    mode?: 'standard' | 'childrens-page';
    storyStyle?: string;
    ageGroup?: string;
    manuscript?: { project: ManuscriptWritingProject; chapterNumber: number };
  }
): Promise<string> => {
  const model = modelOverride || ModelPreferencesService.getPreferences().editing;
  const manuscript = options?.mode === 'childrens-page' ? undefined : options?.manuscript;
  const context = manuscript ? buildManuscriptContext(manuscript.project, manuscript.chapterNumber) : undefined;
  const sources = manuscript
    ? await prepareSourcesForApi(manuscript.project.sources.filter(source => source?.type !== 'IMAGE'))
    : undefined;
  const data = await postAI<{
    content: string;
    usage?: UsagePayload | null;
  }>('refine', {
    currentContent,
    instruction,
    model,
    mode: options?.mode || 'standard',
    storyStyle: options?.storyStyle,
    ageGroup: options?.ageGroup,
    context,
    sources,
  });
  if (options?.mode !== 'childrens-page' && (typeof data.content !== 'string' || !data.content.trim())) {
    throw new Error('The model returned an empty edit. Your draft is still available.');
  }
  return data.content || currentContent;
};

export async function reviewChapter(
  currentContent: string,
  project: ManuscriptWritingProject,
  chapterNumber: number,
  signal?: AbortSignal,
): Promise<ChapterReview> {
  const context = buildManuscriptContext(project, chapterNumber);
  const sources = await prepareSourcesForApi(project.sources);
  signal?.throwIfAborted();
  const model = ModelPreferencesService.getPreferences().editing;
  const { review } = await postAI<{ review: ChapterReview; usage?: UsagePayload | null }>(
    'chapter-review', { currentContent, context, sources, model }, signal,
  );
  if (!Array.isArray(review?.findings) || typeof review.contextExcerpted !== 'boolean') {
    throw new Error('The model returned an unreadable chapter review. Try again.');
  }
  return review;
}

export const generateSpeech = async (
  text: string,
  voiceName: string = 'Kore',
  modelOverride?: string,
  signal?: AbortSignal,
): Promise<string> => {
  const model = modelOverride || ModelPreferencesService.getPreferences().tts;
  const data = await postAI<{
    audio: string;
    mimeType?: string;
    usage?: UsagePayload | null;
  }>('speech', { text, voiceName, model }, signal);
  return data.audio || '';
};

export async function generateManuscriptReelPlan(
  context: ManuscriptReelContext,
  callToAction: ReelCallToAction,
  styleNote: string,
  signal: AbortSignal,
): Promise<ManuscriptReelPlan> {
  const model = ModelPreferencesService.getPreferences().writing;
  const { plan } = await postAI<{ plan: ManuscriptReelPlan; usage?: UsagePayload | null }>(
    'manuscript-reel', { context, callToAction, styleNote, model }, signal,
  );
  return plan;
}
