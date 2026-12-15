/** Local-only personal library. Never use this record as a network projection. */
export const LIBRARY_LIMITS = Object.freeze({tracks:5000, playlists:50, entries:1000, batch:100, title:256, artist:128, durationMs:3600000});
export type MissingPolicy = "remove" | "keep" | "ask";
export type LocalTrack = {id:string;title:string;artist:string;durationMs:number|null;handle?:FileSystemFileHandle;fingerprint?:string};
export type LocalPlaylist = {id:string;title:string;trackIds:string[]};
export type LibraryRecord = {schema:1;revision:number;publicationConsent:boolean;missingPolicy:MissingPolicy;tracks:LocalTrack[];playlists:LocalPlaylist[];queueIds?:string[]};
export type LibraryCommand =
  | {kind:"add";tracks:LocalTrack[];playlistId?:string;rememberQueue?:boolean}
  | {kind:"edit";id:string;title:string;artist:string;durationMs:number|null}
  | {kind:"relink";id:string;handle?:FileSystemFileHandle;fingerprint?:string;durationMs?:number|null}
  | {kind:"identify";id:string;fingerprint:string;durationMs:number|null}
  | {kind:"rememberQueue";ids:string[]}
  | {kind:"forgetQueue";id:string}
  | {kind:"restoreQueue";id:string;index:number}
  | {kind:"deduplicate"}
  | {kind:"removeAll"}
  | {kind:"remove";id:string}
  | {kind:"restore";track:LocalTrack;playlists:LocalPlaylist[];queueIndex?:number}
  | {kind:"putPlaylist";playlist:LocalPlaylist}
  | {kind:"removePlaylist";id:string}
  | {kind:"consent";allowed:boolean}
  | {kind:"missingPolicy";policy:MissingPolicy};
const opaque = /^[a-f0-9]{32}$/;
const fingerprint = (v:unknown):v is string => typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const control = /[\u0000-\u001f\u007f]/;
const object = (value:unknown):value is Record<string,unknown> => !!value&&typeof value==="object"&&!Array.isArray(value);
const keys = (v:Record<string,unknown>,required:string[],optional:string[]=[]) => required.every(k=>Object.prototype.hasOwnProperty.call(v,k))&&Object.keys(v).every(k=>required.includes(k)||optional.includes(k));
const dense = (v:unknown[]):boolean => Array.from(v).every((_,i)=>Object.prototype.hasOwnProperty.call(v,i));
const id = (v:unknown):v is string => typeof v==="string"&&opaque.test(v);
const label = (v:unknown,limit:number,empty=false):v is string => typeof v==="string"&&v.length<=limit&&(empty||v.trim().length>0)&&!control.test(v);
const duration = (v:unknown):v is number|null => v===null||typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=LIBRARY_LIMITS.durationMs;
export function validAccountKey(value:unknown):value is string {return typeof value==="string"&&value.length>0&&value.length<=256&&value.trim()===value&&!control.test(value);}
function policy(value:unknown):value is MissingPolicy {return value==="remove"||value==="keep"||value==="ask";}
function handle(value:unknown):value is FileSystemFileHandle {
  return typeof FileSystemFileHandle!=="undefined"&&value instanceof FileSystemFileHandle&&value.kind==="file";
}
function track(value:unknown):value is LocalTrack {
  return object(value)&&keys(value,["id","title","artist","durationMs"],["handle","fingerprint"])&&(value.fingerprint===undefined||fingerprint(value.fingerprint))&&id(value.id)&&label(value.title,LIBRARY_LIMITS.title)&&label(value.artist,LIBRARY_LIMITS.artist,true)&&duration(value.durationMs)&&(value.handle===undefined||handle(value.handle));
}
function playlist(value:unknown):value is LocalPlaylist {
  return object(value)&&keys(value,["id","title","trackIds"])&&id(value.id)&&label(value.title,LIBRARY_LIMITS.title)&&Array.isArray(value.trackIds)&&value.trackIds.length<=LIBRARY_LIMITS.entries&&dense(value.trackIds)&&value.trackIds.every(id);
}
export function emptyLibrary():LibraryRecord {return {schema:1,revision:0,publicationConsent:false,missingPolicy:"remove",tracks:[],playlists:[]};}
/** Unknown/corrupt records fail closed. Never replace them with an empty record. */
export function validLibrary(value:unknown):value is LibraryRecord {
  if(!object(value)||!keys(value,["schema","revision","publicationConsent","missingPolicy","tracks","playlists"],["queueIds"])||value.schema!==1||typeof value.revision!=="number"||!Number.isSafeInteger(value.revision)||value.revision<0||typeof value.publicationConsent!=="boolean"||!policy(value.missingPolicy)||!Array.isArray(value.tracks)||value.tracks.length>LIBRARY_LIMITS.tracks||!dense(value.tracks)||!value.tracks.every(track)||!Array.isArray(value.playlists)||value.playlists.length>LIBRARY_LIMITS.playlists||!dense(value.playlists)||!value.playlists.every(playlist))return false;
  const ids=new Set(value.tracks.map(t=>t.id));
  return (value.queueIds===undefined||Array.isArray(value.queueIds)&&value.queueIds.length<=500&&dense(value.queueIds)&&value.queueIds.every(t=>id(t)&&ids.has(t))&&new Set(value.queueIds).size===value.queueIds.length)&&ids.size===value.tracks.length&&new Set(value.playlists.map(p=>p.id)).size===value.playlists.length&&value.playlists.every(p=>p.trackIds.every(t=>ids.has(t)));
}
/** Explicit queue selection wins; only an old full-collection consent can seed it. */
export function selectedQueueIds(record:LibraryRecord):string[]{return record.queueIds??(record.publicationConsent?record.tracks.slice(0,500).map(t=>t.id):[]);}
/** Queue mode exposes only the selected tracks, never the private library. */
export function roomQueueProjection(record:LibraryRecord):LibraryRecord {
 const ids=selectedQueueIds(record),byId=new Map(record.tracks.map(t=>[t.id,t]));
 return {...record,publicationConsent:ids.length>0,tracks:ids.flatMap(id=>{const t=byId.get(id);return t?[t]:[];}),playlists:[],queueIds:ids};
}
/** Only equal, already verified content fingerprints establish identity. */
export function duplicateAliases(value:LibraryRecord):Map<string,string>{
 const known=new Map<string,string>(),aliases=new Map<string,string>();
 for(const track of value.tracks){if(!track.fingerprint)continue;const keep=known.get(track.fingerprint);if(keep)aliases.set(track.id,keep);else known.set(track.fingerprint,track.id);}
 return aliases;
}
function rejected():never {throw new Error("MUSIC_LIBRARY_INVALID");}
/** Pure atomic command: no file IO, permission request, network or source deletion. */
export function changeLibrary(current:LibraryRecord,command:LibraryCommand):LibraryRecord {
  if(!validLibrary(current)||current.revision===Number.MAX_SAFE_INTEGER||!object(command))return rejected();
  const next:LibraryRecord={...current,revision:current.revision+1,tracks:current.tracks.slice(),playlists:current.playlists.slice()};
  switch(command.kind){
    case "add":
      if(!keys(command,["kind","tracks"],["playlistId","rememberQueue"])||!Array.isArray(command.tracks)||command.tracks.length===0||command.tracks.length>LIBRARY_LIMITS.batch||!dense(command.tracks)||!command.tracks.every(track))return rejected();
      const fingerprints=new Set(next.tracks.flatMap(t=>t.fingerprint?[t.fingerprint]:[]));
      for(const track of command.tracks){if(track.fingerprint&&fingerprints.has(track.fingerprint))throw Error("MUSIC_LIBRARY_DUPLICATE");if(track.fingerprint)fingerprints.add(track.fingerprint);}
      if(command.playlistId!==undefined){
       if(!id(command.playlistId))return rejected();
       const index=next.playlists.findIndex(p=>p.id===command.playlistId);if(index<0)return rejected();
       const p=next.playlists[index],remaining=LIBRARY_LIMITS.entries-p.trackIds.length;
       next.playlists[index]={...p,trackIds:[...p.trackIds,...command.tracks.slice(0,remaining).map(t=>t.id)]};
      }
      if(command.rememberQueue!==undefined&&typeof command.rememberQueue!=="boolean")return rejected();
      next.tracks.push(...command.tracks.map(t=>({...t})));
      if(command.rememberQueue)next.queueIds=Array.from(new Set([...selectedQueueIds(current),...command.tracks.map(t=>t.id)])).slice(0,500);
      break;
    case "edit": {
      if(!keys(command,["kind","id","title","artist","durationMs"]))return rejected();
      const index=next.tracks.findIndex(t=>t.id===command.id);if(index<0)return rejected();
      next.tracks[index]={...next.tracks[index],title:command.title,artist:command.artist,durationMs:command.durationMs};break;
    }
    case "identify": {
      if(!keys(command,["kind","id","fingerprint","durationMs"])||!fingerprint(command.fingerprint)||!duration(command.durationMs))return rejected();
      const index=next.tracks.findIndex(t=>t.id===command.id);if(index<0)return rejected();
      if(next.tracks.some(t=>t.id!==command.id&&t.fingerprint===command.fingerprint))throw Error("MUSIC_LIBRARY_DUPLICATE");
      const previous=next.tracks[index];next.tracks[index]={...previous,fingerprint:command.fingerprint,durationMs:previous.durationMs??command.durationMs};break;
    }
    case "relink": {
      if(!keys(command,["kind","id"],["handle","fingerprint","durationMs"])||command.handle!==undefined&&!handle(command.handle)||command.fingerprint!==undefined&&!fingerprint(command.fingerprint)||command.durationMs!==undefined&&!duration(command.durationMs))return rejected();
      const index=next.tracks.findIndex(t=>t.id===command.id);if(index<0)return rejected();
      if(command.fingerprint&&next.tracks.some(t=>t.id!==command.id&&t.fingerprint===command.fingerprint))throw Error("MUSIC_LIBRARY_DUPLICATE");
      const previous=next.tracks[index];
      next.tracks[index]={id:previous.id,title:previous.title,artist:previous.artist,durationMs:command.durationMs===undefined?previous.durationMs:command.durationMs,...(command.fingerprint?{fingerprint:command.fingerprint}:{}),...(command.handle?{handle:command.handle}:{})};break;
    }
    case "deduplicate": {
      if(!keys(command,["kind"]))return rejected();
      const aliases=duplicateAliases(current),canonical=(id:string)=>aliases.get(id)??id;
      const kept=next.tracks.filter(t=>!aliases.has(t.id)).map(t=>({...t})),byId=new Map(kept.map(t=>[t.id,t]));
      for(const track of next.tracks){const keep=aliases.get(track.id),target=keep?byId.get(keep):undefined;if(target){if(!target.handle&&track.handle)target.handle=track.handle;if(target.durationMs===null)target.durationMs=track.durationMs;}}
      next.tracks=kept;
      next.playlists=next.playlists.map(p=>({...p,trackIds:p.trackIds.map(canonical)}));
      if(current.queueIds)next.queueIds=Array.from(new Set(current.queueIds.map(canonical)));
      break;
    }
    case "rememberQueue": {
      if(!keys(command,["kind","ids"])||!Array.isArray(command.ids)||command.ids.length>500||!dense(command.ids)||!command.ids.every(id))return rejected();
      const known=new Set(next.tracks.map(t=>t.id));
      if(!command.ids.every(t=>known.has(t)))return rejected();
      const selected=Array.from(new Set([...selectedQueueIds(current),...command.ids]));
      if(selected.length>500)return rejected();
      next.queueIds=selected;break;
    }
    case "forgetQueue": {
      if(!keys(command,["kind","id"])||!id(command.id)||!selectedQueueIds(current).includes(command.id))return rejected();
      next.queueIds=selectedQueueIds(current).filter(t=>t!==command.id);break;
    }
    case "restoreQueue": {
      if(!keys(command,["kind","id","index"])||!id(command.id)||!current.tracks.some(t=>t.id===command.id))return rejected();
      const selected=selectedQueueIds(current).slice();
      if(selected.includes(command.id)||selected.length>=500||!Number.isSafeInteger(command.index)||command.index<0||command.index>selected.length)return rejected();
      selected.splice(command.index,0,command.id);next.queueIds=selected;break;
    }
    case "removeAll":
      if(!keys(command,["kind"]))return rejected();
      next.tracks=[];next.playlists=next.playlists.map(p=>({...p,trackIds:[]}));next.queueIds=[];break;
    case "remove":
      if(!keys(command,["kind","id"])||!next.tracks.some(t=>t.id===command.id))return rejected();
      next.tracks=next.tracks.filter(t=>t.id!==command.id);
      if(current.queueIds)next.queueIds=current.queueIds.filter(t=>t!==command.id);
      next.playlists=next.playlists.map(p=>({...p,trackIds:p.trackIds.filter(t=>t!==command.id)}));break;
    case "restore": {
      if(!keys(command,["kind","track","playlists"],["queueIndex"])||!track(command.track)||!Array.isArray(command.playlists)||command.playlists.length>LIBRARY_LIMITS.playlists||!dense(command.playlists)||!command.playlists.every(playlist)||new Set(command.playlists.map(p=>p.id)).size!==command.playlists.length||next.tracks.some(t=>t.id===command.track.id))return rejected();
      if(command.track.fingerprint&&next.tracks.some(t=>t.fingerprint===command.track.fingerprint))throw Error("MUSIC_LIBRARY_DUPLICATE");
      const restored=command.track.id;
      for(const previous of command.playlists){
        const index=next.playlists.findIndex(p=>p.id===previous.id),existing=next.playlists[index];
        if(!existing||existing.title!==previous.title||!previous.trackIds.includes(restored)||JSON.stringify(existing.trackIds)!==JSON.stringify(previous.trackIds.filter(id=>id!==restored)))return rejected();
        next.playlists[index]={...previous,trackIds:previous.trackIds.slice()};
      }
      next.tracks.push({...command.track});
      if(command.queueIndex!==undefined){
        const ids=(current.queueIds??[]).slice();
        if(!Number.isSafeInteger(command.queueIndex)||command.queueIndex<0||command.queueIndex>ids.length||ids.length>=500)return rejected();
        ids.splice(command.queueIndex,0,restored);next.queueIds=ids;
      }
      break;
    }
    case "putPlaylist": {
      if(!keys(command,["kind","playlist"])||!playlist(command.playlist))return rejected();
      const value={...command.playlist,trackIds:command.playlist.trackIds.slice()};
      const index=next.playlists.findIndex(p=>p.id===value.id);
      if(index<0)next.playlists.push(value);else next.playlists[index]=value;break;
    }
    case "removePlaylist":
      if(!keys(command,["kind","id"])||!next.playlists.some(p=>p.id===command.id))return rejected();
      next.playlists=next.playlists.filter(p=>p.id!==command.id);break;
    case "consent":
      if(!keys(command,["kind","allowed"])||typeof command.allowed!=="boolean")return rejected();
      next.publicationConsent=command.allowed;if(!command.allowed&&(current.queueIds!==undefined||current.publicationConsent))next.queueIds=[];break;
    case "missingPolicy":
      if(!keys(command,["kind","policy"])||!policy(command.policy))return rejected();
      next.missingPolicy=command.policy;break;
    default:return rejected();
  }
  if(!validLibrary(next))return rejected();
  return next;
}
