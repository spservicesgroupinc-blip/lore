import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Film, Pencil, RotateCcw, Volume2, X } from 'lucide-react';
import type { BookProject, CloudExportRecord, User } from '../types';
import { useModalDialog } from '../hooks/useModalDialog';
import { createDefaultChildrensConfig, getTrimSpec, getTypographyFontClass, toDataUri } from '../services/kidsPresets';
import { getPicturePageTextPlacement, getReadableStoryColor, getStoryFontSize } from '../services/pictureBookTypography';
import { exportKidsBookToKdpPdf } from '../services/kidsExport';
import { generateSpeech } from '../services/ai';
import { decodeAudioBuffer, decodeBase64Bytes, resolveVoice } from '../services/pictureBookAudio';
import { LibraryAction, LibraryDialog } from './LibraryChrome';
import { CartoonMovieStudio } from './CartoonMovieStudio';
import './picture-reader.css';

export function PictureBookReader({ project, user, onClose, onEdit, onExportSaved }: {
  project: BookProject;
  user?: User;
  onClose: () => void;
  onEdit: (pageId?: string) => void;
  onExportSaved?: (record: CloudExportRecord) => void;
}) {
  const dialog = useModalDialog();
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
  const pages = project.picturePages ?? [];
  const last = pages.length + 1;
  const page = pages[index - 1];
  const label = index === 0 ? 'Front cover' : index === last ? 'The End' : `Page ${index} of ${pages.length}`;
  const cover = project.outline?.coverImage;
  const config = createDefaultChildrensConfig(project.childrensConfig);
  const trim = getTrimSpec(config.trimSize);
  const fontSize = getStoryFontSize(config.typography.fontSize);
  const position = page ? getPicturePageTextPlacement(page, fontSize, trim.widthIn / trim.heightIn).placement : undefined;

  const navigate = (next: number) => {
    if (next < 0 || next > last || next === index) return;
    setDirection(next > index ? 1 : -1);
    setIndex(next);
    if (next === last) setReadAloud(false);
  };

  useEffect(() => () => { void audioContext.current?.close().catch(() => undefined); }, []);

  useEffect(() => {
    if (!readAloud || !page?.storyText.trim()) return;
    const ctx = audioContext.current;
    if (!ctx) return;
    let cancelled = false;
    let audio: AudioBufferSourceNode | undefined;
    const voice = resolveVoice(project.audioVoice);
    const key = `${page.id}:${voice}:${page.storyText}`;
    const play = async () => {
      try {
        let buffer = voiceCache.current.get(key);
        if (!buffer) {
          const speech = await generateSpeech(page.storyText.slice(0, 4000), voice);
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
            setIndex(Math.min(last, index + 1));
            if (index + 1 >= last) setReadAloud(false);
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
  }, [readAloud, page, project.audioVoice, index, last]);

  const toggleReadAloud = async () => {
    if (readAloud) {
      setReadAloud(false);
      return;
    }
    try {
      audioContext.current ??= new AudioContext();
      await audioContext.current.resume();
      if (index === 0 || index === last) navigate(1);
      setMessage('');
      setReadAloud(true);
    } catch {
      setMessage('Narration is unavailable in this browser.');
    }
  };

  const downloadPdf = async () => {
    setIsExporting(true);
    setMessage('');
    try {
      const { driveExport } = await exportKidsBookToKdpPdf(project, { user });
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
            {index === 0 ? (
              <figure className="reader-cover">
                {cover ? <img src={toDataUri(cover)} alt={`Front cover of ${project.title}`} draggable={false} /> : <h1>{project.title}</h1>}
              </figure>
            ) : index === last ? (
              <div className="reader-finish">
                <h1>The End</h1>
                <button type="button" onClick={() => navigate(0)}><RotateCcw size={17} aria-hidden="true" /> Read Again</button>
                <button type="button" onClick={() => onEdit()}><Pencil size={17} aria-hidden="true" /> Edit Book</button>
                <button type="button" onClick={() => { setReadAloud(false); setExportOpen(true); }}><Download size={17} aria-hidden="true" /> Export PDF / Video</button>
              </div>
            ) : page && (
              <figure className="reader-illustrated-page" data-position={position}>
                {page.imageBase64 && <img src={toDataUri(page.imageBase64)} alt={`Illustration for page ${index}`} draggable={false} />}
                <figcaption className={getTypographyFontClass(config.typography.fontFamily)} tabIndex={0} style={{
                  fontSize: `clamp(20px, 4.9vw, ${fontSize + 4}px)`,
                  color: getReadableStoryColor(config.typography.textColor, '#0d0f14'),
                }}>{page.storyText}</figcaption>
              </figure>
            )}
          </div>
        </div>
        {index > 0 && <button type="button" className="reader-turn reader-previous" aria-label="Previous page" onClick={() => navigate(index - 1)}><ChevronLeft size={24} aria-hidden="true" /></button>}
        {index < last && <button type="button" className="reader-turn reader-next" aria-label="Next page" onClick={() => navigate(index + 1)}><ChevronRight size={24} aria-hidden="true" /></button>}
        <header className="reader-hud reader-hud-top" data-visible={hud} inert={!hud}>
          <button type="button" aria-label="Exit Preview" onClick={onClose}><X size={20} aria-hidden="true" /></button>
          <div><strong>{project.title}</strong><small>{label}</small></div>
          {page && <button type="button" aria-label="Edit page" onClick={() => onEdit(page.id)}><Pencil size={17} aria-hidden="true" /></button>}
          <button type="button" aria-label="Export" onClick={() => { setReadAloud(false); setExportOpen(true); }}><Download size={18} aria-hidden="true" /></button>
        </header>
        <footer className="reader-hud reader-hud-bottom" data-visible={hud} inert={!hud}>
          <div className="reader-scrubber" aria-label="Jump to a page">
            {Array.from({ length: last + 1 }, (_, number) => (
              <button type="button" key={number} aria-current={number === index ? 'page' : undefined} aria-label={number === 0 ? 'Front cover' : number === last ? 'The End' : `Page ${number}`} onClick={() => navigate(number)}>
                {number === 0 ? 'Cover' : number === last ? 'End' : number}
              </button>
            ))}
          </div>
          {!!pages.length && <button type="button" aria-pressed={readAloud} onClick={() => void toggleReadAloud()}><Volume2 size={17} aria-hidden="true" /> {readAloud ? 'Stop' : 'Read aloud'}</button>}
        </footer>
        <p aria-live="polite" className="sr-only">{label}</p>
        {message && <p className="reader-message" role="status">{message}<button type="button" aria-label="Dismiss message" onClick={() => setMessage('')}><X size={16} aria-hidden="true" /></button></p>}
      </dialog>
      {exportOpen && (
        <LibraryDialog title="Export book" onClose={() => setExportOpen(false)}>
          {(dismiss) => (
            <div className="library-action-list">
              <LibraryAction icon={<Download size={18} />} disabled={isExporting} onClick={() => void downloadPdf()}>{isExporting ? 'Preparing PDF…' : 'Download PDF'}</LibraryAction>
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
