// The type (MIME) of an audio or video file. A wrong type makes the browser refuse a perfectly good file
// (MEDIA_ERR_SRC_NOT_SUPPORTED, "code=4"), so the real type is read from the first bytes of the file; the file name and the
// type reported by the system are only used when the bytes are not recognised.

export type MediaKindName = "audio" | "video";

const textAt = (bytes: Uint8Array, from: number, length: number) =>
  String.fromCharCode(...Array.from(bytes.subarray(from, from + length)));

/** The type found in the first bytes of a file, or null. */
export function sniffMediaMime(bytes: Uint8Array, kind: MediaKindName): string | null {
  if (bytes.length < 4) return null;
  if (textAt(bytes, 0, 4) === "RIFF" && textAt(bytes, 8, 4) === "WAVE") return "audio/wav";
  if (textAt(bytes, 0, 4) === "OggS") return kind === "video" ? "video/ogg" : "audio/ogg";
  if (textAt(bytes, 0, 4) === "fLaC") return "audio/flac";
  if (textAt(bytes, 0, 3) === "ID3") return "audio/mpeg";
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return (bytes[1] & 0x06) === 0 ? "audio/aac" : "audio/mpeg";
  if (bytes.length >= 12 && textAt(bytes, 4, 4) === "ftyp") {
    const brand = textAt(bytes, 8, 4);
    return /^(M4A |M4B |F4A )/.test(brand) ? "audio/mp4" : "video/mp4";
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return kind === "audio" ? "audio/webm" : "video/webm";
  return null;
}

const BY_EXTENSION: Record<string, string> = {
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", m4a: "audio/mp4",
  aac: "audio/aac", flac: "audio/flac", weba: "audio/webm",
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", mkv: "video/x-matroska", ogv: "video/ogg"
};

/** The type by the extension of the file name. */
export function guessMediaMime(name: string, kind: MediaKindName): string {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return BY_EXTENSION[ext] ?? (kind === "audio" ? "audio/mpeg" : "video/mp4");
}
