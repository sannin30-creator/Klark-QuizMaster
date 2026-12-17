const assert=require("assert");
const { reverseSamples, encodeWav } = require("./.build/melodyReverse.js");
const { MelodyRoundsEngine } = require("./.build/melodyRounds.js");
const r=reverseSamples([Float32Array.from([1,2,3,4]),Float32Array.from([5,6])]);
assert.deepStrictEqual(Array.from(r[0]),[4,3,2,1]); assert.deepStrictEqual(Array.from(r[1]),[6,5]);
const wav=encodeWav([Float32Array.from([0,1,-1,0.5])],8000);
assert.strictEqual(String.fromCharCode(...wav.slice(0,4)),"RIFF"); assert.strictEqual(wav.length,44+8); const dv=new DataView(wav.buffer); assert.strictEqual(dv.getInt16(46,true),32767); assert.strictEqual(dv.getInt16(48,true),-32768);
const pack={rounds:[{id:"r",mechanic:"reverse",name:"Наоборот",intro_text:"",intro_image:null,background_audio:null,background_volume:60,theme_id:"",settings:{points:150,answer_time:15,listen_seconds:25},groups:[{id:"g",name:"",items:[
 {id:"a",fields:{audio:"m1",answer_title:"Песня",answer_artist:"Артист",reveal_time:8,hint_text:"из кино"}},
 {id:"b",fields:{audio:"m2",answer_title:"Другая",answer_audio:"full2"}}]}]}]};
const e=new MelodyRoundsEngine(pack,[{id:"A",name:"А"},{id:"B",name:"Б"}]); e.start(); e.proceed(); let s=e.snapshot();
assert.strictEqual(s.phase,"ready"); assert.strictEqual(s.guessTime,25); assert.strictEqual(s.extra.mechanic,"reverse"); assert.strictEqual(s.extra.revealAudio,"m1");   // no other version: the same fragment is played as it is
e.play(); e.buzz("B"); e.judge(true); s=e.snapshot(); assert.strictEqual(s.teams[1].score,150); assert.strictEqual(s.phase,"reveal"); assert.strictEqual(s.extra.revealSeconds,8);
e.nextRound(); assert.strictEqual(e.snapshot().extra.revealAudio,"full2");                                          // another version when the author set one
console.log("REVERSE OK");
