"use client";
import {useEffect,useState} from "react";
import {roomRequest,INTERIORS,RoomRequestError,type Room,type Interior} from "../rooms/client";
import {t,command,failure} from "../social/helpers";
import {PlacePicker} from "./Places";
import {PostcardDialog} from "../social/PostcardDialog";
import styles from "./experience.module.css";
export function OffRoomEditor({slug,close,changed}:{slug:string;close:()=>void;changed:()=>void}){
  const [room,setRoom]=useState<Room|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  useEffect(()=>{const abort=new AbortController();void roomRequest<Room>(`rooms/${slug}`,undefined,abort.signal).then(data=>{if(!abort.signal.aborted)setRoom(data);}).catch(cause=>{if(!abort.signal.aborted)setError(failure(cause));});return()=>abort.abort();},[slug]);
  async function save(){if(!room||busy)return;setBusy(true);setError("");try{await roomRequest(`rooms/${slug}/${room.is_owner?"update":"design"}`,{...command(),version:room.version,interior:room.interior,...(room.is_owner?{name:room.name,capacity:room.capacity}:{})});changed();close();}catch(cause){setError(cause instanceof RoomRequestError&&cause.code==="CAPACITY_OCCUPIED"?t("experience.capacity_occupied"):failure(cause));}finally{setBusy(false);}}
  async function assign(place:string){if(!room||busy)return;setBusy(true);setError("");try{await roomRequest(`rooms/${slug}/place`,{...command(),version:room.version,place_id:place||null});const fresh=await roomRequest<Room>(`rooms/${slug}`);setRoom(old=>old?{...old,version:fresh.version,place_id:fresh.place_id}:fresh);setPlace(null);changed();}catch(cause){setError(failure(cause));}finally{setBusy(false);}}
  const [place,setPlace]=useState<string|null>(null);
  const allowed=room?.status==="active"&&(room.is_owner||room.roles.includes("designer"));
  return <PostcardDialog title={t("experience.edit_room")} close={close}>{room&&allowed?<form className={styles.panel} onSubmit={e=>{e.preventDefault();void save();}}>{room.is_owner&&<><label>{t("room.name")}<input required maxLength={80} value={room.name} onChange={e=>setRoom({...room,name:e.target.value})}/></label><label>{t("room.capacity")}<input type="number" min={2} max={10} required value={room.capacity} onChange={e=>setRoom({...room,capacity:Number(e.target.value)})}/></label></>}<label>{t("room.interior")}<select value={room.interior} onChange={e=>setRoom({...room,interior:e.target.value as Interior})}>{(INTERIORS.includes(room.interior)?INTERIORS:[room.interior,...INTERIORS]).map(id=><option key={id} value={id}>{t(`interior.${id}`)}</option>)}</select></label><p>{t("experience.capacity_note")}</p><button disabled={busy}>{t("room.save")}</button></form>:room?<p role="alert">{t("error.ACCESS_DENIED")}</p>:null}{room?.is_owner&&allowed&&<div className={styles.panel}><PlacePicker value={place??room.place_id??""} onChange={setPlace}/><button type="button" disabled={busy||place===null} onClick={()=>void assign(place??"")}>{t("experience.assign_place")}</button></div>}{error&&<p role="alert">{error}</p>}<button type="button" disabled={busy} onClick={close}>{t("company.close")}</button></PostcardDialog>;
}
