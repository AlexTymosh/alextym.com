"use client";
import {useState} from "react";
import {RoomDialog,DialogActions} from "../design-system/RoomDialog";
import {t} from "../social/helpers";
import type {JsonValue,SessionIntent,SessionSummary} from "./wire.generated";

type Person={id:string;nickname:string};
type Intent=(session:SessionSummary,action:SessionIntent["action"],extra?:Pick<SessionIntent,"target"|"seat_id"|"roster"|"early_rated_choices">)=>void;
const object=(v:JsonValue|undefined):Record<string,JsonValue>|undefined=>v!==null&&typeof v==="object"&&!Array.isArray(v)?v:undefined;
const rows=(v:JsonValue|undefined)=>Array.isArray(v)?v.flatMap(x=>{const row=object(x);return row?[row]:[];}):[];
const integer=(x:JsonValue|undefined):x is number=>typeof x==="number"&&Number.isSafeInteger(x);
function playerName(session:SessionSummary,people:Person[],seat:number){return people.find(p=>p.id===session.seats[seat]?.participant_id)?.nickname??`#${seat+1}`;}

export function PreferansEarlyRatedResults({result,session,people}:{result:JsonValue|undefined;session:SessionSummary;people:Person[]}){
  const value=object(result);
  if(!value||value.reason!=="early_rated")return null;
  const players=rows(value.players);
  return <div><p>{"\u0414\u043e\u0441\u0440\u043e\u0447\u043d\u044b\u0439 \u0440\u0435\u0439\u0442\u0438\u043d\u0433\u043e\u0432\u044b\u0439 \u0440\u0435\u0437\u0443\u043b\u044c\u0442\u0430\u0442."}{value.punches_confirmed===false&&" \u0413\u043e\u043b\u044b\u0435 \u0438 \u043e\u0431\u044b\u0447\u043d\u044b\u0435 \u0443\u0434\u0430\u0440\u044b \u2014 \u043f\u0440\u0435\u0434\u0432\u0430\u0440\u0438\u0442\u0435\u043b\u044c\u043d\u044b\u0435 \u0434\u043e \u0432\u044b\u0431\u043e\u0440\u0430 \u0432\u0441\u0435\u0445 \u0438\u0433\u0440\u043e\u043a\u043e\u0432."}</p><table><thead><tr><th>{"\u0418\u0433\u0440\u043e\u043a"}</th><th>{"\u041f\u0443\u043b\u044f"}</th><th>{"\u0413\u043e\u0440\u0430"}</th><th>{"\u0412\u0438\u0441\u0442\u044b"}</th><th>{"\u041c\u0435\u0441\u0442\u043e"}</th><th>{"\u0413\u043e\u043b\u044b\u0445 \u043f\u043e\u043b\u0443\u0447\u0435\u043d\u043e"}</th><th>{"\u041e\u0431\u044b\u0447\u043d\u044b\u0445 \u043f\u043e\u043b\u0443\u0447\u0435\u043d\u043e"}</th></tr></thead><tbody>{players.map(p=>integer(p.seat)?<tr key={p.seat}><th scope="row">{playerName(session,people,p.seat)}</th><td>{String(p.pool??"-")}</td><td>{String(p.hill??"-")}</td><td>{String(p.net_vists??"-")}</td><td>{String(p.place??"-")}</td><td>{String(p.bare_received??"-")}</td><td>{String(p.ordinary_received??"-")}</td></tr>:null)}</tbody></table><p>{"\u041f\u043e\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0451\u043d\u043d\u044b\u0445 \u0440\u0430\u0437\u0434\u0430\u0447:"} {String(value.rounds??0)}</p></div>;
}

export function PreferansEarlyRatedVote({session,self,people,disabled,intent}:{session:SessionSummary;self:string|undefined;people:Person[];disabled:boolean;intent:Intent}){
  const [selection,setSelection]=useState<Record<string,string>>({});
  const [hidden,setHidden]=useState(false);
  const seat=session.seats.findIndex(s=>s.participant_id===self);
  const pending=rows(session.early_rated_preview?.punch_choices).flatMap(p=>p.to===seat&&p.replacement===null&&integer(p.from)&&integer(p.bare)&&p.bare>0?[{from:p.from,bare:p.bare}]:[]);
  const choices:Record<string,JsonValue>={};
  let valid=true;
  for(const p of pending){const raw=selection[String(p.from)]??"0";const n=Number(raw);if(raw.trim()===""||!Number.isSafeInteger(n)||n<0||n>p.bare)valid=false;else choices[String(p.from)]=n;}
  if(hidden)return <button type="button" onClick={()=>setHidden(false)}>{"\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u0433\u043e\u043b\u043e\u0441\u043e\u0432\u0430\u043d\u0438\u0435"}</button>;
  return <RoomDialog title={"\u0414\u043e\u0441\u0440\u043e\u0447\u043d\u043e \u0437\u0430\u0432\u0435\u0440\u0448\u0438\u0442\u044c \u0438\u0433\u0440\u0443 \u0441 \u0440\u0435\u0439\u0442\u0438\u043d\u0433\u043e\u043c"} onDismiss={()=>setHidden(true)}>
    <p>{"\u0423\u0447\u0438\u0442\u044b\u0432\u0430\u044e\u0442\u0441\u044f \u0442\u043e\u043b\u044c\u043a\u043e \u043f\u043e\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0451\u043d\u043d\u044b\u0435 \u0437\u0430\u043f\u0438\u0441\u0438. \u0425\u043e\u0434 \u0438\u043b\u0438 \u0438\u0437\u043c\u0435\u043d\u0435\u043d\u0438\u0435 \u0441\u0447\u0451\u0442\u0430 \u043e\u0442\u043c\u0435\u043d\u044f\u0435\u0442 \u0433\u043e\u043b\u043e\u0441\u043e\u0432\u0430\u043d\u0438\u0435. \u0414\u043b\u044f \u0437\u0430\u0432\u0435\u0440\u0448\u0435\u043d\u0438\u044f \u043d\u0443\u0436\u043d\u044b \u0433\u043e\u043b\u043e\u0441\u0430 \u0432\u0441\u0435\u0445 \u0438\u0433\u0440\u043e\u043a\u043e\u0432."}</p>
    <PreferansEarlyRatedResults result={session.early_rated_preview??undefined} session={session} people={people}/>
    {session.early_rated_expires_ms&&<p>{"\u0414\u043e:"} {new Date(session.early_rated_expires_ms).toLocaleTimeString()}</p>}
    {session.can_vote?<>{pending.map(p=><label key={p.from}>{playerName(session,people,p.from)}: {"\u0437\u0430\u043c\u0435\u043d\u0438\u0442\u044c \u0433\u043e\u043b\u044b\u0445 \u0443\u0434\u0430\u0440\u043e\u0432 \u043d\u0430 \u043e\u0431\u044b\u0447\u043d\u044b\u0435 (1 = 10)"} (0–{p.bare})<input type="number" min={0} max={p.bare} step={1} value={selection[String(p.from)]??"0"} disabled={disabled} onChange={e=>setSelection(old=>({...old,[String(p.from)]:e.target.value}))}/></label>)}<DialogActions><button type="button" disabled={disabled||!valid} onClick={()=>intent(session,"early_rated_accept",{early_rated_choices:choices})}>{t("activity.accept")}</button><button type="button" disabled={disabled} onClick={()=>intent(session,"early_rated_decline")}>{t("activity.decline")}</button></DialogActions></>:<p role="status">{"\u041e\u0436\u0438\u0434\u0430\u0435\u043c \u0440\u0435\u0448\u0435\u043d\u0438\u044f \u043e\u0441\u0442\u0430\u043b\u044c\u043d\u044b\u0445 \u0438\u0433\u0440\u043e\u043a\u043e\u0432."}</p>}
  </RoomDialog>;
}
