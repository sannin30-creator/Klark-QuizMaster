// Length of an audio file in milliseconds (null when the browser cannot read it).
// A question that has music lasts exactly as long as this music.

export function measureAudioMs(blob: Blob, timeoutMs = 8000): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio();
    let done = false;
    const finish = (value: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      audio.removeAttribute("src");
      audio.load();
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      const seconds = audio.duration;
      finish(Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null);
    };
    audio.onerror = () => finish(null);
    audio.src = url;
  });
}

/** The question time can be from 1 second to 30 minutes (the same limits as the server). */
export function clampQuestionMs(ms: number): number {
  return Math.min(1_800_000, Math.max(1_000, Math.round(ms)));
}

/** Question uuid -> length of its music, for the questions that have music. Files that cannot be read are left out. */
export async function measureQuestionAudio(
  questions: { audio?: { uuid: string } | null }[],
  media: { uuid: string; blob: Blob }[]
): Promise<Record<string, number>> {
  const result: Record<string, number> = {};
  const wanted = [...new Set(questions.map((question) => question.audio?.uuid).filter((uuid): uuid is string => !!uuid))];
  await Promise.all(wanted.map(async (uuid) => {
    const item = media.find((entry) => entry.uuid === uuid);
    if (!item) return;
    const ms = await measureAudioMs(item.blob);
    if (ms) result[uuid] = clampQuestionMs(ms);
  }));
  return result;
}
