const assert=require("assert");
const { MelodyRoundsEngine } = require("./.build/melodyRounds.js");
const it=(id,price,extra={})=>({id,fields:{audio:"m"+id,price,clip_seconds:10,answer_artist:"A"+id,answer_title:"T"+id,lyrics:"строки "+id,reveal_time:6,...extra}});
const pack={rounds:[{id:"r",mechanic:"categories",name:"Застолье",intro_text:"",intro_image:null,background_audio:null,background_volume:60,theme_id:"",settings:{answer_time:20,wrong_penalty:true},
 groups:[{id:"g1",name:"Песни о застолье",items:[it("1",100),it("2",200)]},{id:"g2",name:"Дискотека",items:[it("3",100),it("x",300,{audio:null})]}]}]};
const e=new MelodyRoundsEngine(pack,[{id:"A",name:"Альфа"},{id:"B",name:"Бета"}]);
e.start(); let s=e.snapshot(); assert.strictEqual(s.phase,"rules");
e.proceed(); s=e.snapshot(); assert.strictEqual(s.phase,"board"); assert.strictEqual(s.total,3);
assert.strictEqual(s.extra.board.chooserTeamId,"A"); assert.strictEqual(s.extra.board.categories.length,2); assert.strictEqual(s.extra.board.categories[1].cells.length,1); // item without audio is not on the board
e.pickCell("2"); s=e.snapshot(); assert.strictEqual(s.phase,"ready"); assert.strictEqual(s.extra.price,200); assert.strictEqual(s.extra.categoryName,"Песни о застолье"); assert.strictEqual(s.extra.lyrics,"строки 2"); assert.strictEqual(s.round,0);
e.play(); e.buzz("A"); e.judge(false); assert.strictEqual(e.snapshot().teams[0].score,-200);   // wrong answer takes the price
e.buzz("B"); e.judge(true); s=e.snapshot(); assert.strictEqual(s.teams[1].score,200); assert.strictEqual(s.phase,"reveal");
e.nextRound(); s=e.snapshot(); assert.strictEqual(s.phase,"board"); assert.strictEqual(s.extra.board.chooserTeamId,"B"); assert.strictEqual(s.extra.board.categories[0].cells[1].used,true);
e.pickCell("2"); assert.strictEqual(e.phase,"board");                      // a used note cannot be taken again
e.setChooser("A"); assert.strictEqual(e.snapshot().extra.board.chooserTeamId,"A");
e.pickCell("1"); e.play(); e.skip(); e.nextRound(); assert.strictEqual(e.phase,"board");
e.pickCell("3"); e.play(); e.buzz("A"); e.judge(true); assert.strictEqual(e.snapshot().round,2); e.nextRound();
assert.strictEqual(e.phase,"finished");                                    // every note was played
const e2=new MelodyRoundsEngine(pack,[{id:"A",name:"A"}]); e2.start(); e2.proceed(); e2.endRound(); assert.strictEqual(e2.phase,"finished");
console.log("BOARD OK");
