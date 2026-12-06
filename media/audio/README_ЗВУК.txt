Сюда кладутся 4 аудиофайла программы. Без них сборка остановится с ошибкой
«Missing media file for '...': media/audio/...». Имена должны совпадать буква в букву.

  time.mp3                                 звук таймера                          (id game.timer)
  Colorful-Flowers(chosic.com).mp3         музыка главного меню и лобби проектора (id menu.background)
  Transcendence-chosic.com_.mp3            музыка редактора и редактора тем       (id editor.background)
  shagi-v-neizvedannoe-2-8224a9.mp3        музыка паузы во время игры             (id game.pause)

Хотите другие файлы: положите их сюда и поменяйте "file" и "output" у нужной записи в media/manifest.json
(и упоминания в docs/REPOSITORY_GUIDE_RU.md). Подробности: MEDIA_AND_THEMES_WORKFLOW_RU.md.
