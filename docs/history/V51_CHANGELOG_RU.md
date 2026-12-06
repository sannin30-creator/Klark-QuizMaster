# Klark.QuizMaster v51 — исправление пустого окна

Сервер v50 уже запускался и открывал `http://localhost:8787`, но интерфейс оставался пустым.

В консоли браузера: `Uncaught TypeError: u.subscribe is not a function`.

Исправление: `GlobalDialog.svelte` больше не использует legacy-автоподписку `$dialogStore`; вместо этого применяется явный `dialogStore.subscribe()` и локальное состояние Svelte 5.
