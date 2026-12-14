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
type PreparedCandidate=Candidate&{track:LocalTrack};
export type ImportResult={record:LibraryRecord;added:number;skipped:number;limited:boolean;addedToPlaylist:number;requiresRelink:number;duplicates:number;duplicateIds:string[];queueIds:string[]};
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
type AudioTags={title?:string;artist?:string};
const tagText=(value:string,limit:number)=>{const cleaned=value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g," ").trim();return !cleaned||/^[a-z]:[\\/]|^[/\\]|^(?:file:|blob:|https?:)/i.test(cleaned)?undefined:Array.from(cleaned).join("").slice(0,limit).replace(/[\ud800-\udbff]$/,"");};
const ascii=(a:Uint8Array,p:number,n:number)=>String.fromCharCode(...Array.from(a.subarray(p,p+n)));
const intAt=(a:Uint8Array,p:number,n:number,little=false)=>{if(p<0||p+n>a.length)return -1;let v=0;for(let i=0;i<n;i++)v=v*256+a[p+(little?n-i-1:i)];return v;};
const syncAt=(a:Uint8Array,p:number)=>p+4<=a.length&&a.subarray(p,p+4).every(v=>v<128)?a[p]*2097152+a[p+1]*16384+a[p+2]*128+a[p+3]:-1;
const decode=(a:Uint8Array,encoding="utf-8")=>{try{return new TextDecoder(encoding).decode(a).replace(/\u0000[\s\S]*$/,"");}catch{return "";}};
function tagsFromBytes(a:Uint8Array,scanMp4=false):AudioTags{
 const tags:AudioTags={};
 function put(key:keyof AudioTags,value:string){const text=tagText(value,key==="title"?LIBRARY_LIMITS.title:LIBRARY_LIMITS.artist);if(text&&!tags[key])tags[key]=text;}
 // ID3v2.2/2.3/2.4 text frames, excluding compressed/encrypted/unsynchronised variants.
 if(ascii(a,0,3)==="ID3"&&[2,3,4].includes(a[3])&&!(a[5]&0x80)){
  const ver=a[3],size=syncAt(a,6),end=Math.min(a.length,10+size);let p=10;
  if(a[5]&0x40){const extra=ver===4?syncAt(a,p):intAt(a,p,4);p=extra>=0?p+extra+(ver===3?4:0):end;}
  while(p+(ver===2?6:10)<=end){const k=ascii(a,p,ver===2?3:4),n=ver===2?intAt(a,p+3,3):ver===4?syncAt(a,p+4):intAt(a,p+4,4),header=ver===2?6:10,flags=ver===2?0:a[p+9];p+=header;if(n<=0||p+n>end)break;
   if(["TT2","TIT2","TP1","TPE1"].includes(k)&&!flags){const enc=["windows-1252","utf-16","utf-16be","utf-8"][a[p]];if(enc)put(k==="TT2"||k==="TIT2"?"title":"artist",decode(a.subarray(p+1,p+n),enc));}p+=n;
  }
 }
 function comments(p:number,end:number){const vendor=intAt(a,p,4,true);if(vendor<0||vendor>end-p-4)return;p+=4+vendor;const count=intAt(a,p,4,true);p+=4;if(count<0||count>4096)return;for(let i=0;i<count&&p+4<=end;i++){const n=intAt(a,p,4,true);p+=4;if(n<0||n>end-p)return;const text=decode(a.subarray(p,p+n)),eq=text.indexOf("=");if(eq>0){const key=text.slice(0,eq).toUpperCase();if(key==="TITLE"||key==="ARTIST")put(key==="TITLE"?"title":"artist",text.slice(eq+1));}p+=n;}}
 if(ascii(a,0,4)==="fLaC"){for(let p=4;p+4<=a.length;){const kind=a[p]&127,last=a[p]&128,n=intAt(a,p+1,3);p+=4;if(n<0||p+n>a.length)break;if(kind===4)comments(p,p+n);p+=n;if(last)break;}}
 if(ascii(a,0,4)==="RIFF"&&ascii(a,8,4)==="WAVE"){for(let p=12;p+8<=a.length;){const n=intAt(a,p+4,4,true),kind=ascii(a,p,4);p+=8;if(n<0||p+n>a.length)break;if(kind==="LIST"&&ascii(a,p,4)==="INFO"){for(let q=p+4;q+8<=p+n;){const k=ascii(a,q,4),s=intAt(a,q+4,4,true);q+=8;if(s<0||q+s>p+n)break;if(k==="INAM"||k==="IART")put(k==="INAM"?"title":"artist",decode(a.subarray(q,q+s),"windows-1252"));q+=s+s%2;}}p+=n+n%2;}}
 // Ogg comment packets are assembled from lacing segments, bounded by the read window.
 if(ascii(a,0,4)==="OggS"){let packet:number[]=[];for(let p=0;p+27<=a.length&&ascii(a,p,4)==="OggS";){const count=a[p+26];if(p+27+count>a.length)break;let q=p+27+count;for(let i=0;i<count;i++){const n=a[p+27+i];if(q+n>a.length||packet.length+n>1048576)return tags;for(let j=q;j<q+n;j++)packet.push(a[j]);q+=n;if(n<255){const b=new Uint8Array(packet);if(ascii(b,0,8)==="OpusTags"||b[0]===3&&ascii(b,1,6)==="vorbis"){const c=oggComments(b,ascii(b,0,8)==="OpusTags"?8:7);if(c.title)put("title",c.title);if(c.artist)put("artist",c.artist);return tags;}packet=[];}}p=q;}}
 // MP4/M4A iTunes text atoms in an ilst container, including tail moov reads.
 if(scanMp4)for(let i=4;i+16<=a.length;i++){if(a[i]!==0xa9&&a[i]!==0x61)continue;const k=ascii(a,i,4);if(k!=="\u00a9nam"&&k!=="\u00a9ART"&&k!=="aART")continue;const n=intAt(a,i-4,4),end=i-4+n;if(n<24||end>a.length||ascii(a,i+8,4)!=="data")continue;const child=intAt(a,i+4,4);if(child<16||i+4+child>end||intAt(a,i+12,4)!==1)continue;put(k==="\u00a9nam"?"title":"artist",decode(a.subarray(i+20,i+4+child)));}
 return tags;
}
function oggComments(a:Uint8Array,p:number):AudioTags{const result:AudioTags={},vendor=intAt(a,p,4,true);if(vendor<0||vendor>a.length-p-4)return result;p+=4+vendor;const count=intAt(a,p,4,true);p+=4;if(count<0||count>4096)return result;for(let i=0;i<count&&p+4<=a.length;i++){const n=intAt(a,p,4,true);p+=4;if(n<0||n>a.length-p)break;const v=decode(a.subarray(p,p+n));p+=n;const eq=v.indexOf("=");if(eq<1)continue;const k=v.slice(0,eq).toUpperCase();if(k==="TITLE"&&!result.title)result.title=v.slice(eq+1);if(k==="ARTIST"&&!result.artist)result.artist=v.slice(eq+1);}return result;}
export async function readAudioTags(file:Blob):Promise<AudioTags>{const limit=1024*1024,head=new Uint8Array(await file.slice(0,limit).arrayBuffer()),tail=file.size>limit?new Uint8Array(await file.slice(Math.max(limit,file.size-limit)).arrayBuffer()):head;const mp4=ascii(head,4,4)==="ftyp",first=tagsFromBytes(head,mp4),last:AudioTags=tail===head?{}:tagsFromBytes(tail,mp4);const result={title:first.title??last.title,artist:first.artist??last.artist};if(tail.length>=128&&ascii(tail,tail.length-128,3)==="TAG"){const p=tail.length-125;result.title??=tagText(decode(tail.subarray(p,p+30),"windows-1252"),LIBRARY_LIMITS.title);result.artist??=tagText(decode(tail.subarray(p+30,p+60),"windows-1252"),LIBRARY_LIMITS.artist);}return result;}
/** SHA-256 over a versioned fixed-size chunk digest sequence; memory stays bounded. */
export async function audioFingerprint(file:Blob,signal:AbortSignal):Promise<string>{const chunk=4*1024*1024,parts:string[]=["sameplace-audio-v1",String(file.size)];for(let p=0;p<file.size;p+=chunk){if(signal.aborted)throw Error("MUSIC_LIBRARY_CLOSED");const hash=await crypto.subtle.digest("SHA-256",await file.slice(p,p+chunk).arrayBuffer());parts.push(Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join(""));}if(signal.aborted)throw Error("MUSIC_LIBRARY_CLOSED");const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(parts.join(":")));return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("");}
/** Production imports retain an atomic device-only copy. Legacy session-only mode is
 * retained for isolated callers; closing the instance never deletes durable copies. */
export class LibraryFiles {
 private readonly session=new Map<string,File>();
 private readonly durationCache=new Map<string,{key:string;durationMs:number|null}>();
 private removedSession:{id:string;file:File}|null=null;
 private active=true;
 private readonly aborter=new AbortController();
 constructor(private readonly store:PersonalLibrary,private readonly canPlay=browserCanPlay,private readonly durable=false){}
 close(){if(!this.active)return;this.active=false;this.aborter.abort();this.session.clear();this.durationCache.clear();this.removedSession=null;this.store.close();}
 private check(){if(!this.active)throw new Error("MUSIC_LIBRARY_CLOSED");}
 async access(track:LocalTrack,request=false):Promise<FileResult>{
  this.check();try{
   let file:File|undefined;
   if(this.durable){const copy=await this.store.readAudio(track.id);this.check();if(copy)return supportedAudio(copy,this.canPlay)?{state:"ready",file:copy}:{state:"unsupported"};}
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
 async publicationAccess(track:LocalTrack,report?:(state:FileState)=>void):Promise<boolean|{durationMs:number|null}>{
  const result=await this.access(track,false);report?.(result.state);if(result.state!=="ready")return false;if(track.durationMs!==null)return true;
  const key=`${result.file.size}:${result.file.lastModified}:${result.file.name}`,cached=this.durationCache.get(track.id);if(cached?.key===key)return {durationMs:cached.durationMs};
  const durationMs=await inspectAudio(result.file,this.aborter.signal).catch(()=>null);this.check();this.durationCache.set(track.id,{key,durationMs});return {durationMs};
 }
 async importSources(sources:readonly (FileSystemHandle|File)[],base:LibraryRecord,playlistId?:string,rememberSelection=false):Promise<ImportResult>{
  this.check();let record=base,added=0,skipped=0,visited=0,requiresRelink=0,duplicates=0,limited=sources.length>MAX_IMPORT;const batch:PreparedCandidate[]=[],duplicateIds=new Set<string>(),queueIds=new Set<string>();
  const known=new Map(base.tracks.filter(t=>t.fingerprint).map(t=>[t.fingerprint!,t] as const)),legacy=new Map<string,File|null>();
  // Legacy records have no fingerprint. Only read already accessible files, never prompt.
  for(const track of base.tracks){if(!track.fingerprint){const result=await this.access(track,false);legacy.set(track.id,result.state==="ready"?result.file:null);}}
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
  const flush=async()=>{if(!batch.length)return;this.check();const items=batch.splice(0),entries=items.map(item=>item.track);
   record=await this.store.apply({kind:"add",tracks:entries,...(playlistId?{playlistId}:{}),...(rememberSelection?{rememberQueue:true}:{})},record.revision,this.durable?items.map(item=>({id:item.track.id,file:item.file})):[]);this.check();added+=entries.length;requiresRelink+=this.durable?0:entries.filter(t=>!t.handle).length;};
  // Keep session Files only after the associated persistent descriptor commits.
  const commitBatch=async()=>{const retained=batch.slice();const first=record.tracks.length;await flush();retained.forEach((item,i)=>{if(!this.durable&&!item.handle)this.session.set(record.tracks[first+i].id,item.file);});};
  for(const source of sources.slice(0,MAX_IMPORT)){for await(const candidate of walk(source,0)){
   this.check();if(!supportedAudio(candidate.file,this.canPlay)){skipped++;continue;}
    const fingerprint=await audioFingerprint(candidate.file,this.aborter.signal);this.check();let existing=known.get(fingerprint);
    if(!existing){for(const track of record.tracks){const file=legacy.get(track.id);if(!file||file.size!==candidate.file.size)continue;const hash=await audioFingerprint(file,this.aborter.signal);known.set(hash,track);legacy.delete(track.id);if(hash===fingerprint){existing=track;break;}}}
    if(existing){duplicates++;duplicateIds.add(existing.id);queueIds.add(existing.id);
     if(record.tracks.some(t=>t.id===existing!.id)){await commitBatch();const currentFile=await this.access(existing,false),durationMs=existing.durationMs??await inspectAudio(candidate.file,this.aborter.signal).catch(()=>null);this.check();
      if(currentFile.state!=="ready"){record=await this.store.apply({kind:"relink",id:existing.id,fingerprint,durationMs,...(candidate.handle?{handle:candidate.handle}:{})},record.revision,this.durable?[{id:existing.id,file:candidate.file}]:[]);if(!this.durable&&!candidate.handle)this.session.set(existing.id,candidate.file);else this.session.delete(existing.id);}
      else if(!existing.fingerprint||existing.durationMs===null&&durationMs!==null||this.durable&&!await this.store.readAudio(existing.id))record=await this.store.apply({kind:"identify",id:existing.id,fingerprint,durationMs},record.revision,this.durable?[{id:existing.id,file:candidate.file}]:[]);
      known.set(fingerprint,record.tracks.find(t=>t.id===existing!.id)!);
     }continue;}
    if(record.tracks.length+batch.length>=LIBRARY_LIMITS.tracks){limited=true;break;}
    const tags=await readAudioTags(candidate.file).catch(()=>({} as AudioTags)),durationMs=await inspectAudio(candidate.file,this.aborter.signal).catch(()=>null);this.check();
    const track:LocalTrack={id:newLibraryId(),title:tags.title??clean(candidate.file.name.replace(/\.[^.]+$/,"")),artist:tags.artist??"",durationMs,fingerprint,...(candidate.handle?{handle:candidate.handle}:{})};
    known.set(fingerprint,track);queueIds.add(track.id);batch.push({...candidate,track});if(batch.length===LIBRARY_LIMITS.batch)await commitBatch();
  }if(limited&&record.tracks.length+batch.length>=LIBRARY_LIMITS.tracks||visited>=MAX_SCAN)break;}
  await commitBatch();if(playlistId){const playlist=record.playlists.find(p=>p.id===playlistId);if(playlist){const ids=Array.from(duplicateIds).filter(id=>!playlist.trackIds.includes(id)).slice(0,LIBRARY_LIMITS.entries-playlist.trackIds.length);if(ids.length)record=await this.store.apply({kind:"putPlaylist",playlist:{...playlist,trackIds:[...playlist.trackIds,...ids]}},record.revision);}}
  const addedToPlaylist=playlistId?(record.playlists.find(p=>p.id===playlistId)?.trackIds.length??0)-(base.playlists.find(p=>p.id===playlistId)?.trackIds.length??0):0;return {record,added,skipped,limited,addedToPlaylist,requiresRelink,duplicates,duplicateIds:Array.from(duplicateIds),queueIds:Array.from(queueIds)};
 }
 async relink(track:LocalTrack,source:FileSystemHandle|File,revision:number):Promise<LibraryRecord>{
  this.check();const handle=nativeFile(source)?source:undefined,file=handle?await handle.getFile():source instanceof File?source:null;
  this.check();if(!file||!supportedAudio(file,this.canPlay))throw new Error("MUSIC_FILE_UNSUPPORTED");
  const fingerprint=await audioFingerprint(file,this.aborter.signal),durationMs=await inspectAudio(file,this.aborter.signal).catch(()=>null);this.check();const current=await this.store.read();if(current.tracks.some(t=>t.id!==track.id&&t.fingerprint===fingerprint))throw Error("MUSIC_LIBRARY_DUPLICATE");
  const next=await this.store.apply({kind:"relink",id:track.id,fingerprint,durationMs,...(handle?{handle}:{})},revision,this.durable?[{id:track.id,file}]:[]);this.check();this.session.delete(track.id);if(!this.durable&&!handle)this.session.set(track.id,file);return next;
 }
 discardForgotten(id:string){if(this.removedSession?.id===id)this.removedSession=null;}
 forgetAll(){this.session.clear();this.durationCache.clear();this.removedSession=null;}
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
 const queueIndex=before.queueIds?.indexOf(id)??-1;
 return {revision:after.revision,command:{kind:"restore",track,playlists:before.playlists.filter(p=>p.trackIds.includes(id)),...(queueIndex>=0?{queueIndex}:{})}};
}
