"use client";
import {useEffect,useRef,useState,useSyncExternalStore,type ComponentType,type ReactNode} from "react";
import type {RealtimeChannel,RealtimeScope,RealtimeState} from "./realtime-channel";
import {nextLobbyAction,partyPolicy,StartRequest,type PartySession} from "./realtime-party-model";
import {t} from "../social/helpers";
import type {WorkspaceMedia} from "./PreferansSurface.ru";

export type RealtimeBoardMedia=Pick<WorkspaceMedia,"media"|"people"|"profiles"|"showFps">&{audio?:import("../media/preferences").AudioPreferences};
export type RealtimeBoardProps={activityId:string;channel:RealtimeChannel;seats:PartySession["seats"];self?:string;workspace?:RealtimeBoardMedia;suspended?:boolean};
type Rematch={members:readonly string[];accepted:readonly string[];canOrganize:boolean;onAction:(action:"again"|"restart")=>void};
type Props={rematch?:Rematch;channel:RealtimeChannel|null;scope:RealtimeScope|null;session:PartySession|null;fresh:boolean;self?:string;watching:boolean;busy:boolean;Board:ComponentType<RealtimeBoardProps>;workspace?:RealtimeBoardMedia;controls:ReactNode;result:(close:()=>void)=>ReactNode;onReady:(ready:boolean)=>void;onWatch:()=>void;onLeave:()=>Promise<boolean|null>;onRefresh:()=>void;title:string};
const EMPTY:RealtimeState=Object.freeze({phase:"idle",snapshot:null,code:null});
const noSubscribe=()=>()=>{};
const emptyState=()=>EMPTY;

/** Keep game snapshot subscriptions inside the game workspace, not MeetingPanel. */
export function RealtimeParty({channel,scope,session,fresh,self,watching,busy,Board,workspace,controls,result,onReady,onWatch,onLeave,onRefresh,title,rematch}:Props){
  const state=useSyncExternalStore(channel?.subscribe??noSubscribe,channel?.getSnapshot??emptyState,emptyState);
  const [leaving,setLeaving]=useState(false),[localError,setLocalError]=useState(""),[showResult,setShowResult]=useState(false);
  const request=useRef<StartRequest|null>(null),leaveRequest=useRef(false);
  const mounted=useRef(false),leaveTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;if(leaveTimer.current!==null){clearTimeout(leaveTimer.current);leaveTimer.current=null;}leaveRequest.current=false;};},[]);
  const policy=partyPolicy(channel,scope,session,fresh,self,watching,state,busy||leaving);
  const nextAction=rematch?nextLobbyAction(session,self,rematch.members,rematch.accepted,rematch.canOrganize,policy.valid,busy||leaving):null;
  const autoAttach=policy.autoAttach;
  useEffect(()=>{if(autoAttach&&channel&&scope&&channel.matchesScope(scope))channel.attach();},[autoAttach,channel,scope]);
  function start(){
    if(!policy.canStart||!channel||!scope||!session||!channel.matchesScope(scope))return;
    request.current??=new StartRequest();
    setLocalError(channel.start(session.revision,request.current.for(scope,session.revision,()=>crypto.randomUUID()))?"":"Не удалось отправить запрос. Повтори попытку.");
  }
  function attach(){if(policy.canAttach&&channel&&scope&&channel.matchesScope(scope))setLocalError(channel.attach()?"":"Не удалось подключиться. Повтори попытку.");}
  function pause(){if(policy.canPause&&channel&&scope&&channel.matchesScope(scope))setLocalError(channel.pause(!policy.paused)?"":"Не удалось отправить запрос.");}
  async function leave(){
    if(leaveRequest.current||leaving||busy)return;
    leaveRequest.current=true;setLeaving(true);setLocalError("");
    try{
      const result=await onLeave();
      if(!mounted.current)return;
      if(result===false)setLocalError("Не удалось выйти. Повтори попытку.");
      if(result===true){
        // HTTP success alone does not move the location or media. Leave the
        // authorized board mounted and block another click until the snapshot
        // unmounts this workspace, or the bounded acknowledgement wait ends.
        leaveTimer.current=setTimeout(()=>{leaveTimer.current=null;leaveRequest.current=false;setLeaving(false);setLocalError("Подтверждение перехода пока не получено. Проверь текущую локацию.");},4000);
      }
    }finally{
      if(mounted.current&&leaveTimer.current===null){leaveRequest.current=false;setLeaving(false);}
    }
  }
  return <section data-realtime-party="true" aria-label={title} style={{display:"grid",gap:8,minWidth:0}}>
    <header style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:8}}><strong>{title}</strong>{controls}<button type="button" disabled={busy||leaving||!scope} onClick={()=>void leave()}>В гостиную</button><button type="button" disabled={busy||leaving} onClick={onRefresh}>Обновить статус</button></header>
    {!policy.valid&&<p role="status">Ожидаем подтверждённый статус партии.</p>}
    {policy.valid&&policy.preparing&&<div><ul>{session?.seats.map((seat,i)=><li key={seat.participant_id}>Игрок {i+1}: {seat.ready?"готов":"ожидаем"}</li>)}</ul>{policy.canReady&&<button type="button" onClick={()=>onReady(!policy.mine?.ready)}>{policy.mine?.ready?"Отменить готовность":"Готов играть"}</button>}{session?.can_organize&&<button type="button" disabled={!policy.canStart} onClick={start}>{state.phase==="attaching"?"Повторить запуск":"Начать партию"}</button>}</div>}
    {policy.canWatch&&<button type="button" onClick={onWatch}>Наблюдать</button>}
    {policy.canAttach&&<button type="button" onClick={attach}>{state.phase==="attaching"?"Повторить подключение":"Подключиться к партии"}</button>}
    {policy.canPause&&<button type="button" onClick={pause}>{policy.paused?"Продолжить":"Пауза"}</button>}
    {(localError||state.code)&&<p role="alert">{localError||state.code}</p>}
    {policy.showBoard&&channel&&scope&&session&&<div inert={busy||leaving} style={{minWidth:0}}><Board key={`${scope.connection}:${scope.activity}`} activityId={scope.activity} channel={channel} seats={session.seats} self={self} workspace={workspace} suspended={busy||leaving}/></div>}
    {policy.valid&&session&&["completed","abandoned","archived"].includes(session.lifecycle)&&<><p role="status">{session.lifecycle==="completed"?"Партия завершена":"Партия прервана"}</p>{session.result_available&&(showResult?result(()=>setShowResult(false)):<button type="button" onClick={()=>setShowResult(true)}>Результат</button>)}{session.lifecycle==="completed"&&rematch&&<div data-realtime-rematch="true"><p>{t("space.next_lobby_info")}</p><button type="button" disabled={!nextAction} onClick={()=>{if(nextAction)rematch.onAction(nextAction);}}>{t(nextAction==="restart"?"space.next_lobby_open":"space.next_lobby_consent")}</button>{!nextAction&&!busy&&!leaving&&<p role="status">{t("space.rematch_wait")}</p>}</div>}</>}
  </section>;
}
