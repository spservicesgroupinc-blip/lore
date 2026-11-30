
import React, { useState } from 'react';
import { BookOutline, ChapterOutline } from '../types';
import { Sparkles, RefreshCw, Pencil, Check, X, Image as ImageIcon, Loader2, Plus, Trash2 } from 'lucide-react';

interface OutlineBuilderProps {
  outline: BookOutline;
  isGenerating: boolean;
  onRegenerate: () => void;
  onGenerateCover: () => void;
  onUpdateOutline: (outline: BookOutline) => void;
  authorName?: string;
  onAuthorNameChange?: (name: string) => void;
}

export const OutlineBuilder: React.FC<OutlineBuilderProps> = ({ 
  outline, 
  isGenerating, 
  onRegenerate,
  onGenerateCover,
  onUpdateOutline,
  authorName = '',
  onAuthorNameChange
}) => {
  const [editingIndex, setEditingIndex] = useState<number | 'HEADER' | null>(null);
  const [editData, setEditData] = useState<{title: string, summary: string, author?: string} | null>(null);

  if (isGenerating) {
    return (
      <div className="flex flex-col items-center justify-center py-32 text-center space-y-8">
        <LoaderSpinner />
        <div>
           <h3 className="text-2xl font-serif font-bold text-blue-950">Structuring Manuscript...</h3>
           <p className="text-slate-500 mt-2 max-w-md mx-auto font-medium">
             Analyzing themes, narrative arcs, and key events from your materials.
           </p>
        </div>
      </div>
    );
  }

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
    onUpdateOutline({
      ...outline,
      title: editData.title,
      description: editData.summary
    });
    if (onAuthorNameChange && editData.author !== undefined) {
      onAuthorNameChange(editData.author);
    }
    setEditingIndex(null);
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

  const deleteChapter = (index: number) => {
    if(!window.confirm("Delete this chapter?")) return;
    
    const newChapters = outline.chapters.filter((_, i) => i !== index);
    // Re-index chapter numbers, but preserve Intro as 0 if it exists
    // We assume the first item might be 0. If we delete 0, we just have chapters starting at 1.
    // If we delete a middle chapter, we shift subsequent numbers down.
    
    // Simple re-index logic: Keep 0 if it exists, re-number others sequentially from 1.
    // However, if the user deletes a specific chapter, we should just shift down.
    // Since this is a simple builder, let's just re-map everything > 0 to be sequential.
    
    let currentNum = 1;
    const reindexed = newChapters.map((c) => {
        if (c.chapterNumber === 0) return c; // Keep intro as 0
        return { ...c, chapterNumber: currentNum++ };
    });
    
    onUpdateOutline({ ...outline, chapters: reindexed });
  };

  return (
    <div className="editor-outline space-y-8 sm:space-y-10 max-w-4xl mx-auto">
      {/* Header */}
      <div className="editor-outline-cover relative">
        <div className="mb-4 flex flex-wrap justify-between items-center gap-2">
           <span className="text-sm font-semibold text-blue-800">Outline Draft</span>
           <button 
             onClick={onGenerateCover}
             className="editor-link flex items-center gap-1.5"
             title="Generate Cover Art"
           >
             <ImageIcon size={14} />
             {outline.coverImage ? 'Regenerate Cover' : 'Create Cover Art'}
           </button>
        </div>

        {editingIndex === 'HEADER' && editData ? (
           <div className="max-w-2xl mx-auto text-left space-y-4 bg-slate-50 p-3 sm:p-5 rounded-xl border border-blue-200 shadow-inner">
              <div>
                <label className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1 block">Book Title</label>
                <input 
                  value={editData.title}
                  onChange={(e) => setEditData({...editData, title: e.target.value})}
                  className="w-full text-3xl font-serif font-bold text-slate-900 bg-white border border-slate-300 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
                />
              </div>
              {onAuthorNameChange && (
                <div>
                  <label className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1 block">Author / Creator Name (Printed on Cover)</label>
                  <input 
                    value={editData.author ?? ''}
                    onChange={(e) => setEditData({...editData, author: e.target.value})}
                    placeholder="e.g., Jane Doe"
                    className="w-full text-base font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
                  />
                </div>
              )}
              <div>
                <label className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1 block">Synopsis</label>
                <textarea 
                  value={editData.summary}
                  onChange={(e) => setEditData({...editData, summary: e.target.value})}
                  rows={4}
                  className="w-full text-lg text-slate-700 bg-white border border-slate-300 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none font-serif"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button onClick={cancelEditing} className="px-4 py-2 text-slate-600 font-bold text-sm hover:bg-slate-200 rounded-lg transition-colors">Cancel</button>
                <button onClick={saveHeader} className="px-4 py-2 bg-blue-600 text-white font-bold text-sm rounded-lg hover:bg-blue-700 transition-colors shadow-sm">Save Changes</button>
              </div>
           </div>
        ) : (
          <div className="relative">
             <h1 className="editor-outline-title">{outline.title}</h1>
             {onAuthorNameChange && (
               <div className="mb-4 flex items-center gap-2">
                 <span className="text-sm text-slate-400 font-serif italic">by</span>
                 <input
                   type="text"
                   aria-label="Author byline"
                   value={authorName}
                   onChange={(e) => onAuthorNameChange(e.target.value)}
                   placeholder="Add author name for cover..."
                   className="text-base font-medium text-slate-700 bg-transparent border-b border-dashed border-slate-300 focus:border-blue-500 focus:outline-none px-2 py-0.5 w-full max-w-[16rem] placeholder:text-slate-400"
                 />
               </div>
             )}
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
          <div className="mt-5 max-w-[11rem] rounded-lg overflow-hidden border border-slate-200 shadow-sm">
            <img src={`data:image/jpeg;base64,${outline.coverImage}`} alt="Book Cover" className="w-full h-auto" />
          </div>
        )}
      </div>

      {/* Chapters */}
      <div className="space-y-5 px-3 sm:px-0">
        <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-200 pb-3">
          <h3 className="font-sans text-lg font-bold text-slate-800">Table of Contents</h3>
          <button 
            onClick={onRegenerate}
            className="text-xs text-blue-600 hover:text-blue-800 font-bold flex items-center gap-1 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 rounded-md transition-all"
          >
            <RefreshCw size={12} />
            Regenerate outline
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
                      <label className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1 block">Chapter Title</label>
                      <input 
                        value={editData.title}
                        onChange={(e) => setEditData({...editData, title: e.target.value})}
                        className="w-full text-xl font-serif font-bold text-slate-900 bg-white border border-slate-300 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1 block">Chapter Summary / Plot Points</label>
                      <textarea 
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
                      <button onClick={() => saveChapter(idx)} className="px-4 py-2 bg-blue-600 text-white font-bold text-xs rounded-lg hover:bg-blue-700 transition-colors shadow-sm flex items-center gap-1">
                        <Check size={14} /> Save Changes
                      </button>
                    </div>
                 </div>
              ) : (
                <div className="relative pr-10">
                  <h4 className="text-xl sm:text-2xl font-bold text-slate-800 font-serif mb-2 sm:mb-3 group-hover:text-blue-800 transition-colors">
                    {chapter.title}
                  </h4>
                  <p className="text-slate-600 leading-relaxed text-base sm:text-lg">
                    {chapter.summary}
                  </p>
                  
                  <div className="absolute top-0 right-0 flex flex-col gap-1">
                    <button 
                        onClick={() => startEditing(idx, chapter.title, chapter.summary)}
                        className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all"
                        title="Edit Chapter"
                    >
                        <Pencil size={17} />
                    </button>
                    <button 
                        onClick={() => deleteChapter(idx)}
                        className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all"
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
                className="flex items-center gap-2 text-slate-500 hover:text-blue-600 font-bold border-2 border-dashed border-slate-200 hover:border-blue-300 px-6 py-3 rounded-xl transition-all hover:bg-blue-50"
            >
                <Plus size={18} />
                Add Chapter
            </button>
        </div>
      </div>
    </div>
  );
};

const LoaderSpinner = () => (
  <div className="relative">
     <div className="w-16 h-16 border-4 border-blue-100 rounded-full"></div>
     <div className="w-16 h-16 border-4 border-blue-600 rounded-full border-t-transparent absolute top-0 left-0 animate-spin"></div>
  </div>
);
