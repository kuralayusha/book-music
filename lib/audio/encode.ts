import "server-only";
import { Mp3Encoder } from "@breezystack/lamejs";

const MP3_KBPS = 128;
const BLOCK = 1152 * 8;

type Pcm = { channels: Int16Array[]; sampleRate: number };

/** Reads 16-bit PCM WAV; returns null for anything else (left untouched). */
function readWav(buffer: ArrayBuffer): Pcm | null {
  const view = new DataView(buffer);
  if (buffer.byteLength < 44 || view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) return null;
  let offset = 12;
  let format: { channels: number; sampleRate: number; bits: number; tag: number } | null = null;
  while (offset + 8 <= buffer.byteLength) {
    const id = view.getUint32(offset, false);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 0x666d7420) {
      format = {
        tag: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === 0x64617461 && format) {
      if (format.bits !== 16 || (format.tag !== 1 && format.tag !== 0xfffe) || format.channels < 1) return null;
      const frames = Math.floor(Math.min(size, buffer.byteLength - body) / (2 * format.channels));
      const channels = Array.from({ length: Math.min(2, format.channels) }, () => new Int16Array(frames));
      for (let i = 0; i < frames; i++) {
        for (let c = 0; c < channels.length; c++) {
          channels[c][i] = view.getInt16(body + (i * format.channels + c) * 2, true);
        }
      }
      return { channels, sampleRate: format.sampleRate };
    }
    offset = body + size + (size % 2);
  }
  return null;
}

/** Large WAV results (Stable Audio returns ~21 MB per 2 min) become 128 kbps MP3. */
export function compressAudio(data: ArrayBuffer, mimeType: string): { data: ArrayBuffer; mimeType: string } {
  if (!mimeType.includes("wav")) return { data, mimeType };
  const pcm = readWav(data);
  if (!pcm) return { data, mimeType };

  const [left, right] = pcm.channels;
  const encoder = new Mp3Encoder(pcm.channels.length, pcm.sampleRate, MP3_KBPS);
  const parts: Uint8Array[] = [];
  for (let i = 0; i < left.length; i += BLOCK) {
    const chunk = encoder.encodeBuffer(left.subarray(i, i + BLOCK), right?.subarray(i, i + BLOCK));
    if (chunk.length) parts.push(chunk);
  }
  const tail = encoder.flush();
  if (tail.length) parts.push(tail);

  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return { data: out.buffer, mimeType: "audio/mpeg" };
}
