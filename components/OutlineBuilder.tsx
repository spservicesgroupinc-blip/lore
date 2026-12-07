
import React, { useEffect, useRef, useState } from 'react';
import { BookOutline, ChapterOutline } from '../types';
import { useConfirmation } from './ActionConfirmation';
import { RefreshCw, Pencil, Check, X, Image as ImageIcon, Loader2, Plus, Trash2 } from 'lucide-react';

interface OutlineBuilderProps {
  outline: BookOutline;
  pendingAction: 'outline' | 'cover' | null;
  isWriting: boolean;
  canRegenerate: boolean;
  onRegenerate: React.MouseEventHandler<HTMLButtonElement>;
  onGenerateCover: () => void;
  onUpdateOutline: (outline: BookOutline, deletedChapter?: number) => void;
  authorName: string;
  onSaveDetails: (title: string, description: string, authorName: string) => void;
  writingDirection?: React.ReactNode;
}

export const OutlineBuilder: React.FC<OutlineBuilderProps> = ({ 
  outline, 
  pendingAction,
  isWriting,
  canRegenerate,
  onRegenerate,
  onGenerateCover,
  onUpdateOutline,
  authorName,
  onSaveDetails,
  writingDirection,
}) => {
  const confirm = useConfirmation();
  const chaptersHeading = useRef<HTMLHeadingElement>(null);
  const focusAfterDelete = useRef(false);
  const latestOutline = useRef(outline);
  latestOutline.current = outline;
  const [editingIndex, setEditingIndex] = useState<number | 'HEADER' | null>(null);
  const [editData, setEditData] = useState<{title: string, summary: string, author?: string} | null>(null);

  useEffect(() => {
    if (!focusAfterDelete.current) return;
    focusAfterDelete.current = false;
    chaptersHeading.current?.focus();
  }, [outline.chapters]);

  const startEditing = (index: number | 'HEADER', currentTitle: string, currentSummary: string) => {
    setEditingIndex(index);
    setEditData({
      title: currentTitle,
      summary: currentSummary,
      author: index === 'HEADER' ? authorName : undefined,
    });
  };

  const cancelEditing = () => {
    setEditingIndex(null);
    setEditData(null);
  };

  const saveHeader = () => {
    if (!editData) return;
    const title = editData.title.trim();
    if (!title) return;
    onSaveDetails(title, editData.summary, editData.author ?? authorName);
    cancelEditing();
  };

  const saveChapter = (index: number) => {
    if (!editData) return;
    const newChapters = [...outline.chapters];
    newChapters[index] = {
      ...newChapters[index],
      title: editData.title,
      summary: editData.summary
    };
    onUpdateOutline({
      ...outline,
      chapters: newChapters
    });
    setEditingIndex(null);
  };

  const addChapter = () => {
    // Find the max chapter number to increment safely, ignoring 0 if it exists
    const maxNum = outline.chapters.reduce((max, c) => Math.max(max, c.chapterNumber), 0);
    const nextNum = maxNum + 1;
    
    const newChapter: ChapterOutline = {
      chapterNumber: nextNum,
      title: "New Chapter",
      summary: "Description of the new chapter..."
    };
    const newChapters = [...outline.chapters, newChapter];
    onUpdateOutline({ ...outline, chapters: newChapters });
    
    // Immediately start editing the new chapter
    startEditing(newChapters.length - 1, newChapter.title, newChapter.summary);
  };

  const deleteChapter = async (index: number, trigger: HTMLButtonElement) => {
    const chapter = outline.chapters[index];
    if (!chapter) return;
    trigger.focus({ preventScroll: true });
    const approved = await confirm({
      title: 'Delete chapter?',
      description: `Remove “${chapter.title}” and its manuscript text and artwork from this book.`,
      action: 'Delete chapter',
    });
    const currentOutline = latestOutline.current;
    if (!approved || currentOutline.chapters !== outline.chapters) return;

    const newChapters = currentOutline.chapters.filter((_, i) => i !== index);
    let currentNum = 1;
    const reindexed = newChapters.map((c) => {
        if (c.chapterNumber === 0) return c; // Keep intro as 0
        return { ...c, chapterNumber: currentNum++ };
    });
    
    focusAfterDelete.current = true;
    onUpdateOutline({ ...currentOutline, chapters: reindexed }, chapter.chapterNumber);
    cancelEditing();
  };

  return (
    <div className="editor-outline space-y-8 sm:space-y-10 max-w-4xl mx-auto">
      {/* Header */}
      <div className="editor-outline-cover relative">
        <div className="mb-4 flex flex-wrap justify-between items-center gap-2">
           <span className="text-sm font-semibold text-slate-700">Outline</span>
           <button 
             onClick={onGenerateCover}
             disabled={Boolean(pendingAction)}
             className="editor-link phone-hide flex items-center gap-1.5"
             title="Generate Cover Art"
           >
             {pendingAction === 'cover' ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <ImageIcon size={14} aria-hidden="true" />}
             {pendingAction === 'cover' ? 'Creating cover…' : outline.coverImage ? 'Regenerate cover' : 'Create cover art'}
           </button>
        </div>

        {editingIndex === 'HEADER' && editData ? (
           <div className="max-w-2xl mx-auto text-left space-y-4 bg-slate-50 p-3 sm:p-5 rounded-xl border border-blue-200 shadow-inner">
              <div>
                <label htmlFor="outline-book-title" className="text-sm font-semibold text-slate-700 mb-1 block">Book title</label>
                <input id="outline-book-title"
                  value={editData.title}
                  onChange={(e) => setEditData({...editData, title: e.target.value})}
                  className="w-full text-3xl font-serif font-bold text-slate-900 bg-white border border-slate-300 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
                />
              </div>
                <div>
                  <label htmlFor="outline-author" className="text-sm font-semibold text-slate-700 mb-1 block">Author byline</label>
                  <input id="outline-author"
                    value={editData.author ?? ''}
                    onChange={(e) => setEditData({...editData, author: e.target.value})}
                    placeholder="e.g., Jane Doe"
                    className="w-full text-base font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
                  />
                </div>
              <div>
                <label htmlFor="outline-synopsis" className="text-sm font-semibold text-slate-700 mb-1 block">Synopsis</label>
                <textarea id="outline-synopsis"
                  value={editData.summary}
                  onChange={(e) => setEditData({...editData, summary: e.target.value})}
                  rows={4}
                  className="w-full text-lg text-slate-700 bg-white border border-slate-300 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none font-serif"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button onClick={cancelEditing} className="px-4 py-2 text-slate-600 font-bold text-sm hover:bg-slate-200 rounded-lg transition-colors">Cancel</button>
                <button onClick={saveHeader} disabled={!editData.title.trim() || pendingAction === 'outline'} className="px-4 py-2 bg-blue-700 text-white font-semibold text-sm rounded-lg hover:bg-blue-800 disabled:opacity-50">Save changes</button>
              </div>
           </div>
        ) : (
          <div className="relative">
             <h1 className="editor-outline-title">{outline.title}</h1>
             {authorName.trim() && <p className="mb-4 text-sm text-slate-600">By {authorName}</p>}
             <p className="text-base sm:text-lg text-slate-700 max-w-2xl leading-relaxed">
               {outline.description}
             </p>
             <button 
               onClick={() => startEditing('HEADER', outline.title, outline.description)}
               className="editor-link inline-flex items-center gap-1.5 mt-2"
               title="Edit Title, Author & Synopsis"
             >
               <Pencil size={16} />
               <span>Edit details</span>
             </button>
          </div>
        )}

        {/* Cover Image Preview */}
        {outline.coverImage && (
          <div className="phone-hide mt-5 max-w-[11rem] rounded-lg overflow-hidden border border-slate-200 shadow-sm">
            <img src={`data:image/jpeg;base64,${outline.coverImage}`} alt="Book Cover" className="w-full h-auto" />
          </div>
        )}
      </div>

      {writingDirection}

      {/* Chapters */}
      <div className="space-y-5 px-3 sm:px-0">
        <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-200 pb-3">
          <h2 ref={chaptersHeading} tabIndex={-1} className="font-sans text-lg font-semibold text-slate-800">Chapters</h2>
          <button 
            onClick={onRegenerate}
            aria-haspopup="dialog"
            disabled={Boolean(pendingAction) || isWriting || !canRegenerate}
            className="text-sm text-blue-700 hover:text-blue-800 font-semibold flex items-center gap-1 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 rounded-md disabled:opacity-50"
          >
            {pendingAction === 'outline' ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
            {pendingAction === 'outline' ? 'Regenerating outline…' : 'Regenerate outline'}
          </button>
        </div>

        <div className="grid gap-5">
          {outline.chapters.map((chapter, idx) => (
            <div key={idx} className={`relative pl-6 md:pl-9 border-l-2 transition-colors py-2 group ${editingIndex === idx ? 'border-blue-500' : 'border-slate-100 hover:border-blue-300'}`}>
              <span className={`absolute -left-[13px] top-2 w-6 h-6 rounded-full border-2 text-xs font-bold flex items-center justify-center font-mono transition-all shadow-sm ${editingIndex === idx ? 'bg-blue-600 border-blue-600 text-white' : 'bg-slate-50 border-slate-200 text-slate-400 group-hover:border-blue-500 group-hover:bg-blue-600 group-hover:text-white'}`}>
                {chapter.chapterNumber === 0 ? 'i' : chapter.chapterNumber}
              </span>
              
              {editingIndex === idx && editData ? (
                 <div className="space-y-4 bg-white p-3 sm:p-5 rounded-xl border border-blue-200 animate-in fade-in zoom-in-95 duration-200">
                    <div>
                      <label htmlFor="outline-chapter-title" className="text-sm font-semibold text-slate-700 mb-1 block">Chapter title</label>
                      <input id="outline-chapter-title"
                        value={editData.title}
                        onChange={(e) => setEditData({...editData, title: e.target.value})}
                        className="w-full text-xl font-serif font-bold text-slate-900 bg-white border border-slate-300 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="outline-chapter-summary" className="text-sm font-semibold text-slate-700 mb-1 block">Chapter summary</label>
                      <textarea id="outline-chapter-summary"
                        value={editData.summary}
                        onChange={(e) => setEditData({...editData, summary: e.target.value})}
                        rows={5}
                        className="w-full text-base text-slate-700 bg-white border border-slate-300 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none font-serif"
                      />
                    </div>
                    <div className="flex justify-end gap-3 pt-2">
                      <button onClick={cancelEditing} className="px-4 py-2 text-slate-600 font-bold text-xs hover:bg-slate-200 rounded-lg transition-colors flex items-center gap-1">
                        <X size={14} /> Cancel
                      </button>
                      <button onClick={() => saveChapter(idx)} disabled={isWriting || pendingAction === 'outline'} className="px-4 py-2 bg-blue-700 text-white font-semibold text-sm rounded-lg hover:bg-blue-800 flex items-center gap-1 disabled:opacity-50">
                        <Check size={14} aria-hidden="true" /> Save changes
                      </button>
                    </div>
                 </div>
              ) : (
                <div className="relative pr-10">
                  <h3 className="text-xl sm:text-2xl font-bold text-slate-800 font-serif mb-2 sm:mb-3 group-hover:text-blue-800 transition-colors">
                    {chapter.title}
                  </h3>
                  <p className="text-slate-600 leading-relaxed text-base sm:text-lg">
                    {chapter.summary}
                  </p>
                  
                  <div className="absolute top-0 right-0 flex flex-col gap-1">
                    <button 
                        onClick={() => startEditing(idx, chapter.title, chapter.summary)}
                        disabled={isWriting || pendingAction === 'outline'}
                        className="min-w-11 p-2 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg"
                        aria-label={`Edit ${chapter.title}`}
                        title="Edit Chapter"
                    >
                        <Pencil size={17} />
                    </button>
                    <button 
                        onClick={(event) => { void deleteChapter(idx, event.currentTarget); }}
                        aria-haspopup="dialog"
                        disabled={isWriting || pendingAction === 'outline'}
                        className="min-w-11 p-2 text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg"
                        aria-label={`Delete ${chapter.title}`}
                        title="Delete Chapter"
                    >
                        <Trash2 size={17} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Add Chapter Button */}
        <div className="pt-4 flex justify-center">
            <button 
                onClick={addChapter}
                disabled={isWriting || pendingAction === 'outline'}
                className="flex items-center gap-2 text-slate-500 hover:text-blue-600 font-bold border-2 border-dashed border-slate-200 hover:border-blue-300 px-6 py-3 rounded-xl transition-all hover:bg-blue-50"
            >
                <Plus size={18} />
                Add chapter
            </button>
        </div>
      </div>
      <section className="phone-only phone-outline-cover" aria-label="Cover artwork">
        <h2>Cover artwork</h2>
        {outline.coverImage && <img src={outline.coverImage.startsWith('data:') ? outline.coverImage : `data:image/jpeg;base64,${outline.coverImage}`} alt="Book cover" />}
        <button type="button" className="library-secondary" onClick={onGenerateCover} disabled={Boolean(pendingAction)}>
          <ImageIcon size={16} aria-hidden="true" /> {pendingAction === 'cover' ? 'Creating cover…' : outline.coverImage ? 'Regenerate cover' : 'Create cover art'}
        </button>
      </section>
    </div>
  );
};
