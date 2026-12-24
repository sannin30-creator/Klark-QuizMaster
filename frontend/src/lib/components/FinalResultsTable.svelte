<script lang="ts">
  import { byStandings } from "$lib/utils/standings";
  import Crown from "$assets/icons/crown.svg?component";
  import Medal from "$assets/icons/medal.svg?component";

  type Participant = { id: string; name: string; score: number };
  type Round = { name: string; scores: number[] };

  interface Props {
    participants: Participant[];
    rounds?: Round[];
    participantLabel?: string;
    title?: string;
    subtitle?: string;
    compact?: boolean;
    progressiveReveal?: boolean;
  }

  let { participants, rounds = [], participantLabel = "Команда", title = "Итоги игры", subtitle = "", compact = false, progressiveReveal = false }: Props = $props();

  const sortedParticipants = $derived(byStandings(participants.map((participant, sourceIndex) => ({ ...participant, sourceIndex })), rounds));
  const density = $derived(Math.max(.72, Math.min(1.35, 11 / Math.max(1, sortedParticipants.length * Math.max(3, rounds.length + 2)))));

  // v1.14.5: a long tour name in the header pushed the column "Итого" out of the projector screen. The header is shortened
  // (the full name stays in the tooltip) so that every result is visible: the more tours, the shorter the names.
  const headLimit = $derived(rounds.length <= 2 ? 22 : rounds.length <= 3 ? 16 : rounds.length <= 5 ? 11 : 8);
  const headName = (name: string) => {
    const clean = name.replace(/\s+/g, " ").trim();
    return clean.length > headLimit ? `${clean.slice(0, Math.max(3, headLimit - 1)).trimEnd()}…` : clean;
  };
</script>

<section class:compact class:progressive-reveal={progressiveReveal} class="final-results-table-slide" style={`--final-density:${density}`}>
  {#if title}<h1>{title}</h1>{/if}
  {#if subtitle}<p class="final-results-subtitle">{subtitle}</p>{/if}
  <div class="final-results-table-wrap">
    <table class="final-results-table">
      <thead>
        <tr>
          <th>Место</th>
          <th>{participantLabel}</th>
          {#each rounds as round}<th class="final-round-head" title={round.name}>{headName(round.name)}</th>{/each}
          <th>Итого</th>
        </tr>
      </thead>
      <tbody>
        {#each sortedParticipants as participant, index (`${participant.id ?? ""}:${index}`)}
          <tr class:progressive-row={progressiveReveal} class:place-one={index === 0} class:place-two={index === 1} class:place-three={index === 2} style={progressiveReveal ? `--reveal-delay:${(sortedParticipants.length - 1 - index) * 0.42}s` : undefined}>
            <td class="final-place">
              {index + 1}
              {#if index === 0}<span class="final-award gold"><Crown /></span>
              {:else if index === 1}<span class="final-award silver"><Medal /></span>
              {:else if index === 2}<span class="final-award bronze"><Medal /></span>{/if}
            </td>
            <td class="final-name"><b>{participant.name}</b></td>
            {#each rounds as round, roundIndex}<td>{round.scores?.[participant.sourceIndex] ?? 0}</td>{/each}
            <td class="final-total"><b>{participant.score}</b></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</section>

<style>
  .final-results-table-slide{width:min(1500px,96vw);margin:auto;display:flex;flex-direction:column;gap:.55rem;text-align:center;color:inherit}
  .final-results-table-slide h1{font-size:clamp(2rem,4vw,4.5rem);margin:0;font-weight:900}
  .final-results-subtitle{margin:0 0 .25rem;opacity:.75;font-size:clamp(.85rem,1.3vw,1.2rem)}
  .final-results-table-wrap{width:100%;overflow:auto;box-shadow:0 12px 35px rgba(0,0,0,.18);border-radius:.75rem}
  .final-results-table{width:100%;min-width:0;border-collapse:collapse;table-layout:auto;background:#fff;color:#161616;font-size:clamp(.75rem,calc(var(--final-density) * 1.15rem),1.55rem);line-height:1.05}
  .final-results-table th{background:var(--quiz-theme-accent,var(--primary));color:var(--quiz-theme-accent-text,#fff);font-family:var(--quiz-theme-font-title,inherit);font-weight:900;padding:calc(.48rem * var(--final-density)) calc(.55rem * var(--final-density));white-space:normal;word-break:normal;overflow-wrap:normal;min-width:5.5rem;line-height:1.15}
  .final-results-table td{padding:calc(.42rem * var(--final-density)) calc(.55rem * var(--final-density));border-bottom:1px solid rgba(0,0,0,.12);font-weight:700;background:#fff;color:#161616}
  .final-results-table tbody tr,.final-results-table tbody tr:nth-child(even),.final-results-table tbody tr:nth-child(odd){background:#fff}
  .final-results-table .final-round-head{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:10rem}
  .final-results-table .final-total,.final-results-table th:last-child{white-space:nowrap;width:1%}
  .final-results-table .final-name{max-width:30vw;overflow:hidden;text-overflow:ellipsis}
  .final-results-table .final-place{width:1%;white-space:nowrap;font-weight:900}
  .final-results-table .final-name{text-align:left;min-width:6rem;white-space:nowrap}
  .final-results-table th:not(:nth-child(2)),.final-results-table td:not(:nth-child(2)){text-align:center}
  .final-results-table .final-total{font-size:1.08em;font-weight:900}
  /* The table body is always white; the top places are marked only by the crown/medal icons. */
  .final-award{display:inline-flex;width:1.35em;height:1.35em;vertical-align:middle;margin-left:.25em}
  .final-award svg{width:100%;height:100%;fill:currentColor}
  .final-award.gold{color:#e0b400}.final-award.silver{color:#9da4ad}.final-award.bronze{color:#a96d46}
  .progressive-reveal .progressive-row{opacity:0;animation:final-results-row-reveal .48s ease-out forwards;animation-delay:var(--reveal-delay,0s)}
  @keyframes final-results-row-reveal{from{opacity:0;transform:translateY(12px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}
  .compact .final-results-table{font-size:clamp(.68rem,1.2vw,1.1rem)}
  .compact .final-results-table th,.compact .final-results-table td{padding:.35rem .45rem}
</style>
