"use client";
import {useLayoutEffect,useRef,useState} from "react";
import type {RealtimeChannel} from "../realtime-channel";
import type {AudioPreferences} from "../../media/preferences";
import {boardFrame,activeSeat} from "./board-model";
import {CuePlayer,GameFeedback} from "./game-audio";

/** Local opt-in. The meeting shell supplies the current shared audio preferences. */
export function CaptainsSound({activityId,channel,audio,suspended=false}:{activityId:string;channel:RealtimeChannel;audio?:AudioPreferences;suspended?:boolean}){
  const node=useRef<HTMLAudioElement>(null),player=useRef<CuePlayer|null>(null),feedback=useRef<GameFeedback|null>(null);
  const gate=useRef(false),enabledRef=useRef(false),[enabled,setEnabled]=useState(false),[outputFailed,setOutputFailed]=useState(false);
  useLayoutEffect(()=>{
    if(!node.current)return;
    const p=new CuePlayer(node.current,()=>{enabledRef.current=false;setEnabled(false);},setOutputFailed),f=new GameFeedback(p);player.current=p;feedback.current=f;p.setEnabled(enabledRef.current);
    const update=()=>f.observe(boardFrame(channel.state,activityId),gate.current&&!document.hidden);
    const visibility=()=>{f.clear();if(!document.hidden)update();};
    const unsubscribe=channel.subscribe(update);document.addEventListener("visibilitychange",visibility);update();
    return()=>{unsubscribe();document.removeEventListener("visibilitychange",visibility);f.clear();p.dispose();player.current=null;feedback.current=null;};
  },[activityId,channel]);
  useLayoutEffect(()=>{player.current?.configure(audio);gate.current=!!audio&&!suspended;if(!gate.current)feedback.current?.clear();else feedback.current?.observe(boardFrame(channel.state,activityId),!document.hidden);},[activityId,channel,audio,suspended]);
  function toggle(){const next=!enabledRef.current;enabledRef.current=next;setEnabled(next);player.current?.setEnabled(next);feedback.current?.clear();feedback.current?.observe(boardFrame(channel.state,activityId),gate.current&&!document.hidden);if(next&&gate.current&&!document.hidden&&activeSeat(boardFrame(channel.state,activityId))!==null)player.current?.play("ready");}
  return <><audio ref={node} preload="none"/><label><input type="checkbox" checked={enabled} disabled={!audio||suspended} onChange={toggle}/> Звуки игры</label>{outputFailed&&<span role="status">Выбранное аудиоустройство недоступно. Проверь настройки звука.</span>}</>;
}
