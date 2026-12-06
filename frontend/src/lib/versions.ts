// Version compatibility rules of Klark.QuizMaster (v1.4).
//
// Three kinds of files carry a version and are checked when they are opened:
//   * a game pack (.quizler)         -> format_version + compatibility.minimum_app_version
//   * a visual theme pack (.klarkpack) -> manifest.format + manifest.minimum_app_version
//   * a visual theme pack inside a game pack (checked together with the game)
//
// The rule is simple: a file made by a NEWER program must never be opened by an OLDER one. Every export writes the
// program version into the file as "minimum_app_version"; the opening program compares that number with its own
// APP_VERSION and stops with an explanation (a CompatibilityError, shown in a window) if the file is newer.
//
// The same rule is repeated in scripts/prepare-media.mjs for packs that are built into the program.

import { APP_VERSION, QUIZ_FORMAT_VERSION, VISUAL_PACK_FORMAT_VERSION } from "$lib/constants";

/** Compares dotted version numbers ("1.4", "1.3.10", "1.4.0"). Missing parts count as 0. Returns <0, 0 or >0. */
export function compareVersions(a: string, b: string): number {
  const parts = (value: string) => String(value ?? "").trim().replace(/^v/i, "").split(".").map((part) => Number.parseInt(part, 10) || 0);
  const av = parts(a);
  const bv = parts(b);
  const length = Math.max(av.length, bv.length, 3);
  for (let i = 0; i < length; i += 1) {
    const difference = (av[i] ?? 0) - (bv[i] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export type CompatibilitySubject = "game" | "theme";

/** The file cannot be opened by this version of the program. The message is written for the user. */
export class CompatibilityError extends Error {
  readonly subject: CompatibilitySubject;
  readonly requiredVersion: string | null;
  constructor(subject: CompatibilitySubject, message: string, requiredVersion: string | null = null) {
    super(message);
    this.name = "CompatibilityError";
    this.subject = subject;
    this.requiredVersion = requiredVersion;
  }
}

export const INCOMPATIBLE_TITLE = "Версии не совместимы";

/** Title of the error window: a dedicated one for version problems, the caller's own title otherwise. */
export function errorTitle(error: unknown, fallback: string): string {
  return error instanceof CompatibilityError ? INCOMPATIBLE_TITLE : fallback;
}

function quoted(name?: string | null): string {
  const value = String(name ?? "").trim();
  return value ? ` «${value}»` : "";
}

export interface GameVersionInfo {
  name?: string | null;
  format_version: number;
  created_with_version?: string | null;
  minimum_app_version?: string | null;
}

/** Throws a CompatibilityError when a game pack (.quizler) was made for a newer program than this one. */
export function assertGameCompatible(info: GameVersionInfo): void {
  const createdWith = String(info.created_with_version ?? "").trim();
  const minimum = String(info.minimum_app_version ?? "").trim();
  const needed = minimum && compareVersions(minimum, APP_VERSION) > 0 ? minimum : (createdWith && compareVersions(createdWith, APP_VERSION) > 0 ? createdWith : "");
  if (info.format_version > QUIZ_FORMAT_VERSION || needed) {
    const required = needed || createdWith || "более новая";
    throw new CompatibilityError(
      "game",
      [
        `Игра${quoted(info.name)} создана в более новой версии Klark.QuizMaster${createdWith ? ` (${createdWith})` : ""}.`,
        `У вас установлена версия ${APP_VERSION}${info.format_version > QUIZ_FORMAT_VERSION ? `, она читает файлы формата до ${QUIZ_FORMAT_VERSION}, а в этом файле формат ${info.format_version}` : ""}.`,
        `Чтобы запустить эту игру, установите Klark.QuizMaster ${required} или новее. Игра не открыта, ваши данные не изменены.`
      ].join("\n"),
      needed || null
    );
  }
}

export interface ThemeVersionInfo {
  name?: string | null;
  format: number;
  created_with_version?: string | null;
  minimum_app_version?: string | null;
}

/** Throws a CompatibilityError when a visual theme pack (.klarkpack) was made for a newer program than this one. */
export function assertThemeCompatible(info: ThemeVersionInfo): void {
  const createdWith = String(info.created_with_version ?? "").trim();
  const minimum = String(info.minimum_app_version ?? "").trim();
  const needed = minimum && compareVersions(minimum, APP_VERSION) > 0 ? minimum : (createdWith && compareVersions(createdWith, APP_VERSION) > 0 ? createdWith : "");
  if (info.format > VISUAL_PACK_FORMAT_VERSION || needed) {
    const required = needed || createdWith || "более новая";
    throw new CompatibilityError(
      "theme",
      [
        `Визуальная тема${quoted(info.name)} создана в более новой версии Klark.QuizMaster${createdWith ? ` (${createdWith})` : ""}.`,
        `У вас установлена версия ${APP_VERSION}${info.format > VISUAL_PACK_FORMAT_VERSION ? `, она читает паки формата до ${VISUAL_PACK_FORMAT_VERSION}, а в этом файле формат ${info.format}` : ""}.`,
        `Чтобы использовать эту тему, установите Klark.QuizMaster ${required} или новее. Тема не загружена.`
      ].join("\n"),
      needed || null
    );
  }
}
