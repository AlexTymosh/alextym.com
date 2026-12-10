"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {ROOM_ROOT} from "../room-transport";
import {roomRequest} from "../rooms/client";
import {failure,t} from "../social/helpers";
import {activityName} from "./client-adapters";
import {unfinishedHash} from "./unfinished-target";
import {PlatformBadge,PlatformButton,PlatformPageHeader,PlatformPageLayout,PlatformState} from "../design-system/PlatformPrimitives";
import styles from "../design-system/platform.module.css";

type Phase="configuring"|"ready"|"running"|"paused"|"final_review";
type Game={space_id:string;activity_id:string|null;module_id:string;phase:Phase};
type Page={groups:{room_id:string;slug:string;name:string;games:Game[]}[];next_offset:number|null};
const pageSize=4;
export function UnfinishedGames(){
 const [offset,setOffset]=useState(0),[revision,refresh]=useState(0);
 const key=`${offset}:${revision}`;
 const [loaded,setLoaded]=useState<{key:string;data?:Page;error?:string}|null>(null);
 const current=loaded?.key===key?loaded:null;
 useEffect(()=>{
  const abort=new AbortController();
  void roomRequest<Page>("activity/unfinished",{offset},abort.signal).then(data=>{if(!abort.signal.aborted)setLoaded({key,data});}).catch(cause=>{if(!abort.signal.aborted)setLoaded({key,error:failure(cause)});});
  return ()=>abort.abort();
 },[offset,key]);
 const groups=current?.data?.groups??[],next=current?.data?.next_offset;
 return <PlatformPageLayout>
  <PlatformPageHeader title={t("retro.unfinished")}><PlatformButton onClick={()=>{setOffset(0);refresh(n=>n+1);}}>{t("room.refresh")}</PlatformButton></PlatformPageHeader>
  <p className={styles.experienceHint}>{t("unfinished.note")}</p>
  {!current&&<PlatformState kind="loading">{t("room.loading")}</PlatformState>}
  {current?.error&&<PlatformState kind="error" action={<PlatformButton onClick={()=>refresh(n=>n+1)}>{t("room.refresh")}</PlatformButton>}>{current.error}</PlatformState>}
  {current?.data&&!groups.length&&<PlatformState kind="empty">{t("unfinished.empty_page")}</PlatformState>}
  {groups.map(group=><section className={styles.experiencePanel} key={group.room_id}><div className={styles.calendarToolbar}><h3>{group.name}</h3><Link prefetch={false} href={`${ROOM_ROOT}/r/${group.slug}`}>{t("unfinished.open_room")}</Link></div><div className={styles.experienceList}>{group.games.map(game=><div className={styles.calendarAgenda} key={game.space_id}><span><strong>{activityName(game.module_id)}</strong><small>{game.activity_id?t(`activity.phase_${game.phase}`):t("unfinished.draft")} · #{game.space_id.slice(0,8)}</small></span><PlatformBadge>{t(`activity.phase_${game.phase}`)}</PlatformBadge>{unfinishedHash(game.space_id,game.activity_id)&&<Link prefetch={false} href={`${ROOM_ROOT}/r/${group.slug}${unfinishedHash(game.space_id,game.activity_id)}`}>{t("unfinished.open_game")}</Link>}</div>)}</div></section>)}
  <div className={styles.experienceActions}><PlatformButton disabled={!current||offset===0} onClick={()=>setOffset(n=>Math.max(0,n-pageSize))}>{t("platform.previous")}</PlatformButton><span>{t("unfinished.page",{count:Math.floor(offset/pageSize)+1})}</span><PlatformButton disabled={!current||next==null} onClick={()=>{if(next!=null)setOffset(next);}}>{t("platform.next")}</PlatformButton></div>
 </PlatformPageLayout>;
}
