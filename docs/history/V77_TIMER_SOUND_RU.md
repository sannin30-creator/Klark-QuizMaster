# v77 — замена звука таймера

В Klark.QuizMaster старый звук `duhovka--taymer-tikaet.mp3` заменён на предоставленный пользователем `time.mp3`.

Новый звук подключён в:
- `frontend/src/lib/pages/Teams.svelte` — операторский таймер;
- `frontend/src/lib/pages/GameProjector.svelte` — проекторный audio-element.

Файл размещён как `frontend/public/media/time.mp3`.
Старая запись удалена из проекта.
