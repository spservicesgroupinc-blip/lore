import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Film, Maximize2, Minimize2, Pencil, RotateCcw, Volume2, X } from 'lucide-react';
import type { BookProject, CloudExportRecord, User } from '../types';
import { useModalDialog } from '../hooks/useModalDialog';
import { useNarrationAudio } from '../hooks/useNarrationAudio';
import { usePhoneLayout } from '../hooks/usePhoneLayout';
import type { DownloadProof } from './BookExportSheet';
import { downloadKidsKdpPdfDocument } from '../services/kidsExport';
import type { preparePictureBookProof } from '../services/pictureBookProof';
import { PictureBookProofPage } from './PictureBookProofPage';
import { generateSpeech } from '../services/ai';
import { decodeAudioBuffer, decodeBase64Bytes, resolveVoice } from '../services/pictureBookAudio';
import { LibraryAction, LibraryDialog } from './LibraryChrome';
import { CartoonMovieStudio } from './CartoonMovieStudio';
import './picture-reader.css';

export function PictureBookReader({ project, user, onClose, onEdit, onExportSaved, onPhoneExport }: {
  project: BookProject;
  user?: User;
  onClose: () => void;
  onEdit: (pageId?: string) => void;
  onPhoneExport?: (downloadProof: DownloadProof) => void;
  onExportSaved?: (record: CloudExportRecord) => void;
}) {
  const dialog = useModalDialog();
  const phone = usePhoneLayout();
  const [immersive, setImmersive] = useState(false);
  const [showPages, setShowPages] = useState(false);
  const [proof, setProof] = useState<Awaited<ReturnType<typeof preparePictureBookProof>> | null>(null);
  const [proofError, setProofError] = useState('');
  const [retryProof, setRetryProof] = useState(0);
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const [hud, setHud] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [movieOpen, setMovieOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [readAloud, setReadAloud] = useState(false);
  const [preparingAudio, setPreparingAudio] = useState(false);
  const [message, setMessage] = useState('');
  const fullScreenButton = useRef<HTMLButtonElement>(null);
  const restoreFullScreenFocus = useRef(false);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const swipeTime = useRef(0);
  const { contextRef: audioContext, prepareNarration, finishNarration } = useNarrationAudio();
  const voiceCache = useRef(new Map<string, AudioBuffer>());
  const pages = proof?.pages ?? [];
  const last = pages.length;
  const page = pages[index];
  const label = page?.label ?? (proof ? 'Finished reading' : 'Print preview');
  const storyText = page?.storyText;
  const storyPageId = page?.storyPageId;
  const firstReadAloudPage = pages.findIndex((item) => Boolean(item.storyText));
  const nextReadAloudPage = pages.findIndex((item, number) => number > index && Boolean(item.storyText));

  useEffect(() => {
    if (immersive || restoreFullScreenFocus.current) fullScreenButton.current?.focus({ preventScroll: true });
    restoreFullScreenFocus.current = immersive;
  }, [immersive]);

  const navigate = (next: number) => {
    if (!proof || next < 0 || next > last || next === index) return;
    setDirection(next > index ? 1 : -1);
    setIndex(next);
    if (!pages[next]?.storyText) setReadAloud(false);
  };

  useEffect(() => {
    const controller = new AbortController();
    setProof(null);
    setProofError('');
    setReadAloud(false);
    if (!phone) setIndex(0);

    void import('../services/pictureBookProof').then(({ preparePictureBookProof }) =>
      preparePictureBookProof(project, controller.signal)
    ).then((result) => {
      if (!controller.signal.aborted) {
        if (phone) setIndex((current) => Math.min(current, result.pages.length));
        setProof(result);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setProofError('Lore could not prepare the print preview.');
    });

    return () => controller.abort();
  }, [project, retryProof, phone]);

  useEffect(() => {
    if (!readAloud && !preparingAudio) finishNarration();
  }, [readAloud, preparingAudio, finishNarration]);

  useEffect(() => {
    if (!readAloud || !storyText) return;
    const ctx = audioContext.current;
    if (!ctx) return;
    let cancelled = false;
    let audio: AudioBufferSourceNode | undefined;
    const voice = resolveVoice(project.audioVoice);
    const key = `${storyPageId}:${voice}:${storyText}`;
    const play = async () => {
      try {
        let buffer = voiceCache.current.get(key);
        if (!buffer) {
          const speech = await generateSpeech(storyText, voice);
          if (!speech) throw new Error('Narration returned no audio.');
          if (cancelled) return;
          buffer = await decodeAudioBuffer(decodeBase64Bytes(speech), ctx);
          voiceCache.current.set(key, buffer);
        }
        if (cancelled) return;
        if (ctx.state !== 'running') throw new Error('Audio is interrupted. Tap Read aloud again.');
        audio = ctx.createBufferSource();
        audio.buffer = buffer;
        audio.connect(ctx.destination);
        audio.onended = () => {
          if (!cancelled) {
            setDirection(1);
            setIndex(nextReadAloudPage === -1 ? last : nextReadAloudPage);
            if (nextReadAloudPage === -1) setReadAloud(false);
          }
        };
        audio.start();
      } catch {
        if (cancelled) return;
        setReadAloud(false);
        setHud(true);
        setMessage('Narration could not play. Try again.');
      }
    };
    void play();
    return () => {
      cancelled = true;
      if (audio) {
        audio.onended = null;
        try { audio.stop(); } catch { /* The current page already finished playing. */ }
        audio.disconnect();
      }
    };
  }, [readAloud, storyText, storyPageId, project.audioVoice, last, nextReadAloudPage]);

  const toggleReadAloud = async () => {
    if (readAloud) {
      setReadAloud(false);
      return;
    }
    if (firstReadAloudPage === -1 || preparingAudio) return;
    setPreparingAudio(true);
    setMessage('');
    try {
      await prepareNarration();
      if (!storyText) navigate(nextReadAloudPage === -1 ? firstReadAloudPage : nextReadAloudPage);
      setReadAloud(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Narration could not start. Try again.');
    } finally {
      setPreparingAudio(false);
    }
  };

  const openExport = () => {
    setReadAloud(false);
    if (onPhoneExport && proof) onPhoneExport(() => downloadKidsKdpPdfDocument(project, proof.interior, user));
    else setExportOpen(true);
  };

  const downloadPdf = async () => {
    if (!proof || isExporting) return;
    setIsExporting(true);
    setMessage('');
    try {
      const { driveExport } = await downloadKidsKdpPdfDocument(project, proof.interior, user);
      if (driveExport) onExportSaved?.(driveExport);
      setMessage('PDF downloaded.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The PDF could not be exported.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <>
      <dialog
        ref={dialog}
        className={phone ? 'picture-book-reader phone-preview' : 'picture-book-reader'}
        data-immersive={phone && immersive || undefined}
        aria-label={`Preview ${project.title}`}
        onCancel={(event) => { event.preventDefault(); if (phone && immersive) setImmersive(false); else onClose(); }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            navigate(index + (event.key === 'ArrowLeft' ? -1 : 1));
          }
        }}
      >
        {phone ? (
          immersive ? (
            <button type="button" ref={fullScreenButton} className="phone-reader-exit-full" onClick={() => setImmersive(false)}>
              <Minimize2 size={18} aria-hidden="true" /> Exit full screen
            </button>
          ) : (
            <header className="reader-hud reader-hud-top" data-visible="true">
              <button type="button" aria-label="Close preview" onClick={onClose}><X size={20} aria-hidden="true" /></button>
              <div><strong>{project.title}</strong><small>{label}</small></div>
              {storyPageId && <button type="button" aria-label="Edit page" onClick={() => onEdit(storyPageId)}><Pencil size={18} aria-hidden="true" /></button>}
              <button type="button" disabled={!proof} onClick={openExport}>Export</button>
            </header>
          )
        ) : (
          <button type="button" className="reader-keyboard-controls" onClick={() => setHud(!hud)}>{hud ? 'Hide reading controls' : 'Show reading controls'}</button>
        )}
        <div className="picture-reader-canvas" onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest('button')) return;
          pointer.current = { x: event.clientX, y: event.clientY };
        }} onPointerCancel={() => { pointer.current = null; }} onPointerUp={(event) => {
          const start = pointer.current;
          pointer.current = null;
          if (!start) return;
          const dx = event.clientX - start.x;
          const dy = event.clientY - start.y;
          if (Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.25) {
            navigate(index + (dx < 0 ? 1 : -1));
            swipeTime.current = Date.now();
          }
        }} onClick={(event) => {
          if ((event.target as HTMLElement).closest('button') || Date.now() - swipeTime.current < 300) return;
          if (phone) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const x = event.clientX - rect.left;
          if (x < rect.width * 0.18) navigate(index - 1);
          else if (x > rect.width * 0.82) navigate(index + 1);
          else setHud(!hud);
        }}>
          <div className="reader-page-transition" key={index} data-direction={direction}>
            {!proof ? (
              <div className="reader-proof-status">
                {proofError ? (
                  <>
                    <p role="alert">{proofError}</p>
                    <button type="button" onClick={() => setRetryProof((count) => count + 1)}>Retry preview</button>
                    <button type="button" onClick={onClose}>Exit preview</button>
                  </>
                ) : <p role="status">Preparing print preview…</p>}
              </div>
            ) : index === last ? (
              <div className="reader-finish">
                <h1>Finished reading</h1>
                <button type="button" onClick={() => navigate(0)}><RotateCcw size={17} aria-hidden="true" /> Read Again</button>
                <button type="button" onClick={() => onEdit()}><Pencil size={17} aria-hidden="true" /> Edit Book</button>
                <button type="button" onClick={openExport}><Download size={17} aria-hidden="true" /> Export PDF / Video</button>
              </div>
            ) : page && <PictureBookProofPage key={page.label + page.pageNumber} page={page} />}
          </div>
        </div>
        {!phone && index > 0 && <button type="button" className="reader-turn reader-previous" aria-label="Previous page" onClick={() => navigate(index - 1)}><ChevronLeft size={24} aria-hidden="true" /></button>}
        {!phone && index < last && <button type="button" className="reader-turn reader-next" aria-label="Next page" onClick={() => navigate(index + 1)}><ChevronRight size={24} aria-hidden="true" /></button>}
        {!phone && <header className="reader-hud reader-hud-top" data-visible={hud} inert={!hud}>
          <button type="button" aria-label="Exit Preview" onClick={onClose}><X size={20} aria-hidden="true" /></button>
          <div><strong>{project.title}</strong><small>{label}</small></div>
          {storyPageId && <button type="button" aria-label="Edit page" onClick={() => onEdit(storyPageId)}><Pencil size={17} aria-hidden="true" /></button>}
          <button type="button" aria-label="Export" disabled={!proof} onClick={openExport}><Download size={18} aria-hidden="true" /></button>
        </header>}
        {!phone && <footer className="reader-hud reader-hud-bottom" data-visible={hud} inert={!hud}>
          <div className="reader-scrubber" aria-label="Jump to a page">
            {pages.map((item, number) => (
              <button type="button" key={number} aria-current={number === index ? 'page' : undefined} aria-label={`${item.label}, preview page ${number + 1}`} onClick={() => navigate(number)}>
                {item.label === 'Front cover' ? 'Cover' : item.pageNumber}
              </button>
            ))}
            {proof && <button type="button" aria-current={index === last ? 'page' : undefined} onClick={() => navigate(last)}>Finish</button>}
          </div>
          {firstReadAloudPage !== -1 && <button type="button" aria-pressed={readAloud} disabled={preparingAudio} onClick={() => void toggleReadAloud()}><Volume2 size={17} aria-hidden="true" /> {preparingAudio ? 'Preparing audio…' : readAloud ? 'Stop' : 'Read aloud'}</button>}
        </footer>}
        {phone && !immersive && <footer className="reader-hud reader-hud-bottom" data-visible="true">
          <div className="phone-reader-turn-controls" aria-label="Page navigation">
            <button type="button" disabled={!proof || index === 0} onClick={() => navigate(index - 1)}>
              <ChevronLeft size={17} aria-hidden="true" /> Previous
            </button>
            <button type="button" aria-haspopup="dialog" disabled={!proof} onClick={() => setShowPages(true)}>Pages</button>
            <button type="button" disabled={!proof || index === last} onClick={() => navigate(index + 1)}>
              Next <ChevronRight size={17} aria-hidden="true" />
            </button>
          </div>
          <div className="phone-reader-view-controls">
            {firstReadAloudPage !== -1 && <button type="button" aria-pressed={readAloud} disabled={preparingAudio} onClick={() => void toggleReadAloud()}>
              <Volume2 size={17} aria-hidden="true" /> {preparingAudio ? 'Preparing audio…' : readAloud ? 'Stop reading' : 'Read aloud'}
            </button>}
            <button type="button" ref={fullScreenButton} disabled={!proof} onClick={() => setImmersive(true)}>
              <Maximize2 size={17} aria-hidden="true" /> Full screen
            </button>
          </div>
        </footer>}
        <p aria-live="polite" className="sr-only">{label}</p>
        {message && <p className="reader-message" role="status">{message}<button type="button" aria-label="Dismiss message" onClick={() => setMessage('')}><X size={16} aria-hidden="true" /></button></p>}
      </dialog>
      {showPages && (
        <LibraryDialog title="Preview pages" onClose={() => setShowPages(false)}>
          {(dismiss) => (
            <ul className="phone-preview-pages">
              {pages.map((item, pageIndex) => (
                <li key={pageIndex}><button type="button" className="library-secondary" aria-current={pageIndex === index ? 'page' : undefined}
                  onClick={() => dismiss(() => navigate(pageIndex))}>{item.label}</button></li>
              ))}
              <li><button type="button" className="library-secondary" aria-current={index === last ? 'page' : undefined}
                onClick={() => dismiss(() => navigate(last))}>Finish reading</button></li>
            </ul>
          )}
        </LibraryDialog>
      )}
      {exportOpen && (
        <LibraryDialog title="Export book" onClose={() => setExportOpen(false)}>
          {(dismiss) => (
            <div className="library-action-list">
              <LibraryAction icon={<Download size={18} />} disabled={!proof || isExporting} onClick={() => void downloadPdf()}>{isExporting ? 'Preparing PDF…' : 'Download PDF'}</LibraryAction>
              {message && <p role="status" className="text-sm">{message}</p>}
              <LibraryAction icon={<Film size={18} />} onClick={() => dismiss(() => setMovieOpen(true))}>Export video</LibraryAction>
            </div>
          )}
        </LibraryDialog>
      )}
      {movieOpen && <CartoonMovieStudio project={project} user={user} onExportSaved={onExportSaved} onClose={() => setMovieOpen(false)} />}
    </>
  );
}
