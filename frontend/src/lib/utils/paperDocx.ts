/**
 * Paper answer forms as a real Word document (.docx).
 *
 * The layout repeats the printable PDF form: a landscape A4 page that carries two identical A5 forms
 * side by side (one per team) separated by a dashed cut line; every form has a title box, a team
 * line and one section per tour with question cards (choices, tick boxes, answer line).
 * HTML pasted into Word is unreliable (page orientation, widths and nested layout get lost), so the
 * document is written directly as OOXML with fixed table widths.
 */
import { strToU8, zipSync } from "fflate";

export type PaperDocxKind = "choice" | "truefalse" | "text" | "other";

export interface PaperDocxQuestion {
  number: number;
  kind: PaperDocxKind;
  options: string[];
  instruction: string;
  blitz: boolean;
}

export interface PaperDocxSection {
  name: string;
  groupName?: string | null;
  instructions: string;
  columns: 2 | 3;
  questions: PaperDocxQuestion[];
}

export interface PaperDocxForm { sections: PaperDocxSection[]; }

export interface PaperDocxOptions {
  quizName: string;
  forms: PaperDocxForm[];
  /** Number of landscape pages per form; every page holds two identical forms. */
  copiesPerForm: number;
}

// ---- units -------------------------------------------------------------------------------------
const MM = 56.7; // twips per millimetre
const mm = (value: number) => Math.round(value * MM);
const PAGE_W = 16838;
const PAGE_H = 11906;
const PAGE_MARGIN = mm(6);
const HALF_W = Math.floor((PAGE_W - PAGE_MARGIN * 2) / 2);
const FORM_PAD = mm(2);
const FORM_W = HALF_W - FORM_PAD * 2;

// ---- colours taken from the print stylesheet ------------------------------------------------------
const INK = "172033";
const BORDER_STRONG = "263449";
const BORDER_SECTION = "8A96A7";
const BORDER_CARD = "A4ADBA";
const BORDER_FIELD = "526174";
const BORDER_SOFT = "D2D8E0";
const BORDER_CHOICE = "C4CCD6";
const MUTED = "2B3648"; // darker than before: the small grey text was hard to read when printed
const LABEL = "536174";

const esc = (value: string) => value.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

interface RunStyle { size?: number; bold?: boolean; color?: string; caps?: boolean; spacing?: number; box?: boolean; }

function run(text: string, style: RunStyle = {}): string {
  const size = Math.max(2, Math.round((style.size ?? 7) * 2));
  const props = [
    style.bold ? "<w:b/>" : "",
    style.caps ? "<w:caps/>" : "",
    `<w:color w:val="${style.color ?? INK}"/>`,
    style.spacing ? `<w:spacing w:val="${style.spacing}"/>` : "",
    `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`,
    style.box ? `<w:bdr w:val="single" w:sz="6" w:space="0" w:color="${BORDER_STRONG}"/>` : ""
  ].join("");
  return `<w:r><w:rPr>${props}</w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
}

const tab = () => "<w:r><w:tab/></w:r>";

interface ParaOptions { tabRight?: number; tabRights?: number[]; indentHanging?: number; borderBottom?: string; before?: number; after?: number; keep?: boolean; pageBreakBefore?: boolean; exactLine?: number; }

function para(runs: string, options: ParaOptions = {}): string {
  const props = [
    options.keep ? "<w:keepNext/>" : "",
    options.pageBreakBefore ? "<w:pageBreakBefore/>" : "",
    options.borderBottom ? `<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="${options.borderBottom}"/></w:pBdr>` : "",
    options.tabRights?.length ? `<w:tabs>${options.tabRights.map((pos) => `<w:tab w:val="right" w:pos="${pos}"/>`).join("")}</w:tabs>`
      : options.tabRight ? `<w:tabs><w:tab w:val="right" w:pos="${options.tabRight}"/></w:tabs>` : "",
    `<w:spacing w:before="${options.before ?? 0}" w:after="${options.after ?? 0}"${options.exactLine ? ` w:line="${options.exactLine}" w:lineRule="exact"` : ' w:line="228" w:lineRule="auto"'}/>`,
    options.indentHanging ? `<w:ind w:left="${options.indentHanging}" w:hanging="${options.indentHanging}"/>` : ""
  ].join("");
  return `<w:p><w:pPr>${props}</w:pPr>${runs}</w:p>`;
}

/** A tiny paragraph: required after a nested table and used as a separator between tables. */
const spacer = (pageBreakBefore = false) => para("", { exactLine: 20, pageBreakBefore });

interface CellBorders { top?: string; bottom?: string; left?: string; right?: string; size?: number; style?: string; }
interface CellOptions { width: number; content: string; borders?: CellBorders; fill?: string; margins?: [number, number, number, number]; vAlign?: "top" | "center"; }

function borderXml(tag: string, color: string | undefined, size = 6, style = "single"): string {
  return color ? `<w:${tag} w:val="${style}" w:sz="${size}" w:space="0" w:color="${color}"/>` : `<w:${tag} w:val="nil"/>`;
}

function cell(options: CellOptions): string {
  const b = options.borders ?? {};
  const m = options.margins ?? [0, 0, 0, 0];
  const props = [
    `<w:tcW w:w="${options.width}" w:type="dxa"/>`,
    `<w:tcBorders>${borderXml("top", b.top, b.size, b.style)}${borderXml("left", b.left, b.size, b.style)}${borderXml("bottom", b.bottom, b.size, b.style)}${borderXml("right", b.right, b.size, b.style)}</w:tcBorders>`,
    options.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${options.fill}"/>` : "",
    `<w:tcMar><w:top w:w="${m[0]}" w:type="dxa"/><w:left w:w="${m[1]}" w:type="dxa"/><w:bottom w:w="${m[2]}" w:type="dxa"/><w:right w:w="${m[3]}" w:type="dxa"/></w:tcMar>`,
    options.vAlign ? `<w:vAlign w:val="${options.vAlign}"/>` : ""
  ].join("");
  return `<w:tc><w:tcPr>${props}</w:tcPr>${options.content}</w:tc>`;
}

function row(cells: string[], height?: number): string {
  const props = `<w:cantSplit/>${height ? `<w:trHeight w:val="${height}" w:hRule="atLeast"/>` : ""}`;
  return `<w:tr><w:trPr>${props}</w:trPr>${cells.join("")}</w:tr>`;
}

function table(widths: number[], rows: string[]): string {
  const total = widths.reduce((a, b) => a + b, 0);
  return `<w:tbl><w:tblPr><w:tblW w:w="${total}" w:type="dxa"/><w:tblLayout w:type="fixed"/>`
    + `<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr>`
    + `<w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rows.join("")}</w:tbl>`;
}

// ---- form pieces -------------------------------------------------------------------------------------
function cardContent(q: PaperDocxQuestion, width: number, scale: number, threeColumns: boolean): string {
  const innerW = width - mm(1.6);
  const optionSize = 7.5 * scale;
  const parts: string[] = [];
  const head = [run(`Вопрос ${q.number}`, { size: 8 * scale, bold: true })];
  // The tick box sits after its own tab stop (the same construction as the true/false boxes);
  // a bordered run glued to the "×2" text was not drawn by Word/LibreOffice.
  const edge = innerW - mm(0.8);
  if (q.blitz) head.push(tab(), run("×2", { size: 6 * scale, bold: true }), tab(), run("\u00A0\u00A0\u00A0", { size: 8 * scale, box: true }));
  parts.push(para(head.join(""), q.blitz ? { tabRights: [edge - mm(4.6), edge] } : { tabRight: edge }));

  if (q.kind === "choice" && q.options.length) {
    const columns = threeColumns ? 1 : 2;
    const colW = Math.floor(innerW / columns);
    const rows: string[] = [];
    for (let i = 0; i < q.options.length; i += columns) {
      const cells: string[] = [];
      for (let c = 0; c < columns; c += 1) {
        const index = i + c;
        const text = q.options[index];
        cells.push(cell({
          width: colW,
          margins: [0, 0, 0, mm(0.7)],
          content: text === undefined
            ? para("", { exactLine: 20 })
            : para(run(String.fromCharCode(65 + index), { size: 7.6 * scale, bold: true }) + tab() + run(text, { size: optionSize }), { indentHanging: mm(3.2) })
        }));
      }
      rows.push(row(cells));
    }
    parts.push(table(new Array(columns).fill(colW), rows), spacer());
  } else if (q.kind === "truefalse") {
    const colW = Math.floor(innerW / 2);
    const box = { top: BORDER_CHOICE, bottom: BORDER_CHOICE, left: BORDER_CHOICE, right: BORDER_CHOICE };
    const choice = (label: string) => cell({
      width: colW, borders: box, margins: [mm(0.5), mm(0.6), mm(0.5), mm(0.6)], vAlign: "center",
      // v1.14.6: the tick box stands right after its word (it used to sit at the far edge of the cell, between the words)
      content: para(run(label, { size: optionSize, bold: true }) + run("\u00A0\u00A0", { size: optionSize }) + run("\u00A0\u00A0\u00A0\u00A0", { size: 8.5 * scale, box: true }))
    });
    parts.push(table([colW, colW], [row([choice("Верно"), choice("Неверно")])]), spacer());
  }

  parts.push(para(run(q.instruction, { size: 6.5 * scale, color: MUTED, bold: true }), { before: 10 }));

  if (q.kind !== "truefalse") {
    const labelW = mm(10);
    const field = { top: BORDER_FIELD, bottom: BORDER_FIELD, left: BORDER_FIELD, right: BORDER_FIELD };
    parts.push(table([labelW, innerW - labelW], [row([
      cell({ width: labelW, vAlign: "center", content: para(run("Ответ:", { size: 6.5 * scale, bold: true, caps: true })) }),
      cell({ width: innerW - labelW, borders: field, content: para("", { exactLine: Math.round(mm(4) * scale) }) })
    ], Math.round(mm(4) * scale))]), spacer());
  } else {
    parts.push(spacer());
  }
  return parts.join("");
}

function sectionXml(section: PaperDocxSection, scale: number): string {
  const sectionW = FORM_W;
  const padding = mm(1.5);
  const innerW = sectionW - padding * 2;
  const columns = section.columns;
  const cellW = Math.floor(innerW / columns);
  const content: string[] = [];

  const headRuns = [run(section.name, { size: 7 * scale, bold: true })];
  content.push(para(headRuns.join(""), { borderBottom: BORDER_SOFT, after: 14, keep: true }));
  if (section.groupName) content.push(para(run(section.groupName, { size: 6 * scale, bold: true, color: LABEL })));
  if (section.instructions) content.push(para(run(section.instructions, { size: 6.5 * scale, color: MUTED, bold: true }), { after: 20 }));

  const gridRows: string[] = [];
  for (let i = 0; i < section.questions.length; i += columns) {
    const cells: string[] = [];
    for (let c = 0; c < columns; c += 1) {
      const q = section.questions[i + c];
      const index = i + c;
      if (!q) { cells.push(cell({ width: cellW, content: spacer() })); continue; }
      const card = { top: BORDER_CARD, bottom: BORDER_CARD, left: BORDER_CARD, right: BORDER_CARD };
      const fill = index % 4 === 0 || index % 4 === 1 ? "FBFCFE" : "FFFFFF";
      const gap = mm(0.5);
      const cardW = cellW - gap * 2;
      cells.push(cell({
        width: cellW, margins: [gap, gap, gap, gap],
        content: table([cardW], [row([cell({ width: cardW, borders: card, fill, margins: [mm(0.8), mm(0.8), mm(0.8), mm(0.8)], content: cardContent(q, cardW, scale, columns === 3) })])]) + spacer()
      }));
    }
    gridRows.push(row(cells));
  }
  if (gridRows.length) content.push(table(new Array(columns).fill(cellW), gridRows), spacer());
  else content.push(spacer());

  const frame = { top: BORDER_SECTION, bottom: BORDER_SECTION, left: BORDER_SECTION, right: BORDER_SECTION };
  return table([sectionW], [row([cell({ width: sectionW, borders: frame, margins: [mm(1.2), padding, mm(1.2), padding], content: content.join("") })])]);
}

function formXml(quizName: string, form: PaperDocxForm): string {
  const count = form.sections.reduce((sum, section) => sum + section.questions.length, 0);
  // Dense rounds are compacted like in the printable form.
  const scale = count >= 10 ? 0.78 : count >= 7 ? 0.88 : 1;
  const strong = { top: BORDER_STRONG, bottom: BORDER_STRONG, left: BORDER_STRONG, right: BORDER_STRONG, size: 8 };
  const title = table([FORM_W], [row([cell({
    width: FORM_W, borders: strong, fill: "F3F6FA", margins: [mm(1.5), mm(2.5), mm(1.5), mm(2.5)],
    content: para(run(quizName || "Викторина", { size: 12, bold: true }))
  })])]);
  const teamBorder = { top: "65748A", bottom: "65748A", left: "65748A", right: "65748A" };
  const labelW = mm(20);
  const team = table([FORM_W], [row([cell({
    width: FORM_W, borders: teamBorder, margins: [mm(1), mm(2), mm(1), mm(2)],
    content: table([labelW, FORM_W - mm(4) - labelW], [row([
      cell({ width: labelW, vAlign: "center", content: para(run("КОМАНДА", { size: 6, bold: true, color: LABEL, spacing: 12 })) }),
      cell({ width: FORM_W - mm(4) - labelW, borders: { bottom: BORDER_CARD }, content: para("", { exactLine: mm(5) }) })
    ], mm(5))]) + spacer()
  })])]);
  return [title, spacer(), team, spacer(), ...form.sections.flatMap((section) => [sectionXml(section, scale), spacer()])].join("");
}

function documentXml(options: PaperDocxOptions): string {
  const pages: string[] = [];
  const forms = options.forms.length ? options.forms : [{ sections: [] }];
  for (const form of forms) {
    const xml = formXml(options.quizName, form);
    for (let copy = 0; copy < Math.max(1, options.copiesPerForm); copy += 1) {
      const cutLine = { right: "7A8699", style: "dashed" };
      const left = cell({ width: HALF_W, borders: cutLine, margins: [0, FORM_PAD, 0, FORM_PAD], content: xml });
      const right = cell({ width: HALF_W, margins: [0, FORM_PAD, 0, FORM_PAD], content: xml });
      pages.push(table([HALF_W, HALF_W], [row([left, right])]));
    }
  }
  // Pages are separated by a one-point paragraph that starts a new page; a trailing page break would
  // create an empty page whenever a form fills the sheet completely.
  const body = pages.map((page, index) => (index === 0 ? "" : spacer(true)) + page).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}${spacer()}`
    + `<w:sectPr><w:pgSz w:w="${PAGE_W}" w:h="${PAGE_H}" w:orient="landscape"/>`
    + `<w:pgMar w:top="${PAGE_MARGIN}" w:right="${PAGE_MARGIN}" w:bottom="${PAGE_MARGIN}" w:left="${PAGE_MARGIN}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
  + `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr>`
  + `<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:eastAsia="Arial"/><w:sz w:val="14"/><w:szCs w:val="14"/><w:lang w:val="ru-RU"/></w:rPr></w:rPrDefault>`
  + `<w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0" w:line="228" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
  + `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
  + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
  + `<Default Extension="xml" ContentType="application/xml"/>`
  + `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>`
  + `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
  + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
  + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
  + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
  + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function buildPaperBlanksDocx(options: PaperDocxOptions): Uint8Array {
  return zipSync({
    "[Content_Types].xml": strToU8(CONTENT_TYPES),
    "_rels/.rels": strToU8(ROOT_RELS),
    "word/document.xml": strToU8(documentXml(options)),
    "word/styles.xml": strToU8(STYLES_XML),
    "word/_rels/document.xml.rels": strToU8(DOC_RELS)
  }, { level: 6 });
}
