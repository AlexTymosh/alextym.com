"use client";
import {memo,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from "react";
import type {RealtimeBoardProps} from "../RealtimeParty.ru";
import {PlayerAvatarMedia} from "../ui/PlayerAvatarMedia";
import {t} from "../../social/helpers";
import {mountCaptainsBoard} from "./board-view";
import {finalBoard} from "./final-board";
import {boardFrame,captainsHud,SEAT_COLORS,type AvatarPose,type HudSeat} from "./board-model";
import {avatarRoster,avatarSource,type AvatarSeat,type AvatarSource} from "./avatar-model";
import {CaptainsSound} from "./CaptainsSound.ru";
import styles from "./captains-avatars.module.css";

const Face=memo(function Face({source}:{source:AvatarSource}){
  return <PlayerAvatarMedia stream={source.stream} camera={source.camera} photo={source.photo} name={source.name}/>;
},(a,b)=>a.source.stream===b.source.stream&&a.source.camera===b.source.camera&&a.source.photo===b.source.photo&&a.source.name===b.source.name);
const statusLabels={alive:"captains.hud.alive",respawning:"captains.hud.respawning",eliminated:"captains.hud.eliminated",dnf:"captains.hud.dnf"} as const;
const botLabels={Easy:"captains.hud.easy",Normal:"captains.hud.normal",Hard:"captains.hud.hard"} as const;
const percent=new Intl.NumberFormat("ru-RU",{minimumFractionDigits:1,maximumFractionDigits:1});
const symbols=["\u2693","\u25c0","\u25d4","\u2667","\u2248","\u2638","\u2727","\u25ce"] as const;
function sameSource(a:AvatarSource|undefined,b:AvatarSource|undefined){return a===b||!!a&&!!b&&a.name===b.name&&a.stream===b.stream&&a.camera===b.camera&&a.photo===b.photo;}
const ScoreCard=memo(function ScoreCard({row,source,panel,pending}:{row:HudSeat;source?:AvatarSource;panel:boolean;pending:boolean}){
  const name=source?.name??(row.bot?t(botLabels[row.bot]):t("captains.hud.seat",{seat:row.seat+1}));
  const score=row.share===null?t("captains.hud.cells",{count:row.area}):`${percent.format(row.share)}%`;
  return <div className={styles.card} style={{borderColor:SEAT_COLORS[row.seat],backgroundColor:SEAT_COLORS[row.seat]}} data-captains-score-seat={row.seat} data-leading={row.leading||undefined} data-portrait={panel}>
    <div className={styles.seatHead}><span className={styles.seatBadge} style={{background:SEAT_COLORS[row.seat]}}>{row.seat+1}</span>{row.leading&&<span className={styles.leader} title={t("captains.hud.leader")} aria-label={t("captains.hud.leader")}>{"\u265b"}</span>}{row.mine&&<span className={styles.mine}>{t("captains.hud.mine")}</span>}</div>
    {panel&&<div className={styles.face} style={{borderColor:SEAT_COLORS[row.seat]}}>{source?<Face source={source}/>:<span aria-hidden="true" className={styles.symbol}>{symbols[row.seat]}</span>}</div>}
    <span className={styles.name} title={name}>{name}</span><strong className={styles.score}>{pending?"\u2026":score}</strong>
    {!pending&&<><span className={styles.detail}>{t("captains.hud.cuts",{count:row.kills})}</span><span className={styles.detail}>{t(statusLabels[row.status])}</span></>}
  </div>;
},(a,b)=>a.pending===b.pending&&a.panel===b.panel&&sameSource(a.source,b.source)&&a.row.seat===b.row.seat&&a.row.area===b.row.area&&a.row.share===b.row.share&&a.row.status===b.row.status&&a.row.bot===b.row.bot&&a.row.kills===b.row.kills&&a.row.mine===b.row.mine&&a.row.leading===b.row.leading);

/** Presentation only. Both locations reuse authorized SDK media streams.
 * The scoreboard is independent of camera visibility; no game-specific media transport. */
export const CaptainsBoard=memo(function CaptainsBoard({activityId,channel,seats,self,workspace,suspended,finalResult}:RealtimeBoardProps){
  const root=useRef<HTMLDivElement>(null),overlay=useRef<HTMLDivElement>(null);
  const [panel,setPanel]=useState(true),[floating,setFloating]=useState(true);
  const surface=useRef<ReturnType<typeof mountCaptainsBoard>|null>(null);
  const state=useSyncExternalStore(channel.subscribe,channel.getSnapshot,channel.getSnapshot);
  const review=useMemo(()=>finalResult===undefined?undefined:finalBoard(finalResult,activityId),[finalResult,activityId]);
  const frame=useMemo(()=>review===undefined?boardFrame(state,activityId):review,[state,activityId,review]);
  const hud=useMemo(()=>captainsHud(frame),[frame]);
  const members=workspace?.people.map(p=>p.id)??[];
  // On the authorised completion transition the socket drops the live board
  // before the result arrives. Keep admitted room video nodes independent of it.
  const loadingReview=!frame&&(finalResult===null||finalResult===undefined&&state.code==="SESSION_TERMINAL");
  // A summary viewer must never acquire a roster during the transition.
  // Retain only previously presented seats still admitted to the same room.
  const [presented,setPresented]=useState<AvatarSeat[]>([]);
  const roster=loadingReview&&self&&members.includes(self)
    ?presented.filter(({participant,seat})=>members.includes(participant)&&seats[seat]?.participant_id===participant)
    :avatarRoster(frame,seats,self,members);
  if(roster.length!==presented.length||roster.some((v,i)=>v.seat!==presented[i].seat||v.participant!==presented[i].participant))setPresented(roster);
  const faces=workspace?roster.flatMap(({seat,participant})=>{
    const source=avatarSource(participant,workspace.people,workspace.profiles,workspace.media);
    return source?[{seat,participant,source}]:[];
  }):[];
  useLayoutEffect(()=>{
    if(!root.current)return;
    const place=(poses:readonly AvatarPose[])=>{
      const layer=overlay.current;if(!layer)return;
      for(const node of Array.from(layer.querySelectorAll<HTMLElement>("[data-captains-boat-seat]"))){
        const pose=poses.find(p=>p.seat===Number(node.dataset.captainsBoatSeat));
        if(node.hidden===!!pose)node.hidden=!pose;
        if(pose){node.style.width=`${pose.size}px`;node.style.height=`${pose.size}px`;node.style.transform=`translate3d(${pose.x-pose.size/2}px,${pose.y-pose.size/2}px,0)`;}
      }
    };
    const renderer=mountCaptainsBoard(root.current,activityId,channel,place,{externalHud:true,tilt:.79,help:t("captains.hud.help"),boardLabel:t("captains.hud.board"),unavailable:t("activity.renderer_unavailable"),helmLabel:t("captains.helm.label"),translateHelm:(key,count)=>t(`captains.helm.${key}`,{count:count??0}),loadSurface:canvas=>import("./three-renderer").then(module=>module.createThreeSurface(canvas))});
    surface.current=renderer;
    const unsubscribe=channel.subscribe(renderer.update);
    return()=>{surface.current=null;unsubscribe();renderer.dispose();};
  },[activityId,channel]);
  useLayoutEffect(()=>{surface.current?.setReview?.(review);},[review,activityId,channel]);
  return <div data-captains-board="true" className={styles.board}>
    <section className={styles.hud} aria-label={t("captains.hud.title")}>
    {workspace&&<details className={styles.options} data-dismiss-outside="true"><summary aria-label={t("space.game_controls")} title={t("space.game_controls")}>{"\u2699"}</summary><div>
      <label><input type="checkbox" checked={panel} onChange={e=>setPanel(e.target.checked)}/>{t("captains.hud.panel_faces")}</label>
      <label><input type="checkbox" checked={floating} onChange={e=>setFloating(e.target.checked)}/>{t("captains.hud.boat_faces")}</label>
      <CaptainsSound activityId={activityId} channel={channel} audio={workspace.audio} suspended={suspended}/>
    </div></details>}
      <div className={styles.hudHeader}><span className={styles.clock} aria-label={t("captains.hud.time")}>{hud?.clock??"--:--"}</span><span className={styles.phase}>{review?t("captains.helm.finished"):!hud?t("space.syncing"):hud.phase==="paused"?t("activity.phase_paused"):hud.seat===null?t("captains.hud.spectator"):t("captains.hud.seat",{seat:hud.seat+1})}</span></div>
      {(hud||loadingReview)&&<div className={styles.panel}>{(hud?.rows??faces.map(({seat,participant}):HudSeat=>({seat,area:0,share:null,status:"alive",bot:null,kills:0,mine:participant===self,leading:false}))).map(row=>{const face=faces.find(f=>f.seat===row.seat);return <ScoreCard key={`${row.seat}:${face?.participant??"anonymous"}`} row={row} source={face?.source} panel={panel} pending={loadingReview}/>;})}</div>}
    </section>
    <div className={styles.stage}>
      <div ref={root}/>
      <div className={styles.overlay} ref={overlay} aria-hidden="true">{floating&&faces.map(({seat,participant,source})=><div hidden key={`${seat}:${participant}`} data-captains-boat-seat={seat} className={styles.marker} style={{borderColor:SEAT_COLORS[seat]}}><Face source={source}/></div>)}</div>
    </div>
  </div>;
});
