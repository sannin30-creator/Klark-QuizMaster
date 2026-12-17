// Режим администратора: исходные материалы из пака игры (.quizler или пак «Угадай мелодию») одним ZIP.
import { unzipSync } from "fflate";
import { createAssetArchive, themeSources } from "$lib/utils/themeAssetsExport";
import { importVisualPackBytes } from "$lib/visualPack";

export async function buildPackAssetsZip(file: Blob, title: string, toJpg?: Parameters<typeof createAssetArchive>[0]) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x7b) throw new Error("Это пак старого формата. Откройте его в редакторе, сохраните заново и повторите выгрузку.");
  let entries: Record<string, Uint8Array>;
  try { entries = unzipSync(bytes); } catch { throw new Error("Файл повреждён или не является паком игры."); }
  const manifest = entries["quiz.json"] ?? entries["melody.json"];
  if (!manifest) throw new Error("Файл не является паком игры.");

  // Имена и типы исходных файлов лежат в описании пака рядом с их uuid.
  const known = new Map<string, { name?: string; type?: string }>();
  const inline: [string, string][] = [];
  const walk = (value: unknown, label: string) => {
    if (typeof value === "string") { if (/^data:(image|audio|video|font)\//.test(value)) inline.push([value, label]); return; }
    if (!value || typeof value !== "object") return;
    const item = value as { uuid?: unknown; name?: unknown; type?: unknown; mime?: unknown };
    const own = typeof item.name === "string" && item.name ? item.name : label;
    if (typeof item.uuid === "string" && typeof item.name === "string") {
      known.set(item.uuid, { name: item.name, type: String(item.mime ?? item.type ?? "") });
    }
    for (const child of Object.values(value)) walk(child, own);
  };
  walk(JSON.parse(new TextDecoder().decode(manifest)), "файл");

  const archive = createAssetArchive(toJpg);
  for (const [path, data] of Object.entries(entries)) {
    if (path.endsWith("/") || path.endsWith(".json")) continue;
    if (path.endsWith(".klarkpack")) {
      try {
        const sources: [string, string, string][] = [];
        themeSources(importVisualPackBytes(data), (src, name, used) => { if (src) sources.push([src, name, used]); });
        for (const source of sources) await archive.addSource(...source);
      } catch (error) { archive.fail(path, error instanceof Error ? error.message : "повреждён"); }
      continue;
    }
    const base = path.split("/").pop()!;
    const meta = known.get(base) ?? known.get(base.replace(/\.[^.]+$/, ""));
    await archive.addBytes(data, meta?.name || base, path, meta?.type);
  }
  for (const [src, label] of inline) await archive.addSource(src, label, "из описания пака");
  return archive.finish(`Пак: ${title}`);
}
