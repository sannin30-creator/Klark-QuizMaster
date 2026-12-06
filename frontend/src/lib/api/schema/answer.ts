import { MAX_ANSWER_LENGTH } from "$lib/constants";
import { z } from "zod";

// Piece of text representing an answer
export const answerText = z
  .string()
  .trim()
  .nonempty("не заполнен")
  .max(MAX_ANSWER_LENGTH, `не может быть длиннее ${MAX_ANSWER_LENGTH} символов`);

// Schema for question answers
export const answerValueSchema = z.object({
  id: z.number(),
  value: answerText,
  correct: z.boolean()
});
