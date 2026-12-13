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
export function parseMidi(bytes: Uint8Array): MidiNote[] {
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

  for (let t = 0; t < trackCount && !reader.done; t++) {
    const chunk = reader.text(4);
    const length = reader.u32();
    const end = reader.pos + length;
    if (chunk !== "MTrk") { reader.pos = end; continue; }
    let tick = 0;
    let running = 0;
    const open = new Map<string, RawNote>();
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
      running = status;
      const kind = status & 0xf0;
      const channel = status & 0x0f;
      const first = reader.u8();
      const second = kind === 0xc0 || kind === 0xd0 ? 0 : reader.u8();
      if (channel === 9) continue; // drums
      const key = `${t}:${channel}:${first}`;
      if (kind === 0x90 && second > 0) {
        const previous = open.get(key);
        if (previous) previous.endTick = tick;
        const note: RawNote = { tick, endTick: tick, pitch: first, velocity: second };
        open.set(key, note);
        const part = `${t}:${channel}`;
        if (!parts.has(part)) parts.set(part, []);
        parts.get(part)!.push(note);
      } else if (kind === 0x80 || (kind === 0x90 && second === 0)) {
        const note = open.get(key);
        if (note) { note.endTick = tick; open.delete(key); }
      }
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

  let best: RawNote[] = [];
  for (const list of parts.values()) if (list.length > best.length) best = list;
  if (best.length === 0) throw new Error("В MIDI-файле нет нот.");

  // a chord is reduced to its highest note
  const byTick = new Map<number, RawNote>();
  for (const note of best) {
    const present = byTick.get(note.tick);
    if (!present || note.pitch > present.pitch) byTick.set(note.tick, note);
  }
  return [...byTick.values()]
    .sort((a, b) => a.tick - b.tick)
    .map((note) => {
      const time = toSeconds(note.tick);
      return { time, duration: Math.max(0.08, toSeconds(Math.max(note.endTick, note.tick)) - time), pitch: note.pitch, velocity: note.velocity };
    });
}
