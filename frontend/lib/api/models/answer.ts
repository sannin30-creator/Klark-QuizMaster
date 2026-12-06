import { MAX_ANSWER_LENGTH } from "$lib/constants";
import { z } from "zod";

// Different answer types
export const enum AnswerType {
  Single = "Single",
  Multiple = "Multiple",
  TrueFalse = "TrueFalse",
  Typer = "Typer"
}

// Answer schemas for each different type
export type Answer =
  | { ty: AnswerType.Single; answer: number; wager?: boolean }
  | { ty: AnswerType.Multiple; answers: number[]; wager?: boolean }
  | { ty: AnswerType.TrueFalse; answer: boolean; wager?: boolean }
  | { ty: AnswerType.Typer; answer: string; wager?: boolean };

// Piece of text representing an answer
export const answerText = z
  .string()
  .trim()
  .nonempty("cannot be empty")
  .max(MAX_ANSWER_LENGTH, `cannot be longer than ${MAX_ANSWER_LENGTH}`);

// Schema for question answers
export const answerValueSchema = z.object({
  id: z.number(),
  value: answerText,
  correct: z.boolean()
});

// Answer value type inferred from its schema
export type AnswerValue = z.infer<typeof answerValueSchema>;
