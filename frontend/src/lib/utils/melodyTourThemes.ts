// Встроенные темы «Угадай мелодию»: своё оформление под механику каждого тура.
import { builtInThemes, type VisualTheme } from "$lib/visualTheme";
import "./melodyTourThemes.css";

export const AUTO_TOUR_THEME = "auto";
const PREFIX = "melody-tour-";

//            механика        название                  фон 1      фон 2      плашка     акцент     текст
const LOOKS: [string, string, string, string, string, string, string][] = [
  ["classic", "Классика — винил", "#3a0f1e", "#12060b", "#4d1a2b", "#e0a93b", "#fff3df"],
  ["missing_word", "Угадай слово — лист песни", "#fbf6e6", "#ece2c4", "#ffffff", "#c2362f", "#1d2440"],
  ["notes_bet", "По нотам — нотный стан", "#132a5e", "#081230", "#1f3c7d", "#ffcf4a", "#ffffff"],
  ["reverse", "Задом наперёд — плёнка", "#06433f", "#021a1c", "#0b5a54", "#ff7a59", "#e6fffa"],
  ["artist", "Угадай артиста — прожектор", "#24103f", "#07030f", "#34185a", "#ff5fb0", "#fbefff"],
  ["marathon", "Марафон — беговая дорожка", "#14522f", "#062012", "#1c6b3f", "#d8f23c", "#f6fff0"],
  ["categories", "Категории — музыкальный автомат", "#3b1466", "#120526", "#4c1d80", "#2ee6e6", "#fff8ff"]
];

export const tourThemeId = (mechanic?: string | null): string =>
  PREFIX + (LOOKS.some(([id]) => id === mechanic) ? mechanic : "classic");

export const tourOfTheme = (theme: VisualTheme | null): string | undefined =>
  theme?.id.startsWith(PREFIX) ? theme.id.slice(PREFIX.length) : undefined;

export function melodyTourThemes(): VisualTheme[] {
  const base = builtInThemes()[0];
  if (!base) return [];
  return LOOKS.map(([id, name, from, to, surface, accent, text]) => {
    const theme = JSON.parse(JSON.stringify(base)) as VisualTheme;
    const background = `radial-gradient(circle at 50% 35%, ${from}, ${to})`;
    Object.assign(theme, { id: PREFIX + id, name: `🎵 ${name}`, background, surface, accent, text, answer: surface, answer_text: text,
      accent_text: ["artist", "missing_word"].includes(id) ? "#ffffff" : "#16101c" });
    for (const screen of Object.values(theme.screens ?? {})) if (screen) Object.assign(screen, { background, background_image: null, decorations: [] });
    return theme;
  });
}
