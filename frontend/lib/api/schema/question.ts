import { MAX_ANSWERS, MAX_QUESTION_LENGTH, MAX_REVEAL_COMMENT_LENGTH } from "$lib/constants";
import { z } from "zod";
import { answerText, answerValueSchema } from "./answer";
import { ImageFit, QuestionType } from "$api/models";

// Single choice questions
const singleQuestionSchema = z.object({
  ty: z.literal(QuestionType.Single),
  answers: z
    .array(answerValueSchema)
    .min(1, "Должен быть хотя бы один ответ")
    .max(MAX_ANSWERS, `Слишком много вариантов ответа: допустимо не больше ${MAX_ANSWERS}`)
}).superRefine((question, ctx) => {
  const correct = question.answers.filter((answer) => answer.correct).length;
  if (correct !== 1) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Для вопроса с одним правильным ответом должна быть отмечена ровно одна галочка.", path: ["answers"] });
  }
});

// Multiple choice questions
const multipleChoiceQuestionSchema = z.object({
  ty: z.literal(QuestionType.Multiple),
  answers: z
    .array(answerValueSchema)
    .min(2, "Для типа Multiple нужно добавить не менее двух вариантов ответа.")
    .max(MAX_ANSWERS, `Слишком много вариантов ответа: допустимо не больше ${MAX_ANSWERS}`),
  correct_answers: z.number().int().min(2, "Для типа Multiple нужно отметить не менее двух правильных вариантов.").max(MAX_ANSWERS)
}).superRefine((question, ctx) => {
  const correct = question.answers.filter((answer) => answer.correct).length;
  if (correct < 2) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Для типа Multiple нужно отметить не менее двух правильных вариантов.", path: ["answers"] });
  } else if (correct !== question.correct_answers) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Количество правильных вариантов должно совпадать с отмеченными галочками.", path: ["answers"] });
  }
});

// True / False choice questions
const trueFalseQuestionSchema = z.object({
  ty: z.literal(QuestionType.TrueFalse),
  answer: z.boolean()
});

// Typing question
const typingQuestionSchema = z.object({
  ty: z.literal(QuestionType.Typer),
  answers: z
    .array(answerText)
    .min(1, "Должен быть хотя бы один ответ")
    .max(MAX_ANSWERS, `Слишком много вариантов ответа: допустимо не больше ${MAX_ANSWERS}`),
  ignore_case: z.boolean()
});

// Schema of question image
const questionImageSchema = z.object({
  uuid: z.uuid(),
  fit: z.enum(ImageFit)
});

const questionMediaSchema = z.object({ uuid: z.uuid(), volume: z.number().min(0).max(1).default(1), duration_ms: z.number().int().min(0).max(3_600_000).optional() });

// Schema for question scoring
const questionScoringSchema = z.object({
  min_score: z.number(),
  max_score: z.number(),
  bonus_score: z.number()
});

// Base schema shared by all questions regardless of type
const baseQuestionSchema = z.object({
  text: z
    .string()
    .trim()
    .nonempty("Не заполнен текст вопроса")
    .max(MAX_QUESTION_LENGTH, `Текст вопроса не может быть длиннее ${MAX_QUESTION_LENGTH} символов`),
  image: questionImageSchema.nullable(),
  // Optional image revealed together with the correct answer after a tour.
  reveal_image: questionImageSchema.nullable().default(null),
  // Optional audio/video shown when the correct answer is revealed.
  reveal_audio: questionMediaSchema.nullable().default(null),
  reveal_video: questionMediaSchema.nullable().default(null),
  // Optional explanatory comment shown with the revealed correct answer.
  reveal_comment_enabled: z.boolean().default(false),
  reveal_comment: z.string().max(MAX_REVEAL_COMMENT_LENGTH).default(""),
  // How long the explanatory comment remains visible after revealing the answer.
  reveal_comment_duration: z.number().int().min(1).max(60).default(5),
  audio: questionMediaSchema.nullable().default(null),
  video: questionMediaSchema.nullable().default(null),
  // When enabled, the question and answers are shown over the playing video.
  question_over_video: z.boolean().default(true),
  answer_reveal_mode: z.enum(["all", "progressive"]).default("all"),
  answer_time: z.number(),
  bonus_score_time: z.number(),
  scoring: questionScoringSchema,
  block_id: z.uuid().nullable().default(null),
  three_plus_one_group_id: z.uuid().nullable().default(null)
});

// Type specific question schema portion
const questionTypeSchema = z.discriminatedUnion("ty", [
  singleQuestionSchema,
  multipleChoiceQuestionSchema,
  trueFalseQuestionSchema,
  typingQuestionSchema
]);

// Full schema for questions
export const questionSchema = baseQuestionSchema.and(questionTypeSchema);
