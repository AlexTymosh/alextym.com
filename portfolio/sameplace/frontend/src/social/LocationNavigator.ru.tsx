"use client";
import {useEffect,useRef,useState} from "react";
import {roomRequest,RoomRequestError,type Room} from "../rooms/client";
import {DialogActions} from "../design-system/RoomDialog";
import {RoomSidePanel} from "../design-system/RoomSidePanel.ru";
import {RoomIcon} from "./RoomIcon";
import {command,failure,t} from "./helpers";
import {transitionProof} from "./transition-proof";
import {localChatScope} from "./local-chat";
import {activityName} from "../activities/client-adapters";
import {departureNeedsConfirmation,locationNavigation,type LocationAction,type NavigationModel,type NavigationRow} from "./location-navigation";
import type {Snapshot} from "./types";
import type {ActivityUpdate} from "../activities/live-projection";
import styles from "./location-navigation.module.css";

export function confirmGameDeparture(activityId:string|null|undefined,lifecycle:string|undefined,role:string|undefined):boolean{
  return !departureNeedsConfirmation(activityId,lifecycle,role)||window.confirm("Партия ещё не закончена. Твой выход может приостановить игру или повлиять на её результат. Перейти?");
}
/** Explicit root exit always confirms. In-game warning replaces the generic question, not a second prompt. */
export function confirmRoomDeparture(activityId:string|null|undefined,lifecycle:string|undefined,role:string|undefined):boolean{
  return departureNeedsConfirmation(activityId,lifecycle,role)?confirmGameDeparture(activityId,lifecycle,role):window.confirm(t("room.leave_confirm"));
}
function title(row:NavigationRow){return row.kind==="activity"?activityName(row.moduleId??""):row.kind==="lounge"?"Гостиная":row.kind==="gossip"?"Уединение":"Игровой стол";}
type ResolveDeparture=(activityId:string,id:string,connection:string)=>{lifecycle:string;role:string}|null;
function Navigator({snapshot,model,room,packet,onCatalogue,onLeaveIntent,onGossipLeaveIntent,onLeaveRejected,open,onClose,resolveDeparture}:{open:boolean;onClose:()=>void;snapshot:Snapshot;model:NavigationModel;room:Room;packet:ActivityUpdate|null;onCatalogue:()=>void;onLeaveIntent:()=>void;onGossipLeaveIntent:()=>void;onLeaveRejected:(id:string,connection:string)=>void;resolveDeparture?:ResolveDeparture}){
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const active=useRef<AbortController|null>(null);
  const retry=useRef<{key:string;requestId:string}|null>(null);
  useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
  async function move(action:LocationAction){
    if(active.current)return;
    if(action.kind==="leave-activity"){
      const activityId=model.current.activityId;
      const realtime=activityId?resolveDeparture?.(activityId,action.id,action.connection):null;
      const currentPacket=activityId&&packet?.session?.activity_id===activityId?packet:null;
      if(!confirmGameDeparture(activityId,realtime?.lifecycle??currentPacket?.session?.lifecycle,realtime?.role??currentPacket?.view?.role))return;
    }
    const key=JSON.stringify(action);
    const requestId=retry.current?.key===key?retry.current.requestId:command().request_id;
    const transition=transitionProof(snapshot,requestId);
    if(!transition){setError(failure(new RoomRequestError(409,"RETRY_REALTIME")));return;}
    retry.current={key,requestId};
    const abort=new AbortController();active.current=abort;setBusy(true);setError("");
    const timeout=setTimeout(()=>abort.abort(),12000);
    try{
      if(action.kind==="leave-activity"){
        onLeaveIntent();
        await roomRequest(`rooms/${room.slug}/activity/space`,{action:"leave",space_id:action.id,connection_id:action.connection,transition},abort.signal);
      }else if(action.kind==="accept-activity"){
        await roomRequest(`rooms/${room.slug}/activity/space`,{action:"answer",space_id:action.id,connection_id:action.connection,accept:true,transition},abort.signal);
      }else if(action.kind==="accept-gossip"){
        await roomRequest(`rooms/${room.slug}/location/answer`,{request_id:requestId,proposal_id:action.id,accept:true,transition},abort.signal);
      }else{
        if(model.current.kind==="gossip")onGossipLeaveIntent();
        await roomRequest(`rooms/${room.slug}/location/move`,{request_id:requestId,location:"lounge",transition},abort.signal);
      }
      if(active.current===abort&&!abort.signal.aborted){
        // Do not switch media or fabricate a location from an HTTP response.
        // The authoritative snapshot changes the key and closes this dialog.
        setError("Переход принят. Ожидаем обновления комнаты.");
        await new Promise<void>(resolve=>{
          if(abort.signal.aborted){resolve();return;}
          const done=()=>{clearTimeout(wait);abort.signal.removeEventListener("abort",done);resolve();};
          const wait=setTimeout(done,4000);
          abort.signal.addEventListener("abort",done,{once:true});
        });
        if(active.current===abort&&!abort.signal.aborted)setError("Подтверждение локации пока не получено. Проверь текущую комнату перед повторной попыткой.");
      }
    }catch(cause){
      if(active.current!==abort)return;
      if(cause instanceof RoomRequestError&&cause.status>=400&&cause.status<500&&cause.status!==408&&cause.status!==429)retry.current=null;
      if(action.kind==="leave-activity"&&cause instanceof RoomRequestError&&cause.status>=400&&cause.status<500&&cause.status!==408&&cause.status!==429){onLeaveRejected(action.id,action.connection);}
      setError(abort.signal.aborted?"Подтверждение перехода не получено. Проверь текущую локацию перед повторной попыткой.":failure(cause));
    }finally{clearTimeout(timeout);if(active.current===abort){active.current=null;setBusy(false);}}
  }
  return <RoomSidePanel kind="locations" title="Локации" open={open} onClose={onClose} blocked={busy}>
      <div className={styles.rows}>
        {model.rows.map(row=><div key={row.id} className={styles.row} aria-current={row.current?"location":undefined}>
          <RoomIcon name={row.kind==="lounge"?"interior":row.kind==="gossip"?"chat":"games"}/><div><strong>{title(row)}</strong><small>{row.current?"Ты здесь":row.action?.kind.startsWith("accept")?"Приглашение":"Доступная локация"}{row.count!==undefined?` · ${row.count} чел.`:""}</small></div>
          {row.action&&<button type="button" disabled={busy} onClick={()=>void move(row.action!)}>{row.kind==="lounge"?"В гостиную":"Перейти"}</button>}
        </div>)}
      </div>
      {!model.catalogue&&model.current.kind!=="lounge"&&<p className={styles.note}>Другую активность пока можно выбрать из гостиной. Одновременные игровые локации ещё не поддерживаются.</p>}
      {error&&<p role="status" className={styles.note}>{error}</p>}
      <DialogActions>{model.catalogue&&<button type="button" disabled={busy} onClick={()=>{onClose();onCatalogue();}}>Каталог развлечений</button>}<button type="button" disabled={busy} onClick={onClose}>Закрыть</button></DialogActions>
  </RoomSidePanel>;
}
export function LocationNavigator({snapshot,room,packet,onCatalogue,onLeaveIntent,onGossipLeaveIntent,onLeaveRejected,open,onClose,resolveDeparture}:{open:boolean;onClose:()=>void;snapshot:Snapshot;room:Room;packet:ActivityUpdate|null;onCatalogue:()=>void;onLeaveIntent:()=>void;onGossipLeaveIntent:()=>void;onLeaveRejected:(id:string,connection:string)=>void;resolveDeparture?:ResolveDeparture}){
  const model=locationNavigation(snapshot);
  const scope=localChatScope(snapshot);
  return model&&scope?<Navigator key={`${model.key}:${scope.membershipId}`} open={open} onClose={onClose} snapshot={snapshot} model={model} room={room} packet={packet} onCatalogue={onCatalogue} onLeaveIntent={onLeaveIntent} onGossipLeaveIntent={onGossipLeaveIntent} onLeaveRejected={onLeaveRejected} resolveDeparture={resolveDeparture}/>:null;
}
