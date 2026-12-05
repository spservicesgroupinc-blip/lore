export async function resumeNarration(context: Pick<AudioContext, 'state' | 'resume'>, timeoutMs = 2500): Promise<void> {
  const isRunning = () => context.state === 'running';
  if (isRunning()) return;

  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const resume = context.resume();
    await Promise.race([
      resume,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Audio could not start. Tap Read aloud again.')), timeoutMs);
      }),
    ]);
    if (!isRunning()) throw new Error('Audio is interrupted. Tap Read aloud again.');
  } finally {
    clearTimeout(timeout);
  }
}

export function decodeBase64Bytes(base64: string): Uint8Array {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return new Uint8Array(0);
  }
}

export async function decodeAudioBuffer(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate = 24000
): Promise<AudioBuffer> {
  try {
    const arrayBuffer = new Uint8Array(data).buffer;
    return await ctx.decodeAudioData(arrayBuffer);
  } catch {
    // Fallback for headerless raw L16 PCM
  }

  let byteLength = data.byteLength;
  if (byteLength % 2 !== 0) byteLength -= 1;
  const int16 = new Int16Array(data.buffer, data.byteOffset, byteLength / 2);
  const buffer = ctx.createBuffer(1, int16.length, sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < int16.length; i++) {
    channel[i] = int16[i] / 32768.0;
  }
  return buffer;
}

const LEGACY_VOICE_MAP: Record<string, string> = {
  nova: 'Kore',
  echo: 'Puck',
  onyx: 'Fenrir',
  fable: 'Charon',
  shimmer: 'Zephyr',
  alloy: 'Aoede',
};

export const resolveVoice = (voice?: string) => {
  if (!voice) return 'Kore';
  return LEGACY_VOICE_MAP[voice] || voice;
};

