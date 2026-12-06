<script lang="ts">
  import type { Question } from "$api/models";
  import { mediaStore, selectMedia } from "$stores/mediaStore";
  import HelpTooltip from "./HelpTooltip.svelte";
  import { ImageFit } from "$api/models";
  import { selectImage } from "$stores/imageStore";

  interface Props { question: Question; }
  let { question = $bindable() }: Props = $props();

  function name(uuid: string) { return $mediaStore.find((m) => m.uuid === uuid)?.name ?? "медиафайл"; }
  async function pick(kind: "audio" | "video") {
    if (kind === "audio" && question.video) return;
    const media = await selectMedia(kind);
    if (!media) return;
    if (kind === "video") {
      question.audio = null;
      question.image = null;
    }
    question[kind] = { uuid: media.uuid, volume: 1 };
  }
  function remove(kind: "audio" | "video") { question[kind] = null; }

  if (question.video) {
    question.audio = null;
    question.image = null;
  }
  async function pickImage() { const image = await selectImage(); if (!image) return; question.image = { uuid: image.uuid, fit: ImageFit.Contain }; }
</script>

<div class="media-panel">
  <div class="media-title">Медиа вопроса <HelpTooltip id={`question-media-${question.id}`} text="В вопрос можно добавить музыку и изображение одновременно. Если добавлено видео, музыка и изображение для этого вопроса недоступны. Поддерживаются MP3/WAV/OGG для аудио и MP4 (H.264) для видео. Медиа вопроса запускается автоматически." /></div>
  <div class="media-buttons">
    <button class="btn" type="button" disabled={!!question.video} onclick={() => pick("audio")}>🎵 Добавить аудио</button>
    <button class="btn" type="button" onclick={() => pick("video")}>🎬 Добавить видео</button>
    <button class="btn" type="button" disabled={!!question.video} onclick={pickImage}>🖼 Добавить изображение</button>
  </div>
  <div class="media-note image-note">🖼 Для изображения в вопросе рекомендуется горизонтальный формат 16:9, оптимально <b>1920×1080 px</b> (минимум примерно 1280×720). Так картинка лучше заполняет область проектора без лишних полей.</div>
  {#if question.audio}
    <div class="media-row"><span>🎵 {name(question.audio.uuid)}</span><span class="volume-label">Громкость аудио вопроса:</span> <input aria-label="Громкость аудио вопроса" type="range" min="0" max="100" value={Math.round(question.audio.volume * 100)} oninput={(e) => question.audio!.volume = Number((e.currentTarget as HTMLInputElement).value) / 100} /> <button class="btn" type="button" onclick={() => remove("audio")}>Удалить</button></div>
  {/if}
  {#if question.video}
    <div class="media-note">Видео заменяет музыку и изображение в этом вопросе. <b>Рекомендуется не загружать видео длиннее 30 секунд</b> — это не жёсткое ограничение, а рекомендация для динамичной игры.</div>
  <p class="video-overlay-option">🎥 Для всех вопросов с видео вопрос показывается поверх ролика в настраиваемой плашке. После окончания видео включается обычный режим вопроса.</p>
    <div class="media-row"><span>🎬 {name(question.video.uuid)}</span><span class="volume-label">Громкость видео:</span> <input aria-label="Громкость видео вопроса" type="range" min="0" max="100" value={Math.round(question.video.volume * 100)} oninput={(e) => question.video!.volume = Number((e.currentTarget as HTMLInputElement).value) / 100} /> <button class="btn" type="button" onclick={() => remove("video")}>Удалить</button></div>
  {/if}
</div>

<style>
  .media-panel { margin: .75rem 0; padding: .8rem; border:1px solid var(--surface-light); border-radius:.6rem; background:var(--surface); }
  .media-title { font-weight:600; margin-bottom:.6rem; }
  .media-buttons { display:flex; gap:.5rem; flex-wrap:wrap; }
  .media-note { margin-top:.6rem; font-size:.85rem; opacity:.8; }.media-row { display:flex; align-items:center; gap:.6rem; margin-top:.6rem; font-size:.9rem; }
  .media-row input { flex:1; min-width:8rem; }
  .volume-label { font-weight:600; white-space:nowrap; }
  .video-overlay-option { display:flex; gap:.6rem; align-items:flex-start; margin-top:.75rem; padding:.7rem .8rem; border-radius:.6rem; background:var(--surface-light); }
</style>
