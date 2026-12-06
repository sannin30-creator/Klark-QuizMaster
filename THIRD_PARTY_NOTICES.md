# Third-party notices

## Crashtune (game logic of "Угадай мелодию")

The rules of the game "Угадай мелодию" in Klark.QuizMaster are adapted from the open project **Crashtune**
(https://github.com/Grimbrok/crashtune): the check of a typed answer with small typos, the pace of the letter hints of the title,
and the points for speed and for answers in a row.

Crashtune is distributed under the **PolyForm Noncommercial License 1.0.0**.

> Copyright (c) 2026 Crashtune Contributors
>
> This license allows you to use, copy, modify, and distribute the software for any noncommercial purpose.
> You may not use this software for commercial purposes. Commercial use means any use primarily intended for commercial
> advantage or monetary compensation. If you distribute copies or modified versions of this software, you must include this
> license and credit the original authors. This software is provided "as is", without warranty of any kind.
>
> Full license text: https://polyformproject.org/licenses/noncommercial/1.0.0/

Because of this license, the part of Klark.QuizMaster that is based on Crashtune may be used for noncommercial purposes only,
which agrees with the terms of use of the program (educational games, not for earning money).

## Quizler (основа проекта)

Klark.QuizMaster развивается из открытого проекта **Quizler** (https://github.com/jacobtread/Quizler), автор Jacobtread.
Quizler распространяется по лицензии MIT; её текст и строка об авторских правах сохранены в `LICENSE.md` и не должны удаляться.

## Программные библиотеки

Программа использует открытые библиотеки (Rust-крейты из `backend/Cargo.lock`, пакеты из `pnpm-lock.yaml`, оболочку Tauri 2).
У каждой своя лицензия, и их тексты распространяются вместе с исходным кодом этих библиотек. Полный список с лицензиями
можно получить командами `cargo install cargo-license && cargo license` (в папке `backend`) и `pnpm licenses list`.
При публикации готовой программы приложите список к релизу.

## Audio (media/audio)

Четыре аудиофайла программы. Права на них принадлежат их авторам, а не проекту. Поля со словом `ЗАПОЛНИТЬ` нужно
заменить на реальные данные со страницы трека, пока репозиторий не стал публичным. Проверка: `pnpm run notices:check`.

| Файл | Где используется | Автор | Источник (ссылка на страницу трека) | Лицензия и требуемая атрибуция |
| --- | --- | --- | --- | --- |
| `time.mp3` | звук таймера | ЗАПОЛНИТЬ | ЗАПОЛНИТЬ | ЗАПОЛНИТЬ |
| `Colorful-Flowers(chosic.com).mp3` | музыка главного меню и лобби проектора | ЗАПОЛНИТЬ | ЗАПОЛНИТЬ | ЗАПОЛНИТЬ |
| `Transcendence-chosic.com_.mp3` | музыка редакторов | ЗАПОЛНИТЬ | ЗАПОЛНИТЬ | ЗАПОЛНИТЬ |
| `shagi-v-neizvedannoe-2-8224a9.mp3` | музыка паузы | ЗАПОЛНИТЬ | ЗАПОЛНИТЬ | ЗАПОЛНИТЬ |

Если лицензия требует указания автора в самой программе, добавьте эту строку и в раздел «О программе» или на титульный экран.
Если права на файл проверить нельзя, замените его своим (см. `media/audio/README_ЗВУК.txt`).
