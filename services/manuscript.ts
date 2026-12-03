import type { BookOutline, BookProject, ChapterContent } from '../types.js';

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
