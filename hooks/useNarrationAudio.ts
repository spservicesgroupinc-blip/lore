import { useCallback, useEffect, useRef } from 'react';
import { resumeNarration } from '../services/pictureBookAudio';

type PlaybackSession = { type: string };

let activePlayback: { session: PlaybackSession; previousType: string; listeners: number } | undefined;

function acquirePlaybackSession(): (() => void) | undefined {
  const session = (navigator as Navigator & { audioSession?: PlaybackSession }).audioSession;
  if (!session || session.type === 'play-and-record') return;

  if (!activePlayback) {
    const previousType = session.type;
    try {
      session.type = 'playback';
    } catch {
      return;
    }
    activePlayback = { session, previousType, listeners: 0 };
  }

  const playback = activePlayback;
  playback.listeners += 1;
  return () => {
    playback.listeners -= 1;
    if (playback.listeners !== 0) return;
    activePlayback = undefined;
    if (playback.session.type === 'playback') {
      try { playback.session.type = playback.previousType; } catch { /* Browser is managing the session. */ }
    }
  };
}

export function useNarrationAudio() {
  const contextRef = useRef<AudioContext | null>(null);
  const releaseSession = useRef<(() => void) | undefined>(undefined);
  const openingContext = useRef<Promise<AudioContext> | null>(null);

  const finishNarration = useCallback(() => {
    releaseSession.current?.();
    releaseSession.current = undefined;
  }, []);

  useEffect(() => () => {
    finishNarration();
    const context = contextRef.current;
    contextRef.current = null;
    openingContext.current = null;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
  }, [finishNarration]);

  const prepareNarration = async () => {
    const AudioContextClass = window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) throw new Error('Audio playback is unavailable in this browser.');

    releaseSession.current ??= acquirePlaybackSession();
    if (openingContext.current) return openingContext.current;
    const existing = contextRef.current;
    const context = existing && existing.state !== 'closed' ? existing : new AudioContextClass();
    contextRef.current = context;

    const attempt = resumeNarration(context).then(() => context).catch((error) => {
      if (contextRef.current === context) {
        contextRef.current = null;
        if (context.state !== 'closed') void context.close().catch(() => undefined);
      }
      throw error;
    }).finally(() => {
      if (openingContext.current === attempt) openingContext.current = null;
    });
    openingContext.current = attempt;
    return attempt;
  };

  return { contextRef, prepareNarration, finishNarration };
}
