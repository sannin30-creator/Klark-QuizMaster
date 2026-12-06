<script lang="ts">
  import { onMount } from "svelte";
  import Back from "$assets/icons/back.svg?component";
  import stateContext from "$lib/context/state";
  import { clearAnalyticsGames, deleteAnalyticsGame, exportAnalyticsCsv, exportAnalyticsJson, formatDuration, getAnalyticsGames, modeLabel, analyticsSummary, type AnalyticsGameRecord } from "$lib/analytics";

  const app = stateContext.get();
  let records = $state<AnalyticsGameRecord[]>([]);
  let selectedId = $state<string | null>(null);
  let period = $state<"all" | "30" | "7">("all");

  function reload() { records = getAnalyticsGames(); if (selectedId && !records.some((r) => r.id === selectedId)) selectedId = null; }
  const filtered = $derived(records.filter((r) => period === "all" || Date.now() - r.finishedAt <= Number(period) * 86400000));
  const summary = $derived(analyticsSummary(filtered));
  const selected = $derived(filtered.find((r) => r.id === selectedId) ?? null);

  function removeSelected() {
    if (!selected) return;
    if (!window.confirm(`Удалить запись об игре «${selected.quizName}» из аналитики?`)) return;
    deleteAnalyticsGame(selected.id); reload();
  }
  function clearAll() {
    if (!records.length) return;
    if (!window.confirm("Удалить всю историю аналитики на этом компьютере? Это не удаляет игры и паки.")) return;
    clearAnalyticsGames(); reload();
  }
  function escapeHtml(value: string) { return value.replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c] ?? c)); }

  onMount(() => { reload(); });
</script>

<main class="analytics-page">
  <header class="topbar">
    <button class="btn btn--icon" onclick={app.setHome}><Back /><span>Назад</span></button>
    <div><h1>📊 Аналитика</h1><p>История проведённых игр и статистика. Данные хранятся только на этом компьютере.</p></div>
    <div class="top-actions"><button class="btn" onclick={() => exportAnalyticsCsv(filtered)} disabled={!filtered.length}>⬇ CSV</button><button class="btn" onclick={() => exportAnalyticsJson(filtered)} disabled={!filtered.length}>⬇ JSON</button></div>
  </header>

  <section class="toolbar"><div class="periods"><button class:active={period === "all"} class="btn" onclick={() => period = "all"}>Всё время</button><button class:active={period === "30"} class="btn" onclick={() => period = "30"}>30 дней</button><button class:active={period === "7"} class="btn" onclick={() => period = "7"}>7 дней</button></div><div><button class="btn danger" onclick={clearAll} disabled={!records.length}>Очистить историю</button></div></section>

  <section class="cards">
    <article><span>Проведено игр</span><strong>{summary.games}</strong></article>
    <article><span>Вопросов сыграно</span><strong>{summary.questions}</strong></article>
    <article><span>Средняя длительность</span><strong>{formatDuration(summary.avgDurationSec)}</strong></article>
    <article><span>Среднее участников</span><strong>{summary.avgParticipants}</strong></article>
  </section>

  {#if !filtered.length}
    <section class="empty"><div class="empty-icon">📈</div><h2>История пока пустая</h2><p>Проведите игру — здесь появятся результаты, статистика по турам и участникам.</p></section>
  {:else}
    <div class="content-grid">
      <section class="panel">
        <div class="panel-head"><h2>Последние игры</h2><span>{filtered.length}</span></div>
        <div class="games-list">
          {#each filtered as game}
            <button class:selected={selectedId === game.id} class="game-row" onclick={() => selectedId = game.id}>
              <span class="game-date">{new Date(game.finishedAt).toLocaleDateString("ru-RU")}</span>
              <span class="game-main"><b>{game.quizName || "Без названия"}</b><small>{modeLabel(game.mode)} · {game.participantCount} уч. · {formatDuration(game.durationSec)}</small></span>
              <span class="game-winner">🏆 {game.winner || "—"}</span>
            </button>
          {/each}
        </div>
      </section>

      <section class="panel detail">
        {#if selected}
          <div class="panel-head"><div><h2>{selected.quizName}</h2><p>{new Date(selected.finishedAt).toLocaleString("ru-RU")} · {modeLabel(selected.mode)}</p></div><button class="btn danger" onclick={removeSelected}>Удалить</button></div>
          <div class="detail-stats"><div><span>Длительность</span><b>{formatDuration(selected.durationSec)}</b></div><div><span>Вопросов</span><b>{selected.questionCount}</b></div><div><span>Туров</span><b>{selected.roundCount}</b></div><div><span>Участников</span><b>{selected.participantCount}</b></div></div>

          <h3>Участники</h3>
          <table><thead><tr><th>Место</th><th>Участник</th><th>Баллы</th></tr></thead><tbody>{#each selected.participants as p}<tr><td>{p.place}</td><td>{p.name}</td><td><b>{p.score}</b></td></tr>{/each}</tbody></table>

          {#if selected.rounds.length}<h3>Баллы по турам</h3><table><thead><tr><th>Тур</th>{#each selected.participants as p}<th>{p.name}</th>{/each}</tr></thead><tbody>{#each selected.rounds as round}<tr><td>{round.name}</td>{#each selected.participants as _, i}<td>{round.scores[i] ?? 0}</td>{/each}</tr>{/each}</tbody></table>{/if}
        {:else}
          <div class="detail-empty"><h2>Выберите игру</h2><p>Здесь появятся подробные результаты, участники и баллы по турам.</p></div>
        {/if}
      </section>
    </div>
  {/if}
</main>

<style>
.analytics-page{min-height:100%;box-sizing:border-box;padding:1rem 1.25rem 2rem;overflow:auto}.topbar{display:flex;align-items:center;gap:1rem;max-width:1200px;margin:0 auto 1rem}.topbar h1{margin:0}.topbar p{margin:.2rem 0;opacity:.7}.top-actions{margin-left:auto;display:flex;gap:.4rem;flex-wrap:wrap}.toolbar{max-width:1200px;margin:0 auto 1rem;display:flex;justify-content:space-between;gap:1rem;align-items:center}.periods{display:flex;gap:.35rem}.periods .active{background:var(--primary);color:#fff}.cards{max-width:1200px;margin:0 auto 1rem;display:grid;grid-template-columns:repeat(4,1fr);gap:.75rem}.cards article,.panel,.empty{border:1px solid var(--surface-light);border-radius:1rem;background:var(--surface);box-shadow:0 6px 20px rgba(0,0,0,.06)}.cards article{padding:1rem}.cards span{display:block;font-size:.78rem;opacity:.65}.cards strong{display:block;margin-top:.25rem;font-size:1.8rem}.content-grid{max-width:1200px;margin:auto;display:grid;grid-template-columns:minmax(320px,.9fr) minmax(0,1.5fr);gap:1rem}.panel{padding:1rem;min-width:0}.panel-head{display:flex;justify-content:space-between;align-items:center;gap:1rem;margin-bottom:.75rem}.panel-head h2{margin:0}.panel-head p{margin:.15rem 0;opacity:.65}.games-list{display:flex;flex-direction:column;gap:.4rem}.game-row{display:grid;grid-template-columns:5rem minmax(0,1fr);gap:.65rem;align-items:center;text-align:left;padding:.7rem;border:1px solid var(--surface-light);border-radius:.65rem;background:var(--surface-light);color:var(--text-primary);cursor:pointer}.game-row:hover,.game-row.selected{border-color:var(--primary)}.game-date{font-size:.78rem;opacity:.65}.game-main{min-width:0}.game-main b,.game-main small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.game-main small{font-size:.75rem;opacity:.6;margin-top:.15rem}.game-winner{grid-column:2;font-size:.78rem;opacity:.75}.detail-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:.5rem;margin-bottom:1rem}.detail-stats div{padding:.65rem;border-radius:.6rem;background:var(--surface-light)}.detail-stats span{display:block;font-size:.7rem;opacity:.6}.detail-stats b{display:block;margin-top:.2rem}.panel h3{margin:1.1rem 0 .45rem}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:.5rem;border-bottom:1px solid var(--surface-light)}.empty{max-width:1200px;margin:2rem auto;padding:3rem;text-align:center}.empty-icon{font-size:3rem}.empty p,.detail-empty p{opacity:.65}.detail-empty{padding:4rem 1rem;text-align:center}.danger{border-color:color-mix(in srgb,#d55 40%,var(--surface-light))}@media(max-width:900px){.cards{grid-template-columns:repeat(2,1fr)}.content-grid{grid-template-columns:1fr}.topbar{align-items:flex-start;flex-wrap:wrap}.top-actions{margin-left:0}.detail-stats{grid-template-columns:repeat(2,1fr)}}@media(max-width:560px){.cards{grid-template-columns:1fr}.toolbar{align-items:stretch;flex-direction:column}.periods{overflow:auto}.game-row{grid-template-columns:1fr}.game-winner{grid-column:1}}
</style>
