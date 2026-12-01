import { Image as ImageIcon, Loader2, RefreshCw } from 'lucide-react';
import type { ChapterContent } from '../types';
import { getChapterGenerationError, hasUsableChapterText } from '../services/manuscript';

interface ManuscriptChaptersProps {
  chapters: ChapterContent[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  isWriting: boolean;
  coverImage?: string;
  authorName: string;
  onAuthorNameChange?: (name: string) => void;
  isCoverGenerating: boolean;
  onGenerateCover: () => void;
}

export function ManuscriptChapters({
  chapters, selectedIndex, onSelect, isWriting, coverImage, authorName, onAuthorNameChange, isCoverGenerating, onGenerateCover,
}: ManuscriptChaptersProps) {
  return (
    <>
      <div className="flex-1 min-h-0 overflow-y-auto scroll-touch p-2 space-y-1">
        {chapters.map((chapter, index) => {
          const selected = index === selectedIndex;
          const needsRetry = Boolean(getChapterGenerationError(chapter));
          const status = chapter.isGenerating && isWriting ? 'Writing…'
            : needsRetry ? 'Needs retry' : !hasUsableChapterText(chapter) ? 'Unwritten' : '';
          return (
            <button
              key={chapter.chapterNumber}
              type="button"
              onClick={() => onSelect(index)}
              aria-current={selected ? 'true' : undefined}
              className={`w-full min-h-11 p-3 text-left flex items-start gap-3 rounded-lg text-sm ${selected ? 'bg-blue-50 text-blue-900' : 'text-slate-700 hover:bg-slate-50'}`}
            >
              <span className="mt-0.5 w-6 shrink-0 text-center text-xs text-slate-600">
                {chapter.chapterNumber === 0 ? 'Intro' : chapter.chapterNumber}
              </span>
              <span className="min-w-0 break-words font-semibold">
                {chapter.title}
                {status && <span className={`mt-1 block text-xs font-normal ${needsRetry ? 'text-red-700' : 'text-slate-600'}`}>{status}</span>}
              </span>
            </button>
          );
        })}
      </div>
      <details className="shrink-0 border-t border-slate-200 bg-white px-4">
        <summary className="min-h-11 py-3 text-sm font-semibold text-slate-700">Book cover</summary>
        <div className="space-y-3 pb-4">
          {onAuthorNameChange && (
            <div>
              <label htmlFor="reader-author-name" className="mb-1 block text-sm font-semibold text-slate-700">Author byline</label>
              <input
                id="reader-author-name"
                value={authorName}
                onChange={event => onAuthorNameChange(event.target.value)}
                className="editor-input"
                placeholder="Name or pen name"
              />
            </div>
          )}
          {coverImage && <img src={`data:image/jpeg;base64,${coverImage}`} alt="Book cover" className="max-w-32 rounded-md border border-slate-200" />}
          <button type="button" onClick={onGenerateCover} disabled={isCoverGenerating} className="editor-tool-button">
            {isCoverGenerating ? <Loader2 size={16} className="motion-safe:animate-spin" aria-hidden="true" />
              : coverImage ? <RefreshCw size={16} aria-hidden="true" /> : <ImageIcon size={16} aria-hidden="true" />}
            {isCoverGenerating ? 'Creating cover…' : coverImage ? 'Regenerate cover' : 'Create cover art'}
          </button>
        </div>
      </details>
    </>
  );
}
