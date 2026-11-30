/**
 * Client-side audio recording, normalization, silence detection, and 16kHz mono WAV
 * encoding utilities for error-free cross-browser voice note transcription.
 */

export interface PreparedAudioSegment {
  base64: string;
  mimeType: string;
  durationSec: number;
}

export interface PreparedAudioResult {
  segments: PreparedAudioSegment[];
  totalDurationSec: number;
  peakLevel: number;
  rmsLevel: number;
  isLikelySilent: boolean;
  playbackBase64: string;
  playbackMimeType: string;
}

const TARGET_SAMPLE_RATE = 16000;
// 65 seconds of 16kHz 16-bit mono WAV = ~2.08 MB binary (~2.77 MB base64),
// comfortably below serverless 4.5 MB request limits even for long recordings.
const MAX_SEGMENT_SECONDS = 65;
const MAX_STORED_PLAYBACK_BYTES = 2_800_000;

/**
 * Picks the most reliable MediaRecorder MIME type supported by the current browser.
 */
export function selectBestRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }

  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];

  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Continue trying next candidate
    }
  }

  return '';
}

export function blobToRawBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx !== -1 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read audio data.'));
    reader.readAsDataURL(blob);
  });
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let str = '';
    for (let j = 0; j < sub.length; j++) {
      str += String.fromCharCode(sub[j]);
    }
    parts.push(str);
  }
  return btoa(parts.join(''));
}

/**
 * Downmixes an AudioBuffer to mono float samples, resamples cleanly to 16kHz,
 * and measures peak + RMS energy.
 */
function downmixAndResampleTo16k(buffer: AudioBuffer): {
  samples: Float32Array;
  peakLevel: number;
  rmsLevel: number;
} {
  const numChannels = Math.max(1, buffer.numberOfChannels);
  const srcLength = buffer.length;
  const srcRate = buffer.sampleRate || 48000;

  // Mix down to mono
  const mono = new Float32Array(srcLength);
  for (let ch = 0; ch < numChannels; ch++) {
    const chData = buffer.getChannelData(ch);
    const weight = 1 / numChannels;
    for (let i = 0; i < srcLength; i++) {
      mono[i] += chData[i] * weight;
    }
  }

  // Resample to 16kHz using area-averaging when downsampling (prevents aliasing)
  const ratio = srcRate / TARGET_SAMPLE_RATE;
  const dstLength = Math.max(1, Math.round(srcLength / ratio));
  const resampled = new Float32Array(dstLength);

  if (ratio >= 1) {
    for (let i = 0; i < dstLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(srcLength, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) {
        sum += mono[j];
      }
      resampled[i] = sum / (end - start);
    }
  } else {
    for (let i = 0; i < dstLength; i++) {
      const srcIdx = i * ratio;
      const i0 = Math.floor(srcIdx);
      const i1 = Math.min(srcLength - 1, i0 + 1);
      const frac = srcIdx - i0;
      resampled[i] = mono[i0] * (1 - frac) + mono[i1] * frac;
    }
  }

  // Measure energy across full clip
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < resampled.length; i++) {
    const abs = Math.abs(resampled[i]);
    if (abs > peak) peak = abs;
    sumSq += resampled[i] * resampled[i];
  }
  const rms = Math.sqrt(sumSq / Math.max(1, resampled.length));

  // Gentle peak normalization for quiet speech (never over-boosts pure noise)
  if (peak >= 0.008 && peak < 0.72) {
    const gain = Math.min(4.0, 0.85 / peak);
    for (let i = 0; i < resampled.length; i++) {
      const v = resampled[i] * gain;
      resampled[i] = v > 1 ? 1 : v < -1 ? -1 : v;
    }
  }

  return { samples: resampled, peakLevel: peak, rmsLevel: rms };
}

/**
 * Encodes a slice of 16kHz mono float samples into a standard 16-bit PCM WAV file.
 */
function encodePcm16Wav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

/**
 * Decodes recorded or uploaded audio into universally compatible 16kHz mono WAV
 * segments, checks for silence, and prepares a compact playback payload.
 */
export async function prepareAudioForTranscription(
  blob: Blob,
  fallbackMimeType = 'audio/webm'
): Promise<PreparedAudioResult> {
  const cleanMime = (blob.type || fallbackMimeType || 'audio/webm')
    .split(';')[0]
    .trim()
    .toLowerCase();

  // Prepare compact playback audio (skip storing huge >2.8MB raw blobs in IndexedDB)
  const playbackBase64 =
    blob.size <= MAX_STORED_PLAYBACK_BYTES ? await blobToRawBase64(blob) : '';

  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      : null;

  if (AudioCtx) {
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
      const arrayBuf = await blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      const totalDurationSec = decoded.duration || 0;

      const { samples, peakLevel, rmsLevel } = downmixAndResampleTo16k(decoded);
      const isLikelySilent = peakLevel < 0.0045 && rmsLevel < 0.0012;

      const maxSamplesPerSegment = MAX_SEGMENT_SECONDS * TARGET_SAMPLE_RATE;
      const segments: PreparedAudioSegment[] = [];

      for (let start = 0; start < samples.length; start += maxSamplesPerSegment) {
        const end = Math.min(samples.length, start + maxSamplesPerSegment);
        const slice = samples.subarray(start, end);
        const wavBytes = encodePcm16Wav(slice, TARGET_SAMPLE_RATE);
        segments.push({
          base64: uint8ArrayToBase64(wavBytes),
          mimeType: 'audio/wav',
          durationSec: slice.length / TARGET_SAMPLE_RATE,
        });
      }

      return {
        segments,
        totalDurationSec,
        peakLevel,
        rmsLevel,
        isLikelySilent,
        playbackBase64: playbackBase64 || (segments.length === 1 && segments[0].base64.length < 3_500_000 ? segments[0].base64 : ''),
        playbackMimeType: playbackBase64 ? cleanMime : 'audio/wav',
      };
    } catch (decodeErr) {
      console.warn('Client WAV transcode fell back to native audio blob:', decodeErr);
    } finally {
      if (ctx) {
        ctx.close().catch(() => {});
      }
    }
  }

  // Graceful fallback if Web Audio decoding isn't available for an uploaded format
  const rawBase64 = playbackBase64 || (await blobToRawBase64(blob));
  return {
    segments: [
      {
        base64: rawBase64,
        mimeType: cleanMime || 'audio/webm',
        durationSec: 0,
      },
    ],
    totalDurationSec: 0,
    peakLevel: 0.5,
    rmsLevel: 0.1,
    isLikelySilent: false,
    playbackBase64: blob.size <= MAX_STORED_PLAYBACK_BYTES ? rawBase64 : '',
    playbackMimeType: cleanMime || 'audio/webm',
  };
}

/**
 * Formats seconds into MM:SS with zero-padded seconds.
 */
export function formatAudioDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
