const assert=require("assert");
const { MelodyRoundsEngine, gapMaskOf } = require("./.build/melodyRounds.js");
const q=(id)=>({id,fields:{midi:"mid"+id,about_text:"О чём-то "+id,answer_title:"T"+id,answer_artist:"A"+id,reveal_time:5,answer_audio:"full"+id}});
const pack={rounds:[{id:"r",mechanic:"notes_bet",name:"Ноты",intro_text:"",intro_image:null,background_audio:null,background_volume:60,theme_id:"",settings:{points:300,min_notes:2,max_notes:10,answer_time:20},groups:[{id:"g",name:"",items:[q(1),q(2),{id:"bad",fields:{midi:null,answer_title:"x"}}]}]}]};
const e=new MelodyRoundsEngine(pack,[{id:"A",name:"А"},{id:"B",name:"Б"},{id:"C",name:"В"}]);
e.start(); let s=e.snapshot(); assert.strictEqual(s.phase,"rules"); assert.ok(s.extra.rulesText.includes("от 2 до 10")); assert.strictEqual(s.total,2);
e.proceed(); s=e.snapshot(); assert.strictEqual(s.phase,"ready"); assert.strictEqual(s.song.audio,null); assert.strictEqual(s.extra.midi,"mid1"); assert.strictEqual(s.extra.promptBefore,"О чём-то 1");
e.play(); assert.strictEqual(e.phase,"bets");
assert.strictEqual(e.placeBets({A:1,B:99}),false);                       // out of the allowed range
assert.strictEqual(e.placeBets({A:5,B:3,C:3}),true);                      // ties are ordered by the order of the teams
s=e.snapshot(); assert.strictEqual(s.phase,"notes"); assert.deepStrictEqual(s.extra.notes.bets.map(b=>b.teamId+b.bet),["B3","C3","A5"]); assert.strictEqual(s.extra.notes.attemptTeamName,"Б"); assert.strictEqual(s.extra.notes.attemptBet,3);
const t0=s.extra.notes.playToken; e.replay(); assert.strictEqual(e.snapshot().extra.notes.playToken,t0+1);
e.answerNow(); assert.strictEqual(e.phase,"answering"); assert.strictEqual(e.snapshot().buzzedTeamId,"B");
e.judge(false); s=e.snapshot(); assert.strictEqual(s.phase,"notes"); assert.strictEqual(s.extra.notes.attemptTeamName,"В"); assert.strictEqual(s.extra.notes.attemptNumber,2); assert.ok(s.extra.notes.playToken>t0+1);
e.answerNow(); e.judge(false); s=e.snapshot(); assert.strictEqual(s.extra.notes.attemptBet,5);
e.answerNow(); e.judge(true); s=e.snapshot(); assert.strictEqual(s.phase,"reveal"); assert.strictEqual(s.teams[0].score,300); assert.strictEqual(s.extra.revealAudio,"full1"); assert.strictEqual(s.extra.answerMain,"T1");
e.nextRound(); assert.strictEqual(e.phase,"ready"); e.play(); e.placeBets({B:4}); e.answerNow(); e.judge(false);
assert.strictEqual(e.phase,"reveal"); assert.strictEqual(e.snapshot().result.kind,"timeout");           // nobody guessed
e.nextRound(); assert.strictEqual(e.phase,"finished");
// skip while betting, removing the team whose attempt is on
const e2=new MelodyRoundsEngine(pack,[{id:"A",name:"А"},{id:"B",name:"Б"}]); e2.start(); e2.proceed(); e2.play(); e2.placeBets({A:2,B:6}); e2.removeTeam("A");
assert.strictEqual(e2.phase,"notes"); assert.strictEqual(e2.snapshot().extra.notes.attemptTeamId,"B"); e2.skip(); assert.strictEqual(e2.snapshot().result.kind,"skipped");
console.log("NOTES OK");
