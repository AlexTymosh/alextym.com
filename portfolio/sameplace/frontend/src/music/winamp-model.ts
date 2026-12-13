/** Pure presentation helpers. IDs are opaque; a filter is never playback authority. */
import type {MusicQueue, Page, QueueRow} from "./shared-playback";
export type Person={id:string;nickname:string;self:boolean};
export type MusicTab={kind:"all"}|{kind:"radio"}|{kind:"owner";id:string};
export const ALL:MusicTab={kind:"all"};
export const tabKey=(tab:MusicTab)=>tab.kind==="owner"?`owner:${tab.id}`:tab.kind;
export function initials(name:string){const parts=name.trim().split(/\s+/).filter(Boolean);return parts.length>1?(Array.from(parts[0])[0]+Array.from(parts[1])[0]).toLocaleUpperCase():Array.from(parts[0]??"?").slice(0,2).join("").toLocaleUpperCase();}
export function shortOwner(name:string){const chars=Array.from(name);return chars.length>10?chars.slice(0,9).join("")+"…":name;}
export function trackLabel(title:string,artist:string){return artist?`${artist} — ${title}`:title;}
export function displayTime(ms:number|null){if(ms===null||!Number.isFinite(ms))return "—";const seconds=Math.max(0,Math.floor(ms/1000));return `${Math.floor(seconds/60).toString().padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`;}
export function activeTab(page:Page|null|undefined):MusicTab{const source=page?.state.source;if(source?.kind==="radio"&&page?.sources[source.source_id]?.mode==="live_radio")return {kind:"radio"};const owner=page?.queue?.owner_id;if(owner)return {kind:"owner",id:owner};return ALL;}
export function validTab(tab:MusicTab,people:readonly Person[]):MusicTab{return tab.kind==="owner"&&!people.some(p=>p.id===tab.id)?ALL:tab;}
export function filterRows(queue:MusicQueue|undefined,tab:MusicTab,query:string,people:readonly Person[]):QueueRow[]{if(tab.kind==="radio")return [];const q=query.trim().toLocaleLowerCase();return (queue?.entries??[]).filter(row=>(tab.kind!=="owner"||tab.id===row.publisher_id)&&(!q||`${row.track.title} ${row.track.artist} ${people.find(p=>p.id===row.publisher_id)?.nickname??""}`.toLocaleLowerCase().includes(q)));}
/** Dragging after the last visible row anchors in the full list, not the filtered tail. */
export function dropBefore(full:readonly QueueRow[],rowId:string,targetId:string,after:boolean):string|null|undefined{if(rowId===targetId||!full.some(r=>r.id===rowId))return undefined;const without=full.filter(r=>r.id!==rowId),index=without.findIndex(r=>r.id===targetId);return index<0?undefined:after?without[index+1]?.id??null:targetId;}
export function activeRow(page:Page|null|undefined):QueueRow|undefined{const source=page?.state.source;if(source?.kind!=="personal")return undefined;return page?.queue?.entries.find(r=>r.id===page.queue?.current_id)??page?.queue?.entries.find(r=>r.publisher_id===source.publisher_id&&r.track.id===source.track_id);}
