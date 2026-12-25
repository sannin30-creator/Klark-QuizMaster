import { pickQuizFolder, saveLocalFile } from "$lib/api/http";
import { errorDialog, successDialog } from "$stores/dialogStore.svelte.ts";
import type { CreateData } from "$api/models";
import { QuestionType } from "$api/models";
import type { StoredMedia } from "$stores/mediaStore";
import type { StoredImage } from "$stores/imageStore";
import { startDownload } from "$lib/utils/file";

const esc = (value: unknown): string => String(value ?? "")
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

function minutesSeconds(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m ? `${m} мин ${s.toString().padStart(2, "0")} сек` : `${s} сек`;
}

function typeName(type: QuestionType): string {
  return ({
    [QuestionType.Single]: "Один правильный ответ",
    [QuestionType.Multiple]: "Несколько правильных ответов",
    [QuestionType.TrueFalse]: "Верно / неверно",
    [QuestionType.Typer]: "Ввод ответа"
  } as Record<QuestionType, string>)[type];
}

function correctAnswers(question: CreateData["questions"][number]): string[] {
  if (question.ty === QuestionType.TrueFalse) return [question.answer ? "Верно" : "Неверно"];
  if (question.ty === QuestionType.Typer) {
    return question.answers.map((answer) => String(answer ?? "").trim()).filter(Boolean);
  }
  return question.answers
    .filter((answer) => answer.correct)
    .map((answer) => answer.value)
    .map((value) => String(value ?? "").trim())
    .filter(Boolean);
}

export interface HostScriptRuntimeOptions {
  mode?: "standard" | "first" | "paper";
  operatorIntermediateResults?: boolean;
  operatorIntermediateRounds?: Record<string, boolean>;
  operatorRevealResults?: boolean;
  operatorRevealRounds?: Record<string, boolean>;
  showRoundResultsAtEnd?: boolean;
  paperSubmissionSeconds?: number;
  paperTimerMode?: "round" | "question";
  paperAnswerTimeValue?: number;
  paperGradingEnabled?: boolean;
  paperGradingRounds?: Record<string, boolean>;
  paperGradingTimerEnabled?: boolean;
  paperGradingMinutes?: number;
  paperShowIntermediateResults?: boolean;
  paperIntermediateRounds?: Record<string, boolean>;
  paperRevealRounds?: Record<string, boolean>;
  paperRepeatEnabled?: boolean;
  paperRepeatSeconds?: number;
  paperRoundSettings?: Record<string, { repeat: boolean; repeatSeconds: number }>;
}

export function createHostScriptDoc(data: CreateData, images: StoredImage[], media: StoredMedia[], runtime?: HostScriptRuntimeOptions): Blob {
  const rounds = data.blocks.length > 0 ? data.blocks : [{
    id: "__no_round__", name: "Вопросы без тура", show_correct_answers: data.no_block_settings.show_correct_answers,
    background_audio: data.no_block_settings.background_audio, answer_audio: data.no_block_settings.answer_audio,
    answer_time: data.no_block_settings.answer_time, show_intermediate_results: data.no_block_settings.show_intermediate_results,
    intro_text: data.no_block_settings.intro_text, intro_image: data.no_block_settings.intro_image,
    points: 0, three_plus_one: false, blitz: false, three_plus_one_groups: []
  }];

  let questionNumber = 0;
  const roundSections = rounds.map((round, roundIndex) => {
    const questions = data.questions.filter((question) => round.id === "__no_round__" ? question.block_id === null : question.block_id === round.id);
    const special = [round.three_plus_one ? "3 + 1" : "", round.blitz ? "×2" : ""].filter(Boolean).join(" · ");
    const settingsKey = round.id === "__no_round__" ? "__main__" : round.id;
    // The operator's choice only: a tour that was not ticked shows no answers (the pack's own flag is not consulted).
    const revealEnabled = runtime
      ? (runtime.operatorRevealResults ? !!(runtime.mode === "paper" ? runtime.paperRevealRounds : runtime.operatorRevealRounds)?.[settingsKey] : false)
      : round.show_correct_answers;
    const intermediateEnabled = runtime?.mode === "paper"
      ? (runtime.paperIntermediateRounds && Object.prototype.hasOwnProperty.call(runtime.paperIntermediateRounds, settingsKey)
        ? runtime.paperIntermediateRounds[settingsKey]
        : runtime.operatorIntermediateRounds && Object.prototype.hasOwnProperty.call(runtime.operatorIntermediateRounds, settingsKey)
          ? runtime.operatorIntermediateRounds[settingsKey]
          : (runtime.paperShowIntermediateResults ?? runtime.operatorIntermediateResults ?? round.show_intermediate_results))
      : round.show_intermediate_results;
    const repeatEnabled = runtime?.paperRoundSettings?.[settingsKey]?.repeat ?? runtime?.paperRepeatEnabled ?? false;
    const questionTimeSeconds = Math.max(1, Math.round(Number(round.answer_time ?? runtime?.paperAnswerTimeValue ?? 30000) / (Number(round.answer_time) > 1000 ? 1000 : 1)));
    const questionsHtml = questions.map((question) => {
      questionNumber += 1;
      const answers = question.ty === QuestionType.TrueFalse
        ? `<div class="answers"><div class="answers-label">Правильный ответ:</div><div class="answer">${esc(question.answer ? "Верно" : "Неверно")}</div></div>`
        : question.ty === QuestionType.Typer
          ? (() => {
              const accepted = correctAnswers(question);
              const primary = accepted[0] ?? "—";
              const alternatives = accepted.slice(1);
              return `<div class="answers"><div class="answers-label">Правильный ответ:</div><div class="answer primary-answer">${esc(primary)}</div>${alternatives.length ? `<div class="answers-label accepted-label">Также принимаются как правильные:</div>${alternatives.map((answer) => `<div class="answer accepted-answer">${esc(answer)}</div>`).join("")}` : ""}</div>`;
            })()
          : `<div class="answers"><div class="answers-label">Варианты ответа:</div>${question.answers.map((answer, i) => `<div class="answer ${answer.correct ? "correct" : ""}">${i + 1}. ${esc(answer.value)}${answer.correct ? " — ПРАВИЛЬНЫЙ" : ""}</div>`).join("")}</div>`;
      const qComment = question.reveal_comment_enabled && question.reveal_comment.trim()
        ? `<div class="comment">Комментарий к правильному ответу: ${esc(question.reveal_comment).replace(/\n/g, "<br>")}</div>`
        : `<div class="comment">Комментарий к правильному ответу: —</div>`;
      return `<section class="question">
        <div class="qtitle">Вопрос ${questionNumber}</div>
        <div class="qtype">Тип: ${esc(typeName(question.ty))}</div>
        <div class="question-text">${esc(question.text).replace(/\n/g, "<br>")}</div>
        ${answers}
        ${qComment}
      </section>`;
    }).join("");

    return `<section class="round">
      <h2>ТУР ${roundIndex + 1}. ${esc(round.name)}${special ? ` <span class="special">(${esc(special)})</span>` : ""}</h2>
      <div class="round-intro">Подводка к туру: ${round.intro_text?.trim() ? esc(round.intro_text).replace(/\n/g, "<br>") : "—"}</div>
      <table class="round-settings"><tr>
        <td>${runtime?.mode === "paper" && runtime.paperTimerMode === "question" ? "Время на вопрос" : "Время на тур / вопрос"}</td><td>${runtime?.mode === "paper" ? (runtime.paperTimerMode === "question" ? `${questionTimeSeconds} сек.` : `${Math.max(1, Number(runtime.paperAnswerTimeValue ?? 10))} мин.`) : minutesSeconds(round.answer_time)}</td>
        <td>Баллы за вопросы тура</td><td>${round.id === "__no_round__" ? "—" : round.points}</td>
      </tr><tr>
        <td>Правильные ответы в конце тура</td><td>${revealEnabled ? "Есть" : "Нет"}</td>
        <td>Промежуточные результаты в конце тура</td><td>${intermediateEnabled ? "Есть" : "Нет"}</td>
      </tr>${runtime?.mode === "paper" ? `<tr><td>Экспресс-повторы вопросов</td><td colspan="3">${repeatEnabled ? "Есть" : "Нет"}</td></tr>` : ""}</table>
      <div class="notes"><b>Заметки ведущего по туру:</b><br><br><div class="line-wide"></div></div>
      ${questionsHtml}
    </section>`;
  }).join("");

  const title = esc(data.name || "Викторина");
  const startText = data.start_slide_text?.trim() ? esc(data.start_slide_text).replace(/\n/g, "<br>") : "—";
  const organizerComments = data.organizer_comments_enabled && data.organizer_comments?.trim() ? esc(data.organizer_comments).replace(/\n/g, "<br>") : "—";

  const runtimeMode = runtime?.mode === "first" ? "Кто первый?" : runtime?.mode === "paper" ? "По бланкам" : "По очереди";
  const html = `<!DOCTYPE html><html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>Сценарий для ведущего — ${title}</title><style>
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
</style></head><body>
<section class="cover">
  <h1>Сценарий для ведущего</h1>
  <div class="title">${title}</div>

  <table class="cover-table">
    <tr><td>Название игры</td><td>${title}</td></tr>
    <tr><td>Комментарии для организаторов</td><td>${organizerComments}</td></tr>
    <tr><td>Количество команд</td><td>________________</td></tr>
    <tr><td>Названия команд</td><td>
      1. ______________________________<br>
      2. ______________________________<br>
      3. ______________________________<br>
      4. ______________________________<br>
      5. ______________________________<br>
      6. ______________________________
    </td></tr>
  </table>

  <h2>Общие сведения</h2>
  <div class="field"><span class="label">Описание:</span> ${esc(data.text || "—")}</div>
  <div class="field"><span class="label">Количество вопросов:</span> ${data.questions.length}</div>
  <div class="field"><span class="label">Количество туров:</span> ${data.blocks.length || 0}</div>
  <div class="field"><span class="label">Стартовая подводка:</span><br>${startText}</div>

  <h2>Сценарий текущего проведения</h2>
  <table class="mode-table"><tr><td>Выбранный режим</td><td>${esc(runtimeMode)}</td></tr></table>
</section>
<section class="game-intro">
  <h2>Подводка к игре</h2>
  <div class="game-intro-text">${startText}</div>
</section>
${roundSections}
<section class="final">
  <h2>Финал и итоги</h2>
  <div class="field">Показывать итоговые результаты: ${data.show_intermediate_results_at_end ? "да" : "нет"}.</div>
  <div class="notes"><span class="label">Заметки ведущего:</span><br><br>
    <div class="line-wide"></div><br>
    <div class="line-wide"></div><br>
    <div class="line-wide"></div>
  </div>
</section>
</body></html>`;
  return new Blob(["\ufeff", html], { type: "application/msword;charset=utf-8" });
}

export async function saveHostScriptDoc(data: CreateData, images: StoredImage[], media: StoredMedia[], runtime?: HostScriptRuntimeOptions) {
  const blob = createHostScriptDoc(data, images, media, runtime);
  const safeName = (data.name || "Викторина").replace(/[\\/:*?"<>|]/g, "_").trim() || "Викторина";
  const fileName = `Сценарий для ведущего — ${safeName}.doc`;
  if (!(window as any).__TAURI__?.core?.invoke) { startDownload(fileName, blob); return; }
  try {
    const folder = await pickQuizFolder();
    if (!folder) return;
    successDialog("Сценарий сохранён", String(await saveLocalFile(blob, folder, fileName)));
  } catch (error) {
    errorDialog("Сценарий не сохранён", error instanceof Error ? error.message : String(error));
  }
}
