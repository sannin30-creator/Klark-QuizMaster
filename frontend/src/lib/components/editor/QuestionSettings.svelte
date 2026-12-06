<script lang="ts">
  import { type Question } from "$api/models";
  import FloatingModal from "../FloatingModal.svelte";

  interface Props {
    question: Question;
    visible: boolean;
  }

  let { question = $bindable(), visible = $bindable() }: Props = $props();
</script>

<FloatingModal bind:visible>
  <div class="section">
    <h2 class="section__title">Параметры вопроса</h2>
    <p class="section__desc">Время на ответ и начисление баллов задаются в настройках тура и применяются ко всем вопросам этого тура.</p>
  </div>

  {#if question.ty !== "TrueFalse" && question.ty !== "Typer"}
  <div class="section">
    <h2 class="section__title">Появление вариантов ответа</h2>
    <p class="section__desc">Выберите, как варианты будут появляться на экране во время вопроса.</p>
    <div class="field-group">
      <label class="field"><span class="field__name">Варианты ответа</span>
        <select class="input" bind:value={question.answer_reveal_mode}>
          <option value="all">Все сразу</option>
          <option value="progressive">Постепенно, по одному</option>
        </select>
        <p class="field__desc">При постепенном появлении варианты показываются по одному в течение времени на обдумывание.</p>
      </label>
    </div>
  </div>
{/if}
</FloatingModal>

<style>
  .field-group {
    display: flex;
    gap: 1rem;
  }

  @media screen and (max-width: 48rem) {
    .field-group {
      flex-flow: column;
    }
  }
</style>
