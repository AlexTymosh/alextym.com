"use client";
import {useEffect,useState} from "react";
import {roomRequest} from "../../rooms/client";
import type {AuthorizedView} from "../wire.generated";

/** One explicit setup read per connection and frozen config; never per move.
 * The result is advisory only. SessionCard still requires an explicit ready. */
export function DominoConsent({slug,connection,activityId}:{slug:string;connection:string;activityId:string}){
  const [status,setStatus]=useState<"loading"|"known"|"new"|"unavailable">("loading");
  useEffect(()=>{if(!connection)return;const abort=new AbortController();void roomRequest<AuthorizedView>(`rooms/${slug}/activity/view`,{connection_id:connection,activity_id:activityId},abort.signal).then(value=>{
    if(abort.signal.aborted)return;
    const c=value.view.rules_confirmation;
    if(value.activity_id!==activityId||!(["player","game_master"].includes(value.role))||!c||typeof c!=="object"||Array.isArray(c)||typeof c.previously_confirmed!=="boolean")setStatus("unavailable");
    else setStatus(c.previously_confirmed?"known":"new");
  }).catch(()=>{if(!abort.signal.aborted)setStatus("unavailable");});return()=>abort.abort();},[slug,connection,activityId]);
  return <p role="status">{status==="known"?"Ты уже подтверждал эти правила. Проверь участников и подтверди готовность.":status==="new"?"Новые или изменённые правила. Ознакомься с полным снимком перед подтверждением готовности.":status==="loading"?"Проверяем, знакомы ли тебе правила…":"Не удалось проверить прошлое подтверждение. Ознакомься с правилами и подтверди готовность."}</p>;
}
