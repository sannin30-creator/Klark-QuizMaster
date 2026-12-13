// v1.15: plays a fragment backwards. The file of the author is not changed: the program turns the decoded sound around in memory
// and gives it to the player as a temporary WAV.

/** The samples of every channel in the opposite order (new arrays, the sources stay as they are). */
export function reverseSamples(channels: Float32Array[]): Float32Array[] {
  return channels.map((channel) => {
    const result = new Float32Array(channel.length);
    for (let i = 0, j = channel.length - 1; j >= 0; i++, j--) result[i] = channel[j];
    return result;
  });
}

/** 16-bit PCM WAV of the channels. */
export function encodeWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  const count = channels.length;
  const length = count > 0 ? channels[0].length : 0;
  const bytes = new Uint8Array(44 + length * count * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, "RIFF");
  view.setUint32(4, 36 + length * count * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, count, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * count * 2, true);
  view.setUint16(32, count * 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, length * count * 2, true);
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < count; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return bytes;
}

/** The sound of the file played backwards, as a WAV blob. Throws when the browser cannot read the file. */
export async function reverseAudioBlob(blob: Blob): Promise<Blob> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    const channels: Float32Array[] = [];
    for (let i = 0; i < decoded.numberOfChannels; i++) channels.push(decoded.getChannelData(i));
    return new Blob([encodeWav(reverseSamples(channels), decoded.sampleRate).buffer as ArrayBuffer], { type: "audio/wav" });
  } finally {
    void context.close();
  }
}
