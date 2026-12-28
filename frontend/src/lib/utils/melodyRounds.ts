// v1.15: the rules of a game with rounds (туры) of "Угадай мелодию" as a plain state machine (no browser, no sound).
// It gives the same public methods and the same snapshot (MelodyState) as MelodyEngine, so the operator page works with both.
//
// A game is a list of steps: for every round [intro] -> rules -> question, question, ... Then the end.
// Question: ready -> playing -> (buzz -> answering -> right: reveal | wrong: back to playing) -> reveal -> the next step.
// Mechanics played here: "artist" (name the performer), "missing_word" (name the missing word), "classic" (name the song, flat points).

import type { MelodySong } from "$lib/utils/melodyFormat";
import type { MelodyPhase, MelodyState, MelodyTeam, RoundResult, TeamInput } from "$lib/utils/melodyEngine";
import type { MelodyItem, MelodyPackV2, MelodyRound } from "$lib/utils/melodyPackV2";
import type { FieldValue, MechanicId } from "$lib/utils/melodyMechanics";
import { getMechanic } from "$lib/utils/melodyMechanics";

/** The mechanics this engine can play. The others wait for their own stage. */
export const ROUNDS_ENGINE_MECHANICS: MechanicId[] = ["categories", "marathon", "notes_bet", "reverse", "artist", "missing_word", "classic"];

export interface MelodyRoundsView {
  /** notes tour: the tied notes are counted once */
  mergeTies?: boolean;
  roundIndex: number;
  roundCount: number;
  roundName: string;
  mechanic: MechanicId;
  mechanicTitle: string;
  introText: string;
  introImage: string | null;
  rulesText: string;
  backgroundAudio: string | null;
  /** 0-100 */
  backgroundVolume: number;
  /** 0-based number of the question inside the round */
  questionIndex: number;
  questionCount: number;
  points: number;
  answerSeconds: number;
  revealSeconds: number;
  /** What the players read while the melody plays: the text of the song with the gap, or the hint. */
  promptBefore: string;
  promptAfter: string;
  hasGap: boolean;
  /** The gap as dashes by the number of letters ("_ _ _ _"), or one long line. */
  gapMask: string;
  /** The answer lines of the reveal screen. */
  answerMain: string;
  answerSub: string;
  fullText: string;
  lyrics: string;
  comment: string;
  revealAudio: string | null;
  /** From which second and for how many seconds (0 = to the end) the music of the answer plays */
  revealStart: number;
  revealClip: number;
  /** The melody plays to the end: the time of the question is the length of the recording */
  fullSong: boolean;
  questionImage: string | null;
  revealImage: string | null;
  /** The missing word appears blinking and then lights up. */
  blink: boolean;
  /** The category of the chosen note and its price (the board round). */
  categoryName: string;
  price: number;
  /** The board of the round (only while the round is a board round). */
  board: MelodyBoardView | null;
  /** The turn of a player in a marathon round */
  turn: MelodyTurnView | null;
  /** A message for the operator (for example, that a round was skipped) */
  notice: string;
  /** id of the visual theme of the round ("" = the theme chosen for the game) */
  themeId: string;
  /** uuid of the MIDI file of a "notes" question */
  midi: string | null;
  /** The bets of a "notes" question */
  notes: MelodyNotesView | null;
}

export interface MelodyNotesView {
  minNotes: number;
  maxNotes: number;
  /** The bets in the order the teams answer */
  bets: { teamId: string; teamName: string; bet: number }[];
  /** 1-based number of the attempt that is played now, and the team and the bet of it (empty before the bets are made) */
  attemptNumber: number;
  attemptTeamId: string | null;
  attemptTeamName: string;
  attemptBet: number;
  /** Changes when the notes must be played again (a new attempt or a repeat). */
  playToken: number;
}

export interface MelodyTurnView {
  teamId: string;
  teamName: string;
  timeSeconds: number;
  correct: number;
  points: number;
  /** 1-based number of the melody of the set that is played now */
  songNumber: number;
  deckSize: number;
}

export interface MelodyBoardView {
  /** The team that chooses the next note */
  chooserTeamId: string | null;
  categories: { name: string; cells: { id: string; price: number; used: boolean }[] }[];
  /** the questions are mixed: the operator does not see the prices before the choice */
  hidePrices?: boolean;
}

type Step = { kind: "intro" | "rules" | "question" | "board" | "marathon" | "round_end"; round: number; question: number };

interface Prepared {
  song: MelodySong;
  guessTime: number;
  view: Omit<MelodyRoundsView, "roundIndex" | "roundCount" | "roundName" | "mechanic" | "mechanicTitle" | "introText" | "introImage" | "rulesText" | "backgroundAudio" | "backgroundVolume" | "questionIndex" | "questionCount" | "board" | "turn" | "notice" | "notes" | "themeId">;
}

const text = (fields: Record<string, FieldValue>, key: string): string => (typeof fields[key] === "string" ? (fields[key] as string).trim() : "");
const num = (fields: Record<string, FieldValue>, key: string, fallback: number): number => (typeof fields[key] === "number" && Number.isFinite(fields[key]) ? (fields[key] as number) : fallback);
const flag = (fields: Record<string, FieldValue>, key: string, fallback: boolean): boolean => (typeof fields[key] === "boolean" ? (fields[key] as boolean) : fallback);
const file = (fields: Record<string, FieldValue>, key: string): string | null => (typeof fields[key] === "string" && fields[key] ? (fields[key] as string) : null);

/** "Ёлка" -> "_ _ _ _"; spaces and dashes stay as they are. */
export function gapMaskOf(word: string): string {
  return Array.from(word.trim()).map((char) => (/[\p{L}\p{N}]/u.test(char) ? "_" : char)).join(" ");
}

/** The question can be played when it has a melody and an answer. */
export function isPlayableItem(mechanic: MechanicId, item: MelodyItem): boolean {
  if (mechanic === "notes_bet") return !!file(item.fields, "midi") && (!!text(item.fields, "answer_title") || !!text(item.fields, "answer_artist"));
  if (!file(item.fields, "audio")) return false;
  if (mechanic === "artist") return !!text(item.fields, "answer_artist");
  if (mechanic === "reverse") return !!text(item.fields, "answer_title");
  if (mechanic === "categories") return !!text(item.fields, "answer_title") || !!text(item.fields, "answer_artist");
  if (mechanic === "marathon") return !!text(item.fields, "answer_title");
  if (mechanic === "missing_word") return !!text(item.fields, "answer_word") && text(item.fields, "text").includes("___");
  return !!text(item.fields, "answer_title");
}

export function countPlayableQuestions(pack: MelodyPackV2): number {
  return playableRounds(pack).reduce((sum, round) => sum + questionsOf(round).length, 0);
}

/** The sets of a marathon round (one for each player) that have at least one playable melody. */
function decksOf(round: MelodyRound): MelodyItem[][] {
  return round.groups.map((group) => group.items.filter((item) => isPlayableItem(round.mechanic, item))).filter((deck) => deck.length > 0);
}

/** The marathon sets, mixed: all melodies of all players go into one heap and are dealt out again, so that every player keeps the number of melodies of his own set and no melody is played twice. */
export function shuffledDecks(round: MelodyRound): MelodyItem[][] {
  const decks = decksOf(round);
  const pool = decks.flat();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  let at = 0;
  return decks.map((deck) => { const part = pool.slice(at, at + deck.length); at += deck.length; return part; });
}

/** True when the pack has a marathon round that can be played: the operator may then mix the sets. */
export function hasMarathon(pack: MelodyPackV2): boolean {
  return pack.rounds.some((round) => round.mechanic === "marathon" && decksOf(round).length > 0);
}

export function playableRounds(pack: MelodyPackV2): MelodyRound[] {
  return pack.rounds.filter((round) => ROUNDS_ENGINE_MECHANICS.includes(round.mechanic) && round.groups.some((group) => group.items.some((item) => isPlayableItem(round.mechanic, item))));
}

/** The pack has rounds that need the engine with rounds (a pack of the old kind is played by the old engine). */
export function needsRoundsEngine(pack: MelodyPackV2): boolean {
  return pack.rounds.some((round) => round.mechanic !== "classic");
}

function questionsOf(round: MelodyRound): MelodyItem[] {
  return round.groups.flatMap((group) => group.items).filter((item) => isPlayableItem(round.mechanic, item));
}

function prepare(round: MelodyRound, item: MelodyItem, categoryName = ""): Prepared {
  const f = item.fields;
  const s = round.settings;
  const full = flag(f, "full_song", false);
  const base = { id: item.id, year: "", extra_answers: [] as string[], audio: file(f, "audio"), start_seconds: full ? 0 : num(f, "start_seconds", 0) };
  const reveal = flag(f, "answer_full", true) ? { revealStart: 0, revealClip: 0 } : { revealStart: num(f, "answer_start", 0), revealClip: num(f, "answer_clip", 0) };
  const empty = { promptBefore: "", promptAfter: "", hasGap: false, gapMask: "", fullText: "", lyrics: "", comment: text(f, "comment"), revealAudio: null as string | null, revealImage: null as string | null, blink: false, categoryName, price: 0, midi: null as string | null, ...reveal, fullSong: full, questionImage: null as string | null };

  if (round.mechanic === "notes_bet") {
    const song: MelodySong = { ...base, audio: null, title: text(f, "answer_title"), artist: text(f, "answer_artist"), hint: "", clip_seconds: 0, cover: null };
    return { song, guessTime: 0, view: { ...empty, midi: file(f, "midi"), mergeTies: flag(s, "merge_ties", true), promptBefore: text(f, "about_text"), points: num(s, "points", 100), answerSeconds: num(s, "answer_time", 20), revealSeconds: num(f, "reveal_time", 10), answerMain: text(f, "answer_title"), answerSub: text(f, "answer_artist"), revealAudio: file(f, "answer_audio"), revealImage: file(f, "answer_image") } };
  }
  if (round.mechanic === "reverse") {
    // the melody of the question is played backwards by the operator page; after the answer the same fragment (or another version) plays as it is
    const song: MelodySong = { ...base, start_seconds: 0, title: text(f, "answer_title"), artist: text(f, "answer_artist"), hint: text(f, "hint_text"), clip_seconds: 0, cover: file(f, "answer_image") };
    return { song, guessTime: num(s, "listen_seconds", 30), view: { ...empty, promptBefore: text(f, "hint_text"), points: num(s, "points", 100), answerSeconds: num(s, "answer_time", 15), revealSeconds: num(f, "reveal_time", 10), answerMain: text(f, "answer_title"), answerSub: text(f, "answer_artist"), revealAudio: file(f, "answer_audio") ?? file(f, "audio"), revealImage: file(f, "answer_image") } };
  }
  if (round.mechanic === "marathon") {
    const song: MelodySong = { ...base, title: text(f, "answer_title"), artist: text(f, "answer_artist"), hint: "", extra_answers: text(f, "extra_answers").split(";").map((part) => part.trim()).filter(Boolean), clip_seconds: 0, cover: null };
    return { song, guessTime: num(s, "time_seconds", 60), view: { ...empty, points: num(s, "points", 100), answerSeconds: 15, revealSeconds: 0, answerMain: text(f, "answer_title"), answerSub: text(f, "answer_artist"), revealImage: file(f, "answer_image") } };
  }
  if (round.mechanic === "categories") {
    const clip = full ? 0 : num(f, "clip_seconds", 20);
    const price = num(f, "price", 100);
    const song: MelodySong = { ...base, title: text(f, "answer_title"), artist: text(f, "answer_artist"), hint: "", clip_seconds: clip, cover: null };
    return { song, guessTime: clip > 0 ? clip : 20, view: { ...empty, lyrics: text(f, "lyrics"), points: price, price, answerSeconds: num(s, "answer_time", 20), revealSeconds: num(f, "reveal_time", 10), answerMain: text(f, "answer_title"), answerSub: text(f, "answer_artist"), revealAudio: file(f, "answer_audio"), revealImage: file(f, "answer_image"), questionImage: file(f, "image") } };
  }
  if (round.mechanic === "artist") {
    const clip = full ? 0 : num(f, "clip_seconds", 20);
    const song: MelodySong = { ...base, title: text(f, "answer_artist"), artist: text(f, "answer_title"), hint: text(f, "hint_text"), clip_seconds: clip, cover: file(f, "answer_image") };
    return { song, guessTime: clip > 0 ? clip : 30, view: { ...empty, promptBefore: text(f, "hint_text"), points: num(s, "points", 100), answerSeconds: num(s, "answer_time", 15), revealSeconds: num(f, "reveal_time", 10), answerMain: text(f, "answer_artist"), answerSub: text(f, "answer_title"), revealAudio: file(f, "answer_audio"), revealImage: file(f, "answer_image") } };
  }
  if (round.mechanic === "missing_word") {
    const word = text(f, "answer_word");
    const parts = text(f, "text").split("___");
    const song: MelodySong = { ...base, title: word, artist: "", hint: "", clip_seconds: 0, cover: null };
    return { song, guessTime: num(s, "listen_seconds", 45), view: { ...empty, promptBefore: parts[0], promptAfter: parts.slice(1).join("___"), hasGap: true, gapMask: flag(f, "show_blanks", true) ? gapMaskOf(word) : "_____", points: num(s, "points", 100), answerSeconds: num(s, "answer_time", 15), revealSeconds: num(f, "reveal_time", 10), answerMain: word, answerSub: "", fullText: text(f, "full_text"), revealAudio: file(f, "full_audio"), revealImage: file(f, "answer_image") ?? file(f, "image"), blink: flag(f, "blink_reveal", true) } };
  }
  const song: MelodySong = { ...base, title: text(f, "answer_title"), artist: text(f, "answer_artist"), hint: text(f, "hint_text"), clip_seconds: full ? 0 : num(f, "clip_seconds", 0), cover: file(f, "cover") };
  return { song, guessTime: num(s, "guess_time", 30), view: { ...empty, promptBefore: text(f, "hint_text"), points: num(s, "base_points", 1), answerSeconds: 15, revealSeconds: num(s, "reveal_time", 10), answerMain: text(f, "answer_title"), answerSub: text(f, "answer_artist") } };
}

export class MelodyRoundsEngine {
  private rounds: MelodyRound[];
  private steps: Step[] = [];
  private totalQuestions = 0;
  private _teams: MelodyTeam[];
  private _phase: MelodyPhase = "lobby";
  private _step = -1;
  private _prepared: Prepared | null = null;
  private _elapsed = 0;
  private _buzzed: string | null = null;
  private _result: RoundResult | null = null;
  private _paused = false;
  private _shuffleCategories = false;
  private _cellOrder = new Map<string, string[]>();
  private _shuffleMarathon = false;
  /** v1.15 board rounds: the notes already played, the team that chooses, the number of questions asked in the game */
  private _used = new Set<string>();
  private _chooser: string | null = null;
  private _asked = 0;
  private _category = "";
  /** marathon: the order of the players, the set of each of them, the player who plays now */
  private _turns: string[] = [];
  private _turnDecks = new Map<string, MelodyItem[]>();
  private _turnNo = 0;
  private _turnTeam: string | null = null;
  private _deck: MelodyItem[] = [];
  private _songNo = 0;
  private _turnCorrect = 0;
  private _turnPoints = 0;
  private _turnTime = 0;
  private _notice = "";
  /** notes: the bets in the order of the attempts, the attempt that is played, the counter of plays */
  private _bets: { teamId: string; bet: number }[] = [];
  private _attempt = 0;
  private _playToken = 0;

  constructor(pack: MelodyPackV2, teams: TeamInput[]) {
    this.rounds = playableRounds(pack);
    for (const [roundIndex, round] of this.rounds.entries()) {
      if (round.intro_text.trim() || round.intro_image) this.steps.push({ kind: "intro", round: roundIndex, question: -1 });
      this.steps.push({ kind: "rules", round: roundIndex, question: -1 });
      const count = questionsOf(round).length;
      if (round.mechanic === "categories") this.steps.push({ kind: "board", round: roundIndex, question: -1 });
      else if (round.mechanic === "marathon") this.steps.push({ kind: "marathon", round: roundIndex, question: -1 });
      else for (let question = 0; question < count; question++) this.steps.push({ kind: "question", round: roundIndex, question });
      this.totalQuestions += count;
      // the standings after a round (the last round has the final results instead)
      // the picture of the tour is shown once more when it ends, after the last tour too
      if (roundIndex < this.rounds.length - 1 || round.intro_image) this.steps.push({ kind: "round_end", round: roundIndex, question: -1 });
    }
    this._teams = teams.map((team) => ({ id: team.id, name: team.name, score: 0, streak: 0, correct: 0, out: false }));
    this._chooser = this._teams[0]?.id ?? null;
  }

  get phase(): MelodyPhase { return this._phase; }
  /** The operator ends the game early: the results are those of this moment. */
  finishNow() { this._phase = "finished"; }
  get song(): MelodySong | null { return this._prepared?.song ?? null; }
  get questionCount(): number { return this.totalQuestions; }

  start() {
    if (this._phase !== "lobby") return;
    this._step = -1;
    this.enter(0);
  }

  private enter(index: number, notice = "") {
    // a marathon round needs a set of melodies for every player: with fewer sets the round is passed over
    const first = this.steps[index];
    if (first && this.mustSkip(first.round)) {
      const round = this.rounds[first.round];
      let next = index;
      while (this.steps[next] && this.steps[next].round === first.round) next += 1;
      this.enter(next, `Тур «${round.name.trim() || "Марафон"}» пропущен: игроков (${this._teams.length}) больше, чем наборов мелодий (${decksOf(round).length}).`);
      return;
    }
    this._notice = notice;
    this._step = index;
    this._elapsed = 0;
    this._buzzed = null;
    this._result = null;
    this._paused = false;
    this._prepared = null;
    for (const team of this._teams) team.out = false;
    const step = this.steps[index];
    if (!step) { this._phase = "finished"; return; }
    if (step.kind === "intro") this._phase = "intro";
    else if (step.kind === "round_end") this._phase = "round_end";
    else if (step.kind === "rules") this._phase = "rules";
    else if (step.kind === "marathon") {
      const round = this.rounds[step.round];
      const decks = this._shuffleMarathon ? shuffledDecks(round) : decksOf(round);
      this._turns = this._teams.map((team) => team.id);
      this._turnDecks = new Map(this._turns.map((id, position) => [id, decks[position]] as [string, MelodyItem[]]));
      this._turnTime = num(round.settings, "time_seconds", 60);
      this._turnNo = 0;
      this.beginTurn();
    } else if (step.kind === "board") {
      // a board round with no notes left (or with nothing to play) is passed at once
      if (this.boardRemaining(this.rounds[step.round]) === 0) this.enter(index + 1);
      else this._phase = "board";
    } else {
      const round = this.rounds[step.round];
      this._prepared = prepare(round, questionsOf(round)[step.question]);
      this._asked += 1;
      this._phase = "ready";
    }
  }

  private mechanicNow(): MechanicId | null {
    const step = this.steps[this._step];
    return step ? this.rounds[step.round].mechanic : null;
  }

  private notesSettings(): { min: number; max: number } {
    const step = this.steps[this._step];
    const settings = step ? this.rounds[step.round].settings : {};
    const min = Math.max(1, Math.round(num(settings, "min_notes", 1)));
    return { min, max: Math.max(min, Math.round(num(settings, "max_notes", 25)), 25) };
  }

  /** notes: the operator wrote down the bets of the teams (teamId -> number of notes). Teams without a valid bet do not take part. */
  placeBets(bets: Record<string, number>): boolean {
    if (this._phase !== "bets") return false;
    const { min, max } = this.notesSettings();
    const order = new Map(this._teams.map((team, index) => [team.id, index] as [string, number]));
    const list = Object.entries(bets)
      .filter(([teamId, bet]) => order.has(teamId) && Number.isInteger(bet) && bet >= min && bet <= max)
      .map(([teamId, bet]) => ({ teamId, bet }))
      .sort((a, b) => a.bet - b.bet || (order.get(a.teamId) ?? 0) - (order.get(b.teamId) ?? 0));
    if (list.length === 0) return false;
    this._bets = list;
    this._attempt = 0;
    this._playToken += 1;
    this._phase = "notes";
    return true;
  }

  /** notes: play the notes of this attempt once more */
  replay() {
    if (this._phase === "notes") this._playToken += 1;
  }

  /** notes: the notes are played, the player of the attempt answers */
  answerNow() {
    const attempt = this._bets[this._attempt];
    if (this._phase !== "notes" || !attempt) return;
    this._buzzed = attempt.teamId;
    this._phase = "answering";
  }

  /** notes: the next bet after a wrong answer, or the end of the question */
  private nextAttempt() {
    this._buzzed = null;
    this._attempt += 1;
    if (this._attempt >= this._bets.length) { this.finish({ kind: "timeout", teamId: null, points: 0, speedBonus: 0, streakBonus: 0 }); return; }
    this._playToken += 1;
    this._phase = "notes";
  }

  private mustSkip(roundIndex: number): boolean {
    const round = this.rounds[roundIndex];
    return round.mechanic === "marathon" && this._teams.length > decksOf(round).length;
  }

  /** marathon: the screen "the next player plays" (or the end of the round when everybody has played) */
  private beginTurn() {
    while (this._turnNo < this._turns.length && !this._teams.some((team) => team.id === this._turns[this._turnNo])) this._turnNo += 1;
    if (this._turnNo >= this._turns.length) { this.enter(this._step + 1); return; }
    this._turnTeam = this._turns[this._turnNo];
    this._deck = this._turnDecks.get(this._turnTeam) ?? [];
    this._songNo = 0;
    this._turnCorrect = 0;
    this._turnPoints = 0;
    this._elapsed = 0;
    this._buzzed = null;
    this._result = null;
    this._paused = false;
    this._prepared = null;
    this._phase = "turn";
  }

  private startTurn() {
    const step = this.steps[this._step];
    if (this._phase !== "turn" || !step || this._deck.length === 0) return;
    this._prepared = prepare(this.rounds[step.round], this._deck[0]);
    this._asked += 1;
    this._phase = "playing";
  }

  /** marathon: the next melody of the set, or the end of the turn when the set is over */
  private nextSong() {
    const step = this.steps[this._step];
    this._buzzed = null;
    this._songNo += 1;
    if (!step || this._songNo >= this._deck.length) { this.endTurn(); return; }
    this._prepared = prepare(this.rounds[step.round], this._deck[this._songNo]);
    this._asked += 1;
    this._phase = "playing";
  }

  private endTurn() {
    this._prepared = null;
    this._buzzed = null;
    this._paused = false;
    this._phase = "turn_end";
  }

  private boardRemaining(round: MelodyRound): number {
    return questionsOf(round).filter((item) => !this._used.has(item.id)).length;
  }

  /** The operator touches a note of the board for the team that chooses. */
  pickCell(itemId: string) {
    const step = this.steps[this._step];
    if (this._phase !== "board" || !step || step.kind !== "board" || this._used.has(itemId)) return;
    const round = this.rounds[step.round];
    for (const group of round.groups) {
      const item = group.items.find((entry) => entry.id === itemId);
      if (!item || !isPlayableItem(round.mechanic, item)) continue;
      this._used.add(itemId);
      this._asked += 1;
      this._elapsed = 0;
      this._buzzed = null;
      this._result = null;
      this._paused = false;
      for (const team of this._teams) team.out = false;
      this._category = group.name.trim();
      this._prepared = prepare(round, item, this._category);
      this._phase = "ready";
      return;
    }
  }

  /** Who chooses the next note (the operator can correct it). */
  setChooser(teamId: string) {
    if (this._teams.some((team) => team.id === teamId)) this._chooser = teamId;
  }

  /** Ends a board round before all of its notes are played. */
  endRound() {
    const step = this.steps[this._step];
    if (this._phase === "board" && step?.kind === "board") this.enter(this._step + 1);
  }

  /** The operator leaves the intro or the rules slide. */
  proceed() {
    if (this._phase === "intro" || this._phase === "rules") this.enter(this._step + 1);
    else if (this._phase === "turn") this.startTurn();
  }

  /** After the answer: the next question, the intro of the next round or the end of the game. (Also leaves the intro and the rules.) */
  nextRound() {
    const step = this.steps[this._step];
    if (this._phase === "turn_end" && step?.kind === "marathon") { this._turnNo += 1; this.beginTurn(); return; }
    if (this._phase === "reveal" && step?.kind === "board") {
      // back to the board of the round, or on when every note is played
      this._prepared = null;
      this._result = null;
      this._elapsed = 0;
      this._buzzed = null;
      for (const team of this._teams) team.out = false;
      if (this.boardRemaining(this.rounds[step.round]) === 0) this.enter(this._step + 1);
      else this._phase = "board";
      return;
    }
    if (this._phase === "reveal" || this._phase === "intro" || this._phase === "rules" || this._phase === "round_end") this.enter(this._step + 1);
  }

  play() {
    if (this._phase !== "ready") return;
    if (this.mechanicNow() === "notes_bet") { this._bets = []; this._attempt = 0; this._phase = "bets"; return; }
    this._phase = "playing";
  }

  /** marathon: mix the melodies of all players before the round (call before start) */
  setShuffleMarathon(value: boolean) { this._shuffleMarathon = value; }

  /** categories: mix the questions inside every category and hide the prices on the board (call before start) */
  setShuffleCategories(value: boolean) { this._shuffleCategories = value; this._cellOrder.clear(); }

  /** The order of the questions of a category on the board: mixed once for the game. */
  private boardOrder(key: string, items: MelodyItem[]): MelodyItem[] {
    if (!this._shuffleCategories) return items;
    let order = this._cellOrder.get(key);
    if (!order) {
      order = items.map((item) => item.id);
      for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      this._cellOrder.set(key, order);
    }
    return order.map((id) => items.find((item) => item.id === id)!).filter(Boolean);
  }

  /** The pause stops the whole game, in any step of it. */
  pause(value: boolean) {
    if (this._phase !== "lobby" && this._phase !== "finished") this._paused = value;
  }

  /** A melody that plays to the end: the operator page reports the length of the recording, and it becomes the time of the question. */
  setGuessTime(seconds: number) {
    if (this._prepared?.view.fullSong && Number.isFinite(seconds) && seconds > 0) this._prepared.guessTime = Math.max(3, Math.ceil(seconds));
  }

  /** Called every short step while the melody plays. Returns true when the time ran out. */
  tick(seconds: number): boolean {
    if (this._phase === "playing" && !this._paused && this._turnTeam && this.steps[this._step]?.kind === "marathon") {
      this._elapsed = Math.min(this._turnTime, this._elapsed + seconds);
      if (this._elapsed >= this._turnTime) { this.endTurn(); return true; }
      return false;
    }
    if (this._phase !== "playing" || this._paused || !this._prepared) return false;
    this._elapsed = Math.min(this._prepared.guessTime, this._elapsed + seconds);
    if (this._elapsed >= this._prepared.guessTime) {
      this.finish({ kind: "timeout", teamId: null, points: 0, speedBonus: 0, streakBonus: 0 });
      return true;
    }
    return false;
  }

  buzz(teamId: string): boolean {
    if (this._phase !== "playing" || this._paused) return false;
    const team = this._teams.find((item) => item.id === teamId);
    if (!team || team.out) return false;
    if (this.steps[this._step]?.kind === "marathon" && teamId !== this._turnTeam) return false;
    this._buzzed = teamId;
    this._phase = "answering";
    return true;
  }

  /** After the time is over the operator can still name the team that answered first. */
  award(teamId: string) {
    const team = this._teams.find((item) => item.id === teamId);
    if (this._phase !== "reveal" || !team) return;
    team.out = false;
    this._buzzed = teamId;
    this._phase = "answering";
    this.judge(true);
  }
  judge(correct: boolean) {
    if (this._phase !== "answering" || !this._buzzed || !this._prepared) return;
    const team = this._teams.find((item) => item.id === this._buzzed);
    if (!team) return;
    if (this.mechanicNow() === "notes_bet") {
      if (correct) {
        const points = this._prepared.view.points;
        team.score += points;
        team.correct += 1;
        for (const other of this._teams) other.streak = other.id === team.id ? other.streak + 1 : 0;
        this.finish({ kind: "correct", teamId: team.id, points, speedBonus: 0, streakBonus: 0 });
      } else {
        team.out = true;
        team.streak = 0;
        this.nextAttempt();
      }
      return;
    }
    if (this.steps[this._step]?.kind === "marathon") {
      // the timer stands while the player answers; then the next melody starts at once
      if (correct) {
        const points = this._prepared.view.points;
        team.score += points;
        team.correct += 1;
        this._turnCorrect += 1;
        this._turnPoints += points;
      }
      this.nextSong();
      return;
    }
    if (correct) {
      const points = this._prepared.view.points;
      team.score += points;
      team.correct += 1;
      for (const other of this._teams) other.streak = other.id === team.id ? other.streak + 1 : 0;
      this._chooser = team.id;
      this.finish({ kind: "correct", teamId: team.id, points, speedBonus: 0, streakBonus: 0 });
      return;
    }
    team.out = true;
    team.streak = 0;
    const step = this.steps[this._step];
    if (step?.kind === "board" && this.rounds[step.round].settings.wrong_penalty === true) team.score -= this._prepared.view.price;
    this._buzzed = null;
    if (this._teams.every((item) => item.out)) this.finish({ kind: "timeout", teamId: null, points: 0, speedBonus: 0, streakBonus: 0 });
    else this._phase = "playing";
  }

  skip() {
    if (this.steps[this._step]?.kind === "marathon") {
      if (this._phase === "playing" || this._phase === "answering") this.nextSong();
      return;
    }
    if (this._phase === "ready" || this._phase === "playing" || this._phase === "answering" || this._phase === "bets" || this._phase === "notes") {
      this.finish({ kind: "skipped", teamId: null, points: 0, speedBonus: 0, streakBonus: 0 });
    }
  }

  private finish(result: RoundResult) {
    this._result = result;
    this._buzzed = null;
    this._paused = false;
    if (result.kind !== "correct") for (const team of this._teams) team.streak = 0;
    this._phase = "reveal";
  }

  addTeam(team: TeamInput) {
    if (this._teams.some((item) => item.id === team.id)) return;
    const midRound = this._phase === "playing" || this._phase === "answering";
    this._teams.push({ id: team.id, name: team.name, score: 0, streak: 0, correct: 0, out: midRound });
  }

  removeTeam(id: string) {
    this._teams = this._teams.filter((item) => item.id !== id);
    if (this._chooser === id) this._chooser = this._teams[0]?.id ?? null;
    if (this.mechanicNow() === "notes_bet" && (this._phase === "notes" || this._phase === "answering" || this._phase === "bets")) {
      const wasCurrent = this._bets[this._attempt]?.teamId === id;
      const before = this._bets.findIndex((entry) => entry.teamId === id);
      this._bets = this._bets.filter((entry) => entry.teamId !== id);
      if (before >= 0 && before < this._attempt) this._attempt -= 1;
      if (wasCurrent && this._phase !== "bets") {
        this._buzzed = null;
        if (this._attempt >= this._bets.length) this.finish({ kind: "timeout", teamId: null, points: 0, speedBonus: 0, streakBonus: 0 });
        else { this._playToken += 1; this._phase = "notes"; }
      }
      return;
    }
    if (this._turnTeam === id && (this._phase === "turn" || this._phase === "playing" || this._phase === "answering" || this._phase === "turn_end")) {
      this._turnNo += 1;
      this.beginTurn();
      return;
    }
    if (this._buzzed === id) {
      this._buzzed = null;
      if (this._phase === "answering") this._phase = "playing";
    }
    if ((this._phase === "playing" || this._phase === "answering") && this._teams.length > 0 && this._teams.every((item) => item.out)) {
      this.finish({ kind: "timeout", teamId: null, points: 0, speedBonus: 0, streakBonus: 0 });
    }
  }

  adjust(teamId: string, delta: number) {
    const team = this._teams.find((item) => item.id === teamId);
    if (team) team.score = Math.max(0, team.score + delta);
  }

  /** The number of the current question among all questions of the game (0-based). */
  private overallIndex(): number {
    const active = this._prepared !== null;
    return Math.min(Math.max(0, active ? this._asked - 1 : this._asked), Math.max(0, this.totalQuestions - 1));
  }

  snapshot(): MelodyState {
    const step = this.steps[this._step];
    const round = step ? this.rounds[step.round] : null;
    let extra: MelodyRoundsView | null = null;
    if (round && step) {
      const def = getMechanic(round.mechanic);
      const empty = { promptBefore: "", promptAfter: "", hasGap: false, gapMask: "", answerMain: "", answerSub: "", fullText: "", lyrics: "", comment: "", revealAudio: null, revealImage: null, revealStart: 0, revealClip: 0, fullSong: false, questionImage: null, blink: false, points: 0, answerSeconds: 15, revealSeconds: 10, categoryName: "", price: 0, midi: null };
      extra = {
        roundIndex: step.round, roundCount: this.rounds.length, roundName: round.name.trim() || def.title, mechanic: round.mechanic, mechanicTitle: def.title,
        introText: round.intro_text.trim(), introImage: round.intro_image, rulesText: def.rules, backgroundAudio: round.background_audio, backgroundVolume: round.background_volume,
        questionIndex: step.kind === "board" ? Math.min(this._used.size, Math.max(0, questionsOf(round).length - 1)) : Math.max(0, step.question), questionCount: questionsOf(round).length,
        ...(this._prepared ? this._prepared.view : empty),
        board: null,
        turn: null,
        notice: this._notice,
        themeId: round.theme_id,
        notes: null
      };
      if (round.mechanic === "notes_bet") {
        const { min, max } = this.notesSettings();
        const attempt = this._bets[this._attempt];
        const nameOf = (teamId: string) => this._teams.find((team) => team.id === teamId)?.name ?? "";
        extra.notes = {
          minNotes: min, maxNotes: max,
          bets: this._bets.map((entry) => ({ teamId: entry.teamId, teamName: nameOf(entry.teamId), bet: entry.bet })),
          attemptNumber: attempt ? this._attempt + 1 : 0, attemptTeamId: attempt?.teamId ?? null, attemptTeamName: attempt ? nameOf(attempt.teamId) : "",
          attemptBet: attempt?.bet ?? 0, playToken: this._playToken
        };
      }
      if (step.kind === "marathon") {
        const teamId = this._turnTeam ?? "";
        const inTurn = this._phase === "turn" || this._phase === "playing" || this._phase === "answering" || this._phase === "turn_end";
        if (inTurn && this._turnTeam) {
          extra.turn = {
            teamId, teamName: this._teams.find((team) => team.id === teamId)?.name ?? "", timeSeconds: this._turnTime, correct: this._turnCorrect,
            points: this._turnPoints, songNumber: Math.min(this._songNo + 1, this._deck.length), deckSize: this._deck.length
          };
          extra.questionIndex = this._songNo;
          extra.questionCount = this._deck.length;
        }
      }
      if (round.mechanic === "categories") {
        extra.board = {
          chooserTeamId: this._chooser,
          hidePrices: this._shuffleCategories,
          categories: round.groups
            .map((group) => ({ name: group.name.trim(), cells: this.boardOrder(`${step.round}:${round.groups.indexOf(group)}`, group.items.filter((item) => isPlayableItem(round.mechanic, item))).map((item) => ({ id: item.id, price: num(item.fields, "price", 100), used: this._used.has(item.id) })) }))
            .filter((category) => category.cells.length > 0)
        };
        if (!this._prepared) extra.questionIndex = Math.min(this._used.size, Math.max(0, extra.questionCount - 1));
      }
      if (!this._prepared) {
        const points = round.mechanic === "classic" ? num(round.settings, "base_points", 1) : num(round.settings, "points", 0);
        extra.points = points;
        if (round.mechanic === "notes_bet") extra.rulesText = `${def.rules} Ставка: от ${num(round.settings, "min_notes", 1)} до ${Math.max(25, num(round.settings, "max_notes", 25))} нот. За правильный ответ: ${points}.`;
        else if (round.mechanic === "marathon") extra.rulesText = `${def.rules} Время каждому игроку: ${num(round.settings, "time_seconds", 60)} сек. За каждую угаданную песню: ${points}.`;
        else if (points > 0) extra.rulesText = `${def.rules} За правильный ответ: ${points}.`;
      }
    }
    return {
      phase: this._phase,
      round: this.overallIndex(),
      total: this.totalQuestions,
      song: this._prepared?.song ?? null,
      teams: this._teams.map((team) => ({ ...team })),
      elapsed: this._elapsed,
      guessTime: this.steps[this._step]?.kind === "marathon" ? (this._phase === "playing" || this._phase === "answering" ? this._turnTime : 0) : (this._prepared?.guessTime ?? 0),
      buzzedTeamId: this._buzzed,
      maskedTitle: "",
      artistHint: "",
      textHint: "",
      result: this._result,
      paused: this._paused,
      extra
    };
  }
}
