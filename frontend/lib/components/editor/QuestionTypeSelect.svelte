<script lang="ts">
  import { QuestionType, type Question } from "$api/models";
  import {
    activeQuestion,
    changeQuestionType,
    replaceQuestion
  } from "$lib/stores/createStore";
  import Checkbox from "../Checkbox.svelte";
  import { createData } from "$stores/createStore";
  import FloatingModal from "../FloatingModal.svelte";
  import TypePreview from "./type-preview/TypePreview.svelte";

  interface Props {
    question: Question;
    visible: boolean;
  }

  let { question = $bindable(), visible = $bindable() }: Props = $props();
  const currentBlock = $derived($createData.blocks.find((b) => b.id === question.block_id) ?? null);
  const isThreePlusOne = $derived(!!currentBlock?.three_plus_one);

  let pendingType: QuestionType | null = $state(null);

  // v1.6: the type is applied as soon as it is clicked and the window closes by itself.
  function requestQuestionType(ty: QuestionType) {
    if (ty !== question.ty) {
      pendingType = ty;
      applyQuestionTypeChange();
    } else {
      pendingType = null;
    }
    visible = false;
  }

  function applyQuestionTypeChange() {
    const ty = pendingType;
    if (ty === null || ty === question.ty) {
      pendingType = null;
      return;
    }

    const updatedQuestion = changeQuestionType(question, ty);
    question = updatedQuestion;
    replaceQuestion(updatedQuestion);
    activeQuestion.set(updatedQuestion);
    pendingType = null;
  }

  const types = [
    {
      type: QuestionType.Single,
      name: "Один вариант",
      description: "Можно выбрать только один вариант",
      answers: [true, false, false, false]
    },
    {
      type: QuestionType.Multiple,
      name: "Несколько вариантов",
      description: "Можно выбрать несколько вариантов",
      answers: [true, true, false, false]
    },
    {
      type: QuestionType.TrueFalse,
      name: "Верно / Неверно",
      description: "Простые вопросы с ответом «Верно» или «Неверно»",
      answers: [true, false]
    },
    {
      type: QuestionType.Typer,
      name: "Ввод ответа",
      description: "Ответ нужно ввести с клавиатуры",
      answers: [false]
    }
  ];

  const selectedType = $derived(types.find((type) => type.type === question.ty) ?? types[0]);

  const typeHelp: Record<QuestionType, { title: string; player: string; author: string; scoring: string }> = {
    [QuestionType.Single]: {
      title: "Один вариант",
      player: "Игрок выбирает только один вариант ответа.",
      author: "Добавьте варианты ответа и отметьте один правильный.",
      scoring: "Правильный выбор приносит баллы; остальные варианты считаются неправильными."
    },
    [QuestionType.Multiple]: {
      title: "Несколько вариантов",
      player: "Игрок может выбрать несколько вариантов ответа.",
      author: "Отметьте все варианты, которые являются правильными.",
      scoring: "Ответ засчитывается как правильный, если выбраны все необходимые правильные варианты."
    },
    [QuestionType.TrueFalse]: {
      title: "Верно / Неверно",
      player: "Игрок выбирает один из двух вариантов: «Верно» или «Неверно».",
      author: "Укажите, какое из двух утверждений является правильным.",
      scoring: "Правильный выбор приносит обычное количество баллов за вопрос."
    },
    [QuestionType.Typer]: {
      title: "Ввод ответа",
      player: "Игрок самостоятельно вводит ответ с клавиатуры.",
      author: "Укажите основной правильный ответ. Ниже можно добавить дополнительные варианты, которые тоже будут засчитаны.",
      scoring: "Ответ сравнивается с заданными правильными вариантами. При включённой настройке «Не учитывать регистр» регистр букв не имеет значения."
    }
  };
</script>

<FloatingModal bind:visible>
  <div class="section">
    <h2 class="section__title">Тип вопроса</h2>
    <p class="section__desc">{isThreePlusOne ? "Для тура «3 + 1» доступны только: один вариант, Верно / Неверно и ввод ответа." : "Выберите тип вопроса"}</p>

    <div class="types">
      {#each types as type (type.type)}
        {#if !isThreePlusOne || type.type !== QuestionType.Multiple}
          <TypePreview
            selected={question.ty === type.type}
            onClick={() => requestQuestionType(type.type)}
            name={type.name}
            description={type.description}
            answers={type.answers}
          />
        {/if}
      {/each}
    </div>

    {#if selectedType}
      {@const help = typeHelp[selectedType.type]}
      <div class="type-help" aria-live="polite">
        <div class="type-help__title">💡 Как работает «{help.title}»</div>
        <div class="type-help__grid">
          <div>
            <strong>👤 Игрок</strong>
            <p>{help.player}</p>
          </div>
          <div>
            <strong>✏️ Автор вопроса</strong>
            <p>{help.author}</p>
          </div>
          <div>
            <strong>✅ Проверка и баллы</strong>
            <p>{help.scoring}</p>
          </div>
        </div>
      </div>
    {/if}
  </div>

  {#if question.ty === QuestionType.Typer}
    <div class="section">
      <h2 class="section__title">Настройки ввода ответа</h2>
      <p class="section__desc">Здесь можно настроить, как программа проверяет введённый игроком ответ.</p>
      <div>
        <div class="row">
          <Checkbox bind:value={question.ignore_case} />
          <p>Не учитывать регистр при проверке ответа</p>
        </div>
      </div>
    </div>
  {/if}
</FloatingModal>

<style>
  .type-help {
    margin-top: 1rem;
    padding: 1rem 1.1rem;
    border: 1px solid var(--surface-light);
    border-left: 3px solid var(--primary);
    border-radius: 0.5rem;
    background: var(--surface);
  }

  .type-help__title {
    font-weight: 700;
    color: var(--text-primary);
    margin-bottom: 0.75rem;
  }

  .type-help__grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.8rem;
  }

  .type-help__grid > div {
    min-width: 0;
  }

  .type-help strong {
    color: var(--text-primary);
  }

  .type-help p {
    margin: 0.25rem 0 0;
    color: var(--text-secondary);
    line-height: 1.4;
  }

  .type-help__example {
    margin-top: 0.8rem;
    padding-top: 0.75rem;
    border-top: 1px solid var(--surface-light);
    color: var(--text-secondary);
    line-height: 1.4;
  }

  @media screen and (max-width: 50rem) {
    .type-help__grid {
      grid-template-columns: 1fr;
    }
  }

  .row {
    display: flex;
    flex-flow: row;
    gap: 0.5rem;
    align-items: center;
  }

  .types {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1rem;
  }

  @media screen and (max-width: 36rem) {
    .types {
      grid-template-columns: 1fr;
    }
  }
</style>
