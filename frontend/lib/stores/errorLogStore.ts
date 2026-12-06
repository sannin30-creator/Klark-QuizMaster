import { writable } from "svelte/store";
import { errorDialog } from "$stores/dialogStore.svelte.ts";
import { APP_VERSION } from "$lib/constants";

export type DiagnosticLevel = "INFO" | "WARNING" | "ERROR";

export interface ErrorLogEntry {
  id: string;
  time: string;
  level: DiagnosticLevel;
  category: string;
  message: string;
  details?: string;
  context: Record<string, string | number | boolean | null>;
}

const STORAGE_KEY = "klark-quizmaster-error-log";
const SESSION_KEY = "klark-quizmaster-diagnostic-session";
const MAX_ENTRIES = 500;
const DEDUPE_MS = 3000;

function getSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    sessionStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    return `session-${Date.now()}`;
  }
}

function getRole(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.has("join")) return "participant_phone";
    if (params.get("projector") === "game" || params.get("projector") === "1" || params.get("projector") === "teams" || params.get("projector") === "melody") return "projector";
  } catch {}
  return "operator";
}

function baseContext(): Record<string, string | number | boolean | null> {
  try {
    return {
      appVersion: APP_VERSION,
      sessionId: getSessionId(),
      role: getRole(),
      page: window.location.pathname,
      url: window.location.href,
      visibility: document.visibilityState,
      online: navigator.onLine,
      screen: `${window.innerWidth}x${window.innerHeight}`,
      userAgent: navigator.userAgent
    };
  } catch {
    return { appVersion: APP_VERSION, sessionId: getSessionId(), role: "unknown" };
  }
}

function loadStored(): ErrorLogEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const value = raw ? JSON.parse(raw) : [];
    return Array.isArray(value) ? value.slice(-MAX_ENTRIES) : [];
  } catch { return []; }
}

export const errorLogStore = writable<ErrorLogEntry[]>(loadStored());

export interface DiagnosticExplanation { title: string; cause: string; action: string; }

/** Короткое объяснение распространённых ошибок для оператора, без замены технического журнала. */
export function explainDiagnostic(entry: ErrorLogEntry): DiagnosticExplanation {
  const raw = `${entry.message}\n${entry.details ?? ""}`;
  if (/gameData is undefined|неполное состояние игры|state-request|состояни.*проектор/i.test(raw)) {
    return { title: "Состояние игры не получено", cause: "Проектор получил сообщение до того, как ведущий создал или передал полные данные игровой сессии, либо пакет состояния устарел.", action: "Не закрывайте игру; проверьте, что окно ведущего открыто и игра действительно запущена. Если заставка остаётся, перезапустите проектор и сохраните новый журнал." };
  }
  if (/MediaLoadInvalidURI|NS_ERROR_DOM_INVALID_STATE_ERR|медиаресурс|media resource/i.test(raw)) {
    return { title: "Не удалось открыть медиафайл", cause: "Ссылка на временный blob-файл уже недействительна, файл ещё не загружен или источник был заменён во время воспроизведения.", action: "Повторно загрузите аудио/видео в пак и запустите вопрос ещё раз. Если ошибка повторяется, укажите её время и имя медиафайла." };
  }
  if (/AbortError|fetching process.*aborted/i.test(raw)) {
    return { title: "Загрузка была прервана", cause: "Браузер отменил загрузку ресурса; это часто происходит при смене экрана или замене медиафайла и не всегда означает критический сбой.", action: "Если функция продолжает работать, дополнительных действий не требуется. Если файл не воспроизводится — повторите загрузку и проверьте источник." };
  }
  if (/WebSocket|соединени.*потеряно|socketState/i.test(raw)) {
    return { title: "Потеряно соединение с локальным сервером", cause: "Соединение разорвано или сервер временно не отвечает.", action: "Проверьте, что локальный сервер работает и не заблокирован защитной программой; дождитесь автоматического переподключения." };
  }
  if (/quota|IndexedDB|localStorage|сохранить визуальн|сохранени.*не выполнено/i.test(raw)) {
    return { title: "Не удалось сохранить локальные данные", cause: "Локальное хранилище недоступно, переполнено или браузер запретил запись.", action: "Экспортируйте важные темы в файл, проверьте свободное место и разрешение на хранение данных в браузере." };
  }
  if (/TypeError|ReferenceError|SyntaxError|необработанн.*javascript/i.test(raw)) {
    return { title: "Внутренняя ошибка приложения", cause: "Код обратился к отсутствующим данным или получил значение неожиданного формата.", action: "Повторите действие один раз. Если ошибка повторяется, сохраните журнал и передайте его разработчику." };
  }
  if (entry.level === "WARNING") return { title: "Предупреждение", cause: entry.details || "Приложение обнаружило ситуацию, которая может повлиять на отдельную функцию.", action: "Проверьте, работает ли функция; при повторении сохраните диагностический журнал." };
  if (entry.level === "INFO") return { title: "Информационное событие", cause: entry.details || "Приложение записало обычное событие работы.", action: "Действия не требуются, если не наблюдается проблема." };
  return { title: "Причина пока не классифицирована", cause: entry.details || "В журнале нет достаточных данных, чтобы уверенно определить причину.", action: "Сохраните полный журнал и укажите, какое действие привело к ошибке." };
}

function persist(entries: ErrorLogEntry[]) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(-MAX_ENTRIES))); } catch {}
}

let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingAutoEntries: ErrorLogEntry[] = [];

function localDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

async function flushAutoSave() {
  autoSaveTimer = null;
  const batch = pendingAutoEntries.splice(0, pendingAutoEntries.length);
  if (!batch.length) return;
  try {
    await fetch("/api/logs/auto", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The server writes one file per calendar day; the day is the local date of this computer.
      body: JSON.stringify({ entries: batch, day: localDay() }),
      keepalive: true
    });
  } catch {
    // Diagnostics must never interfere with the application.
  }
}

function queueAutoSave(entry: ErrorLogEntry) {
  pendingAutoEntries.push(entry);
  if (autoSaveTimer !== null) clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => void flushAutoSave(), 900);
}

function normalizeDetails(details?: unknown): string | undefined {
  if (details === undefined || details === null) return undefined;
  if (details instanceof Error) return `${details.name}: ${details.message}\n${details.stack ?? ""}`;
  if (typeof details === "string") return details;
  try { return JSON.stringify(details, null, 2); } catch { return String(details); }
}

function record(level: DiagnosticLevel, category: string, message: string, details?: unknown, extraContext?: Record<string, string | number | boolean | null>) {
  const detailText = normalizeDetails(details);
  const entry: ErrorLogEntry = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    time: new Date().toISOString(),
    level,
    category,
    message,
    details: detailText,
    context: { ...baseContext(), ...(extraContext ?? {}) }
  };

  let accepted = false;
  errorLogStore.update((entries) => {
    const last = entries[entries.length - 1];
    if (last && last.level === level && last.category === category && last.message === message &&
        Date.now() - Date.parse(last.time) < DEDUPE_MS) {
      return entries;
    }
    const next = [...entries.slice(-(MAX_ENTRIES - 1)), entry];
    persist(next);
    accepted = true;
    return next;
  });
  if (accepted) queueAutoSave(entry);
}

export function recordInfo(message: string, details?: unknown, context?: Record<string, string | number | boolean | null>) {
  record("INFO", "application", message, details, context);
}

export function recordWarning(message: string, details?: unknown, context?: Record<string, string | number | boolean | null>) {
  record("WARNING", "application", message, details, context);
}

export function recordError(message: string, details?: unknown, context?: Record<string, string | number | boolean | null>) {
  record("ERROR", "application", message, details, context);
}

export function recordDiagnostic(category: string, level: DiagnosticLevel, message: string, details?: unknown, context?: Record<string, string | number | boolean | null>) {
  record(level, category, message, details, context);
}

export async function saveErrorLog(): Promise<string | null> {
  let current: ErrorLogEntry[] = [];
  errorLogStore.subscribe((value) => (current = value))();

  const text = [
    "Klark.QuizMaster — диагностический журнал",
    `Время создания: ${new Date().toLocaleString("ru-RU")}`,
    `Версия приложения: ${APP_VERSION}`,
    `Сессия: ${getSessionId()}`,
    `Роль: ${getRole()}`,
    `Адрес: ${window.location.href}`,
    `Браузер: ${navigator.userAgent}`,
    "",
    ...current.map((entry, index) => [
      `===== Событие ${index + 1} | ${entry.level} | ${entry.category} =====`,
      `[${entry.time}] ${entry.message}`,
      `Контекст: ${JSON.stringify(entry.context)}`,
      entry.details ?? "",
      ""
    ].join("\n"))
  ].join("\n");

  try {
    const response = await fetch("/api/logs/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text })
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json() as { path: string };
    errorDialog("Диагностический журнал сохранён", `Файл сохранён в папку:\n${data.path}`);
    return data.path;
  } catch (error) {
    console.error("Не удалось сохранить диагностический журнал", error);
    errorDialog("Не удалось сохранить диагностический журнал", "Проверьте, что Klark.QuizMaster запущен и имеет доступ к папке для журналов.");
    return null;
  }
}
