import { BookProject, ChildrensFontFamily } from '../types';
import {
  ImageBandPalette,
  sampleImageBandPalette,
  toDataUri,
} from './kidsPresets';
import { stripChapterPrefix, stripLeadingDuplicateHeading } from './pdfExporter';
import { drawReelOverlay } from './manuscriptReelFrames';

export type VideoAspectPreset = '16:9' | '9:16' | '1:1';

export type CameraMotionPreset =
  | 'zoom-in'
  | 'zoom-out'
  | 'pan-right'
  | 'pan-left'
  | 'cartoon-bob'
  | 'sky-rise';

export type SceneTransitionStyle = 'iris' | 'page-turn' | 'dissolve' | 'slide';

export type ParticleTheme = 'fireflies' | 'sparkles' | 'petals' | 'snow' | 'none';

type ReelMusicMood = 'suspense' | 'warm' | 'uplifting' | 'minimal';
export type MusicMood = 'lullaby' | 'playful' | 'adventure' | 'none' | ReelMusicMood;

export interface MovieScene {
  id: string;
  kind: 'title' | 'page' | 'ending';
  label: string;
  text: string;
  subtitle?: string;
  imageBase64?: string;
  motion: CameraMotionPreset;
  durationSec: number;
  textPosition: 'bottom' | 'top' | 'center';
  audioBuffer?: AudioBuffer;
  audioVoiceKey?: string;
  palette?: ImageBandPalette;
  reelHeadline?: string;
  reelCover?: boolean;
  reelNarrationRate?: number;
}

export interface MovieRenderSettings {
  aspect: VideoAspectPreset;
  transition: SceneTransitionStyle;
  particles: ParticleTheme;
  musicMood: MusicMood;
  showSubtitles: boolean;
  fontFamily: ChildrensFontFamily;
  title: string;
  authorName: string;
  reel?: { cta: string; accent: string };
}

export const REEL_VIDEO_SIZE = { width: 1080, height: 1920 };

export const VIDEO_ASPECT_SPECS: Record<
  VideoAspectPreset,
  { id: VideoAspectPreset; label: string; shortLabel: string; width: number; height: number; hint: string }
> = {
  '16:9': {
    id: '16:9',
    label: 'Widescreen (16:9)',
    shortLabel: '16:9 Wide',
    width: 1280,
    height: 720,
    hint: 'YouTube, TV & Classroom',
  },
  '9:16': {
    id: '9:16',
    label: 'Vertical Reel (9:16)',
    shortLabel: '9:16 Reel',
    width: 720,
    height: 1280,
    hint: 'TikTok, Reels & Shorts',
  },
  '1:1': {
    id: '1:1',
    label: 'Square (1:1)',
    shortLabel: '1:1 Square',
    width: 1080,
    height: 1080,
    hint: 'Square Storybooks & Social',
  },
};

export const CAMERA_MOTION_OPTIONS: Array<{ id: CameraMotionPreset; label: string }> = [
  { id: 'zoom-in', label: 'Slow Push In' },
  { id: 'zoom-out', label: 'Wide Pull Out' },
  { id: 'pan-right', label: 'Pan Right' },
  { id: 'pan-left', label: 'Pan Left' },
  { id: 'cartoon-bob', label: 'Playful Cartoon Float' },
  { id: 'sky-rise', label: 'Dreamy Rise' },
];

export const TRANSITION_OPTIONS: Array<{ id: SceneTransitionStyle; label: string }> = [
  { id: 'iris', label: 'Cartoon Iris' },
  { id: 'page-turn', label: 'Storybook Wipe' },
  { id: 'dissolve', label: 'Soft Dissolve' },
  { id: 'slide', label: 'Camera Slide' },
];

export const PARTICLE_OPTIONS: Array<{ id: ParticleTheme; label: string }> = [
  { id: 'fireflies', label: 'Golden Fireflies' },
  { id: 'sparkles', label: 'Magic Sparkles' },
  { id: 'petals', label: 'Floating Petals' },
  { id: 'snow', label: 'Soft Snow' },
  { id: 'none', label: 'Clean (None)' },
];

export const MUSIC_OPTIONS: Array<{ id: MusicMood; label: string }> = [
  { id: 'lullaby', label: 'Cozy Lullaby' },
  { id: 'playful', label: 'Playful Cartoon' },
  { id: 'adventure', label: 'Warm Adventure' },
  { id: 'none', label: 'No Background Music' },
];

const MOTION_CYCLE: CameraMotionPreset[] = [
  'zoom-in',
  'pan-right',
  'cartoon-bob',
  'zoom-out',
  'pan-left',
  'sky-rise',
];

function estimateReadDurationSec(text: string, minSec = 3.6, maxSec = 10.5): number {
  const words = text
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  if (words === 0) return minSec;
  // Friendly read-aloud cadence ~2.3 words/sec + 1.4s breathing pause
  const estimated = words / 2.3 + 1.4;
  return Number(Math.max(minSec, Math.min(maxSec, estimated)).toFixed(1));
}

function cleanMarkdownExcerpt(markdown: string, maxChars = 220): string {
  const plain = markdown
    .replace(/^#+\s+.*$/gm, '')
    .replace(/[*_`>#~]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (plain.length <= maxChars) return plain;
  const sentences = plain.match(/[^.!?]+[.!?]+/g) || [plain];
  let out = '';
  for (const s of sentences) {
    if ((out + ' ' + s).trim().length > maxChars && out) break;
    out = (out + ' ' + s).trim();
  }
  return out || `${plain.slice(0, maxChars).trim()}…`;
}

export function buildMovieScenesFromProject(project: BookProject): MovieScene[] {
  const title = (project.outline?.title || project.title || 'Untitled Story').trim();
  const author = (project.authorName || '').trim();
  const isChildrens =
    project.bookType === 'childrens' ||
    (Array.isArray(project.picturePages) && project.picturePages.length > 0);

  const scenes: MovieScene[] = [];

  if (isChildrens) {
    const pages = project.picturePages || [];
    const firstPageArt = pages.find((p) => p.imageBase64)?.imageBase64;
    const coverArt = project.outline?.coverImage || firstPageArt;

    scenes.push({
      id: 'scene-title',
      kind: 'title',
      label: 'Title Card',
      text: author ? `${title}. By ${author}.` : title,
      subtitle: author ? `By ${author}` : 'An Animated Storybook',
      imageBase64: coverArt,
      motion: 'zoom-in',
      durationSec: 3.8,
      textPosition: 'center',
    });

    pages.forEach((page, idx) => {
      const text = (page.storyText || '').trim();
      scenes.push({
        id: `scene-page-${page.id}`,
        kind: 'page',
        label: `Page ${page.pageNumber}`,
        text,
        imageBase64: page.imageBase64 || coverArt,
        motion: MOTION_CYCLE[idx % MOTION_CYCLE.length],
        durationSec: estimateReadDurationSec(text, 3.8, 12),
        textPosition: page.layout === 'full-bleed-text-top' ? 'top' : 'bottom',
      });
    });

    const lastArt =
      [...pages].reverse().find((p) => p.imageBase64)?.imageBase64 || coverArt;
    const dedication = (project.childrensConfig?.dedication || '').trim();

    scenes.push({
      id: 'scene-ending',
      kind: 'ending',
      label: 'The End',
      text: dedication ? `The End. ${dedication}` : 'The End.',
      subtitle: dedication || (author ? `Written by ${author}` : 'Created with Lore'),
      imageBase64: lastArt,
      motion: 'zoom-out',
      durationSec: 4.0,
      textPosition: 'center',
    });
  } else {
    // Standard Book -> Animated Book Trailer / Chapter Reel
    const coverArt = project.outline?.coverImage;
    scenes.push({
      id: 'scene-title',
      kind: 'title',
      label: 'Title Card',
      text: author ? `${title}. By ${author}.` : title,
      subtitle: author ? `By ${author}` : 'Animated Book Preview',
      imageBase64: coverArt,
      motion: 'zoom-in',
      durationSec: 4.0,
      textPosition: 'center',
    });

    const chapters = project.chapters || [];
    const outlineChapters = project.outline?.chapters || [];

    if (chapters.length > 0) {
      chapters.forEach((chap, idx) => {
        const displayTitle =
          stripChapterPrefix(chap.title, chap.chapterNumber) || chap.title;
        const outlineMatch = outlineChapters.find(
          (oc) => oc.chapterNumber === chap.chapterNumber
        );
        const bodyCleaned = stripLeadingDuplicateHeading(
          chap.content || '',
          chap.title,
          chap.chapterNumber
        );
        const narrationText =
          outlineMatch?.summary?.trim() ||
          cleanMarkdownExcerpt(bodyCleaned, 210) ||
          displayTitle;

        scenes.push({
          id: `scene-chap-${chap.chapterNumber}-${idx}`,
          kind: 'page',
          label:
            chap.chapterNumber === 0
              ? 'Intro'
              : `Ch. ${chap.chapterNumber}`,
          text: narrationText,
          subtitle: displayTitle,
          imageBase64: chap.image || coverArt,
          motion: MOTION_CYCLE[idx % MOTION_CYCLE.length],
          durationSec: estimateReadDurationSec(narrationText, 4.5, 11),
          textPosition: 'bottom',
        });
      });
    } else if (project.outline?.description) {
      scenes.push({
        id: 'scene-synopsis',
        kind: 'page',
        label: 'Story Synopsis',
        text: project.outline.description,
        imageBase64: coverArt,
        motion: 'pan-right',
        durationSec: estimateReadDurationSec(project.outline.description, 4.5, 10),
        textPosition: 'bottom',
      });
    }

    scenes.push({
      id: 'scene-ending',
      kind: 'ending',
      label: 'The End',
      text: `${title}.`,
      subtitle: author ? `By ${author}` : 'Thanks for watching',
      imageBase64: coverArt,
      motion: 'zoom-out',
      durationSec: 3.6,
      textPosition: 'center',
    });
  }

  return scenes;
}

export function getDefaultParticleThemeForProject(project: BookProject): ParticleTheme {
  const style = project.childrensConfig?.storyStyle;
  if (style === 'bedtime') return 'fireflies';
  if (style === 'silly' || style === 'rhyming') return 'sparkles';
  if (style === 'adventure') return 'petals';
  return project.bookType === 'childrens' ? 'fireflies' : 'sparkles';
}

export function getDefaultMusicMoodForProject(project: BookProject): MusicMood {
  const style = project.childrensConfig?.storyStyle;
  if (style === 'bedtime') return 'lullaby';
  if (style === 'silly' || style === 'rhyming') return 'playful';
  if (style === 'adventure') return 'adventure';
  return project.bookType === 'childrens' ? 'lullaby' : 'adventure';
}

export async function sampleScenePalettes(
  scenes: MovieScene[]
): Promise<Record<string, ImageBandPalette>> {
  const result: Record<string, ImageBandPalette> = {};
  for (const scene of scenes) {
    if (!scene.imageBase64) continue;
    const band: 'top' | 'bottom' = scene.textPosition === 'top' ? 'top' : 'bottom';
    result[scene.id] = await sampleImageBandPalette(scene.imageBase64, band);
  }
  return result;
}

export async function preloadSceneImages(
  scenes: MovieScene[]
): Promise<Map<string, HTMLImageElement>> {
  const map = new Map<string, HTMLImageElement>();
  const uniqueSources = new Map<string, Promise<HTMLImageElement | null>>();

  const loadOne = (src: string): Promise<HTMLImageElement | null> => {
    if (uniqueSources.has(src)) return uniqueSources.get(src)!;
    const promise = new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = toDataUri(src);
    });
    uniqueSources.set(src, promise);
    return promise;
  };

  await Promise.all(
    scenes.map(async (scene) => {
      if (!scene.imageBase64) return;
      const img = await loadOne(scene.imageBase64);
      if (img) map.set(scene.id, img);
    })
  );

  return map;
}

export function decodeBase64AudioBytes(base64: string): Uint8Array {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return new Uint8Array(0);
  }
}

export async function decodeSpeechBase64ToAudioBuffer(
  base64: string,
  ctx: AudioContext,
  sampleRate = 24000
): Promise<AudioBuffer> {
  const bytes = decodeBase64AudioBytes(base64);
  if (bytes.byteLength === 0) {
    throw new Error('Empty audio data returned.');
  }
  try {
    const copy = new Uint8Array(bytes).buffer;
    return await ctx.decodeAudioData(copy);
  } catch {
    // Fallback for headerless L16 PCM
  }

  let byteLength = bytes.byteLength;
  if (byteLength % 2 !== 0) byteLength -= 1;
  const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, byteLength / 2);
  const buffer = ctx.createBuffer(1, int16.length, sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < int16.length; i++) {
    channel[i] = int16[i] / 32768.0;
  }
  return buffer;
}

/**
 * Pure Web Audio API cozy storybook background music synthesizer.
 * Zero external audio URLs; routes cleanly to speakers and/or MediaRecorder audio stream.
 */
const REEL_MUSIC: Record<ReelMusicMood, { intervalMs: number; chords: number[][]; pulse: number; sparse?: boolean }> = {
  suspense: { intervalMs: 450, chords: [[38, 50, 57, 60], [34, 46, 53, 57], [36, 48, 55, 58], [33, 45, 52, 58]], pulse: 0.23 },
  warm: { intervalMs: 520, chords: [[41, 57, 60, 64], [40, 55, 60, 67], [38, 53, 57, 64], [43, 55, 62, 67]], pulse: 0.08 },
  uplifting: { intervalMs: 360, chords: [[36, 52, 55, 62], [43, 55, 59, 62], [45, 57, 60, 64], [41, 53, 57, 60]], pulse: 0.17 },
  minimal: { intervalMs: 660, chords: [[38, 53, 57, 60], [41, 53, 60, 64], [36, 52, 55, 62], [43, 55, 58, 62]], pulse: 0.035, sparse: true },
};

const midiFrequency = (pitch: number) => 440 * Math.pow(2, (pitch - 69) / 12);

export class StorybookMusicEngine {
  private ctx: AudioContext;
  private masterGain: GainNode;
  private timerId: number | null = null;
  private step = 0;
  private mood: MusicMood;
  private running = false;
  private baseVolume = 0.16;

  constructor(ctx: AudioContext, destination: AudioNode, mood: MusicMood) {
    this.ctx = ctx;
    this.mood = mood;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.0001;
    this.masterGain.connect(destination);
  }

  start() {
    if (this.mood === 'none' || this.running) return;
    this.running = true;
    this.step = 0;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(0.0001, now);
    this.masterGain.gain.linearRampToValueAtTime(this.baseVolume, now + 0.7);

    const reelScore = REEL_MUSIC[this.mood as ReelMusicMood];
    const intervalMs = reelScore?.intervalMs ??
      (this.mood === 'playful' ? 320 : this.mood === 'adventure' ? 420 : 540);

    this.triggerStep();
    this.timerId = window.setInterval(() => {
      if (!this.running) return;
      this.triggerStep();
    }, intervalMs);
  }

  setDucked(ducked: boolean) {
    if (!this.running || this.mood === 'none') return;
    const now = this.ctx.currentTime;
    const target = ducked ? this.baseVolume * 0.34 : this.baseVolume;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(target, now, 0.18);
  }

  stop() {
    this.running = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    try {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(0.0001, now, 0.08);
    } catch {
      // Ignore closed context
    }
  }

  private playTone(
    freq: number,
    duration: number,
    volume: number,
    type: OscillatorType = 'sine',
    delaySec = 0,
    attackSec = 0.03
  ) {
    if (!this.running) return;
    const start = this.ctx.currentTime + delaySec;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(type === 'triangle' ? 1800 : 2400, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(volume, start + attackSec);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  private triggerStep() {
    const s = this.step++;
    const reelScore = REEL_MUSIC[this.mood as ReelMusicMood];
    if (reelScore) {
      const beat = s % 4;
      const chord = reelScore.chords[Math.floor(s / 4) % reelScore.chords.length];
      const beatSec = reelScore.intervalMs / 1000;
      if (beat === 0) {
        this.playTone(midiFrequency(chord[0]), beatSec * 4.2, 0.33, 'sine', 0, 0.16);
        this.playTone(midiFrequency(chord[2]), beatSec * 4.1, 0.1, 'triangle', 0.04, 0.45);
      }
      if ((!reelScore.sparse && beat !== 2) || (reelScore.sparse && beat === 2)) {
        const note = chord[[1, 3, 2, 1][beat]] + 12;
        this.playTone(midiFrequency(note), beatSec * 2.1, 0.15, 'sine', 0.04, 0.08);
      }
      if (beat === 0 || beat === 2) this.playTone(58, 0.22, reelScore.pulse, 'sine');
      return;
    }
    if (this.mood === 'lullaby') {
      // Warm F major pentatonic celesta lullaby
      const melody = [
        349.23, 440.0, 523.25, 659.25, 587.33, 523.25, 440.0, 392.0,
        349.23, 523.25, 698.46, 659.25, 523.25, 440.0, 392.0, 349.23,
      ];
      const bass = [174.61, 130.81, 146.83, 196.0];
      const note = melody[s % melody.length];
      this.playTone(note, 1.35, 0.34, 'sine');
      this.playTone(note * 2, 0.65, 0.07, 'triangle');
      if (s % 4 === 0) {
        const b = bass[Math.floor(s / 4) % bass.length];
        this.playTone(b, 2.2, 0.28, 'sine');
      }
    } else if (this.mood === 'playful') {
      // Bouncy C major storybook pizzicato / marimba
      const melody = [
        523.25, 659.25, 783.99, 659.25, 587.33, 739.99, 880.0, 783.99,
        659.25, 587.33, 523.25, 440.0, 493.88, 587.33, 659.25, 523.25,
      ];
      const bass = [261.63, 196.0, 220.0, 174.61];
      const note = melody[s % melody.length];
      this.playTone(note, 0.36, 0.32, 'triangle');
      if (s % 2 === 0) {
        const b = bass[Math.floor(s / 4) % bass.length];
        this.playTone(b, 0.45, 0.24, 'sine');
      }
    } else if (this.mood === 'adventure') {
      // Warm G major storybook harp + swell
      const chords = [
        [196.0, 293.66, 392.0, 493.88], // G
        [164.81, 246.94, 329.63, 392.0], // Em
        [130.81, 261.63, 329.63, 392.0], // C
        [146.83, 293.66, 369.99, 440.0], // D
      ];
      const chord = chords[Math.floor(s / 4) % chords.length];
      const arpNote = chord[s % 4];
      this.playTone(arpNote, 1.15, 0.3, 'triangle');
      if (s % 4 === 0) {
        this.playTone(chord[0], 1.9, 0.26, 'sine');
        this.playTone(chord[2], 1.7, 0.14, 'sine', 0.04);
      }
    }
  }
}

// --- Canvas Rendering Utilities ---

function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function resolveCanvasFontFamily(fontFamily: ChildrensFontFamily): string {
  switch (fontFamily) {
    case 'rounded-sans':
      return '"Nunito", "Fredoka", "Plus Jakarta Sans", ui-rounded, sans-serif';
    case 'playful-display':
      return '"Fredoka", "Nunito", Georgia, serif';
    case 'storybook-serif':
    default:
      return '"Merriweather", "Lora", Georgia, serif';
  }
}

function drawCoverFallbackBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number
) {
  const grad = ctx.createLinearGradient(0, 0, w, h);
  if (seed % 2 === 0) {
    grad.addColorStop(0, '#1e293b');
    grad.addColorStop(0.55, '#1e3a5f');
    grad.addColorStop(1, '#0f172a');
  } else {
    grad.addColorStop(0, '#1e1b4b');
    grad.addColorStop(0.55, '#312e81');
    grad.addColorStop(1, '#0f172a');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

function drawAnimatedSceneArtwork(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | undefined,
  w: number,
  h: number,
  motion: CameraMotionPreset,
  progress: number,
  sceneIndex: number,
  blurSoft = false
) {
  if (!img || !img.naturalWidth || !img.naturalHeight) {
    drawCoverFallbackBackdrop(ctx, w, h, sceneIndex);
    return;
  }

  const e = easeInOutCubic(progress);
  // Cover-fit base size with 16% overscan so zooms & pans never expose edges
  const baseScale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  let zoom = 1.12;
  let offsetX = 0;
  let offsetY = 0;
  let rotationRad = 0;

  switch (motion) {
    case 'zoom-in':
      zoom = 1.06 + e * 0.13;
      offsetY = -h * 0.015 * e;
      break;
    case 'zoom-out':
      zoom = 1.2 - e * 0.13;
      offsetY = h * 0.012 * (1 - e);
      break;
    case 'pan-right':
      zoom = 1.16;
      offsetX = (-0.045 + e * 0.09) * w;
      break;
    case 'pan-left':
      zoom = 1.16;
      offsetX = (0.045 - e * 0.09) * w;
      break;
    case 'cartoon-bob': {
      const wave = Math.sin(progress * Math.PI * 2);
      const bob = Math.sin(progress * Math.PI * 3);
      zoom = 1.11 + 0.045 * Math.sin(progress * Math.PI) + 0.012 * bob;
      offsetY = wave * h * 0.018;
      offsetX = Math.cos(progress * Math.PI * 2) * w * 0.012;
      rotationRad = Math.sin(progress * Math.PI * 2) * 0.012; // ~0.7 deg gentle storybook sway
      break;
    }
    case 'sky-rise':
      zoom = 1.16 + e * 0.04;
      offsetY = (0.04 - e * 0.08) * h;
      break;
  }

  const drawW = img.naturalWidth * baseScale * zoom;
  const drawH = img.naturalHeight * baseScale * zoom;

  ctx.save();
  if (blurSoft) {
    ctx.filter = 'blur(8px) brightness(0.76)';
  }
  ctx.translate(w / 2 + offsetX, h / 2 + offsetY);
  if (rotationRad !== 0) {
    ctx.rotate(rotationRad);
  }
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  // Subtle warm cinema vignette for cohesive storybook atmosphere
  const vig = ctx.createRadialGradient(
    w / 2,
    h / 2,
    Math.min(w, h) * 0.34,
    w / 2,
    h / 2,
    Math.max(w, h) * 0.78
  );
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(6,10,20,0.28)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
}

function drawParticlesOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  theme: ParticleTheme,
  globalTimeSec: number
) {
  if (theme === 'none') return;

  const count = theme === 'fireflies' ? 22 : theme === 'sparkles' ? 28 : 24;
  ctx.save();

  for (let i = 0; i < count; i++) {
    // Deterministic pseudo-random seeds per particle
    const seedA = Math.sin(i * 127.1 + 311.7) * 43758.5453;
    const randA = seedA - Math.floor(seedA);
    const seedB = Math.sin(i * 269.5 + 183.3) * 43758.5453;
    const randB = seedB - Math.floor(seedB);
    const seedC = Math.sin(i * 419.2 + 97.1) * 43758.5453;
    const randC = seedC - Math.floor(seedC);

    if (theme === 'fireflies') {
      const speed = 0.25 + randC * 0.35;
      const x =
        ((randA * w + Math.sin(globalTimeSec * speed + i * 2.1) * w * 0.08) % w + w) % w;
      const y =
        ((randB * h - globalTimeSec * (10 + randC * 16) + Math.cos(globalTimeSec * 0.7 + i) * 18) %
          h +
          h) %
        h;
      const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(globalTimeSec * (2.2 + randC * 2.4) + i * 1.7));
      const radius = (3.5 + randC * 5) * (Math.min(w, h) / 720);

      const glow = ctx.createRadialGradient(x, y, 0, x, y, radius * 3.4);
      glow.addColorStop(0, `rgba(255, 245, 180, ${0.85 * pulse})`);
      glow.addColorStop(0.4, `rgba(253, 224, 71, ${0.35 * pulse})`);
      glow.addColorStop(1, 'rgba(253, 224, 71, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, radius * 3.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (theme === 'sparkles') {
      const x = randA * w;
      const y = ((randB * h - globalTimeSec * (14 + randC * 12)) % h + h) % h;
      const twinkle = Math.max(
        0,
        Math.sin(globalTimeSec * (2.6 + randC * 3.2) + i * 2.3)
      );
      if (twinkle < 0.08) continue;
      const size = (4 + randC * 7) * twinkle * (Math.min(w, h) / 720);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(globalTimeSec * 0.6 + i);
      ctx.fillStyle = `rgba(255, 252, 230, ${0.88 * twinkle})`;
      ctx.beginPath();
      // 4-point storybook star
      for (let p = 0; p < 8; p++) {
        const r = p % 2 === 0 ? size : size * 0.28;
        const angle = (p * Math.PI) / 4;
        const px = Math.cos(angle) * r;
        const py = Math.sin(angle) * r;
        if (p === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else if (theme === 'snow') {
      const fallSpeed = 28 + randC * 42;
      const y = ((randB * h + globalTimeSec * fallSpeed) % h + h) % h;
      const x =
        ((randA * w + Math.sin(globalTimeSec * (0.9 + randC) + i) * 34) % w + w) % w;
      const r = (2.2 + randC * 4.2) * (Math.min(w, h) / 720);
      ctx.fillStyle = `rgba(255, 255, 255, ${0.48 + randC * 0.42})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (theme === 'petals') {
      const fallSpeed = 24 + randC * 32;
      const y = ((randB * h + globalTimeSec * fallSpeed) % h + h) % h;
      const x =
        ((randA * w + globalTimeSec * 16 + Math.sin(globalTimeSec * 1.4 + i) * 42) % w + w) % w;
      const s = (5 + randC * 5.5) * (Math.min(w, h) / 720);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(globalTimeSec * (0.8 + randC) + i);
      ctx.fillStyle =
        i % 3 === 0
          ? 'rgba(254, 205, 211, 0.72)'
          : i % 3 === 1
            ? 'rgba(254, 240, 138, 0.68)'
            : 'rgba(255, 255, 255, 0.72)';
      ctx.beginPath();
      ctx.ellipse(0, 0, s, s * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  ctx.restore();
}

interface WrappedWordLine {
  words: Array<{ text: string; globalIndex: number; width: number }>;
  totalWidth: number;
}

function wrapWordsForCanvas(
  ctx: CanvasRenderingContext2D,
  rawText: string,
  maxWidth: number
): { lines: WrappedWordLine[]; totalWords: number } {
  const spaceW = ctx.measureText(' ').width;
  const paragraphs = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((p) => p.trim())
    .filter(Boolean);

  const lines: WrappedWordLine[] = [];
  let globalIndex = 0;

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    let currentWords: Array<{ text: string; globalIndex: number; width: number }> = [];
    let currentWidth = 0;

    for (const word of words) {
      const w = ctx.measureText(word).width;
      const nextWidth =
        currentWords.length === 0 ? w : currentWidth + spaceW + w;
      if (nextWidth > maxWidth && currentWords.length > 0) {
        lines.push({ words: currentWords, totalWidth: currentWidth });
        currentWords = [{ text: word, globalIndex: globalIndex++, width: w }];
        currentWidth = w;
      } else {
        currentWords.push({ text: word, globalIndex: globalIndex++, width: w });
        currentWidth = nextWidth;
      }
    }

    if (currentWords.length > 0) {
      lines.push({ words: currentWords, totalWidth: currentWidth });
    }
  }

  return { lines, totalWords: globalIndex };
}

function drawBlendedReadAlongText(
  ctx: CanvasRenderingContext2D,
  scene: MovieScene,
  w: number,
  h: number,
  progress: number,
  fontFamily: ChildrensFontFamily
) {
  const text = (scene.text || '').trim();
  if (!text) return;

  const isTop = scene.textPosition === 'top';
  const palette: ImageBandPalette = scene.palette || {
    r: 14,
    g: 20,
    b: 34,
    isDark: true,
  };

  const minDim = Math.min(w, h);
  const baseFontPx = Math.round(minDim * (w > h ? 0.044 : 0.046));
  const fontStack = resolveCanvasFontFamily(fontFamily);

  // Auto-fit font size so up to 5 lines sit gracefully along the edge without crowding artwork
  let fontPx = Math.max(22, Math.min(44, baseFontPx));
  const maxTextWidth = w * 0.84;
  ctx.font = `600 ${fontPx}px ${fontStack}`;
  let wrapped = wrapWordsForCanvas(ctx, text, maxTextWidth);
  while (wrapped.lines.length > 4 && fontPx > 18) {
    fontPx -= 2;
    ctx.font = `600 ${fontPx}px ${fontStack}`;
    wrapped = wrapWordsForCanvas(ctx, text, maxTextWidth);
  }

  const lineHeight = Math.round(fontPx * 1.38);
  const blockHeight = wrapped.lines.length * lineHeight;
  const edgePad = Math.round(h * 0.055);
  const bandHeight = Math.min(h * 0.44, blockHeight + edgePad * 2.4);

  // Seamless feathered blend gradient sampled from the artwork's own edge colors (NO box!)
  ctx.save();
  const { r, g, b, isDark } = palette;
  const peakAlpha = isDark ? 0.78 : 0.8;
  const midAlpha = isDark ? 0.42 : 0.44;
  const grad = isTop
    ? ctx.createLinearGradient(0, 0, 0, bandHeight)
    : ctx.createLinearGradient(0, h, 0, h - bandHeight);
  grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${peakAlpha})`);
  grad.addColorStop(0.58, `rgba(${r}, ${g}, ${b}, ${midAlpha})`);
  grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, isTop ? 0 : h - bandHeight, w, bandHeight);

  // Soft entrance opacity for text
  const textFadeIn = easeOutCubic(Math.min(1, progress / 0.12));
  const textFadeOut = progress > 0.92 ? easeOutCubic((1 - progress) / 0.08) : 1;
  ctx.globalAlpha = Math.max(0, Math.min(1, textFadeIn * textFadeOut));

  // Compute read-along active word index across 8% -> 88% of scene duration
  const readPhase = Math.max(0, Math.min(1, (progress - 0.05) / 0.83));
  const activeWordFloat = readPhase * wrapped.totalWords;

  ctx.font = `600 ${fontPx}px ${fontStack}`;
  ctx.textBaseline = 'middle';
  const spaceW = ctx.measureText(' ').width;

  const startY = isTop
    ? edgePad + lineHeight * 0.5
    : h - edgePad - blockHeight + lineHeight * 0.5;

  const baseFill = isDark ? 'rgba(255, 253, 248, 0.86)' : 'rgba(15, 23, 42, 0.82)';
  const spokenFill = isDark ? '#ffffff' : '#0f172a';
  const activeHighlight = isDark ? '#fde68a' : '#1d4ed8';
  const shadowColor = isDark
    ? 'rgba(6, 10, 20, 0.92)'
    : 'rgba(255, 253, 248, 0.96)';

  wrapped.lines.forEach((line, lineIdx) => {
    const y = startY + lineIdx * lineHeight;
    let cursorX = (w - line.totalWidth) / 2;

    line.words.forEach((wordObj, wordIdx) => {
      const isCurrent =
        wordObj.globalIndex <= activeWordFloat &&
        wordObj.globalIndex + 1.15 > activeWordFloat;
      const isSpoken = wordObj.globalIndex < activeWordFloat;

      ctx.save();
      ctx.shadowColor = shadowColor;
      ctx.shadowBlur = isCurrent ? 14 : 9;
      ctx.shadowOffsetY = 2;

      if (isCurrent) {
        ctx.fillStyle = activeHighlight;
        ctx.font = `700 ${Math.round(fontPx * 1.04)}px ${fontStack}`;
      } else {
        ctx.fillStyle = isSpoken ? spokenFill : baseFill;
        ctx.font = `600 ${fontPx}px ${fontStack}`;
      }

      ctx.fillText(wordObj.text, cursorX, y);
      ctx.restore();

      cursorX += wordObj.width + (wordIdx < line.words.length - 1 ? spaceW : 0);
    });
  });

  ctx.restore();
}

function drawTitleOrEndingCard(
  ctx: CanvasRenderingContext2D,
  scene: MovieScene,
  settings: MovieRenderSettings,
  w: number,
  h: number,
  progress: number
) {
  const enter = easeOutCubic(Math.min(1, progress / 0.28));
  const exit = progress > 0.86 ? easeOutCubic((1 - progress) / 0.14) : 1;
  const alpha = Math.max(0, Math.min(1, enter * exit));
  const riseY = (1 - enter) * 28;
  const fontStack = resolveCanvasFontFamily(settings.fontFamily);
  const minDim = Math.min(w, h);

  ctx.save();
  // Soft cinematic center dusk wash so cover/ending art glows behind title cleanly
  const wash = ctx.createRadialGradient(
    w / 2,
    h / 2,
    minDim * 0.05,
    w / 2,
    h / 2,
    Math.max(w, h) * 0.65
  );
  wash.addColorStop(0, 'rgba(10, 15, 30, 0.62)');
  wash.addColorStop(0.65, 'rgba(10, 15, 30, 0.34)');
  wash.addColorStop(1, 'rgba(10, 15, 30, 0.56)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, w, h);

  ctx.globalAlpha = alpha;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const headline = scene.kind === 'title' ? settings.title : 'The End';
  const headlineSize = Math.round(minDim * (scene.kind === 'title' ? 0.082 : 0.095));

  ctx.font = `700 ${headlineSize}px ${fontStack}`;
  const wrappedTitle = wrapWordsForCanvas(ctx, headline, w * 0.82);
  const titleLineH = Math.round(headlineSize * 1.18);
  const totalTitleH = wrappedTitle.lines.length * titleLineH;
  const titleCenterY = h * 0.47 + riseY;

  ctx.fillStyle = '#fffdf8';
  ctx.shadowColor = 'rgba(5, 8, 18, 0.9)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 3;

  wrappedTitle.lines.forEach((line, idx) => {
    const lineText = line.words.map((wd) => wd.text).join(' ');
    const y = titleCenterY - totalTitleH / 2 + titleLineH * (idx + 0.5);
    ctx.fillText(lineText, w / 2, y);
  });

  // Delicate golden storybook divider rule
  const ruleY = titleCenterY + totalTitleH / 2 + Math.round(minDim * 0.036);
  const ruleW = Math.round(minDim * 0.16 * enter);
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.78)';
  ctx.lineWidth = Math.max(2, Math.round(minDim * 0.004));
  ctx.beginPath();
  ctx.moveTo(w / 2 - ruleW / 2, ruleY);
  ctx.lineTo(w / 2 + ruleW / 2, ruleY);
  ctx.stroke();

  // Subtitle (Author credit or dedication)
  const sub = (scene.subtitle || '').trim();
  if (sub) {
    const subSize = Math.round(minDim * 0.036);
    ctx.font = `500 ${subSize}px ${fontStack}`;
    ctx.fillStyle = 'rgba(255, 250, 235, 0.92)';
    const wrappedSub = wrapWordsForCanvas(ctx, sub, w * 0.76);
    const subLineH = Math.round(subSize * 1.38);
    wrappedSub.lines.forEach((line, idx) => {
      const lineText = line.words.map((wd) => wd.text).join(' ');
      ctx.fillText(lineText, w / 2, ruleY + Math.round(minDim * 0.055) + idx * subLineH);
    });
  }

  ctx.restore();
}

function drawCompleteScene(
  ctx: CanvasRenderingContext2D,
  scene: MovieScene,
  sceneIndex: number,
  images: Map<string, HTMLImageElement>,
  settings: MovieRenderSettings,
  w: number,
  h: number,
  localProgress: number
) {
  const img = images.get(scene.id);
  const blurSoft = scene.kind === 'ending';

  drawAnimatedSceneArtwork(
    ctx,
    img,
    w,
    h,
    scene.motion,
    localProgress,
    sceneIndex,
    blurSoft
  );

  if (scene.kind === 'title' || scene.kind === 'ending') {
    drawTitleOrEndingCard(ctx, scene, settings, w, h, localProgress);
  } else if (settings.showSubtitles) {
    drawBlendedReadAlongText(
      ctx,
      scene,
      w,
      h,
      localProgress,
      settings.fontFamily
    );
  }
}

export interface TimelinePosition {
  sceneIndex: number;
  localTimeSec: number;
  localProgress: number;
  totalDurationSec: number;
  sceneStartSec: number;
  sceneDurationSec: number;
}

export function getTotalMovieDurationSec(scenes: MovieScene[]): number {
  return scenes.reduce((sum, s) => sum + Math.max(1.5, s.durationSec), 0);
}

export function resolveTimelinePosition(
  scenes: MovieScene[],
  timeSec: number
): TimelinePosition {
  const totalDurationSec = getTotalMovieDurationSec(scenes);
  const clamped = Math.max(0, Math.min(totalDurationSec, timeSec));
  let acc = 0;

  for (let i = 0; i < scenes.length; i++) {
    const dur = Math.max(1.5, scenes[i].durationSec);
    if (clamped <= acc + dur || i === scenes.length - 1) {
      const localTimeSec = Math.max(0, Math.min(dur, clamped - acc));
      return {
        sceneIndex: i,
        localTimeSec,
        localProgress: dur > 0 ? localTimeSec / dur : 0,
        totalDurationSec,
        sceneStartSec: acc,
        sceneDurationSec: dur,
      };
    }
    acc += dur;
  }

  return {
    sceneIndex: 0,
    localTimeSec: 0,
    localProgress: 0,
    totalDurationSec,
    sceneStartSec: 0,
    sceneDurationSec: 1,
  };
}

/**
 * Renders a single frame of the animated storybook cartoon movie at `globalTimeSec`,
 * including smooth transitions between adjacent scenes and atmospheric cartoon particles.
 */
export function renderAnimatedMovieFrame(
  ctx: CanvasRenderingContext2D,
  scenes: MovieScene[],
  images: Map<string, HTMLImageElement>,
  settings: MovieRenderSettings,
  globalTimeSec: number
): TimelinePosition {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (scenes.length === 0) {
    drawCoverFallbackBackdrop(ctx, w, h, 0);
    return {
      sceneIndex: 0,
      localTimeSec: 0,
      localProgress: 0,
      totalDurationSec: 0,
      sceneStartSec: 0,
      sceneDurationSec: 0,
    };
  }

  const pos = resolveTimelinePosition(scenes, globalTimeSec);
  const currentScene = scenes[pos.sceneIndex];
  if (settings.reel) {
    const image = images.get(currentScene.id);
    if (image && (currentScene.kind !== 'ending' || !currentScene.reelCover)) {
      drawAnimatedSceneArtwork(ctx, image, w, h, currentScene.motion, pos.localProgress, pos.sceneIndex);
    }
    drawReelOverlay(ctx, currentScene, settings, image, pos);
    return pos;
  }
  const prevScene = pos.sceneIndex > 0 ? scenes[pos.sceneIndex - 1] : null;
  const TRANSITION_SEC = 0.65;

  const isTransitioning =
    Boolean(prevScene) && pos.localTimeSec < TRANSITION_SEC;

  if (!isTransitioning || !prevScene) {
    drawCompleteScene(
      ctx,
      currentScene,
      pos.sceneIndex,
      images,
      settings,
      w,
      h,
      pos.localProgress
    );
  } else {
    const t = easeInOutCubic(pos.localTimeSec / TRANSITION_SEC);

    if (settings.transition === 'dissolve') {
      drawCompleteScene(ctx, prevScene, pos.sceneIndex - 1, images, settings, w, h, 1);
      ctx.save();
      ctx.globalAlpha = t;
      drawCompleteScene(
        ctx,
        currentScene,
        pos.sceneIndex,
        images,
        settings,
        w,
        h,
        pos.localProgress
      );
      ctx.restore();
    } else if (settings.transition === 'iris') {
      // Classic cartoon circular iris reveal!
      drawCompleteScene(ctx, prevScene, pos.sceneIndex - 1, images, settings, w, h, 1);
      const maxRadius = Math.hypot(w, h) * 0.62;
      ctx.save();
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, maxRadius * t, 0, Math.PI * 2);
      ctx.clip();
      drawCompleteScene(
        ctx,
        currentScene,
        pos.sceneIndex,
        images,
        settings,
        w,
        h,
        pos.localProgress
      );
      ctx.restore();
    } else if (settings.transition === 'page-turn') {
      // Storybook page wipe with subtle soft shadow crease
      drawCompleteScene(
        ctx,
        currentScene,
        pos.sceneIndex,
        images,
        settings,
        w,
        h,
        pos.localProgress
      );
      const splitX = w * (1 - t);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, h);
      ctx.clip();
      drawCompleteScene(ctx, prevScene, pos.sceneIndex - 1, images, settings, w, h, 1);
      ctx.restore();

      const creaseW = Math.max(24, w * 0.045);
      const shadow = ctx.createLinearGradient(splitX - creaseW, 0, splitX + creaseW * 0.6, 0);
      shadow.addColorStop(0, 'rgba(0,0,0,0)');
      shadow.addColorStop(0.6, 'rgba(10,15,28,0.42)');
      shadow.addColorStop(0.72, 'rgba(255,251,235,0.28)');
      shadow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = shadow;
      ctx.fillRect(splitX - creaseW, 0, creaseW * 1.6, h);
    } else {
      // Camera Slide
      ctx.save();
      ctx.translate(-w * t, 0);
      drawCompleteScene(ctx, prevScene, pos.sceneIndex - 1, images, settings, w, h, 1);
      ctx.restore();

      ctx.save();
      ctx.translate(w * (1 - t), 0);
      drawCompleteScene(
        ctx,
        currentScene,
        pos.sceneIndex,
        images,
        settings,
        w,
        h,
        pos.localProgress
      );
      ctx.restore();
    }
  }

  // Global atmospheric cartoon particles on top
  drawParticlesOverlay(ctx, w, h, settings.particles, globalTimeSec);

  return pos;
}

function getSupportedVideoMimeTypes(reel = false) {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Your browser does not support video recording. Try Chrome, Edge, or Safari.');
  }
  const h264 = reel ? 'avc1.42002A' : 'avc1.42E01E';
  const candidates = [
    `video/mp4;codecs=${h264},mp4a.40.2`,
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  return [...candidates.filter(candidate => MediaRecorder.isTypeSupported(candidate)), ''];
}

export function pickSupportedVideoMimeType(): { mimeType: string; extension: 'mp4' | 'webm' } {
  const [mimeType] = getSupportedVideoMimeTypes();
  return { mimeType, extension: mimeType.startsWith('video/mp4') ? 'mp4' : 'webm' };
}

export interface ExportVideoResult {
  blob: Blob;
  url: string;
  extension: 'mp4' | 'webm';
  mimeType: string;
  durationSec: number;
}

export interface ExportVideoProgress {
  elapsedSec: number;
  totalSec: number;
  sceneIndex: number;
  sceneCount: number;
  percent: number;
}

interface ExportOptions {
  onProgress?: (progress: ExportVideoProgress) => void;
  signal?: AbortSignal;
  monitorSpeakers?: boolean;
  audioContext?: AudioContext;
}

/** Records the composed video and its audio mix in the browser. */
export async function exportAnimatedMovieVideo(
  canvas: HTMLCanvasElement,
  scenes: MovieScene[],
  images: Map<string, HTMLImageElement>,
  settings: MovieRenderSettings,
  options?: ExportOptions,
): Promise<ExportVideoResult> {
  if (scenes.length === 0) throw new Error('No scenes available to render.');
  if (options?.signal?.aborted) throw new Error('Video rendering cancelled.');
  if (typeof canvas.captureStream !== 'function') {
    throw new Error('This browser cannot record the video canvas. Try Chrome, Edge, or Safari.');
  }
  if (settings.reel && document.hidden) throw new Error('Keep this tab open while the reel renders.');

  const mimeTypes = getSupportedVideoMimeTypes(Boolean(settings.reel));
  const spec = settings.reel ? REEL_VIDEO_SIZE : VIDEO_ASPECT_SPECS[settings.aspect];
  canvas.width = spec.width;
  canvas.height = spec.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to initialize the video renderer.');

  const AudioCtx = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!options?.audioContext && !AudioCtx) throw new Error('This browser does not support audio mixing.');
  const audioCtx = options?.audioContext ?? new AudioCtx();
  const activeTracks: MediaStreamTrack[] = [];
  const activeSources: AudioBufferSourceNode[] = [];
  let music: StorybookMusicEngine | undefined;

  try {
    if (audioCtx.state !== 'running') await resumeRecordingAudio(audioCtx, options?.signal);
    if (options?.signal?.aborted) throw new Error('Video rendering cancelled.');

    const mixDestination = audioCtx.createMediaStreamDestination();
    activeTracks.push(...mixDestination.stream.getAudioTracks());
    const masterBus = audioCtx.createGain();
    masterBus.connect(mixDestination);
    if (options?.monitorSpeakers) masterBus.connect(audioCtx.destination);

    // Keep the audio track active through pauses between narration clips.
    const anchor = audioCtx.createOscillator();
    const anchorGain = audioCtx.createGain();
    anchorGain.gain.value = 0.00001;
    anchor.connect(anchorGain).connect(masterBus);
    anchor.start();

    renderAnimatedMovieFrame(ctx, scenes, images, settings, 0);
    activeTracks.push(...canvas.captureStream(30).getVideoTracks());
    music = new StorybookMusicEngine(audioCtx, masterBus, settings.musicMood);
    const recorder = startMovieRecorder(new MediaStream(activeTracks), mimeTypes, Boolean(settings.reel));
    return await recordMovieFrames(recorder, ctx, scenes, images, settings, {
      audioCtx, masterBus, music, activeSources,
    }, options);
  } finally {
    music?.stop();
    activeSources.forEach(source => {
      source.onended = null;
      try { source.stop(); } catch { /* The source already stopped. */ }
    });
    activeTracks.forEach(track => track.stop());
    if (audioCtx.state !== 'closed') void audioCtx.close().catch(() => {});
  }
}

function resumeRecordingAudio(audioCtx: AudioContext, signal?: AbortSignal) {
  let timeout = 0;
  let abort: (() => void) | undefined;
  const ready = new Promise<void>((resolve, reject) => {
    abort = () => reject(new Error('Video rendering cancelled.'));
    timeout = window.setTimeout(() => reject(new Error('Audio could not start. Tap Render again to enable audio.')), 5000);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    else void audioCtx.resume().then(resolve, reject);
  });
  return ready.finally(() => {
    window.clearTimeout(timeout);
    if (abort) signal?.removeEventListener('abort', abort);
  });
}

function startMovieRecorder(stream: MediaStream, mimeTypes: string[], reel: boolean) {
  for (const mimeType of mimeTypes) {
    try {
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: reel ? 8_000_000 : 5_000_000,
        audioBitsPerSecond: 128_000,
      });
      recorder.start();
      return recorder;
    } catch {
      // A codec can report support before the browser opens its encoder.
    }
  }
  throw new Error('The browser could not start a video encoder. Close other open videos and try again.');
}

function recordMovieFrames(
  recorder: MediaRecorder,
  ctx: CanvasRenderingContext2D,
  scenes: MovieScene[],
  images: Map<string, HTMLImageElement>,
  settings: MovieRenderSettings,
  audio: { audioCtx: AudioContext; masterBus: GainNode; music: StorybookMusicEngine; activeSources: AudioBufferSourceNode[] },
  options?: ExportOptions,
): Promise<ExportVideoResult> {
  const { audioCtx, masterBus, music, activeSources } = audio;
  const totalSec = getTotalMovieDurationSec(scenes);
  return new Promise<ExportVideoResult>((resolve, reject) => {
    const chunks: Blob[] = [];
    let finished = false;
    let rafId = 0;
    let lastTriggeredScene = -1;
    let lastPercent = -1;
    let reachedEnd = false;
    const startPerfMs = performance.now();
    const timeout = window.setTimeout(() => fail(new Error('The video encoder did not finish. Try rendering again.')), (totalSec + 12) * 1000);

    const abort = () => fail(new Error('Video rendering cancelled.'));
    const checkVisibility = () => {
      if (settings.reel && document.hidden) fail(new Error('Rendering stopped when this tab was hidden. Keep it open and try again.'));
    };

    function releaseListeners() {
      finished = true;
      cancelAnimationFrame(rafId);
      window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', checkVisibility);
      options?.signal?.removeEventListener('abort', abort);
      recorder.onstop = null;
      recorder.onerror = null;
      recorder.ondataavailable = null;
    }

    function fail(error: unknown) {
      if (finished) return;
      releaseListeners();
      try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* The encoder already stopped. */ }
      reject(error);
    }

    recorder.ondataavailable = ({ data }) => { if (data.size > 0) chunks.push(data); };
    recorder.onerror = () => fail(new Error('The video encoder encountered an error. Try rendering again.'));
    recorder.onstop = () => {
      if (!reachedEnd || chunks.length === 0) {
        fail(new Error('Video recording ended before a complete file was available. Try rendering again.'));
        return;
      }
      releaseListeners();
      const finalMime = chunks[0].type || recorder.mimeType || 'video/webm';
      const blob = new Blob(chunks, { type: finalMime });
      resolve({
        blob, url: URL.createObjectURL(blob),
        extension: finalMime.startsWith('video/mp4') ? 'mp4' : 'webm',
        mimeType: finalMime,
        durationSec: totalSec,
      });
    };

    const tick = () => {
      if (finished) return;
      const elapsedSec = (performance.now() - startPerfMs) / 1000;
      const clampedSec = Math.min(totalSec, elapsedSec);
      try {
        const { sceneIndex } = renderAnimatedMovieFrame(ctx, scenes, images, settings, clampedSec);
        if (sceneIndex !== lastTriggeredScene) {
          lastTriggeredScene = sceneIndex;
          const { audioBuffer } = scenes[sceneIndex];
          music.setDucked(Boolean(audioBuffer));
          if (audioBuffer) {
            const source = audioCtx.createBufferSource();
            source.buffer = audioBuffer;
            if (settings.reel) source.playbackRate.value = scenes[sceneIndex].reelNarrationRate ?? 1;
            source.connect(masterBus);
            source.onended = () => { if (lastTriggeredScene === sceneIndex) music.setDucked(false); };
            source.start(audioCtx.currentTime + (settings.reel ? 0.07 : 0.15));
            activeSources.push(source);
          }
        }
        const percent = Math.floor((clampedSec / totalSec) * 100);
        if (percent !== lastPercent) {
          lastPercent = percent;
          options?.onProgress?.({ elapsedSec: clampedSec, totalSec, sceneIndex, sceneCount: scenes.length, percent });
        }
        if (elapsedSec >= totalSec) {
          reachedEnd = true;
          recorder.stop();
          return;
        }
        rafId = requestAnimationFrame(tick);
      } catch (error) {
        fail(error);
      }
    };

    options?.signal?.addEventListener('abort', abort, { once: true });
    document.addEventListener('visibilitychange', checkVisibility);
    if (options?.signal?.aborted) abort();
    else checkVisibility();
    if (!finished) {
      try {
        music.start();
        rafId = requestAnimationFrame(tick);
      } catch (error) {
        fail(error);
      }
    }
  });
}

export function formatTimeClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
