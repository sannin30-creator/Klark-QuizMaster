import { ScoreType } from "$api/models";
import { randomRange } from "./utils";

// Map between categories and messages
const messages = {
  Answered: [
    "Интересно, правильный ли ответ…",
    "Точно этот вариант! 👌",
    "Похоже, это был правильный вариант… 😬",
    "0_0 Удачи…",
    "Точно этот вариант..?",
    "😅 Наверное, правильно",
    "Это точно он!",
    "Если ты так считаешь 🫠",
    "1 + 1 = 5?",
    "Точно был этот вариант! 😎",
    "🤫 Только не выдавай ответ",
    "Успели вовремя 😮‍💨",
    "Хороший ответ 🥳",
    "Гений 🧠"
  ],
  [ScoreType.Correct]: [
    "Получилось!",
    "Правильно!",
    "Отличная работа!",
    "Да, именно так!",
    "Отлично 👍",
    "Умница 🧠",
    "Вот это голова 🤓"
  ],
  [ScoreType.Incorrect]: [
    "Ой…",
    "Нет, не этот вариант… 🤨",
    "В следующий раз повезёт 🤧",
    "Нееет, другой вариант",
    "Ой-ой… 😨",
    "Нет…",
    "😤 Может, в следующий раз"
  ],
  [ScoreType.Partial]: [
    "Почти получилось…",
    "Почти…",
    "Ещё чуть-чуть…",
    "Нет, не этот вариант… 🤨",
    "В следующий раз повезёт 🤧",
    "Нееет, другой вариант",
    "Ой-ой… 😨",
    "Нет…",
    "😤 Может, в следующий раз"
  ]
};

/**
 * Returns a random message from the defined list of
 * messages above based on the specific type category
 * provided
 *
 * @param ty The type of message
 * @returns The random message
 */
export function getRandomMessage(ty: keyof typeof messages) {
  const values: string[] = messages[ty];
  const message: string = values[randomRange(0, values.length - 1)];
  return message;
}
