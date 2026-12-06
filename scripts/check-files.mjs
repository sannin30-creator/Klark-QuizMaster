// Проверка полноты репозитория: сравнивает файлы с docs/FILES_MANIFEST.txt (путь и контрольная сумма).
// Нужна, когда файлы загружали вручную через сайт: пропущенный или неверно перенесённый файл даёт непонятные ошибки сборки.
// Запуск: node scripts/check-files.mjs   (код выхода 1, если какого-то файла НЕТ; изменённые файлы только перечисляются)
// Обновить список после своих правок: node scripts/check-files.mjs --update
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(root, "docs", "FILES_MANIFEST.txt");
const SKIP_DIRS = new Set([".git", "node_modules", "target", "dist", "build-output"]);
const SKIP_PREFIXES = ["media/audio/", "frontend/public/media/", "frontend/src/lib/generated/", "backend/public/", "src-tauri/binaries/"];
const SKIP_FILES = new Set(["docs/FILES_MANIFEST.txt"]);
const TEXT = /\.(md|txt|ts|js|mjs|cjs|json|svelte|css|html|rs|toml|yml|yaml|bat|ps1|svg|lock|cspell|sh)$/i;

function hash(file) {
  let data = fs.readFileSync(file);
  if (TEXT.test(file) || path.basename(file).startsWith(".")) data = Buffer.from(data.toString("latin1").replace(/\r/g, ""), "latin1");
  return crypto.createHash("sha256").update(data).digest("hex").slice(0, 16);
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out); continue; }
    const rel = path.relative(root, path.join(dir, entry.name)).split(path.sep).join("/");
    if (SKIP_FILES.has(rel) || SKIP_PREFIXES.some((p) => rel.startsWith(p))) continue;
    out.push(rel);
  }
  return out.sort();
}

if (process.argv.includes("--update")) {
  fs.writeFileSync(manifestPath, walk(root).map((rel) => `${hash(path.join(root, rel))}  ${rel}`).join("\n") + "\n");
  console.log("Список обновлён: docs/FILES_MANIFEST.txt");
  process.exit(0);
}

if (!fs.existsSync(manifestPath)) { console.log("Нет docs/FILES_MANIFEST.txt, проверка пропущена."); process.exit(0); }
const missing = [];
const changed = [];
for (const line of fs.readFileSync(manifestPath, "utf8").split("\n")) {
  const match = line.match(/^([0-9a-f]{16})  (.+)$/);
  if (!match) continue;
  const file = path.join(root, match[2]);
  if (!fs.existsSync(file)) missing.push(match[2]);
  else if (hash(file) !== match[1]) changed.push(match[2]);
}
if (changed.length) { console.log(`Отличаются от выпущенной версии (${changed.length}), это нормально, если вы правили их сами:`); changed.forEach((f) => console.log("  ~ " + f)); }
if (missing.length) {
  console.log(`\nНЕ ХВАТАЕТ ФАЙЛОВ (${missing.length}). Загрузите их в те же папки:`);
  missing.forEach((f) => console.log("  - " + f));
  process.exit(1);
}
console.log("Все файлы на месте.");
