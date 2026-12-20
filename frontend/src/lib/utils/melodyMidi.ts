// v1.15: reads a standard MIDI file (format 0 or 1) and gives ONE melody: a list of notes with the time of their start and the length.
// The author puts a MIDI with a single part into the pack; if there are several parts, the one with the most notes is taken
// (the drums are skipped), and chords are reduced to their highest note. No browser APIs here, so it can be tested in Node.

export interface MidiNote {
  /** seconds from the start of the file */
  time: number;
  /** seconds */
  duration: number;
  /** MIDI number of the note (60 = middle C) */
  pitch: number;
  /** 1-127 */
  velocity: number;
}

/** The loudness (1-127) up to which a note is a rest and not counted. */
const SILENT_VELOCITY = 3;
/** How many ticks of a gap still count as "the same note goes on" (rounding of editors). */
const TIE_TOLERANCE_TICKS = 2;

interface RawNote { tick: number; endTick: number; pitch: number; velocity: number }

class Reader {
  pos = 0;
  constructor(private readonly data: Uint8Array) {}
  get done(): boolean { return this.pos >= this.data.length; }
  u8(): number {
    if (this.pos >= this.data.length) throw new Error("Файл MIDI оборван.");
    return this.data[this.pos++];
  }
  u16(): number { return (this.u8() << 8) | this.u8(); }
  u32(): number { return ((this.u8() << 24) | (this.u8() << 16) | (this.u8() << 8) | this.u8()) >>> 0; }
  vlq(): number {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const byte = this.u8();
      value = (value << 7) | (byte & 0x7f);
      if ((byte & 0x80) === 0) return value;
    }
    throw new Error("Файл MIDI повреждён.");
  }
  skip(count: number) { this.pos += count; }
  text(length: number): string {
    let result = "";
    for (let i = 0; i < length; i++) result += String.fromCharCode(this.u8());
    return result;
  }
}

/** All the notes of the best part of the file, in the order they sound. */
/** Where the MIDI data begins: usually 0, but RIFF (.rmi) files and some downloads have a header in front of "MThd". */
export function midiOffset(bytes: Uint8Array): number {
  const limit = Math.min(bytes.length - 4, 64);
  for (let i = 0; i <= limit; i++) if (bytes[i] === 0x4d && bytes[i + 1] === 0x54 && bytes[i + 2] === 0x68 && bytes[i + 3] === 0x64) return i;
  return -1;
}

export interface ParseOptions {
  /** A note that starts where the same note ends (a tie) is one long note and is counted once. */
  mergeTies?: boolean;
}

export function parseMidi(input: Uint8Array, options: ParseOptions = {}): MidiNote[] {
  const mergeTies = options.mergeTies !== false;
  const offset = midiOffset(input);
  if (offset < 0) throw new Error("Это не MIDI-файл.");
  const bytes = offset ? input.subarray(offset) : input;
  const reader = new Reader(bytes);
  if (reader.text(4) !== "MThd") throw new Error("Это не MIDI-файл.");
  const headerLength = reader.u32();
  const format = reader.u16();
  const trackCount = reader.u16();
  const division = reader.u16();
  reader.skip(Math.max(0, headerLength - 6));
  if (format > 2) throw new Error("Такой формат MIDI не поддерживается.");

  const tempos: { tick: number; micros: number }[] = [];
  const parts = new Map<string, RawNote[]>();
  const drumParts = new Map<string, RawNote[]>();

  for (let t = 0; t < trackCount && !reader.done; t++) {
    const chunk = reader.text(4);
    const length = reader.u32();
    const end = reader.pos + length;
    if (chunk !== "MTrk") { reader.pos = end; continue; }
    let tick = 0;
    let running = 0;
    const open = new Map<string, RawNote>();
    try {
    while (reader.pos < end) {
      tick += reader.vlq();
      let status = reader.u8();
      if (status < 0x80) { reader.pos -= 1; status = running; if (!status) throw new Error("Файл MIDI повреждён."); }
      if (status === 0xff) {
        const type = reader.u8();
        const size = reader.vlq();
        if (type === 0x51 && size === 3) tempos.push({ tick, micros: (reader.u8() << 16) | (reader.u8() << 8) | reader.u8() });
        else reader.skip(size);
        continue;
      }
      if (status === 0xf0 || status === 0xf7) { reader.skip(reader.vlq()); continue; }
      if (status >= 0xf1) { reader.skip(status === 0xf2 ? 2 : status === 0xf1 || status === 0xf3 ? 1 : 0); continue; }
      running = status;
      const kind = status & 0xf0;
      const channel = status & 0x0f;
      const first = reader.u8();
      const second = kind === 0xc0 || kind === 0xd0 ? 0 : reader.u8();
      const target = channel === 9 ? drumParts : parts; // the drums are used only if there is nothing else
      const key = `${t}:${channel}:${first}`;
      if (kind === 0x90 && second > 0) {
        const previous = open.get(key);
        if (previous) previous.endTick = tick;
        const note: RawNote = { tick, endTick: tick, pitch: first, velocity: second };
        open.set(key, note);
        const part = `${t}:${channel}`;
        if (!target.has(part)) target.set(part, []);
        target.get(part)!.push(note);
      } else if (kind === 0x80 || (kind === 0x90 && second === 0)) {
        const note = open.get(key);
        if (note) { note.endTick = tick; open.delete(key); }
      }
    }
    } catch (error) {
      // a damaged or cut off track: the notes read so far are kept
      if (parts.size === 0 && drumParts.size === 0 && t === trackCount - 1) throw error;
    }
    reader.pos = end;
    for (const note of open.values()) if (note.endTick <= note.tick) note.endTick = tick;
  }

  // ticks -> seconds through the tempo map
  tempos.sort((a, b) => a.tick - b.tick);
  const smpte = (division & 0x8000) !== 0;
  const toSeconds = (tick: number): number => {
    if (smpte) {
      const framesPerSecond = 256 - (division >> 8);
      return tick / (framesPerSecond * (division & 0xff));
    }
    const ticksPerQuarter = division || 480;
    let seconds = 0;
    let lastTick = 0;
    let micros = 500000;
    for (const tempo of tempos) {
      if (tempo.tick >= tick) break;
      seconds += ((tempo.tick - lastTick) / ticksPerQuarter) * (micros / 1e6);
      lastTick = tempo.tick;
      micros = tempo.micros;
    }
    return seconds + ((tick - lastTick) / ticksPerQuarter) * (micros / 1e6);
  };

  // Only sounding notes are counted: a "note" that is silent (almost zero loudness) or has no length is how some editors write a rest.
  const audible = (list: RawNote[]) => list.filter((note) => note.velocity > SILENT_VELOCITY && note.endTick > note.tick);
  let best: RawNote[] = [];
  for (const list of (parts.size ? parts : drumParts).values()) { const real = audible(list); if (real.length > best.length) best = real; }
  if (best.length === 0) throw new Error("В MIDI-файле нет звучащих нот.");

  // a chord is reduced to its highest note
  const byTick = new Map<number, RawNote>();
  for (const note of best) {
    const present = byTick.get(note.tick);
    if (!present || note.pitch > present.pitch) byTick.set(note.tick, note);
  }
  const ordered = [...byTick.values()].sort((a, b) => a.tick - b.tick);
  // Tied notes: the same pitch that begins at (or before) the end of the previous note just prolongs it.
  const sounding: RawNote[] = [];
  for (const note of ordered) {
    const last = sounding[sounding.length - 1];
    if (mergeTies && last && last.pitch === note.pitch && note.tick <= last.endTick + TIE_TOLERANCE_TICKS) last.endTick = Math.max(last.endTick, note.endTick);
    else sounding.push({ ...note });
  }
  return sounding
    .map((note) => {
      const time = toSeconds(note.tick);
      return { time, duration: Math.max(0.08, toSeconds(Math.max(note.endTick, note.tick)) - time), pitch: note.pitch, velocity: note.velocity };
    })
    .filter((note) => Number.isFinite(note.time) && Number.isFinite(note.duration));
}
