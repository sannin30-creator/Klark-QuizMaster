# Каталог медиафайлов Klark.QuizMaster (v1.0.135)

## Единый источник ресурсов

Все встроенные ресурсы находятся в корневой папке `media/`. Реестр — `media/manifest.json`. Папки `frontend/public/media/` и файл `frontend/src/lib/generated/builtInThemes.ts` создаются автоматически, вручную их редактировать не нужно.

## Аудиофайлы

| Файл в `media/audio/` | Назначение |
|---|---|
| `time.mp3` | Звук таймера |
| `Colorful-Flowers(chosic.com).mp3` | Фоновая музыка меню и лобби проектора |
| `Transcendence-chosic.com_.mp3` | Фоновая музыка создания игры и редактора визуальных тем |
| `shagi-v-neizvedannoe-2-8224a9.mp3` | Музыка паузы |

## Встроенные визуальные темы

Определения тем находятся в `media/themes/<slug>/theme.json`, SVG-иллюстрации — в `media/themes/assets/`. Реестр тем находится в массиве `themes` файла `media/manifest.json`. Текущие ID: `builtin-classic`, `builtin-cinema`, `builtin-music`, `builtin-space`, `builtin-sport`, `builtin-paper`.

Чтобы поменять тему, редактируй её JSON и запускай `node scripts/prepare-media.mjs`. Чтобы добавить SVG, положи файл в `media/themes/assets/` и укажи его как `"@asset:имя.svg"` в поле `src` декорации. Чтобы добавить новый звук, добавь его в `media/audio/` и зарегистрируй в массиве `assets` в `media/manifest.json`; дополнительно подключи его в коде, если ему требуется новое поведение.

Полная инструкция: `MEDIA_AND_THEMES_WORKFLOW_RU.md`.

## Сборка и проверка

`frontend` автоматически запускает подготовку ресурсов для команд `dev`, `build`, `dist` и `check`. Ручная проверка: `node scripts/prepare-media.mjs`. Полная инструкция сборки рабочего приложения находится в `build-desktop.bat` и корневом `package.json`.
