/**
 * Excel table for the "classic" counting of paper sheets by a separate person (the judge).
 *
 * buildPaperExcel()  - creates an .xlsx file: one row per team, one column per question (grouped by tour), plus a hidden
 *                      sheet with the structure of the game so that the program can read the file back reliably.
 * parsePaperExcel()  - reads the filled-in file and returns, for every team and tour, which questions are correct and
 *                      where a stake was made in a blitz tour.
 * mapPaperExcelToMarks() - matches the table with the tours and teams of the running game.
 *
 * An .xlsx file is a ZIP archive of XML files. It is written and read here without a spreadsheet library: the writer uses
 * inline strings and a small style table, the reader understands shared strings, inline strings, numbers and booleans,
 * which covers files saved by Excel, LibreOffice and Google Sheets.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

export interface PaperExcelQuestion { text: string; correct: string; points: number; }

export interface PaperExcelRound {
  key: string;
  name: string;
  blitz: boolean;
  threePlusOne: boolean;
  questions: PaperExcelQuestion[];
}

export interface PaperExcelModel {
  quizName: string;
  rounds: PaperExcelRound[];
  teams: string[];
}

export interface PaperExcelTeamResult {
  name: string;
  /** Per tour key: a mark for every question. */
  rounds: Record<string, { correct: boolean[]; stake: boolean[] }>;
}

export interface PaperExcelResult {
  quizName: string;
  teams: PaperExcelTeamResult[];
  rounds: Array<{ key: string; name: string; count: number }>;
  /** Cells of questions that were left empty (counted as wrong), in total and per tour key. */
  emptyCells: number;
  emptyByRound: Record<string, number>;
  warnings: string[];
}

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const MAIN_SHEET = "Бланки";
const META_SHEET = "_meta";
const FIRST_TEAM_ROW = 8;
const FIRST_DATA_COLUMN = 3; // A = number, B = team, C.. = questions
const FORMAT_VERSION = 1;

// ---- helpers -----------------------------------------------------------------------------------------------------
function columnName(index: number): string {
  let n = index;
  let name = "";
  while (n > 0) { const rest = (n - 1) % 26; name = String.fromCharCode(65 + rest) + name; n = Math.floor((n - 1) / 26); }
  return name;
}

function columnIndex(letters: string): number {
  let n = 0;
  for (const char of letters.toUpperCase()) n = n * 26 + (char.charCodeAt(0) - 64);
  return n;
}

const xmlEscape = (value: string) => value
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function xmlDecode(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

// style ids of the table (see STYLES_XML)
// The same styles with a thick dark LEFT border: the cell where a tour starts (so the person who counts the sheets sees the tours)
const S_THICK: Record<number, number> = { 2: 12, 3: 13, 4: 14, 5: 15, 6: 16, 7: 17, 10: 18, 11: 19 };
const S = { normal: 0, title: 1, header: 2, tour: 3, info: 4, input: 5, team: 6, total: 7, wrap: 8, hint: 9, stake: 10, number: 11 } as const;

interface Cell { column: number; value: string | number; style?: number; formula?: string; }

function cellXml(row: number, cell: Cell): string {
  const ref = `${columnName(cell.column)}${row}`;
  const style = cell.style ? ` s="${cell.style}"` : "";
  if (cell.formula) return `<c r="${ref}"${style}><f>${xmlEscape(cell.formula)}</f></c>`;
  if (typeof cell.value === "number") return `<c r="${ref}"${style}><v>${cell.value}</v></c>`;
  if (cell.value === "") return `<c r="${ref}"${style}/>`;
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(cell.value)}</t></is></c>`;
}

class SheetBuilder {
  rows = new Map<number, { cells: Cell[]; height?: number }>();
  merges: string[] = [];
  cols: Array<{ min: number; max: number; width: number }> = [];
  validations: Array<{ sqref: string; list: string }> = [];
  freeze: { column: number; row: number } | null = null;

  set(row: number, cell: Cell) {
    const entry = this.rows.get(row) ?? { cells: [] };
    entry.cells.push(cell);
    this.rows.set(row, entry);
  }
  height(row: number, value: number) { const entry = this.rows.get(row) ?? { cells: [] }; entry.height = value; this.rows.set(row, entry); }

  xml(): string {
    const rows = [...this.rows.entries()].sort((a, b) => a[0] - b[0]).map(([row, entry]) => {
      const cells = [...entry.cells].sort((a, b) => a.column - b.column).map((cell) => cellXml(row, cell)).join("");
      return `<row r="${row}"${entry.height ? ` ht="${entry.height}" customHeight="1"` : ""}>${cells}</row>`;
    }).join("");
    const pane = this.freeze
      ? `<pane xSplit="${this.freeze.column - 1}" ySplit="${this.freeze.row - 1}" topLeftCell="${columnName(this.freeze.column)}${this.freeze.row}" activePane="bottomRight" state="frozen"/>`
      : "";
    const cols = this.cols.length ? `<cols>${this.cols.map((c) => `<col min="${c.min}" max="${c.max}" width="${c.width}" customWidth="1"/>`).join("")}</cols>` : "";
    const merges = this.merges.length ? `<mergeCells count="${this.merges.length}">${this.merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "";
    const validations = this.validations.length
      ? `<dataValidations count="${this.validations.length}">${this.validations.map((v) => `<dataValidation type="list" errorStyle="warning" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="Другое значение" error="Обычно здесь вводят ${xmlEscape(v.list)}. Другое значение будет прочитано как «неверно», если это не отметка «верно»." sqref="${v.sqref}"><formula1>"${xmlEscape(v.list)}"</formula1></dataValidation>`).join("")}</dataValidations>`
      : "";
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
      + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0" showGridLines="0">${pane}</sheetView></sheetViews>`
      + `<sheetFormatPr defaultRowHeight="18"/>${cols}<sheetData>${rows}</sheetData>${merges}${validations}</worksheet>`;
  }
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="6">
<font><sz val="11"/><name val="Arial"/></font>
<font><b/><sz val="15"/><color rgb="FF172033"/><name val="Arial"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
<font><b/><sz val="11"/><name val="Arial"/></font>
<font><i/><sz val="10"/><color rgb="FF475467"/><name val="Arial"/></font>
<font><b/><sz val="12"/><color rgb="FF172033"/><name val="Arial"/></font>
</fonts>
<fills count="8">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF2563EB"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFDCE6FF"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF3F6FA"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFFBE6"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE8F7EC"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFE9D6"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="3">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFBFC8D6"/></left><right style="thin"><color rgb="FFBFC8D6"/></right><top style="thin"><color rgb="FFBFC8D6"/></top><bottom style="thin"><color rgb="FFBFC8D6"/></bottom><diagonal/></border>
<border><left style="thick"><color rgb="FF111827"/></left><right style="thin"><color rgb="FFBFC8D6"/></right><top style="thin"><color rgb="FFBFC8D6"/></top><bottom style="thin"><color rgb="FFBFC8D6"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="20">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="4" borderId="2" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="6" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="5" fillId="7" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="4" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

// ---- writer ------------------------------------------------------------------------------------------------------
interface ColumnPlan { roundIndex: number; questionIndex: number; kind: "question" | "stake"; column: number; }

export function buildPaperExcel(model: PaperExcelModel): Uint8Array {
  const rounds = model.rounds.filter((round) => round.questions.length > 0);
  // Column plan: every question gets a column; in a blitz tour every question gets a second column for the stake.
  const plan: ColumnPlan[] = [];
  let column = FIRST_DATA_COLUMN;
  rounds.forEach((round, roundIndex) => {
    round.questions.forEach((_, questionIndex) => {
      plan.push({ roundIndex, questionIndex, kind: "question", column });
      column += 1;
      if (round.blitz) { plan.push({ roundIndex, questionIndex, kind: "stake", column }); column += 1; }
    });
  });
  const lastColumn = column - 1;
  const totalColumn = lastColumn + 1;
  const lastTeamRow = FIRST_TEAM_ROW + model.teams.length - 1;

  // ---- main sheet
  const main = new SheetBuilder();
  main.freeze = { column: FIRST_DATA_COLUMN, row: FIRST_TEAM_ROW };
  main.cols.push({ min: 1, max: 1, width: 5 }, { min: 2, max: 2, width: 26 });
  main.set(1, { column: 1, value: `Klark QuizMaster — таблица подсчёта бланков · ${model.quizName || "Викторина"}`, style: S.title });
  main.height(1, 26);
  main.set(2, { column: 1, value: "Вносите результаты в жёлтые ячейки: 1 — ответ верный, 0 (или пусто) — неверный. В блице в колонке «×2» поставьте x, если команда сделала ставку. Названия, порядок и структуру таблицы не меняйте.", style: S.hint });
  main.merges.push(`A2:${columnName(Math.max(lastColumn, 12))}2`);
  main.height(2, 34);
  ["Тур", "Вопрос в туре", "Баллы за верный ответ", "Правильный ответ"].forEach((label, i) => {
    main.set(3 + i, { column: 1, value: "", style: S.header });
    main.set(3 + i, { column: 2, value: label, style: S.header });
  });
  main.height(6, 62);
  main.set(7, { column: 1, value: "№", style: S.header });
  main.set(7, { column: 2, value: "Команда", style: S.header });

  const groupStart = new Map<number, number>();
  const groupEnd = new Map<number, number>();
  for (const item of plan) {
    const round = rounds[item.roundIndex];
    const question = round.questions[item.questionIndex];
    if (!groupStart.has(item.roundIndex)) groupStart.set(item.roundIndex, item.column);
    groupEnd.set(item.roundIndex, item.column);
    main.set(3, { column: item.column, value: round.name, style: S.tour });
    if (item.kind === "question") {
      main.cols.push({ min: item.column, max: item.column, width: 9 });
      main.set(4, { column: item.column, value: item.questionIndex + 1, style: S.info });
      main.set(5, { column: item.column, value: question.points, style: S.info });
      main.set(6, { column: item.column, value: question.correct, style: S.info });
      main.set(7, { column: item.column, value: `${item.questionIndex + 1}`, style: S.header });
    } else {
      main.cols.push({ min: item.column, max: item.column, width: 6 });
      main.set(4, { column: item.column, value: "", style: S.stake });
      main.set(5, { column: item.column, value: "", style: S.stake });
      main.set(6, { column: item.column, value: "", style: S.stake });
      main.set(7, { column: item.column, value: "×2", style: S.stake });
    }
  }
  for (const [roundIndex, start] of groupStart) { const end = groupEnd.get(roundIndex) ?? start; if (end > start) main.merges.push(`${columnName(start)}3:${columnName(end)}3`); }
  main.cols.push({ min: totalColumn, max: totalColumn, width: 16 });
  main.set(3, { column: totalColumn, value: "Итого", style: S.header });
  main.set(4, { column: totalColumn, value: "без ×2 и бонуса 3+1", style: S.hint });
  main.merges.push(`${columnName(totalColumn)}4:${columnName(totalColumn)}6`);
  main.set(7, { column: totalColumn, value: "Баллы", style: S.header });

  model.teams.forEach((team, teamIndex) => {
    const row = FIRST_TEAM_ROW + teamIndex;
    main.set(row, { column: 1, value: teamIndex + 1, style: S.number });
    main.set(row, { column: 2, value: team, style: S.team });
    for (const item of plan) main.set(row, { column: item.column, value: "", style: S.input });
    const firstCol = columnName(FIRST_DATA_COLUMN);
    const lastCol = columnName(lastColumn);
    main.set(row, { column: totalColumn, value: "", formula: `SUMPRODUCT(((${firstCol}${row}:${lastCol}${row}=1)+(${firstCol}${row}:${lastCol}${row}="1")+(${firstCol}${row}:${lastCol}${row}="+")>0)*${firstCol}$5:${lastCol}$5)`, style: S.total });
    main.height(row, 22);
  });
  // A thick border before the first column of every tour and before the total: the tours are easy to tell apart.
  const tourEdges = new Set<number>([...groupStart.values(), totalColumn]);
  for (const [rowNumber, entry] of main.rows) {
    if (rowNumber < 3 || rowNumber > lastTeamRow) continue;
    for (const cell of entry.cells) {
      if (tourEdges.has(cell.column) && cell.style !== undefined && S_THICK[cell.style] !== undefined) cell.style = S_THICK[cell.style];
    }
  }
  const questionRefs: string[] = [];
  const stakeRefs: string[] = [];
  for (const item of plan) (item.kind === "question" ? questionRefs : stakeRefs).push(`${columnName(item.column)}${FIRST_TEAM_ROW}:${columnName(item.column)}${lastTeamRow}`);
  if (questionRefs.length) main.validations.push({ sqref: questionRefs.join(" "), list: "1,0" });
  if (stakeRefs.length) main.validations.push({ sqref: stakeRefs.join(" "), list: "x" });

  // ---- instruction sheet
  const guide = new SheetBuilder();
  guide.cols.push({ min: 1, max: 1, width: 120 });
  const guideLines: Array<[string, number]> = [
    ["Как заполнять таблицу (подсчёт бланков отдельным человеком)", S.title],
    ["", S.wrap],
    ["1. Откройте лист «Бланки». В строках — команды, в колонках — вопросы по турам. Над колонками указаны тур, номер вопроса, баллы и правильный ответ.", S.wrap],
    ["2. Проверяйте сданные бланки и вносите результат в жёлтые ячейки: 1 — ответ команды верный, 0 или пустая ячейка — неверный.", S.wrap],
    ["3. В блице (колонки «×2») поставьте x, если команда сделала ставку на этот вопрос: верный ответ удвоится, неверный снимет баллы.", S.wrap],
    ["4. Колонка «Итого» считается сама и показывает баллы без учёта ставок ×2 и бонуса блоков «3+1» — эти правила программа применит сама.", S.wrap],
    ["5. Сохраните файл в формате Excel (.xlsx). Не меняйте названия команд, порядок строк и колонок и не удаляйте скрытый лист «_meta».", S.wrap],
    ["6. В игре в конце выбранного тура нажмите «Загрузить результаты бланков» и выберите сохранённый файл. Программа прочитает таблицу и покажет промежуточные или итоговые результаты.", S.wrap],
    ["7. Таблицу можно загружать несколько раз за игру: к каждому выбранному туру в ней должны быть заполнены все ответы предыдущих туров. Уже посчитанные туры не пересчитываются.", S.wrap],
    ["", S.wrap],
    ["Лист «Вопросы» — список всех вопросов с правильными ответами для проверяющего.", S.hint]
  ];
  guideLines.forEach(([text, style], i) => { guide.set(i + 1, { column: 1, value: text, style }); if (text.length > 110) guide.height(i + 1, 36); });
  guide.height(1, 28);

  // ---- questions sheet (for the judge)
  const questions = new SheetBuilder();
  questions.cols.push({ min: 1, max: 1, width: 22 }, { min: 2, max: 2, width: 9 }, { min: 3, max: 3, width: 70 }, { min: 4, max: 4, width: 36 }, { min: 5, max: 5, width: 9 });
  ["Тур", "Вопрос", "Текст вопроса", "Правильный ответ", "Баллы"].forEach((title, i) => questions.set(1, { column: i + 1, value: title, style: S.header }));
  let questionRow = 2;
  rounds.forEach((round) => round.questions.forEach((question, index) => {
    questions.set(questionRow, { column: 1, value: round.name, style: S.team });
    questions.set(questionRow, { column: 2, value: index + 1, style: S.number });
    questions.set(questionRow, { column: 3, value: question.text, style: S.team });
    questions.set(questionRow, { column: 4, value: question.correct, style: S.team });
    questions.set(questionRow, { column: 5, value: question.points, style: S.number });
    questionRow += 1;
  }));
  questions.freeze = { column: 1, row: 2 };

  // ---- hidden sheet with the structure of the game (the program reads the table by it)
  const meta = {
    v: FORMAT_VERSION,
    quiz: model.quizName,
    firstTeamRow: FIRST_TEAM_ROW,
    teams: model.teams,
    rounds: rounds.map((round, roundIndex) => ({
      key: round.key, name: round.name, count: round.questions.length,
      columns: round.questions.map((_, questionIndex) => ({
        q: plan.find((p) => p.roundIndex === roundIndex && p.questionIndex === questionIndex && p.kind === "question")!.column,
        s: plan.find((p) => p.roundIndex === roundIndex && p.questionIndex === questionIndex && p.kind === "stake")?.column ?? 0
      }))
    }))
  };
  const metaSheet = new SheetBuilder();
  const json = JSON.stringify(meta);
  for (let i = 0, row = 1; i < json.length; i += 20000, row += 1) metaSheet.set(row, { column: 1, value: json.slice(i, i + 20000) });

  const sheets: Array<{ name: string; xml: string; hidden?: boolean }> = [
    { name: "Инструкция", xml: guide.xml() },
    { name: MAIN_SHEET, xml: main.xml() },
    { name: "Вопросы", xml: questions.xml() },
    { name: META_SHEET, xml: metaSheet.xml(), hidden: true }
  ];
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
    + `<bookViews><workbookView activeTab="1"/></bookViews><sheets>`
    + sheets.map((sheet, i) => `<sheet name="${xmlEscape(sheet.name)}" sheetId="${i + 1}"${sheet.hidden ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`).join("")
    + `</sheets></workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")
    + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
    + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
    + `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
    + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")
    + `</Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(contentTypes),
    "_rels/.rels": strToU8(rootRels),
    "xl/workbook.xml": strToU8(workbook),
    "xl/_rels/workbook.xml.rels": strToU8(workbookRels),
    "xl/styles.xml": strToU8(STYLES_XML)
  };
  sheets.forEach((sheet, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheet.xml); });
  return zipSync(files, { level: 6 });
}

// ---- reader ------------------------------------------------------------------------------------------------------
type CellValue = string | number | boolean;

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  for (const si of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    let text = "";
    for (const part of si[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) text += xmlDecode(part[1]);
    out.push(text);
  }
  return out;
}

function parseSheet(xml: string, shared: string[]): Map<string, CellValue> {
  const cells = new Map<string, CellValue>();
  for (const match of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attributes = match[1];
    const inner = match[2] ?? "";
    const ref = /\br="([A-Za-z]+)(\d+)"/.exec(attributes);
    if (!ref) continue;
    const type = /\bt="([^"]*)"/.exec(attributes)?.[1] ?? "n";
    let value: CellValue | undefined;
    if (type === "inlineStr") {
      let text = "";
      for (const part of inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) text += xmlDecode(part[1]);
      value = text;
    } else {
      const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      if (raw === undefined) continue;
      if (type === "s") value = shared[Number(raw)] ?? "";
      else if (type === "str" || type === "e") value = xmlDecode(raw);
      else if (type === "b") value = raw.trim() === "1";
      else { const n = Number(raw); value = Number.isFinite(n) ? n : xmlDecode(raw); }
    }
    if (value !== undefined) cells.set(`${columnIndex(ref[1])},${Number(ref[2])}`, value);
  }
  return cells;
}

function sheetFiles(files: Record<string, Uint8Array>): Array<{ name: string; path: string }> {
  const workbook = files["xl/workbook.xml"] ? strFromU8(files["xl/workbook.xml"]) : "";
  const rels = files["xl/_rels/workbook.xml.rels"] ? strFromU8(files["xl/_rels/workbook.xml.rels"]) : "";
  const targets = new Map<string, string>();
  for (const rel of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = /\bId="([^"]*)"/.exec(rel[1])?.[1];
    const target = /\bTarget="([^"]*)"/.exec(rel[1])?.[1];
    if (id && target) targets.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`);
  }
  const list: Array<{ name: string; path: string }> = [];
  for (const sheet of workbook.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = /\bname="([^"]*)"/.exec(sheet[1])?.[1];
    const id = /\br:id="([^"]*)"/.exec(sheet[1])?.[1] ?? /\bid="([^"]*)"/.exec(sheet[1])?.[1];
    const path = id ? targets.get(id) : undefined;
    if (name && path) list.push({ name: xmlDecode(name), path });
  }
  return list;
}

const TRUE_MARKS = new Set(["1", "+", "x", "х", "✓", "✔", "v", "да", "верно", "в", "true", "yes", "y"]);

function isMark(value: CellValue | undefined): boolean {
  if (value === undefined) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;
  return TRUE_MARKS.has(value.trim().toLowerCase());
}

function isEmpty(value: CellValue | undefined): boolean {
  return value === undefined || (typeof value === "string" && value.trim() === "");
}

export function parsePaperExcel(bytes: Uint8Array): PaperExcelResult {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes); } catch { throw new Error("Файл не похож на таблицу Excel (.xlsx). Сохраните таблицу в формате «Книга Excel (.xlsx)»."); }
  const shared = files["xl/sharedStrings.xml"] ? parseSharedStrings(strFromU8(files["xl/sharedStrings.xml"])) : [];
  const sheets = sheetFiles(files);
  const load = (name: string) => {
    const sheet = sheets.find((item) => item.name === name);
    return sheet && files[sheet.path] ? parseSheet(strFromU8(files[sheet.path]), shared) : null;
  };

  const metaCells = load(META_SHEET);
  if (!metaCells) throw new Error("В файле нет служебного листа «_meta». Загрузите таблицу, скачанную из игры, и не удаляйте этот лист при сохранении.");
  let json = "";
  for (let row = 1; metaCells.has(`1,${row}`); row += 1) json += String(metaCells.get(`1,${row}`));
  let meta: any;
  try { meta = JSON.parse(json); } catch { throw new Error("Служебный лист «_meta» повреждён. Скачайте таблицу из игры заново."); }
  if (!meta || meta.v !== FORMAT_VERSION || !Array.isArray(meta.rounds) || !Array.isArray(meta.teams)) throw new Error("Таблица создана другой версией программы. Скачайте её из игры заново.");

  const main = load(MAIN_SHEET);
  if (!main) throw new Error("В файле нет листа «Бланки».");

  const warnings: string[] = [];
  let emptyCells = 0;
  const emptyByRound: Record<string, number> = {};
  const teams: PaperExcelTeamResult[] = (meta.teams as string[]).map((name, teamIndex) => {
    const row = (Number(meta.firstTeamRow) || FIRST_TEAM_ROW) + teamIndex;
    const written = main.get(`2,${row}`);
    if (typeof written === "string" && written.trim() !== name.trim()) warnings.push(`Название команды в строке ${row} изменено: «${written}» вместо «${name}». Строка читается по порядку.`);
    const rounds: PaperExcelTeamResult["rounds"] = {};
    for (const round of meta.rounds as Array<{ key: string; name: string; count: number; columns: Array<{ q: number; s: number }> }>) {
      const correct: boolean[] = [];
      const stake: boolean[] = [];
      for (const column of round.columns) {
        const value = main.get(`${column.q},${row}`);
        if (isEmpty(value)) { emptyCells += 1; emptyByRound[round.key] = (emptyByRound[round.key] ?? 0) + 1; }
        correct.push(isMark(value));
        stake.push(column.s ? isMark(main.get(`${column.s},${row}`)) : false);
      }
      rounds[round.key] = { correct, stake };
    }
    return { name, rounds };
  });

  return {
    quizName: String(meta.quiz ?? ""),
    teams,
    rounds: (meta.rounds as Array<{ key: string; name: string; count: number }>).map((round) => ({ key: round.key, name: round.name, count: round.count })),
    emptyCells,
    emptyByRound,
    warnings
  };
}

// ---- matching the table with the running game ----------------------------------------------------------------------
export interface PaperExcelGameRound { key: string; name: string; count: number; }

export interface PaperExcelMarks {
  /** teamIndex -> roundKey -> marks, only for the requested tours. */
  teams: Array<Record<string, { correct: boolean[]; stake: boolean[] }>>;
  /** Questions that were left empty in the requested tours (counted as wrong). */
  emptyCells: number;
  warnings: string[];
}

/**
 * Takes the marks of the requested tours out of the table. The table must belong to this game: same number of teams and
 * the requested tours must be in it (found by their key, then by name) with the same number of questions.
 * Problems are reported as an Error with a message that tells the operator what to do.
 */
export function mapPaperExcelToMarks(result: PaperExcelResult, teamNames: string[], requested: PaperExcelGameRound[]): PaperExcelMarks {
  if (result.teams.length !== teamNames.length) {
    throw new Error(`В таблице ${result.teams.length} команд, а в игре ${teamNames.length}. Загрузите таблицу, скачанную для этой игры, и не добавляйте и не удаляйте команды после скачивания.`);
  }
  const warnings = [...result.warnings];
  const found = new Map<string, string>(); // game key -> table key
  for (const round of requested) {
    const byKey = result.rounds.find((item) => item.key === round.key);
    const byName = result.rounds.find((item) => item.name === round.name);
    const match = byKey ?? byName;
    if (!match) throw new Error(`В таблице нет тура «${round.name}». Загрузите таблицу, скачанную для этой игры.`);
    if (match.count !== round.count) throw new Error(`В туре «${round.name}» в таблице ${match.count} вопросов, а в игре ${round.count}. Скачайте таблицу заново.`);
    found.set(round.key, match.key);
  }
  let emptyCells = 0;
  for (const round of requested) emptyCells += result.emptyByRound[found.get(round.key)!] ?? 0;
  const teams = result.teams.map((team, teamIndex) => {
    if (team.name.trim() !== (teamNames[teamIndex] ?? "").trim()) warnings.push(`Команда № ${teamIndex + 1}: в таблице «${team.name}», в игре «${teamNames[teamIndex]}». Данные взяты по порядку строк.`);
    const marks: Record<string, { correct: boolean[]; stake: boolean[] }> = {};
    for (const round of requested) {
      const source = team.rounds[found.get(round.key)!];
      marks[round.key] = { correct: [...source.correct], stake: [...source.stake] };
    }
    return marks;
  });
  return { teams, emptyCells, warnings };
}
