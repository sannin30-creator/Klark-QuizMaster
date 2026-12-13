// v1.15: plays the first notes of a melody with a piano-like sound made by Web Audio (no sound files needed).
import type { MidiNote } from "$lib/utils/melodyMidi";

export interface PianoPlayback {
  /** Stops the sound at once. */
  stop: () => void;
  /** How many seconds the played notes last. */
  seconds: number;
}

const frequency = (pitch: number) => 440 * Math.pow(2, (pitch - 69) / 12);

/** Plays the first `count` notes keeping their rhythm. `onEnd` is called when the last of them died away (not after stop()). */
export function playPiano(context: AudioContext, notes: MidiNote[], count: number, volume: number, onEnd?: () => void): PianoPlayback {
  const played = notes.slice(0, Math.max(0, count));
  const master = context.createGain();
  master.gain.value = Math.max(0, Math.min(1, volume)) * 0.35;
  master.connect(context.destination);
  const nodes: OscillatorNode[] = [];
  if (played.length === 0) { onEnd?.(); return { stop: () => master.disconnect(), seconds: 0 }; }

  const startAt = context.currentTime + 0.08;
  const origin = played[0].time;
  let finishes = startAt;
  for (const note of played) {
    const when = startAt + (note.time - origin);
    const hold = Math.min(Math.max(note.duration, 0.28), 2.4);
    const ring = hold + 0.5;
    const peak = 0.25 + (note.velocity / 127) * 0.75;
    const base = frequency(note.pitch);
    for (const [multiple, level, shape] of [[1, 1, "triangle"], [2, 0.32, "sine"], [3, 0.12, "sine"], [4, 0.05, "sine"]] as const) {
      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.type = shape;
      osc.frequency.value = base * multiple;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(peak * level, when + 0.008);
      gain.gain.exponentialRampToValueAtTime(peak * level * 0.35, when + Math.min(hold, 0.5));
      gain.gain.exponentialRampToValueAtTime(0.0001, when + ring);
      osc.connect(gain);
      gain.connect(master);
      osc.start(when);
      osc.stop(when + ring + 0.05);
      nodes.push(osc);
    }
    finishes = Math.max(finishes, when + ring);
  }
  const seconds = finishes - context.currentTime;
  let timer: ReturnType<typeof setTimeout> | null = onEnd ? setTimeout(() => { timer = null; onEnd(); }, Math.max(0, seconds * 1000)) : null;
  return {
    seconds,
    stop: () => {
      if (timer) { clearTimeout(timer); timer = null; }
      for (const osc of nodes) { try { osc.stop(); } catch { /* already stopped */ } }
      master.disconnect();
    }
  };
}
