import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookProject, CloudExportRecord, User } from '../types';
import { blobToBase64, CloudService } from '../services/cloud';
import {
  buildMovieScenesFromProject,
  CAMERA_MOTION_OPTIONS,
  CameraMotionPreset,
  decodeSpeechBase64ToAudioBuffer,
  exportAnimatedMovieVideo,
  ExportVideoProgress,
  ExportVideoResult,
  formatTimeClock,
  getDefaultMusicMoodForProject,
  getDefaultParticleThemeForProject,
  getTotalMovieDurationSec,
  MovieRenderSettings,
  MovieScene,
  MUSIC_OPTIONS,
  MusicMood,
  PARTICLE_OPTIONS,
  ParticleTheme,
  preloadSceneImages,
  renderAnimatedMovieFrame,
  resolveTimelinePosition,
  sampleScenePalettes,
  SceneTransitionStyle,
  StorybookMusicEngine,
  TRANSITION_OPTIONS,
  VIDEO_ASPECT_SPECS,
  VideoAspectPreset,
} from '../services/bookVideoEngine';
import { generateSpeech } from '../services/ai';
import { toDataUri } from '../services/kidsPresets';
import { useModalDialog } from '../hooks/useModalDialog';
import { usePhoneLayout } from '../hooks/usePhoneLayout';
import { EditorOptions } from './EditorChrome';
import {
  CheckCircle2,
  Download,
  Film,
  Loader2,
  Mic,
  Music,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

interface CartoonMovieStudioProps {
  project: BookProject;
  user?: User;
  onExportSaved?: (record: CloudExportRecord) => void;
  onClose: () => void;
  onVoiceChange?: (voice: string) => void;
}

const VOICE_OPTIONS = [
  { id: 'Kore', label: 'Kore (Clear Storyteller)' },
  { id: 'Puck', label: 'Puck (Upbeat & Playful)' },
  { id: 'Charon', label: 'Charon (Warm & Gentle)' },
  { id: 'Zephyr', label: 'Zephyr (Bright & Airy)' },
  { id: 'Aoede', label: 'Aoede (Soft Lullaby)' },
  { id: 'Fenrir', label: 'Fenrir (Deep Narrator)' },
];

const LEGACY_VOICE_MAP: Record<string, string> = {
  nova: 'Kore',
  echo: 'Puck',
  onyx: 'Fenrir',
  fable: 'Charon',
  shimmer: 'Zephyr',
  alloy: 'Aoede',
};

function resolveVoice(voice?: string): string {
  if (!voice) return 'Kore';
  return LEGACY_VOICE_MAP[voice] || voice;
}

// Persistent session cache so reopening the movie studio reuses generated speech clips
const narrationAudioCache = new Map<string, AudioBuffer>();

export const CartoonMovieStudio: React.FC<CartoonMovieStudioProps> = ({
  project,
  user,
  onExportSaved,
  onClose,
  onVoiceChange,
}) => {
  const dialogRef = useModalDialog();
  const phone = usePhoneLayout();

  const [initialScenes] = useState(() => buildMovieScenesFromProject(project));
  const [scenes, setScenes] = useState<MovieScene[]>(initialScenes);
  const [selectedSceneIndex, setSelectedSceneIndex] = useState(0);
  const [aspect, setAspect] = useState<VideoAspectPreset>(
    project.bookType === 'childrens' && project.childrensConfig?.trimSize === '8.5x8.5'
      ? '1:1'
      : '16:9'
  );
  const [transition, setTransition] = useState<SceneTransitionStyle>('iris');
  const [particles, setParticles] = useState<ParticleTheme>(() =>
    getDefaultParticleThemeForProject(project)
  );
  const [musicMood, setMusicMood] = useState<MusicMood>(() =>
    getDefaultMusicMoodForProject(project)
  );
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [voice, setVoice] = useState<string>(() => resolveVoice(project.audioVoice));
  const voiceRef = useRef(voice);
  const customDurationIds = useRef(new Set<string>());
  const [muted, setMuted] = useState(false);

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [isAssetsLoading, setIsAssetsLoading] = useState(true);

  // Voice generation state
  const [isVoicingAll, setIsVoicingAll] = useState(false);
  const [voicingSceneId, setVoicingSceneId] = useState<string | null>(null);
  const [voiceProgress, setVoiceProgress] = useState<{ done: number; total: number } | null>(null);

  // Export state
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportVideoProgress | null>(null);
  const [exportedVideo, setExportedVideo] = useState<ExportVideoResult | null>(null);
  const [showRenderedPlayer, setShowRenderedPlayer] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    text: string;
    tone: 'info' | 'error' | 'success';
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const scenesRef = useRef<MovieScene[]>(scenes);
  scenesRef.current = scenes;

  const settings: MovieRenderSettings = useMemo(
    () => ({
      aspect,
      transition,
      particles,
      musicMood,
      showSubtitles,
      fontFamily: project.childrensConfig?.typography?.fontFamily || 'storybook-serif',
      title: (project.outline?.title || project.title || 'Untitled Story').trim(),
      authorName: (project.authorName || '').trim(),
    }),
    [aspect, transition, particles, musicMood, showSubtitles, project]
  );
  const settingsRef = useRef<MovieRenderSettings>(settings);
  settingsRef.current = settings;

  const playheadRef = useRef(playheadSec);
  playheadRef.current = playheadSec;

  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const previewRafRef = useRef<number | null>(null);
  const previewAudioCtxRef = useRef<AudioContext | null>(null);
  const previewVoiceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const previewMusicRef = useRef<StorybookMusicEngine | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const cancelVoiceRef = useRef(false);

  const totalDurationSec = useMemo(
    () => getTotalMovieDurationSec(scenes),
    [scenes]
  );

  const voicedCount = useMemo(
    () => scenes.filter((s) => Boolean(s.audioBuffer)).length,
    [scenes]
  );

  const safeSceneIdx = Math.min(selectedSceneIndex, Math.max(0, scenes.length - 1));
  const activeScene = scenes[safeSceneIdx];

  const notify = (text: string, tone: 'info' | 'error' | 'success' = 'info') => {
    setStatusMessage({ text, tone });
  };

  // Preload artwork images, sample edge palettes, and re-attach any cached narration audio
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      setIsAssetsLoading(true);
      const [imgMap, palettes] = await Promise.all([
        preloadSceneImages(initialScenes),
        sampleScenePalettes(initialScenes),
      ]);
      if (cancelled) return;
      imagesRef.current = imgMap;

      setScenes((latest) => latest.map((scene) => {
        const cacheKey = `${voiceRef.current}::${scene.text.trim()}`;
        const cachedAudio = narrationAudioCache.get(cacheKey);
        return {
          ...scene,
          palette: palettes[scene.id] || scene.palette,
          audioBuffer: cachedAudio || scene.audioBuffer,
          audioVoiceKey: cachedAudio ? cacheKey : scene.audioVoiceKey,
          durationSec: cachedAudio && !customDurationIds.current.has(scene.id)
            ? Number(Math.max(2.6, cachedAudio.duration + 0.85).toFixed(1))
            : scene.durationSec,
        };
      }));

      setIsAssetsLoading(false);
    };
    void init().catch(() => {
      if (!cancelled) setIsAssetsLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [initialScenes]);

  // Clean up audio, RAF, and exported blob URLs on unmount
  useEffect(() => {
    return () => {
      stopPreviewPlayback();
      cancelVoiceRef.current = true;
      exportAbortRef.current?.abort();
      if (exportedVideo?.url) {
        URL.revokeObjectURL(exportedVideo.url);
      }
    };
  }, []);

  // Revoke old exported video URL when replaced
  useEffect(() => {
    return () => {
      if (exportedVideo?.url) {
        URL.revokeObjectURL(exportedVideo.url);
      }
    };
  }, [exportedVideo]);

  // Render static preview frame whenever playhead, aspect, scenes, or visual settings change while paused
  useEffect(() => {
    if (isPlaying || isExporting || isAssetsLoading) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const spec = VIDEO_ASPECT_SPECS[aspect];
    if (canvas.width !== spec.width || canvas.height !== spec.height) {
      canvas.width = spec.width;
      canvas.height = spec.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pos = renderAnimatedMovieFrame(
      ctx,
      scenes,
      imagesRef.current,
      settings,
      playheadSec
    );
    if (pos.sceneIndex !== selectedSceneIndex) {
      setSelectedSceneIndex(pos.sceneIndex);
    }
  }, [aspect, scenes, settings, playheadSec, isPlaying, isExporting, isAssetsLoading]);

  const getAudioContext = async (): Promise<AudioContext> => {
    let ctx = previewAudioCtxRef.current;
    if (!ctx || ctx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      ctx = new AudioCtx();
      previewAudioCtxRef.current = ctx;
    }
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx;
  };

  const stopPreviewAudio = () => {
    if (previewVoiceNodeRef.current) {
      try {
        previewVoiceNodeRef.current.onended = null;
        previewVoiceNodeRef.current.stop();
      } catch {
        // Ignore
      }
      previewVoiceNodeRef.current = null;
    }
    if (previewMusicRef.current) {
      previewMusicRef.current.stop();
      previewMusicRef.current = null;
    }
  };

  const stopPreviewPlayback = () => {
    if (previewRafRef.current !== null) {
      cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = null;
    }
    stopPreviewAudio();
    setIsPlaying(false);
  };

  const startPreviewPlayback = async (fromSec?: number) => {
    if (isExporting || scenesRef.current.length === 0) return;
    setShowRenderedPlayer(false);

    const total = getTotalMovieDurationSec(scenesRef.current);
    const startSec =
      typeof fromSec === 'number'
        ? Math.max(0, Math.min(total, fromSec))
        : playheadRef.current >= total - 0.1
          ? 0
          : playheadRef.current;

    stopPreviewPlayback();

    const canvas = canvasRef.current;
    if (!canvas) return;
    const spec = VIDEO_ASPECT_SPECS[settingsRef.current.aspect];
    canvas.width = spec.width;
    canvas.height = spec.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let audioCtx: AudioContext | null = null;
    if (!mutedRef.current) {
      try {
        audioCtx = await getAudioContext();
        if (settingsRef.current.musicMood !== 'none') {
          const music = new StorybookMusicEngine(
            audioCtx,
            audioCtx.destination,
            settingsRef.current.musicMood
          );
          music.start();
          previewMusicRef.current = music;
        }
      } catch {
        audioCtx = null;
      }
    }

    setIsPlaying(true);
    isPlayingRef.current = true;
    setPlayheadSec(startSec);
    playheadRef.current = startSec;

    const wallStart = performance.now();
    let lastSceneIdx = -1;

    const playSceneVoice = (scene: MovieScene, offsetSec: number) => {
      if (!audioCtx || mutedRef.current || !scene.audioBuffer) {
        previewMusicRef.current?.setDucked(false);
        return;
      }
      if (previewVoiceNodeRef.current) {
        try {
          previewVoiceNodeRef.current.onended = null;
          previewVoiceNodeRef.current.stop();
        } catch {
          // Ignore
        }
      }
      const clipOffset = Math.max(0, offsetSec - 0.15);
      if (clipOffset >= scene.audioBuffer.duration - 0.05) {
        previewMusicRef.current?.setDucked(false);
        return;
      }
      previewMusicRef.current?.setDucked(true);
      const src = audioCtx.createBufferSource();
      src.buffer = scene.audioBuffer;
      src.connect(audioCtx.destination);
      src.onended = () => {
        if (previewVoiceNodeRef.current === src) {
          previewVoiceNodeRef.current = null;
        }
        previewMusicRef.current?.setDucked(false);
      };
      previewVoiceNodeRef.current = src;
      src.start(audioCtx.currentTime + (offsetSec < 0.15 ? 0.15 - offsetSec : 0), clipOffset);
    };

    const loop = () => {
      if (!isPlayingRef.current) return;
      const elapsed = (performance.now() - wallStart) / 1000;
      const currentSec = startSec + elapsed;
      const curTotal = getTotalMovieDurationSec(scenesRef.current);

      if (currentSec >= curTotal) {
        renderAnimatedMovieFrame(
          ctx,
          scenesRef.current,
          imagesRef.current,
          settingsRef.current,
          curTotal
        );
        setPlayheadSec(curTotal);
        stopPreviewPlayback();
        return;
      }

      const pos = renderAnimatedMovieFrame(
        ctx,
        scenesRef.current,
        imagesRef.current,
        settingsRef.current,
        currentSec
      );

      if (pos.sceneIndex !== lastSceneIdx) {
        lastSceneIdx = pos.sceneIndex;
        setSelectedSceneIndex(pos.sceneIndex);
        playSceneVoice(scenesRef.current[pos.sceneIndex], pos.localTimeSec);
      }

      setPlayheadSec(currentSec);
      playheadRef.current = currentSec;
      previewRafRef.current = requestAnimationFrame(loop);
    };

    previewRafRef.current = requestAnimationFrame(loop);
  };

  const handleTogglePlay = () => {
    if (isPlaying) {
      stopPreviewPlayback();
    } else {
      startPreviewPlayback();
    }
  };

  const jumpToScene = (index: number) => {
    const clamped = Math.max(0, Math.min(scenes.length - 1, index));
    let startSec = 0;
    for (let i = 0; i < clamped; i++) {
      startSec += Math.max(1.5, scenes[i].durationSec);
    }
    setSelectedSceneIndex(clamped);
    // Offset slightly past transition so user immediately sees the full scene cleanly
    const previewTarget = clamped > 0 ? startSec + 0.7 : 0.4;
    if (isPlaying) {
      startPreviewPlayback(startSec);
    } else {
      setPlayheadSec(previewTarget);
    }
  };

  const updateScene = (sceneId: string, updates: Partial<MovieScene>) => {
    setScenes((prev) =>
      prev.map((s) => (s.id === sceneId ? { ...s, ...updates } : s))
    );
  };

  const generateVoiceForScene = async (
    scene: MovieScene,
    selectedVoice: string
  ): Promise<boolean> => {
    const trimmed = scene.text.trim();
    if (!trimmed) return false;

    const cacheKey = `${selectedVoice}::${trimmed}`;
    const audioCtx = await getAudioContext();
    const attachNarration = (buffer: AudioBuffer) => {
      setScenes((latest) => latest.map((current) => {
        if (current.id !== scene.id || current.text.trim() !== trimmed || voiceRef.current !== selectedVoice) {
          return current;
        }
        return {
          ...current,
          audioBuffer: buffer,
          audioVoiceKey: cacheKey,
          durationSec: customDurationIds.current.has(current.id)
            ? current.durationSec
            : Number(Math.max(2.6, buffer.duration + 0.85).toFixed(1)),
        };
      }));
    };

    const cached = narrationAudioCache.get(cacheKey);
    if (cached) {
      attachNarration(cached);
      return true;
    }

    setVoicingSceneId(scene.id);
    try {
      const base64 = await generateSpeech(trimmed.slice(0, 3800), selectedVoice);
      if (!base64) throw new Error('Voice synthesis returned empty audio.');
      const buffer = await decodeSpeechBase64ToAudioBuffer(base64, audioCtx, 24000);
      narrationAudioCache.set(cacheKey, buffer);
      attachNarration(buffer);
      return true;
    } finally {
      setVoicingSceneId(null);
    }
  };

  const handleGenerateAllVoices = async () => {
    if (isVoicingAll || isExporting) return;
    stopPreviewPlayback();
    cancelVoiceRef.current = false;
    setIsVoicingAll(true);
    setStatusMessage(null);

    const targets = scenesRef.current.filter((s) => s.text.trim().length > 0);
    setVoiceProgress({ done: 0, total: targets.length });

    let completed = 0;
    try {
      for (const scene of targets) {
        if (cancelVoiceRef.current) break;
        const latest = scenesRef.current.find((s) => s.id === scene.id) || scene;
        const cacheKey = `${voice}::${latest.text.trim()}`;
        if (latest.audioBuffer && latest.audioVoiceKey === cacheKey) {
          completed += 1;
          setVoiceProgress({ done: completed, total: targets.length });
          continue;
        }
        await generateVoiceForScene(latest, voice);
        completed += 1;
        setVoiceProgress({ done: completed, total: targets.length });
      }
      if (!cancelVoiceRef.current) {
        notify(`Narrated ${completed} scenes with ${voice}.`, 'success');
      } else {
        notify(`Paused narration after ${completed} scene(s).`, 'info');
      }
    } catch (err: any) {
      notify(err?.message || 'Could not generate voice narration.', 'error');
    } finally {
      setIsVoicingAll(false);
      setVoiceProgress(null);
    }
  };

  const handleGenerateSingleVoice = async () => {
    if (!activeScene || isVoicingAll || voicingSceneId || isExporting) return;
    stopPreviewPlayback();
    setStatusMessage(null);
    try {
      await generateVoiceForScene(activeScene, voice);
      notify(`Voiceover ready for ${activeScene.label}.`, 'success');
    } catch (err: any) {
      notify(err?.message || 'Voiceover generation failed.', 'error');
    }
  };

  const triggerVideoDownload = (result: ExportVideoResult) => {
    const safeSlug = (settings.title || 'animated-book')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50);
    const a = document.createElement('a');
    a.href = result.url;
    a.download = `${safeSlug || 'lore-book'}-cartoon.${result.extension}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleExportMovie = async () => {
    if (isExporting || isVoicingAll || !canvasRef.current) return;
    stopPreviewPlayback();
    setShowRenderedPlayer(false);
    setStatusMessage(null);
    setIsExporting(true);
    setExportProgress({
      elapsedSec: 0,
      totalSec: totalDurationSec,
      sceneIndex: 0,
      sceneCount: scenes.length,
      percent: 0,
    });

    const controller = new AbortController();
    exportAbortRef.current = controller;

    try {
      const result = await exportAnimatedMovieVideo(
        canvasRef.current,
        scenesRef.current,
        imagesRef.current,
        settingsRef.current,
        {
          signal: controller.signal,
          monitorSpeakers: !mutedRef.current,
          onProgress: (prog) => {
            setExportProgress(prog);
            setPlayheadSec(prog.elapsedSec);
            setSelectedSceneIndex(prog.sceneIndex);
          },
        }
      );

      setExportedVideo(result);
      setShowRenderedPlayer(true);
      triggerVideoDownload(result);

      if (user) {
        notify(
          `Cartoon movie downloaded (${result.extension.toUpperCase()} · ${formatTimeClock(result.durationSec)}) — backing up to Google Drive...`,
          'info'
        );
        try {
          const safeSlug = (settingsRef.current.title || 'animated-book')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 50);
          const videoFileName = `${safeSlug || 'lore-book'}-cartoon.${result.extension}`;
          const base64Data = await blobToBase64(result.blob);
          const rawMime = (result.mimeType || '').split(';')[0].trim().toLowerCase();
          const cleanMime =
            rawMime === 'video/mp4' || rawMime === 'video/webm'
              ? rawMime
              : result.extension === 'mp4'
                ? 'video/mp4'
                : 'video/webm';
          const driveRecord = await CloudService.saveExportFile(user, {
            fileName: videoFileName,
            mimeType: cleanMime,
            base64Data,
            category: 'video',
            projectId: project.id,
            projectTitle: settingsRef.current.title,
          });
          if (driveRecord) {
            onExportSaved?.(driveRecord);
            notify(
              `Cartoon movie exported & backed up to Google Drive (${result.extension.toUpperCase()} · ${formatTimeClock(result.durationSec)})!`,
              'success'
            );
          } else {
            notify(
              `Cartoon movie exported (${result.extension.toUpperCase()} · ${formatTimeClock(result.durationSec)})!`,
              'success'
            );
          }
        } catch (cloudErr) {
          console.warn('Video Drive backup skipped:', cloudErr);
          notify(
            `Cartoon movie exported (${result.extension.toUpperCase()} · ${formatTimeClock(result.durationSec)})!`,
            'success'
          );
        }
      } else {
        notify(
          `Cartoon movie exported (${result.extension.toUpperCase()} · ${formatTimeClock(result.durationSec)})!`,
          'success'
        );
      }
    } catch (err: any) {
      if (!controller.signal.aborted) {
        notify(err?.message || 'Video export failed.', 'error');
      } else {
        notify('Video rendering cancelled.', 'info');
      }
    } finally {
      exportAbortRef.current = null;
      setIsExporting(false);
      setExportProgress(null);
    }
  };

  const handleVoiceSelect = (nextVoice: string) => {
    voiceRef.current = nextVoice;
    setVoice(nextVoice);
    if (onVoiceChange) onVoiceChange(nextVoice);
    // Re-attach any cached buffers for the newly selected voice
    setScenes((prev) =>
      prev.map((scene) => {
        const key = `${nextVoice}::${scene.text.trim()}`;
        const cached = narrationAudioCache.get(key);
        if (cached) {
          return {
            ...scene,
            audioBuffer: cached,
            audioVoiceKey: key,
            durationSec: customDurationIds.current.has(scene.id)
              ? scene.durationSec
              : Number(Math.max(2.6, cached.duration + 0.85).toFixed(1)),
          };
        }
        return {
          ...scene,
          audioBuffer: undefined,
          audioVoiceKey: undefined,
        };
      })
    );
  };

  const currentPos = useMemo(
    () => resolveTimelinePosition(scenes, playheadSec),
    [scenes, playheadSec]
  );

  const spec = VIDEO_ASPECT_SPECS[aspect];
  const sceneStrip = (
    <div className="movie-scene-strip px-4 pt-2 pb-safe border-t border-slate-200 bg-slate-50 shrink-0">
      <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
        {scenes.map((scene, idx) => {
          const isSelected = idx === safeSceneIdx;
          return (
            <button
              key={scene.id}
              type="button"
              disabled={isExporting}
              onClick={() => jumpToScene(idx)}
              aria-current={isSelected ? 'true' : undefined}
              className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl border text-left transition-all shrink-0 w-44 ${
                isSelected
                  ? 'bg-white border-blue-500 ring-1 ring-blue-500/20 shadow-xs'
                  : 'bg-white/70 border-slate-200 hover:bg-white hover:border-slate-300'
              }`}
            >
              <div className="w-11 h-11 rounded-lg overflow-hidden bg-slate-200 shrink-0 flex items-center justify-center">
                {scene.imageBase64 ? (
                  <img
                    src={toDataUri(scene.imageBase64)}
                    alt={scene.label}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Film size={15} className="text-slate-400" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div
                  className={`text-xs font-semibold truncate ${
                    isSelected ? 'text-blue-900' : 'text-slate-800'
                  }`}
                >
                  {scene.label}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums mt-0.5 flex items-center gap-1">
                  <span>{scene.durationSec.toFixed(1)}s</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {voicingSceneId === scene.id
                      ? 'Voicing...'
                      : scene.audioBuffer
                        ? 'Voiced'
                        : 'Silent'}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <dialog
      ref={dialogRef}
      className="movie-studio-dialog fixed inset-0 m-auto h-[100dvh] max-h-[100dvh] w-full max-w-none overflow-hidden bg-transparent p-0 backdrop:bg-slate-950/80 sm:h-[92dvh] sm:w-[calc(100%_-_2rem)] sm:max-w-[1380px]"
      aria-label="Animated Cartoon Movie Studio"
      onCancel={(event) => {
        event.preventDefault();
        if (!isExporting) onClose();
      }}
    >
      <div className="movie-studio-layout bg-white w-full h-full sm:h-[92dvh] sm:max-w-[1380px] sm:rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Top Studio Bar */}
        <div className="px-3 sm:px-6 pb-2 pt-safe border-b border-slate-200 flex flex-wrap items-start justify-between gap-x-3 gap-y-1 shrink-0 bg-white">
          <div className="flex flex-1 items-start gap-2 min-w-0 pt-2">
            <div className="w-9 h-9 rounded-lg bg-rose-100 text-rose-700 hidden sm:flex items-center justify-center shrink-0">
              <Film size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-base sm:text-lg text-slate-900">
                Cartoon Movie Studio
              </h2>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 tabular-nums">
                <span className="w-full sm:w-auto max-w-full sm:max-w-[340px] break-words">
                  {settings.title}
                </span>
                <span className="hidden sm:inline" aria-hidden="true">·</span>
                <span>{scenes.length} scenes</span>
                <span aria-hidden="true">·</span>
                <span>{formatTimeClock(totalDurationSec)}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {voicedCount}/{scenes.length} narrated
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0 pt-1">
            {exportedVideo && !isExporting && (
              <button
                type="button"
                onClick={() => triggerVideoDownload(exportedVideo)}
                className="min-h-11 min-w-11 justify-center px-2 sm:px-3.5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <Download size={16} aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Download .{exportedVideo.extension}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (isExporting) {
                  exportAbortRef.current?.abort();
                } else {
                  stopPreviewPlayback();
                  onClose();
                }
              }}
              className="inline-grid size-11 place-items-center rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
              aria-label={isExporting ? 'Cancel video export' : 'Close Cartoon Movie Studio'}
              autoFocus
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Status Feedback Banner */}
        {statusMessage && (
          <div
            role={statusMessage.tone === 'error' ? 'alert' : 'status'}
            className={`px-6 py-2.5 text-xs font-medium flex items-center justify-between gap-3 border-b shrink-0 ${
              statusMessage.tone === 'error'
                ? 'bg-red-50 text-red-800 border-red-200'
                : statusMessage.tone === 'success'
                  ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                  : 'bg-slate-50 text-slate-700 border-slate-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {statusMessage.tone === 'success' && (
                <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
              )}
              <span className="min-w-0 break-words">{statusMessage.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="text-current opacity-60 hover:opacity-100 shrink-0"
              aria-label="Dismiss message"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* Main 2-Column Workspace: Cinema Preview Stage (Left) + Director Controls (Right) */}
        <div className="movie-studio-workspace flex-1 flex flex-col lg:flex-row min-h-0 overflow-y-auto lg:overflow-hidden">
          {/* Left Cinema Viewport & Transport */}
          <div className="movie-playback flex-1 flex flex-col min-w-0 bg-slate-950 text-white min-h-[300px]">
            {/* Canvas / Rendered Video Stage */}
            <div className="flex-1 relative flex items-center justify-center p-4 sm:p-6 overflow-hidden">
              {isAssetsLoading ? (
                <div className="flex flex-col items-center gap-3 text-slate-300">
                  <Loader2 size={32} className="animate-spin text-blue-400" />
                  <span className="text-xs font-medium">
                    Preparing storybook artwork and color blends...
                  </span>
                </div>
              ) : (
                <div
                  className="relative flex items-center justify-center max-w-full max-h-full shadow-2xl rounded-xl overflow-hidden bg-slate-900 ring-1 ring-white/10"
                  style={{
                    aspectRatio: `${spec.width} / ${spec.height}`,
                    height: aspect === '9:16' ? '100%' : 'auto',
                    width: aspect === '9:16' ? 'auto' : '100%',
                    maxHeight: '100%',
                    maxWidth: aspect === '9:16' ? '420px' : '100%',
                  }}
                >
                  <canvas
                    ref={canvasRef}
                    width={spec.width}
                    height={spec.height}
                    className={`w-full h-full object-contain block ${
                      showRenderedPlayer && exportedVideo ? 'hidden' : ''
                    }`}
                  />

                  {showRenderedPlayer && exportedVideo && (
                    <video
                      src={exportedVideo.url}
                      controls
                      autoPlay
                      className="w-full h-full object-contain bg-black"
                    />
                  )}

                  {/* Active Export Overlay Banner (non-blocking top bar so user watches their cartoon render live!) */}
                  {isExporting && exportProgress && (
                    <div className="absolute top-3 inset-x-3 bg-slate-950/85 backdrop-blur-md border border-white/15 rounded-xl px-4 py-2.5 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Loader2 size={16} className="animate-spin text-blue-400 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            Rendering Video · Scene {exportProgress.sceneIndex + 1} of{' '}
                            {exportProgress.sceneCount}
                          </div>
                          <div className="text-[11px] text-slate-300 tabular-nums">
                            {formatTimeClock(exportProgress.elapsedSec)} /{' '}
                            {formatTimeClock(exportProgress.totalSec)} · {exportProgress.percent}%
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => exportAbortRef.current?.abort()}
                        className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Switch between Live Stage and Rendered Video Player */}
              {exportedVideo && !isExporting && (
                <div className="absolute top-3 right-4 flex items-center gap-1 p-1 rounded-lg bg-slate-900/90 border border-white/15 text-xs">
                  <button
                    type="button"
                    onClick={() => setShowRenderedPlayer(false)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                      !showRenderedPlayer
                        ? 'bg-white text-slate-900'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Live Editor
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowRenderedPlayer(true)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                      showRenderedPlayer
                        ? 'bg-white text-slate-900'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Rendered Video
                  </button>
                </div>
              )}
            </div>

            {/* Playback Transport & Scrubber Bar */}
            <div className="movie-transport px-4 sm:px-6 py-3 bg-slate-900 border-t border-white/10 space-y-2.5 shrink-0">
              {/* Timeline Scrubber */}
              <div className="flex items-center gap-3">
                <span className="text-[11px] font-mono tabular-nums text-slate-300 w-10 shrink-0">
                  {formatTimeClock(playheadSec)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.1, totalDurationSec)}
                  step={0.05}
                  value={Math.min(playheadSec, totalDurationSec)}
                  disabled={isExporting || isAssetsLoading}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (isPlaying) {
                      startPreviewPlayback(next);
                    } else {
                      setShowRenderedPlayer(false);
                      setPlayheadSec(next);
                    }
                  }}
                  aria-label="Video timeline scrubber"
                  className="flex-1 min-w-0 accent-blue-500 cursor-pointer"
                />
                <span className="text-[11px] font-mono tabular-nums text-slate-400 w-10 text-right shrink-0">
                  {formatTimeClock(totalDurationSec)}
                </span>
              </div>

              {/* Transport Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => jumpToScene(Math.max(0, safeSceneIdx - 1))}
                    disabled={isExporting || safeSceneIdx === 0}
                    className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 disabled:opacity-30 transition-colors"
                    title="Previous Scene"
                    aria-label="Previous Scene"
                  >
                    <SkipBack size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    disabled={isExporting || isAssetsLoading}
                    className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-45 whitespace-nowrap shrink-0"
                  >
                    {isPlaying ? (
                      <>
                        <Pause size={14} fill="currentColor" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play size={14} fill="currentColor" />
                        Preview Movie
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => jumpToScene(Math.min(scenes.length - 1, safeSceneIdx + 1))}
                    disabled={isExporting || safeSceneIdx >= scenes.length - 1}
                    className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 disabled:opacity-30 transition-colors"
                    title="Next Scene"
                    aria-label="Next Scene"
                  >
                    <SkipForward size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopPreviewPlayback();
                      setShowRenderedPlayer(false);
                      setPlayheadSec(0);
                      setSelectedSceneIndex(0);
                    }}
                    disabled={isExporting}
                    className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 disabled:opacity-30 transition-colors"
                    title="Restart from Beginning"
                    aria-label="Restart from Beginning"
                  >
                    <RotateCcw size={15} />
                  </button>
                </div>

                <div className="flex items-center gap-3 text-xs text-slate-300">
                  <span className="hidden sm:inline text-slate-400">
                    {scenes[currentPos.sceneIndex]?.label || ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const nextMuted = !muted;
                      setMuted(nextMuted);
                      mutedRef.current = nextMuted;
                      if (nextMuted) stopPreviewAudio();
                    }}
                    className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
                    title={muted ? 'Unmute Preview' : 'Mute Preview'}
                    aria-label={muted ? 'Unmute Preview' : 'Mute Preview'}
                  >
                    {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {phone && sceneStrip}

          {/* Right Director Controls Panel */}
          <aside className="w-full lg:w-[360px] xl:w-[390px] bg-white border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col shrink-0">
            <div className="flex-1 min-h-0 lg:overflow-y-auto scroll-touch p-5 space-y-6 pb-safe">
              {/* 1. Video Format */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-semibold text-slate-900">
                    Video format
                  </label>
                  <span className="text-[11px] text-slate-500">
                    {VIDEO_ASPECT_SPECS[aspect].hint}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                  {(Object.keys(VIDEO_ASPECT_SPECS) as VideoAspectPreset[]).map((key) => {
                    const item = VIDEO_ASPECT_SPECS[key];
                    const active = aspect === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={isExporting}
                        onClick={() => setAspect(key)}
                        className={`px-2 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {item.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              <EditorOptions title="Narration" group="movie-settings">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="movie-voice-select"
                    className="text-xs font-semibold text-slate-900 flex items-center gap-1.5"
                  >
                    <Mic size={14} className="text-blue-600" />
                    Narrator Voice
                  </label>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {voicedCount}/{scenes.length} ready
                  </span>
                </div>

                <select
                  id="movie-voice-select"
                  value={voice}
                  disabled={isVoicingAll || isExporting}
                  onChange={(e) => handleVoiceSelect(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                >
                  {VOICE_OPTIONS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-2">
                  {isVoicingAll ? (
                    <button
                      type="button"
                      onClick={() => {
                        cancelVoiceRef.current = true;
                      }}
                      className="flex-1 px-3 py-2 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Square size={12} fill="currentColor" />
                      Stop ({voiceProgress?.done ?? 0}/{voiceProgress?.total ?? 0})
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleGenerateAllVoices}
                      disabled={isExporting || Boolean(voicingSceneId)}
                      className="flex-1 px-3 py-2 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 whitespace-nowrap"
                    >
                      <Sparkles size={13} />
                      {voicedCount === scenes.length
                        ? 'All Scenes Voiced'
                        : 'Narrate All Scenes'}
                    </button>
                  )}
                </div>
              </div>
              </EditorOptions>

              <EditorOptions title="Music and motion" group="movie-settings">
              <div className="space-y-3.5">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="movie-music-select"
                      className="text-xs font-semibold text-slate-900 flex items-center gap-1.5"
                    >
                      <Music size={13} className="text-slate-500" />
                      Music Bed
                    </label>
                    <select
                      id="movie-music-select"
                      value={musicMood}
                      disabled={isExporting}
                      onChange={(e) => setMusicMood(e.target.value as MusicMood)}
                      className="w-full px-2.5 py-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/30"
                    >
                      {MUSIC_OPTIONS.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="movie-transition-select"
                      className="text-xs font-semibold text-slate-900"
                    >
                      Scene Transition
                    </label>
                    <select
                      id="movie-transition-select"
                      value={transition}
                      disabled={isExporting}
                      onChange={(e) =>
                        setTransition(e.target.value as SceneTransitionStyle)
                      }
                      className="w-full px-2.5 py-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/30"
                    >
                      {TRANSITION_OPTIONS.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 items-end">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="movie-particles-select"
                      className="text-xs font-semibold text-slate-900"
                    >
                      Cartoon Atmosphere
                    </label>
                    <select
                      id="movie-particles-select"
                      value={particles}
                      disabled={isExporting}
                      onChange={(e) => setParticles(e.target.value as ParticleTheme)}
                      className="w-full px-2.5 py-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/30"
                    >
                      {PARTICLE_OPTIONS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer select-none">
                    <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                      <Subtitles size={14} className="text-slate-500" />
                      Subtitles
                    </span>
                    <input
                      type="checkbox"
                      checked={showSubtitles}
                      disabled={isExporting}
                      onChange={(e) => setShowSubtitles(e.target.checked)}
                      className="rounded accent-blue-600"
                    />
                  </label>
                </div>
              </div>
              </EditorOptions>

              {activeScene && (
                <EditorOptions title="Edit selected scene" summary={activeScene.label} group="movie-settings">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-900">
                      Scene Settings · {activeScene.label}
                    </h3>
                    {activeScene.text.trim() && (
                      <button
                        type="button"
                        onClick={handleGenerateSingleVoice}
                        disabled={
                          isExporting ||
                          isVoicingAll ||
                          voicingSceneId === activeScene.id
                        }
                        className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 flex items-center gap-1 disabled:opacity-45 whitespace-nowrap"
                      >
                        {voicingSceneId === activeScene.id ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <Mic size={12} />
                        )}
                        {activeScene.audioBuffer ? 'Re-voice' : 'Voice Scene'}
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-slate-500">
                        Camera Motion
                      </label>
                      <select
                        aria-label="Camera motion"
                        value={activeScene.motion}
                        disabled={isExporting}
                        onChange={(e) =>
                          updateScene(activeScene.id, {
                            motion: e.target.value as CameraMotionPreset,
                          })
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg outline-none"
                      >
                        {CAMERA_MOTION_OPTIONS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-slate-500 tabular-nums">
                        Duration ({activeScene.durationSec.toFixed(1)}s)
                      </label>
                      <input
                        type="range"
                        aria-label="Scene duration"
                        min={2}
                        max={16}
                        step={0.5}
                        value={activeScene.durationSec}
                        disabled={isExporting}
                        onChange={(e) => {
                          customDurationIds.current.add(activeScene.id);
                          updateScene(activeScene.id, {
                            durationSec: Number(e.target.value),
                          });
                        }}
                        className="w-full accent-blue-600 mt-1.5"
                      />
                    </div>
                  </div>

                  {activeScene.kind === 'page' && (
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-slate-500">
                        Narration &amp; Read-Along Caption
                      </label>
                      <textarea
                        aria-label="Scene narration and caption"
                        rows={3}
                        value={activeScene.text}
                        disabled={isExporting}
                        onChange={(e) =>
                          updateScene(activeScene.id, {
                            text: e.target.value,
                            audioBuffer: undefined,
                            audioVoiceKey: undefined,
                          })
                        }
                        className="w-full px-3 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:bg-white focus:border-blue-400 resize-none leading-relaxed"
                      />
                    </div>
                  )}
                </div>
                </EditorOptions>
              )}
            </div>

          </aside>
        </div>

        <div className="movie-studio-export shrink-0 border-t border-slate-200 bg-white px-4 py-2 sm:flex sm:justify-end">
          <button
            type="button"
            onClick={handleExportMovie}
            disabled={isExporting || isVoicingAll || isAssetsLoading || scenes.length === 0}
            className="min-h-11 w-full px-4 py-2.5 sm:w-auto rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-45 whitespace-nowrap"
          >
            {isExporting ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Rendering Movie ({exportProgress?.percent ?? 0}%)...
              </>
            ) : (
              <>
                <Download size={16} />
                {phone ? 'Export video' : 'Export Cartoon Video'} ({formatTimeClock(totalDurationSec)})
              </>
            )}
          </button>
        </div>

        {!phone && sceneStrip}
      </div>
    </dialog>
  );
};
