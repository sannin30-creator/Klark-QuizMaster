# Klark.QuizMaster

Программа для проведения викторин: игра командами за одним компьютером или с телефонов участников по локальной сети.
Викторина собирается в редакторе и сохраняется в один файл `.quizler`. Интернет для игры не нужен.

Основана на открытом проекте [Quizler](https://github.com/jacobtread/Quizler) (лицензия MIT, см. `LICENSE.md`).
Сервер игры написан на Rust (`backend/`), интерфейс на Svelte + TypeScript (`frontend/`), настольная оболочка Windows на Tauri 2 (`src-tauri/`).

## Быстрый старт для разработчика

Нужны Node.js 22+ и pnpm. Для сервера и установщика ещё Rust (stable).

```bash
pnpm --dir frontend install
# положите 4 аудиофайла в media/audio (см. media/audio/README_ЗВУК.txt), иначе сборка остановится
pnpm --dir frontend run check   # проверка типов
pnpm --dir frontend run dev     # интерфейс в режиме разработки
```

Готовая программа для Windows: `build.bat` (сервер + браузер) или `build-desktop.bat` (установщик Tauri).
То же на GitHub: вкладка Actions → «Windows desktop build».

## Куда что класть

| Что | Куда |
| --- | --- |
| Музыка и звуки программы (4 файла) | `media/audio/`, реестр в `media/manifest.json` |
| Встроенные визуальные темы | `media/themes/<имя>/theme.json` и SVG в `media/themes/assets/` |
| Готовые темы из редактора (`.klarkpack`) | `media/themes/` |
| Иконки и логотип | `assets/` |
| Тексты обучения (экскурсии) | `frontend/src/lib/tutorial/tours.ts` |
| Документация | `docs/` и файлы `*_RU.md` в корне |

Полная инструкция: [docs/REPOSITORY_GUIDE_RU.md](docs/REPOSITORY_GUIDE_RU.md).

Контекст проекта (для людей и нейросетей, начинать отсюда): [PROJECT_CONTEXT_RU.md](PROJECT_CONTEXT_RU.md). Игра «Угадай мелодию»: [docs/MELODY_V2_RU.md](docs/MELODY_V2_RU.md). Образец игры на 50 вопросов: [docs/examples/NEWYEAR_SCENARIO_RU.md](docs/examples/NEWYEAR_SCENARIO_RU.md).

## Лицензии

Код: MIT (`LICENSE.md`). Правила игры «Угадай мелодию» адаптированы из Crashtune (PolyForm Noncommercial 1.0.0),
подробности в `THIRD_PARTY_NOTICES.md`. Лицензии аудиофайлов нужно проверить и указать там же.
