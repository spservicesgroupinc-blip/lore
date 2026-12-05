import type { BookOutline, BookProject, ChapterContent, ChapterOutline, ManuscriptDirection, ManuscriptQuestion, WritingStyle } from '../types.js';

export type ManuscriptWritingProject = Pick<BookProject, 'outline' | 'chapters' | 'sources' | 'customInstruction' | 'writingStyle'
  | 'manuscriptDirection' | 'manuscriptSampleChapter'>;

export interface ManuscriptWritingAnswer {
  question: string;
  answer: string;
}

export interface ManuscriptExcerpt {
  chapterNumber: number;
  title: string;
  excerpt: string;
  excerpted: boolean;
}

export interface ManuscriptContext {
  outline: Pick<BookOutline, 'title' | 'description' | 'chapters'>;
  chapter: ChapterOutline;
  instructions?: string;
  style?: WritingStyle;
  writingAnswers?: ManuscriptWritingAnswer[];
  voiceSample?: ManuscriptExcerpt;
  preceding?: ManuscriptExcerpt;
  following?: ManuscriptExcerpt;
}

export interface ChapterReview {
  findings: Array<{
    category: 'continuity' | 'voice' | 'outline' | 'repetition' | 'author-instructions' | 'factual-grounding' | 'copyedit';
    passage: string;
    issue: string;
    suggestion: string;
    evidence?: { reference: string; quote: string };
  }>;
  contextExcerpted: boolean;
}

export const MANUSCRIPT_EXCERPT_LIMIT = 3_500;

export function readSavedManuscriptDirection(value: unknown): ManuscriptDirection | undefined {
  const direction = value as Partial<ManuscriptDirection> | null;
  if (!Array.isArray(direction?.questions) || direction.questions.length > 3) return;
  const questions = direction.questions;
  const isQuestion = (question: Partial<ManuscriptQuestion> | null) => typeof question?.id === 'string'
    && /^question-[1-3]$/.test(question.id) && typeof question.question === 'string' && question.question.trim()
    && question.question.length <= 240 && Array.isArray(question.options) && question.options.length >= 2
    && question.options.length <= 3 && question.options.every(option => typeof option === 'string' && option.trim() && option.length <= 180)
    && typeof question.recommendedOption === 'number' && Number.isInteger(question.recommendedOption)
    && question.recommendedOption >= 0 && question.recommendedOption < question.options.length;
  if (!questions.every(isQuestion) || new Set(questions.map(({ id }) => id)).size !== questions.length) return;
  const answers = Object.fromEntries(questions.flatMap(({ id }) => {
    const answer = direction.answers?.[id];
    return typeof answer === 'string' ? [[id, answer.slice(0, 500)]] : [];
  }));
  return { questions, answers };
}

function neighboringExcerpt(
  candidates: ChapterOutline[],
  saved: Map<number, ChapterContent>,
  completedDuringRun: ReadonlyMap<number, string> | undefined,
  edge: 'start' | 'end',
): ManuscriptExcerpt | undefined {
  for (const { chapterNumber, title } of candidates) {
    const chapter = saved.get(chapterNumber);
    const text = (chapter && !chapter.isGenerating && hasUsableChapterText(chapter)
      ? chapter.content
      : completedDuringRun?.get(chapterNumber))?.trim();
    if (!text) continue;

    const excerpted = text.length > MANUSCRIPT_EXCERPT_LIMIT;
    let excerpt = text;
    if (excerpted) {
      excerpt = edge === 'start' ? text.slice(0, MANUSCRIPT_EXCERPT_LIMIT) : text.slice(-MANUSCRIPT_EXCERPT_LIMIT);
      const paragraphBreak = edge === 'start' ? excerpt.lastIndexOf('\n\n') : excerpt.indexOf('\n\n');
      if (edge === 'start' && paragraphBreak > MANUSCRIPT_EXCERPT_LIMIT / 2) excerpt = excerpt.slice(0, paragraphBreak);
      if (edge === 'end' && paragraphBreak >= 0 && paragraphBreak < MANUSCRIPT_EXCERPT_LIMIT / 2) excerpt = excerpt.slice(paragraphBreak + 2);
    }
    return { chapterNumber, title, excerpt: excerpt.trim(), excerpted };
  }
}

export function buildManuscriptContext(
  project: ManuscriptWritingProject,
  chapterNumber: number,
  completedDuringRun?: ReadonlyMap<number, string>,
): ManuscriptContext {
  const outline = project.outline;
  if (!outline) throw new Error('Add an outline first.');
  const chapters = [...outline.chapters].sort((left, right) => left.chapterNumber - right.chapterNumber);
  const saved = new Map(project.chapters.map(chapter => [chapter.chapterNumber, chapter]));
  const existing = saved.get(chapterNumber);
  const chapter = chapters.find(item => item.chapterNumber === chapterNumber)
    ?? (existing && { chapterNumber, title: existing.title, summary: '' });
  if (!chapter) throw new Error('This chapter is no longer in the manuscript.');
  const sample = chapters.find(item => item.chapterNumber === project.manuscriptSampleChapter);
  const direction = project.manuscriptDirection;
  const writingAnswers = direction?.questions.flatMap(({ id, question }) => {
    const answer = direction.answers[id]?.trim();
    return answer ? [{ question, answer }] : [];
  });

  return {
    outline: { title: outline.title, description: outline.description, chapters },
    chapter,
    instructions: project.customInstruction,
    style: project.writingStyle,
    writingAnswers,
    voiceSample: sample && sample.chapterNumber !== chapterNumber
      ? neighboringExcerpt([sample], saved, completedDuringRun, 'start') : undefined,
    preceding: neighboringExcerpt(chapters.filter(item => item.chapterNumber < chapterNumber).reverse(), saved, completedDuringRun, 'end'),
    following: neighboringExcerpt(chapters.filter(item => item.chapterNumber > chapterNumber), saved, completedDuringRun, 'start'),
  };
}

export function getChapterGenerationError(chapter: ChapterContent): string | undefined {
  if (chapter.generationError) return chapter.generationError;
  const content = typeof chapter.content === 'string' ? chapter.content.trim() : '';
  if (content === 'Generation failed. Please retry.' || content === 'Stopped due to API error.') {
    return 'This chapter could not be written. Try again.';
  }
}

export function hasUsableChapterText(chapter: ChapterContent): boolean {
  return typeof chapter.content === 'string' && Boolean(chapter.content.trim()) && !getChapterGenerationError(chapter);
}

export function getManuscriptReadiness(project: Pick<BookProject, 'outline' | 'chapters'>) {
  const expected = project.outline?.chapters?.length ? project.outline.chapters : project.chapters;
  const expectedNumbers = new Set(expected.map(chapter => chapter.chapterNumber));
  const chapters = project.chapters.filter(chapter => expectedNumbers.has(chapter.chapterNumber)
    && !chapter.isGenerating && hasUsableChapterText(chapter));
  const completed = new Set(chapters.map(chapter => chapter.chapterNumber));
  const missingCount = expected.filter(chapter => !completed.has(chapter.chapterNumber)).length;
  return { chapters, missingCount, ready: chapters.length > 0 && missingCount === 0 };
}

export function getSampleChapter(project: Pick<BookProject, 'outline' | 'chapters' | 'manuscriptSampleChapter'>) {
  if (!project.outline || getManuscriptReadiness(project).chapters.length > 0) return;
  const chapters = [...project.outline.chapters].sort((left, right) => left.chapterNumber - right.chapterNumber);
  return chapters.find(chapter => chapter.chapterNumber === project.manuscriptSampleChapter)
    ?? chapters.find(chapter => chapter.chapterNumber > 0) ?? chapters[0];
}

export function getManuscriptChapters(project: Pick<BookProject, 'outline' | 'chapters'>): ChapterContent[] {
  const chapters = new Map(project.chapters.map(chapter => [chapter.chapterNumber, chapter]));
  for (const { chapterNumber, title } of project.outline?.chapters || []) {
    if (!chapters.has(chapterNumber)) chapters.set(chapterNumber, { chapterNumber, title, content: '', isGenerating: false });
  }
  return [...chapters.values()].sort((a, b) => a.chapterNumber - b.chapterNumber);
}

export function getManuscriptExportOutline(outline: BookOutline, ready: boolean): BookOutline {
  return ready ? outline : { ...outline, title: `${outline.title} (Draft)` };
}
