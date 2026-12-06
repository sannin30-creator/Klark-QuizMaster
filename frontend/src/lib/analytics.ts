export type AnalyticsMode = "teams" | "paper" | "phone" | "phone-speed";

export interface AnalyticsParticipant {
  name: string;
  score: number;
  place: number;
}

export interface AnalyticsRound {
  name: string;
  scores: number[];
}

export interface AnalyticsGameRecord {
  id: string;
  gameType: "quiz";
  quizName: string;
  mode: AnalyticsMode;
  startedAt: number;
  finishedAt: number;
  durationSec: number;
  questionCount: number;
  roundCount: number;
  participantCount: number;
  totalPoints: number;
  winner: string;
  participants: AnalyticsParticipant[];
  rounds: AnalyticsRound[];
}

const KEY = "klark-quizmaster-analytics-v1";
const MAX_RECORDS = 500;

function read(): AnalyticsGameRecord[] {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function write(records: AnalyticsGameRecord[]) {
  try { localStorage.setItem(KEY, JSON.stringify(records.slice(0, MAX_RECORDS))); } catch {}
}

export function saveAnalyticsGame(record: AnalyticsGameRecord): void {
  const records = read().filter((item) => item.id !== record.id);
  write([record, ...records]);
}

export function getAnalyticsGames(): AnalyticsGameRecord[] { return read(); }

export function deleteAnalyticsGame(id: string): void { write(read().filter((item) => item.id !== id)); }

export function clearAnalyticsGames(): void { try { localStorage.removeItem(KEY); } catch {} }

export function analyticsSummary(records = read()) {
  const games = records.length;
  const questions = records.reduce((sum, item) => sum + item.questionCount, 0);
  const duration = records.reduce((sum, item) => sum + item.durationSec, 0);
  const participants = records.reduce((sum, item) => sum + item.participantCount, 0);
  const wins = new Map<string, number>();
  for (const game of records) if (game.winner) wins.set(game.winner, (wins.get(game.winner) ?? 0) + 1);
  const topWinners = [...wins.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ru")).slice(0, 10);
  return {
    games,
    questions,
    durationSec: duration,
    participants,
    avgDurationSec: games ? Math.round(duration / games) : 0,
    avgParticipants: games ? Math.round((participants / games) * 10) / 10 : 0,
    topWinners
  };
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return `${h} ч ${m} мин`;
  if (m) return `${m} мин ${s} с`;
  return `${s} с`;
}

export function modeLabel(mode: AnalyticsMode): string {
  return ({ teams: "Командная", paper: "По бланкам", phone: "Телефоны", "phone-speed": "Телефоны · скорость" } as Record<AnalyticsMode, string>)[mode];
}

export function exportAnalyticsJson(records = read()): void {
  const blob = new Blob([JSON.stringify({ format: "klark-analytics", version: 1, exportedAt: Date.now(), games: records }, null, 2)], { type: "application/json;charset=utf-8" });
  downloadBlob(blob, `Klark.QuizMaster — аналитика.json`);
}

export function exportAnalyticsCsv(records = read()): void {
  const header = ["Дата", "Игра", "Режим", "Длительность", "Вопросов", "Участников", "Победитель", "Итоговые баллы победителя"];
  const rows = records.map((g) => [new Date(g.finishedAt).toLocaleString("ru-RU"), g.quizName, modeLabel(g.mode), formatDuration(g.durationSec), g.questionCount, g.participantCount, g.winner, g.participants[0]?.score ?? 0]);
  const esc = (v: unknown) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  const csv = [header, ...rows].map((row) => row.map(esc).join(";")).join("\r\n");
  downloadBlob(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }), `Klark.QuizMaster — аналитика.csv`);
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
