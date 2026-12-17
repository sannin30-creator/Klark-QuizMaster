const assert=require("assert");
const { MelodyRoundsEngine, gapMaskOf, needsRoundsEngine, playableRounds } = require("./.build/melodyRounds.js");
const item=(id,f)=>({id,fields:f});
const pack={rounds:[
 {id:"r1",mechanic:"artist",name:"Исполнители",intro_text:"Первый тур!",intro_image:null,background_audio:"bg",background_volume:50,theme_id:"",settings:{points:100,answer_time:15},groups:[{id:"g",name:"",items:[
   item("a1",{audio:"m1",answer_artist:"Ротару",answer_title:"Лаванда",clip_seconds:10,reveal_time:7,hint_text:"летнее"}),
   item("a2",{audio:null,answer_artist:"Нет аудио"}),
   item("a3",{audio:"m3",answer_artist:"Леонтьев",answer_title:"Дельфины",clip_seconds:0})]}]},
 {id:"r2",mechanic:"missing_word",name:"Слово",intro_text:"",intro_image:null,background_audio:null,background_volume:60,theme_id:"",settings:{points:50,answer_time:15,listen_seconds:20},groups:[{id:"g2",name:"",items:[
   item("w1",{audio:"m4",text:"Ой, мороз, мороз, не морозь ___",answer_word:"меня",show_blanks:true,blink_reveal:true,full_text:"не морозь меня",reveal_time:5})]}]},
 {id:"r3",mechanic:"notes_bet",name:"Ноты",intro_text:"",intro_image:null,background_audio:null,background_volume:60,theme_id:"",settings:{},groups:[{id:"g3",name:"",items:[item("n1",{midi:"x"})]}]}
]};
assert.strictEqual(gapMaskOf("Ёлка-палка"),"_ _ _ _ - _ _ _ _ _");
assert.ok(needsRoundsEngine(pack));
assert.strictEqual(playableRounds(pack).length,2);          // notes_bet is not played yet, an item without audio is skipped
const e=new MelodyRoundsEngine(pack,[{id:"A",name:"Альфа"},{id:"B",name:"Бета"}]);
assert.strictEqual(e.phase,"lobby"); e.start();
let s=e.snapshot();
assert.strictEqual(s.phase,"intro"); assert.strictEqual(s.extra.roundName,"Исполнители"); assert.strictEqual(s.extra.introText,"Первый тур!"); assert.strictEqual(s.total,3);
assert.strictEqual(s.song,null);
e.proceed(); s=e.snapshot(); assert.strictEqual(s.phase,"rules"); assert.ok(s.extra.rulesText.includes("100"));
e.nextRound(); s=e.snapshot(); assert.strictEqual(s.phase,"ready"); assert.strictEqual(s.song.title,"Ротару"); assert.strictEqual(s.guessTime,10); assert.strictEqual(s.round,0);
assert.strictEqual(s.extra.revealSeconds,7); assert.strictEqual(s.extra.promptBefore,"летнее");
e.play(); assert.strictEqual(e.phase,"playing");
assert.strictEqual(e.buzz("A"),true); e.judge(false);                         // wrong: back to playing, A is out
assert.strictEqual(e.phase,"playing"); assert.strictEqual(e.buzz("A"),false);
assert.strictEqual(e.buzz("B"),true); e.judge(true);
s=e.snapshot(); assert.strictEqual(s.phase,"reveal"); assert.strictEqual(s.teams.find(t=>t.id==="B").score,100); assert.strictEqual(s.result.points,100);
e.nextRound(); s=e.snapshot(); assert.strictEqual(s.phase,"ready"); assert.strictEqual(s.song.title,"Леонтьев"); assert.strictEqual(s.guessTime,30); assert.strictEqual(s.round,1);
e.play(); for(let i=0;i<40;i++) e.tick(1);                                     // time runs out
assert.strictEqual(e.phase,"reveal"); assert.strictEqual(e.snapshot().result.kind,"timeout");
e.nextRound(); assert.strictEqual(e.phase,"round_end"); assert.strictEqual(e.snapshot().extra.roundName,"Исполнители");   // standings between the rounds
e.nextRound(); s=e.snapshot();                                                 // round 2 has no intro: straight to rules
assert.strictEqual(s.phase,"rules"); assert.strictEqual(s.extra.roundName,"Слово");
e.proceed(); s=e.snapshot(); assert.strictEqual(s.phase,"ready");
assert.strictEqual(s.extra.promptBefore,"Ой, мороз, мороз, не морозь "); assert.strictEqual(s.extra.gapMask,"_ _ _ _"); assert.strictEqual(s.guessTime,20); assert.strictEqual(s.extra.blink,true);
e.play(); e.buzz("A"); e.judge(true);
s=e.snapshot(); assert.strictEqual(s.teams.find(t=>t.id==="A").score,50);
e.nextRound(); assert.strictEqual(e.phase,"finished");
// skip + pause
const e2=new MelodyRoundsEngine(pack,[{id:"A",name:"А"}]); e2.start(); e2.proceed(); e2.proceed(); e2.play(); e2.pause(true); assert.strictEqual(e2.tick(5),false); assert.strictEqual(e2.snapshot().elapsed,0); e2.pause(false); e2.skip(); assert.strictEqual(e2.snapshot().result.kind,"skipped");
console.log("ALL OK");
