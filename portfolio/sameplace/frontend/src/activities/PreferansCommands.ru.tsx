"use client";
import {useState} from "react";
import type {AuthorizedView,JsonValue} from "./wire.generated";
import styles from "./activity-space.module.css";
import old from "./preferans-ui/preferans-game.module.css";
import {UndoIcon} from "./preferans-ui/GameIcons";
import {RoomDialog,DialogActions} from "../design-system/RoomDialog";
type Obj=Record<string,JsonValue>;
type Choices=Record<string,Obj[]>;
const record=(value:unknown):Obj=>value&&typeof value==="object"&&!Array.isArray(value)?value as Obj:{};
const list=(value:unknown):JsonValue[]=>Array.isArray(value)?value:[];
const route:Record<string,string>={pool:"В пулю",hill_first:"Сначала списать гору",help:"Помочь сопернику"};
const decision:Record<string,string>={vist:"Вист",pass:"Пас",half:"Полвиста"};
const mode:Record<string,string>={open:"В открытую",closed:"В закрытую"};
function label(action:string,p:Obj):string|null {
  if(action==="defense")return decision[String(p.decision)]??null;
  if(action==="mode")return mode[String(p.mode)]??null;
  if(action==="regular_reward"||action==="passout_reward")return route[String(p.route)]??null;
  if(action==="claim_vote"||action==="misere_vote"||action==="undo_vote")return p.approve===true?"Согласен":p.approve===false?"Не согласен":null;
  if(action==="claim_offer")return typeof p.defender_target==="number"?`Предложить ${p.defender_target} взяток`:"Все мои";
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
  function open(value:typeof dialog){setReason("");if(value==="score_adjust"&&poolClosed&&field==="pool")setField("hill");setDialog(value);}
  const available=(a:string)=>Object.prototype.hasOwnProperty.call(allowed,a);
  const currentDialog=dialog&&available(dialog)?dialog:null;
  const paper=placement==="paper";
  const paperActions=new Set(["score_adjust","sheet_discard","punch_choose","final_confirm","final_prepare"]);
  const votes=new Set(["undo_vote","claim_vote","misere_vote"]);
  const vote=paper?undefined:Object.keys(allowed).find(a=>votes.has(a));
  const titles:Record<string,string>={undo_vote:"Отмена хода",claim_vote:"Предложение завершить розыгрыш",misere_vote:"Предложение мизера"};
  return <><div className={styles.gameButtons}>{Object.entries(allowed).filter(([a])=>!skip.has(a)&&!votes.has(a)&&!["counter_start","counter_cancel","undo_request","score_adjust","sheet_discard","punch_choose"].includes(a)&&paperActions.has(a)===paper).flatMap(([a,variants])=>variants.map((p,i)=>{const title=a==="misere_offer"?(mine===view.view.declarer?"Показать карты и предложить что я сыграл":`Согласен, что ${name(Number(view.view.declarer))} сыграл мизер`):label(a,p);return title?<button key={`${a}:${i}`} type="button" disabled={blocked} onClick={()=>void send(a,p)}>{title}</button>:null;}))}</div>
    {!paper&&available("undo_request")&&<button type="button" className={old.undoIconButton} aria-label="Запросить отмену последнего действия" title="Запросить отмену последнего действия" disabled={blocked} onClick={()=>open("undo_request")}><UndoIcon/></button>}
    {paper&&<div className={styles.gameButtons}>{available("score_adjust")&&<button type="button" disabled={blocked} onClick={()=>open("score_adjust")}>Исправить запись в пульке</button>}{available("sheet_discard")&&<button type="button" disabled={blocked} onClick={()=>open("sheet_discard")}>Выкинуть листик</button>}</div>}
    {vote&&<RoomDialog title={titles[vote]}><DialogActions>{allowed[vote].map((p,i)=><button key={i} type="button" disabled={blocked} onClick={()=>void send(vote,p)}>{label(vote,p)}</button>)}</DialogActions></RoomDialog>}
    {paper&&available("punch_choose")&&pairs.map(p=>{const from=Number(p.from),max=Number(p.bare),key=String(from),value=replacements[key]??0;return <div key={key} className={styles.setupCard}><label>Заменить голые удары от {name(from)}<input type="number" min={0} max={max} value={value} disabled={blocked} onChange={e=>setReplacements(old=>({...old,[key]:Number(e.target.value)}))}/></label><button type="button" disabled={blocked||!Number.isInteger(value)||value<0||value>max} onClick={()=>void send("punch_choose",{from,replace:value})}>Подтвердить</button></div>;})}
    {currentDialog&&<RoomDialog title={currentDialog==="undo_request"?"Отмена хода":currentDialog==="score_adjust"?"Исправление пульки":"Выкинуть листик?"} onDismiss={()=>setDialog(null)}>{currentDialog!=="sheet_discard"&&<label>Причина<input value={reason} maxLength={160} onChange={e=>setReason(e.target.value)}/></label>}{currentDialog==="score_adjust"&&<><label>Запись<select value={field} onChange={e=>setField(e.target.value as typeof field)}><option value="pool" disabled={poolClosed}>Пуля</option><option value="hill">Гора</option><option value="vist">Висты</option></select></label><label>Игрок<select value={seat} onChange={e=>{const next=Number(e.target.value);setSeat(next);if(against===next)setAgainst((next+1)%3);}}>{[0,1,2].map(i=><option key={i} value={i}>{name(i)}</option>)}</select></label>{field==="vist"&&<label>На кого<select value={against} onChange={e=>setAgainst(Number(e.target.value))}>{[0,1,2].filter(i=>i!==seat).map(i=><option key={i} value={i}>{name(i)}</option>)}</select></label>}<label>Изменение<input type="number" min={-1000} max={1000} value={delta} onChange={e=>setDelta(Number(e.target.value))}/></label></>}{currentDialog==="sheet_discard"&&<p>Это завершит партию с техническим проигрышем.</p>}{error&&<p role="alert">{error}</p>}<div className={styles.gameButtons}><button type="button" onClick={()=>setDialog(null)}>Отмена</button><button type="button" disabled={blocked||(currentDialog!=="sheet_discard"&&!reason.trim())||(currentDialog==="score_adjust"&&(poolClosed&&field==="pool"||!Number.isInteger(delta)||!delta||Math.abs(delta)>1000||field==="vist"&&against===seat))} onClick={()=>{const payload: Obj=currentDialog==="undo_request"?{reason:reason.trim()}:currentDialog==="sheet_discard"?{confirm:true}:{field,seat,against:field==="vist"?against:null,delta,reason:reason.trim()};void send(currentDialog,payload).then(ok=>{if(ok)setDialog(null);});}}>Подтвердить</button></div></RoomDialog>}
  </>;
}
