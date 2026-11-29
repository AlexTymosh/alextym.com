"use client";
import {useEffect,useRef,useState,type ComponentType} from "react";
import {roomRequest,type Identity,type Room,type RoomPerson} from "../rooms/client";
import {t,command,failure} from "../social/helpers";
import {PlaceChoice} from "./Places";
import {PostcardDialog} from "../social/PostcardDialog";
import {SceneEditor} from "../decor/SceneEditor";
import {TemplatePreview} from "../decor/TemplateStage";
import type {DecorView,Location} from "../decor/types";
import styles from "./experience.module.css";

export type RoomManagementProps={identity:Identity;room:Room;busy:boolean;run:(path:string,data:object)=>Promise<void>;invitation:string;profiles:RoomPerson[]};
export function OffRoomEditor({slug,close,changed,identity,ManagementPanel}:{slug:string;close:()=>void;changed:()=>void;identity:Identity;ManagementPanel:ComponentType<RoomManagementProps>}){
  const [room,setRoom]=useState<Room|null>(null),[profiles,setProfiles]=useState<RoomPerson[]>([]),[view,setView]=useState<DecorView|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[invitation,setInvitation]=useState(""),[editing,setEditing]=useState<Location|null>(null),[place,setPlace]=useState<string|null>(null),[newName,setNewName]=useState(""),[revision,setRevision]=useState(0);
  const running=useRef(false);
  useEffect(()=>{const abort=new AbortController();void roomRequest<Room>(`rooms/${slug}`,undefined,abort.signal).then(async data=>{if(abort.signal.aborted)return;setRoom(data);if(data.status!=="active")return;const [decor,people]=await Promise.all([roomRequest<DecorView>(`rooms/${slug}/decor`,undefined,abort.signal),roomRequest<{people:RoomPerson[]}>(`rooms/${slug}/people_profiles`,undefined,abort.signal)]);if(!abort.signal.aborted){setView(decor);setProfiles(people.people);}}).catch(cause=>{if(!abort.signal.aborted)setError(failure(cause));});return()=>abort.abort();},[slug,revision]);
  async function run(path:string,data:object){if(running.current)return;running.current=true;setBusy(true);setError("");try{const result=await roomRequest<{invitation_token?:string}>(path,data);if(result.invitation_token)setInvitation(`${window.location.origin}/portfolio/sameplace/j#${result.invitation_token}`);setRevision(n=>n+1);changed();}catch(cause){setError(failure(cause));}finally{running.current=false;setBusy(false);}}
  async function send(action:string,data:object){if(running.current)return false;running.current=true;setBusy(true);setError("");try{setView(await roomRequest<DecorView>(`rooms/${slug}/decor/${action}`,{...command(),...data}));changed();return true;}catch(cause){setError(failure(cause));return false;}finally{running.current=false;setBusy(false);}}
  const design=room&&(room.is_owner||room.roles.includes("designer"));
  const allowed=room&&(design||room.transfer);
  return <PostcardDialog title={t("experience.edit_room")} close={close}>{room&&allowed?<><ManagementPanel identity={identity} room={room} busy={busy} run={run} invitation={invitation} profiles={profiles}/>{design&&room.status==="active"&&<><section className={styles.panel}><PlaceChoice place={place??room.place_id??""} newName={newName} onPlace={setPlace} onName={setNewName}/><button type="button" disabled={busy||(place===null&&!newName.trim())} onClick={()=>{void run(`rooms/${slug}/place`,{...command(),version:room.version,place_id:place||null,new_place_name:newName.trim()||null});setPlace(null);setNewName("");}}>{t("experience.assign_place")}</button></section>{view?.can_design&&<section className={styles.panel}><TemplatePreview scene={view.scenes.lounge.scene} capacity={room.capacity}/>{editing?<SceneEditor key={editing} view={view} location={editing} busy={busy} send={send} close={()=>setEditing(null)} capacity={room.capacity}/>:<><button type="button" onClick={()=>setEditing("lounge")}>{t("decor.edit_lounge")}</button><button type="button" onClick={()=>setEditing("table")}>{t("decor.edit_table")}</button></>}</section>}</>}</>:room?<p role="alert">{t("error.ACCESS_DENIED")}</p>:null}{error&&<p role="alert">{error}</p>}<button type="button" disabled={busy} onClick={close}>{t("company.close")}</button></PostcardDialog>;
}
