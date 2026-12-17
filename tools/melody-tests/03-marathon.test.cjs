const assert=require("assert");
const { MelodyRoundsEngine } = require("./.build/melodyRounds.js");
const song=(id,extra={})=>({id,fields:{audio:"m"+id,answer_title:"T"+id,answer_artist:"A"+id,...extra}});
const mk=(decks)=>({rounds:[{id:"r",mechanic:"marathon",name:"Марафон",intro_text:"Скорее!",intro_image:null,background_audio:null,background_volume:60,theme_id:"",settings:{time_seconds:60,points:100},groups:decks.map((d,i)=>({id:"g"+i,name:"Набор "+i,items:d}))}]});
const pack=mk([[song(1),song(2),song(3)],[song(4),song(5)]]);
const e=new MelodyRoundsEngine(pack,[{id:"A",name:"Альфа"},{id:"B",name:"Бета"}]);
e.start(); assert.strictEqual(e.phase,"intro"); e.proceed(); let s=e.snapshot(); assert.strictEqual(s.phase,"rules"); assert.ok(s.extra.rulesText.includes("60")); e.proceed();
s=e.snapshot(); assert.strictEqual(s.phase,"turn"); assert.strictEqual(s.extra.turn.teamName,"Альфа"); assert.strictEqual(s.extra.turn.deckSize,3);
e.proceed(); s=e.snapshot(); assert.strictEqual(s.phase,"playing"); assert.strictEqual(s.song.title,"T1"); assert.strictEqual(s.guessTime,60);
e.tick(10); assert.strictEqual(e.snapshot().elapsed,10);
assert.strictEqual(e.buzz("B"),false);                    // only the player of the turn can stop the game
assert.strictEqual(e.buzz("A"),true); e.tick(5); assert.strictEqual(e.snapshot().elapsed,10);   // the timer stands while he answers
e.judge(true); s=e.snapshot(); assert.strictEqual(s.phase,"playing"); assert.strictEqual(s.song.title,"T2"); assert.strictEqual(s.teams[0].score,100); assert.strictEqual(s.extra.turn.correct,1);
e.buzz("A"); e.judge(false); assert.strictEqual(e.snapshot().song.title,"T3"); assert.strictEqual(e.snapshot().teams[0].score,100);
e.skip(); s=e.snapshot(); assert.strictEqual(s.phase,"turn_end");                 // the set is over before the time
assert.strictEqual(s.extra.turn.correct,1); assert.strictEqual(s.extra.turn.points,100);
e.nextRound(); s=e.snapshot(); assert.strictEqual(s.phase,"turn"); assert.strictEqual(s.extra.turn.teamName,"Бета");
e.proceed(); for(let i=0;i<70;i++) e.tick(1); assert.strictEqual(e.phase,"turn_end");   // the time is out
e.nextRound(); assert.strictEqual(e.phase,"finished");
// fewer sets than players: the round is passed over
const e2=new MelodyRoundsEngine(mk([[song(1)]]),[{id:"A",name:"А"},{id:"B",name:"Б"}]); e2.start(); assert.strictEqual(e2.phase,"finished");
// a round that is passed over does not hide the next one and tells why
const p3=mk([[song(1)]]); p3.rounds.push({id:"r2",mechanic:"artist",name:"Артист",intro_text:"",intro_image:null,background_audio:null,background_volume:60,theme_id:"",settings:{points:10,answer_time:15},groups:[{id:"x",name:"",items:[{id:"q",fields:{audio:"m",answer_artist:"Z"}}]}]});
const e3=new MelodyRoundsEngine(p3,[{id:"A",name:"А"},{id:"B",name:"Б"}]); e3.start(); s=e3.snapshot(); assert.strictEqual(s.phase,"rules"); assert.strictEqual(s.extra.roundName,"Артист"); assert.ok(s.extra.notice.includes("пропущен"));
// a player is removed during his turn
const e4=new MelodyRoundsEngine(pack,[{id:"A",name:"А"},{id:"B",name:"Б"}]); e4.start(); e4.proceed(); e4.proceed(); e4.proceed(); e4.removeTeam("A"); assert.strictEqual(e4.snapshot().phase,"turn"); 
console.log("MARATHON OK");
