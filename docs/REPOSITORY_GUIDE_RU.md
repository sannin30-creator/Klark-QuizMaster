# Репозиторий Klark.QuizMaster: что куда добавлять

## 1. Структура

```text
.github/workflows/        CI: build.yml (проверка сборки), build-frontend.yml, windows-desktop.yml (установщик)
.github/workflows-upstream/  выключенные workflow от исходного Quizler (Docker и Linux-релизы)
assets/                   иконки и логотип программы
backend/                  игровой сервер (Rust)
frontend/                 интерфейс (Svelte + TypeScript)
src-tauri/                настольная оболочка Windows (Tauri 2)
media/                    ИСХОДНЫЕ встроенные ресурсы: музыка и темы (см. ниже)
scripts/prepare-media.mjs сборщик media: проверяет и копирует ресурсы, генерирует список тем
docs/                     история версий (changelog/, history/), передача контекста (AI_HANDOFF), README исходного проекта
build.bat, build-desktop.bat  локальная сборка на Windows
```

## 2. Что нужно добавить, чтобы собралась полная версия

В архиве нет аудиофайлов. Сборщик `scripts/prepare-media.mjs` без них останавливается с ошибкой
`Missing media file for 'game.timer': media/audio/time.mp3` (проверено).

Положите в `media/audio/` четыре файла **с точно такими именами**:

| Файл | Для чего | id в `media/manifest.json` |
| --- | --- | --- |
| `time.mp3` | звук таймера | `game.timer` |
| `Colorful-Flowers(chosic.com).mp3` | музыка главного меню и лобби проектора | `menu.background` |
| `Transcendence-chosic.com_.mp3` | музыка редактора и редактора тем | `editor.background` |
| `shagi-v-neizvedannoe-2-8224a9.mp3` | музыка паузы в игре | `game.pause` |

Хотите другие треки: положите файлы в `media/audio/` и поменяйте `file` и `output` у нужной записи в `media/manifest.json`.
Новое имя `output` — это и есть публичное имя файла в программе. Новый звук с новым `id` добавляется записью в `assets`,
но поведение ему назначается только в коде.

Проверка без полной сборки:

```bash
node scripts/prepare-media.mjs
```

В конце должно быть `Prepared 4 media asset(s) and 6 built-in theme(s)`.

## 3. Темы

Шесть встроенных тем уже в репозитории: `media/themes/{classic,cinema,music,space,sport,paper}/theme.json`.
Их идентификаторы (`builtin-classic` и т. д.) не менять: на них ссылаются сохранённые игры.

**Добавить свою тему.** В редакторе тем нажмите «📦 Экспортировать тему», получится файл `.klarkpack`.
Положите его в `media/themes/` (можно в подпапку, до 3 уровней) и запустите сборку. Тема появится в «Базовых темах».
Имя файла задаёт внутренний код темы: переименование создаст новую тему.

**Заменить базовую тему.** Файл с именем базовой темы (`space.klarkpack`, `cinema.klarkpack`, ...) заменяет её,
код `builtin-...` и место в списке сохраняются.

**Пак новее программы** не встраивается. Причина попадает в консоль сборки и в
`frontend/src/lib/generated/builtInThemes.report.txt` (этот файл не коммитится, он создаётся при сборке).

**Новая тема-папка.** Создайте `media/themes/<имя>/theme.json`, SVG положите в `media/themes/assets/`
(в теме: `"src": "@asset:имя.svg"`), добавьте запись в массив `themes` в `media/manifest.json` с новым `id` вида `builtin-...`.

Тяжёлые видео и шрифты внутри тем раздувают программу и репозиторий: держите файл темы небольшим.

## 4. Что не коммитить

Уже закрыто в `.gitignore`: `node_modules`, `target`, `frontend/dist`, `backend/public`, `src-tauri/binaries`, `*.log`,
а также генерируемые `frontend/public/media/` и `frontend/src/lib/generated/`. Их создаёт `prepare-media.mjs`
при `dev`, `build`, `dist` и `check`, вручную их править нельзя.

Старый `.gitignore` исходного проекта содержал строку `/scripts`: из-за неё `prepare-media.mjs` не попал бы в репозиторий
и сборка на GitHub ломалась. Теперь папка `scripts/` отслеживается.

## 5. Первая публикация на GitHub

1. Создайте на GitHub **пустой** репозиторий (без README и .gitignore).
2. Положите аудио в `media/audio/` и проверьте `node scripts/prepare-media.mjs`.
3. В папке проекта:

```bash
git init -b main
git add .
git status          # убедитесь, что нет node_modules, target и лишних файлов
git commit -m "Klark.QuizMaster 1.14.7 + интерактивное обучение"
git remote add origin https://github.com/ВАШ_ЛОГИН/ИМЯ_РЕПО.git
git push -u origin main
```

Лимиты GitHub: файл больше 50 МБ даёт предупреждение, больше 100 МБ не принимается. Если музыка тяжёлая,
используйте Git LFS: `git lfs install`, раскомментируйте строку про `media/audio/*.mp3` в `.gitattributes`
и сделайте это **до** первого `git add`. Другой путь: не хранить аудио в репозитории, а прикладывать его к релизу
и перед сборкой скачивать шагом workflow.

Если репозиторий публичный, сначала проверьте права на аудио и заполните раздел «Audio» в `THIRD_PARTY_NOTICES.md`.
Проверка одной командой: `pnpm run notices:check` (напомнит о незаполненных строках и отсутствующих файлах; сборку не блокирует).
Лицензия проекта MIT (автор исходного Quizler сохранён в `LICENSE.md`); часть игры «Угадай мелодию» опирается на Crashtune
под PolyForm Noncommercial: это ограничение на коммерческое использование этой части, учитывайте его при выборе лицензии.

### Если аудиофайл слишком тяжёлый

Через сайт GitHub принимает файлы до 25 МБ, через Git или GitHub Desktop до 100 МБ. Варианты:

1. **Сжать mp3.** Для фоновой музыки хватает 128 кбит/с: Audacity (Файл → Экспорт → MP3, качество 128 kbps) или `ffmpeg -i in.mp3 -b:a 128k out.mp3`. Имя файла оставьте прежним.
2. **Хранить аудио в релизе, а не в репозитории.** Соберите четыре файла в один архив `audio.zip` (файлы лежат в корне архива, без папок).
   На странице репозитория: Releases → Draft a new release → тег `media-assets` → прикрепите `audio.zip` → Publish release.
   Если в репозитории нет `media/audio/time.mp3`, Actions сами скачают архив и распакуют его в `media/audio/` перед сборкой. Лимит файла в релизе 2 ГБ.
   Для сборки на своём компьютере файлы всё равно нужно положить в `media/audio/` вручную.
3. **Git LFS** (см. выше), если файлы 25-100 МБ и нужны прямо в репозитории.

## 6. Автосборка (Actions)

* `build.yml` на каждый push и pull request в `master` собирает интерфейс и сервер и запускает `cargo test`.
  Работает для веток `main` и `master`.
* `windows-desktop.yml` собирает установщик NSIS: вкладка Actions → Windows desktop build → Run workflow.
  Результат скачивается как artifact «Klark.QuizMaster-windows-installer». Тот же workflow запускается по тегу `v1.14.8`.
* Для этих двух секреты не нужны.

## 7. Выпуск новой версии

Номер версии сейчас записан в нескольких местах и **расходится**:

| Файл | Сейчас |
| --- | --- |
| `frontend/src/lib/constants.ts` (`APP_VERSION`) | 1.14.7 |
| `frontend/package.json` | 1.14.7 |
| `backend/Cargo.toml` | 1.14.7 |
| `src-tauri/tauri.conf.json` | 1.14.7 |
| `package.json` (корень) | 1.6.0 |
| `src-tauri/Cargo.toml` | 1.6.0 |

`APP_VERSION` важен: по нему программа и сборщик тем проверяют совместимость паков и файлов `.quizler`.
Перед выпуском приведите все шесть к одному номеру, затем `git tag v1.14.8 && git push --tags`.

## 8. Что не проверено

Сборка, `check` и запуск Actions в этой среде не выполнялись (нет Rust, pnpm и сети). Проверены: сборщик `prepare-media.mjs`
(падает без аудио, проходит с ним), синтаксис и типы новых файлов обучения. Workflow `windows-desktop.yml` повторяет шаги
`build-desktop.bat`, но ни разу не запускался. Первый запуск может потребовать мелких правок.
