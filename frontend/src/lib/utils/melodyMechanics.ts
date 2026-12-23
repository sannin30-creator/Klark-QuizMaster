// v1.15: the mechanics (types of rounds) of the game "Угадай мелодию". Every mechanic describes its own settings and the fields
// of its questions. The editor form and the checks of the pack are built from these descriptions, so a new mechanic is added here.

export type MechanicId = "categories" | "missing_word" | "marathon" | "artist" | "notes_bet" | "reverse" | "classic";
export type FieldKind = "text" | "textarea" | "number" | "bool" | "audio" | "midi" | "image";
export type FieldValue = string | number | boolean | null;
/** main = the most important, answer = what is shown after the answer, extra = optional. */
export type FieldSection = "main" | "answer" | "extra";

export interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  section: FieldSection;
  required?: boolean;
  help?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  /** The value of a new question (number/bool/text); media and images start empty. */
  def?: string | number | boolean;
  /** The field is shown only while another yes/no field of the question has this value. */
  showIf?: { key: string; value: boolean };
}

export interface MechanicDef {
  id: MechanicId;
  title: string;
  icon: string;
  summary: string;
  /** The rules in a few words: for the author (the projector shows the full rules of the round to the players). */
  rules: string;
  /** Old packs only: the mechanic is not offered for a new round. */
  legacy?: boolean;
  /** When set, the questions of the round are split into groups (categories, sets of players). */
  groupLabel?: string;
  groupLabelPlural?: string;
  itemLabel: string;
  itemLabelPlural: string;
  roundFields: FieldDef[];
  itemFields: FieldDef[];
  /** The caption of a question in the list. */
  itemTitle: (fields: Record<string, FieldValue>) => string;
  /** The value of the field "price" for the n-th question of a category (0-based). */
  autoPrice?: (index: number) => number;
}

const str = (fields: Record<string, FieldValue>, key: string) => (typeof fields[key] === "string" ? (fields[key] as string).trim() : "");

function songTitle(fields: Record<string, FieldValue>): string {
  const artist = str(fields, "answer_artist");
  const title = str(fields, "answer_title");
  if (artist && title) return `${artist} — ${title}`;
  return title || artist || "";
}

const comment: FieldDef = { key: "comment", label: "Заметка для ведущего", kind: "textarea", section: "extra", maxLength: 1500, help: "Краткая информация о песне. Её увидит только ведущий, игроки нет." };
const revealTime: FieldDef = { key: "reveal_time", label: "Сколько секунд показывать правильный ответ", kind: "number", section: "answer", min: 3, max: 60, def: 10 };
/** With "play the music of the answer to the end" the answer stays on the screen as long as the music plays, so the time is not asked. */
const revealTimeUnlessFull: FieldDef = { ...revealTime, showIf: { key: "answer_full", value: false } };
const NOT_FULL = { showIf: { key: "full_song", value: false } } as const;
const fullSong: FieldDef = { key: "full_song", label: "Играть мелодию целиком", kind: "bool", section: "main", def: false, help: "Включите, если фрагмент уже подготовлен и обрезан: время на вопрос будет равно длине записи, время из настроек тура не учитывается. Выключите, чтобы задать, с какой секунды и сколько секунд играть." };
const clipField = (label: string, def = 20, min = 3): FieldDef => ({ key: "clip_seconds", label, kind: "number", section: "main", min, max: 120, def, ...NOT_FULL });
const startField: FieldDef = { key: "start_seconds", label: "С какой секунды начинать мелодию", kind: "number", section: "main", min: 0, max: 600, def: 0, ...NOT_FULL };
/** The same choice for the music of the correct answer. */
const answerPlay: FieldDef[] = [
  { key: "answer_full", label: "Играть музыку ответа целиком", kind: "bool", section: "answer", def: true },
  { key: "answer_start", label: "С какой секунды начинать музыку ответа", kind: "number", section: "answer", min: 0, max: 600, def: 0, showIf: { key: "answer_full", value: false } },
  { key: "answer_clip", label: "Сколько секунд играть музыку ответа (0 = до конца)", kind: "number", section: "answer", min: 0, max: 600, def: 0, showIf: { key: "answer_full", value: false } }
];
const points = (def = 100): FieldDef => ({ key: "points", label: "Баллы за правильный ответ", kind: "number", min: 1, max: 10000, def, section: "main" });
const answerTime: FieldDef = { key: "answer_time", label: "Время на ответ, секунд", kind: "number", min: 3, max: 120, def: 15, section: "main" };

export const MECHANICS: MechanicDef[] = [
  {
    id: "categories",
    title: "Музыкальные категории",
    icon: "🎼",
    summary: "Как в «Своей игре»: таблица тем, в каждой несколько нот с ценой. Игроки выбирают ноту, звучит мелодия, кто первый нажал, тот отвечает.",
    rules: "Команда выбирает категорию и цену. Мелодия звучит заданное время. Первый нажавший называет исполнителя и песню. Верный ответ приносит цену вопроса.",
    groupLabel: "Категория",
    groupLabelPlural: "Категории",
    itemLabel: "Мелодия",
    itemLabelPlural: "Мелодии",
    roundFields: [
      { key: "answer_time", label: "Время на ответ, секунд", kind: "number", min: 3, max: 120, def: 20, section: "main" },
      { key: "wrong_penalty", label: "Снимать баллы за неверный ответ", kind: "bool", def: false, section: "main", help: "Если включено, за ошибку снимается цена вопроса." }
    ],
    itemFields: [
      { key: "audio", label: "Мелодия", kind: "audio", section: "main", required: true },
      { key: "image", label: "Картинка к вопросу", kind: "image", section: "main" },
      { key: "price", label: "Цена вопроса (баллы)", kind: "number", section: "main", required: true, min: 1, max: 10000, def: 100 },
      fullSong,
      clipField("Сколько секунд звучит мелодия"),
      startField,
      { key: "answer_artist", label: "Исполнитель", kind: "text", section: "answer", required: true, maxLength: 100 },
      { key: "answer_title", label: "Название песни", kind: "text", section: "answer", required: true, maxLength: 100 },
      { key: "lyrics", label: "Несколько строк текста для подпевания", kind: "textarea", section: "answer", maxLength: 600, help: "Ведущий и игроки смогут напеть мелодию по этим строкам." },
      { key: "answer_image", label: "Картинка к правильному ответу", kind: "image", section: "answer" },
      { key: "answer_audio", label: "Музыка к правильному ответу", kind: "audio", section: "answer", help: "Необязательно: сыграет при показе ответа, например полная версия песни." },
      ...answerPlay,
      revealTimeUnlessFull,
      comment
    ],
    itemTitle: (fields) => songTitle(fields),
    autoPrice: (index) => 100 * (index + 1)
  },
  {
    id: "missing_word",
    title: "Недостающее слово",
    icon: "✍️",
    summary: "Играет песня, в тексте на экране пропущено слово. Игроки должны назвать его. Под пропуском можно показать прочерки по числу букв.",
    rules: "Звучит песня, на экране строки текста с пропуском. Первый нажавший называет недостающее слово. Верный ответ приносит баллы, которые заданы в настройках тура.",
    itemLabel: "Вопрос",
    itemLabelPlural: "Вопросы",
    roundFields: [points(), answerTime, { key: "listen_seconds", label: "Сколько секунд даётся на вопрос", kind: "number", min: 10, max: 180, def: 45, section: "main" }],
    itemFields: [
      { key: "audio", label: "Мелодия", kind: "audio", section: "main", required: true },
      { key: "text", label: "Текст песни с пропуском", kind: "textarea", section: "main", required: true, maxLength: 500, placeholder: "Ой, мороз, мороз, не морозь ___", help: "На месте пропущенного слова поставьте три подчёркивания: ___" },
      { key: "answer_word", label: "Пропущенное слово", kind: "text", section: "main", required: true, maxLength: 60 },
      { key: "show_blanks", label: "Показывать прочерки по числу букв (как в «Поле чудес»)", kind: "bool", section: "main", def: true },
      { key: "full_song", label: "Играть песню до конца (время на вопрос = длина песни)", kind: "bool", section: "main", def: false },
      { key: "full_text", label: "Правильный текст целиком", kind: "textarea", section: "answer", maxLength: 800 },
      { key: "answer_image", label: "Картинка к правильному ответу", kind: "image", section: "answer" },
      { key: "full_audio", label: "Полная версия мелодии для показа ответа", kind: "audio", section: "answer" },
      ...answerPlay,
      { key: "blink_reveal", label: "Слово появляется мигая через 3 секунды, потом загорается целиком", kind: "bool", section: "answer", def: true },
      revealTimeUnlessFull,
      comment
    ],
    itemTitle: (fields) => str(fields, "text").replace(/\s+/g, " ").slice(0, 60) || str(fields, "answer_word")
  },
  {
    id: "marathon",
    title: "Музыкальный марафон",
    icon: "⏱️",
    summary: "У каждого игрока своя минута и свой набор песен. Играет мелодия, игрок узнал, нажал стоп, таймер остановился, он отвечает, и игра идёт дальше до конца времени.",
    rules: "Игрок получает время и свой набор мелодий. Узнав песню, он останавливает игру и отвечает, пока таймер стоит. Побеждает тот, кто угадал больше всех песен.",
    groupLabel: "Набор для игрока",
    groupLabelPlural: "Наборы для игроков",
    itemLabel: "Мелодия",
    itemLabelPlural: "Мелодии",
    roundFields: [
      { key: "time_seconds", label: "Время каждому игроку, секунд", kind: "number", min: 15, max: 600, def: 60, section: "main" },
      { key: "points", label: "Баллы за каждую угаданную песню", kind: "number", min: 1, max: 10000, def: 100, section: "main" }
    ],
    itemFields: [
      { key: "audio", label: "Мелодия", kind: "audio", section: "main", required: true },
      { key: "answer_title", label: "Название песни", kind: "text", section: "main", required: true, maxLength: 100 },
      { key: "answer_artist", label: "Исполнитель", kind: "text", section: "main", maxLength: 100 },
      fullSong,
      startField,
      { key: "extra_answers", label: "Другие принимаемые ответы (через «;»)", kind: "text", section: "extra", maxLength: 300 },
      comment
    ],
    itemTitle: (fields) => songTitle(fields)
  },
  {
    id: "artist",
    title: "Кто исполняет?",
    icon: "🎤",
    summary: "Играет мелодия, игроки должны назвать исполнителя. После ответа показываются исполнитель, название песни и картинка.",
    rules: "Звучит мелодия. Первый нажавший называет исполнителя. Верный ответ приносит баллы, которые заданы в настройках тура.",
    itemLabel: "Мелодия",
    itemLabelPlural: "Мелодии",
    roundFields: [points(), answerTime],
    itemFields: [
      { key: "audio", label: "Мелодия или видеоклип", kind: "audio", section: "main", required: true, help: "Можно загрузить MP4 или WebM: на втором экране пойдёт клип, а внизу появится подсказка, если она есть." },
      { key: "hint_text", label: "Подсказка на экране", kind: "text", section: "main", maxLength: 150, help: "Например, название песни или краткая информация о ней." },
      fullSong,
      clipField("Сколько секунд звучит мелодия (0 = до конца)", 20, 0),
      startField,
      { key: "answer_artist", label: "Исполнитель", kind: "text", section: "answer", required: true, maxLength: 100 },
      { key: "answer_title", label: "Название песни", kind: "text", section: "answer", maxLength: 100 },
      { key: "answer_image", label: "Изображение исполнителя", kind: "image", section: "answer" },
      { key: "answer_audio", label: "Другой фрагмент песни для показа ответа", kind: "audio", section: "answer" },
      ...answerPlay,
      revealTimeUnlessFull,
      comment
    ],
    itemTitle: (fields) => songTitle(fields)
  },
  {
    id: "notes_bet",
    title: "Угадай с N нот",
    icon: "🎹",
    summary: "Ведущий читает, о чём песня. Игроки ставят, за сколько нот узнают её. Программа играет пианино ровно столько нот, сколько указано в ставке.",
    rules: "Ведущий читает, о чём песня, игроки делают ставки. Первым отвечает тот, кто поставил меньше всех нот. Ошибся, играется больше нот для следующей ставки.",
    itemLabel: "Мелодия",
    itemLabelPlural: "Мелодии",
    roundFields: [
      points(),
      { key: "min_notes", label: "Наименьшая ставка (нот)", kind: "number", min: 1, max: 50, def: 1, section: "main" },
      { key: "max_notes", label: "Наибольшая ставка (нот)", kind: "number", min: 1, max: 100, def: 20, section: "main" },
      { key: "merge_ties", label: "Не считать связанные ноты (лиги) отдельными", kind: "bool", def: true, section: "main", help: "Одна долгая нота, разбитая в MIDI на несколько одинаковых подряд, считается за одну. Выключите, если в мелодии есть повторяющиеся ноты без паузы между ними." },
      answerTime
    ],
    itemFields: [
      { key: "midi", label: "MIDI-файл с одной партией", kind: "midi", section: "main", required: true, help: "Программа сама сыграет нужное число нот звуком пианино. Считаются только звучащие ноты: паузы (в том числе очень тихие и нулевой длины «ноты-паузы») не учитываются." },
      { key: "about_text", label: "О чём песня (прочитает ведущий)", kind: "textarea", section: "main", required: true, maxLength: 400 },
      { key: "answer_title", label: "Название песни", kind: "text", section: "answer", required: true, maxLength: 100 },
      { key: "answer_artist", label: "Исполнитель", kind: "text", section: "answer", required: true, maxLength: 100 },
      { key: "answer_audio", label: "Оригинал песни (mp3) для показа ответа", kind: "audio", section: "answer" },
      ...answerPlay,
      { key: "answer_image", label: "Изображение для показа ответа", kind: "image", section: "answer" },
      revealTimeUnlessFull,
      comment
    ],
    itemTitle: (fields) => songTitle(fields) || str(fields, "about_text").slice(0, 60)
  },
  {
    id: "reverse",
    title: "Песня наоборот",
    icon: "⏪",
    summary: "Фрагмент песни звучит задом наперёд. Кто первым узнает, что за песня зашифрована, получает баллы. Потом фрагмент звучит как нужно.",
    rules: "Звучит запись, прокрученная наоборот. Первый нажавший называет песню. Верный ответ приносит баллы, которые заданы в настройках тура. После ответа фрагмент звучит как есть.",
    itemLabel: "Фрагмент",
    itemLabelPlural: "Фрагменты",
    roundFields: [points(), answerTime, { key: "listen_seconds", label: "Сколько секунд даётся на вопрос", kind: "number", min: 5, max: 120, def: 30, section: "main", help: "Короткий фрагмент повторяется, пока не истечёт время." }],
    itemFields: [
      { key: "audio", label: "Фрагмент песни (программа сама прокрутит его наоборот)", kind: "audio", section: "main", required: true, help: "Загрузите обычную запись, а не уже перевёрнутую: наоборот она будет играть только во время вопроса." },
      { key: "hint_text", label: "Подсказка на экране", kind: "text", section: "main", maxLength: 150, help: "Необязательно: например, жанр, эпоха или фильм." },
      { key: "answer_title", label: "Название песни", kind: "text", section: "answer", required: true, maxLength: 100 },
      { key: "answer_artist", label: "Исполнитель", kind: "text", section: "answer", maxLength: 100 },
      { key: "answer_image", label: "Изображение для показа ответа", kind: "image", section: "answer" },
      { key: "answer_audio", label: "Другая версия для показа ответа", kind: "audio", section: "answer", help: "Необязательно. Если не задана, после ответа сыграет тот же фрагмент, но в нормальном направлении." },
      ...answerPlay,
      revealTimeUnlessFull,
      comment
    ],
    itemTitle: (fields) => songTitle(fields)
  },
  {
    id: "classic",
    title: "Классика (угадай песню)",
    icon: "🎵",
    legacy: true,
    summary: "Режим старых паков: играет мелодия, нужно назвать песню. Подсказки открываются по буквам.",
    rules: "Звучит мелодия, команды называют песню. Чем быстрее верный ответ, тем больше баллов.",
    itemLabel: "Мелодия",
    itemLabelPlural: "Мелодии",
    roundFields: [
      { key: "guess_time", label: "Время на одну мелодию, секунд", kind: "number", min: 10, max: 120, def: 30, section: "main" },
      { key: "reveal_time", label: "Сколько секунд показывать ответ", kind: "number", min: 3, max: 60, def: 10, section: "main" },
      { key: "rounds", label: "Сколько мелодий сыграть", kind: "number", min: 1, max: 100, def: 10, section: "main" },
      { key: "base_points", label: "Базовые баллы", kind: "number", min: 1, max: 10, def: 1, section: "main" },
      { key: "artist_hint", label: "Показывать исполнителя сразу", kind: "bool", def: false, section: "main" },
      { key: "letter_hints", label: "Открывать буквы названия", kind: "bool", def: true, section: "main" },
      { key: "letter_random", label: "Буквы в случайном порядке", kind: "bool", def: false, section: "main" },
      { key: "speed_bonus", label: "Бонус за скорость", kind: "bool", def: true, section: "main" },
      { key: "streak_bonus", label: "Бонус за серию", kind: "bool", def: true, section: "main" }
    ],
    itemFields: [
      { key: "audio", label: "Мелодия или видеоклип", kind: "audio", section: "main", required: true, help: "Можно загрузить MP4 или WebM: на втором экране пойдёт клип, а внизу появится подсказка, если она есть." },
      { key: "answer_title", label: "Название песни", kind: "text", section: "main", required: true, maxLength: 100 },
      { key: "answer_artist", label: "Исполнитель", kind: "text", section: "main", maxLength: 100 },
      { key: "year", label: "Год", kind: "text", section: "extra", maxLength: 20 },
      { key: "hint_text", label: "Подсказка", kind: "text", section: "extra", maxLength: 150 },
      { key: "extra_answers", label: "Другие принимаемые ответы (через «;»)", kind: "text", section: "extra", maxLength: 300 },
      { ...fullSong, section: "extra" },
      { ...clipField("Сколько секунд звучит (0 = весь тур)", 0, 0), section: "extra" },
      { ...startField, section: "extra" },
      { key: "cover", label: "Обложка", kind: "image", section: "extra" }
    ],
    itemTitle: (fields) => songTitle(fields)
  }
];

// A short note about the song that the host reads after the answer; it is also shown on the screen with the answer.
const commentField: FieldDef = { key: "comment", label: "Комментарий к правильному ответу", kind: "textarea", section: "answer", maxLength: 400, help: "Познавательная справка о песне: появится на экране вместе с ответом, а в сценарии ведущего будет напечатана." };
for (const mechanic of MECHANICS) if (!mechanic.itemFields.some((field) => field.key === "comment")) mechanic.itemFields.push(commentField);

export function getMechanic(id: string): MechanicDef {
  return MECHANICS.find((mechanic) => mechanic.id === id) ?? MECHANICS[MECHANICS.length - 1];
}

/** The mechanics a new round can be made of. */
export function selectableMechanics(): MechanicDef[] {
  return MECHANICS.filter((mechanic) => !mechanic.legacy);
}

export function defaultFields(defs: FieldDef[]): Record<string, FieldValue> {
  const result: Record<string, FieldValue> = {};
  for (const def of defs) {
    if (def.kind === "audio" || def.kind === "midi" || def.kind === "image") result[def.key] = null;
    else if (def.kind === "bool") result[def.key] = typeof def.def === "boolean" ? def.def : false;
    else if (def.kind === "number") result[def.key] = typeof def.def === "number" ? def.def : (def.min ?? 0);
    else result[def.key] = typeof def.def === "string" ? def.def : "";
  }
  return result;
}

export const SECTION_TITLES: Record<FieldSection, string> = {
  main: "1. Главное",
  answer: "2. Правильный ответ",
  extra: "3. Дополнительно"
};
