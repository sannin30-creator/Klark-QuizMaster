const ms = {
  seconds: (value: number) => value * 1000,
  minutes: (value: number) => ms.seconds(value * 60)
};

// Program version. The same number is written into every exported game (.quizler) and visual pack (.klarkpack) as
// "created with" and "minimum program version", and is compared with the number found in a file being opened.
// Change it together with package.json / frontend/package.json / src-tauri/tauri.conf.json / src-tauri/Cargo.toml.
export const APP_VERSION = "1.14.9";

export const TOKEN_LENGTH: number = 5;
export const MIN_PLAYER_NAME_LENGTH: number = 1;
export const MAX_PLAYER_NAME_LENGTH: number = 30;

export const MAX_TITLE_LENGTH: number = 70;
export const MAX_DESCRIPTION_LENGTH: number = 150;
export const MAX_ANSWER_LENGTH: number = 150;

export const MIN_ANSWERS: number = 1;
export const MAX_ANSWERS: number = 8;
// v1.6: the author chooses the question limit of a quiz in the quiz settings; it can never exceed MAX_QUESTIONS.
export const MAX_QUESTIONS: number = 70;
/** The music game has several tours with many songs (a marathon alone holds a set for each team), so its limit is higher than the quiz one. */
export const MELODY_MAX_QUESTIONS: number = 120;
export const MIN_MAX_QUESTIONS: number = 1;
export const DEFAULT_MAX_QUESTIONS: number = 50;
export const MAX_QUESTION_LENGTH = 400;
export const MAX_REVEAL_COMMENT_LENGTH: number = 1500;

export const MIN_ANSWER_TIME: number = ms.seconds(1);
export const MAX_ANSWER_TIME: number = ms.minutes(30);
export const MIN_SCORE: number = 0;
export const MAX_MAX_SCORE: number = 10_000;
export const MAX_BONUS_SCORE: number = 10_000;
export const MIN_BONUS_TIME = ms.seconds(1);
export const MAX_BONUS_TIME = ms.minutes(30);
export const MIN_MAX_PLAYERS: number = 1;
// v1.6: at most 10 participants (the default is 5).
export const MAX_MAX_PLAYERS: number = 10;
export const DEFAULT_MAX_PLAYERS: number = 5;
// v1.6: only phone games (not the editor and not team games) allow up to 30 participants.
export const PHONE_MAX_PLAYERS: number = 30;

export const MAX_IMAGE_BYTES: number = 1024 * 1024 * 15;

// Version of the .quizler container. Raised in 1.4 so that every older program (which refuses a format newer than its
// own) rejects games saved by this version with an explanation instead of opening them half-way.
export const QUIZ_FORMAT_VERSION: number = 5;
// Version of the .klarkpack container (visual theme pack). 3 = the manifest carries created_with_version and
// minimum_app_version. Older programs accept only 1 and 2 and therefore refuse such a pack with a message.
export const VISUAL_PACK_FORMAT_VERSION: number = 3;

// v1.8: the second game family - "Угадай мелодию" (melody quiz).
export const MELODY_GAME_TYPE = "melody";
export const MELODY_MAX_SONGS: number = 100;
export const MELODY_MIN_GUESS_TIME: number = 10;
export const MELODY_MAX_GUESS_TIME: number = 120;
export const MELODY_DEFAULT_GUESS_TIME: number = 30;
export const MELODY_DEFAULT_REVEAL_TIME: number = 10;

/** GitHub repository with the releases of the program, as "owner/name". The button "Проверить обновление" looks there. */
export const UPDATE_REPO = "sannin30-creator/Klark-QuizMaster";
