"use client";
import {useEffect,useRef,useState,useSyncExternalStore,type ComponentType,type ReactNode} from "react";
import type {RealtimeChannel,RealtimeScope,RealtimeState} from "./realtime-channel";
import {nextLobbyAction,partyPolicy,StartRequest,type PartySession} from "./realtime-party-model";
import {t} from "../social/helpers";
import type {WorkspaceMedia} from "./PreferansSurface.ru";
import styles from "./realtime-party.module.css";
import {GameButton,GameMenu} from "./GameChrome.ru";
import {RoomIcon} from "../social/RoomIcon";

export type RealtimeBoardMedia=Pick<WorkspaceMedia,"media"|"people"|"profiles"|"showFps">&{audio?:import("../media/preferences").AudioPreferences};
export type RealtimeBoardProps={activityId:string;channel:RealtimeChannel;seats:PartySession["seats"];self?:string;workspace?:RealtimeBoardMedia;suspended?:boolean;finalResult?:unknown};
type Rematch={members:readonly string[];accepted:readonly string[];canOrganize:boolean;onAction:(action:"again"|"restart")=>void};
type Props={renderHeader?:(title:string,actions:ReactNode)=>ReactNode;preparation?:ReactNode;rematch?:Rematch;channel:RealtimeChannel|null;scope:RealtimeScope|null;session:PartySession|null;fresh:boolean;self?:string;watching:boolean;busy:boolean;Board:ComponentType<RealtimeBoardProps>;workspace?:RealtimeBoardMedia;controls:ReactNode;result:(close:()=>void,onResult:(value:unknown)=>void)=>ReactNode;onReady:(ready:boolean)=>void;onWatch:()=>void;onLeave:()=>Promise<boolean|null>;onRefresh:()=>void;title:string};
const EMPTY:RealtimeState=Object.freeze({phase:"idle",snapshot:null,code:null});
const noSubscribe=()=>()=>{};
const emptyState=()=>EMPTY;

/** Keep game snapshot subscriptions inside the game workspace, not MeetingPanel. */
export function RealtimeParty({channel,scope,session,fresh,self,watching,busy,Board,workspace,controls,result,onReady,onWatch,onLeave,onRefresh,title,rematch,renderHeader,preparation}:Props){
  const state=useSyncExternalStore(channel?.subscribe??noSubscribe,channel?.getSnapshot??emptyState,emptyState);
  const [leaving,setLeaving]=useState(false),[localError,setLocalError]=useState(""),[showResult,setShowResult]=useState(true);
  const [saved,setSaved]=useState<unknown>(null);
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
  const completed=policy.valid&&session?.lifecycle==="completed";
  const review=completed&&session?.result_available&&(policy.mine||watching);
  // Drop the saved chart before rendering any change of access. Restoring
  // access requires a fresh ResultCard response, even for the same activity.
  if(!review&&saved!==null)setSaved(null);
  const lounge=<GameButton disabled={busy||leaving||!scope} onClick={()=>void leave()}><RoomIcon name="door"/> В гостиную</GameButton>;
  const actions=<>
    {policy.canPause&&<GameButton onClick={pause}>{policy.paused?"Продолжить":"Пауза"}</GameButton>}
    <GameButton disabled={busy||leaving} onClick={onRefresh}>Обновить статус</GameButton>
    {controls}
  </>;
  return <section data-realtime-party="true" aria-label={title} className={styles.party}>
    {renderHeader?renderHeader(title,<GameMenu items={[{id:"manage",icon:"manage",label:t("space.game_controls"),shortLabel:"Партия",content:actions}]} actions={lounge}/>):<header><strong>{title}</strong>{actions}{lounge}</header>}
    {preparation}
    {(!policy.valid||policy.ending)&&<p role="status">{policy.ending?"Загружаем итоги партии…":"Ожидаем подтверждённый статус партии."}</p>}
    {policy.valid&&policy.preparing&&<div><ul>{session?.seats.map((seat,i)=><li key={seat.participant_id}>Игрок {i+1}: {seat.ready?"готов":"ожидаем"}</li>)}</ul>{policy.canReady&&<button type="button" onClick={()=>onReady(!policy.mine?.ready)}>{policy.mine?.ready?"Отменить готовность":"Готов играть"}</button>}{session?.can_organize&&<button type="button" disabled={!policy.canStart} onClick={start}>{state.phase==="attaching"?"Повторить запуск":"Начать партию"}</button>}</div>}
    {policy.canWatch&&<button type="button" onClick={onWatch}>Наблюдать</button>}
    {policy.canAttach&&<button type="button" onClick={attach}>{state.phase==="attaching"?"Повторить подключение":"Подключиться к партии"}</button>}
    {(localError||(!completed&&!policy.ending&&state.code))&&<p role="alert">{localError||state.code}</p>}
    <div className={styles.play}>
      {(policy.showBoard||review||policy.mediaOnly)&&channel&&scope&&session&&<div inert={busy||leaving||policy.mediaOnly} style={{minWidth:0}}><Board key={`${scope.connection}:${scope.activity}`} activityId={scope.activity} channel={channel} seats={session.seats} self={self} workspace={workspace} suspended={busy||leaving||completed||policy.mediaOnly} finalResult={policy.mediaOnly?null:review?saved:undefined}/></div>}
      {policy.valid&&session&&["completed","abandoned","archived"].includes(session.lifecycle)&&<>
        <section hidden={!showResult} className={styles.glass} role="dialog" aria-label="Итоги партии" onKeyDown={e=>{if(e.key==="Escape")setShowResult(false);}}>
          <strong role="status">{completed?"Партия завершена":"Партия прервана"}</strong>
          {session.result_available&&result(()=>setShowResult(false),setSaved)}
          {completed&&rematch&&<div data-realtime-rematch="true"><p>{t("space.next_lobby_info")}</p><button type="button" disabled={!nextAction} onClick={()=>{if(nextAction)rematch.onAction(nextAction);}}>{t(nextAction==="restart"?"space.next_lobby_open":"space.next_lobby_consent")}</button>{!nextAction&&!busy&&!leaving&&<p role="status">{t("space.rematch_wait")}</p>}</div>}
          <button type="button" disabled={busy||leaving} onClick={()=>void leave()}>В гостиную</button>
        </section>
        {!showResult&&<button className={styles.restore} type="button" onClick={()=>setShowResult(true)}>Результат</button>}
      </>}
    </div>
  </section>;
}
