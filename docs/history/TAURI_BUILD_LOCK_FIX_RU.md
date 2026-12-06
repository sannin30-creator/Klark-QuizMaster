# Исправление сборки Tauri 2

В `build-desktop.bat` параметр ограничения параллельной сборки передаётся Cargo через разделитель `--`: `cargo tauri build --bundles nsis -- -j 1`. Сам Tauri CLI не принимает `-j` до разделителя, из-за чего возникала ошибка `unexpected argument '-j'`.

Если компиляция `cookie` снова будет заблокирована Windows (`os error 32`), закройте другие процессы Cargo/IDE и повторите сборку.
