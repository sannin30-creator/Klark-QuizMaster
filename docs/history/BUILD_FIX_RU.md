Исправление сборки Klark.QuizMaster v1.0.65

Исправлена синтаксическая ошибка в frontend/src/lib/utils/hostScript.ts: в выражении questionTimeSeconds добавлена закрывающая скобка.

Предупреждения Svelte об unused CSS selector не являются фатальной ошибкой сборки и сами по себе не мешают сборке.

Проверка: исправленная строка присутствует в исходниках. Полную сборку в этой среде выполнить не удалось, так как зависимости frontend/node_modules не установлены.

Для локальной проверки в папке проекта выполните:
  pnpm --dir frontend install
  pnpm --dir frontend run build
