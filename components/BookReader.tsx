
import React, { useState, useRef, useEffect } from 'react';
import { ChapterContent, BookOutline } from '../types';
import { ChevronLeft, ChevronRight, Loader2, Download, PenLine, Save, Play, Square, Film, Image as ImageIcon, Wand2, Menu, Ellipsis, Settings, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { generateSpeech, generateImage, refineChapterText, reviewChapter } from '../services/ai';
import { Notification } from './Notification';
import {
  stripChapterPrefix,
  stripLeadingDuplicateHeading,
} from '../services/pdfExporter';
import { getChapterGenerationError, getManuscriptReadiness, hasUsableChapterText } from '../services/manuscript';
import type { ManuscriptWritingProject } from '../services/manuscript';
import { LibraryAction, LibraryDialog } from './LibraryChrome';
import { isPhoneLayout, usePhoneLayout } from '../hooks/usePhoneLayout';
import { useModalDialog } from '../hooks/useModalDialog';
import { useNarrationAudio } from '../hooks/useNarrationAudio';
import { decodeAudioBuffer, decodeBase64Bytes, resolveVoice } from '../services/pictureBookAudio';
import { ManuscriptChapters } from './ManuscriptChapters';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';
import { ChapterReviewResults, type ChapterReviewStatus } from './ChapterReviewResults';
import type { GenerateCoverAction } from './CoverArtwork';

interface BookReaderProps {
  projectId?: string;
  outline: BookOutline;
  chapters: ChapterContent[];
  manuscriptProject: ManuscriptWritingProject;
  sampleChapterNumber?: number;
  onChapterUpdate: (chapterNumber: number, updates: Partial<ChapterContent>, expectedTitle?: string) => void;
  selectedVoice?: string;
  onVoiceChange?: (voice: string) => void;
  onGenerateCover: GenerateCoverAction;
  isCoverGenerating: boolean;
  onRetry: (chapterNumber?: number) => void;
  isWriting: boolean;
  isGenerationBusy: boolean;
  navigationGuard: React.RefObject<((proceed: () => void, stay?: () => void) => void) | null>;
  authorName?: string;
  onAuthorNameChange?: (name: string) => void;
  onOpenModels?: () => void;
  onOpenSalesReel: () => void;
  onOpenExport: () => void;
  phoneChapterPositions?: Map<string, number>;
}

interface ChapterDraft {
  chapterNumber: number;
  original: string;
  content: string;
}

// Audio Cache
const audioCache = new Map<string, AudioBuffer>();

export const BookReader: React.FC<BookReaderProps> = ({ 
  projectId,
  outline, 
  chapters, 
  manuscriptProject,
  sampleChapterNumber,
  onChapterUpdate, 
  selectedVoice, 
  onVoiceChange,
  onGenerateCover,
  isCoverGenerating,
  onRetry,
  isWriting,
  isGenerationBusy,
  navigationGuard,
  authorName = '',
  onAuthorNameChange,
  onOpenModels,
  onOpenSalesReel,
  onOpenExport,
  phoneChapterPositions
}) => {
  const isMobileViewport = usePhoneLayout();
  const [currentChapterIndex, setCurrentChapterIndex] = useState(() => {
    const remembered = isPhoneLayout() && projectId ? phoneChapterPositions?.get(projectId) : undefined;
    const sampleIndex = chapters.findIndex(({ chapterNumber }) => chapterNumber === sampleChapterNumber);
    if (sampleIndex >= 0 && !hasUsableChapterText(chapters[sampleIndex])) return sampleIndex;

    const rememberedIndex = chapters.findIndex(({ chapterNumber }) => chapterNumber === remembered);
    return Math.max(0, rememberedIndex >= 0 ? rememberedIndex : sampleIndex);
  });
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => !isPhoneLayout());
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    setIsSidebarOpen(!isMobileViewport);
  }, [isMobileViewport]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [draft, setDraft] = useState<ChapterDraft | null>(null);
  const [leaveConfirmation, setLeaveConfirmation] = useState<{ proceed: () => void; stay?: () => void } | null>(null);
  const [polishInstruction, setPolishInstruction] = useState('');
  const [isPolishing, setIsPolishing] = useState(false);
  const [review, setReview] = useState<{
    project: ManuscriptWritingProject;
    draft: ChapterDraft;
    result: ChapterReviewStatus;
  } | null>(null);
  const reviewRequestRef = useRef<AbortController | null>(null);
  const [isChapterImageGenerating, setIsChapterImageGenerating] = useState(false);
  const [notification, setNotification] = useState<{message: string, type: 'error' | 'success'} | null>(null);
  
  const { contextRef: audioContextRef, prepareNarration, finishNarration } = useNarrationAudio();
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const speechRequestRef = useRef(0);

  const readerContentRef = useRef<HTMLDivElement>(null);
  const currentChapter = chapters[Math.min(currentChapterIndex, Math.max(0, chapters.length - 1))];
  const currentError = currentChapter ? getChapterGenerationError(currentChapter) : undefined;
  const isChapterWriting = Boolean(currentChapter?.isGenerating && isWriting);
  const isEditing = Boolean(draft && draft.chapterNumber === currentChapter?.chapterNumber);
  const currentReview = isEditing && review && review.draft === draft && review.project === manuscriptProject
    ? review.result : null;
  const isReviewing = currentReview?.status === 'loading';
  const writingDialog = useModalDialog(isMobileViewport && isEditing);
  const canEdit = currentChapter && !isChapterWriting && (!isWriting || hasUsableChapterText(currentChapter));
  const hasUnsavedDraft = Boolean(draft && draft.original !== draft.content);
  const readiness = getManuscriptReadiness({ outline, chapters });
  const exportOutline = getManuscriptExportOutline(outline, readiness.ready);
  const canContinueSample = readiness.missingCount > 0
    && readiness.chapters.some(({ chapterNumber }) => chapterNumber === sampleChapterNumber);

  useEffect(() => () => {
    reviewRequestRef.current?.abort();
    reviewRequestRef.current = null;
  }, [draft, isEditing, manuscriptProject]);

  useEffect(() => {
    stopAudio();
    readerContentRef.current?.scrollTo(0, 0);
    if (isMobileViewport) window.scrollTo(0, 0);
  }, [currentChapterIndex, isMobileViewport]);

  useEffect(() => {
    stopAudio();
  }, [selectedVoice]);

  useEffect(() => () => {
    speechRequestRef.current += 1;
    const source = audioSourceRef.current;
    if (source) {
      source.onended = null;
      try { source.stop(); } catch { /* Playback already stopped. */ }
    }
    audioSourceRef.current = null;
  }, []);

  useEffect(() => {
    if (!hasUnsavedDraft) return;
    const guard = (proceed: () => void, stay?: () => void) => setLeaveConfirmation({ proceed, stay });
    navigationGuard.current = guard;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      if (navigationGuard.current === guard) navigationGuard.current = null;
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [hasUnsavedDraft, navigationGuard]);

  const showNotification = (message: string, type: 'error' | 'success' = 'success') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 4000);
  };

  const stopAudio = () => {
    speechRequestRef.current += 1;
    if (audioSourceRef.current) {
      try { audioSourceRef.current.stop(); } catch(e) {}
      audioSourceRef.current = null;
    }
    finishNarration();
    setIsPlaying(false);
    setAudioLoading(false);
  };

  const playChapterAudio = async () => {
    if (isPlaying) { stopAudio(); return; }
    if (!currentChapter || !hasUsableChapterText(currentChapter) || audioLoading) return;
    const request = ++speechRequestRef.current;
    setAudioLoading(true);
    try {
      const ctx = await prepareNarration();
      if (request !== speechRequestRef.current) return;
      const activeVoice = resolveVoice(selectedVoice);
      const textToSpeak = currentChapter.content.slice(0, 4000);
      const cacheKey = `${activeVoice}:${textToSpeak}`;
      const cached = audioCache.get(cacheKey);
      if (cached) {
        playBuffer(cached);
        return;
      }
      const audioBase64 = await generateSpeech(textToSpeak, activeVoice);
      if (!audioBase64) throw new Error("Audio generation failed");
      if (request !== speechRequestRef.current) return;
      const audioBuffer = await decodeAudioBuffer(decodeBase64Bytes(audioBase64), ctx);
      if (audioCache.size >= 12) audioCache.delete(audioCache.keys().next().value);
      audioCache.set(cacheKey, audioBuffer);
      if (request === speechRequestRef.current) playBuffer(audioBuffer);
    } catch (err: any) {
      if (request === speechRequestRef.current) {
        stopAudio();
        showNotification(err.message || 'Audio playback failed.', 'error');
      }
    } finally {
      if (request === speechRequestRef.current) setAudioLoading(false);
    }
  };

  const playBuffer = (buffer: AudioBuffer) => {
    const ctx = audioContextRef.current;
    if (!ctx || ctx.state !== 'running') throw new Error('Audio is interrupted. Tap Read aloud again.');
    if (audioSourceRef.current) try { audioSourceRef.current.stop(); } catch(e) {}
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = () => {
      if (audioSourceRef.current === source) {
        setIsPlaying(false);
        audioSourceRef.current = null;
        finishNarration();
      }
    };
    audioSourceRef.current = source;
    source.start(0);
    setIsPlaying(true);
  };

  const startEditing = () => {
    if (!currentChapter) return;
    const content = currentError ? '' : currentChapter.content;
    setDraft({ chapterNumber: currentChapter.chapterNumber, original: content, content });
    setPolishInstruction('');
  };
  const saveEditing = () => {
    if (!draft) return;
    onChapterUpdate(draft.chapterNumber, { content: draft.content, generationError: undefined, isGenerating: false });
    setDraft(null);
    showNotification('Changes saved.');
  };

  const requestChapterNavigation = (proceed: () => void) => {
    if (hasUnsavedDraft) {
      setLeaveConfirmation({ proceed });
    } else {
      setDraft(null);
      proceed();
    }
  };

  const selectChapter = (index: number) => {
    if (isMobileViewport) setIsSidebarOpen(false);
    if (index !== currentChapterIndex) requestChapterNavigation(() => {
      if (isMobileViewport && projectId && chapters[index]) phoneChapterPositions?.set(projectId, chapters[index].chapterNumber);
      setCurrentChapterIndex(index);
    });
  };

  const closeLeaveConfirmation = () => {
    leaveConfirmation?.stay?.();
    setLeaveConfirmation(null);
  };

  const finishNavigation = (save: boolean) => {
    if (save) saveEditing();
    else setDraft(null);
    leaveConfirmation?.proceed();
    setLeaveConfirmation(null);
  };

  const handlePolish = async () => {
    if (!draft || isPolishing || isReviewing || !polishInstruction.trim() || !draft.content.trim()) return;
    setIsPolishing(true);
    try {
      const polished = await refineChapterText(draft.content, polishInstruction, undefined, {
        manuscript: { project: manuscriptProject, chapterNumber: draft.chapterNumber },
      });
      setDraft(latest => latest === draft && polished !== draft.content ? { ...draft, content: polished } : latest);
    } catch (error) {
      showNotification(error instanceof Error ? error.message : 'Could not refine the chapter. Try again.', 'error');
    } finally {
      setIsPolishing(false);
    }
  };

  const handleReviewChapter = async () => {
    if (!isEditing || !draft || !draft.content.trim() || isPolishing || reviewRequestRef.current) return;
    const controller = new AbortController();
    reviewRequestRef.current = controller;
    const publish = (result: ChapterReviewStatus) => {
      if (!controller.signal.aborted) setReview({ project: manuscriptProject, draft, result });
    };
    publish({ status: 'loading' });
    try {
      const result = await reviewChapter(draft.content, manuscriptProject, draft.chapterNumber, controller.signal);
      publish({ status: 'complete', review: result });
    } catch (error) {
      publish({ status: 'error', message: error instanceof Error ? error.message : 'Could not review the chapter. Try again.' });
    } finally {
      if (reviewRequestRef.current === controller) reviewRequestRef.current = null;
    }
  };

  const handleGenerateChapterImage = async () => {
    if (!currentChapter || isChapterImageGenerating) return;
    setIsChapterImageGenerating(true);
    try {
      const prompt = `Charcoal sketch. ${currentChapter.title}. ${currentChapter.content.slice(0, 200)}. High contrast, black and white.`;
      const base64 = await generateImage(prompt, '16:9');
      onChapterUpdate(currentChapter.chapterNumber, { image: base64 }, currentChapter.title);
    } catch (e) {
      showNotification("Failed to generate sketch.", 'error');
    } finally {
      setIsChapterImageGenerating(false);
    }
  };

  const closeEditing = () => requestChapterNavigation(() => setDraft(null));

  const reviewButton = draft && (
    <button type="button" className="library-secondary editor-review-button" onClick={handleReviewChapter}
      disabled={isReviewing || isPolishing || !draft.content.trim()}>
      Review chapter
    </button>
  );

  const chapterList = (
    <ManuscriptChapters
      chapters={chapters}
      selectedIndex={currentChapterIndex}
      onSelect={selectChapter}
      isWriting={isWriting}
      outline={outline}
      authorName={authorName}
      onAuthorNameChange={onAuthorNameChange}
      isCoverGenerating={isCoverGenerating}
      onGenerateCover={onGenerateCover}
    />
  );

  return (
    <>
      {isMobileViewport && isEditing && draft && (
        <dialog ref={writingDialog} className="phone-writing-dialog" aria-labelledby="phone-chapter-title"
          onCancel={(event) => { event.preventDefault(); closeEditing(); }}>
          <div className="phone-writing-layout">
            <header className="phone-writing-header">
              <button type="button" className="lore-icon-button" aria-label="Close chapter editor" onClick={closeEditing}><X size={20} aria-hidden="true" /></button>
              <h2 id="phone-chapter-title">Edit chapter</h2>
            </header>
            <main className="phone-writing-content">
              <label htmlFor="phone-chapter-text">{currentChapter?.title}</label>
              <textarea id="phone-chapter-text" className="editor-input" aria-label="Chapter manuscript" value={draft.content}
                onChange={(event) => setDraft({ ...draft, content: event.target.value })} />
              <details className="phone-refine">
                <summary>Refine or review with AI</summary>
                <label htmlFor="phone-refinement">Refinement instructions</label>
                <textarea id="phone-refinement" className="editor-input" rows={3} value={polishInstruction}
                  onChange={(event) => setPolishInstruction(event.target.value)} />
                <div className="editor-chapter-tools">
                  <button type="button" className="library-secondary dock-secondary" onClick={handlePolish}
                    disabled={isPolishing || isReviewing || !draft.content.trim() || !polishInstruction.trim()}>
                    {isPolishing ? 'Refining…' : 'Refine'}
                  </button>
                  {reviewButton}
                </div>
              </details>
              <ChapterReviewResults result={currentReview} />
              {notification && <p role={notification.type === 'error' ? 'alert' : 'status'}>{notification.message}</p>}
            </main>
            <footer className="phone-writing-footer">
              <button type="button" className="library-primary dock-primary" disabled={isPolishing} onClick={saveEditing}>Save chapter</button>
            </footer>
          </div>
        </dialog>
      )}
      {isMobileViewport && moreOpen && (
        <LibraryDialog title="Chapter tools" onClose={() => setMoreOpen(false)}>
          {(dismiss) => (
            <div className="library-action-list">
              {currentChapter && <LibraryAction icon={<ImageIcon size={18} />} disabled={isChapterImageGenerating || !hasUsableChapterText(currentChapter)}
                onClick={() => dismiss(() => void handleGenerateChapterImage())}>
                {currentChapter.image ? 'Replace chapter illustration' : 'Generate illustration'}
              </LibraryAction>}
              {currentChapter && <LibraryAction icon={isPlaying ? <Square size={18} /> : <Play size={18} />}
                disabled={audioLoading || !hasUsableChapterText(currentChapter)} onClick={() => {
                  void playChapterAudio();
                  dismiss();
                }}>
                {audioLoading ? 'Preparing narration…' : isPlaying ? 'Stop narration' : 'Read chapter aloud'}
              </LibraryAction>}
              {selectedVoice && onVoiceChange && <label className="phone-voice-choice">Narration voice
                <select className="editor-input" value={resolveVoice(selectedVoice)} onChange={(event) => onVoiceChange(event.target.value)}>
                  {['Kore', 'Puck', 'Fenrir', 'Charon', 'Zephyr', 'Aoede'].map((voice) => <option key={voice}>{voice}</option>)}
                </select>
              </label>}
              {onOpenModels && <LibraryAction icon={<Settings size={18} />} onClick={() => dismiss(onOpenModels)}>AI models</LibraryAction>}
            </div>
          )}
        </LibraryDialog>
      )}
      {notification && !(isMobileViewport && isEditing) && (
        <Notification message={notification.message} type={notification.type} onClose={() => setNotification(null)} />
      )}

      {leaveConfirmation && (
        <UnsavedChangesDialog title="Save chapter changes?" onKeepEditing={closeLeaveConfirmation}
          onDiscard={() => finishNavigation(false)} onSave={() => finishNavigation(true)} />
      )}

      <div className="editor-reader flex flex-col md:flex-row relative md:overflow-hidden md:rounded-xl md:border md:border-slate-200">
        {!isMobileViewport && isSidebarOpen && (
          <aside aria-label="Chapters" className="flex w-72 shrink-0 flex-col overflow-y-auto border-r border-slate-200 bg-white">
            <h2 className="p-4 pb-0 text-sm font-semibold text-slate-800">Chapters</h2>
            {chapterList}
          </aside>
        )}
        {isMobileViewport && isSidebarOpen && (
          <LibraryDialog title="Chapters" onClose={() => setIsSidebarOpen(false)}>{chapterList}</LibraryDialog>
        )}

        {/* Main Content */}
        <div className="flex-1 min-w-0 min-h-0 editor-reading-surface relative md:h-full md:overflow-hidden flex flex-col">
             {!isMobileViewport && <div className="editor-reader-toolbar">
                {(isMobileViewport || !isSidebarOpen) && (
                  <button type="button" onClick={() => setIsSidebarOpen(true)} className="editor-tool-button" aria-label="Open Table of Contents">
                    <Menu size={18} aria-hidden="true" /> <span>Chapters</span>
                  </button>
                )}
                {currentChapter && <span className="editor-reader-location">{currentChapter.chapterNumber === 0 ? 'Introduction' : `Chapter ${currentChapter.chapterNumber}`}</span>}
                {chapters.length > 0 && (
                  <div className="editor-reader-actions">
                    {currentChapter && !isChapterWriting && (!isWriting || hasUsableChapterText(currentChapter)) && <button
                      type="button"
                      className="editor-tool-button"
                      aria-pressed={isEditing}
                      onClick={() => isEditing ? requestChapterNavigation(() => setDraft(null)) : startEditing()}
                    >
                      <PenLine size={17} aria-hidden="true" /> <span>{isEditing ? 'Close edit' : 'Edit'}</span>
                    </button>}
                    <button type="button" className="editor-tool-button" aria-haspopup="dialog" onClick={onOpenExport}>
                      <Download size={16} aria-hidden="true" /> <span>Export</span>
                    </button>
                    {readiness.chapters.length > 0 && (
                      <button type="button" className="editor-tool-button" aria-haspopup="dialog" onClick={() => {
                        requestChapterNavigation(() => {
                          stopAudio();
                          onOpenSalesReel();
                        });
                      }}>
                        <Film size={16} aria-hidden="true" /> <span>Sales reel</span>
                      </button>
                    )}
                  </div>
                )}
             </div>}
             {isMobileViewport && chapters.length > 0 && (
               <nav className="mobile-action-bar phone-reader-dock" aria-label="Manuscript controls">
                 <button type="button" className="library-secondary dock-secondary" aria-label="Chapters" aria-haspopup="dialog" onClick={() => setIsSidebarOpen(true)}><Menu size={17} aria-hidden="true" /><span className="dock-label">Chapters</span></button>
                 <button type="button" className="library-primary dock-primary" aria-label="Edit chapter" disabled={!canEdit} onClick={startEditing}><PenLine size={17} aria-hidden="true" /><span className="dock-label">Edit chapter</span></button>
                 <button type="button" className="library-secondary dock-secondary" aria-label="More" aria-haspopup="dialog" onClick={() => setMoreOpen(true)}><Ellipsis size={17} aria-hidden="true" /><span className="dock-label">More</span></button>
                  <button type="button" className="library-secondary dock-secondary" aria-label="Export" onClick={() => setShowExportSheet(true)}><Download size={17} aria-hidden="true" /><span className="dock-label">Export</span></button>
               </nav>
             )}
             <a href="#reader-content" className="lore-skip-link">Skip to chapter content</a>
<div id="reader-content" ref={readerContentRef} className="mobile-action-content flex-1 min-h-0 md:overflow-y-auto scroll-touch px-4 py-6 sm:p-8 md:p-12 pb-14 pb-safe">
                {!currentChapter ? (
                  <div className="flex flex-col items-center justify-center gap-4 py-16 text-center">
                     <h1 className="editor-outline-title">Your manuscript</h1>
                     <p className="text-slate-700">Start writing from your outline.</p>
                     <button type="button" className="editor-primary" onClick={() => onRetry()} disabled={isGenerationBusy || !outline.chapters.length}>Start manuscript</button>
                  </div>
                ) : (
                  <div className="max-w-[68ch] mx-auto">
                     <div className="chapter-reading-heading mb-8 border-b border-slate-100 pb-8 text-center">
                        {isMobileViewport && currentChapter.chapterNumber !== 0 && <p>Chapter {currentChapter.chapterNumber}</p>}
                        <h1 className="editor-outline-title">
                          {stripChapterPrefix(currentChapter.title, currentChapter.chapterNumber) || (currentChapter.chapterNumber === 0 ? 'Introduction' : `Chapter ${currentChapter.chapterNumber}`)}
                        </h1>
                        {isWriting && <p role="status" className="text-sm text-slate-600">{readiness.chapters.length} of {readiness.chapters.length + readiness.missingCount} chapters ready</p>}
                     </div>

                     {canContinueSample && !isEditing && (
                       <div className="editor-compose-card mb-6 flex flex-col items-start gap-3 print:hidden">
                         <p className="editor-field-help !mt-0">Review the sample for voice and pacing. Saved edits will guide the remaining chapters.</p>
                         <button type="button" className="editor-primary w-full sm:w-auto"
                           disabled={isWriting || isGenerationBusy} onClick={() => requestChapterNavigation(() => onRetry())}>
                           Write remaining chapters
                         </button>
                       </div>
                     )}

                     {isChapterWriting ? (
                        <div className="space-y-6 motion-safe:animate-pulse" aria-busy="true">
                            <div className="h-4 bg-slate-100 rounded w-full"></div>
                            <div className="h-4 bg-slate-100 rounded w-5/6"></div>
                            <div className="h-4 bg-slate-100 rounded w-full"></div>
                            <div className="h-4 bg-slate-100 rounded w-4/6"></div>
                            <div className="h-4 bg-slate-100 rounded w-5/6"></div>
                            <div className="mt-12 flex items-center justify-center text-blue-600 gap-2 font-medium bg-blue-50 py-3 rounded-lg">
                                <Wand2 size={16} aria-hidden="true" />
                                <span>Writing this chapter…</span>
                            </div>
                        </div>
                     ) : (
                        <>
                           {isEditing && draft && !isMobileViewport ? (
                              <div className="space-y-4">
                                 {/* Edit Toolbar */}
                                 <div className="editor-manuscript-editbar">
                                    <div className="flex items-center gap-2 flex-1 basis-[15rem] min-w-0">
                                       <div className="p-1.5 bg-purple-100 text-purple-600 rounded"><Wand2 size={14} /></div>
                                       <input 
                                         aria-label="Refinement instructions"
                                         value={polishInstruction}
                                         onChange={(e) => setPolishInstruction(e.target.value)}
                                         placeholder="Refinement instructions"
                                         className="flex-1 min-w-0 bg-white border border-slate-200 rounded px-2 py-2 text-sm focus:ring-1 focus:ring-purple-500 outline-none"
                                       />
                                       <button 
                                          type="button"
                                          onClick={handlePolish}
                                          disabled={isPolishing || isReviewing || !draft.content.trim() || !polishInstruction.trim()}
                                          className="text-xs font-bold bg-purple-600 text-white px-3 py-1.5 rounded hover:bg-purple-700 transition-colors"
                                       >
                                          {isPolishing ? 'Refining…' : 'Refine'}
                                       </button>
                                    </div>
                                    <div className="editor-chapter-tools">
                                      {reviewButton}
                                      <button type="button" onClick={saveEditing}
                                        className="flex items-center gap-1 text-xs font-bold bg-blue-600 text-white px-3 py-1.5 rounded hover:bg-blue-700 transition-colors">
                                        <Save size={12} aria-hidden="true" /> Save
                                      </button>
                                    </div>
                                 </div>
                                 <ChapterReviewResults result={currentReview} />

                                 <textarea 
                                    aria-label="Chapter manuscript"
                                     value={draft.content}
                                     onChange={(event) => setDraft({ ...draft, content: event.target.value })}
                                    className="w-full min-h-[48dvh] p-4 sm:p-6 bg-white border border-slate-200 rounded-lg shadow-inner font-serif text-lg leading-relaxed focus:ring-2 focus:ring-blue-100 focus:border-blue-300 outline-none resize-none"
                                 />
                              </div>
                            ) : !hasUsableChapterText(currentChapter) ? (
                              <div className="space-y-4 py-5 text-center">
                                <p className="text-slate-700" role={currentError ? 'status' : undefined}>{currentError || 'This chapter has not been written yet.'}</p>
                                <button type="button" className="editor-primary" onClick={() => onRetry(currentChapter.chapterNumber)} disabled={isGenerationBusy}>
                                  {currentError ? 'Retry chapter' : 'Write chapter'}
                                </button>
                              </div>
                            ) : (
                              <div className="mobile-manuscript-prose prose prose-slate sm:prose-lg max-w-none font-serif leading-relaxed break-words prose-headings:font-sans prose-headings:font-bold prose-p:text-slate-700">
                                 {/* Chapter Image/Sketch */}
                                 {currentChapter.image ? (
                                    <div className="chapter-illustration my-8 rounded-xl overflow-hidden shadow-lg border border-slate-100">
                                       <img src={`data:image/jpeg;base64,${currentChapter.image}`} alt="Chapter Sketch" className="w-full h-auto" />
                                    </div>
                                 ) : !isMobileViewport && (
                                    <div className="flex justify-center my-6 group">
                                       <button 
                                          onClick={handleGenerateChapterImage}
                                          disabled={isChapterImageGenerating}
                                          className="editor-tool-button"
                                       >
                                          {isChapterImageGenerating ? <Loader2 size={12} className="animate-spin" /> : <ImageIcon size={14} />}
                                           Generate illustration
                                       </button>
                                    </div>
                                 )}

                                 <ReactMarkdown>
                                   {stripLeadingDuplicateHeading(
                                     currentChapter.content,
                                     currentChapter.title,
                                     currentChapter.chapterNumber
                                   )}
                                 </ReactMarkdown>
                              </div>
                           )}

                           {!isEditing && (
                              <div className="mt-12 sm:mt-16 pt-6 sm:pt-8 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-slate-500">
                                 <button 
                                   disabled={currentChapterIndex === 0}
                                   onClick={() => selectChapter(currentChapterIndex - 1)}
                                   className="flex items-center gap-1.5 min-h-11 px-2 text-sm font-medium hover:text-blue-600 disabled:opacity-30 disabled:hover:text-slate-400 transition-colors"
                                 >
                                    <ChevronLeft size={18} /> Prev
                                 </button>

                                 {/* Audio Player */}
                                 <div className="phone-hide flex items-center gap-2 sm:gap-3">
                                     {selectedVoice && onVoiceChange && (
                                         <select 
                                           aria-label="Narration voice"
                                           value={resolveVoice(selectedVoice)} 
                                           onChange={(e) => onVoiceChange(e.target.value)}
                                           className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 outline-none max-w-[130px]"
                                         >
                                            <option value="Kore">Kore (Clear)</option>
                                            <option value="Puck">Puck (Upbeat)</option>
                                            <option value="Fenrir">Fenrir (Deep)</option>
                                            <option value="Charon">Charon (Warm)</option>
                                            <option value="Zephyr">Zephyr (Bright)</option>
                                            <option value="Aoede">Aoede (Soft)</option>
                                         </select>
                                     )}
                                     <button 
                                        onClick={playChapterAudio}
                                        disabled={audioLoading}
                                        className={`w-11 h-11 rounded-full flex items-center justify-center transition-all shadow-sm shrink-0 ${isPlaying ? 'bg-red-50 text-red-600 hover:bg-red-100' : 'bg-blue-50 text-blue-600 hover:bg-blue-100'}`}
                                        aria-label={isPlaying ? 'Stop audio' : 'Listen to chapter'}
                                     >
                                        {audioLoading ? (
                                           <Loader2 size={18} className="animate-spin" />
                                        ) : isPlaying ? (
                                           <Square size={16} fill="currentColor" />
                                        ) : (
                                           <Play size={18} fill="currentColor" className="ml-0.5" />
                                        )}
                                     </button>
                                 </div>

                                 <button 
                                   disabled={currentChapterIndex === chapters.length - 1}
                                   onClick={() => selectChapter(currentChapterIndex + 1)}
                                   className="flex items-center gap-1.5 min-h-11 px-2 text-sm font-medium hover:text-blue-600 disabled:opacity-30 disabled:hover:text-slate-400 transition-colors"
                                 >
                                    Next <ChevronRight size={18} />
                                 </button>
                              </div>
                           )}
                        </>
                     )}
                  </div>
                )}
             </div>
        </div>

      </div>
    </>
  );
};
