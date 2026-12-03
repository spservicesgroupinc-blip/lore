import type { BookProject } from '../types';
import { generateImageWithMeta, generateSpeech } from './ai';
import { decodeBase64AudioBytes } from './bookVideoEngine';
import type { CameraMotionPreset, MovieRenderSettings, MovieScene } from './bookVideoEngine';
import { toDataUri } from './kidsPresets';
import { buildReelArtworkPrompt, REEL_BEATS, REEL_CALLS_TO_ACTION } from './manuscriptReel';
import type { ManuscriptReelPlan, ReelCallToAction, ReelPace, ReelSoundtrack } from './manuscriptReel';

export interface ReelBeatAssets {
  art?: { data: string; image: HTMLImageElement };
  voice?: AudioBuffer;
}

const styleByMood: Record<ReelSoundtrack, { accent: string; voice: string }> = {
  suspense: { accent: '#ecc77f', voice: 'Fenrir' },
  warm: { accent: '#ffba98', voice: 'Charon' },
  uplifting: { accent: '#f5d78d', voice: 'Zephyr' },
  minimal: { accent: '#c8e7ff', voice: 'Kore' },
  none: { accent: '#c8e7ff', voice: 'Kore' },
};

const sceneTimeByPace: Record<ReelPace, readonly [number, number, number, number, number]> = {
  brisk: [2.8, 3.4, 3.8, 4.1, 4.1],
  balanced: [3.4, 4.0, 4.2, 4.5, 4.4],
  deliberate: [4.1, 4.7, 5.2, 5.5, 4.6],
};

const maxNarrationSeconds = 6.1;
const maxNarrationRate = 1.35;

async function decodeArtwork(data: string) {
  const url = toDataUri(data);
  if (!/^data:image\/(jpeg|jpg|png|webp|gif|avif);base64,/i.test(url)) throw new Error('Lore received unreadable artwork.');
  const image = new Image();
  image.src = url;
  await image.decode();
  return { data: url, image };
}

export function countReelAssets(assets: ReelBeatAssets[]) {
  return assets.reduce((total, beat) => total + Number(Boolean(beat.art)) + Number(Boolean(beat.voice)), 0);
}

export async function prepareReelAssets(
  plan: ManuscriptReelPlan,
  previous: ReelBeatAssets[],
  audio: AudioContext,
  signal: AbortSignal,
  onChange: (assets: ReelBeatAssets[]) => void,
  savedVoice?: string,
) {
  let assets = plan.scenes.map((_, index) => previous[index] ?? {});
  const errors: string[] = [];
  const store = (index: number, updates: ReelBeatAssets) => {
    if (signal.aborted) return;
    assets = assets.map((beat, slot) => slot === index ? { ...beat, ...updates } : beat);
    onChange(assets);
  };
  const attempt = async (job: () => Promise<void>) => {
    if (signal.aborted) return;
    try {
      await job();
    } catch (error) {
      if (!signal.aborted) errors.push(error instanceof Error ? error.message : 'An AI asset could not be created.');
    }
  };
  const artwork = async (index: number) => {
    if (assets[index].art) return;
    const reference = index > 0 ? assets[0].art?.data : undefined;
    const generated = await generateImageWithMeta(buildReelArtworkPrompt(plan, index, Boolean(reference)), '9:16', {
      mode: 'sketch', signal, referenceImages: reference ? [reference] : undefined,
    });
    signal.throwIfAborted();
    const image = generated.mimeType && !generated.image.startsWith('data:')
      ? `data:${generated.mimeType};base64,${generated.image}` : generated.image;
    store(index, { art: await decodeArtwork(image) });
  };
  const narration = async (index: number) => {
    if (assets[index].voice) return;
    const line = plan.scenes[index].narration;
    const speech = await generateSpeech(line, savedVoice || styleByMood[plan.soundtrack].voice, undefined, signal);
    signal.throwIfAborted();
    const bytes = decodeBase64AudioBytes(speech);
    const voice = await audio.decodeAudioData(new Uint8Array(bytes).buffer);
    if (!Number.isFinite(voice.duration) || voice.duration < 0.15 || voice.duration > maxNarrationSeconds * maxNarrationRate) {
      throw new Error('A narration clip fell outside the reel timing. Retry the missing audio.');
    }
    store(index, { voice });
  };

  // Establish the visual reference while the first two narration clips are produced.
  const artWork = async () => {
    await attempt(() => artwork(0));
    await Promise.all([attempt(() => artwork(1)), attempt(() => artwork(2))]);
    await attempt(() => artwork(3));
  };
  const voiceWork = async () => {
    await Promise.all([attempt(() => narration(0)), attempt(() => narration(1))]);
    await Promise.all([attempt(() => narration(2)), attempt(() => narration(3))]);
  };
  await Promise.all([artWork(), voiceWork()]);
  signal.throwIfAborted();
  return { assets, error: errors[0] };
}

export function reelRenderSettings(project: Pick<BookProject, 'title' | 'outline' | 'authorName'>, plan: ManuscriptReelPlan, action: ReelCallToAction): MovieRenderSettings {
  return {
    aspect: '9:16', transition: 'dissolve', particles: 'none', musicMood: plan.soundtrack,
    showSubtitles: true, fontFamily: 'storybook-serif',
    title: project.outline?.title?.trim() || project.title.trim() || 'Untitled book',
    authorName: project.authorName?.trim() || '',
    reel: { cta: REEL_CALLS_TO_ACTION[action], accent: styleByMood[plan.soundtrack].accent },
  };
}

export async function assembleReel(plan: ManuscriptReelPlan, assets: ReelBeatAssets[], coverImage?: string) {
  const images = new Map<string, HTMLImageElement>();
  const motions: CameraMotionPreset[] = ['zoom-in', 'pan-right', 'zoom-out', 'zoom-in'];
  const beats = sceneTimeByPace[plan.pace];
  const scenes: MovieScene[] = plan.scenes.map((beat, index) => {
    const id = `reel-beat-${index}`;
    const { art, voice } = assets[index] ?? {};
    if (art) images.set(id, art.image);
    const narrationRate = Math.max(1, (voice?.duration ?? 0) / maxNarrationSeconds);
    return {
      id, kind: 'page', label: REEL_BEATS[index], text: beat.narration, reelHeadline: beat.headline,
      durationSec: Math.max(beats[index], (voice?.duration ?? 0) / narrationRate + 0.55),
      motion: motions[index], textPosition: 'bottom', audioBuffer: voice,
      reelNarrationRate: narrationRate,
    };
  });
  const cover = coverImage ? await decodeArtwork(coverImage).catch(() => undefined) : undefined;
  const lastArt = [...assets].reverse().find(beat => beat.art)?.art;
  const endBackground = cover || lastArt;
  if (endBackground) images.set('reel-end-card', endBackground.image);
  scenes.push({
    id: 'reel-end-card', kind: 'ending', label: 'Book and call to action', text: '', reelCover: Boolean(cover),
    durationSec: beats[4], motion: 'zoom-out', textPosition: 'center',
  });
  return { scenes, images };
}
