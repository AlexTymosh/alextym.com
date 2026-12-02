"use client";
import {useEffect,useState} from "react";
import type {AuthorizedView,JsonValue} from "./wire.generated";
import styles from "./activity-space.module.css";
import old from "./preferans-ui/preferans-game.module.css";
import {UndoIcon} from "./preferans-ui/GameIcons";
import {DialogActions} from "../design-system/RoomDialog";
import {GameDialog,GameButton} from "./GameChrome.ru";
import {CardArtwork} from "./preferans-ui/CardArtwork.ru";
import {isCard} from "./preferans-ui/table-model";
import {claimVoteCopy,validSeat,trickWord} from "./preferans-copy.ru";
import {passoutHelpLabel} from "./preferans-status.ru";
import chrome from "./game-chrome.module.css";
import table from "./preferans-ui/preferans-table.module.css";
type Obj=Record<string,JsonValue>;
type Choices=Record<string,Obj[]>;
const record=(value:unknown):Obj=>value&&typeof value==="object"&&!Array.isArray(value)?value as Obj:{};
const list=(value:unknown):JsonValue[]=>Array.isArray(value)?value:[];
const route:Record<string,string>={pool:"В пулю",hill_first:"Сначала списать гору",help:"Помочь сопернику"};
const decision:Record<string,string>={vist:"Вист",pass:"Пас",half:"Полвиста"};
const mode:Record<string,string>={open:"В светлую",closed:"В тёмную"};
function label(action:string,p:Obj):string|null {
  if(action==="defense")return decision[String(p.decision)]??null;
  if(action==="mode")return mode[String(p.mode)]??null;
  if(action==="regular_reward")return p.route==="pool"?"Записать соперникам в пулю":p.route==="hill_first"?"Списать с горы":null;
  if(action==="passout_reward")return p.route==="pool"?"Записать себе в пулю":p.route==="hill_first"?"Списать с горы":route[String(p.route)]??null;
  if(action==="claim_vote"||action==="misere_vote"||action==="undo_vote")return p.approve===true?"Согласен":p.approve===false?"Не согласен":null;
  if(action==="claim_offer")return typeof p.defender_target==="number"?`Отдать ${p.defender_target}`:"Все мои!";
  const names:Record<string,string>={misere_offer:"Показать карты и предложить мизер",counter_cancel:"Снять со счётчика",counter_start:"Поставить на счётчик",final_prepare:"Подтвердить результат",final_confirm:"Подтвердить результат",without_three:"Без трёх",pass:"ПАС",here:"Здесь"};
  return names[action]??null;
}

export function PreferansCommands({view,allowed,blocked,skip,send,profiles,error="",placement="table"}:{view:AuthorizedView;allowed:Choices;blocked:boolean;skip:ReadonlySet<string>;send:(action:string,payload:Obj)=>Promise<boolean>;error?:string;profiles:{name:string|null;avatar:string|null}[];placement?:"table"|"paper"}){
  const [dialog,setDialog]=useState<"undo_request"|"score_adjust"|"sheet_discard"|null>(null);
  const [reason,setReason]=useState(""),[field,setField]=useState<"pool"|"hill"|"vist">("pool"),[seat,setSeat]=useState(0),[against,setAgainst]=useState(1),[delta,setDelta]=useState(1);
  const [replacements,setReplacements]=useState<Record<string,number>>({});
  const name=(i:number)=>profiles[i]?.name??`Игрок ${i+1}`;
  const final=record(view.view.final_settlement);
  const poolClosed=record(view.view.score).closed===true;
  const mine=view.seats.find(s=>s.seat_id===view.viewer_seat_id)?.order;
  const pairs=list(final.punch_choices).map(record).filter(p=>p.to===mine&&p.replacement===null&&typeof p.from==="number"&&typeof p.bare==="number");
  function open(value:typeof dialog){setReason(value==="undo_request"?"Случайно нажал, простите.":"");if(value==="score_adjust"&&poolClosed&&field==="pool")setField("hill");setDialog(value);}
  const available=(a:string)=>Object.prototype.hasOwnProperty.call(allowed,a);
  const currentDialog=dialog&&available(dialog)?dialog:null;
  const paper=placement==="paper";
  const paperActions=new Set(["score_adjust","sheet_discard","punch_choose","final_confirm","final_prepare"]);
  const votes=new Set(["undo_vote","claim_vote","misere_vote"]);
  const vote=paper?undefined:Object.keys(allowed).find(a=>votes.has(a));
  const control=record(view.view.controls),undo=record(control.undo),claim=record(view.view.claim),misere=record(view.view.misere_offer),declarer=view.view.declarer;
  const pending=paper?undefined:Object.keys(undo).length?"undo_vote":validSeat(claim.seat)?"claim_vote":Object.keys(misere).length?"misere_vote":undefined;
  const currentVote=vote??pending;
  const titles:Record<string,string>={undo_vote:`Запрос на отмену: ${undo.kind==="card_play"?"карты":undo.kind==="declaration"?"объявления игры":"ставки"}`,claim_vote:validSeat(claim.seat)?typeof claim.defender_target==="number"?`${name(claim.seat)} предлагает по своим. ${list(claim.voters)[0]===mine?"Тебе":name(Number(list(claim.voters)[0]))} - ${claim.defender_target} ${trickWord(claim.defender_target)}`:`${name(claim.seat)} говорит, что все взятки его`:"Все мои!",misere_vote:`${validSeat(declarer)?name(declarer):"Играющий"} · предложение сыгранного мизера`};
  const claimantLabels=claimVoteCopy(view.view.is_passout===true,record(view.view.contract).kind,declarer,claim.seat);
  const voteLabel=(action:string,p:Obj)=>action==="undo_vote"?p.approve===true?"Простить":"Отказать":action==="claim_vote"?p.approve===true?claimantLabels.approve:claimantLabels.reject:p.approve===true?`Согласен, что ${validSeat(declarer)?name(declarer):"играющий"} сыграл мизер`:"Да хрен там, играем!!!";
  const pendingVoters=list(claim.voters).filter(validSeat).filter(i=>!list(claim.approved).includes(i));
  const misereCards=validSeat(declarer)?mine===declarer?list(view.view.hand):list(record(list(view.view.open_hands).find(h=>record(h).seat===declarer)).cards):[];
  const score=record(view.view.score),rawBefore=field==="vist"?list(list(score.vists)[seat])[against]:list(score[field])[seat];
  const before=typeof rawBefore==="number"?rawBefore:null,after=before===null?null:before+delta;
  const [byOwn,setByOwn]=useState(false);
  const undoResult=record(control.undo_result),resultAt=typeof undoResult.at_ms==="number"?undoResult.at_ms:null;
  const [dismissed,setDismissed]=useState<number|null>(null);
  const [remaining,setRemaining]=useState(0);
  const budget=typeof undo.remaining_ms==="number"?undo.remaining_ms:0;
  useEffect(()=>{if(currentVote!=="undo_vote")return;const start=performance.now();const tick=()=>setRemaining(Math.max(0,Math.ceil((budget-(view.lifecycle==="running"?performance.now()-start:0))/1000)));tick();const timer=setInterval(tick,250);return()=>clearInterval(timer);},[currentVote,budget,view.revision,view.lifecycle]);
  const byOwnOptions=(allowed.claim_offer??[]).filter(p=>typeof p.defender_target==="number");
  return <><div className={styles.gameButtons}>{!paper&&byOwnOptions.length>0&&<><GameButton disabled={blocked} aria-expanded={byOwnOptions.length>1?byOwn:undefined} onClick={()=>byOwnOptions.length===1?void send("claim_offer",byOwnOptions[0]):setByOwn(x=>!x)}>По своим</GameButton>{byOwn&&byOwnOptions.length>1&&byOwnOptions.map(p=><GameButton key={String(p.defender_target)} disabled={blocked} onClick={()=>{setByOwn(false);void send("claim_offer",p);}}>Отдать {String(p.defender_target)}</GameButton>)}</>}{Object.entries(allowed).filter(([a])=>!skip.has(a)&&!votes.has(a)&&!["counter_start","counter_cancel","undo_request","score_adjust","sheet_discard","punch_choose"].includes(a)&&paperActions.has(a)===paper).flatMap(([a,variants])=>variants.filter(p=>a!=="claim_offer"||typeof p.defender_target!=="number").map((p,i)=>{const title=a==="passout_reward"&&p.route==="help"?passoutHelpLabel(validSeat(mine)?list(list(record(view.view.settlement_options).passout_targets)[mine]).filter(validSeat):[],name):a==="misere_offer"?(mine===view.view.declarer?"Показать карты и предложить что я сыграл":`Согласен, что ${name(Number(view.view.declarer))} сыграл мизер`):label(a,p);return title?<GameButton key={`${a}:${i}`} disabled={blocked} onClick={()=>void send(a,p)}>{title}</GameButton>:null;}))}</div>
    {!paper&&available("undo_request")&&<button type="button" className={old.undoIconButton} aria-label="Запросить отмену последнего действия" title="Запросить отмену последнего действия" disabled={blocked} onClick={()=>open("undo_request")}><UndoIcon/></button>}
    {paper&&<div className={styles.gameButtons}>{available("score_adjust")&&<button type="button" disabled={blocked} onClick={()=>open("score_adjust")}>Исправить запись в пульке</button>}{available("sheet_discard")&&<button type="button" disabled={blocked} onClick={()=>open("sheet_discard")}>Выкинуть листик</button>}</div>}
    {!paper&&resultAt!==null&&dismissed!==resultAt&&<div role="status" className={styles.waitingNotice}>{undoResult.outcome==="accepted"?"Тебя простили!":"Тебя не простили"} <GameButton onClick={()=>setDismissed(resultAt)}>×</GameButton></div>}
    {currentVote==="claim_vote"&&<section className={table.claimPanel} data-parity-claim="true" role="region" aria-label={titles.claim_vote}><strong>{titles.claim_vote}</strong><div className={table.claimCards}>{list(claim.cards).filter(isCard).map(c=><span key={`${c.suit}${c.rank}`}><CardArtwork card={c}/></span>)}</div><div className={table.claimVotes}>{(allowed.claim_vote??[]).map((p,i)=><GameButton key={i} disabled={blocked} onClick={()=>void send("claim_vote",p)}>{voteLabel("claim_vote",p)}</GameButton>)}</div>{pendingVoters.length>0&&<p>Ожидаем: {pendingVoters.map(name).join(", ")}</p>}</section>}
    {currentVote&&currentVote!=="claim_vote"&&<GameDialog title={titles[currentVote]}>
      {currentVote==="undo_vote"&&<><p>{validSeat(undo.requester)?name(undo.requester):"Игрок"}: {String(undo.reason??"")}</p><p>Голосов: {Object.keys(record(undo.votes)).length}/2 · Осталось: {remaining} сек.</p></>}
      {currentVote==="misere_vote"&&<div className={chrome.cards}>{misereCards.filter(isCard).map(c=><span key={`${c.suit}${c.rank}`}><CardArtwork card={c}/></span>)}</div>}
      {currentVote==="misere_vote"&&<p>Согласие защитников: {list(misere.approved).length}/2 · Ожидаем: {[0,1,2].filter(i=>i!==declarer&&!list(misere.approved).includes(i)).map(name).join(", ")}</p>}
      <DialogActions>{(allowed[currentVote]??[]).map((p,i)=><GameButton key={i} disabled={blocked} onClick={()=>void send(currentVote,p)}>{voteLabel(currentVote,p)}</GameButton>)}</DialogActions>
    </GameDialog>}
    {paper&&available("punch_choose")&&pairs.map(p=>{const from=Number(p.from),max=Number(p.bare),key=String(from),value=replacements[key]??0;return <div key={key} className={styles.setupCard}><label>Заменить голые удары от {name(from)}<input type="number" min={0} max={max} value={value} disabled={blocked} onChange={e=>setReplacements(old=>({...old,[key]:Number(e.target.value)}))}/></label><button type="button" disabled={blocked||!Number.isInteger(value)||value<0||value>max} onClick={()=>void send("punch_choose",{from,replace:value})}>Подтвердить</button></div>;})}
    {currentDialog&&!currentVote&&<GameDialog title={currentDialog==="undo_request"?"Объяснитесь, почему просите отмену":currentDialog==="score_adjust"?"Исправление пульки":"Выкинуть листик?"} onDismiss={()=>setDialog(null)}>{currentDialog!=="sheet_discard"&&<label>Причина<input value={reason} maxLength={currentDialog==="score_adjust"?30:160} onChange={e=>setReason(e.target.value)}/></label>}{currentDialog==="undo_request"&&<p>Оба соперника должны согласиться на отмену.</p>}{currentDialog==="score_adjust"&&<><label>Запись<select value={field} onChange={e=>setField(e.target.value as typeof field)}><option value="pool" disabled={poolClosed}>Пуля</option><option value="hill">Гора</option><option value="vist">Висты</option></select></label><label>Игрок<select value={seat} onChange={e=>{const next=Number(e.target.value);setSeat(next);if(against===next)setAgainst((next+1)%3);}}>{[0,1,2].map(i=><option key={i} value={i}>{name(i)}</option>)}</select></label>{field==="vist"&&<label>На кого<select value={against} onChange={e=>setAgainst(Number(e.target.value))}>{[0,1,2].filter(i=>i!==seat).map(i=><option key={i} value={i}>{name(i)}</option>)}</select></label>}<label>Изменение<input type="number" min={-1000} max={1000} value={delta} onChange={e=>setDelta(Number(e.target.value))}/></label>{before!==null&&<p aria-live="polite">Предпросмотр: {before} → {after}</p>}{list(control.adjustments).length>0&&<details><summary>Журнал последних корректировок</summary><ol>{list(control.adjustments).map((value,i)=>{const a=record(value);return <li key={i}>{validSeat(a.seat)?name(a.seat):"Игрок"}{validSeat(a.against)?` → ${name(a.against)}`:""}: {String(a.before)} → {String(a.after)}. {String(a.reason??"")}</li>;})}</ol></details>}</>}{currentDialog==="sheet_discard"&&<p>Это завершит партию с техническим проигрышем.</p>}{error&&<p role="alert">{error}</p>}<div className={styles.gameButtons}><button type="button" onClick={()=>setDialog(null)}>Отмена</button><button type="button" disabled={blocked||(currentDialog==="undo_request"&&reason.trim().length<5)||(currentDialog==="score_adjust"&&reason.length>30)||(currentDialog==="score_adjust"&&(after===null||after<0||field==="pool"&&after>Number(score.target??20)||poolClosed&&field==="pool"||!Number.isInteger(delta)||!delta||Math.abs(delta)>1000||field==="vist"&&against===seat))} onClick={()=>{const payload: Obj=currentDialog==="undo_request"?{reason:reason.trim()}:currentDialog==="sheet_discard"?{confirm:true}:{field,seat,against:field==="vist"?against:null,delta,reason:reason.trim()};void send(currentDialog,payload).then(ok=>{if(ok)setDialog(null);});}}>{currentDialog==="undo_request"?"Попросить прощения":"Подтвердить"}</button></div></GameDialog>}
  </>;
}
