import {LIBRARY_LIMITS,type LibraryRecord,type LocalTrack,type LibraryCommand} from "./library-model";
import type {PersonalLibrary} from "./library-store";

export const AUDIO_ACCEPT=".mp3,.wav,.flac,.aac,.m4a,.ogg,.oga,.opus,audio/*";
const types:Record<string,string>={mp3:"audio/mpeg",wav:"audio/wav",flac:"audio/flac",aac:"audio/aac",m4a:"audio/mp4",ogg:"audio/ogg",oga:"audio/ogg",opus:'audio/ogg; codecs="opus"'};
const extension=(name:string)=>name.split(".").pop()?.toLowerCase()??"";
const clean=(name:string)=>name.replace(/[\u0000-\u001f\u007f]/g," ").trim().slice(0,LIBRARY_LIMITS.title)||"Audio";
export const newLibraryId=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,"0")).join("");
export type FileState="ready"|"permission"|"missing-unconfirmed"|"relink"|"unsupported"|"unreadable";
export type FileResult={state:"ready";file:File}|{state:Exclude<FileState,"ready">};
type PermissionHandle=FileSystemFileHandle&{queryPermission?:(options:{mode:"read"})=>Promise<PermissionState>;requestPermission?:(options:{mode:"read"})=>Promise<PermissionState>};
type Candidate={file:File;handle?:FileSystemFileHandle};
export type ImportResult={record:LibraryRecord;added:number;skipped:number;limited:boolean;addedToPlaylist:number;requiresRelink:number};
const MAX_IMPORT=5000,MAX_SCAN=10000,MAX_DEPTH=12;
function failure(error:unknown):FileResult {
 const name=error instanceof Error?error.name:"";
 if(name==="NotAllowedError"||name==="SecurityError")return {state:"permission"};
 // NotFoundError does NOT prove deletion (removable/offline volumes).
 if(name==="NotFoundError")return {state:"missing-unconfirmed"};
 return {state:"unreadable"};
}
export function supportedAudio(file:Pick<File,"name"|"type"|"size">,canPlay:(mime:string)=>boolean):boolean {
 const mime=types[extension(file.name)];return !!mime&&file.size>0&&canPlay(mime);
}
export function browserCanPlay(mime:string){return !!document.createElement("audio").canPlayType(mime);}
function nativeFile(value:unknown):value is FileSystemFileHandle {return typeof FileSystemFileHandle!=="undefined"&&value instanceof FileSystemFileHandle&&value.kind==="file";}
export function inputCandidates(files:FileList|readonly File[]):Candidate[]{return Array.from(files).slice(0,MAX_IMPORT).map(file=>({file}));}
type DropItem=DataTransferItem&{getAsFileSystemHandle?:()=>Promise<FileSystemHandle|null>};
/** Acquire handles during the drop event, not after an await. */
export function captureDrop(data:DataTransfer):Promise<(FileSystemHandle|File)[]> {
 const items=Array.from(data.items??[]).filter(x=>x.kind==="file").slice(0,MAX_IMPORT) as DropItem[];
 if(!items.length)return Promise.resolve(Array.from(data.files).slice(0,MAX_IMPORT));
 const pending=items.map(item=>{const fallback=item.getAsFile();try{return item.getAsFileSystemHandle?item.getAsFileSystemHandle().catch(()=>null).then(handle=>handle??fallback):Promise.resolve(fallback);}catch{return Promise.resolve(fallback);}});
 return Promise.all(pending).then(values=>values.filter((x):x is FileSystemHandle|File=>x!==null));
}
type PickWindow=Window&{showOpenFilePicker?:(options:object)=>Promise<FileSystemFileHandle[]>;showDirectoryPicker?:(options:object)=>Promise<FileSystemDirectoryHandle>};
export function supportsPicker(kind:"file"|"directory"){const w=window as PickWindow;return kind==="file"?typeof w.showOpenFilePicker==="function":typeof w.showDirectoryPicker==="function";}
export function pickSources(kind:"file"|"directory"):Promise<(FileSystemHandle|File)[]> {
 const w=window as PickWindow;
 if(kind==="file"&&w.showOpenFilePicker)return w.showOpenFilePicker({multiple:true,types:[{description:"Audio",accept:{"audio/*":AUDIO_ACCEPT.split(",").filter(x=>x.startsWith("."))}}]});
 if(kind==="directory"&&w.showDirectoryPicker)return w.showDirectoryPicker({mode:"read"}).then(handle=>[handle]);
 return Promise.reject(new Error("MUSIC_PICKER_UNAVAILABLE"));
}
/** Metadata-only probe; never plays, never uploads, always releases the URL. */
export function inspectAudio(file:File,signal:AbortSignal):Promise<number|null> {
 return new Promise((resolve,reject)=>{
  if(signal.aborted){reject(new Error("MUSIC_LIBRARY_CLOSED"));return;}
  const node=document.createElement("audio"),url=URL.createObjectURL(file);let done=false;
  const finish=(ok:boolean)=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener("abort",abort);const duration=Number.isFinite(node.duration)&&node.duration>=0&&node.duration*1000<=LIBRARY_LIMITS.durationMs?Math.round(node.duration*1000):null;node.onloadedmetadata=null;node.onerror=null;node.removeAttribute("src");node.load();URL.revokeObjectURL(url);if(ok)resolve(duration);else reject(new Error("MUSIC_FILE_UNREADABLE"));};
  const abort=()=>finish(false),timer=setTimeout(abort,8000);signal.addEventListener("abort",abort,{once:true});node.preload="metadata";node.onloadedmetadata=()=>finish(true);node.onerror=abort;node.src=url;
 });
}
/** Session files are intentionally not persistent. Each owner closes this instance
 * on account change, clearing all borrowed file references and pending work. */
export class LibraryFiles {
 private readonly session=new Map<string,File>();
 private removedSession:{id:string;file:File}|null=null;
 private active=true;
 private readonly aborter=new AbortController();
 constructor(private readonly store:PersonalLibrary,private readonly canPlay=browserCanPlay){}
 close(){if(!this.active)return;this.active=false;this.aborter.abort();this.session.clear();this.removedSession=null;this.store.close();}
 private check(){if(!this.active)throw new Error("MUSIC_LIBRARY_CLOSED");}
 async access(track:LocalTrack,request=false):Promise<FileResult>{
  this.check();try{
   let file:File|undefined;
   if(track.handle){const handle=track.handle as PermissionHandle;
    // Request directly in the user gesture, before awaiting any other operation.
    const permission=request&&handle.requestPermission?await handle.requestPermission({mode:"read"}):handle.queryPermission?await handle.queryPermission({mode:"read"}):"granted";
    this.check();if(permission!=="granted")return {state:"permission"};file=await handle.getFile();
   }else file=this.session.get(track.id);
   this.check();if(!file)return {state:"relink"};return supportedAudio(file,this.canPlay)?{state:"ready",file}:{state:"unsupported"};
  }catch(error){this.check();return failure(error);}
 }
 async inspect(track:LocalTrack,request=false):Promise<{state:FileState;durationMs?:number|null}>{
  const result=await this.access(track,request);if(result.state!=="ready")return {state:result.state};
  try{const durationMs=await inspectAudio(result.file,this.aborter.signal);this.check();return {state:"ready",durationMs};}catch{this.check();return {state:"unreadable"};}
 }
 async importSources(sources:readonly (FileSystemHandle|File)[],base:LibraryRecord,playlistId?:string):Promise<ImportResult>{
  this.check();let record=base,added=0,skipped=0,visited=0,requiresRelink=0,limited=sources.length>MAX_IMPORT;const batch:Candidate[]=[];
  async function* walk(source:FileSystemHandle|File,depth:number):AsyncGenerator<Candidate>{
   if(++visited>MAX_SCAN||depth>MAX_DEPTH){limited=true;return;}
   try{if(source instanceof File){yield {file:source};return;}
    if(nativeFile(source)){yield {file:await source.getFile(),handle:source};return;}
    if(source.kind==="directory"){
     const directory=source as FileSystemDirectoryHandle&{values:()=>AsyncIterableIterator<FileSystemHandle>};
     for await(const child of directory.values()){if(visited>=MAX_SCAN){limited=true;break;}yield* walk(child,depth+1);}
    }else skipped++;
   }catch{skipped++;}
  }
  const flush=async()=>{if(!batch.length)return;this.check();const entries=batch.splice(0).map(item=>({id:newLibraryId(),title:clean(item.file.name.replace(/\.[^.]+$/,"")),artist:"",durationMs:null,...(item.handle?{handle:item.handle}:{})}));
   record=await this.store.apply({kind:"add",tracks:entries,...(playlistId?{playlistId}:{})},record.revision);this.check();added+=entries.length;requiresRelink+=entries.filter(t=>!t.handle).length;};
  // Keep session Files only after the associated persistent descriptor commits.
  const commitBatch=async()=>{const retained=batch.slice();const first=record.tracks.length;await flush();retained.forEach((item,i)=>{if(!item.handle)this.session.set(record.tracks[first+i].id,item.file);});};
  for(const source of sources.slice(0,MAX_IMPORT)){for await(const candidate of walk(source,0)){
   this.check();if(!supportedAudio(candidate.file,this.canPlay)){skipped++;continue;}
   if(record.tracks.length+batch.length>=LIBRARY_LIMITS.tracks){limited=true;break;}
   batch.push(candidate);if(batch.length===LIBRARY_LIMITS.batch)await commitBatch();
  }if(limited&&record.tracks.length+batch.length>=LIBRARY_LIMITS.tracks||visited>=MAX_SCAN)break;}
  await commitBatch();const addedToPlaylist=playlistId?(record.playlists.find(p=>p.id===playlistId)?.trackIds.length??0)-(base.playlists.find(p=>p.id===playlistId)?.trackIds.length??0):0;return {record,added,skipped,limited,addedToPlaylist,requiresRelink};
 }
 async relink(track:LocalTrack,source:FileSystemHandle|File,revision:number):Promise<LibraryRecord>{
  this.check();const handle=nativeFile(source)?source:undefined,file=handle?await handle.getFile():source instanceof File?source:null;
  this.check();if(!file||!supportedAudio(file,this.canPlay))throw new Error("MUSIC_FILE_UNSUPPORTED");
  const next=await this.store.apply({kind:"relink",id:track.id,...(handle?{handle}:{})},revision);this.check();this.session.delete(track.id);if(!handle)this.session.set(track.id,file);return next;
 }
 forget(id:string){const file=this.session.get(id);this.removedSession=file?{id,file}:null;this.session.delete(id);}
 restoreForgotten(id:string){if(this.active&&this.removedSession?.id===id)this.session.set(id,this.removedSession.file);this.removedSession=null;}
}
export type UndoReference={revision:number;command:Extract<LibraryCommand,{kind:"restore"}>};
/** Only the owner can explicitly confirm physical absence; no error code alone
 * qualifies. Keep/ask policy never performs implicit removal. */
export function missingAction(policy:LibraryRecord["missingPolicy"],state:FileState,confirmed:boolean):"remove"|"keep"|"ask" {
 if(state!=="missing-unconfirmed"||!confirmed)return "keep";return policy;
}
export function removalUndo(before:LibraryRecord,id:string,after:LibraryRecord):UndoReference {
 const track=before.tracks.find(t=>t.id===id);if(!track||after.revision!==before.revision+1||after.tracks.some(t=>t.id===id))throw new Error("MUSIC_LIBRARY_INVALID");
 return {revision:after.revision,command:{kind:"restore",track,playlists:before.playlists.filter(p=>p.trackIds.includes(id))}};
}
