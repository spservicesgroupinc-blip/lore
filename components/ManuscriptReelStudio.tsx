import { useEffect, useRef, useState } from 'react';
import { Clipboard, CloudUpload, Download, Film, Loader2, Sparkles, X } from 'lucide-react';
import type { BookProject, CloudExportRecord, User } from '../types';
import { useModalDialog } from '../hooks/useModalDialog';
import { generateManuscriptReelPlan } from '../services/ai';
import { exportAnimatedMovieVideo, pickSupportedVideoMimeType } from '../services/bookVideoEngine';
import type { ExportVideoResult } from '../services/bookVideoEngine';
import { blobToBase64, CloudService } from '../services/cloud';
import { assembleReel, countReelAssets, prepareReelAssets, reelRenderSettings } from '../services/manuscriptReelProduction';
import type { ReelBeatAssets } from '../services/manuscriptReelProduction';
import { buildManuscriptReelContext, REEL_BEATS, REEL_CALLS_TO_ACTION, REEL_STYLE_NOTE_LIMIT } from '../services/manuscriptReel';
import type { ManuscriptReelPlan, ReelCallToAction } from '../services/manuscriptReel';
import { toDataUri } from '../services/kidsPresets';
import './manuscriptReelStudio.css';

interface Props {
  project: Pick<BookProject, 'id' | 'title' | 'outline' | 'chapters' | 'authorName' | 'audioVoice'>;
  user?: User;
  onExportSaved?: (record: CloudExportRecord) => void;
  onClose: () => void;
}

type Phase = 'planning' | 'assets' | 'rendering';
const phaseLabels: Record<Phase, string> = {
  planning: 'Finding the strongest hook in your manuscript…',
  assets: 'Creating the shots and voiceover…',
  rendering: 'Rendering your video. Keep this tab visible.',
};

const totalAssets = REEL_BEATS.length * 2;

export function ManuscriptReelStudio({ project, user, onExportSaved, onClose }: Props) {
  const dialog = useModalDialog();
  const canvas = useRef<HTMLCanvasElement>(null);
  const captionField = useRef<HTMLTextAreaElement>(null);
  const currentRun = useRef<AbortController | null>(null);
  const [action, setAction] = useState<ReelCallToAction>('discover');
  const [link, setLink] = useState('');
  const [styleNote, setStyleNote] = useState('');
  const [plan, setPlan] = useState<ManuscriptReelPlan>();
  const [assets, setAssets] = useState<ReelBeatAssets[]>([]);
  const [phase, setPhase] = useState<Phase>();
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<ExportVideoResult>();
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [saving, setSaving] = useState(false);

  const title = project.outline?.title?.trim() || project.title.trim() || 'Untitled book';
  const cover = project.outline?.coverImage;
  const assetCount = countReelAssets(assets);
  const caption = plan ? [plan.caption, link.trim()].filter(Boolean).join('\n\n') : '';
  const fileName = `${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80) || 'lore'}-reel.${result?.extension}`;

  useEffect(() => () => currentRun.current?.abort(), []);
  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url); }, [result]);

  async function createReel(useAvailableAssets = false) {
    if (currentRun.current || !canvas.current) return;
    const target = canvas.current;
    const controller = new AbortController();
    const { signal } = controller;
    currentRun.current = controller;
    setError('');
    setFeedback('');
    let audio: AudioContext | undefined;
    try {
      pickSupportedVideoMimeType();
      const Audio = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Audio || typeof target.captureStream !== 'function') throw new Error('This browser cannot render video. Open Lore in a current Chrome, Edge, or Safari browser.');
      // Unlock Web Audio on the click before waiting for the AI calls.
      audio = new Audio();
      if (audio.state === 'suspended') void audio.resume().catch(() => {});

      let script = plan;
      if (!script) {
        const context = buildManuscriptReelContext(project);
        if (!context.chapters.some(({ excerpt }) => /[\p{L}\p{N}]/u.test(excerpt))) {
          throw new Error('Write at least one chapter before creating a sales reel.');
        }
        if (link.trim()) {
          try {
            const url = new URL(link.trim());
            if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid book link.');
          } catch {
            throw new Error('Enter a valid HTTPS book link or leave the link blank.');
          }
        }
        setPhase('planning');
        script = await generateManuscriptReelPlan(context, action, styleNote.trim(), signal);
        signal.throwIfAborted();
        setPlan(script);
      }

      let available = assets;
      if (assetCount < totalAssets && !useAvailableAssets) {
        setPhase('assets');
        const prepared = await prepareReelAssets(script, assets, audio, signal, setAssets, project.audioVoice);
        available = prepared.assets;
        if (countReelAssets(available) < totalAssets) {
          setError(prepared.error || 'Some artwork or narration could not be generated.');
          return;
        }
      }

      setPhase('rendering');
      setProgress(0);
      const { scenes, images } = await assembleReel(script, available, cover);
      signal.throwIfAborted();
      const video = await exportAnimatedMovieVideo(target, scenes, images, reelRenderSettings(project, script, action), {
        signal, audioContext: audio, onProgress: ({ percent }) => setProgress(percent),
      });
      if (signal.aborted) URL.revokeObjectURL(video.url);
      else setResult(video);
    } catch (failure) {
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : 'Lore could not create the reel. Try again.');
    } finally {
      if (audio && audio.state !== 'closed') void audio.close().catch(() => {});
      if (currentRun.current === controller) {
        currentRun.current = null;
        setPhase(undefined);
      }
    }
  }

  function cancelReel() {
    const run = currentRun.current;
    currentRun.current = null;
    run?.abort();
    setPhase(undefined);
    setFeedback('Generation stopped. You can resume with the assets already created.');
  }

  async function saveToDrive() {
    if (!user || !result || saving) return;
    setSaving(true);
    setFeedback('');
    setError('');
    try {
      const record = await CloudService.saveExportFile(user, {
        fileName, mimeType: `video/${result.extension}`, base64Data: await blobToBase64(result.blob),
        category: 'video', projectId: project.id, projectTitle: title,
      });
      if (!record) throw new Error('Drive did not confirm the upload. Your download is still available.');
      onExportSaved?.(record);
      setFeedback('Saved to Google Drive.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The Drive upload failed. Try again or download the video.');
    } finally {
      setSaving(false);
    }
  }

  async function copyCaption() {
    try {
      await navigator.clipboard.writeText(caption);
      setFeedback('Caption copied.');
    } catch {
      captionField.current?.focus();
      captionField.current?.select();
      setFeedback('Use your device’s copy command to copy the selected caption.');
    }
  }

  return (
    <dialog ref={dialog} className="reel-studio" aria-labelledby="reel-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className="reel-studio-inner">
        <header className="reel-studio-header">
          <div><h2 id="reel-title">Sales reel</h2><p>{title}</p></div>
          <button type="button" className="lore-icon-button" onClick={onClose} aria-label="Close sales reel"><X size={22} aria-hidden="true" /></button>
        </header>

        <div className="reel-studio-content" data-preview={phase === 'rendering' || Boolean(result)}>
          <div className="reel-preview" aria-label="Vertical video preview">
            {result ? <video src={result.url} controls playsInline preload="metadata" aria-label="Finished manuscript sales reel" /> :
              phase !== 'rendering' && (
                <div className="reel-preview-placeholder">
                  {cover ? <img src={toDataUri(cover)} alt="" onError={event => { event.currentTarget.hidden = true; }} /> : <Film size={36} aria-hidden="true" />}
                  <span>9:16</span>
                </div>
              )}
            <canvas ref={canvas} hidden={phase !== 'rendering'} aria-hidden="true" />
          </div>

          <section className="reel-controls" aria-label="Reel production">
            {!plan && <p className="reel-intro">Turn your manuscript into a short vertical ad with a book-specific hook, cinematic artwork, narration, and a closing call to action.</p>}
            {!plan && <fieldset className="reel-options" disabled={Boolean(phase)}>
              <label>Call to action
                <select className="editor-input" value={action} onChange={event => setAction(event.target.value as ReelCallToAction)}>
                  {Object.entries(REEL_CALLS_TO_ACTION).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label>Book link for the caption <span>Optional</span>
                <input className="editor-input" type="url" autoComplete="url" maxLength={500} placeholder="https://" value={link} onChange={event => setLink(event.target.value)} />
              </label>
              <label>Reel style note <span>Optional</span>
                <textarea className="editor-input" rows={3} maxLength={REEL_STYLE_NOTE_LIMIT}
                  placeholder="e.g., A moody mystery trailer with cool colors, brisk cuts, and no music."
                  value={styleNote} onChange={event => setStyleNote(event.target.value)} />
              </label>
            </fieldset>}

            {phase && <div className="reel-progress">
              <p role="status"><Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />{phaseLabels[phase]}</p>
              {phase !== 'planning' && <progress aria-label={phase === 'assets' ? 'Assets prepared' : 'Video rendered'}
                value={phase === 'assets' ? assetCount : progress} max={phase === 'assets' ? totalAssets : 100} />}
            </div>}
            {error && <p role="alert" className="reel-error">{error}</p>}
            {feedback && <p role="status" className="reel-feedback">{feedback}</p>}

            {result ? <div className="reel-result">
              <div className="reel-action-row">
                <a className="library-primary" href={result.url} download={fileName}><Download size={17} aria-hidden="true" /> Download {result.extension.toUpperCase()}</a>
                {user && <button type="button" className="library-secondary" disabled={saving} onClick={() => void saveToDrive()}>
                  <CloudUpload size={17} aria-hidden="true" />{saving ? 'Saving…' : 'Save to Drive'}
                </button>}
              </div>
              <p className="reel-specs">{Math.round(result.durationSec)} seconds · Vertical 1080p</p>
            </div> : (
              <div className="reel-action-row">
                {phase ? <button type="button" className="library-secondary" onClick={cancelReel}>Cancel</button> : (
                  <button type="button" className="library-primary" onClick={() => void createReel()}>
                    <Sparkles size={17} aria-hidden="true" />
                    {plan ? assetCount < totalAssets ? 'Retry missing assets' : 'Render reel' : 'Generate sales reel'}
                  </button>
                )}
                {!phase && plan && assetCount < totalAssets && <button type="button" className="library-secondary" onClick={() => void createReel(true)}>Render with available assets</button>}
              </div>
            )}

            {plan && !phase && (
              <div className="reel-caption">
                <label htmlFor="manuscript-reel-caption">Post caption</label>
                <textarea ref={captionField} id="manuscript-reel-caption" className="editor-input" rows={4} value={caption} readOnly />
                <button type="button" className="library-secondary" onClick={() => void copyCaption()}><Clipboard size={16} aria-hidden="true" /> Copy caption</button>
              </div>
            )}
          </section>
        </div>
      </div>
    </dialog>
  );
}
