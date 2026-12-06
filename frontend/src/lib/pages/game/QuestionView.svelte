<script lang="ts">
  import {
    QuestionType,
    type Question,
    ClientMessage,
    AnswerType,
    HostAction,
    type Answer
  } from "$api/models";
  import type { GameData } from "$pages/Game.svelte";
  import { doHostAction } from "$api/actions";
  import { formatTime } from "$lib/utils/utils";
  import QuPreviewImage from "$components/editor/QuPreviewImage.svelte";
  import socketContext from "$lib/context/socket";
  import type { TimerStore } from "$lib/stores/timerStore.svelte";

  interface Props {
    gameData: GameData;
    timerStore: TimerStore;
    question: Question;
    answered: boolean;
  }

  let {
    gameData,
    timerStore,
    question,
    answered = $bindable()
  }: Props = $props();

  const socket = socketContext.get();
  const timeMs = $derived(timerStore.current);

  let answers: number[] = $state([]);
  let typerAnswer: string = $state("");
  let selectedSingle: number | null = $state(null);
  let selectedBool: boolean | null = $state(null);
  let blitzWager = $state(false);
  const blitzEnabled = $derived(!!question.block_id && !!gameData.config.blocks?.find((b) => b.id === question.block_id)?.blitz);
  const configuredAnswerTime = $derived(gameData.config.blocks?.find((b) => b.id === question.block_id)?.answer_time ?? gameData.config.no_block_settings?.answer_time ?? 15000);

  function select(index: number) {
    if (isSelected(index)) {
      answers = answers.filter((value) => value != index);
    } else {
      answers.push(index);
      answers = answers;
    }
  }

  const isSelected = (index: number) => answers.includes(index);

  function canSelect() {
    if (question.ty !== QuestionType.Multiple) return false;
    return answers.length === question.correct_answers;
  }

  // Sends the next state action
  const next = () => doHostAction(socket, HostAction.Next);

  async function skip() {
    if (answered || gameData.host) return;
    answered = true;
    try {
      await socket.send({ ty: ClientMessage.Skip });
    } catch (e) {
      answered = false;
      console.error("Ошибка при пропуске вопроса", e);
    }
  }

  async function answer(answer: Answer) {
    answered = true;
    if (blitzEnabled) (answer as any).wager = blitzWager;
    socket
      .send({
        ty: ClientMessage.Answer,
        answer
      })
      .catch((e) => console.error("Error while attempting to answer", e));
  }

  const answerSingle = (index: number) => {
    selectedSingle = index;
    return answer({
      ty: AnswerType.Single,
      answer: index,
      wager: blitzWager
    });
  };

  const answerBool = (value: boolean) => {
    selectedBool = value;
    return answer({
      ty: AnswerType.TrueFalse,
      answer: value,
      wager: blitzWager
    });
  };

  function dynamicQuestionSize(text: string | null | undefined): string {
    const n = (text ?? "").trim().length;
    if (n <= 60) return "clamp(1.8rem, 3vw, 3rem)";
    if (n <= 120) return "clamp(1.55rem, 2.7vw, 2.55rem)";
    if (n <= 200) return "clamp(1.35rem, 2.35vw, 2.2rem)";
    if (n <= 300) return "clamp(1.2rem, 2vw, 1.9rem)";
    return "clamp(1.05rem, 1.7vw, 1.6rem)";
  }

  function dynamicAnswerSize(text: string | null | undefined): string {
    const n = (text ?? "").trim().length;
    if (n <= 35) return "clamp(1rem, 1.8vw, 1.35rem)";
    if (n <= 70) return "clamp(.95rem, 1.6vw, 1.2rem)";
    if (n <= 120) return "clamp(.88rem, 1.4vw, 1.08rem)";
    if (n <= 180) return "clamp(.8rem, 1.2vw, .98rem)";
    return "clamp(.74rem, 1vw, .9rem)";
  }

  const answerTyper = () =>
    answer({
      ty: AnswerType.Typer,
      answer: typerAnswer,
      wager: blitzWager
    });

  const progressiveAnswerElapsed = $derived.by(() => {
    if (question.answer_reveal_mode !== "progressive") return Number.POSITIVE_INFINITY;
    return Math.max(0, configuredAnswerTime + 5000 - timeMs);
  });
  const visibleFrameCount = $derived.by(() => {
    const total = question.ty === QuestionType.Single || question.ty === QuestionType.Multiple ? question.answers.length : 2;
    return question.answer_reveal_mode !== "progressive" ? total : Math.min(total, Math.floor((progressiveAnswerElapsed + 500) / 1000));
  });
  const visibleTextCount = $derived.by(() => {
    const total = question.ty === QuestionType.Single || question.ty === QuestionType.Multiple ? question.answers.length : 2;
    return question.answer_reveal_mode !== "progressive" ? total : Math.min(total, Math.floor(progressiveAnswerElapsed / 1000));
  });
  const answerInstruction = $derived(
    question.ty === QuestionType.Multiple ? "Выберите несколько вариантов ответа" :
    question.ty === QuestionType.Typer ? "Введите правильный ответ" :
    question.ty === QuestionType.TrueFalse ? "Выберите один вариант" : "Выберите один правильный ответ"
  );

  const answerMultiple = () =>
    answer({
      ty: AnswerType.Multiple,
      answers,
      wager: blitzWager
    });

  $effect(() => {
    question.id;
    blitzWager = false;
    answers = [];
    selectedSingle = null;
    selectedBool = null;
    typerAnswer = "";
  });
</script>

<main class="main" class:anim-none={gameData.config.animation_preset === "none"} class:anim-slide={gameData.config.animation_preset === "slide"} class:anim-zoom={gameData.config.animation_preset === "zoom"} class:anim-smooth={gameData.config.animation_preset === "smooth" || !gameData.config.animation_preset}>
  {#if gameData.host && question.image !== null && question.image.preloaded !== undefined}
    <div class="image-wrapper">
      <QuPreviewImage
        fit={question.image.fit}
        preloaded={question.image.preloaded}
      />
    </div>
  {/if}

  <div class="content">
    <p class="answer-instruction">{answerInstruction}</p>
    <p class="text" style={`font-size:${dynamicQuestionSize(question.text)}`}>{question.text}</p>
    {#if blitzEnabled && !answered && !gameData.host}
      <button type="button" class="blitz-wager" class:active={blitzWager} onclick={() => blitzWager = !blitzWager}>×2 Ставка</button>
      <p class="blitz-wager-hint">Если ставка включена: верный ответ даст x2 баллов, ошибка снимет стоимость вопроса.</p>
    {/if}
    {#if question.ty === QuestionType.Single}
      <div class:progressive-answer-grid={question.answer_reveal_mode === "progressive"} class="answers">
        {#each question.answers as answer, index (index)}
          <button
            data-host={gameData.host}
            class="answer btn"
            class:answer--selected={selectedSingle === index}
            class:frame-visible={index < visibleFrameCount}
            class:text-visible={index < visibleTextCount}
            class:answer-placeholder={index >= visibleTextCount}
            style={`font-size:${dynamicAnswerSize(answer.value)}`}
            disabled={gameData.host || answered || index >= visibleTextCount}
            onclick={() => answerSingle(index)}
          >
            <span class="answer-letter">{String.fromCharCode(65 + index)}</span><span class="answer-value">{index < visibleTextCount ? answer.value : ""}</span>
          </button>
        {/each}
      </div>
    {:else if question.ty === QuestionType.Multiple}
      <div class:progressive-answer-grid={question.answer_reveal_mode === "progressive"} class="answers">
        {#each question.answers as answer, index (index)}
          <button
            data-host={gameData.host}
            class="answer btn"
            style={`font-size:${dynamicAnswerSize(answer.value)}`}
            class:answer--checked={isSelected(index)}
            class:frame-visible={index < visibleFrameCount}
            class:text-visible={index < visibleTextCount}
            class:answer-placeholder={index >= visibleTextCount}
            disabled={gameData.host || answered || index >= visibleTextCount || (!isSelected(index) && canSelect())}
            onclick={() => select(index)}
          >
            <span class="answer-letter">{String.fromCharCode(65 + index)}</span><span class="answer-value">{index < visibleTextCount ? answer.value : ""}</span>
          </button>
        {/each}
      </div>
      {#if !gameData.host}
        <button
          class="btn btn submit"
          onclick={answerMultiple}
          disabled={answered || answers.length < 1}
        >
          Отправить
        </button>
      {/if}
    {:else if question.ty === QuestionType.TrueFalse}
      <div class:progressive-answer-grid={question.answer_reveal_mode === "progressive"} class="answers">
        <button
          data-host={gameData.host}
          class="answer btn"
          class:answer--selected={selectedBool === true}
          class:frame-visible={visibleFrameCount > 0}
          class:text-visible={visibleTextCount > 0}
          class:answer-placeholder={visibleTextCount === 0}
          style="font-size:clamp(1rem,1.8vw,1.35rem)"
          disabled={gameData.host || answered || visibleTextCount === 0}
          onclick={() => answerBool(true)}
        >
          <span class="answer-letter">А</span><span class="answer-value">{visibleTextCount > 0 ? "Верно" : ""}</span>
        </button>
        <button
          data-host={gameData.host}
          class="answer btn"
          class:answer--selected={selectedBool === false}
          class:frame-visible={visibleFrameCount > 1}
          class:text-visible={visibleTextCount > 1}
          class:answer-placeholder={visibleTextCount < 2}
          style="font-size:clamp(1rem,1.8vw,1.35rem)"
          disabled={gameData.host || answered || visibleTextCount < 2}
          onclick={() => answerBool(false)}
        >
          <span class="answer-letter">Б</span><span class="answer-value">{visibleTextCount > 1 ? "Неверно" : ""}</span>
        </button>
      </div>
    {:else if question.ty === QuestionType.Typer && !gameData.host}
      <input class="input" type="text" bind:value={typerAnswer} disabled={answered} />
      <button
        class="btn submit"
        onclick={answerTyper}
        disabled={typerAnswer.length < 1}
      >
        Отправить
      </button>
    {/if}
  </div>
  <div class="bottom">
    <p class="token">{gameData.token}</p>
    {#if gameData.host}
      <button class="btn btn--surface" onclick={next}>Пропустить</button>
    {:else if !answered}
      <button class="btn btn--surface" onclick={skip}>Пропустить</button>
    {/if}
    <p class="time">{formatTime(timeMs)}</p>
  </div>
</main>

<style>
  .bottom {
    width: 100%;
    background-color: var(--surface);
    padding: 0.5rem 1rem;
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-top: 5px solid var(--surface-light);
  }

  .token {
    color: #fff;
    font-weight: bold;
    font-size: 1.5rem;
  }

  .main {
    display: flex;
    flex-flow: column;

    padding-top: 1rem;

    gap: 1rem;
    height: 100%;
    overflow: hidden;
  }

  .answer--selected, .answer--checked {
    border-color: var(--primary) !important;
    box-shadow: 0 0 0 .18rem color-mix(in srgb, var(--primary) 45%, transparent), 0 0 1.2rem color-mix(in srgb, var(--primary) 35%, transparent);
    transform: translateY(-1px);
  }

  .answer--selected .answer-letter, .answer--checked .answer-letter {
    box-shadow: 0 0 .7rem color-mix(in srgb, var(--primary) 75%, transparent);
  }

  .time {
    color: var(--primary);
    font-weight: bold;
    font-size: 2rem;
  }

  .text {
    margin-bottom: 1rem;
    color: #ffffff;
    font-size: 1.25rem;
  }

  .image-wrapper {
    flex: auto;
    overflow: hidden;
    position: relative;
  }

  .image-wrapper ~ .content {
    flex: none;
  }

  .image-wrapper ~ .content .text {
    margin-top: 0;
  }

  .content {
    padding: 1rem;
    margin-bottom: 0;
    display: flex;
    flex-flow: column;
    background-color: var(--app-background);
    border: 2px solid var(--surface);
    border-radius: 0.5rem;
    margin: 0 1rem;

    flex: auto;
  }

  .answers.progressive-answer-grid .answer{visibility:hidden}.answers.progressive-answer-grid .answer.frame-visible{visibility:visible}.answers.progressive-answer-grid .answer.answer-placeholder .answer-value{visibility:hidden}.answers.progressive-answer-grid .answer .answer-letter{visibility:hidden}.answers.progressive-answer-grid .answer.text-visible .answer-letter{visibility:visible}
  .answers {
    flex: auto;

    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1rem;
  }

  .answer-instruction{font-size:clamp(.95rem,1.5vw,1.2rem);font-weight:800;opacity:.8;text-align:center;margin:.1rem 0 .25rem}.alarm-audio{display:none}

  .answer {
    padding: 1rem;
    word-wrap: break-word;
    display:grid;
    grid-template-columns:2.4rem minmax(0,1fr);
    gap:.7rem;
    align-items:center;
    text-align:left;
  }
  .answer-letter{display:grid;place-items:center;width:2.55rem;height:2.55rem;min-width:2.55rem;border-radius:50%;background:linear-gradient(145deg,#ffad45,#f45a1c);color:#fff;font-weight:950;font-size:1.08em;box-shadow:0 3px 10px rgba(0,0,0,.22),inset 0 1px 0 rgba(255,255,255,.28);border:2px solid rgba(255,255,255,.2)}
  .answer-value{min-width:0}

  .answer:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .answer[data-host="true"]:disabled {
    opacity: 1;
    cursor: not-allowed;
  }

  .answer:nth-child(odd):last-child {
    grid-column-start: 1;
    grid-column-end: 3;
  }

  .answer--checked {
    background-color: var(--primary);
  }

  .answer--checked:hover {
    background-color: var(--primary);
  }

  .anim-none .text,.anim-none .answer{animation:none !important}.anim-smooth .text,.anim-smooth .answer{animation:quiz-fade .45s ease both}.anim-slide .text,.anim-slide .answer{animation:quiz-slide .5s ease both}.anim-zoom .text,.anim-zoom .answer{animation:quiz-zoom .45s ease both}.answers .answer:nth-child(2){animation-delay:.06s}.answers .answer:nth-child(3){animation-delay:.12s}.answers .answer:nth-child(4){animation-delay:.18s}
  @keyframes quiz-fade{from{opacity:0}to{opacity:1}}@keyframes quiz-slide{from{opacity:0;transform:translateX(1rem)}to{opacity:1;transform:none}}@keyframes quiz-zoom{from{opacity:0;transform:scale(.94)}to{opacity:1;transform:none}}
  .submit {
    margin-top: 1rem;
    display: block;
  }

  @media (max-width: 42rem) {
    .main {
      min-height: 100dvh;
      height: auto;
      overflow-y: auto;
      overflow-x: hidden;
      padding: .5rem .5rem .75rem;
      gap: .6rem;
      box-sizing: border-box;
    }
    .content {
      flex: 0 0 auto;
      min-height: 0;
      padding: .75rem;
      margin: 0 .25rem;
    }
    .text {
      font-size: clamp(1rem, 4.4vw, 1.25rem);
      line-height: 1.25;
      margin: 0 0 .75rem;
      overflow-wrap: anywhere;
    }
    .answers {
      grid-template-columns: 1fr;
      gap: .55rem;
    }
    .answer-instruction{font-size:clamp(.95rem,1.5vw,1.2rem);font-weight:800;opacity:.8;text-align:center;margin:.1rem 0 .25rem}.alarm-audio{display:none}

  .answer {
      padding: .75rem;
      font-size: clamp(.95rem, 4vw, 1.1rem);
      min-height: 2.75rem;
      box-sizing: border-box;
    }
    .answer:nth-child(odd):last-child { grid-column: auto; }
    .bottom {
      position: sticky;
      bottom: 0;
      z-index: 10;
      width: 100%;
      box-sizing: border-box;
      padding: .45rem .6rem;
      border-top-width: 2px;
      gap: .5rem;
    }
    .token { font-size: 1rem; }
  .time { font-size: 1.35rem; margin: 0; }
    .bottom .btn { padding: .6rem .75rem; font-size: .9rem; }
    .host-question-media { display: none; }
    .image-wrapper { max-height: 24vh; }
  }

.blitz-wager{align-self:center;border:2px solid var(--primary);background:var(--surface-light);color:var(--text-primary);border-radius:.8rem;padding:.65rem 1rem;font-weight:900;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,.08)}
  .blitz-wager.active{background:var(--primary);color:#fff;box-shadow:0 5px 16px color-mix(in srgb,var(--primary) 25%,transparent)}
  .blitz-wager-hint{text-align:center;opacity:.68;font-size:.78rem;margin:.15rem 0 .35rem}

  /* v1.9: the general volume slider is pinned to the bottom-left corner, so the buttons of this bar start to the right of it */
  @media (min-width: 48rem) {
    .bottom { padding-left: 15rem; }
  }
</style>
