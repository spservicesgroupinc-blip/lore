
import React, { useState, useRef, useEffect } from 'react';
import { ChapterContent, BookOutline, BookProject, CloudExportRecord, User } from '../types';
import { ChevronLeft, ChevronRight, Loader2, Download, PenLine, Save, Headphones, Play, Square, FileText, FileDown, Film, Image as ImageIcon, Wand2, Menu, X, Palette, RefreshCw, ChevronDown } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { generateSpeech, generateImage, refineChapterText } from '../services/ai';
import { Notification } from './Notification';
import { CartoonMovieStudio } from './CartoonMovieStudio';
import { CloudService, isSafeDriveUrl } from '../services/cloud';
import {
  exportBookToPdf,
  stripChapterPrefix,
  stripLeadingDuplicateHeading,
} from '../services/pdfExporter';
import { exportBookToDocx } from '../services/docxExporter';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

interface BookReaderProps {
  projectId?: string;
  outline: BookOutline;
  chapters: ChapterContent[];
  onChapterUpdate?: (chapter: ChapterContent) => void;
  selectedVoice?: string;
  onVoiceChange?: (voice: string) => void;
  onUpdateOutline?: (outline: BookOutline) => void;
  user?: User;
  authorName?: string;
  onAuthorNameChange?: (name: string) => void;
  onExportSaved?: (record: CloudExportRecord) => void;
}

// Audio Cache
const audioCache = new Map<string, AudioBuffer>();

function decode(base64: string) {
  try {
    const binaryString = atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes;
  } catch (e) {
    console.error("Audio decoding failed", e);
    return new Uint8Array(0);
  }
}

async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number = 24000,
  numChannels: number = 1
): Promise<AudioBuffer> {
  // OpenRouter /audio/speech returns encoded audio (MP3/WAV) which Web Audio decodes natively
  try {
    const arrayBuffer = new Uint8Array(data).buffer;
    return await ctx.decodeAudioData(arrayBuffer);
  } catch {
    // Fallback for headerless raw L16 PCM
  }

  let bufferToUse = data.buffer;
  let byteOffset = data.byteOffset;
  let byteLength = data.byteLength;

  if (byteLength % 2 !== 0) {
      const newBuffer = new Uint8Array(byteLength - 1);
      newBuffer.set(data.subarray(0, byteLength - 1));
      bufferToUse = newBuffer.buffer;
      byteOffset = 0;
      byteLength = newBuffer.byteLength;
  }

  const dataInt16 = new Int16Array(bufferToUse, byteOffset, byteLength / 2);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

const LEGACY_VOICE_TO_OPENROUTER: Record<string, string> = {
  nova: 'Kore',
  echo: 'Puck',
  onyx: 'Fenrir',
  fable: 'Charon',
  shimmer: 'Zephyr',
  alloy: 'Aoede',
};

const resolveVoice = (voice?: string) => {
  if (!voice) return 'Kore';
  return LEGACY_VOICE_TO_OPENROUTER[voice] || voice;
};

export const BookReader: React.FC<BookReaderProps> = ({ 
  projectId,
  outline, 
  chapters, 
  onChapterUpdate, 
  selectedVoice, 
  onVoiceChange,
  onUpdateOutline,
  user,
  authorName = '',
  onAuthorNameChange,
  onExportSaved
}) => {
  const [currentChapterIndex, setCurrentChapterIndex] = useState(0);
  const [isSidebarOpen, setIsSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches);
    setIsMobileViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useBodyScrollLock(isSidebarOpen && isMobileViewport);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [isExportingDocs, setIsExportingDocs] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editContent, setEditContent] = useState('');
  const [polishInstruction, setPolishInstruction] = useState('');
  const [isPolishing, setIsPolishing] = useState(false);
  const [isCoverGenerating, setIsCoverGenerating] = useState(false);
  const [isChapterImageGenerating, setIsChapterImageGenerating] = useState(false);
  const [notification, setNotification] = useState<{message: string, type: 'error' | 'success'} | null>(null);
  
  // PDF, DOCX & Animated Video State
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isExportingDocx, setIsExportingDocx] = useState(false);
  const [showMovieStudio, setShowMovieStudio] = useState(false);

  const audioContextRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);

  const readerContentRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDetailsElement>(null);
  const currentChapter = chapters[currentChapterIndex];

  useEffect(() => {
    stopAudio();
    readerContentRef.current?.scrollTo(0, 0);
    if (window.matchMedia('(max-width: 767px)').matches) window.scrollTo(0, 0);
  }, [currentChapterIndex]);

  const handleDownloadPdf = async () => {
    if (isExportingPdf || isExportingDocx) return;
    setIsExportingPdf(true);
    try {
      const { driveExport } = await exportBookToPdf(outline, chapters, authorName, {
        user,
        projectId,
      });
      if (driveExport) {
        onExportSaved?.(driveExport);
        showNotification("PDF downloaded & backed up to Google Drive!");
      } else {
        showNotification("PDF Downloaded!");
      }
    } catch (e: any) {
      console.error("PDF generation failed:", e);
      showNotification(e?.message || "PDF Generation Error", 'error');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleDownloadDocx = async () => {
    if (isExportingDocx || isExportingPdf) return;
    setIsExportingDocx(true);
    try {
      const { driveExport } = await exportBookToDocx(outline, chapters, authorName, {
        user,
        projectId,
      });
      if (driveExport) {
        onExportSaved?.(driveExport);
        showNotification("DOCX downloaded & backed up to Google Drive!");
      } else {
        showNotification("DOCX downloaded — ready to upload to Reedsy!");
      }
    } catch (e: any) {
      console.error("DOCX generation failed:", e);
      showNotification(e?.message || "DOCX Generation Error", 'error');
    } finally {
      setIsExportingDocx(false);
    }
  };

  const showNotification = (message: string, type: 'error' | 'success' = 'success') => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 4000);
  };

  const stopAudio = () => {
    if (audioSourceRef.current) {
      try { audioSourceRef.current.stop(); } catch(e) {}
      audioSourceRef.current = null;
    }
    setIsPlaying(false);
  };

  const playChapterAudio = async () => {
    if (isPlaying) { stopAudio(); return; }
    if (!currentChapter?.content) return;

    let ctx = audioContextRef.current;
    if (!ctx) {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      ctx = new AudioContextClass();
      audioContextRef.current = ctx;
    }

    if (ctx.state === 'suspended') await ctx.resume();

    const activeVoice = resolveVoice(selectedVoice);
    const cacheKey = `${currentChapter.chapterNumber}-${activeVoice}-${currentChapter.content.length}`;
    if (audioCache.has(cacheKey)) {
        playBuffer(audioCache.get(cacheKey)!);
        return;
    }

    setAudioLoading(true);
    try {
      const textToSpeak = currentChapter.content.slice(0, 4000);
      const audioBase64 = await generateSpeech(textToSpeak, activeVoice);
      if (!audioBase64) throw new Error("Audio generation failed");
      const audioBytes = decode(audioBase64);
      const audioBuffer = await decodeAudioData(audioBytes, ctx, 24000);
      audioCache.set(cacheKey, audioBuffer);
      playBuffer(audioBuffer);
    } catch (err: any) {
      showNotification(err.message || "Audio playback failed", 'error');
    } finally {
      setAudioLoading(false);
    }
  };

  const playBuffer = (buffer: AudioBuffer) => {
    const ctx = audioContextRef.current;
    if (!ctx) return;
    if (audioSourceRef.current) try { audioSourceRef.current.stop(); } catch(e) {}
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = () => { setIsPlaying(false); audioSourceRef.current = null; };
    audioSourceRef.current = source;
    source.start(0);
    setIsPlaying(true);
  };

  const handleExportDocs = async () => {
    if (!user) {
        showNotification("Please log in to export to Google Docs.", 'error');
        return;
    }
    setIsExportingDocs(true);
    try {
      const { url, exportRecord } = await CloudService.exportToDocWithRecord(
        user,
        outline.title,
        outline.description,
        chapters.map(c => ({
            chapterNumber: c.chapterNumber,
            title: c.title,
            content: c.content
        })),
        authorName,
        projectId
      );
      if (exportRecord) onExportSaved?.(exportRecord);
      showNotification("Exported to Google Docs & saved in Drive!");
      if (isSafeDriveUrl(url)) {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        anchor.click();
      }
    } catch (e: any) {
      showNotification("Docs export failed: " + e.message, 'error');
    } finally {
      setIsExportingDocs(false);
    }
  };

  const startEditing = () => { setEditContent(currentChapter.content); setIsEditing(true); };
  const saveEditing = () => {
    if (onChapterUpdate) onChapterUpdate({ ...currentChapter, content: editContent });
    setIsEditing(false);
    showNotification("Changes saved.");
  };

  const handlePolish = async () => {
    if (!polishInstruction.trim()) return;
    setIsPolishing(true);
    try {
      const polished = await refineChapterText(editContent, polishInstruction);
      setEditContent(polished);
      setPolishInstruction('');
    } catch (e) {
      showNotification("Polish failed.", 'error');
    } finally {
      setIsPolishing(false);
    }
  };

  const handleGenerateBookCover = async () => {
    if (!onUpdateOutline) return;
    setIsCoverGenerating(true);
    try {
      const trimmedAuthor = authorName.trim();
      const authorInstruction = trimmedAuthor
        ? `Author / Writer Credit: Place the author's name "${trimmedAuthor}" cleanly at the bottom center of the cover (e.g., "BY ${trimmedAuthor.toUpperCase()}" or "${trimmedAuthor}") in legible, balanced typography matching the cover style. Spell "${trimmedAuthor}" with exact accuracy.`
        : `Do NOT invent or add any placeholder author name.`;

      const prompt = `Create a flat 2D front cover design for a book titled "${outline.title}". 
      Description: ${outline.description}. 
      Style: Minimalist, modern, striking typography, best-selling aesthetic.
      ${authorInstruction}
      IMPORTANT: This must be a flat, rectangular 2D image suitable for printing. Do NOT render a 3D book object, do NOT show a book spine, and do NOT place the book on a table or background surface. Just the artwork itself.`;
      
      const base64Image = await generateImage(prompt, '3:4'); 
      onUpdateOutline({
        ...outline,
        coverImage: base64Image
      });
      showNotification("Cover Generated!");
    } catch (e: any) {
      showNotification("Failed to generate cover.", 'error');
    } finally {
      setIsCoverGenerating(false);
    }
  };

  const handleGenerateChapterImage = async () => {
    if (!currentChapter || !onChapterUpdate) return;
    setIsChapterImageGenerating(true);
    try {
      const prompt = `Charcoal sketch. ${currentChapter.title}. ${currentChapter.content.slice(0, 200)}. High contrast, black and white.`;
      const base64 = await generateImage(prompt, '16:9');
      onChapterUpdate({ ...currentChapter, image: base64 });
    } catch (e) {
      showNotification("Failed to generate sketch.", 'error');
    } finally {
      setIsChapterImageGenerating(false);
    }
  };

  return (
    <>
      {notification && (
        <Notification message={notification.message} type={notification.type} onClose={() => setNotification(null)} />
      )}

      {showMovieStudio && (
        <CartoonMovieStudio
          project={
            {
              id: projectId || 'reader-video',
              title: outline.title,
              lastModified: Date.now(),
              sources: [],
              outline,
              chapters,
              currentStep: 2,
              audioVoice: selectedVoice,
              authorName,
              bookType: 'standard',
            } as BookProject
          }
          user={user}
          onExportSaved={onExportSaved}
          onClose={() => setShowMovieStudio(false)}
          onVoiceChange={onVoiceChange}
        />
      )}

      {(isExportingPdf || isExportingDocx) && (
        <div className="fixed inset-0 z-[9999] bg-white/90 backdrop-blur-sm flex flex-col items-center justify-center px-6 text-center">
          <Loader2 size={48} className="animate-spin text-blue-600 mb-4" />
          <h2 className="text-2xl font-serif font-bold text-slate-800 mb-1">
            {isExportingDocx ? 'Preparing DOCX Manuscript' : 'Typesetting PDF'}
          </h2>
          <p className="text-slate-500 text-sm">
            {isExportingDocx
              ? 'Formatting chapters with Heading 1 splits for Reedsy & Word...'
              : 'Formatting chapters, cover art, and table of contents...'}
          </p>
        </div>
      )}

      <div className="editor-reader flex flex-col md:flex-row relative md:overflow-hidden md:rounded-xl md:border md:border-slate-200">
        
        {/* Sidebar */}
        <div className={`
            flex-col bg-white border-r border-slate-200 flex-shrink-0 transition-all duration-300 z-[60] md:z-30
            ${isSidebarOpen ? 'fixed inset-0 w-full flex pt-safe pb-safe md:p-0 md:static md:w-80' : 'hidden'}
        `}>
          <div className="p-4 sm:p-6 border-b border-slate-100 flex-shrink-0 flex justify-between items-start bg-slate-50/50">
             <div className="min-w-0 pr-2 flex-1">
               <h3 className="font-bold text-slate-900 font-serif mb-1 truncate">{outline.title}</h3>
               <p className="text-xs text-slate-400 uppercase tracking-widest font-bold">Table of Contents</p>
             </div>
             <button onClick={() => setIsSidebarOpen(false)} className="editor-tool-button md:hidden" aria-label="Close Table of Contents"><X size={22} /></button>
          </div>

          {/* Book Cover in Sidebar */}
          <div className="p-4 border-b border-slate-100 flex flex-col items-center bg-white">
              {onAuthorNameChange && (
                <div className="w-full mb-3">
                  <label htmlFor="reader-author-name" className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                    Cover Author Name
                  </label>
                  <input
                    id="reader-author-name"
                    type="text"
                    value={authorName}
                    onChange={(e) => onAuthorNameChange(e.target.value)}
                    placeholder="Author / Creator name"
                    className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:ring-1 focus:ring-blue-500 focus:border-blue-500 outline-none text-slate-700"
                  />
                </div>
              )}
              {outline.coverImage ? (
                  <div className="relative group w-32 shadow-lg rounded-md overflow-hidden mb-3">
                      <img src={`data:image/jpeg;base64,${outline.coverImage}`} alt="Cover" className="w-full h-auto" />
                      <div className="absolute bottom-1.5 right-1.5 flex items-center justify-center">
                          <button 
                            onClick={handleGenerateBookCover}
                            disabled={isCoverGenerating}
                            className="editor-tool-button bg-white text-slate-900 shadow-sm"
                            aria-label="Regenerate cover art"
                          >
                             {isCoverGenerating ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
                          </button>
                      </div>
                  </div>
              ) : (
                  <button 
                    onClick={handleGenerateBookCover}
                    disabled={isCoverGenerating}
                    className="w-full py-6 border-2 border-dashed border-slate-200 rounded-lg flex flex-col items-center justify-center text-slate-400 hover:text-blue-600 hover:border-blue-300 hover:bg-blue-50 transition-all mb-2"
                  >
                      {isCoverGenerating ? (
                          <Loader2 size={24} className="animate-spin mb-2" />
                      ) : (
                          <ImageIcon size={24} className="mb-2" />
                      )}
                      <span className="text-xs font-bold uppercase tracking-wide">
                          {isCoverGenerating ? 'Designing...' : 'Create Cover Art'}
                      </span>
                  </button>
              )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto scroll-touch p-4 space-y-2">
            {chapters.map((chap, idx) => (
              <button
                key={chap.chapterNumber}
                onClick={() => { setCurrentChapterIndex(idx); if (isMobileViewport) setIsSidebarOpen(false); }}
                aria-current={currentChapterIndex === idx ? 'true' : undefined}
                className={`w-full text-left p-3 rounded-lg text-sm transition-all border group flex items-start gap-3 ${
                  currentChapterIndex === idx ? 'bg-blue-50 border-blue-200 text-blue-800' : 'border-transparent hover:bg-slate-50 text-slate-600'
                }`}
              >
                 <span className={`shrink-0 w-6 h-6 flex items-center justify-center rounded-full text-[10px] font-bold mt-0.5 ${
                    currentChapterIndex === idx ? 'bg-blue-200 text-blue-800' : 'bg-slate-100 text-slate-400 group-hover:bg-slate-200'
                 }`}>
                    {chap.chapterNumber === 0 ? 'i' : chap.chapterNumber}
                 </span>
                 <div>
                    <div className={`font-bold leading-tight ${currentChapterIndex === idx ? 'text-blue-900' : 'text-slate-700'}`}>
                        {chap.title}
                    </div>
                    {chap.isGenerating && (
                        <div className="flex items-center gap-1 text-[10px] text-blue-500 mt-1">
                            <Loader2 size={10} className="animate-spin" /> Writing...
                        </div>
                    )}
                 </div>
              </button>
            ))}
          </div>
        </div>

        {/* Main Content */}
        <div className="flex-1 min-w-0 min-h-0 editor-reading-surface relative md:h-full md:overflow-hidden flex flex-col">
             <div className="editor-reader-toolbar">
                {!isSidebarOpen && (
                  <button type="button" onClick={() => setIsSidebarOpen(true)} className="editor-tool-button" aria-label="Open Table of Contents">
                    <Menu size={18} aria-hidden="true" /> <span>Chapters</span>
                  </button>
                )}
                {currentChapter && <span className="editor-reader-location">{currentChapter.chapterNumber === 0 ? 'Introduction' : `Chapter ${currentChapter.chapterNumber}`}</span>}
                {currentChapter && !currentChapter.isGenerating && (
                  <div className="editor-reader-actions">
                    <button
                      type="button"
                      className="editor-tool-button"
                      aria-pressed={isEditing}
                      onClick={() => setIsEditing(!isEditing)}
                    >
                      <PenLine size={17} aria-hidden="true" /> <span>{isEditing ? 'Close edit' : 'Edit'}</span>
                    </button>
                    <details
                      className="editor-export-menu"
                      ref={exportMenuRef}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          exportMenuRef.current?.removeAttribute('open');
                          exportMenuRef.current?.querySelector('summary')?.focus();
                        }
                      }}
                    >
                      <summary className="editor-tool-button">
                        <Download size={16} aria-hidden="true" /> <span>Publish</span> <ChevronDown size={13} aria-hidden="true" />
                      </summary>
                      <div className="editor-export-actions">
                        <button type="button" onClick={() => {
                          stopAudio();
                          setShowMovieStudio(true);
                          exportMenuRef.current?.removeAttribute('open');
                        }}>
                          <Film size={16} aria-hidden="true" /> Create animated video
                        </button>
                        <button type="button" onClick={handleDownloadDocx} disabled={isExportingDocx || isExportingPdf}>
                          <FileDown size={16} aria-hidden="true" /> Download DOCX
                        </button>
                        <button type="button" onClick={handleDownloadPdf} disabled={isExportingPdf || isExportingDocx}>
                          <Download size={16} aria-hidden="true" /> Download PDF
                        </button>
                        <button type="button" onClick={handleExportDocs} disabled={isExportingDocs}>
                          {isExportingDocs ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} aria-hidden="true" />}
                          Export to Google Docs
                        </button>
                      </div>
                    </details>
                  </div>
                )}
             </div>

             {/* Content Area */}
             <div ref={readerContentRef} className="flex-1 min-h-0 md:overflow-y-auto scroll-touch px-4 py-6 sm:p-8 md:p-12 pb-14 pb-safe">
                {!currentChapter ? (
                  <div className="flex flex-col items-center justify-center h-full py-20 opacity-50">
                     <Loader2 className="animate-spin text-slate-300 mb-4" size={32} />
                     <p className="text-slate-400">Loading Chapter...</p>
                  </div>
                ) : (
                  <div className="max-w-3xl mx-auto animate-in fade-in slide-in-from-bottom-2 duration-500">
                     <div className="mb-8 border-b border-slate-100 pb-8 text-center">
                        <div className="text-xs font-bold text-slate-400 uppercase tracking-[0.2em] mb-3">
                           {currentChapter.chapterNumber === 0 ? 'Introduction' : `Chapter ${currentChapter.chapterNumber}`}
                        </div>
                        {(() => {
                          const displayTitle = stripChapterPrefix(
                            currentChapter.title,
                            currentChapter.chapterNumber
                          );
                          return displayTitle ? (
                            <h1 className="editor-outline-title">
                              {displayTitle}
                            </h1>
                          ) : null;
                        })()}
                     </div>

                     {currentChapter.isGenerating ? (
                        <div className="space-y-6 animate-pulse">
                            <div className="h-4 bg-slate-100 rounded w-full"></div>
                            <div className="h-4 bg-slate-100 rounded w-5/6"></div>
                            <div className="h-4 bg-slate-100 rounded w-full"></div>
                            <div className="h-4 bg-slate-100 rounded w-4/6"></div>
                            <div className="h-4 bg-slate-100 rounded w-5/6"></div>
                            <div className="mt-12 flex items-center justify-center text-blue-600 gap-2 font-medium bg-blue-50 py-3 rounded-lg">
                                <Wand2 size={16} className="animate-bounce" />
                                <span className="animate-pulse">Writing your story...</span>
                            </div>
                        </div>
                     ) : (
                        <>
                           {isEditing ? (
                              <div className="space-y-4">
                                 {/* Edit Toolbar */}
                                 <div className="editor-manuscript-editbar">
                                    <div className="flex items-center gap-2 flex-1 min-w-0">
                                       <div className="p-1.5 bg-purple-100 text-purple-600 rounded"><Wand2 size={14} /></div>
                                       <input 
                                         aria-label="Refinement instructions"
                                         value={polishInstruction}
                                         onChange={(e) => setPolishInstruction(e.target.value)}
                                         placeholder="Refinement instructions"
                                         className="flex-1 min-w-0 bg-white border border-slate-200 rounded px-2 py-2 text-sm focus:ring-1 focus:ring-purple-500 outline-none"
                                       />
                                       <button 
                                          onClick={handlePolish}
                                          disabled={isPolishing}
                                          className="text-xs font-bold bg-purple-600 text-white px-3 py-1.5 rounded hover:bg-purple-700 transition-colors"
                                       >
                                          {isPolishing ? <Loader2 size={12} className="animate-spin" /> : 'Refine'}
                                       </button>
                                    </div>
                                     <button onClick={saveEditing} className="flex items-center gap-1 text-xs font-bold bg-blue-600 text-white px-3 py-1.5 rounded hover:bg-blue-700 transition-colors">
                                       <Save size={12} /> Save
                                    </button>
                                 </div>

                                 <textarea 
                                    aria-label="Chapter manuscript"
                                    value={editContent}
                                    onChange={(e) => setEditContent(e.target.value)}
                                    className="w-full min-h-[48dvh] p-4 sm:p-6 bg-white border border-slate-200 rounded-lg shadow-inner font-serif text-lg leading-relaxed focus:ring-2 focus:ring-blue-100 focus:border-blue-300 outline-none resize-none"
                                 />
                              </div>
                           ) : (
                              <div className="prose prose-slate sm:prose-lg max-w-none font-serif leading-relaxed break-words prose-headings:font-sans prose-headings:font-bold prose-p:text-slate-700">
                                 {/* Chapter Image/Sketch */}
                                 {currentChapter.image ? (
                                    <div className="my-8 rounded-xl overflow-hidden shadow-lg border border-slate-100">
                                       <img src={`data:image/jpeg;base64,${currentChapter.image}`} alt="Chapter Sketch" className="w-full h-auto" />
                                    </div>
                                 ) : (
                                    <div className="flex justify-center my-6 group">
                                       <button 
                                          onClick={handleGenerateChapterImage}
                                          disabled={isChapterImageGenerating}
                                          className="editor-tool-button"
                                       >
                                          {isChapterImageGenerating ? <Loader2 size={12} className="animate-spin" /> : <ImageIcon size={14} />}
                                          Generate Illustration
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
                                   onClick={() => setCurrentChapterIndex(prev => prev - 1)}
                                   className="flex items-center gap-1.5 min-h-11 px-2 text-sm font-medium hover:text-blue-600 disabled:opacity-30 disabled:hover:text-slate-400 transition-colors"
                                 >
                                    <ChevronLeft size={18} /> Prev
                                 </button>

                                 {/* Audio Player */}
                                 <div className="flex items-center gap-2 sm:gap-3">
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
                                   onClick={() => setCurrentChapterIndex(prev => prev + 1)}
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
