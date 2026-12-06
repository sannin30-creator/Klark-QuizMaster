<script lang="ts">
  import { NameFiltering, nameFilterText } from "$api/models";
  import * as constants from "$lib/constants";

  import { createData } from "$stores/createStore";
  import FloatingModal from "../FloatingModal.svelte";
  import HelpTooltip from "./HelpTooltip.svelte";
  import { APP_VERSION } from "$lib/constants";
  import { mediaStore, selectMedia } from "$stores/mediaStore";
  import { imageStore, selectImage } from "$stores/imageStore";
  import { saveHostScriptDoc } from "$lib/utils/hostScript";
  import GameThemePicker from "./GameThemePicker.svelte";
  import { builtInThemes } from "$lib/visualTheme";

  interface Props {
    visible: boolean;
  }

  let { visible = $bindable() }: Props = $props();
  let gameThemePickerVisible = $state(false);
  const defaultClassic = builtInThemes()[0];
  async function chooseNoTourAudio(field: "background_audio" | "answer_audio") {
    const media = await selectMedia("audio");
    if (!media) return;
    $createData.no_block_settings[field] = { uuid: media.uuid, volume: 0.5 };
  }

  async function chooseGameAudio() {
    const media = await selectMedia("audio");
    if (!media) return;
    $createData.game_audio = { uuid: media.uuid, volume: 0.5 };
  }

  function noTourMediaName(ref: { uuid: string } | null) {
    return ref ? ($mediaStore.find((m) => m.uuid === ref.uuid)?.name ?? "") : "";
  }

  // v1.6: limits of participants (1..10, default 5) and of questions (1..70, default 50). Typing outside the range is
  // corrected as soon as the field loses focus; the number of questions cannot be set below the number already created.
  function clampWhole(value: unknown, min: number, max: number, fallback: number): number {
    const n = Math.round(Number(value));
    return Math.min(max, Math.max(min, Number.isFinite(n) && value !== null && value !== "" ? n : fallback));
  }

  function normalizeMaxPlayers() {
    $createData.max_players = clampWhole($createData.max_players, constants.MIN_MAX_PLAYERS, constants.MAX_MAX_PLAYERS, constants.DEFAULT_MAX_PLAYERS);
  }

  function normalizeMaxQuestions() {
    $createData.max_questions = clampWhole(
      $createData.max_questions,
      Math.max(constants.MIN_MAX_QUESTIONS, $createData.questions.length),
      constants.MAX_QUESTIONS,
      constants.DEFAULT_MAX_QUESTIONS
    );
  }

  function exportHostScript() {
    saveHostScriptDoc($createData, $imageStore, $mediaStore);
  }

  async function chooseStartSlideImage() {
    const image = await selectImage();
    if (!image) return;
    $createData.start_slide_image = { uuid: image.uuid, fit: "Cover" };
  }

</script>

<FloatingModal bind:visible>
  <div class="section">
    <div class="section__values">
      <label class="field" data-tour="settings-name">
        <span class="field__name">Название <HelpTooltip id="quiz-name" text="Название вашей викторины. Оно будет видно ведущему и участникам перед началом игры." /></span>
        <p class="field__desc">
          Введите название викторины <span class="optional">Необязательно</span>
        </p>
        <input
          class="input"
          type="text"
          bind:value={$createData.name}
          maxlength={constants.MAX_TITLE_LENGTH}
        />
      </label>
      <label class="field">
        <span class="field__name">Описание <HelpTooltip id="quiz-description" text="Краткое описание викторины. Поле необязательное и помогает понять, о чём игра." /></span>
        <p class="field__desc">
          Описание викторины <span class="optional">Необязательно</span>
        </p>
        <textarea
          class="input input--desc"
          name=""
          id=""
          cols="40"
          rows="2"
          bind:value={$createData.text}
          maxlength={constants.MAX_DESCRIPTION_LENGTH}></textarea>
      </label>
      <div class="field setting-card-wide visual-theme-game-setting" data-tour="settings-theme">
        <span class="field__name">🎨 Визуальная тема викторины <HelpTooltip id="game-visual-theme" text="Это тема только для общих экранов всей викторины: вступления, паузы, финала и итоговой таблицы. Настройки темы конкретного тура находятся отдельно в настройках этого тура." /></span>
        <p class="field__desc">Тема для экранов, которые не относятся к отдельному туру.</p>
        <div class="game-theme-row">
          <strong>{$createData.themes.find((theme) => theme.id === $createData.default_theme_id)?.name ?? defaultClassic.name}</strong>
          <button class="btn" type="button" onclick={() => gameThemePickerVisible = true}>🎨 Выбрать тему</button>
        </div>
        <p class="game-theme-hint">Если для тура тема не выбрана, он автоматически использует эту тему. Если тема викторины не выбиралась, используется базовая тема «Классическая».</p>
      </div>
      <div class="field organizer-comments-field">
        <span class="field__name">Комментарии для организаторов <HelpTooltip id="organizer-comments" text="Заметки автора пака для ведущего и оператора: рекомендации по проведению, особенности туров, комментарии к ответам и другие пожелания." /></span>
        <p class="field__desc">Можно оставить рекомендации тем, кто будет проводить эту игру. Они появятся оператору после загрузки пака.</p>
        <label class="switch-line"><input type="checkbox" bind:checked={$createData.organizer_comments_enabled} /> Включить комментарии для организаторов</label>
        {#if $createData.organizer_comments_enabled}
          <textarea class="input input--desc organizer-comments-input" rows="7" maxlength="5000" bind:value={$createData.organizer_comments} placeholder="Например: в 2-м туре после вопросов 4 и 7 обязательно прочитайте комментарии к правильным ответам; перед началом 3-го тура расскажите небольшую подводку..."></textarea>
        {/if}
      </div>
    </div>
  </div>

  <div class="section">
    <div class="section__values">
      <div class="field" data-tour="settings-start">
        <span class="field__name">Стартовый экран <HelpTooltip id="start-slide" text="Первый экран перед началом вопросов. Можно оставить автоматически сформированное описание или написать собственную подводку ведущего." /></span>
        <p class="field__desc">Показывать стартовый экран перед викториной</p>
        <div><input type="checkbox" bind:checked={$createData.start_slide_enabled} /> Показывать стартовый экран</div>
        <textarea class="input input--desc" rows="4" maxlength="1000" bind:value={$createData.start_slide_text} placeholder="Например: Сегодня играем в три тура. Удачи всем участникам!"></textarea>
        <div class="start-image-box">
          <div><b>Изображение стартового экрана</b><p class="field__desc">На проекторе изображение займёт весь экран как фон. Текст и сведения об игре будут показаны поверх него.</p></div>
          {#if $createData.start_slide_image}
            <div class="start-image-actions"><span>✓ Изображение добавлено</span><button type="button" class="btn" onclick={chooseStartSlideImage}>Заменить</button><button type="button" class="btn" onclick={() => $createData.start_slide_image = null}>Удалить</button></div>
          {:else}
            <button type="button" class="btn" onclick={chooseStartSlideImage}>🖼 Добавить изображение</button>
          {/if}
        </div>
      </div>
    </div>
  </div>

  <div class="section">
    <div class="section__values">
      <label class="field">
        <span class="field__name">Фоновая музыка <HelpTooltip id="game-audio" text="Музыка самой игры. Она звучит в начале игры, пока показаны титульный слайд и правила, и в конце игры, пока показаны итоговые результаты. Во время туров играет музыка туров." /></span>
        <p class="field__desc">Играет в начале игры (титульный слайд и правила) и в конце (итоговые результаты) <span class="optional">Необязательно</span></p>
      </label>
      <div class="field" data-tour="settings-music">
        <button class="btn" type="button" onclick={chooseGameAudio}>🎵 Выбрать музыку</button>
        {#if $createData.game_audio}
          <p class="field__desc">{noTourMediaName($createData.game_audio)}</p>
          <input type="range" min="0" max="100" value={Math.round($createData.game_audio.volume * 100)} oninput={(e) => $createData.game_audio!.volume = Number((e.currentTarget as HTMLInputElement).value) / 100} />
          <button class="btn" type="button" onclick={() => $createData.game_audio = null}>Удалить музыку</button>
        {/if}
      </div>
    </div>
  </div>

  {#if $createData.blocks.length === 0}
    <div class="section no-tour-settings">
      <div class="section__values">
        <label class="field">
          <span class="field__name">Вопросы без тура <HelpTooltip id="no-tour-settings" text="Если в викторине нет именованных туров, вопросы остаются без отдельного тура. Настройки времени и баллов в редакторе вопроса не задаются: при наличии тура они берутся из настроек тура." /></span>
          <p class="field__desc">Общие настройки для викторины без туров</p>
        </label>
        <label class="field"><span class="field__name">Фоновая музыка</span><button class="btn" type="button" onclick={() => chooseNoTourAudio("background_audio")}>🎵 Выбрать музыку</button>{#if $createData.no_block_settings.background_audio}<p class="field__desc">{noTourMediaName($createData.no_block_settings.background_audio)}</p><input type="range" min="0" max="100" value={Math.round($createData.no_block_settings.background_audio.volume * 100)} oninput={(e) => $createData.no_block_settings.background_audio!.volume = Number((e.currentTarget as HTMLInputElement).value) / 100} /><button class="btn" type="button" onclick={() => $createData.no_block_settings.background_audio = null}>Удалить музыку</button>{/if}</label>
        <label class="field"><span class="field__name">Музыка при показе ответов</span><button class="btn" type="button" onclick={() => chooseNoTourAudio("answer_audio")}>🎧 Выбрать музыку</button>{#if $createData.no_block_settings.answer_audio}<p class="field__desc">{noTourMediaName($createData.no_block_settings.answer_audio)}</p><input type="range" min="0" max="100" value={Math.round($createData.no_block_settings.answer_audio.volume * 100)} oninput={(e) => $createData.no_block_settings.answer_audio!.volume = Number((e.currentTarget as HTMLInputElement).value) / 100} /><button class="btn" type="button" onclick={() => $createData.no_block_settings.answer_audio = null}>Удалить музыку</button>{/if}</label>
        <p class="field__desc no-tour-note">В викторине без туров нет промежуточных результатов и отдельных экранов завершения тура. Если позже добавить тур, эти функции становятся доступны и проверяются автоматически.</p>
      </div>
    </div>
  {/if}

  <div class="section">
    <div class="section__values">
      <label class="field" data-tour="settings-limits">
        <span class="field__name">Максимум игроков <HelpTooltip id="max-players" text={`Максимальное количество участников, которые смогут одновременно подключиться к этой викторине. От ${constants.MIN_MAX_PLAYERS} до ${constants.MAX_MAX_PLAYERS}, по умолчанию ${constants.DEFAULT_MAX_PLAYERS}.`} /></span>
        <p class="field__desc">
          Максимальное количество участников (от {constants.MIN_MAX_PLAYERS} до {constants.MAX_MAX_PLAYERS}, по умолчанию {constants.DEFAULT_MAX_PLAYERS})
        </p>
        <input
          class="input"
          type="number"
          step="1"
          bind:value={$createData.max_players}
          onchange={normalizeMaxPlayers}
          min={constants.MIN_MAX_PLAYERS}
          max={constants.MAX_MAX_PLAYERS}
        />
      </label>
      <label class="field">
        <span class="field__name">Максимум вопросов <HelpTooltip id="max-questions" text={`Сколько вопросов можно добавить в эту викторину. Не больше ${constants.MAX_QUESTIONS}, по умолчанию ${constants.DEFAULT_MAX_QUESTIONS}. Меньше, чем уже создано вопросов, поставить нельзя.`} /></span>
        <p class="field__desc">
          Максимальное количество вопросов (не больше {constants.MAX_QUESTIONS}, по умолчанию {constants.DEFAULT_MAX_QUESTIONS}). Сейчас создано: {$createData.questions.length}
        </p>
        <input
          class="input"
          type="number"
          step="1"
          bind:value={$createData.max_questions}
          onchange={normalizeMaxQuestions}
          min={Math.max(constants.MIN_MAX_QUESTIONS, $createData.questions.length)}
          max={constants.MAX_QUESTIONS}
        />
      </label>
      <label class="field">
        <span class="field__name">Фильтрация имён <HelpTooltip id="name-filtering" text="Фильтрует нежелательные имена участников. Для публичных мероприятий обычно удобно оставить среднюю или высокую фильтрацию." /></span>
        <p class="field__desc">
          Фильтрация нежелательных имён. Для публичных мероприятий рекомендуется использовать уровень <b>Средняя</b> или <b>Высокая</b>.
          Категорически запрещённые мат, интимная лексика, оскорбления/дискриминационные слова и названия наркотиков/насилия дополнительно проверяются отдельным жёстким списком с учётом производных и простых обходов.
        </p>
        <p class="field__desc filtering-note">
          <b>Пограничные каламбуры</b> вроде «Ебису», «Хулио Иглесиас», «Около Птицы» или «Sofa King Good» автоматически не блокируются: решение об уместности остаётся за ведущим.
        </p>
        <select bind:value={$createData.filtering} class="input">
          {#each Object.values(NameFiltering) as value (value)}
            <option {value}>{({ None: "Без фильтрации", Low: "Низкая", Medium: "Средняя", High: "Высокая" } as Record<string, string>)[value]}: {nameFilterText[value]}</option>
          {/each}
        </select>
      </label>
    </div>
  </div>

<div class="version-info">Версия Klark.QuizMaster: <b>{APP_VERSION}</b>. В экспортируемом файле будут записаны версия создания и минимальная требуемая версия программы.</div>

</FloatingModal>

<GameThemePicker bind:visible={gameThemePickerVisible} />

<style>
  .optional {
    color: var(--text-hint);
    margin-left: 0.5rem;
  }

  textarea { resize: vertical; }
  .no-tour-settings{border-top:1px solid var(--surface-light)}
  .no-tour-note{padding:.7rem;background:var(--surface-light);border-radius:.5rem}
  .visual-theme-game-setting{grid-column:1/-1}.game-theme-row{display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap}.game-theme-hint{margin:.55rem 0 0;opacity:.68;line-height:1.4}.organizer-comments-field{grid-column:1/-1}.organizer-comments-input{margin-top:.55rem;min-height:9rem}
  .filtering-note{margin-top:.45rem}.version-info{font-size:.8rem;opacity:.65;text-align:right}.start-image-box{margin-top:.8rem;padding:.9rem;border:1px solid var(--surface-light);border-radius:.65rem;background:var(--surface-light)}.start-image-box p{margin:.3rem 0 .7rem}.start-image-actions{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
</style>
