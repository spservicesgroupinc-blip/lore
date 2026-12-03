import type { BookProject } from '../types.js';
import { getManuscriptChapters, getManuscriptReadiness } from './manuscript.js';

export const REEL_BEATS = ['Hook', 'Premise', 'Escalation', 'Payoff tease'] as const;
export const REEL_CALLS_TO_ACTION = {
  discover: 'Discover the book',
  buy: 'Get your copy',
  preorder: 'Preorder your copy',
  sample: 'Read a sample',
} as const;
export const REEL_SOUNDTRACKS = ['suspense', 'warm', 'uplifting', 'minimal', 'none'] as const;
export const REEL_PACES = ['brisk', 'balanced', 'deliberate'] as const;
export const REEL_STYLE_NOTE_LIMIT = 1000;
export const REEL_CONTEXT_LIMITS = { chapters: 240, excerptChars: 48_000, summaryChars: 12_000 } as const;

export type ReelCallToAction = keyof typeof REEL_CALLS_TO_ACTION;
export type ReelSoundtrack = typeof REEL_SOUNDTRACKS[number];
export type ReelPace = typeof REEL_PACES[number];

export interface ManuscriptReelContext {
  title: string;
  authorName: string;
  description: string;
  chapters: Array<{ chapterNumber: number; title: string; summary: string; excerpt: string }>;
}

export interface ManuscriptReelBeat {
  headline: string;
  narration: string;
  artDirection: string;
  evidence: { chapterNumber: number; quote: string };
}

export interface ManuscriptReelPlan {
  creativeDirection: string;
  caption: string;
  scenes: ManuscriptReelBeat[];
  soundtrack: ReelSoundtrack;
  pace: ReelPace;
}

function sampleProse(content: string, limit: number): string {
  const prose = content
    .replace(/^\s{0,3}#{1,6}\s+.+$/gm, '')
    .replace(/!?(?:\[([^\]]*)\])\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (prose.length <= limit) return prose;
  const separator = ' […] ';
  const size = Math.floor((limit - separator.length * 2) / 3);
  const startOfMiddle = Math.floor((prose.length - size) / 2);
  return [prose.slice(0, size), prose.slice(startOfMiddle, startOfMiddle + size), prose.slice(-size)]
    .map(part => part.trim()).join(separator);
}

export function buildManuscriptReelContext(project: Pick<BookProject, 'title' | 'authorName' | 'outline' | 'chapters'>): ManuscriptReelContext {
  const outline = project.outline;
  const chapters = getManuscriptChapters(project);
  const { chapters: completeChapters } = getManuscriptReadiness(project);
  const completed = new Map(completeChapters.map(chapter => [chapter.chapterNumber, chapter.content]));
  const summaries = new Map(outline?.chapters.map(chapter => [chapter.chapterNumber, chapter.summary]));
  const eligible = chapters.filter(chapter => completed.has(chapter.chapterNumber) || summaries.has(chapter.chapterNumber));
  const count = Math.min(eligible.length, REEL_CONTEXT_LIMITS.chapters);
  const selected = eligible.length > count
    ? Array.from({ length: count }, (_, index) => eligible[Math.round(index * (eligible.length - 1) / (count - 1))])
    : eligible;
  if (selected.length && !selected.some(chapter => completed.has(chapter.chapterNumber))) {
    const written = eligible.find(chapter => completed.has(chapter.chapterNumber));
    if (written) selected[0] = written;
    selected.sort((a, b) => a.chapterNumber - b.chapterNumber);
  }
  const writtenCount = selected.filter(chapter => completed.has(chapter.chapterNumber)).length;
  const excerptLimit = Math.floor(REEL_CONTEXT_LIMITS.excerptChars / Math.max(1, writtenCount));
  const summaryLimit = Math.min(900, Math.floor(REEL_CONTEXT_LIMITS.summaryChars / Math.max(1, count)));
  return {
    title: (outline?.title?.trim() || project.title.trim() || 'Untitled book').slice(0, 256),
    authorName: (project.authorName || '').trim().slice(0, 160),
    description: (outline?.description || '').trim().slice(0, 2500),
    chapters: selected.map(({ chapterNumber, title }) => ({
      chapterNumber,
      title: title.trim().slice(0, 160),
      summary: (summaries.get(chapterNumber) || '').trim().slice(0, summaryLimit),
      excerpt: sampleProse(completed.get(chapterNumber) || '', excerptLimit),
    })),
  };
}

export function buildReelArtworkPrompt(plan: ManuscriptReelPlan, index: number, hasReference: boolean): string {
  return [
    'Create one full-bleed cinematic frame for a premium book advertisement. Output a vertical 9:16 image.',
    `Visual continuity for the whole campaign: ${plan.creativeDirection}`,
    `Shot ${index + 1} of ${REEL_BEATS.length}, ${REEL_BEATS[index]}: ${plan.scenes[index].artDirection}`,
    hasReference ? 'Match the attached frame’s palette, era, lighting, and any recurring subject. Compose a new shot with a distinct angle and distance.' : '',
    'Compose for a phone: one readable focal subject in the upper-middle, generous crop margin, and quieter darker space in the lower third for overlay copy. Use cinematic depth, purposeful light, and believable materials. Render the shot only. No letters, titles, subtitles, typography, logos, watermarks, frames, panels, or product mockups.',
  ].filter(Boolean).join('\n\n');
}
