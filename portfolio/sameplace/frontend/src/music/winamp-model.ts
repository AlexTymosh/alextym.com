/** Pure presentation helpers. IDs are opaque; a filter is never playback authority. */
import type {MusicQueue, Page, QueueRow} from "./shared-playback";
export type Person={id:string;nickname:string;self:boolean};
export type MusicTab={kind:"all"}|{kind:"radio"}|{kind:"favorites"}|{kind:"owner";id:string};
export const ALL:MusicTab={kind:"all"};
export const tabKey=(tab:MusicTab)=>tab.kind==="owner"?`owner:${tab.id}`:tab.kind;
export function initials(name:string){const parts=name.trim().split(/\s+/).filter(Boolean);return parts.length>1?(Array.from(parts[0])[0]+Array.from(parts[1])[0]).toLocaleUpperCase():Array.from(parts[0]??"?").slice(0,2).join("").toLocaleUpperCase();}
export function shortOwner(name:string){const first=name.trim().split(/\s+/)[0]??"";const chars=Array.from(first);return chars.length>12?chars.slice(0,11).join("")+"…":first;}
export function seekKey(key:string,value:number,max:number){const increments:Record<string,number>={ArrowLeft:-5000,ArrowDown:-5000,ArrowRight:5000,ArrowUp:5000,PageDown:-30000,PageUp:30000};if(key==="Home")return 0;if(key==="End")return max;if(!Object.hasOwn(increments,key))return null;return Math.min(max,Math.max(0,value+increments[key]));}
export function trackLabel(title:string,artist:string){return artist?`${artist} — ${title}`:title;}
export function displayTime(ms:number|null){if(ms===null||!Number.isFinite(ms))return "—";const seconds=Math.max(0,Math.floor(ms/1000));return `${Math.floor(seconds/60).toString().padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`;}
export function activeTab(page:Page|null|undefined):MusicTab{const source=page?.state.source;if(source?.kind==="radio"&&page?.sources[source.source_id]?.mode==="live_radio")return {kind:"radio"};const owner=page?.queue?.owner_id;if(owner)return {kind:"owner",id:owner};return ALL;}
export function validTab(tab:MusicTab,people:readonly Person[]):MusicTab{return tab.kind==="owner"&&!people.some(p=>p.id===tab.id)?ALL:tab;}
export function filterRows(queue:MusicQueue|undefined,tab:MusicTab,query:string,people:readonly Person[],favorites:readonly string[]=[]):QueueRow[]{if(tab.kind==="radio")return [];const q=query.trim().toLocaleLowerCase();return (queue?.entries??[]).filter(row=>(tab.kind!=="owner"||tab.id===row.publisher_id)&&(tab.kind!=="favorites"||favorites.includes(trackFavoriteKey(row)))&&(!q||`${row.track.title} ${row.track.artist} ${people.find(p=>p.id===row.publisher_id)?.nickname??""}`.toLocaleLowerCase().includes(q)));}
/** Dragging after the last visible row anchors in the full list, not the filtered tail. */
export function dropBefore(full:readonly QueueRow[],rowId:string,targetId:string,after:boolean):string|null|undefined{if(rowId===targetId||!full.some(r=>r.id===rowId))return undefined;const without=full.filter(r=>r.id!==rowId),index=without.findIndex(r=>r.id===targetId);return index<0?undefined:after?without[index+1]?.id??null:targetId;}
export function activeRow(page:Page|null|undefined):QueueRow|undefined{const source=page?.state.source;if(source?.kind!=="personal")return undefined;return page?.queue?.entries.find(r=>r.id===page.queue?.current_id)??page?.queue?.entries.find(r=>r.publisher_id===source.publisher_id&&r.track.id===source.track_id);}

/** Personal, device-local references only: never retain a title, path or audio bytes. */
export type Favorites={tracks:string[];radios:string[]};
export const emptyFavorites=():Favorites=>({tracks:[],radios:[]});
export const trackFavoriteKey=(row:Pick<QueueRow,"publisher_id"|"track">)=>`${row.publisher_id}:${row.track.id}`;
const favoriteTrack=/^[a-f0-9]{32}:[a-f0-9]{32}$/;
const favoriteRadio=/^(?:melodia_disco|radio_roks|retro_radio|radio_[a-f0-9]{32})$/;
const MAX_FAVORITES=2000;
export function favoriteStorageKey(account:string){return `sameplace.music.favorites.v1:${JSON.stringify(account)}`;}
export function readFavorites(storage:Pick<Storage,"getItem">|null,account:string):Favorites{try{const raw=JSON.parse(storage?.getItem(favoriteStorageKey(account))??"null");const valid=(v:unknown,pattern:RegExp):string[]=>Array.isArray(v)?Array.from(new Set(v.filter((x):x is string=>typeof x==="string"&&pattern.test(x)))).slice(0,MAX_FAVORITES):[];return {tracks:valid(raw?.tracks,favoriteTrack),radios:valid(raw?.radios,favoriteRadio)};}catch{return emptyFavorites();}}
export function toggleFavorite(value:Favorites,kind:keyof Favorites,id:string):Favorites{if(!(kind==="tracks"?favoriteTrack:favoriteRadio).test(id))return value;const old=value[kind];return {...value,[kind]:old.includes(id)?old.filter(x=>x!==id):[...old.slice(-(MAX_FAVORITES-1)),id]};}
export function sortFavoriteRadios<T extends {id:string}>(rows:readonly T[],favorites:readonly string[]):T[]{return rows.slice().sort((a,b)=>Number(favorites.includes(b.id))-Number(favorites.includes(a.id)));}
