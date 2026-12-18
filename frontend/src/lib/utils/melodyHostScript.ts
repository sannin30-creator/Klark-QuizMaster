// Сценарий игры «Угадай мелодию» для ведущего (.doc), по образцу сценария викторины.
import { getMechanic } from "$lib/utils/melodyMechanics";
import { isPlayableItem } from "$lib/utils/melodyRounds";
import type { MelodyPackV2 } from "$lib/utils/melodyPackV2";
import type { ConcertSetup } from "$stores/concertStore";

const esc = (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
const row = (label: string, value: unknown) => `<p><b>${esc(label)}:</b> ${esc(value)}</p>`;

export function buildMelodyHostScript(pack: MelodyPackV2, teams: string[], mode: string, concert: ConcertSetup) {
  // все туры, где есть хотя бы один готовый вопрос (в том числе классика)
  const rounds = pack.rounds.filter((round) => round.groups.some((group) => group.items.some((item) => isPlayableItem(round.mechanic, item))));
  const sections = rounds.map((round, index) => {
    const def = getMechanic(round.mechanic);
    let number = 0;
    const groups = round.groups.map((group) => {
      const items = group.items.filter((item) => isPlayableItem(round.mechanic, item)).map((item) => {
        const fields = def.itemFields
          .filter((field) => ["text", "textarea", "number"].includes(field.kind) && field.key !== "reveal_time" && item.fields[field.key] !== undefined && item.fields[field.key] !== "")
          .map((field) => row(field.label, item.fields[field.key])).join("");
        return `<h3>${++number}. ${esc(def.itemTitle(item.fields))}</h3>${fields}`;
      }).join("");
      return items && (def.groupLabel ? `<h2>${esc(def.groupLabel)}: ${esc(group.name)}</h2>` : "") + items;
    }).join("");
    const settings = def.roundFields.map((field) => row(field.label, round.settings[field.key] ?? field.def ?? "—")).join("");
    const planned = concert.enabled ? concert.breaks.find((item) => item.blockId === round.id && item.enabled) : undefined;
    return `<h1 style="page-break-before:always">Тур ${index + 1}. ${esc(round.name || def.title)}</h1>
      ${row("Тип тура", def.title)}${round.intro_text.trim() ? row("Подводка ведущего", round.intro_text) : ""}${row("Правила", def.rules)}${settings}${groups}
      ${planned ? `<h2>🎤 Концертный номер: ${esc(planned.title || "без названия")}</h2>` : ""}`;
  }).join("");
  const name = pack.name || "Угадай мелодию";
  const html = `<html><head><meta charset="utf-8"><style>body{font-family:Calibri,sans-serif;font-size:12pt}h1{font-size:18pt}h3{margin-bottom:4pt}p{margin:2pt 0}</style></head><body>
    <h1>Сценарий для ведущего</h1>${row("Игра", name)}${row("Описание", pack.description || "—")}${row("Режим", mode)}${row("Участники", teams.join(", ") || "________________")}${row("Количество туров", rounds.length)}
    ${sections}<h1>Финал и итоги</h1><p>Заметки ведущего:</p><p>__________________________________________</p></body></html>`;
  return { fileName: `Сценарий для ведущего — ${name.replace(/[\\/:*?"<>|]/g, "_")}.doc`, blob: new Blob(["\ufeff", html], { type: "application/msword;charset=utf-8" }) };
}
