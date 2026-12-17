// Режим администратора: выгрузка исходных материалов визуальной темы (картинки, видео, шрифты) в ZIP.
import { strToU8, zipSync } from "fflate";
import type { VisualTheme } from "$lib/visualTheme";

type ToJpg = (blob: Blob) => Promise<Uint8Array>;

/** Расширение по содержимому файла: имя и MIME в паке могут быть неточными. */
function extensionOf(b: Uint8Array): string {
  const at = (from: number, text: string) => [...text].every((c, i) => b[from + i] === c.charCodeAt(0));
  if (b[0] === 0xff && b[1] === 0xd8) return "jpg";
  if (at(1, "PNG")) return "png";
  if (at(0, "GIF8")) return "gif";
  if (at(0, "RIFF") && at(8, "WEBP")) return "webp";
  if (at(4, "ftyp")) return at(8, "M4A") ? "m4a" : at(8, "qt") ? "mov" : "mp4";
  if (at(0, "ID3") || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return "mp3";
  if (at(0, "RIFF") && at(8, "WAVE")) return "wav";
  if (at(0, "OggS")) return "ogg";
  if (at(0, "fLaC")) return "flac";
  if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return "aac";
  if (at(0, "BM")) return "bmp";
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm";
  if (at(0, "wOF2")) return "woff2";
  if (at(0, "wOFF")) return "woff";
  if (at(0, "OTTO")) return "otf";
  if (b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) return "ttf";
  const head = new TextDecoder().decode(b.slice(0, 300));
  return head.includes("<svg") ? "svg" : "bin";
}

/** JPG не умеет прозрачность, поэтому прозрачные места заливаются белым. */
async function canvasJpg(blob: Blob): Promise<Uint8Array> {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth || 1024;
    canvas.height = image.naturalHeight || 1024;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const jpg = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.95));
    if (!jpg) throw new Error("jpg");
    return new Uint8Array(await jpg.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function themeSources(theme: VisualTheme, add: (src: string | null | undefined, name: string, used: string) => void) {
  for (const [kind, screen] of Object.entries(theme.screens ?? {})) {
    add(screen?.background_image, `фон_${kind}`, `тема «${theme.name}», фон экрана «${kind}»`);
    for (const item of screen?.decorations ?? []) add(item.src, item.name, `тема «${theme.name}», элемент экрана «${kind}»`);
  }
  for (const item of theme.decorations ?? []) add(item.src, item.name, `тема «${theme.name}», общий элемент`);
  for (const [role, font] of [["общий", theme.font] as const, ...Object.entries(theme.fonts ?? {})]) add(font?.dataUrl, font?.name ?? "шрифт", `тема «${theme.name}», шрифт «${role}»`);
}

export function createAssetArchive(toJpg: ToJpg = canvasJpg) {
  const files: Record<string, Uint8Array> = {};
  const report: string[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  let count = 0;
  const put = (folder: string, name: string, ext: string, bytes: Uint8Array) => {
    const base = name.replace(/\.(jpe?g|a?png|gif|webp|svg|bmp|mp4|webm|mov|mp3|wav|ogg|flac|m4a|aac|woff2?|ttf|otf)$/i, "").replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_").slice(0, 80) || "файл";
    let path = `${folder}/${base}.${ext}`;
    for (let i = 2; files[path]; i++) path = `${folder}/${base} (${i}).${ext}`;
    files[path] = bytes;
    return path;
  };
  async function addBytes(bytes: Uint8Array, name: string, used: string, mime = "") {
    let ext = extensionOf(bytes);
    if (ext === "mp4" && mime.startsWith("audio/")) ext = "m4a";
    if (ext === "webm" && mime.startsWith("audio/")) ext = "weba";
    if (ext === "bin") { problems.push(`${name}: неизвестный формат, сохранён как есть`); ext = name.match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? "bin"; }
    const paths: string[] = [];
    if (["woff2", "woff", "ttf", "otf"].includes(ext)) paths.push(put("шрифты", name, ext, bytes));
    else if (["mp3", "wav", "ogg", "flac", "m4a", "aac", "weba"].includes(ext)) paths.push(put("музыка_и_звуки", name, ext, bytes));
    else if (["mp4", "webm", "mov"].includes(ext)) paths.push(put("видео", name, ext, bytes));
    else if (ext === "gif") paths.push(put("анимации", name, ext, bytes));
    else if (ext === "jpg") paths.push(put("картинки", name, ext, bytes));
    else if (["png", "webp", "svg", "bmp"].includes(ext)) {
      // исходный файл сохраняется всегда: в JPG теряются прозрачность и анимация
      paths.push(put("картинки_оригиналы", name, ext, bytes));
      try { paths.push(put("картинки", name, "jpg", await toJpg(new Blob([bytes as BlobPart], { type: ext === "svg" ? "image/svg+xml" : `image/${ext}` })))); }
      catch { problems.push(`${name}: не удалось сделать копию в JPG, оригинал сохранён`); }
    } else paths.push(put("прочее", name, ext, bytes));
    count++;
    report.push(`${paths.join(", ")} — ${used}`);
  }
  return {
    addBytes,
    fail: (name: string, reason: string) => problems.push(`${name}: не извлечён (${reason})`),
    /** Ссылка из темы (data: или путь встроенного ресурса); повторы пропускаются. */
    async addSource(src: string, name: string, used: string) {
      if (seen.has(src)) return;
      seen.add(src);
      try {
        const response = await fetch(src);
        if (!response.ok) throw new Error(String(response.status));
        const mime = src.match(/^data:([^;,]+)/)?.[1] ?? "";
        await addBytes(new Uint8Array(await response.arrayBuffer()), name, used, mime);
      } catch (error) {
        problems.push(`${name}: не извлечён (${error instanceof Error ? error.message : "ошибка"})`);
      }
    },
    finish(title: string) {
      const text = [title, "", ...report, "", ...(problems.length ? ["Замечания:", ...problems] : [])].join("\r\n");
      files["СОСТАВ.txt"] = strToU8("\ufeff" + text);
      return { bytes: zipSync(files, { level: 0 }), count, problems };
    }
  };
}

/** Тема должна быть уже восстановлена через prepareThemeForGame. */
export async function buildThemeAssetsZip(theme: VisualTheme, toJpg: ToJpg = canvasJpg) {
  const archive = createAssetArchive(toJpg);
  const sources: [string, string, string][] = [];
  themeSources(theme, (src, name, used) => { if (src) sources.push([src, name, used]); });
  for (const source of sources) await archive.addSource(...source);
  return archive.finish(`Тема: ${theme.name}`);
}
