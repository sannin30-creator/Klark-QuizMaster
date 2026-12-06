# Klark.QuizMaster — план proof-of-concept Wi‑Fi Direct Legacy AP

Цель: проверить на целевом Windows‑ноутбуке, что без внешнего роутера два обычных телефона могут подключиться к точке, созданной приложением, получить локальные адреса и открыть веб‑интерфейс Klark.QuizMaster.

## Почему сначала отдельный POC
Microsoft рекомендует WinRT Wi‑Fi Direct API вместо устаревшего Hosted Network/SoftAP API. `WiFiDirectLegacySettings` позволяет включить legacy‑режим и назначить SSID/пароль. При этом Mobile Hotspot Windows и Wi‑Fi Direct Legacy GO нельзя использовать одновременно.

## Проверяемая последовательность
1. Запустить Wi‑Fi Direct Legacy Group Owner на Windows.
2. Назначить SSID вида `Klark-QuizMaster-XXXX` и случайный пароль.
3. Подключить телефон №1 и телефон №2 как к обычной Wi‑Fi сети.
4. Определить IPv4 адрес интерфейса Group Owner на ПК.
5. Убедиться, что телефоны автоматически получают IPv4 адреса.
6. Запустить backend Klark.QuizMaster на `0.0.0.0`.
7. С обоих телефонов открыть `http://<IP-ПК>` и проверить WebSocket/ответы игроков.
8. После завершения теста остановить Group Owner и освободить ресурсы.

## Архитектура для основной программы после успешного теста
Отдельный Windows-модуль `GameNetworkManager`, вызываемый Rust backend:
- проверка поддержки Wi‑Fi Direct;
- запуск/остановка Legacy AP;
- SSID/пароль;
- определение IPv4 игрового интерфейса;
- передача адреса frontend для QR;
- диагностика конфликта с Windows Mobile Hotspot/VPN/firewall;
- гарантированное выключение AP при завершении приложения.

Не использовать Python 2.7 проект как runtime-зависимость. Он пригоден только как справочный пример API.
