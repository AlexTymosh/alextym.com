"use client";
import {useEffect,useState} from "react";
import {roomRequest,type Room} from "../rooms/client";
import {radioScope} from "../decor/location-radio";
import type {Snapshot} from "../social/types";
import {readScopeFence} from "../media/scope-fence";
import {sharedTarget,parsePage,type Page,type Target} from "./shared-playback";
import {newLibraryId} from "./library-files";
export function MusicModeration({room,snapshot}:{room:Room;snapshot:Snapshot|null}){
 const scope=snapshot?.room_id===room.id?radioScope(snapshot):null,target=sharedTarget(room.slug,scope,snapshot?.shared_music,snapshot?.people.find(p=>p.self)?.id),fence=readScopeFence(snapshot?.media_scope,snapshot?.meeting_id??"",snapshot?.sequence??-1);
 if(!room.can_moderate||!target||!scope||!fence)return null;
 return <MusicPermissions key={target.key} target={target} revision={scope.radioRevision} people={(snapshot?.people??[]).filter(p=>!p.self&&fence.peers.has(p.id))}/>;
}
function MusicPermissions({target,revision,people}:{target:Target;revision:number;people:readonly {id:string;nickname:string}[]}){
 const [page,setPage]=useState<Page|null>(null),[selected,setSelected]=useState(""),[busy,setBusy]=useState(false),[reload,setReload]=useState(0),[message,setMessage]=useState("");
 const {meeting_id,connection_id,membership_id}=target.proof,slug=target.slug,publisherId=target.publisherId,locationId=target.locationId,key=target.key;
 useEffect(()=>{const abort=new AbortController();const proof={meeting_id,connection_id,membership_id};void roomRequest<unknown>(`rooms/${slug}/decor/local_music_v2_page`,{...proof,op:"view"},abort.signal).then(raw=>{if(!abort.signal.aborted)setPage(parsePage(raw,{key,slug,publisherId,locationId,proof},revision));}).catch(()=>{if(!abort.signal.aborted)setPage(null);});return()=>abort.abort();},[meeting_id,connection_id,membership_id,slug,publisherId,locationId,key,revision,reload]);
 const fresh=page?.can_moderate&&page.state.revision>=revision;
 async function moderate(denied:boolean){if(!fresh||!page||busy||!people.some(p=>p.id===selected))return;setBusy(true);setMessage("");try{await roomRequest(`rooms/${slug}/decor/local_music_v2`,{...target.proof,op:"moderate",target:selected,denied,request_id:newLibraryId(),revision:page.state.revision});setMessage(denied?"Управление ограничено.":"Управление разрешено.");}catch{setMessage("Команда не подтверждена. Обнови настройки.");}finally{setBusy(false);setReload(v=>v+1);}}
 return <details><summary>Права управления музыкой</summary><small>По умолчанию все участники могут управлять музыкой. Прослушивание не ограничивается.</small><label>Участник<select aria-label="Участник для управления музыкой" value={selected} onChange={e=>setSelected(e.currentTarget.value)}><option value="">Выбрать участника</option>{people.map(p=><option key={p.id} value={p.id}>{p.nickname}</option>)}</select></label><div><button type="button" disabled={!fresh||busy||!selected} onClick={()=>void moderate(true)}>Ограничить</button><button type="button" disabled={!fresh||busy||!selected} onClick={()=>void moderate(false)}>Разрешить</button></div>{message&&<p role="status">{message}</p>}</details>;
}
