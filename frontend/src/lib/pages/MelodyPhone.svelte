<!-- v1.10: the phone screen of the game "Угадай мелодию": a big button, typing the answer, the table of players. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { MelodyRoomPlayer, type HostToPhone, type PhoneView } from "$lib/utils/melodyRoom";

  const room = (new URLSearchParams(window.location.search).get("melody") ?? "").trim().toUpperCase();
  const NAME_KEY = "klark-melody-name";
  const pidKey = `klark-melody-pid-${room}`;

  let name = $state(sessionStorage.getItem(NAME_KEY) ?? "");
  let connected = $state(false);
  let message = $state("Подключаемся…");
  let myId = $state<number | null>(null);
  let joined = $state(false);
  let kicked = $state(false);
  let view = $state<PhoneView | null>(null);
  let answerText = $state("");
  let answerSent = $state(false);
  let lastRound = -1;
  let player: MelodyRoomPlayer | null = null;

  const me = $derived(view?.players.find((item) => item.id === myId) ?? null);
  const ranking = $derived(view ? [...view.players].sort((a, b) => b.score - a.score) : []);
  const myPlace = $derived(ranking.findIndex((item) => item.id === myId) + 1);
  const iAmAnswering = $derived(view?.phase === "answering" && view.buzzedId === myId);
  const canBuzz = $derived(view?.phase === "playing" && !view.paused && !!me && !me.out);

  onMount(() => {
    document.title = "Угадай мелодию";
    const savedPid = Number(sessionStorage.getItem(pidKey)) || null;
    player = new MelodyRoomPlayer(room, savedPid, {
      onHello: (id) => {
        myId = id;
        try { sessionStorage.setItem(pidKey, String(id)); } catch { /* private mode */ }
        if (name.trim()) sendJoin();
      },
      onMessage: (data: HostToPhone) => {
        if (data.t === "joined") { joined = true; message = ""; }
        else if (data.t === "rejected") { joined = false; message = data.reason; }
        else if (data.t === "kicked") { kicked = true; player?.close(); }
        else if (data.t === "state") {
          if (data.round !== lastRound) { lastRound = data.round; answerText = ""; answerSent = false; }
          if (data.phase !== "answering") answerSent = false;
          view = data;
          joined = true;
        }
      },
      onStatus: (isConnected, text) => { connected = isConnected; message = isConnected ? "" : text; }
    });
    player.connect();
    return () => player?.close();
  });

  function sendJoin() {
    const clean = name.trim().slice(0, 24);
    if (!clean) return;
    name = clean;
    try { sessionStorage.setItem(NAME_KEY, clean); } catch { /* private mode */ }
    player?.send({ t: "join", name: clean });
  }

  function buzz() {
    if (!canBuzz) return;
    try { navigator.vibrate?.(60); } catch { /* not supported */ }
    player?.send({ t: "buzz" });
  }

  function sendAnswer() {
    const text = answerText.trim();
    if (!text || answerSent || !iAmAnswering) return;
    answerSent = true;
    player?.send({ t: "answer", text });
  }
</script>

<main class="phone">
  {#if kicked}
    <section class="card"><h1>Вы отключены</h1><p>Ведущий удалил вас из игры.</p></section>
  {:else if !room}
    <section class="card"><h1>Угадай мелодию</h1><p>В адресе нет кода игры. Отсканируйте QR-код ещё раз.</p></section>
  {:else if !connected && !view}
    <section class="card"><h1>🎵 Угадай мелодию</h1><p>{message}</p></section>
  {:else if !joined}
    <section class="card">
      <h1>🎵 Угадай мелодию</h1>
      <p>Код игры: <b>{room}</b></p>
      <label class="field"><span>Ваше имя</span><input class="input" maxlength="24" bind:value={name} placeholder="Как вас называть?" onkeydown={(event) => event.key === "Enter" && sendJoin()} /></label>
      {#if message}<p class="warn">{message}</p>{/if}
      <button class="big" onclick={sendJoin} disabled={!name.trim() || !connected}>Войти в игру</button>
    </section>
  {:else if !view}
    <section class="card"><h1>Вы в игре, {name}</h1><p>Ждём начала. Не закрывайте эту страницу.</p></section>
  {:else}
    <header class="top"><b>{me?.name ?? name}</b><span>{me?.score ?? 0} очк.</span>{#if view.phase !== "finished" && view.phase !== "lobby"}<span>{view.round + 1}/{view.total}</span>{/if}</header>
    {#if !connected}<p class="warn">{message}</p>{/if}

    {#if view.phase === "lobby" || view.phase === "ready" || view.phase === "intro" || view.phase === "rules" || view.phase === "board" || view.phase === "turn" || view.phase === "turn_end" || view.phase === "bets" || view.phase === "notes" || view.phase === "round_end"}
      <section class="card"><h1>{view.phase === "lobby" ? "Игра скоро начнётся" : view.phase === "board" ? "Выбирают ноту" : view.phase === "round_end" ? "Итоги тура на экране" : view.phase === "bets" || view.phase === "notes" ? "Ставки и ноты на экране" : view.phase === "turn" || view.phase === "turn_end" ? "Играет другой игрок" : view.phase === "intro" || view.phase === "rules" ? "Начинается новый тур" : `Мелодия ${view.round + 1} из ${view.total}`}</h1><p>Приготовьтесь слушать.</p></section>

    {:else if view.phase === "playing" || view.phase === "answering"}
      <div class="timer">{view.remaining}</div>
      {#if view.maskedTitle}<div class="mask">{view.maskedTitle}</div>{/if}
      {#if view.artistHint}<p class="hint">Исполнитель: {view.artistHint}</p>{/if}
      {#if view.textHint}<p class="hint">Подсказка: {view.textHint}</p>{/if}

      {#if iAmAnswering && view.verbal}
        <section class="card answering">
          <h2>🔔 Вы нажали первым!</h2>
          <p>Отвечайте ведущему вслух.</p>
          {#if (view.answerLeft ?? 0) > 0}<p>Осталось {view.answerLeft} сек.</p>{/if}
        </section>
      {:else if iAmAnswering}
        <section class="card answering">
          <h2>🔔 Ваш ответ!</h2>
          <p>Осталось {view.answerLeft ?? 0} сек.</p>
          <input class="input" bind:value={answerText} maxlength="100" disabled={answerSent} placeholder="Название или исполнитель" autocomplete="off" autocapitalize="sentences" onkeydown={(event) => event.key === "Enter" && sendAnswer()} />
          <button class="big" onclick={sendAnswer} disabled={!answerText.trim() || answerSent}>{answerSent ? "Проверяем…" : "Отправить"}</button>
        </section>
      {:else if view.phase === "answering"}
        <section class="card"><h2>Отвечает {view.buzzedName}</h2><p>Ждите, мелодия на паузе.</p></section>
      {:else if me?.out}
        <section class="card"><h2>Вы выбыли из этой мелодии</h2><p>Вы ответили неверно. Следующая мелодия — новый шанс.</p></section>
      {:else}
        <button class="buzz" onclick={buzz} disabled={!canBuzz}>{view.paused ? "⏸ ПАУЗА" : "Я ЗНАЮ!"}</button>
      {/if}

    {:else if view.phase === "reveal" && view.reveal}
      <section class="card">
        <h2>{view.reveal.title}</h2>
        {#if view.reveal.artist}<p>{view.reveal.artist}{view.reveal.year ? ` · ${view.reveal.year}` : ""}</p>{/if}
        {#if view.result?.kind === "correct"}
          <p class:good={view.result.winnerId === myId}>{view.result.winnerId === myId ? `🎉 Это вы! +${view.result.points}` : `Угадал(а): ${view.result.winnerName} (+${view.result.points})`}</p>
        {:else}<p>{view.result?.kind === "skipped" ? "Мелодия пропущена" : "Никто не угадал"}</p>{/if}
      </section>

    {:else if view.phase === "finished"}
      <section class="card">
        <h1>🏆 Игра завершена</h1>
        {#if myPlace > 0}<p>Ваше место: <b>{myPlace}</b> из {ranking.length}</p>{/if}
        <ol class="rank">{#each ranking.slice(0, 10) as item, index (item.id)}<li class:me={item.id === myId}><span>{index + 1}.</span><b>{item.name}</b><strong>{item.score}</strong></li>{/each}</ol>
      </section>
    {/if}

    {#if view.phase !== "finished" && ranking.length > 1}
      <ol class="rank rank--small">{#each ranking.slice(0, 5) as item, index (item.id)}<li class:me={item.id === myId}><span>{index + 1}.</span><b>{item.name}</b><strong>{item.score}</strong></li>{/each}</ol>
    {/if}
  {/if}
</main>

<style>
  .phone { height: 100dvh; overflow-y: auto; box-sizing: border-box; padding: 1rem 1rem 2rem; display: flex; flex-direction: column; gap: 1rem; background: var(--app-background, #10131c); color: var(--text-primary, #fff); }
  .card { background: var(--surface, #1d2333); border: 1px solid var(--surface-light, #2c3550); border-radius: 1rem; padding: 1.2rem; display: grid; gap: 0.8rem; text-align: center; }
  h1, h2 { margin: 0; overflow-wrap: anywhere; }
  p { margin: 0; }
  .field { display: grid; gap: 0.3rem; text-align: left; }
  .input { width: 100%; box-sizing: border-box; padding: 0.9rem; font-size: 1.1rem; border-radius: 0.7rem; border: 1px solid var(--surface-light, #2c3550); background: var(--app-background, #10131c); color: inherit; }
  .big { padding: 1rem; font-size: 1.2rem; border: none; border-radius: 0.8rem; background: var(--primary, #4a7cff); color: #fff; font-weight: 700; }
  .big:disabled { opacity: 0.5; }
  .top { display: flex; justify-content: space-between; gap: 0.6rem; font-size: 1.05rem; }
  .timer { text-align: center; font-size: 4rem; font-weight: 800; font-variant-numeric: tabular-nums; }
  .mask { text-align: center; font-size: 1.8rem; letter-spacing: 0.15em; overflow-wrap: anywhere; }
  .hint { text-align: center; opacity: 0.85; }
  .buzz { flex: 1; min-height: 40vh; border: none; border-radius: 1.5rem; font-size: 2.4rem; font-weight: 900; color: #fff; background: radial-gradient(circle at 30% 30%, #ff6a88, #d6335c); box-shadow: 0 0.6rem 0 #8f1f3d; }
  .buzz:active:not(:disabled) { transform: translateY(0.4rem); box-shadow: 0 0.2rem 0 #8f1f3d; }
  .buzz:disabled { background: var(--surface-light, #2c3550); box-shadow: none; opacity: 0.7; }
  .answering { border-color: var(--primary, #4a7cff); }
  .warn { color: #ffb4a8; text-align: center; }
  .good { color: #6be08b; font-weight: 700; font-size: 1.3rem; }
  .rank { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.35rem; text-align: left; }
  .rank li { display: grid; grid-template-columns: 2rem 1fr auto; gap: 0.5rem; padding: 0.45rem 0.7rem; border-radius: 0.6rem; background: var(--surface, #1d2333); }
  .rank li.me { outline: 2px solid var(--primary, #4a7cff); }
  .rank--small { font-size: 0.95rem; opacity: 0.9; }
</style>
