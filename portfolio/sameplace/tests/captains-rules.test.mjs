import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url)),src=resolve(root,"portfolio/sameplace/frontend/src"),host=createRequire(resolve(root,"frontend/package.json")),out=mkdtempSync(join(tmpdir(),"captains-rules-"));
let model,tutorial,resultModel;
try{execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc"),"--strict","--target","ES2020","--module","commonjs","--lib","ES2020,DOM","--rootDir",src,"--outDir",out,join(src,"activities/battle-of-captains-ui/rules-model.ts"),join(src,"activities/battle-of-captains-ui/tutorial-model.ts"),join(src,"activities/battle-of-captains-ui/result-model.ts")]);model=createRequire(import.meta.url)(join(out,"activities/battle-of-captains-ui/rules-model.js"));tutorial=createRequire(import.meta.url)(join(out,"activities/battle-of-captains-ui/tutorial-model.js"));resultModel=createRequire(import.meta.url)(join(out,"activities/battle-of-captains-ui/result-model.js"));}finally{rmSync(out,{recursive:true,force:true});}
const {defaults,readRules,parseRules,resizeRules,maxBots,validateRules}=model;
test("defaults match server and one to eight human seats",()=>{for(let n=1;n<=8;n++){assert.deepEqual(readRules({},n),defaults());assert.equal(maxBots(n),8-n);}assert.equal(readRules({},0),null);assert.equal(readRules({},9),null);});
test("mixed roster and exact difficulty limits",()=>{assert.equal(readRules({bots:["Easy","Hard"]},6).bots.length,2);assert.equal(readRules({bots:["Expert"]},1),null);assert.equal(readRules({bots:["Easy"]},8),null);});
test("duration lives speed threshold and mode strict",()=>{for(const config of [{duration:29},{duration:901},{duration:true},{lives:0},{lives:11},{early_percent:0},{early_percent:100},{speed:31},{speed:257},{mode:"other"},{unknown:1}])assert.equal(readRules(config,1),null);assert.ok(readRules({duration:900,lives:null,early_percent:null,speed:256,mode:"guest"},1));});
test("reduce bots when human seat count increases; preserve difficulty order",()=>{const raw=JSON.stringify({duration:200,bots:["Easy","Normal","Hard"]});assert.deepEqual(JSON.parse(resizeRules(raw,6)),{duration:200,bots:["Easy","Normal"]});assert.equal(resizeRules(raw,4),raw);assert.equal(resizeRules("bad",4),"bad");});
test("server threshold feasibility at map size and no coercion",()=>{assert.equal(defaults().speed,82);for(let n=1;n<=8;n++){const water=[651,1279,1619,2738,2659,3216,4891,5467][n-1];assert.equal(model.waterCells(n),water);for(let percent=1;percent<100;percent++)assert.equal(!!readRules({early_percent:percent},n),100*(water-4*(n-1))>percent*water);}assert.equal(readRules({duration:"120"},1),null);});
test("template data stays strict and invalid values report an error",()=>{assert.deepEqual(parseRules("{}",1),defaults());assert.equal(parseRules("[]",1),null);assert.equal(parseRules("bad",1),null);assert.equal(validateRules({},1),null);assert.ok(validateRules({bots:["Easy"]},8));});

const {initialLesson,moveLesson,answerLesson,lessonCells,directionForKey,MOVES,BASE,CAPTURE,ROUTE}=tutorial;
test("tutorial only changes ownership after the entire guided route closes",()=>{
  let state=initialLesson();
  for(const direction of MOVES.slice(0,-1)){state=moveLesson(state,direction);assert.equal(state.phase,"route");assert.deepEqual(lessonCells(state).owned,BASE);}
  state=moveLesson(state,MOVES.at(-1));assert.equal(state.phase,"cut");assert.deepEqual(lessonCells(state).owned,[...BASE,...CAPTURE]);assert.ok(BASE.includes(ROUTE.at(-1)));assert.equal(lessonCells(state).path.length,0);
});
test("wrong moves and answers cannot skip the lesson",()=>{
  let state=initialLesson();assert.equal(answerLesson(state,true),state);state=moveLesson(state,"left");assert.equal(state.step,0);assert.equal(state.mistake,true);
  for(const direction of MOVES)state=moveLesson(state,direction);
  state=answerLesson(state,false);assert.equal(state.phase,"cut");assert.equal(state.mistake,true);
  state=answerLesson(state,true);assert.equal(state.phase,"guest");assert.equal(moveLesson(state,"up"),state);
  state=answerLesson(state,false);assert.equal(state.phase,"guest");state=answerLesson(state,true);assert.equal(state.phase,"done");assert.equal(answerLesson(state,true),state);
});
test("tutorial physical keyboard codes and restart",()=>{
  for(const [code,expected] of [["KeyW","up"],["ArrowUp","up"],["KeyD","right"],["ArrowRight","right"],["KeyS","down"],["ArrowDown","down"],["KeyA","left"],["ArrowLeft","left"],["Space",null],["Tab",null]])assert.equal(directionForKey(code),expected);
  const first=initialLesson();assert.deepEqual(initialLesson(),first);assert.notEqual(moveLesson(first,"right"),first);assert.equal(first.step,0);
});
test("teaching route is adjacent and stays within the board",()=>{
  for(let i=1;i<ROUTE.length;i++){const a=ROUTE[i-1],b=ROUTE[i];assert.equal(Math.abs(a%7-b%7)+Math.abs(Math.floor(a/7)-Math.floor(b/7)),1);assert.ok(b>=0&&b<35);}
  assert.equal(new Set([...BASE,...CAPTURE]).size,BASE.length+CAPTURE.length);
});

const {readCaptainsResult,resultRows,resultDuration}=resultModel;
const resultPlayer=(seat,changes={})=>({seat,bot:null,status:"alive",area:20,peak:30,largest:10,deaths:0,kills:1,...changes});
const savedResult=(changes={})=>({reason:"time",category:"human_only",ticks:3600,water:100,winners:[1],players:[resultPlayer(0,{area:10}),resultPlayer(1,{area:30})],...changes});
test("result displays server winners, including tied eligible bots, without deriving a winner",()=>{
  const value=readCaptainsResult(savedResult({category:"mixed",winners:[0,1],players:[resultPlayer(0),resultPlayer(1,{bot:"Hard"})]}));
  assert.deepEqual(resultRows(value).map(r=>[r.seat,r.winner]),[[0,true],[1,true]]);
  assert.deepEqual(readCaptainsResult(savedResult({winners:[0]})).winners,[0]);
});
test("result denominator and time use saved water and ticks",()=>{
  const r=resultRows(readCaptainsResult(savedResult({water:200,ticks:1799})))[1];
  assert.deepEqual([r.share,r.peakShare,r.largestShare],[15,15,5]);assert.equal(resultDuration(1799),"0:59");assert.equal(resultDuration(3600),"2:00");
});
test("match places use area, cuts and competition ties; retired boats are unranked",()=>{
  const players=[resultPlayer(0),resultPlayer(1,{kills:2}),resultPlayer(2,{kills:2}),resultPlayer(3,{status:"dnf"})];
  const value=readCaptainsResult(savedResult({players,winners:[1,2]}));
  assert.deepEqual(resultRows(value).map(row=>row.place),[3,1,1,null]);
});
test("all eliminated or departed is no winner; departed area remains visible",()=>{
  const value=readCaptainsResult(savedResult({reason:"no_survivors",winners:[],players:[resultPlayer(0,{status:"dnf"}),resultPlayer(1,{status:"eliminated"})]}));
  assert.ok(value);assert.ok(resultRows(value).every(r=>!r.winner));assert.equal(resultRows(value)[0].share,20);
});
test("result rejects private fields, duplicate seats/winners and malformed counters",()=>{
  for(const value of [null,[],savedResult({seed:1}),savedResult({winners:[1,1]}),savedResult({winners:[2]}),savedResult({category:"training"}),savedResult({water:0}),savedResult({water:39}),savedResult({ticks:-1}),savedResult({players:[resultPlayer(0,{uid:"private"}),resultPlayer(1)]}),savedResult({players:[resultPlayer(0),resultPlayer(0)]}),savedResult({players:[resultPlayer(0,{kills:true}),resultPlayer(1)]}),savedResult({players:[resultPlayer(0),resultPlayer(1,{status:"dnf"})]})])assert.equal(readCaptainsResult(value),null);
});
test("training and eight seats preserve the server category and detach the saved result",()=>{
  const single=savedResult({category:"training",players:[resultPlayer(0)],winners:[0]});assert.ok(readCaptainsResult(single));
  const eight=savedResult({water:1000,players:Array.from({length:8},(_,seat)=>resultPlayer(seat)),winners:[0]});const parsed=readCaptainsResult(eight);assert.equal(parsed.players.length,8);parsed.players[0].area=0;parsed.winners.length=0;assert.equal(eight.players[0].area,20);assert.deepEqual(eight.winners,[0]);
});
