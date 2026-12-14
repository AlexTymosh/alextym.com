import {changeLibrary,duplicateAliases,emptyLibrary,validAccountKey,validLibrary,type LibraryCommand,type LibraryRecord} from "./library-model";

const DATABASE="sameplace.personal-music";
const STORE="libraries", AUDIO="audio-copies";
const VERSION=2;
const MAX_COPY_BYTES=256*1024*1024;
const unavailable=()=>new Error("MUSIC_LIBRARY_STORAGE_UNAVAILABLE");
const closed=()=>new Error("MUSIC_LIBRARY_CLOSED");
const invalid=()=>new Error("MUSIC_LIBRARY_INVALID");
const storageError=(error:DOMException|null)=>error?.name==="QuotaExceededError"?new Error("MUSIC_LIBRARY_QUOTA"):unavailable();
export type AudioCopy={id:string;file:File};
export interface PersonalLibrary {
  read():Promise<LibraryRecord>;
  readAudio(id:string):Promise<File|null>;
  apply(command:LibraryCommand,expectedRevision?:number,copies?:readonly AudioCopy[]):Promise<LibraryRecord>;
  close():void;
}
/** Private device-only audio copies and descriptors share one atomic transaction.
 * No copies are put in the metadata record or network projection. */
export async function openPersonalLibrary(account:string):Promise<PersonalLibrary> {
  if(!validAccountKey(account))throw invalid();
  if(typeof indexedDB==="undefined")throw unavailable();
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    let failed=false;
    let request:IDBOpenDBRequest;
    try{request=indexedDB.open(DATABASE,VERSION);}catch{reject(unavailable());return;}
    request.onupgradeneeded=()=>{if(failed){request.transaction?.abort();return;}if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE);if(!request.result.objectStoreNames.contains(AUDIO))request.result.createObjectStore(AUDIO);};
    request.onblocked=()=>{failed=true;reject(unavailable());};
    request.onerror=()=>{failed=true;reject(storageError(request.error));};
    request.onsuccess=()=>{if(failed){request.result.close();return;}resolve(request.result);};
  });
  let active=true;
  const pending=new Set<IDBTransaction>();
  const key=(id:string)=>[account,id];
  function close(){if(!active)return;active=false;pending.forEach(tx=>{try{tx.abort();}catch{/* Already complete. */}});pending.clear();db.close();}
  db.onversionchange=close;
  db.onclose=close;
  function transact(command?:LibraryCommand,expectedRevision?:number,copies:readonly AudioCopy[]=[]):Promise<LibraryRecord>{
    if(!active)return Promise.reject(closed());
    return new Promise((resolve,reject)=>{
      let tx:IDBTransaction;
      try{tx=db.transaction(command?[STORE,AUDIO]:[STORE],command?"readwrite":"readonly");}catch{reject(unavailable());return;}
      pending.add(tx);
      let result:LibraryRecord|undefined;
      let failure:Error|undefined;
      tx.oncomplete=()=>{pending.delete(tx);if(!active)reject(closed());else if(result)resolve(result);else reject(unavailable());};
      tx.onabort=()=>{pending.delete(tx);reject(!active?closed():failure??storageError(tx.error));};
      tx.onerror=event=>{const request=event.target;if(request instanceof IDBRequest&&request.error)failure??=storageError(request.error);};
      try{
        const store=tx.objectStore(STORE),request=store.get(account);
        request.onsuccess=()=>{
          try{
            if(!active)throw closed();
            const value:unknown=request.result===undefined?emptyLibrary():request.result;
            if(!validLibrary(value))throw invalid();
            if(expectedRevision!==undefined&&value.revision!==expectedRevision)throw new Error("MUSIC_LIBRARY_CONFLICT");
            result=command?changeLibrary(value,command):value;
            if(!command)return;
            const audio=tx.objectStore(AUDIO),next=result,ids=new Set(next.tracks.map(t=>t.id));
            const allowed=command.kind==="add"?command.tracks.map(t=>t.id):command.kind==="relink"||command.kind==="identify"?[command.id]:command.kind==="restore"?[command.track.id]:[];
            for(const item of copies){if(!ids.has(item.id)||!allowed.includes(item.id))throw invalid();audio.put(item.file,key(item.id));}
            // A changed source must not fall back to bytes of its previous version.
            if(command.kind==="relink"&&!copies.some(c=>c.id===command.id))audio.delete(key(command.id));
            if(command.kind==="deduplicate"){
              const aliases=duplicateAliases(value),groups=new Map<string,string[]>();
              aliases.forEach((keep,drop)=>{groups.set(keep,[...(groups.get(keep)??[]),drop]);});
              // All reads and writes stay inside this transaction; only delete a
              // duplicate copy after the canonical copy has been selected.
              groups.forEach((drops,keep)=>{const candidates=[keep,...drops];const select=(index:number)=>{if(index>=candidates.length)return;const get=audio.get(key(candidates[index]));get.onsuccess=()=>{if(get.result instanceof File){if(index)audio.put(get.result,key(keep));drops.forEach(id=>audio.delete(key(id)));}else select(index+1);};};select(0);});
            }else for(const old of value.tracks){if(!ids.has(old.id))audio.delete(key(old.id));}
            store.put(next,account);
          }catch(error){failure=error instanceof Error&&/^MUSIC_LIBRARY_/.test(error.message)?error:unavailable();tx.abort();}
        };
      }catch{failure=unavailable();tx.abort();}
    });
  }
  function readAudio(id:string):Promise<File|null>{
    if(!active)return Promise.reject(closed());
    if(!/^[a-f0-9]{32}$/.test(id))return Promise.reject(invalid());
    return new Promise((resolve,reject)=>{let tx:IDBTransaction;try{tx=db.transaction(AUDIO,"readonly");}catch{reject(unavailable());return;}pending.add(tx);let file:File|null=null;const req=tx.objectStore(AUDIO).get(key(id));req.onsuccess=()=>{file=req.result instanceof File?req.result:null;};tx.oncomplete=()=>{pending.delete(tx);if(active)resolve(file);else reject(closed());};tx.onabort=()=>{pending.delete(tx);reject(active?storageError(tx.error):closed());};});
  }
  return {read:()=>transact(),readAudio,apply:(command,expectedRevision,copies=[])=>{
    if(!active)return Promise.reject(closed());
    if(!command||typeof command!=="object"||expectedRevision!==undefined&&(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)||command.kind!=="add"&&expectedRevision===undefined)return Promise.reject(invalid());
    if(copies.length>100||new Set(copies.map(c=>c.id)).size!==copies.length||copies.some(c=>!(c.file instanceof File)||!c.file.size||!/^[a-f0-9]{32}$/.test(c.id)))return Promise.reject(invalid());
    if(copies.some(c=>c.file.size>MAX_COPY_BYTES))return Promise.reject(new Error("MUSIC_LIBRARY_COPY_LIMIT"));
    let copy:LibraryCommand;
    try{copy=structuredClone(command);}catch{return Promise.reject(invalid());}
    return transact(copy,expectedRevision,copies.map(c=>({...c})));
  },close};
}
