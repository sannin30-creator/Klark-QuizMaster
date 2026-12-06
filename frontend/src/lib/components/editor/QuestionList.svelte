<script lang="ts">
  import { type Question } from "$api/models";
  import { onMount } from "svelte";
  import * as constants from "$lib/constants";
  import QuestionListItem from "$lib/components/editor/QuestionListItem.svelte";
  import Shuffle from "$assets/icons/shuffle.svg?component";
  import { mediaStore, selectMedia } from "$stores/mediaStore";
  import { selectImage } from "$stores/imageStore";
  import FloatingModal from "../FloatingModal.svelte";
  import { confirmDialog } from "$stores/dialogStore.svelte.ts";
  import { builtInThemes, readSavedThemes, readFavoriteThemes, hydrateThemeAssetsList, type VisualTheme } from "$lib/visualTheme";
  import ThemePicker from "$components/editor/ThemePicker.svelte";

  import {
    createData,
    shuffleQuestions,
    addQuestion,
    addBlock,
    removeBlock,
    activeQuestion,
    syncThreePlusOneGroups,
    moveQuestionWithinBlock,
  removeQuestion
  } from "$stores/createStore";

  let hydratedSavedThemes = $state<VisualTheme[]>(readSavedThemes());
  let hydratedFavoriteThemes = $state<VisualTheme[]>(readFavoriteThemes());
  onMount(() => {
    void Promise.all([hydrateThemeAssetsList(readSavedThemes()), hydrateThemeAssetsList(readFavoriteThemes())]).then(([saved, favorites]) => { hydratedSavedThemes = saved; hydratedFavoriteThemes = favorites; }).catch((error) => console.warn("Не удалось восстановить фоновые ресурсы тем", error));
  });

  function onClickQuestion(question: Question) {
    activeQuestion.set(question);
  }

  function questionIndex(question: Question) {
    return $createData.questions.findIndex((q) => q.id === question.id);
  }

  async function deleteQuestionFromList(question: Question, questions: Question[]) {
    const confirmed = await confirmDialog(
      "Удалить вопрос?",
      `Вопрос №${questionIndex(question) + 1} будет удалён без возможности восстановления.`
    );
    if (!confirmed) return;

    const localIndex = questions.findIndex((q) => q.id === question.id);
    const nextQuestion = localIndex >= 0
      ? (questions[localIndex + 1] ?? questions[localIndex - 1] ?? null)
      : null;

    removeQuestion(question);
    activeQuestion.set(nextQuestion);
  }

  function questionsFor(blockId: string | null) {
    return $createData.questions.filter((question) => (question.block_id ?? null) === blockId);
  }

  function availableThemes() {
    return [...builtInThemes(), ...hydratedFavoriteThemes, ...hydratedSavedThemes, ...$createData.themes].filter((theme, index, all) => all.findIndex((item) => item.name === theme.name && item.background === theme.background) === index);
  }

  async function chooseBlockAudio(block: any, field: "background_audio" | "answer_audio") {
    const media = await selectMedia("audio");
    if (!media) return;
    block[field] = { uuid: media.uuid, volume: 0.5 };
    // The tour object is changed in place inside the store, so the store is told about it explicitly;
    // otherwise the tour settings window shows the new music only after it is closed and opened again.
    createData.update((data) => data);
  }

  function mediaName(ref: { uuid: string } | null) {
    return ref ? ($mediaStore.find((m) => m.uuid === ref.uuid)?.name ?? "") : "";
  }

  let roundSettingsVisible = $state(false);
  let roundSettingsId = $state<string | null>(null);
  let roundThemePickerVisible = $state(false);
  let roundThemePickerBlockId = $state<string | null>(null);
  function openRoundSettings(id: string) { roundSettingsId = id; roundSettingsVisible = true; }
  function openRoundThemePicker(id: string) { roundThemePickerBlockId = id; roundThemePickerVisible = true; }
</script>

<div class="list">
  <div class="toolbar">
    <button onclick={addBlock} class="btn btn--icon" data-tour="create-add-round">📁 Новый тур</button>
    <span class="toolbar-hint">Перемешивание выполняется только внутри выбранного тура.</span>
  </div>

  <section class="tree" aria-label="Туры и вопросы">
    {#each $createData.blocks as block (block.id)}
      <div class="branch">
        <div class="branch-header">
          <span class="folder">📁</span>
          <input class="block-name" bind:value={block.name} maxlength="70" aria-label="Название тура" />{#if block.three_plus_one}<span class="round-badge">3 + 1</span>{:else if block.blitz}<span class="round-badge">×2</span>{/if}
          <span class="count">{questionsFor(block.id).length}</span>
          <button type="button" class="btn btn--icon round-shuffle" title="Перемешать вопросы только внутри этого тура" aria-label="Перемешать вопросы только внутри этого тура" onclick={() => shuffleQuestions(block.id)} disabled={questionsFor(block.id).length <= 1}>
            <Shuffle />
            Перемешать
          </button>
          <button class="mini" title="Удалить тур" onclick={() => removeBlock(block.id)}>×</button>
        </div>
        <button type="button" class="round-settings-button" data-tour="create-round-settings" onclick={() => openRoundSettings(block.id)}>⚙ Настройки тура</button>
        <div class="branch-questions">
          {#each questionsFor(block.id) as question (question.id)}
            {@const blockQuestions = questionsFor(block.id)}
            {@const localIndex = blockQuestions.findIndex((q) => q.id === question.id)}
            <div class="question-row">
              <div tabindex="0" class="qw" data-tour="create-question-row" class:qw--active={$activeQuestion?.id === question.id} onclick={() => onClickQuestion(question)} onkeydown={(event) => event.key === "Enter" && onClickQuestion(question)} role="button">
                <QuestionListItem question={question} index={questionIndex(question)} />
              </div>
              <div class="question-actions" aria-label={`Действия с вопросом ${questionIndex(question) + 1}`}>
                <button type="button" class="move-btn" title="Переместить вопрос вверх" aria-label="Переместить вопрос вверх" disabled={localIndex <= 0} onclick={() => moveQuestionWithinBlock(question.id, "up")}>▲</button>
                <button type="button" class="move-btn" title="Переместить вопрос вниз" aria-label="Переместить вопрос вниз" disabled={localIndex >= blockQuestions.length - 1} onclick={() => moveQuestionWithinBlock(question.id, "down")}>▼</button>
                <button type="button" class="delete-question-btn" title="Удалить вопрос" aria-label="Удалить вопрос" onclick={() => deleteQuestionFromList(question, blockQuestions)}>🗑</button>
              </div>
            </div>
          {/each}
          <button class="add-question" data-tour="create-add-question" onclick={() => addQuestion(block.id)} disabled={$createData.questions.length >= Math.min($createData.max_questions ?? constants.DEFAULT_MAX_QUESTIONS, constants.MAX_QUESTIONS)} title={$createData.questions.length >= ($createData.max_questions ?? constants.DEFAULT_MAX_QUESTIONS) ? `Достигнут предел вопросов: ${$createData.max_questions ?? constants.DEFAULT_MAX_QUESTIONS}. Его можно изменить в настройках викторины (не больше ${constants.MAX_QUESTIONS}).` : undefined}>＋ Добавить вопрос в «{block.name}{block.three_plus_one ? " · 3 + 1" : block.blitz ? " · ×2" : ""}»</button>
        </div>
      </div>
    {/each}

    {#if $createData.blocks.length === 0}
    <div class="branch branch--unassigned">
      <div class="branch-header">
        <span class="folder">📋</span>
        <span class="block-name">Вопросы без туров</span>
        <span class="count">{questionsFor(null).length}</span>
        <button type="button" class="btn btn--icon round-shuffle" title="Перемешать вопросы без туров" aria-label="Перемешать вопросы без туров" onclick={() => shuffleQuestions(null)} disabled={questionsFor(null).length <= 1}>
          <Shuffle />
          Перемешать
        </button>
      </div>
      <div class="branch-questions">
        {#each questionsFor(null) as question (question.id)}
          {@const unassignedQuestions = questionsFor(null)}
          {@const localIndex = unassignedQuestions.findIndex((q) => q.id === question.id)}
          <div class="question-row">
            <div tabindex="0" class="qw" data-tour="create-question-row" class:qw--active={$activeQuestion?.id === question.id} onclick={() => onClickQuestion(question)} onkeydown={(event) => event.key === "Enter" && onClickQuestion(question)} role="button">
              <QuestionListItem question={question} index={questionIndex(question)} />
            </div>
            <div class="question-actions" aria-label={`Действия с вопросом ${questionIndex(question) + 1}`}>
              <button type="button" class="move-btn" title="Переместить вопрос вверх" aria-label="Переместить вопрос вверх" disabled={localIndex <= 0} onclick={() => moveQuestionWithinBlock(question.id, "up")}>▲</button>
              <button type="button" class="move-btn" title="Переместить вопрос вниз" aria-label="Переместить вопрос вниз" disabled={localIndex >= unassignedQuestions.length - 1} onclick={() => moveQuestionWithinBlock(question.id, "down")}>▼</button>
              <button type="button" class="delete-question-btn" title="Удалить вопрос" aria-label="Удалить вопрос" onclick={() => deleteQuestionFromList(question, unassignedQuestions)}>🗑</button>
            </div>
          </div>
        {/each}
        <button class="add-question" data-tour="create-add-question" onclick={() => addQuestion(null)} disabled={$createData.questions.length >= Math.min($createData.max_questions ?? constants.DEFAULT_MAX_QUESTIONS, constants.MAX_QUESTIONS)} title={$createData.questions.length >= ($createData.max_questions ?? constants.DEFAULT_MAX_QUESTIONS) ? `Достигнут предел вопросов: ${$createData.max_questions ?? constants.DEFAULT_MAX_QUESTIONS}. Его можно изменить в настройках викторины (не больше ${constants.MAX_QUESTIONS}).` : undefined}>＋ Добавить вопрос</button>
      </div>
    </div>
    {/if}
  </section>
</div>

<FloatingModal bind:visible={roundSettingsVisible}>
  {#each $createData.blocks.filter((item) => item.id === roundSettingsId) as block (block.id)}
    <section class="round-modal">
      <div class="round-modal-head"><div><span class="round-kicker">НАСТРОЙКИ ТУРА</span><h2>{block.name}{block.three_plus_one ? " · 3 + 1" : block.blitz ? " · ×2" : ""}</h2><p>Параметры применяются ко всем вопросам этого тура.</p></div><div class="round-gear">⚙</div></div>
      <div class="round-settings-grid">
        <label class="setting-card setting-card-wide"><span class="setting-icon">📁</span><span class="setting-body"><b>Название тура</b><small>Название увидят ведущий и участники.</small><input class="pretty-number round-name-input" type="text" maxlength="70" bind:value={block.name} /></span></label>
        <label class="setting-card"><span class="setting-icon">⏱</span><span class="setting-body"><b>Время на вопрос</b><small>Сколько секунд даётся на ответ</small><input class="pretty-number" type="number" min="1" max="1800" value={Math.round(block.answer_time / 1000)} oninput={(e) => block.answer_time = Math.max(1, Number((e.currentTarget as HTMLInputElement).value)) * 1000} /></span></label>
        <label class="setting-card"><span class="setting-icon">★</span><span class="setting-body"><b>Баллы за правильный ответ</b><small>Базовая стоимость вопроса в туре</small><input class="pretty-number" type="number" min="0" max="100000" step="1" bind:value={block.points} /></span></label>
        <label class="setting-card setting-card-wide"><span class="setting-icon">🎨</span><span class="setting-body"><b>Визуальная тема тура</b><small>Эта тема применяется ко всем вопросам и экранам этого тура.</small><div class="theme-select-row"><select class="pretty-number" bind:value={block.theme_id}><option value="">Тема игры по умолчанию</option>{#each availableThemes() as theme (theme.id)}<option value={theme.id}>{theme.name}</option>{/each}</select><button type="button" class="mini-btn theme-picker-btn" onclick={() => openRoundThemePicker(block.id)}>🎨 Выбрать тему</button></div></span></label>
        <label class="setting-card setting-card-wide special-round-card">
          <span class="setting-icon">3+1</span>
          <span class="setting-body">
            <b><input type="checkbox" checked={block.three_plus_one} onchange={(e) => { block.three_plus_one = (e.currentTarget as HTMLInputElement).checked; if (block.three_plus_one) block.blitz = false; syncThreePlusOneGroups(block.id); }} /> Специальный тур «3 + 1»</b>
            <small>Работает только в режимах «По очереди», «По бланкам» и «Классический» на телефонах. В «Кто первый?» и «На скорость» такой тур автоматически пропускается.</small>
            <small>В туре должно быть ровно 3, 6, 9… вопросов. В каждом блоке из трёх вопросов правильные ответы на все три дают дополнительный бонус, равный стоимости одного вопроса. Ошибка обычные баллы не отнимает.</small>
            {#if block.three_plus_one}
              {@const blockQuestions = questionsFor(block.id)}
              <div class="three-plus-one-groups">
                <div class="group-editor-title">Именованные блоки по 3 вопроса</div>
                {#each block.three_plus_one_groups as group, gi (group.id)}
                  <div class="three-plus-one-group">
                    <div class="group-editor-index">{gi + 1}</div>
                    <div class="group-editor-main">
                      <input class="pretty-number" type="text" maxlength="70" bind:value={group.name} aria-label={`Название блока ${gi + 1}`} />
                      <small>Вопросы {gi * 3 + 1}–{Math.min(gi * 3 + 3, blockQuestions.length)}</small>
                    </div>
                  </div>
                {/each}
                {#if blockQuestions.length === 0 || blockQuestions.length % 3 !== 0}
                  <div class="group-editor-warning">⚠ Для 3 + 1 нужно 3, 6, 9… вопросов. Сейчас: {blockQuestions.length}.</div>
                {/if}
              </div>
            {/if}
          </span>
        </label>
        <label class="setting-card setting-card-wide special-round-card blitz-round-card">
          <span class="setting-icon">×2</span>
          <span class="setting-body">
            <b><input type="checkbox" checked={block.blitz} onchange={(e) => { const enabled = (e.currentTarget as HTMLInputElement).checked; block.blitz = enabled; if (enabled) { block.three_plus_one = false; syncThreePlusOneGroups(block.id); } }} /> Специальный тур «×2»</b>
            <small>Работает в режимах «По очереди», «По бланкам» и «Классический» на телефонах. В «Кто первый?» и «На скорость» тур не используется.</small>
            <small>Обычный правильный ответ = стандартная стоимость вопроса. Участник может выбрать «×2»: при правильном ответе получает двойную стоимость, при ошибке теряет стоимость одного вопроса. Без ставки ошибка ничего не отнимает.</small>
            {#if block.blitz}<div class="group-editor-warning">ℹ На одном туре нельзя одновременно включить «3 + 1» и «×2».</div>{/if}
          </span>
        </label>

      </div>
      <label class="wide-field"><b>Подводка к туру</b><textarea class="tour-intro" maxlength="500" bind:value={block.intro_text} placeholder="Необязательный текст перед туром"></textarea></label>
      <div class="media-card"><div><b>🖼 Изображение подводки</b><small>На проекторе используется как крупный фон/иллюстрация тура</small></div>{#if block.intro_image}<div class="media-actions"><span>✓ Добавлено</span><button type="button" class="mini-btn" onclick={async () => { const image = await selectImage(); if (image) block.intro_image = { uuid: image.uuid, fit: "Cover" }; }}>Заменить</button><button type="button" class="mini-btn" onclick={() => block.intro_image = null}>Удалить</button></div>{:else}<button type="button" class="mini-btn" onclick={async () => { const image = await selectImage(); if (image) block.intro_image = { uuid: image.uuid, fit: "Cover" }; }}>Добавить изображение</button>{/if}</div>
      <div class="media-card"><div><b>🎵 Фоновая музыка тура</b><small>{block.background_audio ? mediaName(block.background_audio) : "Не выбрана"}</small></div><div class="media-actions"><button type="button" class="mini-btn" onclick={() => chooseBlockAudio(block, "background_audio")}>{block.background_audio ? "Заменить" : "Выбрать"}</button>{#if block.background_audio}<input aria-label="Громкость фоновой музыки тура" type="range" min="0" max="100" value={Math.round(block.background_audio.volume * 100)} oninput={(e) => block.background_audio.volume = Number((e.currentTarget as HTMLInputElement).value) / 100} /><button type="button" class="mini-btn" onclick={() => block.background_audio = null}>Удалить</button>{/if}</div></div>
      <div class="media-card"><div><b>🎧 Музыка при показе ответов</b><small>{block.answer_audio ? mediaName(block.answer_audio) : "Не выбрана"}</small></div><div class="media-actions"><button type="button" class="mini-btn" onclick={() => chooseBlockAudio(block, "answer_audio")}>{block.answer_audio ? "Заменить" : "Выбрать"}</button>{#if block.answer_audio}<input aria-label="Громкость музыки ответов" type="range" min="0" max="100" value={Math.round(block.answer_audio.volume * 100)} oninput={(e) => block.answer_audio.volume = Number((e.currentTarget as HTMLInputElement).value) / 100} /><button type="button" class="mini-btn" onclick={() => block.answer_audio = null}>Удалить</button>{/if}</div></div>
    </section>
  {/each}
</FloatingModal>
{#each $createData.blocks.filter((item) => item.id === roundThemePickerBlockId) as block (block.id)}
  <ThemePicker bind:visible={roundThemePickerVisible} {block} />
{/each}


<style>
  .settings-description { margin: .25rem 0 .6rem; font-size: .8rem; opacity: .7; line-height: 1.4; }

  .list { display:flex; flex-flow:column; gap:.75rem; min-width:12rem; }
  .toolbar { display:flex; gap:.5rem; flex-wrap:wrap; }
  .tree { overflow:auto; flex:1; min-height:0; border:1px solid var(--surface-light); border-radius:.5rem; padding:.5rem; }
  .branch { margin-bottom:.75rem; }
  .branch-header { display:flex; align-items:center; gap:.4rem; padding:.5rem; background:var(--surface-light); border-radius:.4rem; }
  .round-shuffle { margin-left:auto; }
  .round-shuffle:disabled { opacity:.4; cursor:not-allowed; }
  .toolbar-hint { align-self:center; opacity:.6; font-size:.8rem; }
  .folder { font-size:1.05rem; }
  .block-name { flex:1; min-width:0; background:transparent; border:0; color:var(--text-primary); font-weight:700; padding:.25rem; }
  .block-name:focus { outline:1px solid var(--primary); border-radius:.2rem; }
  .block-name.static { cursor:default; }
  .count { opacity:.65; font-size:.8rem; min-width:1.5rem; text-align:center; }
  .mini { border:0; background:transparent; color:var(--text-hint); cursor:pointer; font-size:1.2rem; }
  .round-settings-button{margin:.35rem 0 .45rem 1.2rem;padding:.5rem .75rem;border:1px solid color-mix(in srgb,var(--primary) 25%,var(--surface-light));border-radius:.55rem;background:var(--surface);color:var(--text-primary);cursor:pointer;font-weight:700}.round-settings-button:hover{border-color:var(--primary)}
  .block-settings { margin:.25rem 0 .35rem 1.2rem; padding:.35rem .5rem; background:rgba(255,255,255,.03); border-radius:.3rem; font-size:.78rem; }
  .block-settings summary { cursor:pointer; color:var(--text-hint); }
  .settings-help{opacity:.65;font-weight:400}.time-input{width:5rem;padding:.3rem;background:var(--app-background);color:var(--text-primary);border:1px solid var(--surface-light);border-radius:.3rem}.tour-intro{width:100%;min-height:3rem;resize:vertical;padding:.4rem;background:var(--app-background);color:var(--text-primary);border:1px solid var(--surface-light);border-radius:.3rem}
  .block-settings label { display:block; margin:.45rem 0; }
  .mini-btn { padding:.35rem .5rem; border:1px solid var(--surface-light); background:transparent; color:var(--text-primary); border-radius:.3rem; cursor:pointer; }
  .audio-setting { display:flex; flex-direction:column; gap:.35rem; margin:.35rem 0 .6rem; }
  .audio-setting input { width:100%; }
  .branch-questions { padding:.4rem 0 .4rem 1rem; border-left:2px solid var(--surface-light); display:flex; flex-direction:column; gap:.4rem; }
  .question-row { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:.25rem; align-items:stretch; }
  .qw { border:2px solid var(--surface); border-radius:.25rem; cursor:pointer; min-width:0; }
  .qw:hover { border-color:var(--surface-lightest); }
  .qw--active, .qw--active:hover { border-color:var(--primary); }
  .question-actions { display:flex; flex-direction:column; justify-content:center; gap:.15rem; }
  .move-btn { width:2rem; min-height:1.65rem; padding:.1rem; border:1px solid var(--surface-light); border-radius:.3rem; background:var(--surface); color:var(--text-primary); cursor:pointer; line-height:1; }
  .move-btn:hover:not(:disabled) { border-color:var(--primary); background:var(--surface-light); }
  .move-btn:disabled { opacity:.25; cursor:not-allowed; }
  .delete-question-btn { width:2rem; min-height:1.65rem; padding:.1rem; border:1px solid var(--surface-light); border-radius:.3rem; background:var(--surface); color:var(--text-primary); cursor:pointer; line-height:1; }
  .delete-question-btn:hover { border-color:#d44; background:color-mix(in srgb,#d44 14%,var(--surface)); }
  .add-question { padding:.55rem; border:1px dashed var(--surface-light); background:transparent; color:var(--text-primary); border-radius:.3rem; cursor:pointer; }
  .add-question:disabled { opacity:.4; cursor:not-allowed; }
  .branch--unassigned { opacity:.9; }
  @media screen and (max-width:64rem) { .list { width:auto; } .tree { display:flex; gap:.75rem; overflow-x:auto; overflow-y:hidden; } .branch { min-width:13rem; } .branch-questions { border-left:0; padding-left:0; } }
  .round-badge{font-size:.68rem;font-weight:900;padding:.22rem .45rem;border-radius:.45rem;background:var(--primary);color:#fff;white-space:nowrap}.special-round-card{grid-column:1/-1}.special-round-card input{margin-right:.35rem}.round-modal{width:min(760px,88vw);display:flex;flex-direction:column;gap:1rem}.round-modal-head{display:flex;justify-content:space-between;gap:1rem;align-items:center;padding:1rem 1.1rem;border-radius:1rem;background:linear-gradient(135deg,color-mix(in srgb,var(--primary) 14%,var(--surface)),var(--surface));border:1px solid color-mix(in srgb,var(--primary) 18%,transparent)}.round-modal-head h2{margin:.2rem 0}.round-modal-head p{margin:0;opacity:.68}.round-kicker{font-size:.7rem;letter-spacing:.12em;font-weight:800;opacity:.65}.round-gear{width:3rem;height:3rem;display:grid;place-items:center;border-radius:.9rem;background:var(--primary);color:white;font-size:1.4rem}.round-settings-grid{display:grid;grid-template-columns:1fr 1fr;gap:.75rem}.setting-card,.media-card,.wide-field{border:1px solid var(--surface-light);border-radius:.85rem;background:var(--surface);padding:.9rem}.setting-card{display:flex;gap:.75rem;align-items:flex-start}.setting-icon{width:2.5rem;height:2.5rem;display:grid;place-items:center;border-radius:.7rem;background:var(--surface-light);font-size:1.15rem}.setting-body{flex:1;display:flex;flex-direction:column;gap:.35rem}.setting-body small,.media-card small{display:block;opacity:.62;margin-top:.15rem}.pretty-number{width:100%;box-sizing:border-box;padding:.7rem;border:1px solid var(--surface-light);border-radius:.6rem;background:var(--app-background);color:var(--text-primary);font-size:1.1rem;font-weight:750}.wide-field{display:flex!important;flex-direction:column;gap:.45rem;margin:0!important}.media-card{display:flex;justify-content:space-between;align-items:center;gap:.75rem}.media-actions{display:flex;align-items:center;gap:.45rem;flex-wrap:wrap}.media-actions input[type=range]{width:130px}@media(max-width:700px){.round-settings-grid{grid-template-columns:1fr}.media-card{align-items:flex-start;flex-direction:column}}

  .theme-select-row{display:flex;gap:.5rem;align-items:center}.theme-select-row .pretty-number{flex:1}.theme-picker-btn{white-space:nowrap}
  .three-plus-one-groups{margin-top:.7rem;padding:.8rem;border-radius:.8rem;background:var(--surface-light);display:grid;gap:.5rem}.group-editor-title{font-weight:800;font-size:.82rem;margin-bottom:.15rem}.three-plus-one-group{display:grid;grid-template-columns:2rem 1fr;gap:.55rem;align-items:center;padding:.5rem;border-radius:.7rem;background:var(--surface)}.group-editor-index{width:2rem;height:2rem;border-radius:.6rem;display:grid;place-items:center;background:var(--primary);color:#fff;font-weight:800}.group-editor-main{display:grid;gap:.2rem}.group-editor-main small{opacity:.6}.group-editor-warning{padding:.55rem .7rem;border-radius:.6rem;background:color-mix(in srgb,#f59e0b 15%,var(--surface));font-size:.8rem}
</style>
