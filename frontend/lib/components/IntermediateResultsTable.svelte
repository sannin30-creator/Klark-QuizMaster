<script lang="ts">
  type Participant = { id: string; name: string; score: number };
  type Round = { name: string; scores: number[] };

  interface Props {
    participants: Participant[];
    rounds?: Round[];
    participantLabel?: string;
    title?: string;
    subtitle?: string;
  }

  let {
    participants,
    rounds = [],
    participantLabel = "Название команды",
    title = "Промежуточные результаты",
    subtitle = ""
  }: Props = $props();

  const sortedParticipants = $derived(
    participants.map((participant, sourceIndex) => ({ ...participant, sourceIndex }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "ru"))
  );

  const density = $derived(
    Math.max(0.72, Math.min(1.35, 11 / Math.max(1, sortedParticipants.length * Math.max(3, rounds.length + 2))))
  );

  function roundScore(roundIndex: number, participant: Participant & { sourceIndex: number }): number {
    return Number(rounds[roundIndex]?.scores?.[participant.sourceIndex] ?? 0);
  }
</script>

<section class="intermediate-results-table" style={`--intermediate-density:${density}`}>
  {#if title}<h2>{title}</h2>{/if}
  {#if subtitle}<p class="intermediate-results-subtitle">{subtitle}</p>{/if}
  <div class="intermediate-results-wrap">
    <table>
      <thead>
        <tr>
          <th>Место</th>
          <th>{participantLabel}</th>
          {#each rounds as _round, roundIndex}
            <th>{`Тур ${roundIndex + 1}`}</th>
          {/each}
          <th>Итого</th>
        </tr>
      </thead>
      <tbody>
        {#each sortedParticipants as participant, index (`${participant.id ?? ""}:${index}`)}
          <tr>
            <td class="place">{index + 1}</td>
            <td class="name"><b>{participant.name}</b></td>
            {#each rounds as _round, roundIndex}
              <td>{roundScore(roundIndex, participant)}</td>
            {/each}
            <td class="total"><b>{participant.score}</b></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</section>

<style>
  /* The design is copied from FinalResultsTable so both tables look the same. */
  .intermediate-results-table{width:min(1500px,96vw);margin:auto;display:flex;flex-direction:column;gap:.55rem;text-align:center;color:inherit}
  .intermediate-results-table h2{font-size:clamp(2rem,4vw,4.5rem);margin:0;font-weight:900}
  .intermediate-results-subtitle{margin:0 0 .25rem;opacity:.75;font-size:clamp(.85rem,1.3vw,1.2rem)}
  .intermediate-results-wrap{width:100%;overflow:auto;box-shadow:0 12px 35px rgba(0,0,0,.18);border-radius:.75rem}
  .intermediate-results-table table{width:100%;min-width:680px;border-collapse:collapse;table-layout:auto;background:#fff;color:#161616;font-size:clamp(.75rem,calc(var(--intermediate-density) * 1.15rem),1.55rem);line-height:1.05}
  .intermediate-results-table th{background:var(--quiz-theme-accent,var(--primary));color:var(--quiz-theme-accent-text,#fff);font-family:var(--quiz-theme-font-title,inherit);font-weight:900;padding:calc(.48rem * var(--intermediate-density)) calc(.55rem * var(--intermediate-density));white-space:normal;word-break:normal;overflow-wrap:normal;min-width:5.5rem;line-height:1.15}
  .intermediate-results-table td{padding:calc(.42rem * var(--intermediate-density)) calc(.55rem * var(--intermediate-density));border-bottom:1px solid rgba(0,0,0,.12);font-weight:700;background:#fff;color:#161616}
  .intermediate-results-table tbody tr{background:#fff}
  .intermediate-results-table .place{width:1%;white-space:nowrap;font-weight:900}
  .intermediate-results-table .name{text-align:left;min-width:12rem;white-space:nowrap}
  .intermediate-results-table th:not(:nth-child(2)),.intermediate-results-table td:not(:nth-child(2)){text-align:center}
  .intermediate-results-table .total{font-size:1.08em;font-weight:900}
  @media(max-width:700px){
    .intermediate-results-table{width:100%;overflow:auto}
    .intermediate-results-wrap{overflow-x:auto}
  }
</style>
