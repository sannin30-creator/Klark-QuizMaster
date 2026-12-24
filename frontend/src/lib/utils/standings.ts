/** Places: more points first; with equal points, more points in the last tour; then by name. */
type Row = { name: string; score?: number };
export function byStandings<T extends Row>(participants: T[], rounds: { scores: number[] }[] = []): T[] {
  // the last tour that has points: a tour that was not counted yet does not decide
  const last = [...rounds].reverse().find((round) => round.scores.some((value) => Number(value) !== 0))?.scores ?? [];
  return participants
    .map((participant, index) => ({ participant, last: Number(last[index]) || 0 }))
    .sort((a, b) => (Number(b.participant.score) || 0) - (Number(a.participant.score) || 0) || b.last - a.last || a.participant.name.localeCompare(b.participant.name, "ru"))
    .map((row) => row.participant);
}
