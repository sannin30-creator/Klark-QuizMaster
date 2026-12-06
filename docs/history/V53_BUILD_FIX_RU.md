# Исправление сборки Klark.QuizMaster v53

## Ошибка
Сборка `vite build` завершалась двумя ошибками:

`[UNLOADABLE_DEPENDENCY] Could not load src/lib/stores/dialogStore`

- `frontend/src/lib/pages/PhoneHost.svelte`
- `frontend/src/lib/components/editor/QuestionTypeSelect.svelte`

## Причина
В проекте используется Svelte 5 runes, поэтому хранилище диалогов находится в файле:

`frontend/src/lib/stores/dialogStore.svelte.ts`

Но импорты оставались без расширения:

`$stores/dialogStore`

Vite 8 в текущей конфигурации не разрешал такой путь до `.svelte.ts`.

## Исправление
Все импорты `dialogStore` в frontend изменены на явный путь:

`$stores/dialogStore.svelte.ts`

Файл `dialogStore.svelte.ts` не переименован.

## Что не менялось
Сетевая логика, запуск сервера, динамическая загрузка экранов и игровая логика v53 не изменялись.


## Follow-up v53.1 — new fatal error after path fix
The next build reached `dialogStore.svelte.ts` and failed because the file contained `import { $state } from "svelte"`. `$state` is a Svelte 5 rune/compiler construct, not an exported runtime symbol, so the import is invalid. The import was removed.

The build also reported `store_rune_conflict` warnings in `App.svelte` because a local variable was named `state` while the file uses `$state(...)`. That local variable was renamed to `appStore` and all its references in `App.svelte` were updated.


## v53.2 — `state_invalid_export` in `dialogStore.svelte.ts`
После исправления импорта `$state` сборка прошла до 458 модулей, но остановилась на:
`Cannot export state from a module if it is reassigned`

Причина: экспортировался rune-state `export let currentDialog = $state(...)`, а затем переменная целиком переназначалась. В Svelte 5 экспортируемое состояние нельзя заменять присваиванием.

Исправление: состояние экспортируется как объект с изменяемым свойством `value`, а присваивания выполняются через `currentDialog.value`. `GlobalDialog.svelte` также переведён на `currentDialog.value`.

Предыдущие предупреждения `Unused CSS selector`, `non_reactive_update` для элементов media и `textarea` остаются предупреждениями и не являются причиной данного падения сборки.
## v53.2 runtime fix: lifecycle_outside_component / socket Context

После v53.1 сборка проходила, но при открытии экрана появлялась ошибка Svelte 5 `lifecycle_outside_component`. Причина была в `App.svelte`: `socketContext.set(...)` выполнялся внутри асинхронной функции `ensureSocket()` после `await import(...)`. Контекст Svelte/runed должен регистрироваться синхронно во время инициализации компонента.

Исправление: `socketContext.set(socketState)` теперь выполняется синхронно при инициализации `App.svelte`. Сам `createSocketState()` изменён на ленивое подключение: WebSocket создаётся только при первом использовании `setHandler()` или `send()`. Поэтому обычный запуск приложения не открывает WebSocket заранее. Динамическая загрузка экранов сохранена.



## v53.2 — runtime: защита от занятого порта

После успешной сборки v4 на Windows появился runtime-диалог `Порт 3000 занят или недоступен (os error 10048)`. Это означает, что проблема находится уже не в Svelte/frontend build, а в привязке локального TCP-сервера.

Исправление: `backend/src/main.rs` теперь перебирает предпочтительный порт и расширенный набор резервных портов, а при полном конфликте вызывает `TcpListener::bind((host, 0))`, чтобы ОС выбрала свободный порт. После bind фактический порт передаётся в runtime state и используется для URL браузера и сетевой информации.

## v10.1 runtime fix: Game получает gameData

After the phone-game session was successfully initialized, browser log showed:
`TypeError: can't access property "host", a.gameData is undefined` in `Game.svelte`.
WebSocket and `Initialize` were successful. The failure was in the dynamic component transition. `Game.svelte` is now statically imported by `App.svelte` and rendered explicitly with `gameData={appState.gameData}` when the app state is `Game`. This ensures required props are present during component initialization.

## v10.2 runtime fix: предигровая инструкция проектора

`GameProjector.svelte`: вместо пустого/общего сообщения ожидания добавлен полноценный предигровой экран с инструкцией подключения телефонов. После появления `GameData` экран автоматически заменяется на Lobby с QR-кодом.

`PhoneHost.svelte`: `startPhoneGame()` открывает/переиспользует проектор из пользовательского клика до сетевой загрузки и создания сессии.

`Game.svelte`: при инициализации host сразу публикует полный `Lobby` snapshot через `broadcastOnlineProjector()`, чтобы проектор не зависел от устаревшего `localStorage`.

## v10.3 fix: восстановление телефонной игры после блокировки/F5 и прокрутка участников

В `socket.svelte.ts` добавлен глобальный обработчик `ServerEvent.ResumedGame`. Ранее сервер уже поддерживал возобновление сессии и отправлял `ResumedGame`, но клиент не обрабатывал это событие. Поэтому после блокировки телефона/потери WebSocket приложение могло вернуться на стартовый экран, а после обновления страницы — не перейти обратно в `Game.svelte`. Теперь при восстановлении сессии `AppStateStore` сразу получает прежний `GameData`; последующие `GameState`, `Question`, `Timer`, `Scores` и другие события остаются в очереди socket-store и обрабатываются `Game.svelte` после его монтирования.

В `LobbyView.svelte` список подключившихся участников помещён во внутренний прокручиваемый контейнер с фиксированной высотой и закреплённой строкой заголовка. При большом количестве телефонов прокручивается только список, а код игры и кнопки ведущего остаются видимыми.

## v10.4 runtime/UI fix

Скрыта глобальная кнопка «Главное меню» для телефона участника; вопросное аудио/видео удалено из `QuestionView` оператора; `GameProjector` получил адаптивную раскладку вопроса по высоте viewport.
