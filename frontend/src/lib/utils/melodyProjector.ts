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
}

export function buildProjectorState(state: MelodyState, packName: string, coverUrl: string | null): MelodyProjectorState {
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
    reveal: showAnswer && state.song ? { title: state.song.title, artist: state.song.artist, year: state.song.year, coverUrl } : null,
    result: state.result ? { kind: state.result.kind, teamName: nameOf(state.result.teamId), points: state.result.points } : null
  };
}
