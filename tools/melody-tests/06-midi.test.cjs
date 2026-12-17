const assert=require("assert");const fs=require("fs");
const { parseMidi } = require("./.build/melodyMidi.js");
const notes=parseMidi(new Uint8Array(fs.readFileSync(require("path").join(__dirname,"fixtures","t.mid"))));
console.log(notes.map(n=>`${n.pitch}@${n.time.toFixed(2)}+${n.duration.toFixed(2)}`).join("  "));
assert.strictEqual(notes.length,4);                       // the drums are skipped, the chord keeps its highest note
assert.deepStrictEqual(notes.map(n=>n.pitch),[60,64,67,76]);
assert.ok(Math.abs(notes[1].time-0.5)<1e-6 && Math.abs(notes[2].time-1.0)<1e-6);   // 480 ticks at 120 bpm = 0.5 s
assert.ok(Math.abs(notes[2].duration-0.25)<1e-6);
assert.throws(()=>parseMidi(new Uint8Array([1,2,3,4,5,6,7,8])),/MIDI/);
assert.throws(()=>parseMidi(new Uint8Array(fs.readFileSync(require("path").join(__dirname,"fixtures","t.mid"))).slice(0,30)));
console.log("MIDI OK");
