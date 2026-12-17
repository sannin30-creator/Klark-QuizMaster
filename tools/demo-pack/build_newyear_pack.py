# -*- coding: utf-8 -*-
"""Собирает из newyear_data.py:
  1) пак-образец NewYear_Demo.quizler (формат пака мелодий v2) с синтезированными звуками-заглушками, простыми MIDI и картинками;
  2) текстовый сценарий docs/examples/NEWYEAR_SCENARIO_RU.md.
Запуск:  python tools/demo-pack/build_newyear_pack.py [папка_для_пака]
Нужны Python 3, numpy и Pillow (pip install numpy pillow). Реальных песен в паке нет: звуки синтезированы, чтобы образец можно было играть сразу;
для настоящей игры замените их своими фрагментами (mp3, 10-15 секунд)."""
import json, math, os, struct, sys, uuid, wave, zipfile, io, random
import numpy as np
from PIL import Image, ImageDraw
sys.path.insert(0, os.path.dirname(__file__))
import newyear_data as D

OUT_DIR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "build")
NS = uuid.UUID("6f1d2c6e-6a53-4f0e-9a1c-0c0a5b1d2025")
RATE = 16000
os.makedirs(OUT_DIR, exist_ok=True)
files = {}      # путь в архиве -> bytes
media, images = [], []
def uid(*parts): return str(uuid.uuid5(NS, "/".join(str(p) for p in parts)))

# ---- звук-заглушка: новогодний «колокольчиковый» мотив, свой для каждого вопроса -------------------------------------------------
SCALE = [0, 2, 4, 7, 9]   # пентатоника
def synth(seed, seconds):
    rnd = random.Random(str(seed))
    out = np.zeros(int(RATE * seconds), dtype=np.float64)
    t, degree, root = 0.0, rnd.randint(0, 4), rnd.choice([60, 62, 64, 65, 67])
    while t < seconds - 0.4:
        step = rnd.choice([-2, -1, -1, 0, 1, 1, 2]); degree = max(0, min(9, degree + step))
        pitch = root + SCALE[degree % 5] + 12 * (degree // 5)
        length = rnd.choice([0.25, 0.25, 0.5, 0.5, 0.75])
        f = 440 * 2 ** ((pitch - 69) / 12)
        n = int(RATE * min(1.2, length + 0.7)); x = np.arange(n) / RATE
        env = np.exp(-x * 4.5) * np.minimum(1, x * 400)
        tone = (np.sin(2 * math.pi * f * x) + 0.4 * np.sin(2 * math.pi * 2 * f * x) + 0.15 * np.sin(2 * math.pi * 3.01 * f * x)) * env
        a = int(t * RATE); b = min(len(out), a + n); out[a:b] += tone[: b - a] * 0.3
        t += length
    out /= max(1e-9, np.max(np.abs(out)))
    return out * 0.7
def wav_bytes(samples):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE)
        w.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
    return buf.getvalue()
def add_audio(key, name, seconds=12):
    uid_ = uid("audio", key); data = wav_bytes(synth(key, seconds))
    files[f"media/{uid_}"] = data
    media.append({"uuid": uid_, "name": name, "size": len(data), "type": "audio/wav", "kind": "audio"})
    return uid_

# ---- MIDI (формат 0, 120 ударов в минуту) --------------------------------------------------------------------------------------
def vlq(n):
    out = [n & 0x7F]; n >>= 7
    while n: out.append((n & 0x7F) | 0x80); n >>= 7
    return bytes(reversed(out))
def midi_bytes(notes):
    ppq = 480; ev = vlq(0) + b"\xff\x51\x03" + struct.pack(">I", 500000)[1:]
    for pitch, beats in notes:
        length = int(beats * ppq)
        ev += vlq(0) + bytes([0x90, pitch, 90]) + vlq(max(1, int(length * 0.92))) + bytes([0x80, pitch, 0]) + vlq(length - max(1, int(length * 0.92)))
    ev += vlq(0) + b"\xff\x2f\x00"
    return b"MThd" + struct.pack(">IHHH", 6, 0, 1, ppq) + b"MTrk" + struct.pack(">I", len(ev)) + ev
def add_midi(key):
    uid_ = uid("midi", key); data = midi_bytes(D.MELODIES[key])
    files[f"media/{uid_}"] = data
    media.append({"uuid": uid_, "name": f"{key}.mid", "size": len(data), "type": "audio/midi", "kind": "audio"})
    return uid_

# ---- картинки подводок ---------------------------------------------------------------------------------------------------------
PALETTE = {"warmup": ((12, 24, 64), (60, 110, 190)), "words": ((40, 20, 70), (150, 70, 150)), "tree": ((8, 40, 40), (30, 120, 90)),
           "reverse": ((50, 20, 30), (180, 80, 90)), "notes": ((15, 30, 60), (70, 90, 200)), "marathon": ((50, 30, 10), (210, 130, 40))}
def add_image(key):
    top, bottom = PALETTE[key]; w, h = 1280, 720
    im = Image.new("RGB", (w, h)); px = ImageDraw.Draw(im)
    for y in range(h):
        k = y / h; px.line([(0, y), (w, y)], fill=tuple(int(top[i] + (bottom[i] - top[i]) * k) for i in range(3)))
    rnd = random.Random(key)
    for _ in range(140):
        x, y, r = rnd.randint(0, w), rnd.randint(0, h), rnd.choice([2, 3, 4, 6]); px.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255))
    cx, base = w // 2, h - 60                                  # ёлка из трёх треугольников
    for i, (half, top_y) in enumerate([(210, base - 330), (160, base - 450), (110, base - 550)]):
        px.polygon([(cx, top_y), (cx - half, top_y + 220), (cx + half, top_y + 220)], fill=(20, 110 + i * 20, 60))
    px.rectangle([cx - 24, base - 120, cx + 24, base], fill=(90, 55, 25)); px.polygon([(cx, base - 600), (cx - 22, base - 570), (cx + 22, base - 570)], fill=(255, 210, 60))
    buf = io.BytesIO(); im.save(buf, "PNG"); uid_ = uid("image", key); files[f"images/{uid_}"] = buf.getvalue()
    images.append({"uuid": uid_, "name": f"intro_{key}.png", "size": len(buf.getvalue()), "type": "image/png"})
    return uid_

# ---- сборка пака ---------------------------------------------------------------------------------------------------------------
bg = add_audio("background", "newyear_background.wav", 16)
def item(*key, **fields): return {"id": uid("item", *key), "fields": fields}
def title_line(it): return f'{it["artist"]} — {it["title"]}'
rounds = []
for ri, r in enumerate(D.ROUNDS):
    m = r["mechanic"]; groups = []
    if m == "artist":
        items = [item(ri, i, audio=add_audio((ri, i), f'{it["title"]}.wav'), hint_text=it["hint"], clip_seconds=20, start_seconds=0, answer_artist=it["artist"], answer_title=it["title"],
                      answer_image=None, answer_audio=None, reveal_time=10, comment=f'{it["year"]}. {it["comment"]}') for i, it in enumerate(r["items"])]
        groups = [{"id": uid("group", ri), "name": "", "items": items}]
    elif m == "missing_word":
        items = [item(ri, i, audio=add_audio((ri, i), f'{it["title"]}.wav', 14), text=it["text"], answer_word=it["word"], show_blanks=True, image=None, full_text=it["full"], full_audio=None,
                      blink_reveal=True, reveal_time=10, comment=f'{it["title"]}. {it["info"]} {it["comment"]}') for i, it in enumerate(r["items"])]
        groups = [{"id": uid("group", ri), "name": "", "items": items}]
    elif m == "categories":
        for ci, cat in enumerate(r["categories"]):
            items = [item(ri, ci, i, audio=add_audio((ri, ci, i), f'{it["title"]}.wav'), price=it["price"], clip_seconds=20, start_seconds=0, answer_artist=it["artist"], answer_title=it["title"],
                          lyrics=it["lyrics"], reveal_time=10, comment=it["comment"]) for i, it in enumerate(cat["items"])]
            groups.append({"id": uid("group", ri, ci), "name": cat["name"], "items": items})
    elif m == "reverse":
        items = [item(ri, i, audio=add_audio((ri, i), f'{it["title"]}.wav', 8), hint_text=it["hint"], answer_title=it["title"], answer_artist=it["artist"], answer_image=None, answer_audio=None,
                      reveal_time=10, comment=it["comment"]) for i, it in enumerate(r["items"])]
        groups = [{"id": uid("group", ri), "name": "", "items": items}]
    elif m == "notes_bet":
        items = [item(ri, i, midi=add_midi(it["midi"]), about_text=it["about"], answer_title=it["title"], answer_artist=it["artist"], answer_audio=None, answer_image=None, reveal_time=10, comment=it["comment"])
                 for i, it in enumerate(r["items"])]
        groups = [{"id": uid("group", ri), "name": "", "items": items}]
    elif m == "marathon":
        for di, deck in enumerate(r["decks"]):
            items = [item(ri, di, i, audio=add_audio((ri, di, i), f'{it["title"]}.wav', 8), answer_title=it["title"], answer_artist=it["artist"], start_seconds=0, extra_answers="", comment="")
                     for i, it in enumerate(deck["items"])]
            groups.append({"id": uid("group", ri, di), "name": deck["name"], "items": items})
    rounds.append({"id": uid("round", ri), "mechanic": m, "name": r["name"], "intro_text": r["intro"], "intro_image": add_image(r["image"]), "background_audio": bg, "background_volume": 40,
                   "theme_id": "", "settings": r["settings"], "groups": groups})

pack = dict(D.PACK); pack["filtering"] = "Medium"; pack["rounds"] = rounds
doc = dict(pack, game_type="melody", format_version=2, created_with_version="1.14.7", images=images, media=media)
with open(os.path.join(OUT_DIR, "melody.json"), "w", encoding="utf8") as f: json.dump(doc, f, ensure_ascii=False, indent=1)
path = os.path.join(OUT_DIR, "NewYear_Demo.quizler")
with zipfile.ZipFile(path, "w", zipfile.ZIP_STORED) as z:
    z.writestr("melody.json", json.dumps(doc, ensure_ascii=False))
    for name, data in files.items(): z.writestr(name, data)
total = sum(len(g["items"]) for r in rounds for g in r["groups"])
print(f"Пак собран: {path}\n  туров: {len(rounds)}, вопросов: {total}, аудио: {len([m for m in media if m['type'] != 'audio/midi'])}, MIDI: {len([m for m in media if m['type'] == 'audio/midi'])}, картинок: {len(images)}, размер: {os.path.getsize(path) / 1048576:.1f} МБ")

# ---- текстовый сценарий -----------------------------------------------------------------------------------------------------------
L = []
w = L.append
w("# Новогодний музыкальный вечер: сценарий игры «Угадай мелодию» (образец на 50 вопросов)\n")
w("Образец показывает **все шесть механик** программы в одной игре. Он годится как тестовая игра и как презентация продукта.\n")
w("## Как пользоваться\n")
w("* Готовый пак-образец `NewYear_Demo.quizler` собирается скриптом `tools/demo-pack/build_newyear_pack.py`. В нём **синтезированные звуки-заглушки**, а не настоящие песни: так образец можно играть сразу, без вопросов авторского права.")
w("* Для настоящей игры замените заглушки своими фрагментами. Рекомендации: **mp3, 10-15 секунд**, обрезайте и подгоняйте громкость заранее в аудиоредакторе. Программа файлы не редактирует.")
w("* Тексты песен с авторскими правами здесь не приводятся. В туре «Допиши слово» использованы песни с общественным достоянием. Поле «текст для подпевания» в категориях оставлено пустым: впишите строки сами из источника, на который у вас есть права.")
w("* Фотографии не приложены: в таблицах указано, что подойдёт. Берите изображения с открытой лицензией (например, из Викисклада) или собственные и проверяйте условия использования.")
w("* Рекомендуемый состав: **три команды или три игрока** (в «Марафоне» три набора). Если игроков больше, тур «Новогодний марафон» будет пропущен.")
w("* Все факты и годы в комментариях ведущему проверьте перед публичной игрой.\n")
w("## Сводка\n")
w("| № | Тур | Механика | Вопросов | Баллы |\n| --- | --- | --- | --- | --- |")
for i, r in enumerate(D.ROUNDS, 1):
    count = len(r.get("items", [])) + sum(len(c["items"]) for c in r.get("categories", [])) + sum(len(c["items"]) for c in r.get("decks", []))
    s = r["settings"]; pts = ("цена ячейки 100-300" if r["mechanic"] == "categories" else f'{s["points"]} за верный ответ')
    w(f"| {i} | {r['name']} | {D.MECHANIC_TITLES[r['mechanic']]} | {count} | {pts} |")
w(f"| | **Итого** | | **{total}** | |\n")
w("Игра идёт в таком порядке: подводка тура (если есть) → правила → вопросы → таблица итогов тура. Фоновая музыка тура звучит во время подводки и правил.\n")
for i, r in enumerate(D.ROUNDS, 1):
    m = r["mechanic"]; s = r["settings"]
    w(f"## Тур {i}. {r['name']} ({D.MECHANIC_TITLES[m]})\n")
    w(f"**Подводка (читает ведущий):** {r['intro']}\n")
    w(f"**Правила на экране проектора:** {D.RULES[m]}\n")
    w(f"**Картинка подводки:** сгенерированная иллюстрация `intro_{r['image']}.png`. **Фоновая музыка:** {D.BACKGROUND_NOTE}, громкость 40%.\n")
    cfg = {"points": "баллы за ответ", "answer_time": "время на ответ, с", "listen_seconds": "время на вопрос, с", "wrong_penalty": "штраф за неверный ответ", "min_notes": "наименьшая ставка", "max_notes": "наибольшая ставка", "time_seconds": "время каждому игроку, с"}
    w("**Настройки тура:** " + "; ".join(f"{cfg[k]}: {'да' if v is True else v}" for k, v in s.items()) + "\n")
    if m == "artist":
        w("| № | Что искать (мелодия) | Подсказка на экране | Ответ | Комментарий ведущему | Фото |\n| --- | --- | --- | --- | --- | --- |")
        for n, it in enumerate(r["items"], 1): w(f'| {n} | {it["title"]}, {it["artist"]} ({it["year"]}) | {it["hint"]} | {it["artist"]} | {it["comment"]} | {it["photo"]} |')
    elif m == "missing_word":
        w("| № | Текст с пропуском | Пропущенное слово | Песня | Комментарий ведущему |\n| --- | --- | --- | --- | --- |")
        for n, it in enumerate(r["items"], 1): w(f'| {n} | {it["text"]} | **{it["word"]}** | {it["title"]}. {it["info"]} | {it["comment"]} |')
    elif m == "categories":
        for cat in r["categories"]:
            w(f"**Категория «{cat['name']}»**\n\n| Цена | Что искать | Ответ | Комментарий ведущему | Фото |\n| --- | --- | --- | --- | --- |")
            for it in cat["items"]: w(f'| {it["price"]} | {it["title"]} | {it["artist"]} — {it["title"]} | {it["comment"]} | {it["photo"]} |')
            w("")
    elif m == "reverse":
        w("| № | Фрагмент (будет играть наоборот) | Подсказка на экране | Ответ | Комментарий ведущему | Картинка к ответу |\n| --- | --- | --- | --- | --- | --- |")
        for n, it in enumerate(r["items"], 1): w(f'| {n} | {it["title"]} | {it["hint"]} | {it["title"]} ({it["artist"]}) | {it["comment"]} | {it["photo"]} |')
    elif m == "notes_bet":
        w("| № | MIDI (одна партия) | О чём песня (читает ведущий) | Ответ | Комментарий ведущему | Картинка к ответу |\n| --- | --- | --- | --- | --- | --- |")
        for n, it in enumerate(r["items"], 1): w(f'| {n} | `{it["midi"]}.mid` (упрощённая запись) | {it["about"]} | {it["title"]} ({it["artist"]}) | {it["comment"]} | {it["photo"]} |')
    elif m == "marathon":
        for deck in r["decks"]:
            w(f"**{deck['name']}**\n\n| № | Что искать | Ответ |\n| --- | --- | --- |")
            for n, it in enumerate(deck["items"], 1): w(f'| {n} | {it["title"]} | {it["title"]} ({it["artist"]}) |')
            w("")
    w("")
w("## Подсказки ведущему\n")
w("* Перед игрой откройте пак в режиме «Командная игра», добавьте команды и включите экран для проектора.\n* Между турами показывается таблица итогов, это удобный момент для паузы и напитков.\n* В «Музыкальной ёлке» первую ячейку лучше выбирать самой слабой команде: так разыгрывается интрига.\n* В «Угадай с N нот» попросите команды называть ставки вслух до ввода: так проще разрешать споры.\n* Для презентации продукта достаточно трёх туров: «Новогодняя разминка», «Музыкальная ёлка» и «Угадай с N нот».")
os.makedirs(os.path.join(os.path.dirname(__file__), "../../docs/examples"), exist_ok=True)
with open(os.path.join(os.path.dirname(__file__), "../../docs/examples/NEWYEAR_SCENARIO_RU.md"), "w", encoding="utf8") as f: f.write("\n".join(L) + "\n")
print("Сценарий: docs/examples/NEWYEAR_SCENARIO_RU.md")
