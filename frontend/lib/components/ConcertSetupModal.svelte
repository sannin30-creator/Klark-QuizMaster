<!-- v1.7: "Режим концерта" - numbers between tours (a poem, a song, a clip). Used by the team game and the phone game. -->
<script lang="ts">
  import FloatingModal from "$components/FloatingModal.svelte";
  import {
    MAX_CONCERT_TITLE_LENGTH,
    chooseConcertFile,
    concertSetup,
    setConcertAudio,
    setConcertImage,
    setConcertVideo,
    syncConcertBreaks,
    updateBreak,
    type ConcertMode
  } from "$stores/concertStore";

  interface Props {
    visible: boolean;
    /** The tours of the loaded quiz, in the order they are played */
    blocks: { id: string; name: string }[];
  }

  let { visible = $bindable(), blocks }: Props = $props();

  // The list of breaks follows the tours of the quiz that is loaded now.
  $effect(() => {
    if (visible) syncConcertBreaks(blocks);
  });

  const nameOf = (id: string) => blocks.find((block) => block.id === id)?.name ?? "тур";
  const nextNameOf = (id: string) => {
    const index = blocks.findIndex((block) => block.id === id);
    return index >= 0 && index + 1 < blocks.length ? blocks[index + 1].name : "";
  };
  const isLast = (id: string) => blocks.length > 0 && blocks[blocks.length - 1].id === id;

  async function pick(blockId: string, kind: "video" | "audio" | "image") {
    const file = await chooseConcertFile(kind);
    if (!file) return;
    if (kind === "video") setConcertVideo(blockId, file);
    else if (kind === "audio") setConcertAudio(blockId, file);
    else setConcertImage(blockId, file);
  }

  function setMode(mode: ConcertMode) {
    concertSetup.update((setup) => ({ ...setup, mode }));
  }

  const plannedCount = $derived($concertSetup.breaks.filter((item) => item.enabled).length);
</script>

<FloatingModal bind:visible>
  <div class="concert">
    <h2>🎤 Режим концерта</h2>
    <p class="concert__desc">
      После каждого тура, в том числе после последнего, можно вставить концертный номер: кто-то прочитает стихотворение или
      споёт песню, а на экране в это время будет видео, музыка или картинка. Номер запускается после показа последнего
      правильного ответа тура (если ответы не показываются — после экспресс-повторов, а если их нет — сразу после вопросов),
      например пока судья подсчитывает бланки. Настройка действует только для этой игры и не сохраняется в паке.
    </p>

    <label class="concert__switch">
      <input type="checkbox" checked={$concertSetup.enabled} onchange={(event) => concertSetup.update((setup) => ({ ...setup, enabled: event.currentTarget.checked }))} />
      <b>Включить режим концерта</b>
      {#if $concertSetup.enabled}<span class="concert__count">номеров запланировано: {plannedCount}</span>{/if}
    </label>

    {#if $concertSetup.enabled}
      <div class="concert__mode">
        <b>Как переключается номер:</b>
        <label class:active={$concertSetup.mode === "manual"}>
          <input type="radio" name="concert-mode" checked={$concertSetup.mode === "manual"} onchange={() => setMode("manual")} />
          <span><b>По команде оператора</b><small>После тура (после показа правильных ответов) появляется кнопка «Начать концертный номер». Закончить номер тоже можете только вы.</small></span>
        </label>
        <label class:active={$concertSetup.mode === "auto"}>
          <input type="radio" name="concert-mode" checked={$concertSetup.mode === "auto"} onchange={() => setMode("auto")} />
          <span><b>Автоматически</b><small>Номер начинается сам, когда вы переходите к следующему туру, а игра продолжается сама, когда закончится видео или музыка. Номер без видео и музыки заканчиваете вы.</small></span>
        </label>
      </div>

      {#if blocks.length < 1}
        <p class="concert__empty">В этой викторине нет туров: концертный номер вставлять не после чего.</p>
      {:else}
        <div class="concert__list">
          {#each $concertSetup.breaks as item (item.blockId)}
            <section class="concert__break" class:concert__break--on={item.enabled}>
              <label class="concert__break-head">
                <input type="checkbox" checked={item.enabled} onchange={(event) => updateBreak(item.blockId, (entry) => ({ ...entry, enabled: event.currentTarget.checked }))} />
                <span>{#if isLast(item.blockId)}После последнего тура «{nameOf(item.blockId)}» (перед итогами){:else}Между турами «{nameOf(item.blockId)}» и «{nextNameOf(item.blockId)}»{/if}</span>
              </label>

              {#if item.enabled}
                <input
                  class="input"
                  type="text"
                  maxlength={MAX_CONCERT_TITLE_LENGTH}
                  placeholder="Название номера (например: «Стихотворение от Ивана»)"
                  value={item.title}
                  oninput={(event) => updateBreak(item.blockId, (entry) => ({ ...entry, title: event.currentTarget.value }))}
                />

                <div class="concert__buttons">
                  <button type="button" class="btn" onclick={() => pick(item.blockId, "video")}>🎬 {item.video ? "Заменить видео" : "Добавить видео"}</button>
                  <button type="button" class="btn" disabled={!!item.video} onclick={() => pick(item.blockId, "audio")} title={item.video ? "Вместе с видео музыку добавить нельзя" : undefined}>🎵 {item.audio ? "Заменить музыку" : "Добавить музыку"}</button>
                  <button type="button" class="btn" disabled={!!item.video} onclick={() => pick(item.blockId, "image")} title={item.video ? "Вместе с видео изображение добавить нельзя" : undefined}>🖼 {item.image ? "Заменить изображение" : "Добавить изображение"}</button>
                </div>

                <div class="concert__files">
                  {#if item.video}<div>🎬 {item.video.name} <button type="button" class="mini" onclick={() => setConcertVideo(item.blockId, null)}>Убрать</button></div>{/if}
                  {#if item.audio}<div>🎵 {item.audio.name} <button type="button" class="mini" onclick={() => setConcertAudio(item.blockId, null)}>Убрать</button></div>{/if}
                  {#if item.image}<div>🖼 {item.image.name} <button type="button" class="mini" onclick={() => setConcertImage(item.blockId, null)}>Убрать</button></div>{/if}
                  {#if !item.video && !item.audio && !item.image}<small>Файлы не добавлены: на экране будет только название номера.</small>{/if}
                </div>
                <small class="concert__rule">Видео нельзя сочетать с музыкой и изображением. Музыка и изображение работают вместе.</small>
              {/if}
            </section>
          {/each}
        </div>
      {/if}
    {/if}
  </div>
</FloatingModal>

<style>
  .concert { display: flex; flex-direction: column; gap: 0.9rem; max-height: 75vh; overflow: auto; padding: 0.2rem; min-width: min(46rem, 88vw); }
  .concert h2 { margin: 0; }
  .concert__desc { margin: 0; opacity: 0.8; line-height: 1.45; }
  .concert__switch { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; font-size: 1.05rem; }
  .concert__count { opacity: 0.7; font-size: 0.9rem; }
  .concert__mode { display: grid; gap: 0.5rem; }
  .concert__mode label { display: flex; gap: 0.6rem; align-items: flex-start; padding: 0.7rem; border: 1px solid var(--surface-light); border-radius: 0.6rem; cursor: pointer; background: var(--surface); }
  .concert__mode label.active { border-color: var(--primary); box-shadow: 0 0 0 1px var(--primary); }
  .concert__mode small { display: block; opacity: 0.75; line-height: 1.4; }
  .concert__list { display: grid; gap: 0.7rem; }
  .concert__break { display: grid; gap: 0.6rem; padding: 0.8rem; border: 1px solid var(--surface-light); border-radius: 0.6rem; background: var(--surface); }
  .concert__break--on { border-color: var(--primary); }
  .concert__break-head { display: flex; gap: 0.6rem; align-items: center; font-weight: 700; cursor: pointer; }
  .concert__buttons { display: flex; gap: 0.5rem; flex-wrap: wrap; }
  .concert__files { display: grid; gap: 0.3rem; }
  .concert__rule { opacity: 0.65; }
  .concert__empty { opacity: 0.75; }
  .mini { margin-left: 0.5rem; padding: 0.1rem 0.5rem; border-radius: 0.4rem; border: 1px solid var(--surface-light); background: transparent; color: inherit; cursor: pointer; }
</style>
