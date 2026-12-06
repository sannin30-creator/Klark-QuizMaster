import {
  DEFAULT_MAX_QUESTIONS,
  MAX_DESCRIPTION_LENGTH,
  MAX_MAX_PLAYERS,
  MAX_QUESTIONS,
  MAX_TITLE_LENGTH,
  MIN_MAX_PLAYERS,
  MIN_MAX_QUESTIONS
} from "$lib/constants";
import { z } from "zod";
import { questionSchema } from "./question";
import { NameFiltering } from "$api/models";

const visualThemeFontSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(160),
  format: z.enum(["truetype", "opentype", "woff", "woff2"]),
  dataUrl: z.string().max(100000000)
});

const visualThemeKeyframeSchema = z.object({
  time_ms: z.number().min(0),
  value: z.number(),
  easing: z.enum(["linear", "ease", "ease-in", "ease-out", "ease-in-out"]).optional()
});

const visualThemeLayerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(160),
  kind: z.enum(["system", "user", "fixed"]),
  role: z.string().max(100).optional(),
  lockedDelete: z.boolean(),
  lockedMove: z.boolean(),
  visible: z.boolean(),
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  width: z.number().min(1).max(100),
  height: z.number().min(1).max(100),
  opacity: z.number().min(0).max(1),
  rotation: z.number().min(-360).max(360),
  zIndex: z.number().int().min(-100).max(1000),
  keyframes: z.record(z.string(), z.array(visualThemeKeyframeSchema)).optional()
});

const visualThemeDecorationSchema = z.object({
  id: z.string().uuid(), name: z.string().min(1).max(160), src: z.string().max(100000000), kind: z.enum(["image", "gif"]), flipX: z.boolean().optional(),
  x: z.number().min(-100).max(200), y: z.number().min(-100).max(200), width: z.number().min(1).max(100), height: z.number().min(1).max(100),
  opacity: z.number().min(0).max(1), rotation: z.number().min(-3600).max(3600), zIndex: z.number().int().min(-100).max(1000),
  animation: z.enum(["none", "float", "drift", "spin", "pulse", "glow", "breathe"]),
  // Timeline values come from sliders and drags and may be fractional or exceed the old limits; rejecting them
  // made the whole theme fail validation (or silently lost its animation).
  duration_ms: z.number().min(1).max(600000).optional(), delay_ms: z.number().min(0).max(600000).optional(),
  amplitude: z.number().min(0).max(1000).optional(), smoothness: z.number().min(0).max(100).optional(), loop: z.boolean().optional(), easing: z.enum(["linear", "ease", "ease-in", "ease-out", "ease-in-out"]).optional(),
  keyframes: z.record(z.string(), z.array(visualThemeKeyframeSchema)).optional()
});

const visualThemeScreenSchema = z.object({
  background: z.string().max(800),
  background_image: z.string().max(100000000).nullable(),
  background_fit: z.enum(["cover", "contain", "stretch"]),
  decorations: z.array(visualThemeDecorationSchema).default([]),
  layers: z.array(visualThemeLayerSchema).optional()
});

const visualThemeSchema = z.object({
  resource_meta: z.any().nullable().optional(),
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(70),
  description: z.string().max(240).default(""),
  background: z.string().max(800),
  surface: z.string().max(300),
  accent: z.string().max(100),
  accent_text: z.string().max(100),
  text: z.string().max(100),
  answer: z.string().max(300),
  answer_text: z.string().max(100),
  radius: z.number().min(0).max(40),
  font_scale: z.number().min(0.7).max(1.4),
  // Line spacing, the shadow of the text and the style of the video overlay were missing here, so they were dropped
  // whenever a pack was read (the schema removes the fields it does not list).
  // v1.14.3: opacity of the plates (answers, comments), 0..1
  plate_opacity: z.number().min(0).max(1).optional(),
  line_height: z.number().min(0.5).max(3).optional(),
  line_heights: z.record(z.string(), z.number().min(0.5).max(3)).optional(),
  shadow: z.boolean().default(true),
  text_shadow: z.object({
    enabled: z.boolean().default(false),
    color: z.string().max(100).default("#000000"),
    opacity: z.number().min(0).max(1).default(0.55),
    blur: z.number().min(0).max(60).default(6),
    offset_x: z.number().min(-30).max(30).default(0),
    offset_y: z.number().min(-30).max(30).default(2),
    thickness: z.number().min(0).max(8).default(0)
  }).optional(),
  video_overlay: z.any().optional(),
  font: visualThemeFontSchema.nullable().default(null),
  fonts: z.object({
    title: visualThemeFontSchema.nullable().optional(),
    question: visualThemeFontSchema.nullable().optional(),
    answer: visualThemeFontSchema.nullable().optional(),
    meta: visualThemeFontSchema.nullable().optional(),
    ui: visualThemeFontSchema.nullable().optional()
  }).default({}),
  decorations: z.array(visualThemeDecorationSchema).default([]),
  // A record is intentional here: old themes may omit newer scenes, while current themes contain all 11 editor scenes.
  screens: z.record(z.string(), visualThemeScreenSchema).optional()
});

const roundSettingsSchema = z.object({
  show_correct_answers: z.boolean().default(false),
  background_audio: z.object({ uuid: z.uuid(), volume: z.number().min(0).max(1) }).nullable().default(null),
  answer_audio: z.object({ uuid: z.uuid(), volume: z.number().min(0).max(1) }).nullable().default(null),
  answer_time: z.number().int().min(1000).max(1800000).default(15000),
  show_intermediate_results: z.boolean().default(false),
  intro_text: z.string().max(500).default(""),
  intro_image: z.object({ uuid: z.uuid(), fit: z.enum(["Contain", "Cover", "Width", "Height"]) }).nullable().default(null)
});

const threePlusOneGroupSchema = z.object({ id: z.uuid(), name: z.string().trim().min(1).max(70) });

const quizBlockSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(70),
  show_correct_answers: z.boolean(),
  background_audio: z.object({ uuid: z.uuid(), volume: z.number().min(0).max(1) }).nullable().default(null),
  answer_audio: z.object({ uuid: z.uuid(), volume: z.number().min(0).max(1) }).nullable().default(null),
  answer_time: z.number().int().min(1000).max(1800000).default(15000),
  show_intermediate_results: z.boolean().default(true),
  intro_text: z.string().max(500).default(""),
  intro_image: z.object({ uuid: z.uuid(), fit: z.enum(["Contain", "Cover", "Width", "Height"]) }).nullable().default(null),
  points: z.number().int().min(0).max(100000).default(100),
  three_plus_one: z.boolean().default(false),
  blitz: z.boolean().default(false),
  three_plus_one_groups: z.array(threePlusOneGroupSchema).default([]),
  theme_id: z.string().uuid().nullable().default(null)
}).superRefine((block, ctx) => {
  if (block.three_plus_one && block.name.trim().length === 0) {
    ctx.addIssue({ code: "custom", path: ["name"], message: "Название тура не может быть пустым" });
  }
});

export const createDataSchema = z.object({
  name: z.string().trim().max(MAX_TITLE_LENGTH),
  text: z.string().trim().max(MAX_DESCRIPTION_LENGTH),
  organizer_comments_enabled: z.boolean().default(false),
  organizer_comments: z.string().max(5000).default(""),
  max_players: z.number({ error: "Укажите максимальное количество участников числом" })
    .int("Максимальное количество участников должно быть целым числом")
    .min(MIN_MAX_PLAYERS, `Максимальное количество участников не может быть меньше ${MIN_MAX_PLAYERS}`)
    .max(MAX_MAX_PLAYERS, `Максимальное количество участников не может быть больше ${MAX_MAX_PLAYERS}`),
  // v1.6: the question limit chosen by the author (1..70); older files without it get the default.
  max_questions: z.number({ error: "Укажите максимальное количество вопросов числом" })
    .int("Максимальное количество вопросов должно быть целым числом")
    .min(MIN_MAX_QUESTIONS, `Максимальное количество вопросов не может быть меньше ${MIN_MAX_QUESTIONS}`)
    .max(MAX_QUESTIONS, `Максимальное количество вопросов не может быть больше ${MAX_QUESTIONS}`)
    .default(DEFAULT_MAX_QUESTIONS),
  // Runtime mode used only when the quiz is launched with phones.
  phone_game_mode: z.enum(["classic", "speed"]).default("classic"),
  filtering: z.enum(NameFiltering),
  show_intermediate_results_at_end: z.boolean().default(true),
  // How slides with the correct answers are switched. Not set = the default behaviour of each game mode.
  reveal_control: z.enum(["operator", "auto"]).optional(),
  start_slide_enabled: z.boolean().default(true),
  start_slide_text: z.string().max(1000).default(""),
  start_slide_image: z.object({ uuid: z.uuid(), fit: z.enum(["Contain", "Cover", "Width", "Height"]) }).nullable().default(null),
  // v1.4: the music of the game itself: it plays on the title slide and the rules at the start and on the final results.
  game_audio: z.object({ uuid: z.uuid(), volume: z.number().min(0).max(1) }).nullable().default(null),
  animation_preset: z.enum(["none", "smooth", "slide", "zoom"]).default("smooth"),
  themes: z.array(visualThemeSchema).default([]),
  default_theme_id: z.string().uuid().nullable().default(null),
  blocks: z.array(quizBlockSchema).default([]),
  // Settings for questions that are intentionally not assigned to a named tour.
  no_block_settings: roundSettingsSchema.default({
    show_correct_answers: false,
    background_audio: null,
    answer_audio: null,
    answer_time: 15000,
    show_intermediate_results: false,
    intro_text: "",
    intro_image: null
  }),
  questions: z.array(questionSchema).min(1, "В викторине нет ни одного вопроса. Добавьте хотя бы один вопрос.").max(MAX_QUESTIONS, `В викторине не может быть больше ${MAX_QUESTIONS} вопросов.`)
}).superRefine((data, ctx) => {
  if (data.questions.length > data.max_questions) {
    ctx.addIssue({ code: "custom", path: ["max_questions"], message: `В викторине ${data.questions.length} вопросов, а в настройках разрешено не больше ${data.max_questions}. Увеличьте «Максимальное количество вопросов» или удалите лишние вопросы.` });
  }
  for (const block of data.blocks) {
    if (block.three_plus_one && block.blitz) {
      ctx.addIssue({ code: "custom", path: ["blocks", data.blocks.indexOf(block)], message: "Тур не может одновременно быть «3 + 1» и «×2»." });
    }
    if (!block.three_plus_one) continue;
    const blockQuestions = data.questions.filter((q) => q.block_id === block.id);
    const groupIds = new Set(block.three_plus_one_groups.map((g) => g.id));
    if (block.three_plus_one_groups.length !== blockQuestions.length / 3 || block.three_plus_one_groups.some((g) => !g.name.trim())) {
      ctx.addIssue({ code: "custom", path: ["blocks", data.blocks.indexOf(block), "three_plus_one_groups"], message: "Для каждого блока 3 + 1 должно быть задано название; каждый блок содержит ровно 3 вопроса." });
    }
    if (blockQuestions.some((q) => !q.three_plus_one_group_id || !groupIds.has(q.three_plus_one_group_id))) {
      ctx.addIssue({ code: "custom", path: ["blocks", data.blocks.indexOf(block), "three_plus_one_groups"], message: "Все вопросы тура 3 + 1 должны входить в именованный блок." });
    }
    block.three_plus_one_groups.forEach((group) => {
      const count = blockQuestions.filter((q) => q.three_plus_one_group_id === group.id).length;
      if (count !== 3) ctx.addIssue({ code: "custom", path: ["blocks", data.blocks.indexOf(block), "three_plus_one_groups"], message: `Блок «${group.name}» должен содержать ровно 3 вопроса. Сейчас: ${count}.` });
    });
    if (blockQuestions.length === 0 || blockQuestions.length % 3 !== 0) {
      ctx.addIssue({
        code: "custom",
        path: ["blocks", data.blocks.indexOf(block)],
        message: `Тур «${block.name}» с режимом «3 + 1» должен содержать 3, 6, 9… вопросов. Сейчас: ${blockQuestions.length}.`
      });
    }
    blockQuestions.forEach((q) => {
      if (q.ty === "Multiple") {
        ctx.addIssue({
          code: "custom",
          path: ["questions", data.questions.indexOf(q), "ty"],
          message: "В туре «3 + 1» нельзя использовать вопрос с несколькими вариантами ответа."
        });
      }
    });
  }
});
