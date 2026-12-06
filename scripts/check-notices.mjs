// Проверка лицензионных заметок: все аудиофайлы из media/manifest.json должны быть описаны в THIRD_PARTY_NOTICES.md,
// а поля «ЗАПОЛНИТЬ» заменены. Это напоминание, а не часть сборки: сборка из-за него не падает.
// Запуск: pnpm run notices:check   (код выхода 1, если что-то не заполнено)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "media", "manifest.json"), "utf8"));
const notices = fs.readFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), "utf8");
const problems = [];

for (const asset of manifest.assets ?? []) {
  if (asset.type !== "audio") continue;
  const name = path.basename(asset.file);
  const row = notices.split("\n").find((line) => line.startsWith("|") && line.includes(name));
  if (!row) problems.push(`Нет строки в THIRD_PARTY_NOTICES.md для ${name}`);
  else if (row.includes("ЗАПОЛНИТЬ")) problems.push(`Не заполнены автор, источник или лицензия для ${name}`);
  if (!fs.existsSync(path.join(root, "media", asset.file))) problems.push(`Нет файла media/${asset.file}`);
}

if (problems.length) {
  console.log("Лицензионные заметки не готовы:");
  for (const p of problems) console.log(" - " + p);
  process.exit(1);
}
console.log("Лицензионные заметки в порядке.");
