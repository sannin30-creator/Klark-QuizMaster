<!-- Component represents a question that is being created -->

<script lang="ts">
  import { ImageFit, QuestionType, type Question } from "$api/models";

  import * as constants from "$lib/constants";

  import { shuffleArray } from "$lib/utils/utils";

  import QuestionSettings from "$components/editor/QuestionSettings.svelte";
  import QuestionTypeSelect from "$components/editor/QuestionTypeSelect.svelte";
  import EditorAnswers from "$components/editor/EditorAnswers.svelte";
  import ImageEditor from "$components/editor/ImageEditor.svelte";
  import MediaEditor from "$components/editor/MediaEditor.svelte";
  import Shuffle from "$assets/icons/shuffle.svg?component";
  import Swap from "$assets/icons/swap.svg?component";
  import Cog from "$assets/icons/cog.svg?component";
  import HelpTooltip from "./HelpTooltip.svelte";
  import { createData } from "$stores/createStore";
  import { selectImage } from "$stores/imageStore";
  import { mediaStore, selectMedia } from "$stores/mediaStore";
  import QuPreviewImage from "$components/editor/QuPreviewImage.svelte";


  interface Props {
    question: Question;
  }

  let { question = $bindable() }: Props = $props();

  let settings: boolean = $state(false);
  let type: boolean = $state(false);

  async function pickRevealImage() {
    const res = await selectImage();
    if (res === null) return;
    question.reveal_image = { uuid: res.uuid, fit: ImageFit.Contain };
  }

  function removeRevealImage() { question.reveal_image = null; }
  function revealMediaName(uuid: string) { return $mediaStore.find((m) => m.uuid === uuid)?.name ?? "медиафайл"; }
  async function pickRevealMedia(kind: "audio" | "video") {
    const media = await selectMedia(kind);
    if (!media) return;
    question[kind === "audio" ? "reveal_audio" : "reveal_video"] = { uuid: media.uuid, volume: 1 };
  }
  function removeRevealMedia(kind: "audio" | "video") { question[kind === "audio" ? "reveal_audio" : "reveal_video"] = null; }

  function shuffleAnswers() {
    if (
      question.ty != QuestionType.Single &&
      question.ty != QuestionType.Multiple
    ) {
      return;
    }
    question.answers = shuffleArray(question.answers);
  }

</script>

{#if $createData.blocks.length > 0}<div class="block-field">
  <label class="block-label">Тур <HelpTooltip id={`question-block-${question.id}`} text="Выберите тематический тур для этого вопроса. Например, «Кино» или «Музыка». Если туры не используются, оставьте «Без тура»." /></label>
  <select class="input block-select" bind:value={question.block_id}>
    <option value={null}>Без тура</option>
    {#each $createData.blocks as block (block.id)}
      <option value={block.id}>{block.name}</option>
    {/each}
  </select>
</div>{/if}


<div class="question-label">Текст вопроса <HelpTooltip id={`question-text-${question.id}`} text="Сформулируйте вопрос так, чтобы участнику было понятно, что именно нужно назвать, выбрать или определить." /></div>
<textarea
  data-tour="editor-text"
  class="text input"
  cols="30"
  rows="2"
  maxlength={constants.MAX_QUESTION_LENGTH}
  bind:value={question.text}
  placeholder="Введите текст вопроса">
  <!-- -->
</textarea>

<div class="actions btn-row" data-tour="editor-actions">
  <button type="button" onclick={() => (settings = true)} class="btn btn--icon">
    <Cog />
    <span>Настройки</span>
  </button>

  <!-- If question type can be shuffled include a shuffle button -->
  {#if (question.ty === QuestionType.Single || question.ty === QuestionType.Multiple) && question.answers !== undefined}
    <button
      type="button"
      class="btn btn--icon"
      onclick={shuffleAnswers}
      disabled={question.answers.length <= 1}
    >
      <Shuffle />
      <span>Перемешать варианты</span>
    </button>
  {/if}

  <button type="button" class="btn btn--icon qt" onclick={() => (type = true)}>
    <Swap />
    <span>Изменить тип вопроса</span>

    <span class="qt__type">{question.ty}</span>
  </button>

</div>

<div class="question-label">Варианты ответа <HelpTooltip id={`question-answers-${question.id}`} text="Добавьте варианты ответа и отметьте правильный вариант. Для вопросов с несколькими ответами можно отметить несколько правильных вариантов." /></div>
<div data-tour="editor-answers"><EditorAnswers bind:question /></div>

<div class="question-label">Медиа вопроса <HelpTooltip id={`question-media-${question.id}`} text="Изображение, аудио или видео, которые показываются вместе с вопросом." /></div>
<div data-tour="editor-media"><ImageEditor bind:question />
<MediaEditor bind:question /></div>

<div class="answer-reveal" data-tour="editor-reveal">
  <div class="question-label">Материал для показа правильного ответа <HelpTooltip id={`question-answer-reveal-${question.id}`} text="Этот материал показывается после завершения тура, когда ведущий открывает правильный ответ. Для обычного текстового вопроса достаточно вариантов ответа — правильные варианты будут подсвечены. Для вопросов с фотографиями можно добавить отдельное изображение-ответ: например, после детской фотографии показать современное фото того же человека." /></div>
  <p class="reveal-desc">Необязательно. Здесь можно отдельно добавить изображение, аудио или видео, которые будут показаны/проиграны при раскрытии правильного ответа.</p>
  <div class="reveal-media-buttons">
    <button type="button" class="btn" onclick={pickRevealMedia.bind(null, "audio")}>🎵 Добавить аудио</button>
    <button type="button" class="btn" onclick={pickRevealMedia.bind(null, "video")}>🎬 Добавить видео</button>
    <button type="button" class="btn" onclick={pickRevealImage}>{question.reveal_image ? "🖼 Заменить изображение правильного ответа" : "🖼 Добавить изображение правильного ответа"}</button>
  </div>
  {#if question.reveal_audio}<div class="reveal-media-row">🎵 {revealMediaName(question.reveal_audio.uuid)} <input aria-label="Громкость аудио правильного ответа" type="range" min="0" max="100" value={Math.round(question.reveal_audio.volume * 100)} oninput={(e) => question.reveal_audio!.volume = Number((e.currentTarget as HTMLInputElement).value) / 100} /><button type="button" class="btn" onclick={() => removeRevealMedia("audio")}>Удалить</button></div>{/if}
  {#if question.reveal_video}<div class="reveal-media-row">🎬 {revealMediaName(question.reveal_video.uuid)} <input aria-label="Громкость видео правильного ответа" type="range" min="0" max="100" value={Math.round(question.reveal_video.volume * 100)} oninput={(e) => question.reveal_video!.volume = Number((e.currentTarget as HTMLInputElement).value) / 100} /><button type="button" class="btn" onclick={() => removeRevealMedia("video")}>Удалить</button></div>{/if}
  <div class="reveal-comment">
    <label class="reveal-comment-toggle">
      <input type="checkbox" bind:checked={question.reveal_comment_enabled} />
      <span>Показывать комментарий к правильному ответу</span>
      <HelpTooltip id={`question-answer-comment-${question.id}`} text="После открытия правильного ответа можно показать короткое пояснение: интересный факт, дату, автора, дополнительную информацию и т. п." />
    </label>
    {#if question.reveal_comment_enabled}
      <textarea
        class="text input reveal-comment-input"
        rows="4"
        maxlength={constants.MAX_REVEAL_COMMENT_LENGTH}
        bind:value={question.reveal_comment}
        placeholder="Например: Юрий Гагарин — первый человек, совершивший полёт в космос. Полёт продолжался около 108 минут."
      ></textarea>
      <div class="reveal-comment-hint">Этот текст появится вместе с правильным ответом. Если добавлено изображение ответа, текст будет показан поверх изображения в нижней полупрозрачной панели.</div>
      <label class="reveal-comment-duration">
        <span><b>Время показа комментария</b><small>После этого времени комментарий автоматически исчезнет, а правильный ответ останется на экране.</small></span>
        <select class="input" bind:value={question.reveal_comment_duration}>
          <option value={3}>3 секунды</option>
          <option value={5}>5 секунд</option>
          <option value={10}>10 секунд</option>
          <option value={15}>15 секунд</option>
          <option value={20}>20 секунд</option>
          <option value={30}>30 секунд</option>
          <option value={60}>60 секунд</option>
        </select>
      </label>
    {/if}
  </div>

  {#if question.reveal_image}
    <div class="reveal-image">
      <QuPreviewImage uuid={question.reveal_image.uuid} fit={question.reveal_image.fit} />
      <button type="button" class="btn" onclick={removeRevealImage}>Удалить изображение ответа</button>
    </div>
  {/if}
</div>

<QuestionSettings bind:question bind:visible={settings} />
<QuestionTypeSelect bind:question bind:visible={type} />

<style>
  .actions {
    margin-bottom: 0.5rem;
    display: flex;
    flex-flow: row wrap;
  }

  .qt {
    padding: 0.5rem;
  }

  .qt__type {
    background-color: var(--surface-light);
    padding: 0.5rem;
    border-radius: 0.5rem;
    margin-left: 0.5rem;
  }

  .answer-reveal { margin: 1rem 0; padding: 1rem; background: var(--surface-light); border-radius: .75rem; }
  .reveal-comment { margin:.9rem 0 0; padding:.85rem; border:1px solid color-mix(in srgb,var(--primary) 16%,var(--surface-light)); border-radius:.7rem; background:color-mix(in srgb,var(--surface) 78%,var(--surface-light)); }
  .reveal-comment-toggle { display:flex; align-items:center; gap:.55rem; font-weight:700; cursor:pointer; }
  .reveal-comment-toggle input { width:1.15rem; height:1.15rem; }
  .reveal-comment-duration { display:flex; align-items:flex-start; justify-content:space-between; gap:1rem; margin-top:.85rem; padding:.75rem .85rem; border-radius:.65rem; background:var(--surface-light); }
  .reveal-comment-duration span { display:flex; flex-direction:column; gap:.2rem; }
  .reveal-comment-duration small { opacity:.7; line-height:1.35; }
  .reveal-comment-duration select { width:auto; min-width:9rem; }
  .reveal-comment-input { min-height:7rem; max-height:14rem; margin:.75rem 0 .35rem; }
  .reveal-comment-hint { font-size:.8rem; opacity:.7; line-height:1.35; }
  .reveal-desc { margin: .25rem 0 .75rem; font-size: .85rem; opacity: .75; }
  .reveal-image { display: flex; flex-direction: column; gap: .75rem; }
  .reveal-media-buttons,.reveal-media-row { display:flex; gap:.5rem; flex-wrap:wrap; align-items:center; margin:.5rem 0; }
  .reveal-media-row input[type=range] { flex:1; min-width:8rem; }

  .question-label { margin: .5rem 0 .15rem; color: var(--text-primary); font-weight: 600; }

  .block-field { display: flex; align-items: center; gap: .75rem; margin: .5rem 0; }
  .block-label { color: var(--text-primary); font-weight: 600; white-space: nowrap; }
  .block-select { flex: 1; }

  .text {
    display: block;
    width: 100%;
    resize: vertical;

    margin-bottom: 1rem;

    min-height: 5rem;
    max-height: 6rem;

    padding: 0.5rem;
    border: none;
    background-color: var(--surface);
    border-radius: 0.25rem;
    margin-top: 0.5rem;
    font-size: 1rem;
    line-height: 1.5;
    color: var(--text-default);
  }

  @media screen and (max-width: 64rem) {
    .actions .btn {
      flex: auto;
    }
  }

  @media screen and (max-width: 48rem) {
    .btn > span {
      display: none;
    }
  }
</style>
