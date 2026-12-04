import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
async function load(path){const source=readFileSync(new URL(`../frontend/src/activities/${path}`,import.meta.url),"utf8");const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES5,module:ts.ModuleKind.ESNext},reportDiagnostics:true});assert.equal(compiled.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);return import("data:text/javascript;base64,"+Buffer.from(compiled.outputText).toString("base64"));}
const {selectTableStatus,TABLE_STATUS_PRIORITY}=await load("ui/status-priority.ts");
const {gameStatus,extraTrickLabel}=await load("preferans-status.ru.ts");
const {actorSeat}=await load("preferans-ui/table-model.ts");
const name=i=>["A","B","C"][i],bid=()=>"6♥",phase=p=>({auction:"Торговля",play:"Розыгрыш",discard:"Снос",declare:"Заказ игры",choose_mode:"Светлая или тёмная",defense_first:"Решение защиты"})[p]??"Ожидание";
const base={status:"playing",my_seat:0,turn:0,first_hand:0,phase:"auction"};
const status=(v,actor)=>gameStatus(v,actor,name,bid,phase);
test("single status respects all six priorities and restores next candidate",()=>{
 const c=Object.fromEntries(TABLE_STATUS_PRIORITY.map(k=>[k,k]));
 for(const k of TABLE_STATUS_PRIORITY){assert.deepEqual(selectTableStatus(c),{kind:k,message:k});delete c[k];}
 assert.equal(selectTableStatus(c),null);assert.deepEqual(selectTableStatus({error:"",game:"playing"}),{kind:"game",message:"playing"});
});
test("auction status ignores local input and stale first-hand marker",()=>{
 assert.equal(status(base,0),"Ход за тобой · Торговля");
 for(const change of [{expanded:true},{chosen:["card"]},{busy:true},{version:9},{first_hand:2}])assert.equal(status({...base,...change},0),"Ход за тобой · Торговля");
 assert.equal(status({...base,turn:1},1),"B · Торговля");
 assert.match(status({...base,score:{passout_level:7}},0),/^Ход за тобой · Распасы/);
 assert.match(status({...base,score:{passout_level:8}},0),/восьмерная/);
});
test("passout, contract and misere context follow authoritative controller",()=>{
 for(const level of [6,7,8])assert.equal(status({...base,phase:"play",is_passout:true,score:{passout_level:level}},0),`Ход за тобой · Распасы, ${level}-ная`);
 const contract={...base,phase:"play",declarer:2,contract:{kind:"regular",level:6,suit:"H"}};
 assert.equal(status(contract,0),"Ход за тобой · C играет 6♥");
 assert.equal(status({...contract,turn:1},1),"B · C играет 6♥");
 assert.equal(status({...contract,turn:1,controller:0},0),"Ход за тобой · C играет 6♥");
 assert.equal(gameStatus({...contract,contract:{kind:"misere"}},0,name,()=>"Мизер",phase),"Ход за тобой · C играет Мизер");
});
test("discard, declaration, defense, settlement and closed statuses",()=>{
 assert.match(status({...base,phase:"discard"},0),/Перетащи/);
 assert.equal(status({...base,phase:"declare"},0),"Ход за тобой · Заказ игры");
 assert.equal(status({...base,phase:"defense_first"},1),"B · Решение защиты");
 assert.match(status({...base,phase:"choose_mode"},0),/Выбери/);
 assert.equal(status({...base,status:"between"},null),"Новая раздача");
 assert.equal(status({...base,status:"awaiting_settlement"},null),"Подсчёт результатов");
 assert.equal(status({...base,status:"closed"},null),"Партия завершена");
});
test("server actor mapping distinguishes card owner, controller and local view",()=>{
 const current=v=>status(v,actorSeat(v));
 assert.equal(current({...base,turn:0,first_hand:2}),"Ход за тобой · Торговля");
 assert.equal(current({...base,turn:1,first_hand:0}),"B · Торговля");
 assert.match(current({...base,phase:"discard",turn:1,declarer:0}),/^Ход за тобой/);
 assert.match(current({...base,phase:"declare",turn:1,declarer:0}),/^Ход за тобой/);
 assert.match(current({...base,phase:"play",turn:1,controller:0}),/^Ход за тобой/);
 assert.doesNotMatch(current({...base,my_seat:null}),/Ход за тобой/);
 assert.equal(actorSeat({...base,controls:{paused:true}}),null);
 assert.equal(actorSeat({...base,controls:{undo:{}}}),null);
 assert.equal(actorSeat({...base,claim:{status:"pending"}}),null);
});
test("additional-trick wording preserves count and grammatical endings",()=>{
 for(const [n,label] of [[1,"ещё +1 взятку"],[2,"ещё +2 взятки"],[3,"ещё +3 взятки"],[4,"ещё +4 взятки"],[5,"ещё +5 взяток"]])assert.equal(extraTrickLabel(n),label);
});
test("one status anchor and one action bar are wired to the renderer",()=>{
 const read=p=>readFileSync(new URL(`../frontend/src/activities/${p}`,import.meta.url),"utf8");
 const table=read("preferans-ui/GameTable.ru.tsx"),surface=read("PreferansSurface.ru.tsx"),commands=read("PreferansCommands.ru.tsx"),css=read("ui/game-ui.module.css");
 assert.equal((table.match(/<TableStatus /g)||[]).length,1);
 assert.equal((table.match(/<HandActionBar /g)||[]).length,1);
 assert.doesNotMatch(table,/showFirstHand\(|Первым ходит/);
 assert.match(table,/styles\.callBubble/);assert.match(table,/aria-label="Раздающий">Р</);
 assert.match(surface,/gameStatus\(v,actorSeat\(v\)/);assert.match(surface,/selectTableStatus<ReactNode>/);
 assert.doesNotMatch(commands,/UndoResultNotice|className=\{styles\.handActions\}/);
 assert.match(commands,/extraTrickLabel\(extraTricks\(p\)\)/);
 assert.match(css,/flex-wrap:nowrap/);assert.match(css,/overflow-x:auto/);assert.match(css,/width:var\(--action-height\);min-width:var\(--action-height\);max-width:var\(--action-height\)/);
});
