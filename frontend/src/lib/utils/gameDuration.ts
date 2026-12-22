// Примерное время игры: одна общая модель для викторины (командная игра, игра с телефонов, игра по сети) и для «Угадай мелодию».
// Все «человеческие» допущения собраны в TIME ниже, чтобы их можно было подогнать под реальные игры в одном месте.
import { getMechanic } from "$lib/utils/melodyMechanics";
import { isPlayableItem } from "$lib/utils/melodyRounds";
import type { MelodyItem, MelodyPackV2, MelodyRound } from "$lib/utils/melodyPackV2";
import type { ConcertSetup } from "$stores/concertStore";

/** Секунды. Подобраны для живой игры; если игры идут быстрее или медленнее, меняйте здесь. */
export const TIME = {
  gameOpening: 20, // заставка, правила, ведущий приветствует
  startSlide: 15, // стартовый слайд пака
  finalResults: 40, // итоговая таблица и объявление победителей
  perFinalTeam: 3,
  roundIntro: 8, // переход к туру
  introSpeechCap: 40, // подводка ведущего читается вслух, но не дольше
  introImage: 3,
  intermediate: 15, // таблица промежуточных результатов
  perIntermediateTeam: 2,
  questionTransition: 3, // вопрос появился на экране
  readAloudShare: 0.5, // доля чтения вопроса вслух, которая не совпадает с таймером ответа
  defaultVideo: 20,
  defaultAudio: 5,
  revealMin: 4, // показ правильного ответа
  revealManualExtra: 3, // оператор сам нажимает «дальше»
  revealVideo: 15,
  revealAudio: 5,
  perTeamVerdict: 2, // оператор отмечает ответ каждой команды
  verdictBase: 4,
  expressPerQuestion: 5,
  speechWordsPerSecond: 2.7,
  concertTransition: { auto: 10, manual: 20 },
  concertDefaultVideo: 180,
  concertDefaultAudio: 150,
  concertImageOnly: 60
};

export interface EstimatePart { label: string; seconds: number }
export interface Estimate { seconds: number; parts: EstimatePart[] }

export function formatApproxTime(totalSeconds: number): string {
  const minutes = Math.max(1, Math.round(totalSeconds / 60));
  if (minutes < 60) return `около ${minutes} мин.`;
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return m ? `около ${h} ч. ${m} мин.` : `около ${h} ч.`;
}

const wordCount = (text: string) => text.trim().match(/\S+/g)?.length ?? 0;
const speech = (text: string, cap: number) => Math.min(cap, wordCount(text) / TIME.speechWordsPerSecond);

function finish(parts: EstimatePart[]): Estimate {
  const clean = parts.filter((part) => part.seconds >= 1).map((part) => ({ label: part.label, seconds: Math.round(part.seconds) }));
  return { seconds: clean.reduce((sum, part) => sum + part.seconds, 0), parts: clean };
}

/** The text for the tooltip: how the time is made up. */
export function describeParts(estimate: Estimate): string {
  return estimate.parts.map((part) => `${part.label}: ${formatApproxTime(part.seconds).replace("около ", "~")}`).join("\n");
}

// ---------- concert ----------

const durationCache = new WeakMap<Blob, Promise<number | null>>();

/** Length of a video or a piece of music in seconds (null if it cannot be read). */
export function mediaSeconds(blob: Blob, kind: "audio" | "video"): Promise<number | null> {
  let known = durationCache.get(blob);
  if (!known) {
    known = new Promise<number | null>((resolve) => {
      const url = URL.createObjectURL(blob);
      const el = document.createElement(kind);
      const done = (value: number | null) => { URL.revokeObjectURL(url); resolve(value); };
      el.preload = "metadata";
      el.onloadedmetadata = () => done(Number.isFinite(el.duration) ? el.duration : null);
      el.onerror = () => done(null);
      el.src = url;
    });
    durationCache.set(blob, known);
  }
  return known;
}

/** How long each enabled concert number lasts (by the tour after which it is shown). */
export async function measureConcert(setup: ConcertSetup): Promise<Record<string, number>> {
  const result: Record<string, number> = {};
  if (!setup.enabled) return result;
  for (const item of setup.breaks) {
    if (!item.enabled) continue;
    const video = item.video ? await mediaSeconds(item.video.blob, "video") : null;
    const audio = item.audio ? await mediaSeconds(item.audio.blob, "audio") : null;
    const own = item.video ? video ?? TIME.concertDefaultVideo : item.audio ? audio ?? TIME.concertDefaultAudio : TIME.concertImageOnly;
    result[item.blockId] = own + TIME.concertTransition[setup.mode === "auto" ? "auto" : "manual"];
  }
  return result;
}

/** Concert numbers that really happen in this game (after the tours that exist). */
export function concertTotal(durations: Record<string, number>, blockIds: string[]): number {
  return blockIds.reduce((sum, id) => sum + (durations[id] ?? 0), 0);
}

// ---------- quiz ----------

export type QuizEstimateMode = "standard" | "first" | "phones" | "lobby";

export interface QuizEstimateQuestion {
  block: string | null;
  text: string;
  /** seconds of the question music (it sets the time of the question) */
  audioSeconds?: number | null;
  hasAudio?: boolean;
  videoSeconds?: number | null;
  hasVideo?: boolean;
  revealAudioSeconds?: number | null;
  hasRevealAudio?: boolean;
  revealVideoSeconds?: number | null;
  hasRevealVideo?: boolean;
  /** seconds of the comment under the correct answer (0 = no comment) */
  commentSeconds?: number;
}

export interface QuizEstimateTour { answerSeconds: number; introText?: string; hasIntroImage?: boolean }

export interface QuizEstimateInput {
  mode: QuizEstimateMode;
  teams: number;
  questions: QuizEstimateQuestion[];
  /** settings of the tours; "__main__" is the part of the quiz without a tour */
  tours: Record<string, QuizEstimateTour>;
  startSlide?: boolean;
  /** are the correct answers shown after the tour (true/false for a tour key) */
  reveal: (key: string) => boolean;
  revealByOperator?: boolean;
  intermediate: (key: string) => boolean;
  express?: (key: string) => boolean;
  finalResults?: boolean;
  concertSeconds?: number;
  /** the speed mode of the phone game: the question ends at the first answer */
  speed?: boolean;
}

export function estimateQuiz(input: QuizEstimateInput): Estimate {
  const teams = Math.max(1, input.teams);
  const keys = [...new Set(input.questions.map((q) => q.block ?? "__main__"))];
  const share = input.mode === "first" ? 0.6 : input.mode === "phones" ? (input.speed ? 0.5 : 0.85) : input.mode === "lobby" ? 0.9 : 1;
  const verdict = input.mode === "standard" ? TIME.verdictBase + TIME.perTeamVerdict * Math.min(teams, 8) : input.mode === "first" ? 5 : input.mode === "phones" ? 4 : 5;

  let show = 0, answer = 0, check = 0, reveal = 0, express = 0;
  for (const q of input.questions) {
    const key = q.block ?? "__main__";
    const tour = input.tours[key] ?? input.tours.__main__ ?? { answerSeconds: 15 };
    const lengthOfMusic = q.audioSeconds && q.audioSeconds >= 1 ? q.audioSeconds : null;
    show += TIME.questionTransition + speech(q.text, 25) * TIME.readAloudShare;
    if (q.hasVideo) show += q.videoSeconds ?? TIME.defaultVideo;
    else if (q.hasAudio && !lengthOfMusic) show += TIME.defaultAudio;
    answer += Math.max(1, lengthOfMusic ?? tour.answerSeconds) * share;
    check += verdict;
    if (input.reveal(key)) {
      const media = q.hasRevealVideo ? q.revealVideoSeconds ?? TIME.revealVideo : q.hasRevealAudio ? q.revealAudioSeconds ?? TIME.revealAudio : 0;
      reveal += Math.max(TIME.revealMin, q.commentSeconds ?? 0) + media + (input.revealByOperator ? TIME.revealManualExtra : 0);
    }
    if (input.express?.(key)) express += TIME.expressPerQuestion;
  }

  let rounds = 0, intermediate = 0;
  keys.forEach((key, index) => {
    const tour = input.tours[key] ?? input.tours.__main__ ?? { answerSeconds: 15 };
    rounds += TIME.roundIntro + speech(tour.introText ?? "", TIME.introSpeechCap) + (tour.hasIntroImage ? TIME.introImage : 0);
    if (input.reveal(key)) rounds += 6;
    if (input.intermediate(key) && index < keys.length - 1) intermediate += TIME.intermediate + TIME.perIntermediateTeam * Math.min(teams, 10);
  });

  const opening = TIME.gameOpening + (input.startSlide ? TIME.startSlide : 0);
  const closing = input.finalResults === false ? 15 : TIME.finalResults + TIME.perFinalTeam * Math.min(teams, 10);
  return finish([
    { label: "Показ вопросов и медиа", seconds: show },
    { label: "Время на ответы", seconds: answer },
    { label: "Проверка ответов", seconds: check },
    { label: "Показ правильных ответов", seconds: reveal },
    { label: "Туры и подводки", seconds: rounds },
    { label: "Экспресс-повтор", seconds: express },
    { label: "Промежуточные результаты", seconds: intermediate },
    { label: "Концерт", seconds: input.concertSeconds ?? 0 },
    { label: "Начало игры и итоги", seconds: opening + closing }
  ]);
}

// ---------- melody game ----------

export interface MelodyEstimateInput {
  pack: MelodyPackV2;
  teams: number;
  autoNext?: boolean;
  /** show the intermediate results after this tour (by its id) */
  intermediate?: (roundId: string) => boolean;
  /** seconds of the concert numbers by the id of the tour after which they happen */
  concert?: Record<string, number>;
  /** length of the recordings by their uuid (seconds), when known */
  recordings?: Record<string, number>;
}

const num = (fields: Record<string, unknown>, key: string, fallback: number) => (typeof fields[key] === "number" && Number.isFinite(fields[key] as number) ? (fields[key] as number) : fallback);
const flag = (fields: Record<string, unknown>, key: string, fallback: boolean) => (typeof fields[key] === "boolean" ? (fields[key] as boolean) : fallback);
const text = (fields: Record<string, unknown>, key: string) => (typeof fields[key] === "string" ? (fields[key] as string) : "");

/** How much of the time the song really plays: the team usually answers before the limit. */
const MELODY_PLAY_SHARE = 0.7;
/** The team answers faster than the whole time that is given. */
const MELODY_ANSWER_SHARE = 0.6;

export function estimateMelody(input: MelodyEstimateInput): Estimate {
  const teams = Math.max(1, input.teams);
  const rounds = input.pack.rounds.filter((round) => round.groups.some((group) => group.items.some((item) => isPlayableItem(round.mechanic, item))));
  const recording = (item: MelodyItem, key: string, fallback: number) => { const uuid = item.fields[key]; return (typeof uuid === "string" && input.recordings?.[uuid]) || fallback; };
  let show = 0, play = 0, answer = 0, reveal = 0, roundsTime = 0, intermediate = 0, turns = 0;

  rounds.forEach((round: MelodyRound, index) => {
    const def = getMechanic(round.mechanic);
    const settings: Record<string, unknown> = { ...Object.fromEntries(def.roundFields.map((field) => [field.key, field.def])), ...round.settings };
    const items = round.groups.flatMap((group) => group.items).filter((item) => isPlayableItem(round.mechanic, item));
    const answerTime = num(settings, "answer_time", 15);
    const wrap = TIME.roundIntro + speech(round.intro_text, TIME.introSpeechCap) + 10 /* правила тура */ + 6; /* итоги тура */
    roundsTime += wrap;
    if (input.intermediate?.(round.id) && index < rounds.length - 1) intermediate += TIME.intermediate + TIME.perIntermediateTeam * Math.min(teams, 10);

    if (round.mechanic === "marathon") {
      // each player has his own minutes: the sets of the players are played one after another
      const players = Math.min(teams, round.groups.length || teams);
      turns += players * (num(settings, "time_seconds", 60) + 15) + 10;
      return;
    }
    const limit = round.mechanic === "classic" ? num(settings, "guess_time", 30) : round.mechanic === "missing_word" || round.mechanic === "reverse" ? num(settings, "listen_seconds", 45) : 20;
    const played = round.mechanic === "classic" ? Math.min(items.length, num(settings, "rounds", items.length)) : items.length;
    for (const item of items.slice(0, played)) {
      const f = item.fields;
      show += TIME.questionTransition + (round.mechanic === "missing_word" ? speech(text(f, "text"), 15) * TIME.readAloudShare : 0);
      const songSeconds = flag(f, "full_song", false) ? recording(item, "audio", 30) : num(f, "clip_seconds", 0) || limit;
      let listening = Math.min(limit, songSeconds || limit);
      if (round.mechanic === "classic") listening = Math.min(limit, songSeconds || limit);
      if (round.mechanic === "categories") { show += 6; listening = songSeconds || 20; }
      if (round.mechanic === "missing_word" || round.mechanic === "reverse") listening = flag(f, "full_song", false) ? recording(item, "audio", limit) : limit;
      if (round.mechanic === "notes_bet") {
        const low = num(settings, "min_notes", 2), high = num(settings, "max_notes", 20);
        show += 20; // команды делают ставки
        listening = ((low + high) / 2) * 0.7 * 1.25; // ноты играются по одной, иногда второй попыткой
      }
      play += listening * (round.mechanic === "notes_bet" ? 1 : MELODY_PLAY_SHARE);
      answer += answerTime * MELODY_ANSWER_SHARE + TIME.verdictBase;
      // правильный ответ: музыка ответа играет, пока оператор не нажмёт «дальше»
      const answerMusic = text(f, "answer_audio") || text(f, "full_audio");
      let shown = input.autoNext ? num(settings, "reveal_time", 8) : 8;
      if (answerMusic) shown = Math.max(shown, flag(f, "answer_full", true) ? Math.min(40, recording(item, text(f, "full_audio") ? "full_audio" : "answer_audio", 25)) : Math.min(40, num(f, "answer_clip", 15) || 15));
      if (round.mechanic === "reverse") shown = Math.max(shown, 10);
      reveal += shown + speech(text(f, "comment"), 12);
    }
  });

  const concert = input.concert ? concertTotal(input.concert, rounds.map((round) => round.id)) : 0;
  return finish([
    { label: "Показ вопросов", seconds: show },
    { label: "Звучание мелодий", seconds: play },
    { label: "Ответы команд", seconds: answer },
    { label: "Правильные ответы", seconds: reveal },
    { label: "Марафон (ходы игроков)", seconds: turns },
    { label: "Туры, подводки и правила", seconds: roundsTime },
    { label: "Промежуточные результаты", seconds: intermediate },
    { label: "Концерт", seconds: concert },
    { label: "Начало игры и итоги", seconds: TIME.gameOpening + TIME.finalResults + TIME.perFinalTeam * Math.min(teams, 10) }
  ]);
}

/** The questions and tours of a quiz pack in the form the model needs (phone game and network game). */
export function quizFromPack(questions: any[], blocks: any[], noTour: any): { questions: QuizEstimateQuestion[]; tours: Record<string, QuizEstimateTour> } {
  const tour = (block: any): QuizEstimateTour => ({ answerSeconds: Math.max(1, Number(block?.answer_time ?? noTour?.answer_time ?? 15000) / 1000), introText: String(block?.intro_text ?? ""), hasIntroImage: !!block?.intro_image });
  const tours: Record<string, QuizEstimateTour> = { __main__: tour(noTour) };
  for (const block of blocks ?? []) tours[block.id] = tour(block);
  const seconds = (media: any) => (media?.duration_ms ? media.duration_ms / 1000 : null);
  return {
    tours,
    questions: (questions ?? []).map((q) => ({
      block: q.block_id ?? null, text: q.text ?? "",
      audioSeconds: seconds(q.audio), hasAudio: !!q.audio, videoSeconds: seconds(q.video), hasVideo: !!q.video,
      revealAudioSeconds: seconds(q.reveal_audio), hasRevealAudio: !!q.reveal_audio, revealVideoSeconds: seconds(q.reveal_video), hasRevealVideo: !!q.reveal_video,
      commentSeconds: q.reveal_comment_enabled && q.reveal_comment?.trim() ? Math.max(1, Number(q.reveal_comment_duration ?? 5)) : 0
    }))
  };
}
