// "Угадай мелодию": the rules of one game as a plain state machine (no browser, no sound), so they can be tested.
// The team game (operator + projector) is built on it; the phone game will use the same engine.
//
// Round: ready -> playing -> (buzz -> answering -> right: reveal | wrong: back to playing) -> reveal -> next round ... -> finished.
// Time runs only while the melody plays. A wrong answer leaves the team out of this melody. Rules and points follow Crashtune.

import { awardPoints, letterHintSchedule, maskTitle, outsideInOrder, type ScoringRules } from "$lib/utils/melodyGuess";
import type { MelodyPack, MelodySong } from "$lib/utils/melodyFormat";
import type { MelodyRoundsView } from "$lib/utils/melodyRounds";

export type MelodyPhase = "lobby" | "intro" | "rules" | "board" | "turn" | "turn_end" | "bets" | "notes" | "round_end" | "ready" | "playing" | "answering" | "reveal" | "finished";

export interface MelodyTeam {
  id: string;
  name: string;
  score: number;
  /** answers in a row */
  streak: number;
  correct: number;
  /** out of the current melody after a wrong answer */
  out: boolean;
}

export interface RoundResult {
  kind: "correct" | "timeout" | "skipped";
  teamId: string | null;
  points: number;
  speedBonus: number;
  streakBonus: number;
}

export interface MelodyState {
  phase: MelodyPhase;
  /** 0-based index of the melody; total is the number of melodies in this game */
  round: number;
  total: number;
  song: MelodySong | null;
  teams: MelodyTeam[];
  elapsed: number;
  guessTime: number;
  buzzedTeamId: string | null;
  /** The title with the opened letters; "" when letter hints are off */
  maskedTitle: string;
  artistHint: string;
  textHint: string;
  result: RoundResult | null;
  paused: boolean;
  /** v1.15: set only by the engine with rounds (intro, rules and the details of the question of a round) */
  extra?: MelodyRoundsView | null;
}

export interface TeamInput { id: string; name: string }

function shuffle<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export class MelodyEngine {
  private pack: MelodyPack;
  private songs: MelodySong[];
  private random: () => number;
  private _teams: MelodyTeam[];
  private _phase: MelodyPhase = "lobby";
  private _round = -1;
  private _elapsed = 0;
  private _fullTime = 0;
  /** The time of the question: the length of a melody that plays to the end, otherwise the setting of the pack. */
  private get limit() { return this._fullTime || this.pack.guess_time; }
  setGuessTime(seconds: number) {
    const song = this.song;
    if (!song?.full_song || !Number.isFinite(seconds) || seconds <= 0) return;
    this._fullTime = Math.max(3, Math.ceil(seconds));
    this.schedule = this.pack.letter_hints ? letterHintSchedule(song.title, this.limit, this.pack.letter_random) : [];
  }
  private _buzzed: string | null = null;
  private _result: RoundResult | null = null;
  private _paused = false;
  private schedule: { at: number; positions: number[] }[] = [];

  constructor(pack: MelodyPack, teams: TeamInput[], random: () => number = Math.random) {
    this.pack = pack;
    this.random = random;
    const playable = pack.songs.filter((song) => !!song.audio && song.title.trim());
    const count = Math.max(1, Math.min(pack.rounds, playable.length));
    this.songs = shuffle(playable, random).slice(0, count);
    this._teams = teams.map((team) => ({ id: team.id, name: team.name, score: 0, streak: 0, correct: 0, out: false }));
  }

  get song(): MelodySong | null { return this._round >= 0 && this._round < this.songs.length ? this.songs[this._round] : null; }
  get phase(): MelodyPhase { return this._phase; }
  /** The operator ends the game early: the results are those of this moment. */
  finishNow() { this._phase = "finished"; }
  get scoring(): ScoringRules { return this.pack.scoring; }

  /** Start of the game: the first melody is ready. */
  start() {
    if (this._phase !== "lobby") return;
    this._round = -1;
    this.nextRound();
  }

  private prepareRound() {
    this._elapsed = 0;
    this._fullTime = 0;
    this._buzzed = null;
    this._result = null;
    this._paused = false;
    for (const team of this._teams) team.out = false;
    const song = this.song;
    this.schedule = song && this.pack.letter_hints ? letterHintSchedule(song.title, this.pack.guess_time, this.pack.letter_random) : [];
  }

  /** The next melody, or the end of the game. */
  nextRound() {
    if (this._phase === "answering" || this._phase === "playing") return;
    this._round += 1;
    if (this._round >= this.songs.length) {
      this._phase = "finished";
      return;
    }
    this.prepareRound();
    this._phase = "ready";
  }

  /** The operator starts the melody. */
  play() {
    if (this._phase !== "ready") return;
    this._phase = "playing";
  }

  pause(value: boolean) {
    if (this._phase !== "lobby" && this._phase !== "finished") this._paused = value;
  }

  /** Called every short step while the melody plays. Returns true when the time ran out. */
  tick(seconds: number): boolean {
    if (this._phase !== "playing" || this._paused) return false;
    this._elapsed = Math.min(this.limit, this._elapsed + seconds);
    if (this._elapsed >= this.limit) {
      this.finishRound({ kind: "timeout", teamId: null, points: 0, speedBonus: 0, streakBonus: 0 });
      return true;
    }
    return false;
  }

  /** A team pressed its button. Only the first press counts; a team that is out cannot press. */
  buzz(teamId: string): boolean {
    if (this._phase !== "playing" || this._paused) return false;
    const team = this._teams.find((item) => item.id === teamId);
    if (!team || team.out) return false;
    this._buzzed = teamId;
    this._phase = "answering";
    return true;
  }

  /** The operator judges the answer of the team that pressed first. */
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
    if (this._phase !== "answering" || !this._buzzed) return;
    const team = this._teams.find((item) => item.id === this._buzzed);
    if (!team) return;
    if (correct) {
      const award = awardPoints(this.pack.scoring, this._elapsed, this.limit, team.streak);
      team.score += award.points;
      team.correct += 1;
      for (const other of this._teams) other.streak = other.id === team.id ? award.streak : 0;
      this.finishRound({ kind: "correct", teamId: team.id, points: award.points, speedBonus: award.speedBonus, streakBonus: award.streakBonus });
      return;
    }
    // Wrong: the team is out of this melody and its streak is lost; the melody goes on for the others.
    team.out = true;
    team.streak = 0;
    this._buzzed = null;
    if (this._teams.every((item) => item.out)) {
      this.finishRound({ kind: "timeout", teamId: null, points: 0, speedBonus: 0, streakBonus: 0 });
    } else {
      this._phase = "playing";
    }
  }

  /** The operator skips the melody without points. */
  skip() {
    if (this._phase === "ready" || this._phase === "playing" || this._phase === "answering") {
      this.finishRound({ kind: "skipped", teamId: null, points: 0, speedBonus: 0, streakBonus: 0 });
    }
  }

  private finishRound(result: RoundResult) {
    this._result = result;
    this._buzzed = null;
    this._paused = false;
    if (result.kind !== "correct") for (const team of this._teams) team.streak = 0;
    this._phase = "reveal";
  }

  /** A phone joined (also in the middle of the game). It cannot answer the melody that is already playing. */
  addTeam(team: TeamInput) {
    if (this._teams.some((item) => item.id === team.id)) return;
    const midRound = this._phase === "playing" || this._phase === "answering";
    this._teams.push({ id: team.id, name: team.name, score: 0, streak: 0, correct: 0, out: midRound });
  }

  /** The operator removed a player. If it was the one who was answering, the melody goes on. */
  removeTeam(id: string) {
    this._teams = this._teams.filter((item) => item.id !== id);
    if (this._buzzed === id) {
      this._buzzed = null;
      if (this._phase === "answering") this._phase = "playing";
    }
    if ((this._phase === "playing" || this._phase === "answering") && this._teams.length > 0 && this._teams.every((item) => item.out)) {
      this.finishRound({ kind: "timeout", teamId: null, points: 0, speedBonus: 0, streakBonus: 0 });
    }
  }

  /** The operator corrects the score by hand. */
  adjust(teamId: string, delta: number) {
    const team = this._teams.find((item) => item.id === teamId);
    if (team) team.score = Math.max(0, team.score + delta);
  }

  snapshot(): MelodyState {
    const song = this.song;
    let maskedTitle = "";
    if (song && this.pack.letter_hints) {
      const open = new Set<number>();
      if (this._phase === "reveal" || this._phase === "finished") for (const index of outsideInOrder(song.title)) open.add(index);
      else for (const step of this.schedule) if (step.at <= this._elapsed) for (const position of step.positions) open.add(position);
      maskedTitle = maskTitle(song.title, open);
    }
    const showTextHint = !!song?.hint.trim() && (this._phase === "reveal" || this._elapsed >= this.limit * 0.5);
    return {
      phase: this._phase,
      round: Math.max(0, this._round),
      total: this.songs.length,
      song,
      teams: this._teams.map((team) => ({ ...team })),
      elapsed: this._elapsed,
      guessTime: this.limit,
      buzzedTeamId: this._buzzed,
      maskedTitle,
      artistHint: song && this.pack.artist_hint && song.artist.trim() ? song.artist : "",
      textHint: showTextHint && song ? song.hint : "",
      result: this._result,
      paused: this._paused
    };
  }
}
