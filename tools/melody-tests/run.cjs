// Tests of the rules of the game "Угадай мелодию" (no browser needed). Run: node tools/melody-tests/run.cjs  (or: pnpm run melody:test)
// It turns the TypeScript of the engine into plain JavaScript (with the TypeScript of the frontend) and runs every *.test.cjs here.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

function findTypescript() {
  const roots = [path.join(__dirname, "../../frontend/node_modules/typescript"), path.join(__dirname, "../../node_modules/typescript"), "typescript"];
  for (const candidate of roots) { try { return require(candidate); } catch { /* try the next one */ } }
  console.error("Не найден TypeScript. Выполните: pnpm --dir frontend install");
  process.exit(2);
}

const ts = findTypescript();
const sourceDir = path.join(__dirname, "../../frontend/src/lib/utils");
const buildDir = path.join(__dirname, ".build");
fs.mkdirSync(buildDir, { recursive: true });
for (const name of ["melodyMechanics", "melodyRounds", "melodyMidi", "melodyReverse"]) {
  const source = fs.readFileSync(path.join(sourceDir, `${name}.ts`), "utf8").replace(/\$lib\/utils\/melodyMechanics/g, "./melodyMechanics");
  fs.writeFileSync(path.join(buildDir, `${name}.js`), ts.transpileModule(source, { compilerOptions: { module: "CommonJS", target: "ES2022" } }).outputText);
}
let failed = 0;
for (const file of fs.readdirSync(__dirname).filter((entry) => entry.endsWith(".test.cjs")).sort()) {
  const result = spawnSync(process.execPath, [path.join(__dirname, file)], { encoding: "utf8" });
  const ok = result.status === 0;
  console.log(`${ok ? "ok  " : "FAIL"} ${file}${ok ? "" : "\n" + result.stderr}`);
  if (!ok) failed += 1;
}
process.exit(failed ? 1 : 0);
