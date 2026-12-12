"use client";
import type {State,Track} from "./shared-playback";
import type {TrackRow,Upcoming} from "./music-list-view";
import styles from "./music-skin.module.css";
const time=(ms:number|null)=>ms===null?"—":`${Math.floor(ms/60000)}:${String(Math.floor(ms/1000)%60).padStart(2,"0")}`;
function PlayIcon(){return <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l14-8z"/></svg>;}
function Song({track}:{track:Track}){return <span className={styles.trackText}><strong>{track.title}</strong>{track.artist&&<small>{track.artist}</small>}</span>;}
export function MusicTrackList({rows,blocked,activeIndex,onSelect}:{rows:readonly TrackRow[];blocked:boolean;activeIndex:number|null;onSelect:(id:string)=>void}){
 return <div className={styles.trackList} aria-label="Список композиций" role="group">
  {rows.length?<ol className={styles.trackItems}>{rows.map(({track,index,selectable})=><li key={`${index}:${track.id}`}>
   <button type="button" className={styles.trackRow} data-music-track-row="true" aria-current={index===activeIndex?"true":undefined} aria-label={`Выбрать композицию ${index+1}: ${track.title}`} title={selectable?track.title:"Повтор в кассете: выбор доступен у первого вхождения"} disabled={blocked||!selectable} onClick={()=>onSelect(track.id)}>
    <span className={styles.trackNumber}>{index===activeIndex?<PlayIcon/>:String(index+1).padStart(2,"0")}</span><Song track={track}/><span className={styles.trackTime}>{time(track.duration_ms)}</span>
   </button>
  </li>)}</ol>:<small>На этой странице нет доступных композиций.</small>}
 </div>;
}
export function MusicUpcoming({state,preview}:{state:State;preview:Upcoming|null}){
 if(state.source.kind!=="personal")return null;
 return <section className={styles.upcoming} aria-label="Следующие композиции" data-music-upcoming="true">
  <h3>{state.desired==="stopped"?"Далее после запуска":"Далее"}</h3>
  {!preview||preview.kind==="unavailable"?<small>Открой каталог текущего владельца, чтобы увидеть порядок.</small>:preview.kind==="shuffle"?<small>Случайный порядок определяет сервер. Следующие песни пока не отображаются.</small>:!preview.rows.length?<small>Конец списка воспроизведения.</small>:<ol className={styles.trackItems}>{preview.rows.map(({index,track},i)=><li className={styles.upcomingRow} key={`${index}:${i}`}><span className={styles.trackNumber}>{String(index+1).padStart(2,"0")}</span>{track?<Song track={track}/>:<span className={styles.trackText}>Композиция на другой странице</span>}<span className={styles.trackTime}>{track?time(track.duration_ms):"—"}</span></li>)}</ol>}
  {preview?.kind==="ready"&&state.repeat==="one"&&<small>Повтор текущей композиции</small>}
 </section>;
}
