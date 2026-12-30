"use client";
import {useContext,useRef} from "react";
import type {MusicQueue,QueueRow} from "./shared-playback";
import {LocalQueueActionsContext,type LocalQueueView} from "./queue-local";
import styles from "./shared-queue.module.css";
const time=(ms:number|null)=>ms===null?"—":`${Math.floor(ms/60000)}:${String(Math.floor(ms/1000)%60).padStart(2,"0")}`;
export function SharedQueue({queue:rawQueue,local,self,blocked,nickname,command}:{local?:LocalQueueView;queue:MusicQueue;self:string;blocked:boolean;nickname:(id:string)=>string;command:(action:string,payload:object)=>void}){
 const actions=useContext(LocalQueueActionsContext);
 const dragging=useRef<string|null>(null);
 const queue={...rawQueue,entries:rawQueue.entries.filter(r=>r.publisher_id!==self||!local?.tracks.some(t=>t.id===r.track.id&&t.queued===false))};
 const ownIds=new Set(queue.entries.filter(r=>r.publisher_id===self).map(r=>r.track.id));
 const pending=local?.tracks.filter(t=>(t.queued??t.shared)&&!ownIds.has(t.id))??[];
 const library=local?.tracks.filter(t=>!(t.queued??t.shared)&&!ownIds.has(t.id))??[];
 const move=(row:QueueRow,before:string|null)=>{if(!blocked&&row.publisher_id===self&&before!==row.id)command("queue_move",{id:row.id,before});};
 return <section className={styles.queue} aria-label="Общий плейлист"><header><strong>Общий плейлист</strong><small>{queue.entries.length+pending.length} песен</small></header>
  {queue.entries.length>=200&&<small>Общий плейлист заполнен (200 песен).</small>}
  {!queue.entries.length&&!pending.length&&<small>Перетащи музыку сюда, чтобы добавить первую композицию.</small>}
  <ol>{queue.entries.map((row,i)=>{const own=row.publisher_id===self,active=queue.current_id===row.id;return <li key={row.id} data-active={active} onDragOver={e=>{if(dragging.current){e.preventDefault();e.dataTransfer.dropEffect="move";}}} onDrop={e=>{if(!dragging.current)return;e.preventDefault();const from=queue.entries.find(r=>r.id===dragging.current);dragging.current=null;if(from)move(from,row.id);}}>
   <span className={styles.handle} draggable={own&&!blocked} title={own?"Переместить":"Композиция другого участника"} onDragStart={e=>{if(!own||blocked){e.preventDefault();return;}dragging.current=row.id;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",row.id);}} onDragEnd={()=>{dragging.current=null;}}>⠿</span><span className={styles.number}>{i+1}.</span>
   <button type="button" className={styles.track} disabled={blocked} onClick={()=>command("queue_select",{id:row.id})}><strong>{row.track.title}</strong><small>{nickname(row.publisher_id)}{row.track.artist?` · ${row.track.artist}`:""}</small></button><small>{time(row.track.duration_ms)}</small>
   {own?<button type="button" className={styles.icon} disabled={blocked} aria-label={`Убрать ${row.track.title}`} onClick={()=>{if(actions?.remove&&local?.tracks.some(t=>t.id===row.track.id&&t.queued))actions.remove(row.track.id);else command("queue_remove",{id:row.id});}}>{active?"♫ ×":"×"}</button>:active?<span aria-label="Сейчас играет">♫</span>:<span/>}
   {own&&<div className={styles.keyboard}><button type="button" disabled={blocked||i===0} aria-label={`Переместить ${row.track.title} выше`} onClick={()=>move(row,queue.entries[i-1].id)}>↑</button><button type="button" disabled={blocked||i===queue.entries.length-1} aria-label={`Переместить ${row.track.title} ниже`} onClick={()=>move(row,queue.entries[i+2]?.id??null)}>↓</button></div>}
  </li>;})}{pending.map((track,i)=><li key={`pending:${track.id}`}><span/><span className={styles.number}>{queue.entries.length+i+1}.</span><div className={styles.track}><strong>{track.title}</strong><small>Моя музыка · ожидает подключения</small></div><small>{time(track.durationMs)}</small><span/></li>)}</ol>
  {local?.undo&&<button type="button" onClick={()=>actions?.undoRemove?.()}>Отменить удаление ({local.undo.seconds} с)</button>}
  {pending.length>0&&<><small role="status">{local?.status}</small>{actions?.join&&<button type="button" onClick={actions.join}>Подключить музыку</button>}</>}
  {library.length>0&&<details><summary>Добавить из моей библиотеки ({library.length})</summary><ol>{library.map(t=><li key={t.id}><span/><span/><div className={styles.track}><strong>{t.title}</strong><small>{t.artist}</small></div><small>{time(t.durationMs)}</small><button type="button" className={styles.icon} aria-label={`Добавить ${t.title}`} onClick={()=>{if(t.shared&&!blocked&&!local?.pending)command("queue_add",{track_id:t.id});else actions?.share([t.id]);}}>+</button></li>)}</ol></details>}
 </section>;
}
