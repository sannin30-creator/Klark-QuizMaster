# v10.6.1 — исправление ошибки сборки

В v10.6 была допущена ошибка в сигнатуре Rust-функции `auto_log`: использовалось `Json(req: AutoLogRequest)` вместо корректного `Json(req): Json<AutoLogRequest>`.

Также для Windows API `GetAdaptersAddresses` были добавлены недостающие feature-флаги `Win32_NetworkManagement_Ndis` и `Win32_Networking_WinSock`, через которые `windows-sys 0.61.x` открывает используемые типы и функцию.

Это именно исправление сборки v10.6; логика сетевого сценария не изменялась.
