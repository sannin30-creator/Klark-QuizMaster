// What the operator window sends to the projector window in the team game "Угадай мелодию".
// The title of the melody is sent only when it is time to show it, so the answer is never in the projector's memory early.

import type { MelodyState } from "$lib/utils/melodyEngine";

export const MELODY_CHANNEL = "klark-quizmaster-melody";

export interface MelodyProjectorState {
  packName: string;
  phase: MelodyState["phase"];
  round: number;
  total: number;
  elapsed: number;
  guessTime: number;
  paused: boolean;
  maskedTitle: string;
  artistHint: string;
  textHint: string;
  buzzedTeamName: string | null;
  teams: { id: string; name: string; score: number; out: boolean }[];
  /** Only in the "reveal" phase */
  reveal: { title: string; artist: string; year: string; coverUrl: string | null } | null;
  result: { kind: "correct" | "timeout" | "skipped"; teamName: string | null; points: number } | null;
  /** v1.15: the game with rounds. The answer of the question is inside only in the "reveal" phase. */
  rounds?: MelodyProjectorRounds | null;
  videoUrl?: string | null;
  /** The table of the intermediate results (after a tour); null when the operator does not show it */
  results?: { label?: string; participants: { id: string; name: string; score: number }[]; rounds: { name: string; scores: number[] }[] } | null;
  questionImage?: string | null;
}

export interface MelodyProjectorRounds {
  roundIndex: number;
  roundCount: number;
  roundName: string;
  mechanicTitle: string;
  introText: string;
  introImageUrl: string | null;
  rulesText: string;
  questionIndex: number;
  questionCount: number;
  promptBefore: string;
  promptAfter: string;
  hasGap: boolean;
  gapMask: string;
  mechanic: string;
  /** The bets of a "notes" question: who bet how many notes, and whose attempt is on */
  notes: { minNotes: number; maxNotes: number; bets: { teamName: string; bet: number }[]; attemptNumber: number; attemptTeamName: string; attemptBet: number } | null;
  /** The turn of a player in a marathon round */
  turn: { teamName: string; timeSeconds: number; correct: number; points: number; songNumber: number; deckSize: number } | null;
  /** The chosen note: its category and price (empty while the board is shown) */
  categoryName: string;
  price: number;
  /** The board of a board round: only which notes are played, no prices and no answers */
  board: { chooserName: string | null; categories: { name: string; cells: boolean[] }[] } | null;
  /** Only in the "reveal" phase */
  fullText: string;
  lyrics: string;
  comment?: string;
  blink: boolean;
}

export interface MelodyProjectorUrls {
  introImage: string | null;
  revealImage: string | null;
  /** v1.16: a video clip of the question (classic round): the projector shows it without sound, the sound plays in the operator window */
  video?: string | null;
  question?: string | null;
}

export function buildProjectorState(state: MelodyState, packName: string, coverUrl: string | null, urls: MelodyProjectorUrls | null = null): MelodyProjectorState {
  const nameOf = (id: string | null) => state.teams.find((team) => team.id === id)?.name ?? null;
  const showAnswer = state.phase === "reveal" && !!state.song;
  return {
    packName,
    phase: state.phase,
    round: state.round,
    total: state.total,
    elapsed: state.elapsed,
    guessTime: state.guessTime,
    paused: state.paused,
    maskedTitle: state.maskedTitle,
    artistHint: state.artistHint,
    textHint: state.textHint,
    buzzedTeamName: nameOf(state.buzzedTeamId),
    teams: state.teams.map((team) => ({ id: team.id, name: team.name, score: team.score, out: team.out })),
    reveal: showAnswer && state.song
      ? (state.extra
        ? { title: state.extra.answerMain || state.song.title, artist: state.extra.answerSub, year: "", coverUrl: urls?.revealImage ?? coverUrl }
        : { title: state.song.title, artist: state.song.artist, year: state.song.year, coverUrl })
      : null,
    result: state.result ? { kind: state.result.kind, teamName: nameOf(state.result.teamId), points: state.result.points } : null,
    videoUrl: urls?.video ?? null,
    questionImage: urls?.question ?? null,
    rounds: state.extra
      ? {
          roundIndex: state.extra.roundIndex, roundCount: state.extra.roundCount, roundName: state.extra.roundName, mechanicTitle: state.extra.mechanicTitle,
          introText: state.extra.introText, introImageUrl: urls?.introImage ?? null, rulesText: state.extra.rulesText,
          questionIndex: state.extra.questionIndex, questionCount: state.extra.questionCount,
          mechanic: state.extra.mechanic,
          notes: state.extra.notes
            ? { minNotes: state.extra.notes.minNotes, maxNotes: state.extra.notes.maxNotes, bets: state.extra.notes.bets.map((entry) => ({ teamName: entry.teamName, bet: entry.bet })), attemptNumber: state.extra.notes.attemptNumber, attemptTeamName: state.extra.notes.attemptTeamName, attemptBet: state.extra.notes.attemptBet }
            : null,
          turn: state.extra.turn
            ? { teamName: state.extra.turn.teamName, timeSeconds: state.extra.turn.timeSeconds, correct: state.extra.turn.correct, points: state.extra.turn.points, songNumber: state.extra.turn.songNumber, deckSize: state.extra.turn.deckSize }
            : null,
          categoryName: state.extra.categoryName, price: state.extra.price,
          board: state.extra.board
            ? { chooserName: nameOf(state.extra.board.chooserTeamId), categories: state.extra.board.categories.map((category) => ({ name: category.name, cells: category.cells.map((cell) => cell.used) })) }
            : null,
          promptBefore: state.extra.promptBefore, promptAfter: state.extra.promptAfter, hasGap: state.extra.hasGap, gapMask: state.extra.gapMask,
          fullText: showAnswer ? state.extra.fullText : "", lyrics: showAnswer ? state.extra.lyrics : "", comment: showAnswer ? state.extra.comment : "", blink: showAnswer ? state.extra.blink : false
        }
      : null
  };
}
