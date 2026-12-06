// "Угадай мелодию": checking a typed answer. Ported from the Crashtune project (PolyForm Noncommercial License 1.0.0,
// Copyright (c) 2026 Crashtune Contributors; see THIRD_PARTY_NOTICES.md) and adapted to Russian text:
// "ё" equals "е", punctuation and register are ignored, small typos are accepted.

export function normalizeGuess(value: string): string {
  return value
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[àáâãä]/g, "a").replace(/[èéêë]/g, "e").replace(/[ìíîï]/g, "i")
    .replace(/[òóôõö]/g, "o").replace(/[ùúûü]/g, "u").replace(/ñ/g, "n").replace(/ß/g, "ss")
    .replace(/[^a-z0-9а-я\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 3) return 99;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

function fuzzyOk(a: string, b: string): boolean {
  if (a === b) return true;
  const length = Math.max(a.length, b.length);
  if (length <= 4) return false;
  if (Math.abs(a.length - b.length) > 2) return false;
  return levenshtein(a, b) <= (length <= 8 ? 1 : 2);
}

/** loose: the typed text only has to be a part of the target (used for the performer and for extra answers). */
export function guessMatches(guess: string, target: string, loose = false): boolean {
  const g = normalizeGuess(guess);
  const t = normalizeGuess(target);
  if (!g || !t) return false;
  if (g.includes(t)) return true;
  if (fuzzyOk(g, t)) return true;
  if (g.length >= 5 && t.includes(g)) {
    if (loose || g.length * 2.5 >= t.length) return true;
  }
  const gWords = g.split(" ");
  const tWords = t.split(" ");
  const significant = gWords.filter((word) => word.length >= 4);
  if (significant.length > 0 && significant.every((word) => tWords.some((other) => fuzzyOk(word, other)))) return true;
  if (gWords.length === 1 && gWords[0].length >= 4 && tWords.some((other) => fuzzyOk(gWords[0], other))) return true;
  if (loose && g.length >= 5) {
    const gNoSpace = g.replace(/ /g, "");
    const tNoSpace = t.replace(/ /g, "");
    if (tNoSpace.includes(gNoSpace) || fuzzyOk(gNoSpace, tNoSpace)) return true;
  }
  return false;
}

export interface GuessTarget {
  title: string;
  artist: string;
  /** Other answers that are accepted (the film, the series, another name of the song) */
  extra_answers: string[];
}

/** The answer is right when it matches the title, the performer or one of the extra answers. */
export function songMatches(guess: string, song: GuessTarget): boolean {
  if (guessMatches(guess, song.title, true)) return true;
  if (song.artist && guessMatches(guess, song.artist, true)) return true;
  return song.extra_answers.some((answer) => answer.trim() && guessMatches(guess, answer, true));
}

// ---- Letter hints: the title is shown as "_ _ р _ _" and letters are opened from both ends ---------------------------

const LETTER = /[a-zа-яё0-9]/i;

export function outsideInOrder(title: string): number[] {
  const indices: number[] = [];
  for (let i = 0; i < title.length; i++) if (LETTER.test(title[i])) indices.push(i);
  const order: number[] = [];
  let left = 0, right = indices.length - 1;
  while (left <= right) {
    order.push(indices[left++]);
    if (left <= right) order.push(indices[right--]);
  }
  return order;
}

/** The title with the given positions opened and the other letters replaced by "_". */
export function maskTitle(title: string, revealed: Set<number>): string {
  return title.split("").map((char, index) => (!LETTER.test(char) ? char : revealed.has(index) ? char : "_")).join("");
}

/** When (in seconds from the start of the round) each pair of letters opens. Same pacing as in Crashtune. */
export function letterHintSchedule(title: string, guessTime: number, random = false): { at: number; positions: number[] }[] {
  const base = outsideInOrder(title);
  if (!base.length) return [];
  const order = random ? [...base].sort(() => Math.random() - 0.5) : base;
  const count = order.length;
  const startFraction = count <= 3 ? 0.75 : count <= 5 ? 0.6 : 0.25;
  const windowFraction = count <= 5 ? 0.22 : 0.65;
  const start = Math.round(guessTime * startFraction);
  const window = Math.round(guessTime * windowFraction);
  const steps = Math.ceil(order.length / 2);
  const interval = steps > 1 ? Math.max(1, Math.round(window / (steps - 1))) : window;
  const result: { at: number; positions: number[] }[] = [];
  for (let i = 0; i < steps; i++) {
    const positions = [order[i * 2]];
    if (i * 2 + 1 < order.length) positions.push(order[i * 2 + 1]);
    result.push({ at: start + i * interval, positions });
  }
  return result;
}

// ---- Points: 1 for the answer, +2 in the first quarter of the time, +1 in the second, +1 for the third answer in a row -----

export interface ScoringRules {
  base_points: number;
  speed_bonus: boolean;
  streak_bonus: boolean;
}

export function awardPoints(rules: ScoringRules, elapsedSeconds: number, guessTime: number, streakBefore: number) {
  const fraction = Math.max(0, Math.min(1, elapsedSeconds / Math.max(1, guessTime)));
  const speedBonus = rules.speed_bonus ? (fraction < 0.25 ? 2 : fraction < 0.5 ? 1 : 0) : 0;
  const streak = streakBefore + 1;
  const streakBonus = rules.streak_bonus && streak >= 3 ? 1 : 0;
  return { points: rules.base_points + speedBonus + streakBonus, speedBonus, streakBonus, streak };
}
