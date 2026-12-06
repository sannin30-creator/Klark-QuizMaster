import {
  defaultAnswers,
  defaultCreateData,
  defaultQuestion
} from "$lib/defaults";
import {
  QuestionType,
  type Question,
  type CreateDataRuntime
} from "$api/models";
import { arraySwap, randomRange } from "$lib/utils/utils";
import { writable, type Writable } from "svelte/store";
import { v4 } from "uuid";
import type { QuizBlock } from "$api/models";

// Store for the current creation data
export const createData: Writable<CreateDataRuntime> =
  writable(defaultCreateData());
export const activeQuestion: Writable<Question | null> = writable(null);

activeQuestion.subscribe(() => {
  forceUpdateCreate();
});

export function forceUpdateCreate() {
  createData.update((store) => store);
}

export function setCreateData(data: CreateDataRuntime) {
  createData.set(data);

  if (data.questions.length > 0) {
    activeQuestion.set(data.questions[0]);
  } else {
    activeQuestion.set(null);
  }
}

function normalizeThreePlusOneGroups(store: CreateDataRuntime, blockId: string) {
  const block = store.blocks.find((b) => b.id === blockId);
  if (!block?.three_plus_one) return;
  const qs = store.questions.filter((q) => q.block_id === blockId);
  const oldGroups = block.three_plus_one_groups ?? [];
  const groups = [];
  for (let i = 0; i < qs.length; i += 3) {
    const old = oldGroups[i / 3];
    const id = old?.id ?? v4();
    groups.push({ id, name: old?.name ?? `Блок ${i / 3 + 1}` });
    qs.slice(i, i + 3).forEach((q) => q.three_plus_one_group_id = id);
  }
  block.three_plus_one_groups = groups;
}

/**
 * Creates a new default question and inserts it into
 * the questions list
 */
export function addQuestion(blockId: string | null = null) {
  createData.update((store) => {
    const question: Question = defaultQuestion();
    question.block_id = blockId;
    store.questions.push(question);
    if (blockId) normalizeThreePlusOneGroups(store, blockId);
    return store;
  });
}

/**
 * Swaps the questions at the two provided indexes
 *
 * @param aIndex The first index
 * @param bIndex The second index
 */
export function addBlock(): string {
  const id = v4();
  createData.update((store) => {
    const block: QuizBlock = {
      id,
      name: `Тур ${store.blocks.length + 1}`,
      show_correct_answers: true,
      background_audio: null,
      answer_audio: null,
      answer_time: 15000,
      show_intermediate_results: true,
      intro_text: "",
      intro_image: null,
      points: 100,
      three_plus_one: false,
      blitz: false,
      three_plus_one_groups: [],
      theme_id: null
    };
    const wasEmpty = store.blocks.length === 0;
    store.blocks = [...store.blocks, block];
    if (wasEmpty) {
      store.questions = store.questions.map((question) => question.block_id === null ? { ...question, block_id: id } : question);
    }
    return store;
  });
  return id;
}

export function syncThreePlusOneGroups(blockId: string) {
  createData.update((store) => {
    const block = store.blocks.find((b) => b.id === blockId);
    if (!block) return store;
    if (!block.three_plus_one) {
      block.three_plus_one_groups = [];
      store.questions.filter((q) => q.block_id === blockId).forEach((q) => q.three_plus_one_group_id = null);
    } else {
      normalizeThreePlusOneGroups(store, blockId);
    }
    return store;
  });
}

export function removeBlock(id: string) {
  createData.update((store) => {
    const remainingBlocks = store.blocks.filter((block) => block.id !== id);
    const fallbackId = remainingBlocks[0]?.id ?? null;
    store.blocks = remainingBlocks;
    store.questions = store.questions.map((question) =>
      question.block_id === id ? { ...question, block_id: fallbackId, three_plus_one_group_id: null } : question
    );
    if (fallbackId) normalizeThreePlusOneGroups(store, fallbackId);
    return store;
  });
}

export function moveQuestionToBlock(questionId: string, blockId: string | null) {
  createData.update((store) => {
    const question = store.questions.find((value) => value.id === questionId);
    const oldBlockId = question?.block_id ?? null;
    if (question) { question.block_id = blockId; question.three_plus_one_group_id = null; }
    if (oldBlockId) normalizeThreePlusOneGroups(store, oldBlockId);
    if (blockId) normalizeThreePlusOneGroups(store, blockId);
    return store;
  });
}

export function swapQuestion(aIndex: number, bIndex: number) {
  createData.update((store) => {
    arraySwap(store.questions, aIndex, bIndex);

    return store;
  });
}

export function moveQuestionWithinBlock(questionId: string, direction: "up" | "down") {
  createData.update((store) => {
    const currentIndex = store.questions.findIndex((q) => q.id === questionId);
    if (currentIndex < 0) return store;

    const question = store.questions[currentIndex];
    const blockId = question.block_id ?? null;
    const blockIndexes = store.questions
      .map((q, index) => ({ q, index }))
      .filter(({ q }) => (q.block_id ?? null) === blockId)
      .map(({ index }) => index);
    const position = blockIndexes.indexOf(currentIndex);
    const targetPosition = direction === "up" ? position - 1 : position + 1;

    if (position < 0 || targetPosition < 0 || targetPosition >= blockIndexes.length) return store;

    const targetIndex = blockIndexes[targetPosition];
    const tmp = store.questions[currentIndex];
    store.questions[currentIndex] = store.questions[targetIndex];
    store.questions[targetIndex] = tmp;

    if (blockId) normalizeThreePlusOneGroups(store, blockId);
    return store;
  });
}

export function removeQuestion(question: Question) {
  createData.update((store) => {
    const index = store.questions.findIndex(
      (value) => value.id === question.id
    );

    activeQuestion.update((value) => {
      if (value === null || value.id === question.id) {
        return null;
      } else {
        return value;
      }
    });

    const oldBlockId = index >= 0 ? store.questions[index].block_id : null;
    if (index >= 0) store.questions.splice(index, 1);
    if (oldBlockId) normalizeThreePlusOneGroups(store, oldBlockId);
    return store;
  });
}

/**
 * Randomly shuffles questions only inside the selected round.
 * Questions from other rounds (or the global order of rounds) are untouched.
 * Pass null to shuffle the unassigned questions when a game has no rounds.
 */
export function shuffleQuestions(blockId: string | null = null) {
  createData.update((store) => {
    const indexes = store.questions
      .map((question, index) => ({ question, index }))
      .filter(({ question }) => (question.block_id ?? null) === blockId)
      .map(({ index }) => index);

    if (indexes.length < 2) return store;

    // Fisher-Yates over the selected round's positions only.
    for (let i = indexes.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const aIndex = indexes[i];
      const bIndex = indexes[j];
      const tmp = store.questions[aIndex];
      store.questions[aIndex] = store.questions[bIndex];
      store.questions[bIndex] = tmp;
    }

    if (blockId) normalizeThreePlusOneGroups(store, blockId);
    return store;
  });
}

/**
 * Saves a currently editing question by finding
 * it in the questions array and replacing it or
 * pushing it if its missing
 *
 * @param question The question to save
 */
export function replaceQuestion(question: Question) {
  createData.update((store) => {
    const index = store.questions.findIndex(
      (value) => value.id === question.id
    );

    if (index !== -1) {
      // Replace the existing question
      store.questions[index] = question;
    }

    return store;
  });
}

export function changeQuestionType(
  question: Question,
  target: QuestionType
): Question {
  // If the question is of the same type no change should be made
  if (target === question.ty) {
    return question;
  }

  // Create a copy of the basic question details
  const base: Question = {
    id: question.id,
    text: question.text,
    image: question.image,
    reveal_image: question.reveal_image ?? null,
    reveal_audio: question.reveal_audio ?? null,
    reveal_video: question.reveal_video ?? null,
    reveal_comment_enabled: question.reveal_comment_enabled ?? false,
    reveal_comment: question.reveal_comment ?? "",
    reveal_comment_duration: question.reveal_comment_duration ?? 5,
    audio: question.audio ?? null,
    video: question.video ?? null,
    question_over_video: true,
    answer_reveal_mode: question.answer_reveal_mode ?? "all",
    answer_time: question.answer_time,
    bonus_score_time: question.bonus_score_time,
    scoring: question.scoring,
    block_id: question.block_id ?? null,
    three_plus_one_group_id: question.three_plus_one_group_id ?? null,
    ty: target
  } as Question;

  // Recreate the required fields based on the previous type
  switch (base.ty) {
    case QuestionType.Single:
    case QuestionType.Multiple:
      // Try and inherit answers from the alternative type
      if (
        question.ty === QuestionType.Single ||
        question.ty === QuestionType.Multiple
      ) {
        base.answers = question.answers.map((answer) => ({ ...answer }));
      } else {
        base.answers = defaultAnswers();
      }

      if (base.ty === QuestionType.Single) {
        const firstCorrect = base.answers.findIndex((answer) => answer.correct);
        base.answers.forEach((answer, index) => {
          answer.correct = index === (firstCorrect >= 0 ? firstCorrect : 0);
        });
      } else {
        // Multiple questions derive the required count from checked answers;
        // do not silently truncate selections to an old configured count.
        let selectedCount = base.answers.filter((answer) => answer.correct).length;
        // Multiple questions start with at least two correct answers, including
        // when converting an existing Single/typing question.
        if (base.answers.length >= 2 && selectedCount < 2) {
          for (const answer of base.answers) {
            if (!answer.correct) {
              answer.correct = true;
              selectedCount += 1;
              if (selectedCount >= 2) break;
            }
          }
        }
        base.correct_answers = Math.max(2, selectedCount);
      }

      break;
    case QuestionType.TrueFalse:
      base.answer = true;
      break;
    case QuestionType.Typer:
      base.answers = ["Правильный ответ"];
      base.ignore_case = true;
      break;
  }

  return base;
}
