// Сценарий игры «Угадай мелодию» для ведущего (.doc), по образцу сценария викторины.
import { getMechanic } from "$lib/utils/melodyMechanics";
import { isPlayableItem } from "$lib/utils/melodyRounds";
import type { MelodyPackV2 } from "$lib/utils/melodyPackV2";
import type { ConcertSetup } from "$stores/concertStore";

const esc = (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");

const CSS = `
@page { size:A4; margin:1.65cm 1.7cm; }
  body{font-family:Arial,sans-serif;font-size:10.5pt;color:#111;line-height:1.15}
  h1{font-size:14pt;font-weight:bold;margin:0 0 8pt}
  h2{font-size:16pt;font-weight:bold;margin:18pt 0 8pt}
  h3{font-size:16pt;font-weight:bold;margin:8pt 0 8pt}
  p{margin:4pt 0}
  .title{text-align:center;font-size:36pt;font-weight:normal;line-height:1.05;margin:0 0 18pt}
  .field{margin:4pt 0}
  .label{font-weight:bold}
  .cover-table,.mode-table,.round-settings{width:100%;border-collapse:collapse;border:1px solid #777;margin:5pt 0 10pt}
  .cover-table td,.mode-table td,.round-settings td{border:1px solid #777;padding:4pt 6pt;vertical-align:top}
  .cover-table td:first-child{width:47%;font-weight:bold}
  .mode-table td:first-child{width:62%;font-weight:bold}
  .round-settings td:nth-child(1){width:39%;font-weight:bold}
  .round-settings td:nth-child(2){width:9%}
  .round-settings td:nth-child(3){width:43%;font-weight:bold}
  .round-settings td:nth-child(4){width:9%}
  .game-intro{page-break-before:always;page-break-after:always}
  .game-intro h2{margin-top:0}
  .game-intro-text{font-size:14pt;line-height:1.25;margin-top:10pt}
  .round{page-break-before:always}
  .round h2{margin-top:0}
  .round-intro{margin:5pt 0 9pt}
  .notes{margin:8pt 0 13pt}
  .line-wide{border-bottom:1px solid #999;height:24pt}
  .question{margin:12pt 0 16pt;page-break-inside:avoid}
  .qtitle{font-size:14pt;font-weight:bold;text-decoration:underline;margin:0 0 5pt}
  .qtype{font-size:10.5pt;font-style:italic;margin-bottom:7pt}
  .question-text{font-size:16pt;font-weight:bold;line-height:1.12;margin:6pt 0 8pt}
  .answers{margin-top:5pt}
  .answers-label{font-weight:bold}
  .answer{font-size:10.5pt;margin:2pt 0}
  .correct{font-weight:normal}
  .primary-answer{font-weight:900;border-left:4px solid #111;padding-left:7pt}
  .accepted-label{display:block;margin-top:5pt;font-weight:bold}
  .accepted-answer{margin-left:10pt;font-style:italic}
  .comment{font-size:10.5pt;margin-top:6pt}
  .special{font-weight:bold}
  .final{page-break-before:always}
  .marathon table{width:100%;border-collapse:collapse}
  .marathon td,.marathon th{border:1px solid #777;padding:1pt 3pt;vertical-align:top;text-align:left;line-height:1.05}
  .marathon p{margin:2pt 0}
`;
const field = (label: string, value: unknown) => `<div class="field"><span class="label">${esc(label)}:</span> ${esc(value)}</div>`;
const shown = (value: unknown) => (value === true ? "Да" : value === false ? "Нет" : value === undefined || value === "" ? "—" : String(value));
const short = (text: string, max: number) => (text.length > max ? `${text.slice(0, text.lastIndexOf(" ", max) > 0 ? text.lastIndexOf(" ", max) : max)}…` : text);

/** The marathon on a sheet of its own: every song with the note about it. */
function marathonSheet(title: string, round: MelodyPackV2["rounds"][number], shuffled: boolean) {
  const def = getMechanic(round.mechanic);
  const playable = round.groups.map((group) => ({ name: group.name, items: group.items.filter((item) => isPlayableItem(round.mechanic, item)) }));
  const count = playable.reduce((sum, group) => sum + group.items.length, 0);
  // the more songs, the smaller the letters and the shorter the notes, so that the tour stays on one page
  const size = count <= 25 ? 10 : count <= 40 ? 8.5 : count <= 60 ? 7 : 6;
  const limit = count <= 25 ? 400 : count <= 40 ? 170 : 100;
  const name = (item: (typeof playable)[number]["items"][number]) => String(item.fields.title || def.itemTitle(item.fields));
  let number = 0;
  const line = (item: (typeof playable)[number]["items"][number]) =>
    `<tr><td width="5%">${++number}</td><td width="35%"><b>${esc(name(item))}</b>${item.fields.artist ? ` — ${esc(item.fields.artist)}` : ""}</td><td width="60%">${esc(short(String(item.fields.comment ?? "").replace(/\s+/g, " "), limit))}</td></tr>`;
  const rows = shuffled
    ? playable.flatMap((group) => group.items).sort((a, b) => name(a).localeCompare(name(b), "ru")).map(line).join("")
    : playable.map((group) => `<tr><th colspan="3">Игрок / набор: ${esc(group.name)}</th></tr>${group.items.map(line).join("")}`).join("");
  return `<section class="round marathon" style="font-size:${size}pt"><h2>${esc(title)}</h2>
    <p>${shuffled ? "Песни перемешаны между игроками: список по алфавиту." : "Песни по наборам игроков."} Всего песен: ${count}.</p>
    <table><tr><th>№</th><th>Песня</th><th>Интересный факт</th></tr>${rows}</table></section>`;
}

export function buildMelodyHostScript(pack: MelodyPackV2, teams: string[], mode: string, concert: ConcertSetup, shuffled = false) {
  // every tour that has at least one ready question
  const rounds = pack.rounds.filter((round) => round.groups.some((group) => group.items.some((item) => isPlayableItem(round.mechanic, item))));
  let total = 0;
  const sections = rounds.map((round, index) => {
    const def = getMechanic(round.mechanic);
    const title = `ТУР ${index + 1}. ${round.name || def.title}`;
    const planned = concert.enabled ? concert.breaks.find((item) => item.blockId === round.id && item.enabled) : undefined;
    const show = planned ? `<p class="special">🎤 Концертный номер: ${esc(planned.title || "без названия")}</p>` : "";
    total += round.groups.reduce((sum, group) => sum + group.items.filter((item) => isPlayableItem(round.mechanic, item)).length, 0);
    if (round.mechanic === "marathon") return marathonSheet(title, round, shuffled) + show;
    let number = 0;
    const questions = round.groups.map((group) => {
      const items = group.items.filter((item) => isPlayableItem(round.mechanic, item)).map((item) => {
        const details = def.itemFields
          .filter((f) => ["text", "textarea", "number"].includes(f.kind) && !["title", "artist", "comment", "reveal_time"].includes(f.key) && item.fields[f.key] !== undefined && item.fields[f.key] !== "")
          .map((f) => field(f.label, item.fields[f.key])).join("");
        const answer = [item.fields.artist, item.fields.title].filter(Boolean).join(" — ") || def.itemTitle(item.fields);
        return `<section class="question"><div class="qtitle">Вопрос ${++number}</div><div class="qtype">Тип: ${esc(def.title)}</div>${details}
          <div class="answers"><div class="answers-label">Правильный ответ:</div><div class="answer primary-answer">${esc(answer)}</div></div>
          ${item.fields.comment ? `<div class="comment">Комментарий о песне: ${esc(item.fields.comment)}</div>` : ""}</section>`;
      }).join("");
      return items && (def.groupLabel ? `<h3>${esc(def.groupLabel)}: ${esc(group.name)}</h3>` : "") + items;
    }).join("");
    const cells = def.roundFields.map((f) => `<td>${esc(f.label)}</td><td>${esc(shown(round.settings[f.key] ?? f.def))}</td>`);
    const table = cells.map((cell, i) => (i % 2 ? "" : `<tr>${cell}${cells[i + 1] ?? "<td></td><td></td>"}</tr>`)).join("");
    return `<section class="round"><h2>${esc(title)}</h2>
      <div class="round-intro">Подводка к туру: ${esc(round.intro_text.trim() || "—")}</div><div class="round-intro">Правила: ${esc(def.rules)}</div>
      <table class="round-settings">${table}</table>
      <div class="notes"><b>Заметки ведущего по туру:</b><br><br><div class="line-wide"></div></div>${questions}${show}</section>`;
  }).join("");
  const name = pack.name || "Угадай мелодию";
  const places = Array.from({ length: Math.max(6, teams.length) }, (_, i) => `${i + 1}. ${teams[i] ? esc(teams[i]) : "______________________________"}`).join("<br>");
  const html = `<html><head><meta charset="utf-8"><style>${CSS}</style></head><body>
    <section class="cover"><h1>Сценарий для ведущего</h1><div class="title">${esc(name)}</div>
    <table class="cover-table"><tr><td>Название игры</td><td>${esc(name)}</td></tr><tr><td>Количество участников</td><td>${teams.length || "________________"}</td></tr><tr><td>Участники</td><td>${places}</td></tr></table>
    <h2>Общие сведения</h2>${field("Описание", pack.description || "—")}${field("Количество вопросов", total)}${field("Количество туров", rounds.length)}
    <h2>Сценарий текущего проведения</h2><table class="mode-table"><tr><td>Выбранный режим</td><td>${esc(mode)}</td></tr></table></section>
    ${sections}<section class="final"><h2>Финал и итоги</h2><div class="notes"><b>Заметки ведущего:</b><br><br><div class="line-wide"></div><div class="line-wide"></div></div></section></body></html>`;
  return { fileName: `Сценарий для ведущего — ${name.replace(/[\\/:*?"<>|]/g, "_")}.doc`, blob: new Blob(["\ufeff", html], { type: "application/msword;charset=utf-8" }) };
}
