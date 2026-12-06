<script lang="ts">
  import { slide } from "svelte/transition";
  import { flip } from "svelte/animate";

  import { HostAction, type GameSummary } from "$api/models";
  import { doHostAction, doKick } from "$api/actions";

  import ScoreTweened from "$components/TweenedValue.svelte";
  import Crown from "$assets/icons/crown.svg?component";

  import type { GameData } from "$pages/Game.svelte";

  import { getNumberWithOrdinal } from "$lib/utils/utils";
  import stateContext from "$lib/context/state";
  import socketContext from "$lib/context/socket";

  interface Props {
    summary: GameSummary;
    gameData: GameData;
    onShowFinalTable?: () => void;
    onHideFinalTable?: () => void;
    showFinalTable?: boolean;
  }

  const { summary, gameData, onShowFinalTable, onHideFinalTable, showFinalTable = false }: Props = $props();

  const appState = stateContext.get();
  const socketState = socketContext.get();

  const doHostReset = () => doHostAction(socketState, HostAction.Reset);

  async function finishOnlineGame() {
    if (!gameData.host) return;
    if (!window.confirm("Показ итоговой таблицы будет завершён. Закрыть проектор и отключить телефоны?")) return;
    try {
      const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("klark-quizmaster-online-game") : null;
      bc?.postMessage({ type: "close" });
      bc?.close();
      localStorage.setItem("klark-quizmaster-online-game-close", String(Date.now()));
    } catch {}
    await doKick(socketState, gameData.id);
    appState.setHome();
  }

  function roundPoints(roundIndex: number, playerId: string) {
    const current = summary.rounds[roundIndex]?.scores[playerId] ?? 0;
    const previous = roundIndex > 0 ? (summary.rounds[roundIndex - 1]?.scores[playerId] ?? 0) : 0;
    return Math.max(0, current - previous);
  }

  const finalPlayers = $derived([...summary.players].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const lastIndex = summary.rounds.length - 1;
    if (lastIndex >= 0) {
      const lastDiff = roundPoints(lastIndex, b.id) - roundPoints(lastIndex, a.id);
      if (lastDiff !== 0) return lastDiff;
    }
    return a.name.localeCompare(b.name, "ru");
  }));
</script>

<main class="page page--middle page--overflow" transition:slide|global>
  <div class="quiz">
    <h1 class="token">
      {gameData.token}
    </h1>

    <h2 class="name">{gameData.config.name}</h2>
    <p class="desc">{gameData.config.text}</p>
    {#if summary.rounds.length > 0}<p class="tie-note">При одинаковой сумме баллов выше стоит участник, набравший больше баллов в последнем туре.</p>{/if}

    <div class="btn-row btn-row--fill actions">

      {#if gameData.host}
        <button class="btn start" onclick={() => showFinalTable ? onHideFinalTable?.() : onShowFinalTable?.()}>{showFinalTable ? "Скрыть таблицу результатов" : "Показать таблицу результатов"}</button>
        <button class="btn" onclick={finishOnlineGame}>🏁 Завершить игру</button>
        <button class="btn" onclick={doHostReset}>Начать заново</button>
      {/if}
    </div>

    {#if gameData.config.show_intermediate_results_at_end !== false && summary.rounds.length > 0}
      <section class="round-results">
        <h2>Баллы по турам</h2>
        {#each summary.rounds as round, roundIndex}
          <div class="round-card">
            <h3>{round.name}</h3>
            <ol>
              {#each finalPlayers as player}
                <li><span>{player.name}</span><b>{roundPoints(roundIndex, player.id)}</b></li>
              {/each}
            </ol>
          </div>
        {/each}
      </section>
    {/if}

    <!-- Оператор всегда видит полную итоговую таблицу. Проектор до нажатия
         кнопки показывает экран победителей, после нажатия — полную таблицу
         с последовательным раскрытием мест. -->
    <table>
      <caption class="operator-results-caption">Полная таблица результатов</caption>
      <thead>
        <tr>
          <th>Место</th>
          <th>Имя</th>
          <th>Итоговые баллы</th>
        </tr>
      </thead>
      <tbody>
        {#each finalPlayers as player, index (player.id)}
          <tr class="player" class:top-one={index === 0} class:top-two={index === 1} class:top-three={index === 2} animate:flip style={`--reveal-delay:${(finalPlayers.length - 1 - index) * 0.35}s`}>
            <td class="player__place">
              {#if index === 0}<div class="crown gold"><Crown /></div>{:else if index === 1}<div class="crown silver"><Crown /></div>{:else if index === 2}<div class="crown bronze"><Crown /></div>{/if}
              {getNumberWithOrdinal(index + 1)}
            </td>

            <td class="player__name">
              {player.name}
            </td>
            <td class="player_score">
              <ScoreTweened value={player.score} />
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</main>

<style>
  .page {
    padding: 1rem;
  }

  .quiz {
    width: 100%;
    max-width: 48rem;
  }

  .actions {
    margin-bottom: 1rem;
  }

  .operator-results-caption {
    caption-side: top;
    text-align: left;
    padding: .5rem 0;
    font-size: .9rem;
    font-weight: 800;
    opacity: .75;
  }

  .player {
    position: relative;
    opacity: 0;
    animation: final-reveal .55s ease forwards;
    animation-delay: var(--reveal-delay);
    background-color: var(--surface);
    border: 1px solid var(--surface-light);
  }

  .top-one,.top-two,.top-three{background:var(--surface-lightest)}
  .crown.gold{color:#f6c344}.crown.silver{color:#c7cbd3}.crown.bronze{color:#b8784a}.crown.gold svg,.crown.silver svg,.crown.bronze svg{fill:currentColor}
  .top-one .player__place,.top-two .player__place,.top-three .player__place{font-weight:800}
  .player__place {
    padding: 1rem;
    color: var(--text-primary);
    font-weight: bold;
  }

  .player__name {
    width: 100%;
    padding: 1rem;
  }

  .crown {
    position: absolute;
    width: 3rem;
    left: 0;
    top: 0;
    transform: translate(-30%, -50%) rotate(-30deg);
    animation: 0.5s 0.5s crown ease forwards;
    opacity: 0;
  }

  @keyframes final-reveal {
    from { opacity:0; transform:translateY(.5rem); }
    to { opacity:1; transform:none; }
  }

  @keyframes crown {
    0% {
      opacity: 0;
      transform: translate(-30%, -50%) rotate(-30deg) scale(1);
    }
    30% {
      opacity: 1;
      transform: translate(-50%, -70%) rotate(-23deg) scale(1.5);
    }
    60% {
      opacity: 1;
      transform: translate(-40%, -60%) rotate(23deg) scale(1);
    }
    100% {
      opacity: 1;
      transform: translate(-30%, -50%) rotate(-30deg) scale(1);
    }
  }

  .token {
    color: var(--primary);
    font-weight: bold;
    font-size: 3rem;
    margin: 0;
    width: 100%;
  }

  .round-results{margin:1.5rem 0}.round-card li b{font-weight:800}.round-results h2{margin-bottom:1rem}.round-card{background:var(--surface);border:1px solid var(--surface-light);border-radius:.75rem;padding:1rem;margin-bottom:.75rem}.round-card h3{margin-bottom:.5rem}.round-card ol{list-style:none;display:flex;flex-direction:column;gap:.35rem}.round-card li{display:flex;justify-content:space-between;padding:.5rem .75rem;background:var(--surface-light);border-radius:.4rem}
  .tie-note{font-size:.82rem;opacity:.7;margin:.5rem 0 1rem}.desc {
    margin-bottom: 1rem;
  }
</style>
