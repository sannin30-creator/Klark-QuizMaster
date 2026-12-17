// Checks a pack of the game "Угадай мелодию" with the REAL code of the program: validation of the pack and a full play-through by the engine.
// Run: node tools/demo-pack/verify_pack.cjs [path/to/melody.json]      (needs TypeScript: pnpm --dir frontend install)
const fs = require("fs");
const path = require("path");
const Module = require("module");

let ts;
for (const candidate of [path.join(__dirname, "../../frontend/node_modules/typescript"), "typescript"]) { try { ts = require(candidate); break; } catch { /* next */ } }
if (!ts) { console.error("Не найден TypeScript."); process.exit(2); }

const utils = path.join(__dirname, "../../frontend/src/lib/utils");
const build = path.join(__dirname, ".verify-build");
fs.mkdirSync(build, { recursive: true });
const proxy = new Proxy(function () {}, { get: () => proxy, apply: () => proxy, construct: () => proxy });
const stubs = {
  fflate: {}, uuid: { v4: () => "x" }, zod: { z: proxy }, "$lib/constants": { APP_VERSION: "1.14.7", DEFAULT_MAX_PLAYERS: 5, DEFAULT_MAX_QUESTIONS: 50, MAX_MAX_PLAYERS: 10, MAX_QUESTIONS: 70, MELODY_GAME_TYPE: "melody", MIN_MAX_PLAYERS: 1, MIN_MAX_QUESTIONS: 1 },
  "$api/models": { NameFiltering: { None: "None", Low: "Low", Medium: "Medium", High: "High" } },
  "$lib/utils/melodyFormat": { createMelodyDefaults: () => ({}), fileSchema: proxy }, "$stores/imageStore": {}, "$stores/mediaStore": {}, "$stores/loadProgress": {},
  "$lib/utils/mediaMime": {}, "$stores/dialogStore.svelte.ts": {}
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request in stubs) return stubs[request];
  if (request === "$lib/utils/melodyMechanics") return originalLoad.call(this, path.join(build, "melodyMechanics.js"), parent, isMain);
  return originalLoad.call(this, request, parent, isMain);
};
for (const name of ["melodyMechanics", "melodyRounds", "melodyPackV2"]) {
  fs.writeFileSync(path.join(build, `${name}.js`), ts.transpileModule(fs.readFileSync(path.join(utils, `${name}.ts`), "utf8"), { compilerOptions: { module: "CommonJS", target: "ES2022" } }).outputText);
}
const { validateMelodyPackV2, countItems } = require(path.join(build, "melodyPackV2.js"));
const { MelodyRoundsEngine, playableRounds, countPlayableQuestions } = require(path.join(build, "melodyRounds.js"));

const file = process.argv[2] || path.join(__dirname, "build", "melody.json");
const pack = JSON.parse(fs.readFileSync(file, "utf8"));
const media = pack.media.map((item) => ({ uuid: item.uuid, blob: { size: item.size } }));
const images = pack.images.map((item) => ({ uuid: item.uuid, blob: { size: item.size } }));
const problems = validateMelodyPackV2(pack, media, images);
console.log(`Туров: ${pack.rounds.length}, вопросов: ${countItems(pack)}, играбельных туров: ${playableRounds(pack).length}, играбельных вопросов: ${countPlayableQuestions(pack)}`);
if (problems.length) { console.log("Проблемы пака:"); problems.forEach((line) => console.log(" - " + line)); process.exit(1); }
console.log("Проверка пака: без замечаний.");

// a full game: three teams, the operator always chooses the first note, the first team stops and answers correctly
const players = ["Альфа", "Бета", "Гамма"].map((name, i) => ({ id: "T" + i, name }));
const engine = new MelodyRoundsEngine(pack, players);
engine.start();
let revealed = 0, guard = 0;
const seen = new Set();
while (engine.phase !== "finished" && guard++ < 2000) {
  const s = engine.snapshot();
  seen.add(`${s.extra ? s.extra.mechanic : "-"}:${s.phase}`);
  switch (s.phase) {
    case "intro": case "rules": engine.proceed(); break;
    case "round_end": case "turn_end": engine.nextRound(); break;
    case "board": { const cell = s.extra.board.categories.flatMap((c) => c.cells).find((c) => !c.used); engine.pickCell(cell.id); break; }
    case "turn": engine.proceed(); break;
    case "ready": engine.play(); break;
    case "bets": engine.placeBets({ T0: 3, T1: 4, T2: 5 }); break;
    case "notes": engine.answerNow(); break;
    case "playing": engine.buzz(s.extra && s.extra.turn ? s.extra.turn.teamId : "T0"); break;
    case "answering": engine.judge(true); break;
    case "reveal": revealed += 1; engine.nextRound(); break;
    default: throw new Error("Неожиданная фаза: " + s.phase);
  }
}
const final = engine.snapshot();
console.log(`Игра дошла до конца: ${engine.phase === "finished"}, ответов показано: ${revealed}, итог: ` + final.teams.map((t) => `${t.name} ${t.score}`).join(", "));
fs.rmSync(build, { recursive: true, force: true });
if (engine.phase !== "finished") process.exit(1);
