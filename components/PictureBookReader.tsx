import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Film, Pencil, RotateCcw, Volume2, X } from 'lucide-react';
import type { BookProject, CloudExportRecord, User } from '../types';
import { useModalDialog } from '../hooks/useModalDialog';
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
  const [message, setMessage] = useState('');
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const swipeTime = useRef(0);
  const audioContext = useRef<AudioContext | null>(null);
  const voiceCache = useRef(new Map<string, AudioBuffer>());
  const pages = proof?.pages ?? [];
  const last = pages.length;
  const page = pages[index];
  const label = page?.label ?? (proof ? 'Finished reading' : 'Print preview');
  const storyText = page?.storyText;
  const storyPageId = page?.storyPageId;
  const firstReadAloudPage = pages.findIndex((item) => Boolean(item.storyText));
  const nextReadAloudPage = pages.findIndex((item, number) => number > index && Boolean(item.storyText));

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
    setIndex(0);

    void import('../services/pictureBookProof').then(({ preparePictureBookProof }) =>
      preparePictureBookProof(project, controller.signal)
    ).then((result) => {
      if (!controller.signal.aborted) setProof(result);
    }).catch(() => {
      if (!controller.signal.aborted) setProofError('Lore could not prepare the print preview.');
    });

    return () => controller.abort();
  }, [project, retryProof]);

  useEffect(() => () => { void audioContext.current?.close().catch(() => undefined); }, []);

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
    if (firstReadAloudPage === -1) return;
    try {
      audioContext.current ??= new AudioContext();
      await audioContext.current.resume();
      if (!storyText) navigate(nextReadAloudPage === -1 ? firstReadAloudPage : nextReadAloudPage);
      setMessage('');
      setReadAloud(true);
    } catch {
      setMessage('Narration is unavailable in this browser.');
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
        className="picture-book-reader"
        aria-label={`Preview ${project.title}`}
        onCancel={(event) => { event.preventDefault(); onClose(); }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            navigate(index + (event.key === 'ArrowLeft' ? -1 : 1));
          }
        }}
      >
        <button type="button" className="reader-keyboard-controls" onClick={() => setHud(!hud)}>{hud ? 'Hide reading controls' : 'Show reading controls'}</button>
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
        {index > 0 && <button type="button" className="reader-turn reader-previous" aria-label="Previous page" onClick={() => navigate(index - 1)}><ChevronLeft size={24} aria-hidden="true" /></button>}
        {index < last && <button type="button" className="reader-turn reader-next" aria-label="Next page" onClick={() => navigate(index + 1)}><ChevronRight size={24} aria-hidden="true" /></button>}
        <header className="reader-hud reader-hud-top" data-visible={hud} inert={!hud}>
          <button type="button" aria-label="Exit Preview" onClick={onClose}><X size={20} aria-hidden="true" /></button>
          <div><strong>{project.title}</strong><small>{label}</small></div>
          {storyPageId && <button type="button" aria-label="Edit page" onClick={() => onEdit(storyPageId)}><Pencil size={17} aria-hidden="true" /></button>}
          <button type="button" aria-label="Export" disabled={!proof} onClick={openExport}><Download size={18} aria-hidden="true" /></button>
        </header>
        <footer className="reader-hud reader-hud-bottom" data-visible={hud} inert={!hud}>
          <div className="reader-scrubber" aria-label="Jump to a page">
            {pages.map((item, number) => (
              <button type="button" key={number} aria-current={number === index ? 'page' : undefined} aria-label={`${item.label}, preview page ${number + 1}`} onClick={() => navigate(number)}>
                {item.label === 'Front cover' ? 'Cover' : item.pageNumber}
              </button>
            ))}
            {proof && <button type="button" aria-current={index === last ? 'page' : undefined} onClick={() => navigate(last)}>Finish</button>}
          </div>
          {firstReadAloudPage !== -1 && <button type="button" aria-pressed={readAloud} onClick={() => void toggleReadAloud()}><Volume2 size={17} aria-hidden="true" /> {readAloud ? 'Stop' : 'Read aloud'}</button>}
        </footer>
        <p aria-live="polite" className="sr-only">{label}</p>
        {message && <p className="reader-message" role="status">{message}<button type="button" aria-label="Dismiss message" onClick={() => setMessage('')}><X size={16} aria-hidden="true" /></button></p>}
      </dialog>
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
