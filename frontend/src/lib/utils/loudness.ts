/** Factor (0.2..1) that brings a loud recording down to the common loudness. Quiet ones are left as they are. */
const cache = new WeakMap<Blob, Promise<number>>();
export function loudnessGain(blob: Blob): Promise<number> {
  let found = cache.get(blob);
  if (!found) cache.set(blob, (found = measure(blob).catch(() => 1)));
  return found;
}
async function measure(blob: Blob): Promise<number> {
  const context = new OfflineAudioContext(1, 1, 22050);
  const data = (await context.decodeAudioData(await blob.arrayBuffer())).getChannelData(0);
  let sum = 0, count = 0;
  for (let i = 0; i < data.length; i += 16) if (Math.abs(data[i]) > 0.01) { sum += data[i] * data[i]; count++; }
  return count ? Math.max(0.2, Math.min(1, 0.12 / Math.sqrt(sum / count))) : 1;
}
