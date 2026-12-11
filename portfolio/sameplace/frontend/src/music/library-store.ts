import {changeLibrary,emptyLibrary,validAccountKey,validLibrary,type LibraryCommand,type LibraryRecord} from "./library-model";

const DATABASE="sameplace.personal-music";
const STORE="libraries";
const VERSION=1;
const unavailable=()=>new Error("MUSIC_LIBRARY_STORAGE_UNAVAILABLE");
const closed=()=>new Error("MUSIC_LIBRARY_CLOSED");
const invalid=()=>new Error("MUSIC_LIBRARY_INVALID");
export interface PersonalLibrary {
  read():Promise<LibraryRecord>;
  apply(command:LibraryCommand,expectedRevision?:number):Promise<LibraryRecord>;
  close():void;
}
/** One account per instance. Transactions serialize concurrent same-account tabs.
 * The authenticated caller must close on account switch and fence pending opens.
 * Browser storage is not a security boundary against hostile same-origin script. */
export async function openPersonalLibrary(account:string):Promise<PersonalLibrary> {
  if(!validAccountKey(account))throw invalid();
  if(typeof indexedDB==="undefined")throw unavailable();
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    let failed=false;
    let request:IDBOpenDBRequest;
    try{request=indexedDB.open(DATABASE,VERSION);}catch{reject(unavailable());return;}
    request.onupgradeneeded=()=>{if(failed){request.transaction?.abort();return;}if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE);};
    request.onblocked=()=>{failed=true;reject(unavailable());};
    request.onerror=()=>{failed=true;reject(unavailable());};
    request.onsuccess=()=>{if(failed){request.result.close();return;}resolve(request.result);};
  });
  let active=true;
  const pending=new Set<IDBTransaction>();
  function close(){if(!active)return;active=false;pending.forEach(tx=>{try{tx.abort();}catch{/* Already complete. */}});pending.clear();db.close();}
  db.onversionchange=close;
  db.onclose=close;
  function transact(command?:LibraryCommand,expectedRevision?:number):Promise<LibraryRecord>{
    if(!active)return Promise.reject(closed());
    return new Promise((resolve,reject)=>{
      let tx:IDBTransaction;
      try{tx=db.transaction(STORE,command?"readwrite":"readonly");}catch{reject(unavailable());return;}
      pending.add(tx);
      let result:LibraryRecord|undefined;
      let failure:Error|undefined;
      tx.oncomplete=()=>{pending.delete(tx);if(!active)reject(closed());else if(result)resolve(result);else reject(unavailable());};
      tx.onabort=()=>{pending.delete(tx);reject(!active?closed():failure??unavailable());};
      tx.onerror=()=>{failure??=unavailable();};
      try{
        const store=tx.objectStore(STORE),request=store.get(account);
        request.onsuccess=()=>{
          try{
            if(!active)throw closed();
            const value:unknown=request.result===undefined?emptyLibrary():request.result;
            if(!validLibrary(value))throw invalid();
            if(expectedRevision!==undefined&&value.revision!==expectedRevision)throw new Error("MUSIC_LIBRARY_CONFLICT");
            result=command?changeLibrary(value,command):value;
            if(command)store.put(result,account);
          }catch(error){failure=error instanceof Error&&/^MUSIC_LIBRARY_/.test(error.message)?error:unavailable();tx.abort();}
        };
      }catch{failure=unavailable();tx.abort();}
    });
  }
  return {read:()=>transact(),apply:(command,expectedRevision)=>{
    if(!active)return Promise.reject(closed());
    if(!command||typeof command!=="object"||expectedRevision!==undefined&&(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)||command.kind!=="add"&&expectedRevision===undefined)return Promise.reject(invalid());
    // Freeze the operation at invocation, not when the queued transaction runs.
    // Native handles are structured-cloneable; unsupported browsers fail safely.
    let copy:LibraryCommand;
    try{copy=structuredClone(command);}catch{return Promise.reject(invalid());}
    return transact(copy,expectedRevision);
  },close};
}
