<script lang="ts">
  import { QuestionType, type Question } from "$api/models";

  import * as constants from "$lib/constants";

  import { flip } from "svelte/animate";

  import Checkbox from "$components/Checkbox.svelte";
  import Delete from "$assets/icons/delete.svg?component";

  interface Props {
    question: Question;
  }

  let { question = $bindable() }: Props = $props();

  function selectedCorrectCount() {
    return question.ty === QuestionType.Single || question.ty === QuestionType.Multiple
      ? question.answers.filter((answer) => answer.correct).length
      : 0;
  }

  function setSingleCorrect(index: number) {
    if (question.ty !== QuestionType.Single) return;
    if (!question.answers[index]) return;

    // Single-choice questions are always normalized to exactly one correct answer.
    // Use a native radio input in the UI as an additional hard guarantee that the
    // editor cannot have several selected answers at the same time.
    question.answers = question.answers.map((answer, answerIndex) => ({
      ...answer,
      correct: answerIndex === index
    }));
  }

  function toggleMultipleCorrect(index: number, checked?: boolean) {
    if (question.ty !== QuestionType.Multiple) return;
    const answer = question.answers[index];
    if (!answer) return;

    // Multiple must always keep at least two correct options selected.
    // If the user tries to uncheck one of the last two, restore that check.
    if (checked === false && selectedCorrectCount() < 2) {
      answer.correct = true;
    }

    // Keep the count synchronized with the actual selected checkboxes.
    const count = selectedCorrectCount();
    question.correct_answers = Math.max(2, count);
    question.answers = question.answers;
  }

  // Normalize legacy/new Multiple questions on entry: never show zero or one
  // correct option. Prefer the existing correct options and fill from the top.
  $effect(() => {
    if (question.ty !== QuestionType.Multiple) return;
    const answers = question.answers;
    if (answers.length < 2) return;
    let count = answers.filter((answer) => answer.correct).length;
    if (count < 2) {
      for (const answer of answers) {
        if (!answer.correct) {
          answer.correct = true;
          count += 1;
          if (count >= 2) break;
        }
      }
      question.answers = [...answers];
    }
    question.correct_answers = Math.max(2, count);
  });

  // Normalize legacy/invalid Single questions as soon as they enter the editor.
  $effect(() => {
    if (question.ty !== QuestionType.Single) return;
    const firstCorrect = question.answers.findIndex((answer) => answer.correct);
    const keepIndex = firstCorrect >= 0 ? firstCorrect : 0;
    const normalized = question.answers.map((answer, index) => ({
      ...answer,
      correct: index === keepIndex
    }));
    const changed = normalized.some((answer, index) => answer.correct !== question.answers[index]?.correct);
    if (changed) question.answers = normalized;
  });


  function addAnswer() {
    /// Adding questions is only supported by single/multiple choice questions
    if (
      question.ty != QuestionType.Single &&
      question.ty != QuestionType.Multiple
    ) {
      return;
    }

    const answers = question.answers;

    let nextId = 0;
    for (const answer of answers) {
      if (answer.id >= nextId) {
        nextId = answer.id + 1;
      }
    }

    answers.push({
      id: nextId,
      value: "",
      correct: false
    });
    question.answers = answers;
  }

  function addTyperAnswer() {
    if (question.ty != QuestionType.Typer) {
      return;
    }

    question.answers.push("");
    question.answers = question.answers;
  }

  function removeAnswer(index: number) {
    /// Adding questions is only supported by single/multiple choice questions
    if (
      question.ty != QuestionType.Single &&
      question.ty != QuestionType.Multiple &&
      question.ty != QuestionType.Typer
    ) {
      return;
    }

    // A Multiple question needs at least two options to make two correct
    // selections possible. Do not let the editor remove the final two options.
    if (question.ty === QuestionType.Multiple && question.answers.length <= 2) {
      return;
    }

    question.answers.splice(index, 1);
    question.answers = question.answers;
  }
</script>

{#if question.ty == QuestionType.Single || question.ty == QuestionType.Multiple}
  <div class="answers">
    {#each question.answers as answer, index (answer.id)}
      <div
        class="answer"
        animate:flip={{ duration: 200 }}
        class:answer--selected={answer.correct}
      >
        <div class="answer__check">
          {#if question.ty === QuestionType.Single}
            <label class="radio-control" title="Выберите единственный правильный вариант">
              <input
                type="radio"
                name={`single-correct-${question.id}`}
                checked={answer.correct}
                onchange={() => setSingleCorrect(index)}
              />
              <span class="radio-dot" aria-hidden="true"></span>
            </label>
          {:else}
            <Checkbox
              bind:value={answer.correct}
              onchange={(checked) => toggleMultipleCorrect(index, checked)}
            />
          {/if}
        </div>

        <input
          class="answer__input"
          type="text"
          bind:value={answer.value}
          placeholder={String.fromCharCode(1040 + index) + ". Введите вариант ответа"}
          maxlength={constants.MAX_ANSWER_LENGTH}
        />

        <button
          disabled={question.answers.length == 1}
          onclick={() => removeAnswer(index)}
          class="btn btn--icon-only delete"
        >
          <Delete />
        </button>
      </div>
    {/each}
    {#if question.answers.length < constants.MAX_ANSWERS}
      <button class="btn add" onclick={addAnswer}> Добавить вариант </button>
    {/if}
  </div>
{:else if question.ty === QuestionType.TrueFalse}
  <div class="answers">
    <label
      class="answer answer--bool"
      class:answer--selected={question.answer === true}
    >
      <input
        class="hidden"
        type="radio"
        bind:group={question.answer}
        value={true}
      />

      <p class="answer__text">Верно</p>
    </label>

    <label
      class="answer answer--bool"
      class:answer--selected={question.answer === false}
    >
      <input
        class="hidden"
        type="radio"
        bind:group={question.answer}
        value={false}
      />

      <p class="answer__text">Неверно</p>
    </label>
  </div>
{:else if question.ty === QuestionType.Typer}
  <div class="typer-answers">
    <section class="typer-section typer-section--primary">
      <div class="typer-section__header">
        <div>
          <h3>Основной правильный ответ</h3>
          <p>Ответ, который считается главным и показывается как правильный.</p>
        </div>
      </div>

      <div class="answer">
        <input
          class="answer__input answer__input--primary"
          type="text"
          bind:value={question.answers[0]}
          maxlength={constants.MAX_ANSWER_LENGTH}
          placeholder="Правильный ответ"
        />
      </div>
      <div class="typer-ignore-case">
        <Checkbox bind:value={question.ignore_case} />
        <span>Не учитывать регистр при проверке ответа</span>
      </div>
    </section>

    <section class="typer-section">
      <div class="typer-section__header">
        <div>
          <h3>Дополнительные правильные ответы</h3>
          <p>Добавьте варианты, которые тоже нужно засчитать как правильные.</p>
        </div>
      </div>

      {#if question.answers.length > 1}
        <div class="typer-extra-list">
          {#each question.answers.slice(1) as _answer, offset (offset)}
            {@const index = offset + 1}
            <div class="answer">
              <input
                class="answer__input"
                type="text"
                bind:value={question.answers[index]}
                maxlength={constants.MAX_ANSWER_LENGTH}
                placeholder="Допустимый вариант ответа"
              />

              <button
                type="button"
                onclick={() => removeAnswer(index)}
                class="btn btn--icon-only delete"
                aria-label="Удалить дополнительный ответ"
                title="Удалить дополнительный ответ"
              >
                <Delete />
              </button>
            </div>
          {/each}
        </div>
      {:else}
        <p class="typer-empty">Пока нет дополнительных вариантов.</p>
      {/if}

      {#if question.answers.length < constants.MAX_ANSWERS}
        <button type="button" class="btn add" onclick={addTyperAnswer}>
          ＋ Добавить дополнительный правильный ответ
        </button>
      {/if}

    </section>
  </div>
{/if}

<style>

  .radio-control {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: .25rem;
    background: var(--btn-surface-background);
    cursor: pointer;
  }

  .radio-control input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }

  .radio-dot {
    width: 1rem;
    height: 1rem;
    border: 2px solid var(--btn-icon-fill);
    border-radius: 50%;
    box-sizing: border-box;
    position: relative;
  }

  .radio-control input:checked + .radio-dot::after {
    content: "";
    position: absolute;
    inset: 3px;
    border-radius: 50%;
    background: var(--btn-icon-fill);
  }

  .radio-control:focus-within {
    outline: 2px solid var(--outline-fill);
  }

  .correct-count-setting {
    display: grid;
    gap: .35rem;
    padding: .75rem;
    background: var(--surface);
    border-radius: .75rem;
  }

  .correct-count-setting label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
  }

  .correct-count-setting small {
    color: var(--text-secondary);
  }

  .correct-count-setting .input {
    width: 5rem;
  }

  .typer-answers {
    display: grid;
    gap: 1rem;
    padding: 0.25rem;
  }

  .typer-section {
    background: var(--surface);
    border-radius: 0.75rem;
    padding: 1rem;
    display: grid;
    gap: 0.75rem;
  }

  .typer-section--primary {
    outline: 2px solid var(--primary);
  }

  .typer-section__header h3 {
    margin: 0;
    font-size: 1.1rem;
  }

  .typer-section__header p,
  .typer-hint,
  .typer-empty {
    margin: 0.3rem 0 0;
    color: var(--text-secondary);
    line-height: 1.4;
  }

  .typer-extra-list {
    display: grid;
    gap: 0.75rem;
  }

  .typer-section .answer {
    background: var(--surface-light);
  }

  .typer-section .answer__input {
    background: var(--surface);
  }

  .typer-ignore-case {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.6rem;
  }

  .hidden {
    display: none;
  }

  .answers {
    /* overflow: hidden; */
    padding: 0.25rem;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1rem;
  }

  .delete {
    background-color: var(--btn-surface-background);
  }

  .delete:disabled {
    background-color: var(--btn-surface-disabled);
  }

  .answer {
    background-color: var(--surface);
    padding: 0.5rem 1rem;
    gap: 1rem;
    border-radius: 0.5rem;

    display: flex;
    align-items: stretch;
    line-height: 1;
  }

  .answer--selected {
    outline: 2px solid var(--primary);
  }

  .answer__check {
    align-self: center;
  }

  .answer__input {
    display: block;
    width: 100%;
    padding: 1rem;
    border: none;
    background-color: var(--surface-light);
    border-radius: 0.25rem;
    font-size: 1rem;
    color: var(--text-primary);
  }

  .answer--bool {
    font-weight: bold;
    font-size: 2rem;
    text-align: center;
    padding: 0.5rem;
  }

  .answer__text {
    display: block;
    width: 100%;
    padding: 0.5rem;
    border-radius: 0.25rem;
    font-size: 1.25rem;
  }

  .add:nth-child(odd):last-child {
    grid-column-start: 1;
    grid-column-end: 3;
  }

  @media screen and (max-width: 48rem) {
    .answers {
      grid-template-columns: 1fr;
    }

    .add:nth-child(odd):last-child {
      grid-column-start: 1;
      grid-column-end: 2;
    }
  }
</style>
