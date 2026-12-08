"use client";
import {memo,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from "react";
import type {RealtimeBoardProps} from "../RealtimeParty.ru";
import {PlayerAvatarMedia} from "../ui/PlayerAvatarMedia";
import {mountCaptainsBoard} from "./board-view";
import {boardFrame,SEAT_COLORS,type AvatarPose} from "./board-model";
import {avatarRoster,avatarSource,type AvatarSource} from "./avatar-model";
import styles from "./captains-avatars.module.css";

const Face=memo(function Face({source}:{source:AvatarSource}){
  return <PlayerAvatarMedia stream={source.stream} camera={source.camera} photo={source.photo} name={source.name}/>;
},(a,b)=>a.source.stream===b.source.stream&&a.source.camera===b.source.camera&&a.source.photo===b.source.photo&&a.source.name===b.source.name);

/** Presentation only. Both locations reuse authorized SDK media streams.
 * No game-specific media transport, device ownership or per-frame React updates.
 */
export const CaptainsBoard=memo(function CaptainsBoard({activityId,channel,seats,self,workspace}:RealtimeBoardProps){
  const root=useRef<HTMLDivElement>(null),overlay=useRef<HTMLDivElement>(null);
  const [panel,setPanel]=useState(true),[floating,setFloating]=useState(false);
  const state=useSyncExternalStore(channel.subscribe,channel.getSnapshot,channel.getSnapshot);
  const frame=useMemo(()=>boardFrame(state,activityId),[state,activityId]);
  const roster=workspace?avatarRoster(frame,seats,self,workspace.people.map(p=>p.id)):[];
  const faces=workspace?roster.flatMap(({seat,participant})=>{
    const source=avatarSource(participant,workspace.people,workspace.profiles,workspace.media);
    return source?[{seat,participant,source}]:[];
  }):[];
  useLayoutEffect(()=>{
    if(!root.current)return;
    const place=(poses:readonly AvatarPose[])=>{
      const layer=overlay.current;if(!layer)return;
      // The renderer calls this synchronously on denial and once per paint.
      // Update at most eight existing DOM nodes; do not remount video per tick.
      for(const node of Array.from(layer.querySelectorAll<HTMLElement>("[data-captains-boat-seat]"))){
        const pose=poses.find(p=>p.seat===Number(node.dataset.captainsBoatSeat));
        if(node.hidden===!!pose)node.hidden=!pose;
        if(pose){node.style.width=`${pose.size}px`;node.style.height=`${pose.size}px`;node.style.transform=`translate3d(${pose.x-pose.size/2}px,${pose.y-pose.size/2}px,0)`;}
      }
    };
    const renderer=mountCaptainsBoard(root.current,activityId,channel,place);
    const unsubscribe=channel.subscribe(renderer.update);
    return()=>{unsubscribe();renderer.dispose();};
  },[activityId,channel]);
  return <div data-captains-board="true" className={styles.board}>
    {workspace&&<div className={styles.options}>
      <label><input type="checkbox" checked={panel} onChange={e=>setPanel(e.target.checked)}/>{" \u0410\u0432\u0430\u0442\u0430\u0440\u044b \u0432 \u043f\u0430\u043d\u0435\u043b\u0438"}</label>
      <label><input type="checkbox" checked={floating} onChange={e=>setFloating(e.target.checked)}/>{" \u0410\u0432\u0430\u0442\u0430\u0440\u044b \u043d\u0430\u0434 \u043b\u043e\u0434\u043a\u0430\u043c\u0438"}</label>
    </div>}
    {panel&&faces.length>0&&<div className={styles.panel}>{faces.map(({seat,participant,source})=><div key={`${seat}:${participant}`} className={styles.card} style={{borderColor:SEAT_COLORS[seat]}}><div className={styles.face}><Face source={source}/></div><span title={source.name}>{seat+1}. {source.name}</span></div>)}</div>}
    <div className={styles.stage}>
      <div ref={root}/>
      <div className={styles.overlay} ref={overlay} aria-hidden="true">{floating&&faces.map(({seat,participant,source})=><div hidden key={`${seat}:${participant}`} data-captains-boat-seat={seat} className={styles.marker} style={{borderColor:SEAT_COLORS[seat]}}><Face source={source}/></div>)}</div>
    </div>
  </div>;
});
