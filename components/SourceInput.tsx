import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
  Mic,
  FileText,
  Loader2,
  Trash2,
  Square,
  X,
  UploadCloud,
  NotebookPen,
  Pencil,
  AlertCircle,
  Image as ImageIcon,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Volume2,
  ChevronDown,
  Ellipsis,
  Plus,
  Users,
} from 'lucide-react';
import { AudioNoteMode, Source, SourceType } from '../types';
import {
  transcribeAudioEnhanced,
  enhanceTranscriptToBookNote,
} from '../services/ai';
import {
  selectBestRecorderMimeType,
  prepareAudioForTranscription,
  formatAudioDuration,
} from '../services/audioRecorder';
import { useModalDialog } from '../hooks/useModalDialog';
import { usePhoneLayout } from '../hooks/usePhoneLayout';
import { LibraryAction, LibraryDialog } from './LibraryChrome';

type SourceInputProps = {
  storyComposer?: { sourceId: string; note: string; onNoteChange: (value: string) => void; onAddNote: () => void; showNoteCount?: boolean };
  afterComposer?: React.ReactNode;
  onOpenCast?: () => void;
  sources: Source[];
} & (
  { onUpdate: (sources: Source[]) => void; onPatchSources?: never }
  | { onUpdate?: never; onPatchSources: (update: (sources: Source[]) => Source[]) => void }
);

const generateId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return (
    Math.random().toString(36).substring(2, 15) +
    Math.random().toString(36).substring(2, 15)
  );
};

const base64ToBlob = (base64: string, mimeType: string): Blob => {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'audio/wav' });
};

const isGenericVoiceTitle = (name: string) =>
  /^Voice Note\b/i.test(name.trim()) || /^Recording\b/i.test(name.trim());

const fillRoundedBar = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) => {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.rect(x, y, w, h);
  }
  ctx.fill();
};

export const SourceInput: React.FC<SourceInputProps> = ({ sources, onUpdate, onPatchSources, storyComposer, afterComposer, onOpenCast }) => {
  const phone = usePhoneLayout();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);

  // Keep a live ref to sources so async transcription never suffers stale closures
  const sourcesRef = useRef<Source[]>(sources);
  sourcesRef.current = sources;

  const [showMoreMaterials, setShowMoreMaterials] = useState(false);
  const [openAudioMaterial, setOpenAudioMaterial] = useState<string | null>(null);
  const updateSources = useCallback((update: (current: Source[]) => Source[]) => {
    const next = update(sourcesRef.current);
    sourcesRef.current = next;
    if (onPatchSources) onPatchSources(update);
    else onUpdate(next);
  }, [onPatchSources, onUpdate]);

  const appendSource = useCallback((source: Source) => {
    updateSources((current) => [...current, source]);
  }, [updateSources]);

  const patchSource = useCallback((id: string, patch: Partial<Source>) => {
    updateSources((current) => current.map((source) => source.id === id ? { ...source, ...patch } : source));
  }, [updateSources]);

  const deleteSourceById = useCallback((id: string) => {
    updateSources((current) => current.filter((source) => source.id !== id));
  }, [updateSources]);

  // Editor state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteText, setNoteText] = useState('');
  const [isAddingNote, setIsAddingNote] = useState(false);
  const [editingSourceId, setEditingSourceId] = useState<string | null>(null);
  const [editorTab, setEditorTab] = useState<'note' | 'raw'>('note');
  const [error, setError] = useState<string | null>(null);

  // Per-source live progress status text (e.g. "Transcribing part 2 of 3...")
  const [processingStatus, setProcessingStatus] = useState<Record<string, string>>({});

  // Recording Studio State
  const [isRecording, setIsRecording] = useState(false);
  const recordingDialogRef = useModalDialog(isRecording);
  const [isPaused, setIsPaused] = useState(false);
  const [canPause, setCanPause] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [noteMode, setNoteMode] = useState<AudioNoteMode>('book-note');
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [signalState, setSignalState] = useState<'waiting' | 'good' | 'low'>('waiting');

  const noteModeRef = useRef<AudioNoteMode>(noteMode);
  noteModeRef.current = noteMode;

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerIntervalRef = useRef<number | null>(null);
  const elapsedMsRef = useRef<number>(0);
  const segmentStartMsRef = useRef<number>(0);

  // Web Audio live visualizer refs
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maxObservedLevelRef = useRef<number>(0);
  const isPausedRef = useRef<boolean>(false);
  isPausedRef.current = isPaused;

  // In-card Audio Playback
  const [playingSourceId, setPlayingSourceId] = useState<string | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);

  const setSourceProgress = useCallback((id: string, message?: string) => {
    setProcessingStatus((prev) => {
      const next = { ...prev };
      if (!message) {
        delete next[id];
      } else {
        next[id] = message;
      }
      return next;
    });
  }, []);

  const stopPlayback = useCallback(() => {
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current.src = '';
      audioPlayerRef.current = null;
    }
    if (activeAudioUrlRef.current) {
      URL.revokeObjectURL(activeAudioUrlRef.current);
      activeAudioUrlRef.current = null;
    }
    setPlayingSourceId(null);
  }, []);

  const cleanupRecordingResources = useCallback(() => {
    if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
      analyserRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  }, []);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      cleanupRecordingResources();
      stopPlayback();
    };
  }, [cleanupRecordingResources, stopPlayback]);

  // Enumerate microphones cleanly
  const refreshAudioDevices = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices.filter((d) => d.kind === 'audioinput');
      setAudioDevices(mics);
    } catch {
      // Ignore enumeration errors
    }
  }, []);

  // Draw real-time waveform bars onto canvas while recording
  const startWaveformLoop = useCallback(() => {
    const draw = () => {
      const canvas = waveformCanvasRef.current;
      const analyser = analyserRef.current;

      if (canvas && analyser) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const dpr = window.devicePixelRatio || 1;
          const rect = canvas.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            const targetW = Math.round(rect.width * dpr);
            const targetH = Math.round(rect.height * dpr);
            if (canvas.width !== targetW || canvas.height !== targetH) {
              canvas.width = targetW;
              canvas.height = targetH;
            }

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, rect.width, rect.height);

            const barCount = 36;
            const gap = 4;
            const barWidth = Math.max(
              2,
              (rect.width - gap * (barCount - 1)) / barCount
            );
            const midY = rect.height / 2;

            if (isPausedRef.current) {
              ctx.fillStyle = '#cbd5e1';
              for (let i = 0; i < barCount; i++) {
                const x = i * (barWidth + gap);
                fillRoundedBar(ctx, x, midY - 2, barWidth, 4, 2);
              }
            } else {
              const dataArray = new Uint8Array(analyser.frequencyBinCount);
              analyser.getByteTimeDomainData(dataArray);

              // Measure instantaneous amplitude
              let peak = 0;
              for (let i = 0; i < dataArray.length; i++) {
                const v = Math.abs((dataArray[i] - 128) / 128);
                if (v > peak) peak = v;
              }
              if (peak > maxObservedLevelRef.current) {
                maxObservedLevelRef.current = peak;
              }

              // Update signal guidance without excessive re-renders
              const elapsedSec =
                (elapsedMsRef.current +
                  (Date.now() - segmentStartMsRef.current)) /
                1000;
              if (peak > 0.035) {
                setSignalState((prev) => (prev === 'good' ? prev : 'good'));
              } else if (elapsedSec >= 3.5 && maxObservedLevelRef.current < 0.015) {
                setSignalState((prev) => (prev === 'low' ? prev : 'low'));
              }

              // Render symmetric voice bars from time-domain chunks
              const step = Math.max(1, Math.floor(dataArray.length / barCount));
              for (let i = 0; i < barCount; i++) {
                let slicePeak = 0;
                const start = i * step;
                const end = Math.min(dataArray.length, start + step);
                for (let j = start; j < end; j++) {
                  const v = Math.abs((dataArray[j] - 128) / 128);
                  if (v > slicePeak) slicePeak = v;
                }
                const boosted = Math.min(1, slicePeak * 2.8);
                const h = Math.max(4, boosted * (rect.height - 8));
                const x = i * (barWidth + gap);
                ctx.fillStyle = boosted > 0.08 ? '#dc2626' : '#fca5a5';
                fillRoundedBar(ctx, x, midY - h / 2, barWidth, h, barWidth / 2);
              }
            }
          }
        }
      }

      rafRef.current = requestAnimationFrame(draw);
    };

    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(draw);
  }, []);

  /**
   * Unified, error-free audio processing & transcription pipeline used by:
   *  - Record Audio
   *  - Upload Audio
   *  - Retry Transcription
   */
  const processAudioBlob = useCallback(
    async (
      blob: Blob,
      fallbackMimeType: string,
      opts: {
        existingSourceId?: string;
        initialTitle: string;
        mode: AudioNoteMode;
        recordedDurationHintSec?: number;
        isFreshRecording?: boolean;
      }
    ) => {
      const sourceId = opts.existingSourceId || generateId();

      if (!opts.existingSourceId) {
        const placeholder: Source = {
          id: sourceId,
          type: SourceType.AUDIO,
          name: opts.initialTitle,
          content: '',
          mimeType: fallbackMimeType || 'audio/wav',
          isProcessing: true,
          noteMode: opts.mode,
          durationSec: opts.recordedDurationHintSec,
        };
        appendSource(placeholder);
      } else {
        patchSource(sourceId, {
          isProcessing: true,
          transcriptionError: undefined,
          noteMode: opts.mode,
        });
      }

      setSourceProgress(sourceId, 'Optimizing audio...');

      try {
        const prepared = await prepareAudioForTranscription(blob, fallbackMimeType);
        const durationSec = Math.round(
          prepared.totalDurationSec || opts.recordedDurationHintSec || 0
        );

        // Guard against accidental instant-click clips
        if (
          prepared.totalDurationSec > 0 &&
          prepared.totalDurationSec < 0.4 &&
          opts.isFreshRecording
        ) {
          deleteSourceById(sourceId);
          setSourceProgress(sourceId);
          setError(
            'Recording was too short. Speak for at least a second before clicking Save.'
          );
          return;
        }

        // Guard against silent / muted microphone recordings BEFORE calling AI
        if (prepared.isLikelySilent) {
          if (opts.isFreshRecording) {
            deleteSourceById(sourceId);
          } else {
            patchSource(sourceId, {
              isProcessing: false,
              durationSec,
              content: prepared.playbackBase64,
              mimeType: prepared.playbackMimeType,
              transcriptionError:
                'No voice signal detected in this audio. Check your microphone input and try again.',
            });
          }
          setSourceProgress(sourceId);
          setError(
            'No voice audio was detected — your microphone may be muted or set to the wrong input. Please check your mic and try again.'
          );
          return;
        }

        // Persist compact playable audio immediately so the user never loses it on error
        patchSource(sourceId, {
          content: prepared.playbackBase64,
          mimeType: prepared.playbackMimeType,
          durationSec,
        });

        let finalTitle = opts.initialTitle;
        let finalNote = '';
        let finalRaw = '';
        let noSpeech = false;

        if (prepared.segments.length === 1) {
          setSourceProgress(
            sourceId,
            opts.mode === 'book-note'
              ? 'Transcribing & crafting book note...'
              : 'Transcribing voice note...'
          );
          const result = await transcribeAudioEnhanced(
            prepared.segments[0].base64,
            prepared.segments[0].mimeType,
            { mode: opts.mode }
          );

          noSpeech = result.noSpeech;
          finalRaw = result.rawTranscript || result.cleanedNote;
          finalNote =
            opts.mode === 'book-note'
              ? result.cleanedNote || result.rawTranscript
              : result.rawTranscript || result.cleanedNote;
          if (
            result.suggestedTitle &&
            (opts.isFreshRecording || isGenericVoiceTitle(opts.initialTitle))
          ) {
            finalTitle = result.suggestedTitle;
          }
        } else {
          // Multi-segment long recording (>65s): transcribe each chunk verbatim, then unify
          const transcriptParts: string[] = [];
          const totalParts = prepared.segments.length;

          for (let i = 0; i < totalParts; i++) {
            setSourceProgress(
              sourceId,
              `Transcribing part ${i + 1} of ${totalParts}...`
            );
            const seg = prepared.segments[i];
            const partRes = await transcribeAudioEnhanced(
              seg.base64,
              seg.mimeType,
              { mode: 'verbatim' }
            );
            const partText = (partRes.rawTranscript || partRes.cleanedNote || '').trim();
            if (!partRes.noSpeech && partText) {
              transcriptParts.push(partText);
            }
          }

          finalRaw = transcriptParts.join('\n\n').trim();
          if (!finalRaw) {
            noSpeech = true;
          } else if (opts.mode === 'book-note') {
            setSourceProgress(sourceId, 'Crafting structured book note...');
            const enhanced = await enhanceTranscriptToBookNote(finalRaw);
            finalNote = enhanced.cleanedNote || finalRaw;
            if (
              enhanced.suggestedTitle &&
              (opts.isFreshRecording || isGenericVoiceTitle(opts.initialTitle))
            ) {
              finalTitle = enhanced.suggestedTitle;
            }
          } else {
            finalNote = finalRaw;
          }
        }

        if (noSpeech || !finalNote.trim()) {
          patchSource(sourceId, {
            isProcessing: false,
            transcription: '',
            rawTranscript: '',
            transcriptionError:
              'No intelligible speech detected in this recording. Try speaking closer to the mic or click Retry.',
          });
          setSourceProgress(sourceId);
          return;
        }

        patchSource(sourceId, {
          name: finalTitle,
          transcription: finalNote.trim(),
          rawTranscript: finalRaw.trim() || finalNote.trim(),
          noteMode: opts.mode,
          isProcessing: false,
          transcriptionError: undefined,
        });
        setSourceProgress(sourceId);
      } catch (err: any) {
        console.error('Audio processing/transcription error:', err);
        patchSource(sourceId, {
          isProcessing: false,
          transcriptionError:
            err?.message ||
            'Could not transcribe audio right now. Click Retry to try again.',
        });
        setSourceProgress(sourceId);
      }
    },
    [appendSource, deleteSourceById, patchSource, setSourceProgress]
  );

  // Start capturing from microphone (supports device selection & restart)
  const beginMicCapture = useCallback(
    async (deviceIdOverride?: string) => {
      setError(null);
      stopPlayback();

      if (
        window.location.protocol !== 'https:' &&
        window.location.hostname !== 'localhost' &&
        window.location.hostname !== '127.0.0.1'
      ) {
        setError('Recording requires a secure HTTPS connection.');
        return;
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setError(
          'Microphone recording is not supported in this browser. Try Upload Audio instead.'
        );
        return;
      }

      // Clean up any existing capture before starting fresh
      cleanupRecordingResources();

      const targetDeviceId =
        deviceIdOverride !== undefined ? deviceIdOverride : selectedDeviceId;

      const speechConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
        ...(targetDeviceId ? { deviceId: { exact: targetDeviceId } } : {}),
      };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: speechConstraints,
        });
      } catch {
        // Fallback to minimal constraints if browser/mic rejects advanced flags
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: targetDeviceId
              ? { deviceId: { ideal: targetDeviceId } }
              : true,
          });
        } catch (err: any) {
          const msg =
            err?.name === 'NotAllowedError' ||
            err?.name === 'PermissionDeniedError'
              ? 'Microphone access was blocked. Allow microphone permission in your browser bar and try again.'
              : err?.name === 'NotFoundError'
              ? 'No microphone was found on this device.'
              : err?.message || 'Could not access microphone.';
          setError(msg);
          setIsRecording(false);
          return;
        }
      }

      mediaStreamRef.current = stream;

      // Sync active device ID & populate labeled device list now that permission is granted
      const activeTrack = stream.getAudioTracks()[0];
      const activeSettings = activeTrack?.getSettings?.();
      if (activeSettings?.deviceId) {
        setSelectedDeviceId(activeSettings.deviceId);
      }
      refreshAudioDevices();

      // Set up Web Audio analyser for live waveform & silence detection
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          if (ctx.state === 'suspended') {
            await ctx.resume().catch(() => {});
          }
          const sourceNode = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 1024;
          analyser.smoothingTimeConstant = 0.7;
          sourceNode.connect(analyser);
          audioContextRef.current = ctx;
          analyserRef.current = analyser;
        }
      } catch (vizErr) {
        console.warn('Audio visualizer unavailable:', vizErr);
      }

      // Configure MediaRecorder with best supported MIME type
      const preferredMime = selectBestRecorderMimeType();
      let mediaRecorder: MediaRecorder;
      try {
        mediaRecorder = preferredMime
          ? new MediaRecorder(stream, {
              mimeType: preferredMime,
              audioBitsPerSecond: 128000,
            })
          : new MediaRecorder(stream);
      } catch {
        try {
          mediaRecorder = new MediaRecorder(stream);
        } catch {
          cleanupRecordingResources();
          setError(
            'Your browser could not initialize the audio recorder. Try Upload Audio instead.'
          );
          return;
        }
      }

      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];
      elapsedMsRef.current = 0;
      segmentStartMsRef.current = Date.now();
      maxObservedLevelRef.current = 0;

      setCanPause(typeof mediaRecorder.pause === 'function');
      setIsPaused(false);
      setRecordingDuration(0);
      setSignalState('waiting');
      setIsRecording(true);

      mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onerror = (event: any) => {
        console.error('MediaRecorder error:', event?.error || event);
        setError('An error occurred while recording audio. Please try again.');
        cleanupRecordingResources();
        setIsRecording(false);
        setIsPaused(false);
      };

      mediaRecorder.onstop = async () => {
        const capturedChunks = [...audioChunksRef.current];
        const finalMime =
          mediaRecorder.mimeType || preferredMime || 'audio/webm';
        const totalSeconds = Math.max(
          1,
          Math.round(elapsedMsRef.current / 1000)
        );
        const chosenMode = noteModeRef.current;

        audioChunksRef.current = [];
        cleanupRecordingResources();

        if (capturedChunks.length === 0) {
          setError('No audio was captured. Please try recording again.');
          return;
        }

        const audioBlob = new Blob(capturedChunks, { type: finalMime });
        if (audioBlob.size < 256) {
          setError('Recording was empty. Please speak clearly and try again.');
          return;
        }

        const timestampTitle = `Voice Note - ${new Date().toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
        })}`;

        await processAudioBlob(audioBlob, finalMime, {
          initialTitle: timestampTitle,
          mode: chosenMode,
          recordedDurationHintSec: totalSeconds,
          isFreshRecording: true,
        });
      };

      // Use 250ms timeslice so incremental chunks are always flushed reliably
      try {
        mediaRecorder.start(250);
      } catch {
        mediaRecorder.start();
      }

      timerIntervalRef.current = window.setInterval(() => {
        if (!isPausedRef.current) {
          const totalMs =
            elapsedMsRef.current + (Date.now() - segmentStartMsRef.current);
          setRecordingDuration(Math.floor(totalMs / 1000));
        }
      }, 250);

      startWaveformLoop();
    },
    [
      cleanupRecordingResources,
      processAudioBlob,
      refreshAudioDevices,
      selectedDeviceId,
      startWaveformLoop,
      stopPlayback,
    ]
  );

  const handleTogglePause = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || !isRecording) return;

    try {
      if (!isPaused && recorder.state === 'recording') {
        recorder.pause();
        elapsedMsRef.current += Date.now() - segmentStartMsRef.current;
        setIsPaused(true);
      } else if (isPaused && recorder.state === 'paused') {
        recorder.resume();
        segmentStartMsRef.current = Date.now();
        setIsPaused(false);
      }
    } catch (e) {
      console.warn('Pause/resume not supported:', e);
    }
  };

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || !isRecording) return;

    if (!isPaused) {
      elapsedMsRef.current += Date.now() - segmentStartMsRef.current;
    }

    setIsRecording(false);
    setIsPaused(false);

    if (recorder.state !== 'inactive') {
      try {
        if (typeof recorder.requestData === 'function' && recorder.state === 'recording') {
          recorder.requestData();
        }
        recorder.stop();
      } catch (e) {
        console.error('Error stopping recorder:', e);
        cleanupRecordingResources();
      }
    } else {
      cleanupRecordingResources();
    }
  };

  const cancelRecording = () => {
    if (recordingDuration > 0 && !window.confirm('Discard this recording?')) return;
    const recorder = mediaRecorderRef.current;
    if (recorder) {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      recorder.onerror = null;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors on cancel
        }
      }
    }
    audioChunksRef.current = [];
    cleanupRecordingResources();
    setIsRecording(false);
    setIsPaused(false);
    setRecordingDuration(0);
  };

  const handleSwitchMicrophone = async (newDeviceId: string) => {
    setSelectedDeviceId(newDeviceId);
    if (isRecording) {
      // Cancel current silent/wrong-mic take without saving, and immediately start on the chosen mic
      const recorder = mediaRecorderRef.current;
      if (recorder) {
        recorder.onstop = null;
        recorder.ondataavailable = null;
        if (recorder.state !== 'inactive') {
          try {
            recorder.stop();
          } catch {
            // Ignore
          }
        }
      }
      audioChunksRef.current = [];
      await beginMicCapture(newDeviceId);
    }
  };

  const handleAudioUpload = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    setError(null);
    const files = event.target.files;
    if (!files || files.length === 0) return;

    const file = files[0];
    if (fileInputRef.current) fileInputRef.current.value = '';

    if (file.size > 50 * 1024 * 1024) {
      setError('Audio file is too large (max 50 MB). Try trimming it into shorter clips.');
      return;
    }

    const cleanName = file.name.replace(/\.[^.]+$/, '') || 'Uploaded Audio';
    await processAudioBlob(file, file.type || 'audio/mpeg', {
      initialTitle: cleanName,
      mode: noteMode,
      isFreshRecording: false,
    });
  };

  const handleRetryAudio = async (source: Source) => {
    if (!source.content) {
      setError(
        'Original audio data is no longer stored for this item. Please record or upload it again.'
      );
      return;
    }
    setError(null);
    try {
      const mime = source.mimeType || 'audio/wav';
      const blob = base64ToBlob(source.content, mime);
      await processAudioBlob(blob, mime, {
        existingSourceId: source.id,
        initialTitle: source.name,
        mode: source.noteMode || 'book-note',
        recordedDurationHintSec: source.durationSec,
        isFreshRecording: isGenericVoiceTitle(source.name),
      });
    } catch (e: any) {
      setError(e?.message || 'Could not retry audio transcription.');
    }
  };

  const handlePolishToBookNote = async (source: Source) => {
    const raw = (source.rawTranscript || source.transcription || '').trim();
    if (!raw) return;
    setError(null);
    patchSource(source.id, { isProcessing: true, transcriptionError: undefined });
    setSourceProgress(source.id, 'Crafting book note...');

    try {
      const enhanced = await enhanceTranscriptToBookNote(raw);
      patchSource(source.id, {
        name:
          enhanced.suggestedTitle && isGenericVoiceTitle(source.name)
            ? enhanced.suggestedTitle
            : source.name,
        transcription: enhanced.cleanedNote || raw,
        rawTranscript: raw,
        noteMode: 'book-note',
        isProcessing: false,
        transcriptionError: undefined,
      });
    } catch (err: any) {
      patchSource(source.id, {
        isProcessing: false,
        transcriptionError:
          err?.message || 'Could not polish transcript right now.',
      });
    } finally {
      setSourceProgress(source.id);
    }
  };

  const handleTogglePlay = (source: Source) => {
    if (!source.content) return;

    if (playingSourceId === source.id) {
      stopPlayback();
      return;
    }

    stopPlayback();

    try {
      const blob = base64ToBlob(source.content, source.mimeType || 'audio/wav');
      const url = URL.createObjectURL(blob);
      activeAudioUrlRef.current = url;

      const audio = new Audio(url);
      audioPlayerRef.current = audio;

      audio.onended = () => stopPlayback();
      audio.onerror = () => {
        stopPlayback();
        setError('Could not play this audio clip in your browser.');
      };

      setPlayingSourceId(source.id);
      audio.play().catch(() => {
        stopPlayback();
        setError('Could not start audio playback.');
      });
    } catch {
      stopPlayback();
      setError('Could not decode stored audio for playback.');
    }
  };

  const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const files = event.target.files;
    if (!files || files.length === 0) return;

    const file = files[0];
    const reader = new FileReader();

    reader.onload = (e) => {
      const result = e.target?.result as string;
      const base64Data = result.split(',')[1];

      const newSource: Source = {
        id: generateId(),
        type: SourceType.IMAGE,
        name: file.name,
        content: base64Data,
        mimeType: file.type,
        isProcessing: false,
      };

      appendSource(newSource);
    };

    reader.onerror = () => setError('Failed to read image.');
    reader.readAsDataURL(file);
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const addTextNote = (content: string, title = '') => {
    appendSource({
      id: generateId(),
      type: SourceType.TEXT,
      name: title.trim() || `Text Note - ${new Date().toLocaleDateString()}`,
      content: content.trim(),
      isProcessing: false,
    });
  };

  const handleSaveNote = () => {
    if (!noteText.trim()) return;

    if (editingSourceId) {
      const existing = sourcesRef.current.find((s) => s.id === editingSourceId);
      const trimmedTitle = noteTitle.trim();
      if (existing?.type === SourceType.AUDIO) {
        patchSource(editingSourceId, {
          name: trimmedTitle || existing.name,
          transcription: noteText.trim(),
          transcriptionError: undefined,
        });
      } else {
        patchSource(editingSourceId, {
          name: trimmedTitle || existing?.name || 'Text Note',
          content: noteText.trim(),
        });
      }
    } else {
      addTextNote(noteText, noteTitle);
    }

    setNoteTitle('');
    setNoteText('');
    setEditingSourceId(null);
    setEditorTab('note');
    setIsAddingNote(false);
  };

  const startEditingNote = (source: Source) => {
    setError(null);
    const contentToEdit =
      source.type === SourceType.TEXT
        ? source.content
        : source.transcription || '';
    setNoteTitle(source.name);
    setNoteText(contentToEdit);
    setEditingSourceId(source.id);
    setEditorTab('note');
    setIsAddingNote(true);
  };

  const removeSource = (id: string) => {
    if (playingSourceId === id) {
      stopPlayback();
    }
    if (editingSourceId === id) {
      setIsAddingNote(false);
      setEditingSourceId(null);
    }
    if (openAudioMaterial === id) setOpenAudioMaterial(null);
    deleteSourceById(id);
  };

  const editingSource = editingSourceId
    ? sources.find((s) => s.id === editingSourceId) || null
    : null;
  const hasDistinctRawTranscript =
    editingSource?.type === SourceType.AUDIO &&
    !!editingSource.rawTranscript &&
    editingSource.rawTranscript.trim() !==
      (editingSource.transcription || '').trim();

  const startNewNote = () => {
    setError(null);
    setEditingSourceId(null);
    setNoteTitle('');
    setNoteText('');
    setEditorTab('note');
    setIsAddingNote(true);
  };

  const uploadAudio = () => {
    setError(null);
    fileInputRef.current?.click();
  };
  const uploadImage = () => {
    setError(null);
    imageInputRef.current?.click();
  };
  const materials = sources.filter((source) => source.id !== storyComposer?.sourceId);
  const noteCount = materials.filter((source) => source.type === SourceType.TEXT).length;

  return (
    <div className="editor-sources">
      {storyComposer ? (
        <div className="picture-composer">
          <textarea
            aria-label="Story note"
            rows={6}
            placeholder="Describe your characters, their adventure, or paste your notes…"
            value={storyComposer.note}
            onChange={(event) => storyComposer.onNoteChange(event.target.value)}
          />
          <div className="picture-source-strip" role="group" aria-label="Story materials">
            <button type="button" disabled={isRecording} onClick={() => beginMicCapture()} aria-label="Record audio"><Mic size={16} aria-hidden="true" /> Audio</button>
            {!phone && <button type="button" disabled={isRecording} onClick={uploadImage} aria-label="Add reference image"><ImageIcon size={16} aria-hidden="true" /> Image</button>}
            {onOpenCast && <button type="button" onClick={onOpenCast} aria-haspopup="dialog"><Users size={16} aria-hidden="true" /> Cast</button>}
            <button type="button" onClick={() => setShowMoreMaterials(true)} aria-haspopup="dialog" aria-label="Add material"><Ellipsis size={17} aria-hidden="true" /> {phone ? 'Add material' : 'More'}</button>
            <button type="button" disabled={!storyComposer.note.trim() || isRecording} onClick={storyComposer.onAddNote}>{storyComposer.showNoteCount ? '+ Add note' : 'Add note'}</button>
          </div>
        </div>
      ) : (
        <div className="editor-source-actions" role="group" aria-label="Add source material">
          <button type="button" className="editor-source-add" disabled={isRecording} onClick={startNewNote}><NotebookPen size={18} aria-hidden="true" /> Write note</button>
          <button type="button" className="editor-record-source" disabled={isRecording} onClick={() => beginMicCapture()}><Mic size={18} aria-hidden="true" /> Record audio</button>
          {phone ? (
            <button type="button" className="source-more-button" onClick={() => setShowMoreMaterials(true)} aria-haspopup="dialog"><Plus size={18} aria-hidden="true" /> Add material</button>
          ) : (
            <>
              <button type="button" disabled={isRecording} onClick={uploadAudio}><UploadCloud size={18} aria-hidden="true" /> Upload audio</button>
              <button type="button" className="editor-image-source" disabled={isRecording} onClick={uploadImage}><ImageIcon size={18} aria-hidden="true" /> Add image</button>
            </>
          )}
        </div>
      )}

      {showMoreMaterials && (
        <LibraryDialog title="Add material" onClose={() => setShowMoreMaterials(false)}>
          {(dismiss) => (
            <div className="library-action-list">
              <LibraryAction icon={<UploadCloud size={18} />} disabled={isRecording} onClick={() => { uploadAudio(); dismiss(); }}>Upload audio</LibraryAction>
              {phone && <LibraryAction icon={<ImageIcon size={18} />} disabled={isRecording} onClick={() => { uploadImage(); dismiss(); }}>Add reference image</LibraryAction>}
              {storyComposer && <LibraryAction icon={<NotebookPen size={18} />} disabled={isRecording} onClick={() => dismiss(startNewNote)}>Write a titled note</LibraryAction>}
            </div>
          )}
        </LibraryDialog>
      )}
      <input type="file" ref={fileInputRef} hidden accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm,.aac,.flac" onChange={handleAudioUpload} />
      <input type="file" ref={imageInputRef} hidden accept="image/*" onChange={handleImageUpload} />

      {/* Error Message */}
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl flex items-start gap-3">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-red-600" />
          <div className="text-sm leading-relaxed flex-1">
            <span className="font-semibold block text-red-900">
              Audio Notice
            </span>
            {error}
          </div>
          <button
            onClick={() => setError(null)}
            className="text-red-500 hover:text-red-800 p-1"
            aria-label="Dismiss message"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {afterComposer}

      {/* Voice Recording Studio Modal */}
      {isRecording && (
        <dialog
          ref={recordingDialogRef}
          aria-labelledby="voice-note-dialog-title"
          onCancel={(event) => { event.preventDefault(); cancelRecording(); }}
          className="fixed inset-0 m-auto w-[calc(100%-1.5rem)] max-w-md max-h-[92dvh] bg-transparent p-0 backdrop:bg-slate-900/65"
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[92dvh] overflow-y-auto scroll-touch border border-slate-200">
            {/* Header */}
            <div className="px-6 pt-6 pb-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div>
                <h3 id="voice-note-dialog-title" className="text-xl font-serif font-bold text-slate-900">
                  {isPaused ? 'Recording paused' : 'Record a voice note'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Save the recording as a source for your book.
                </p>
              </div>
              <button
                onClick={cancelRecording}
                className="grid min-h-11 min-w-11 place-items-center text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
                aria-label="Cancel recording"
              >
                <X size={18} />
              </button>
            </div>

            <div className="px-6 py-6 space-y-5">
              {/* Timer + Waveform */}
              <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-5 flex flex-col items-center">
                <div className="text-5xl font-mono font-normal text-slate-900 tabular-nums tracking-tight mb-4">
                  {formatAudioDuration(recordingDuration)}
                </div>

                <canvas
                  ref={waveformCanvasRef}
                  className="w-full h-14 block"
                  aria-label="Live microphone waveform"
                />

                {/* Live Input Guidance */}
                <div className="mt-3 text-xs font-medium flex items-center gap-1.5">
                  {isPaused ? (
                    <span className="text-amber-700">
                      Paused — click Resume to keep talking or Save to transcribe.
                    </span>
                  ) : signalState === 'low' ? (
                    <span className="text-amber-700 flex items-center gap-1.5">
                      <AlertCircle size={13} className="shrink-0" />
                      No mic signal yet — check mute or pick another microphone.
                    </span>
                  ) : signalState === 'good' ? (
                    <span className="text-emerald-700 flex items-center gap-1.5">
                      <Volume2 size={13} className="shrink-0" />
                      Clear voice signal detected
                    </span>
                  ) : (
                    <span className="text-slate-500">
                      Listening — start speaking your scene, characters, or ideas
                    </span>
                  )}
                </div>
              </div>

              {/* Output Mode Selector */}
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-2">
                  Note Format
                </label>
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setNoteMode('book-note')}
                    className={`py-2 px-3 rounded-md text-xs font-semibold transition-all whitespace-nowrap ${
                      noteMode === 'book-note'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Book Note (Cleaned)
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoteMode('verbatim')}
                    className={`py-2 px-3 rounded-md text-xs font-semibold transition-all whitespace-nowrap ${
                      noteMode === 'verbatim'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Verbatim Transcript
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
                  {noteMode === 'book-note'
                    ? 'Removes filler words, organizes story ideas with clear headings, and keeps your original transcript accessible.'
                    : 'Captures your exact spoken words as-is. You can still polish it into a Book Note later.'}
                </p>
              </div>

              {/* Microphone Selector (when multiple inputs exist) */}
              {audioDevices.length > 1 && (
                <div>
                  <label
                    htmlFor="lore-mic-select"
                    className="block text-xs font-semibold text-slate-600 mb-1.5"
                  >
                    Microphone
                  </label>
                  <div className="relative">
                    <select
                      id="lore-mic-select"
                      value={selectedDeviceId}
                      onChange={(e) => handleSwitchMicrophone(e.target.value)}
                      className="w-full appearance-none bg-white border border-slate-200 rounded-lg pl-3 pr-8 py-2 text-xs text-slate-800 font-medium focus:outline-none focus:border-blue-400"
                    >
                      {audioDevices.map((dev, idx) => (
                        <option key={dev.deviceId || idx} value={dev.deviceId}>
                          {dev.label || `Microphone ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      size={14}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                    />
                  </div>
                </div>
              )}

              {/* Controls */}
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={cancelRecording}
                  className="py-3 px-4 rounded-xl border border-slate-200 text-slate-600 text-sm font-semibold hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap"
                >
                  Discard
                </button>

                {canPause && (
                  <button
                    type="button"
                    onClick={handleTogglePause}
                    className="py-3 px-4 rounded-xl border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    {isPaused ? (
                      <>
                        <Play size={14} fill="currentColor" />
                        Resume
                      </>
                    ) : (
                      <>
                        <Pause size={14} fill="currentColor" />
                        Pause
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={stopRecording}
                  className="flex-1 py-3 px-4 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 transition-colors flex items-center justify-center gap-2 whitespace-nowrap shadow-sm"
                >
                  <Square size={13} fill="currentColor" />
                   Save note
                </button>
              </div>
            </div>
          </div>
        </dialog>
      )}

      {/* Note Input / Edit Area */}
      {isAddingNote && (
        <div className="source-note-editor bg-white p-4 sm:p-6 rounded-xl border border-slate-200 relative z-10">
          <div className="flex flex-wrap justify-between items-center gap-3 mb-4 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 bg-emerald-50 rounded-md text-emerald-700">
                <NotebookPen size={16} />
              </div>
              <h3 className="font-bold text-slate-900 text-sm">
                {editingSourceId ? 'Edit Story Material' : 'New Text Note'}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {hasDistinctRawTranscript && (
                <div className="flex items-center bg-slate-100 p-0.5 rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => setEditorTab('note')}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors whitespace-nowrap ${
                      editorTab === 'note'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Book Note
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorTab('raw')}
                    className={`px-2.5 py-1 rounded-md font-semibold transition-colors whitespace-nowrap ${
                      editorTab === 'raw'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Original Transcript
                  </button>
                </div>
              )}

              <button
                onClick={() => setIsAddingNote(false)}
                className="text-slate-400 hover:text-slate-700 bg-slate-50 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
                aria-label="Close editor"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <label htmlFor="source-note-title" className="block text-sm font-semibold mb-1.5">Note title</label>
          <input
            id="source-note-title"
            type="text"
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            placeholder="Optional"
            className="w-full px-3.5 py-2.5 mb-3 bg-slate-50 text-slate-900 border border-slate-200 rounded-lg text-sm font-semibold focus:outline-none focus:border-blue-400 focus:bg-white placeholder-slate-400"
          />

          {editorTab === 'note' ? (
            <textarea
              aria-label="Note text"
              className="w-full p-4 bg-slate-50 text-slate-900 border border-slate-200 rounded-lg focus:outline-none focus:border-blue-400 focus:bg-white min-h-[220px] placeholder-slate-400 font-serif leading-relaxed resize-y text-base"
              placeholder="Start typing your story, characters, plot beats, or outline ideas here..."
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              autoFocus
            />
          ) : (
            <div className="space-y-3">
              <div className="w-full p-4 bg-slate-50 text-slate-700 border border-slate-200 rounded-lg min-h-[220px] max-h-[360px] overflow-y-auto font-serif leading-relaxed text-base whitespace-pre-wrap">
                {editingSource?.rawTranscript}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>Unedited word-for-word transcript captured from your audio.</span>
                <button
                  type="button"
                  onClick={() => {
                    if (editingSource?.rawTranscript) {
                      setNoteText(editingSource.rawTranscript);
                      setEditorTab('note');
                    }
                  }}
                  className="text-blue-700 hover:text-blue-900 font-semibold whitespace-nowrap"
                >
                  Copy into Editor
                </button>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-3 mt-5">
            <button
              onClick={() => setIsAddingNote(false)}
              className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg text-sm font-medium transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSaveNote}
              disabled={!noteText.trim()}
              className="px-5 py-2 bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 rounded-lg text-sm font-semibold transition-colors"
            >
              {editingSourceId ? 'Save Changes' : 'Save Note'}
            </button>
          </div>
        </div>
      )}

      {/* Source List */}
      {(!storyComposer || materials.length > 0) && <div>
        <div className="editor-source-list-heading">
          <h3>{storyComposer?.showNoteCount ? 'Story materials' : 'Added materials'}</h3>
          {storyComposer?.showNoteCount ? (
            <span role="status" className="picture-note-count">{noteCount} {noteCount === 1 ? 'note' : 'notes'} added</span>
          ) : !storyComposer && <span>{materials.length}</span>}
        </div>

        {materials.length === 0 && <p className="editor-source-empty">Your notes, recordings, and images will appear here.</p>}

        <div className={storyComposer ? 'picture-material-list' : 'grid grid-cols-1 xl:grid-cols-2 gap-3'}>
          {materials.map((source) => {
            const isPlaying = playingSourceId === source.id;
            const liveStep = processingStatus[source.id];
            const canPolish =
              source.type === SourceType.AUDIO &&
              !source.isProcessing &&
              !source.transcriptionError &&
              !!(source.transcription || source.rawTranscript) &&
              source.noteMode !== 'book-note';

            if (storyComposer && openAudioMaterial !== source.id) {
              const isImage = source.type === SourceType.IMAGE;
              const isAudio = source.type === SourceType.AUDIO;
              return (
                <div className="picture-material-row" key={source.id}>
                  {isImage ? (
                    <img src={`data:${source.mimeType};base64,${source.content}`} alt="" />
                  ) : isAudio ? <Mic size={17} aria-hidden="true" /> : <FileText size={17} aria-hidden="true" />}
                  {isAudio ? (
                    <button type="button" className="picture-material-title" aria-expanded={false} onClick={() => setOpenAudioMaterial(source.id)}>
                      {source.name}<small>{source.isProcessing ? ` — ${liveStep || 'Processing'}` : source.transcriptionError ? ' — Needs attention' : ''}</small>
                    </button>
                  ) : (
                    <span title={source.name}>{source.name}{!isImage && <small> — {source.content}</small>}</span>
                  )}
                  {!isImage && !source.isProcessing && <button type="button" className="lore-icon-button" aria-label={`Edit ${source.name}`} onClick={() => startEditingNote(source)}><Pencil size={15} aria-hidden="true" /></button>}
                  <button type="button" className="lore-icon-button" aria-label={`Delete ${source.name}`} onClick={() => removeSource(source.id)}>{storyComposer.showNoteCount ? <X size={16} aria-hidden="true" /> : <Trash2 size={15} aria-hidden="true" />}</button>
                </div>
              );
            }

            return (
              <div
                key={source.id}
                className={storyComposer ? 'picture-material-audio' : 'bg-white p-4 rounded-xl border border-slate-200 flex items-start gap-3.5 group hover:border-slate-300 transition-colors relative'}
              >
                <div
                  className={`p-2.5 rounded-lg shrink-0 ${
                    source.type === SourceType.AUDIO
                      ? 'bg-red-50 text-red-600'
                      : source.type === SourceType.IMAGE
                      ? 'bg-purple-50 text-purple-600'
                      : 'bg-emerald-50 text-emerald-600'
                  }`}
                >
                  {source.type === SourceType.AUDIO && <Mic size={19} />}
                  {source.type === SourceType.TEXT && <FileText size={19} />}
                  {source.type === SourceType.IMAGE && <ImageIcon size={19} />}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      {storyComposer ? (
                        <button type="button" className="picture-material-title" aria-expanded={true} onClick={() => setOpenAudioMaterial(null)}>{source.name}</button>
                      ) : (
                        <h4 className="font-bold text-slate-900 truncate text-sm">{source.name}</h4>
                      )}
                      {source.type === SourceType.AUDIO && (
                        <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                          {source.durationSec
                            ? `${formatAudioDuration(source.durationSec)} · `
                            : ''}
                          {source.noteMode === 'verbatim'
                            ? 'Verbatim Transcript'
                            : source.noteMode === 'book-note'
                            ? 'Book Note'
                            : 'Voice Note'}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {source.type !== SourceType.IMAGE && !source.isProcessing && (
                        <button
                          onClick={() => startEditingNote(source)}
                          className="text-slate-400 hover:text-blue-700 hover:bg-blue-50 p-1.5 rounded-md transition-colors"
                          title="Edit Note"
                          aria-label="Edit Note"
                        >
                          <Pencil size={14} />
                        </button>
                      )}
                      <button
                        onClick={() => removeSource(source.id)}
                        className="text-slate-400 hover:text-red-600 hover:bg-red-50 p-1.5 rounded-md transition-colors"
                        title="Delete"
                        aria-label="Delete material"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {source.type === SourceType.AUDIO && (
                    <div className="mt-2.5 space-y-2.5">
                      {source.isProcessing ? (
                        <div className="flex items-center gap-2 text-xs text-blue-700 font-medium">
                          <Loader2 size={13} className="animate-spin shrink-0" />
                          <span>{liveStep || 'Processing audio...'}</span>
                        </div>
                      ) : source.transcriptionError ? (
                        <div className="text-xs text-red-700 bg-red-50/70 border border-red-200/70 rounded-lg p-2.5 leading-relaxed">
                          {source.transcriptionError}
                        </div>
                      ) : (
                        <p
                          onClick={() => startEditingNote(source)}
                          className="text-xs text-slate-600 font-serif leading-relaxed line-clamp-3 cursor-pointer hover:text-slate-900 whitespace-pre-line"
                          title="Click to read or edit full note"
                        >
                          {source.transcription || 'No speech detected.'}
                        </p>
                      )}

                      {/* Audio Action Strip */}
                      {!source.isProcessing && (
                        <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-100 text-xs">
                          {source.content && (
                            <button
                              type="button"
                              onClick={() => handleTogglePlay(source)}
                              className="inline-flex items-center gap-1.5 font-semibold text-slate-700 hover:text-slate-950 whitespace-nowrap"
                            >
                              {isPlaying ? (
                                <>
                                  <Pause size={12} fill="currentColor" />
                                  Stop
                                </>
                              ) : (
                                <>
                                  <Play size={12} fill="currentColor" />
                                  Listen
                                </>
                              )}
                            </button>
                          )}

                          {source.transcriptionError && source.content && (
                            <button
                              type="button"
                              onClick={() => handleRetryAudio(source)}
                              className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
                            >
                              <RotateCcw size={12} />
                              Retry
                            </button>
                          )}

                          {canPolish && (
                            <button
                              type="button"
                              onClick={() => handlePolishToBookNote(source)}
                              className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:text-blue-900 whitespace-nowrap"
                            >
                              <Sparkles size={12} />
                              Polish into Book Note
                            </button>
                          )}

                          {!source.transcriptionError && source.transcription && (
                            <button
                              type="button"
                              onClick={() => startEditingNote(source)}
                              className="inline-flex items-center gap-1 font-medium text-slate-500 hover:text-slate-800 whitespace-nowrap ml-auto"
                            >
                              Open Full Note
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {source.type === SourceType.TEXT && (
                    <p
                      onClick={() => startEditingNote(source)}
                      className="text-xs text-slate-600 line-clamp-3 font-serif leading-relaxed mt-1.5 cursor-pointer hover:text-slate-900 whitespace-pre-line"
                    >
                      {source.content}
                    </p>
                  )}

                  {source.type === SourceType.IMAGE && (
                    <div className="mt-2 h-24 w-full bg-slate-100 rounded-lg overflow-hidden border border-slate-100">
                      <img
                        src={`data:${source.mimeType};base64,${source.content}`}
                        alt={source.name}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>}
    </div>
  );
};
