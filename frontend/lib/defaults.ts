import { QuestionType, NameFiltering } from "$api/models";
import type { AnswerValue, Question, CreateDataRuntime } from "$api/models";
import { v4 } from "uuid";
import { DEFAULT_MAX_PLAYERS, DEFAULT_MAX_QUESTIONS } from "$lib/constants";

const DEFAULT_NAME = "Новая викторина";
const DEFAULT_DESCRIPTION = "Описание викторины";

const DEFAULT_MIN_SCORE: number = 10;
const DEFAULT_MAX_SCORE: number = 100;

const DEFAULT_BONUS_SCORE: number = 150;
const DEFAULT_BONUS_TIME: number = 1000 * 3; /* 3s */

const DEFAULT_ANSWER_TIME: number = 1000 * 15; /* 15s */

/**
 * Creates a new create data object with its defaults
 *
 * @returns The create data object
 */
export function defaultCreateData(): CreateDataRuntime {
  // v1.5: a new game stores no theme: while no theme is chosen the program loads the classic theme itself, so a copy of it
  // in the game file was only taking space (and could not be removed).
  return {
    name: DEFAULT_NAME,
    text: DEFAULT_DESCRIPTION,
    organizer_comments_enabled: false,
    organizer_comments: "",
    max_players: DEFAULT_MAX_PLAYERS,
    max_questions: DEFAULT_MAX_QUESTIONS,
    filtering: NameFiltering.High,
    show_intermediate_results_at_end: true,
    start_slide_enabled: true,
    start_slide_text: "",
    start_slide_image: null,
    game_audio: null,
    animation_preset: "smooth",
    themes: [],
    default_theme_id: null,
    blocks: [],
    no_block_settings: {
      show_correct_answers: false,
      background_audio: null,
      answer_audio: null,
      answer_time: DEFAULT_ANSWER_TIME,
      show_intermediate_results: false,
      intro_text: "",
      intro_image: null
    },
    questions: [defaultQuestion()]
  };
}

/**
 * Creates a new default question object to use
 *
 * @returns The default question
 */
export function defaultQuestion(): Question {
  return {
    id: v4(),
    ty: QuestionType.Single,
    text: "",
    image: null,
    reveal_image: null,
    reveal_audio: null,
    reveal_video: null,
    reveal_comment_enabled: false,
    reveal_comment: "",
    reveal_comment_duration: 5,
    audio: null,
    video: null,
    question_over_video: true,
    answer_reveal_mode: "all",
    answer_time: DEFAULT_ANSWER_TIME,
    bonus_score_time: DEFAULT_BONUS_TIME,
    block_id: null,
    three_plus_one_group_id: null,
    scoring: {
      min_score: DEFAULT_MIN_SCORE,
      max_score: DEFAULT_MAX_SCORE,
      bonus_score: DEFAULT_BONUS_SCORE
    },
    answers: defaultAnswers()
  };
}

/**
 * Creates a new array of default answers for a
 * question to use
 *
 * @returns The array of answers
 */
export function defaultAnswers(): AnswerValue[] {
  return [
    { id: 0, value: "", correct: true },
    { id: 1, value: "", correct: false },
    { id: 2, value: "", correct: false },
    { id: 3, value: "", correct: false }
  ];
}
