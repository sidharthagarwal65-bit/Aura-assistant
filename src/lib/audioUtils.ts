/**
 * Downsamples a Float32Array from sourceSampleRate to targetSampleRate (16kHz)
 * using linear interpolation so microphone PCM always matches Gemini Live API's
 * required 16kHz rate regardless of hardware audio device sample rate.
 */
export function downsampleTo16k(
  input: Float32Array,
  sourceSampleRate: number,
  targetSampleRate = 16000
): Float32Array {
  if (sourceSampleRate === targetSampleRate) {
    return input;
  }
  const ratio = sourceSampleRate / targetSampleRate;
  const outputLength = Math.floor(input.length / ratio);
  const output = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const exactIndex = i * ratio;
    const lowerIndex = Math.floor(exactIndex);
    const upperIndex = Math.min(lowerIndex + 1, input.length - 1);
    const weight = exactIndex - lowerIndex;
    output[i] = input[lowerIndex] * (1 - weight) + input[upperIndex] * weight;
  }

  return output;
}

/**
 * Encodes Float32 audio samples (-1..1) into base64-encoded 16-bit little-endian PCM.
 */
export function float32ToBase64Pcm(samples: Float32Array): string {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(i * 2, int16, true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }

  return btoa(binary);
}

/**
 * Decodes base64-encoded 16-bit little-endian PCM into an AudioBuffer at 24kHz.
 */
export function base64PcmToAudioBuffer(
  base64: string,
  audioCtx: AudioContext,
  sampleRate = 24000
): AudioBuffer {
  const binaryString = atob(base64);
  const byteLength = binaryString.length;
  const bytes = new Uint8Array(byteLength);

  for (let i = 0; i < byteLength; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }

  const dataView = new DataView(bytes.buffer);
  const sampleCount = Math.floor(byteLength / 2);
  const audioBuffer = audioCtx.createBuffer(1, sampleCount, sampleRate);
  const channelData = audioBuffer.getChannelData(0);

  for (let i = 0; i < sampleCount; i++) {
    const int16 = dataView.getInt16(i * 2, true);
    channelData[i] = int16 / 32768;
  }

  return audioBuffer;
}
