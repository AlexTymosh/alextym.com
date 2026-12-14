/** Strict wire projection; only the existing server is playback authority. */
export const opaque=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
export const integer=(v:unknown,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=max;
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const stamp=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const choice=<T extends string>(v:unknown,values:readonly T[]):v is T=>typeof v==="string"&&values.includes(v as T);
const label=(v:unknown,max:number,empty=false):v is string=>typeof v==="string"&&v.length<=max*2&&(empty||!!v.trim())&&!/[\u0000-\u001f\u007f-\u009f]/.test(v)&&!(/^[a-z]:[\\/]|^[/\\]|^(file:|blob:|https?:)/i.test(v.trim()));
export type Proof={meeting_id:string;connection_id:string;membership_id:string};
export type Target={key:string;slug:string;proof:Proof;publisherId:string;locationId:string};
export type Personal={kind:"personal";publisher_id:string;generation:string;playlist_id:string|null;track_id:string;entry_index:number};
export type Source={kind:"none"}|{kind:"radio";source_id:string}|Personal;
export type State={revision:number;playback_epoch:string;source:Source;desired:"playing"|"paused"|"stopped";readiness:"idle"|"preparing"|"ready"|"recovering"|"failed";position_ms:number;server_now_ms:number;deadline_ms:number|null;recovering:boolean;shuffle:boolean;repeat:"off"|"one"|"all";can_control:boolean};
export type Publisher={publisher_id:string;generation:string;track_count:number;playlist_count:number};
export type Radio={id:string;mode:"recorded"|"live_radio";available:boolean;duration_ms:number|null;url?:string;name?:string};
export type PreviewEntry={index:number;track:Track};
export type PlaybackPreview={current:PreviewEntry;next:PreviewEntry[]};
export type QueueRow={id:string;publisher_id:string;generation:string;track:Track};
export type QueueInteractions={counts:Record<string,number>;mine:string[];undo:{id:string;expires_ms:number}[]};
export type MusicQueue={current_id:string|null;entries:QueueRow[];owner_id?:string|null;next_id?:string|null;interactions?:QueueInteractions};
export type Page={stopped_by?:string|null;queue?:MusicQueue;membership_id:string;state:State;sources:Record<string,Radio>;publishers:Publisher[];catalogue_version:string;can_moderate:boolean;can_publish:boolean;playback_preview?:PlaybackPreview|null;consent:{generation:string;allowed:boolean}|null};
export type Track={id:string;title:string;artist:string;duration_ms:number|null};
export type Cassette={id:string;title:string;track_ids:string[]};
export type Port=(read:boolean,body:object,signal:AbortSignal)=>Promise<unknown>;
export type FileAccess=(track:string,signal:AbortSignal)=>Promise<File|null>;
/** Parent-owned synchronous callback registration. A stale cleanup cannot
 * clear a replacement registration installed by another component lifetime. */
export function registerPlaybackCallback<T>(slot:{current:T|null},callback:T):()=>void{
 slot.current=callback;
 return()=>{if(slot.current===callback)slot.current=null;};
}
const radios=["test_disco","test_retro","melodia_disco","radio_roks","retro_radio"];
const radioId=(v:unknown):v is string=>typeof v==="string"&&(radios.includes(v)||/^radio_[a-f0-9]{32}$/.test(v));
export type RadioMetadata={membership_id:string;playback_epoch:string;source_id:string;supported:boolean;title:string|null;artwork_url:string|null};
const metadataStreams=new Set(["https://online.radioroks.ua/RadioROKS","https://online.radioroks.ua/RadioROKS_HD","https://online.radioroks.ua/RadioROKS_ClassicRock","https://online.radioroks.ua/RadioROKS_ClassicRock_HD","https://online.hitfm.ua/HitFM_HD","https://online.kissfm.ua/KissFM_Ukr","https://online.melodiafm.ua/MelodiaFM_Disco_Live","https://stream.laut.fm/retro-radio","https://stream.laut.fm/italo-disco"]);
const artworkHosts=new Set(["static.radioroks.ua","www.radioroks.ua","static.hitfm.ua","www.hitfm.ua","static.kissfm.ua","www.kissfm.ua","static.melodiafm.ua","www.melodiafm.ua"]);
export function radioMetadataSupported(url:unknown):url is string{return typeof url==="string"&&metadataStreams.has(url);}
function validRadioArtwork(v:unknown):v is string{
 if(typeof v!=="string"||v.length>512)return false;
 try{const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&artworkHosts.has(u.hostname)&&/^\/[a-zA-Z0-9_./-]+\.(jpg|jpeg|png|webp)$/i.test(u.pathname)&&!v.includes("/../")&&!v.includes("%")&&!v.includes("\\");}catch{return false;}
}
export function parseRadioMetadata(raw:unknown,membership:string,epoch:string,sourceId:string):RadioMetadata|null{
 if(!opaque(membership)||!opaque(epoch)||!radioId(sourceId)||!object(raw)||!exact(raw,["membership_id","playback_epoch","source_id","supported","title","artwork_url"])||raw.membership_id!==membership||raw.playback_epoch!==epoch||raw.source_id!==sourceId||typeof raw.supported!=="boolean"||(raw.title!==null&&(typeof raw.title!=="string"||!label(raw.title,256)||Array.from(raw.title).length>256||/[\u202a-\u202e\u2066-\u2069]/.test(raw.title)))||(raw.artwork_url!==null&&!validRadioArtwork(raw.artwork_url))||(!raw.supported&&(raw.title!==null||raw.artwork_url!==null)))return null;
 return raw as unknown as RadioMetadata;
}
export function sharedTarget(slug:string,scope:{meetingId:string;connectionId:string;membershipId:string;locationId:string}|null,hint:unknown,self:unknown):Target|null{
 if(!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug)||!scope||!opaque(self)||!opaque(scope.meetingId)||!opaque(scope.connectionId)||!opaque(scope.membershipId)||(!opaque(scope.locationId)&&!["lounge","table","gossip"].includes(scope.locationId))||!object(hint)||!exact(hint,["protocol","catalogue_version"])||hint.protocol!==1||!stamp(hint.catalogue_version))return null;
 return {key:JSON.stringify([slug,scope.meetingId,scope.connectionId,scope.membershipId,scope.locationId,self]),slug,proof:{meeting_id:scope.meetingId,connection_id:scope.connectionId,membership_id:scope.membershipId},publisherId:self,locationId:scope.locationId};
}
export function hintVersion(hint:unknown){return object(hint)&&hint.protocol===1&&stamp(hint.catalogue_version)?hint.catalogue_version:"";}
export type ContinuityHint={membership_id:string;catalogue_version:string;revision:number;epoch:string;own_playlist_id:string|null};
/** The sibling snapshot proof must match this exact current viewer and revision. */
export function readContinuityHint(raw:unknown,membership:string,revision:number,version:string):ContinuityHint|null{
 if(!object(raw)||!exact(raw,["membership_id","catalogue_version","revision","epoch","own_playlist_id"])||!opaque(membership)||raw.membership_id!==membership||!stamp(version)||raw.catalogue_version!==version||!integer(revision)||raw.revision!==revision||!opaque(raw.epoch)||(raw.own_playlist_id!==null&&!opaque(raw.own_playlist_id)))return null;
 return raw as ContinuityHint;
}
export function readyPageForContinuity(page:Page,target:Target,hint:ContinuityHint):boolean{
 const s=page.state,p=s.source;
 return page.membership_id===target.proof.membership_id&&hint.membership_id===page.membership_id&&s.playback_epoch===hint.epoch&&s.desired==="playing"&&s.readiness==="ready"&&!s.recovering&&s.deadline_ms===null&&p.kind==="personal"&&(p.publisher_id!==target.publisherId||(page.can_publish&&page.consent?.allowed===true));
}
function sameReadySelection(a:State,b:State):boolean{
 const x=a.source,y=b.source;
 return a.desired==="playing"&&b.desired==="playing"&&a.readiness==="ready"&&b.readiness==="ready"&&!a.recovering&&!b.recovering&&a.deadline_ms===null&&b.deadline_ms===null&&b.revision>=a.revision&&a.playback_epoch===b.playback_epoch&&x.kind==="personal"&&y.kind==="personal"&&x.publisher_id===y.publisher_id&&x.track_id===y.track_id&&x.playlist_id===y.playlist_id&&x.entry_index===y.entry_index;
}
function source(v:unknown):v is Source{
 if(!object(v))return false;
 if(v.kind==="none")return exact(v,["kind"]);
 if(v.kind==="radio")return exact(v,["kind","source_id"])&&radioId(v.source_id);
 return v.kind==="personal"&&exact(v,["kind","publisher_id","generation","playlist_id","track_id","entry_index"])&&opaque(v.publisher_id)&&opaque(v.generation)&&(v.playlist_id===null||opaque(v.playlist_id))&&opaque(v.track_id)&&integer(v.entry_index,499);
}
function radio(id:string,v:unknown):v is Radio{
 if(!object(v)||!radioId(id)||v.id!==id||typeof v.available!=="boolean")return false;
 if(id.startsWith("test_"))return exact(v,["id","mode","available","duration_ms"])&&v.mode==="recorded"&&integer(v.duration_ms,3600000)&&v.duration_ms>0;
 if(v.mode!=="live_radio"||v.duration_ms!==null||(v.name!==undefined&&!label(v.name,80)))return false;
 const fields=["id","mode","available","duration_ms",...(v.name!==undefined?["name"]:[])];
 if(!v.available)return exact(v,fields);
 if(!exact(v,[...fields,"url"])||typeof v.url!=="string")return false;
 try{const u=new URL(v.url);return u.protocol==="https:"&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}
}
function previewEntry(v:unknown):v is PreviewEntry{
 if(!object(v)||!exact(v,["index","track"])||!integer(v.index,499)||!object(v.track))return false;
 const t=v.track;
 return exact(t,["id","title","artist","duration_ms"])&&opaque(t.id)&&label(t.title,256)&&label(t.artist,128,true)&&(t.duration_ms===null||integer(t.duration_ms,3600000));
}
export function validPlaybackPreview(raw:unknown,state:State):boolean{
 if(raw===null)return true;
 const source=state.source;
 if(source.kind!=="personal"||state.readiness==="recovering"||!object(raw)||!exact(raw,["current","next"])||!previewEntry(raw.current)||raw.current.index!==source.entry_index||raw.current.track.id!==source.track_id||!Array.isArray(raw.next)||raw.next.length>5||!raw.next.every(previewEntry))return false;
 const next=raw.next as PreviewEntry[];
 if(state.repeat==="one")return next.length===1&&next[0].index===source.entry_index&&next[0].track.id===source.track_id;
 return new Set(next.map(row=>row.index)).size===next.length&&(state.repeat==="all"||next.every(row=>row.index!==source.entry_index));
}
export function parsePage(raw:unknown,target:Target,minimum:number):Page|null{
 if(!object(raw)||!exact(raw,["membership_id","state","sources","publishers","catalogue_version","can_moderate","can_publish","consent",...(Object.prototype.hasOwnProperty.call(raw,"playback_preview")?["playback_preview"]:[]),...(Object.prototype.hasOwnProperty.call(raw,"queue")?["queue"]:[]),...(Object.prototype.hasOwnProperty.call(raw,"stopped_by")?["stopped_by"]:[])])||raw.membership_id!==target.proof.membership_id||!stamp(raw.catalogue_version)||typeof raw.can_moderate!=="boolean"||typeof raw.can_publish!=="boolean")return null;
 const s=raw.state;if(!object(s)||!exact(s,["revision","playback_epoch","source","desired","readiness","position_ms","server_now_ms","deadline_ms","recovering","shuffle","repeat","can_control"])||!integer(s.revision)||s.revision<minimum||!opaque(s.playback_epoch)||!source(s.source)||!choice(s.desired,["playing","paused","stopped"])||!choice(s.readiness,["idle","preparing","ready","recovering","failed"])||!integer(s.position_ms,3600000)||!integer(s.server_now_ms,8640000000000000)||(s.deadline_ms!==null&&!integer(s.deadline_ms,8640000000000000))||typeof s.recovering!=="boolean"||typeof s.shuffle!=="boolean"||!choice(s.repeat,["off","one","all"])||typeof s.can_control!=="boolean")return null;
 if((s.readiness==="preparing"||s.readiness==="recovering")&&(s.source.kind!=="personal"||s.desired!=="playing"||s.deadline_ms===null)||s.readiness==="ready"&&s.desired!=="playing")return null;
 if(Object.prototype.hasOwnProperty.call(raw,"stopped_by")&&raw.stopped_by!==null&&(!opaque(raw.stopped_by)||s.desired!=="stopped"))return null;
 if(!object(raw.sources)||Object.keys(raw.sources).length>15||!Object.entries(raw.sources).every(([id,v])=>radio(id,v))||s.source.kind==="radio"&&!Object.prototype.hasOwnProperty.call(raw.sources,s.source.source_id))return null;
 if(!Array.isArray(raw.publishers)||raw.publishers.length>10||!raw.publishers.every(p=>object(p)&&exact(p,["publisher_id","generation","track_count","playlist_count"])&&opaque(p.publisher_id)&&opaque(p.generation)&&integer(p.track_count,500)&&integer(p.playlist_count,20))||new Set(raw.publishers.map(p=>p.publisher_id)).size!==raw.publishers.length)return null;
 if(raw.consent!==null&&(!object(raw.consent)||!exact(raw.consent,["generation","allowed"])||!opaque(raw.consent.generation)||typeof raw.consent.allowed!=="boolean"))return null;
 const selected=s.source;if(selected.kind==="personal"&&s.readiness!=="recovering"&&!raw.publishers.some(p=>p.publisher_id===selected.publisher_id&&p.generation===selected.generation))return null;
 if(Object.prototype.hasOwnProperty.call(raw,"playback_preview")&&!validPlaybackPreview(raw.playback_preview,s as unknown as State))return null;
 if(Object.prototype.hasOwnProperty.call(raw,"queue")){
  const q=raw.queue,publishers=raw.publishers as Publisher[];
  if(!object(q)||!exact(q,["current_id","entries",...(Object.prototype.hasOwnProperty.call(q,"owner_id")?["owner_id","next_id"]:[]),...(Object.prototype.hasOwnProperty.call(q,"interactions")?["interactions"]:[])])||(q.current_id!==null&&!opaque(q.current_id))||!Array.isArray(q.entries)||q.entries.length>200||!q.entries.every(r=>object(r)&&exact(r,["id","publisher_id","generation","track"])&&opaque(r.id)&&opaque(r.publisher_id)&&opaque(r.generation)&&publishers.some(p=>p.publisher_id===r.publisher_id&&p.generation===r.generation)&&previewEntry({index:0,track:r.track}))||new Set(q.entries.map(r=>r.id)).size!==q.entries.length)return null;
  if(Object.prototype.hasOwnProperty.call(q,"interactions")){
   const x=q.interactions,ids=new Set(q.entries.map(r=>r.id));
   if(!object(x)||!exact(x,["counts","mine","undo"])||!object(x.counts)||Object.keys(x.counts).length>200||!Object.entries(x.counts).every(([id,n])=>ids.has(id)&&integer(n,64)&&n>0)||!Array.isArray(x.mine)||x.mine.length>200||!x.mine.every(id=>opaque(id)&&Object.prototype.hasOwnProperty.call(x.counts,id))||new Set(x.mine).size!==x.mine.length||!Array.isArray(x.undo)||x.undo.length>10||!x.undo.every(v=>object(v)&&exact(v,["id","expires_ms"])&&opaque(v.id)&&!ids.has(v.id)&&integer(v.expires_ms,8640000000000000))||new Set(x.undo.map(v=>v.id)).size!==x.undo.length)return null;
  }
  if(Object.prototype.hasOwnProperty.call(q,"owner_id")&&((q.owner_id!==null&&!opaque(q.owner_id))||(q.next_id!==null&&(!opaque(q.next_id)||!q.entries.some(r=>r.id===q.next_id)))))return null;
 }
 return raw as unknown as Page;
}
export function parseCatalogue(raw:unknown,p:Publisher,kind:"tracks"|"playlists",offset:number):{items:Track[]|Cassette[];total:number}|null{
 const total=kind==="tracks"?p.track_count:p.playlist_count;
 if(!object(raw)||!exact(raw,["generation","items","total"])||raw.generation!==p.generation||raw.total!==total||!integer(offset,total)||!Array.isArray(raw.items)||raw.items.length!==Math.min(50,total-offset))return null;
 const valid=raw.items.every(v=>object(v)&&opaque(v.id)&&label(v.title,256)&&(kind==="tracks"?exact(v,["id","title","artist","duration_ms"])&&label(v.artist,128,true)&&(v.duration_ms===null||integer(v.duration_ms,3600000)):exact(v,["id","title","track_ids"])&&Array.isArray(v.track_ids)&&v.track_ids.length<=500&&v.track_ids.every(opaque)));
 if(!valid||new Set(raw.items.map(v=>v.id)).size!==raw.items.length)return null;
 return {items:raw.items as Track[]|Cassette[],total};
}
export function position(s:State,elapsed=0){return Math.min(3600000,s.position_ms+(s.desired==="playing"&&s.readiness==="ready"?Math.max(0,elapsed):0));}
export function radioProjection(p:Page){const s=p.state;if(s.source.kind!=="radio")return null;return {membership_id:p.membership_id,state:{revision:s.revision,source_id:s.source.source_id,playback:s.desired,position_ms:s.position_ms,started_at_ms:s.server_now_ms,changed_by:null},sources:p.sources,can_dj:s.can_control,server_now_ms:s.server_now_ms};}
export type ScopeToken=Readonly<{meetingId:string;locationId:string}>;
export type Grant=Readonly<{scope:ScopeToken;publisher:string}>;
export type Provider={musicScope?():ScopeToken|null;selectMusic?(scope:ScopeToken,publisher:string|null):Grant|null;publishMusic?(grant:Grant,track:MediaStreamTrack):boolean;stopMusic?(grant:Grant):void};
export type Graph={track:MediaStreamTrack;prepare(file:File,positionMs:number,signal:AbortSignal):Promise<void>;play(positionMs:number):Promise<void>;silence():void;gain(value:number,output:string):void;close():void};
export type Frame={target:Target;page:Page;received:number;provider:Provider;token:ScopeToken;unlocked:boolean;pair:string};
/** No timer, no microphone, no implicit selection. All awaits are epoch fenced. */
export class PersonalPlayback {
 private frame:Frame|null=null;private generation=0;private graph:Graph|null=null;private grant:Grant|null=null;private grantProvider:Provider|null=null;private aborter:AbortController|null=null;private signature="";private playing=false;private ready=false;private sent=new Set<string>();private monitor={value:0,output:""};private failedSignature="";private holdTimer:ReturnType<typeof setTimeout>|null=null;private waiting=false;private terminalPending:"ended"|"failed"|null=null;private eventAborters=new Set<AbortController>();
 constructor(private access:FileAccess,private create:(ended:()=>void,failed:()=>void)=>Graph,private write:Port,private id:()=>string,private refresh:(revision?:number)=>void,private status:(value:string)=>void,private now=()=>performance.now()){}
 gain(value:number,output:string){this.monitor={value,output};this.graph?.gain(value,output);}
 /** Borrow the current source for a read-only local meter. Never grant playback. */
 meterTrack():MediaStreamTrack|null{const track=this.graph?.track;return this.playing&&this.ready&&this.current(this.generation)&&this.frame?.page.state.readiness==="ready"&&track?.readyState==="live"&&track.enabled?track:null;}
 private releaseHold(){if(this.holdTimer!==null)clearTimeout(this.holdTimer);this.holdTimer=null;this.waiting=false;}
 /** Only retain an existing grant (or an already ended graph awaiting its event).
  * Never create, attach or select a new grant from a snapshot hint. */
 hold(target:Target,provider:Provider,token:ScopeToken,hint:ContinuityHint,pair:string){
  const f=this.frame,s=f?.page.state,p=s?.source;
  if(!f||!s||p?.kind!=="personal"||target.key!==f.target.key||provider!==f.provider||token!==f.token||provider.musicScope?.()!==token||token.meetingId!==target.proof.meeting_id||token.locationId!==target.locationId||hint.membership_id!==target.proof.membership_id||!readyPageForContinuity(f.page,target,hint)||hint.revision<s.revision||(!this.grant&&!this.terminalPending)||(p.publisher_id!==target.publisherId&&(!pair||pair!==f.pair))){this.suspend();return;}
  this.waiting=true;
  if(this.holdTimer===null)this.holdTimer=setTimeout(()=>this.suspend(),15000);
 }
 private cut(){this.releaseHold();this.terminalPending=null;this.eventAborters.forEach(abort=>abort.abort());this.eventAborters.clear();this.generation++;this.aborter?.abort();this.aborter=null;this.graph?.silence();if(this.grant)this.grantProvider?.stopMusic?.(this.grant);this.grant=null;this.grantProvider=null;this.graph?.close();this.graph=null;this.playing=false;this.ready=false;this.signature="";}
 suspend(){if(!this.frame&&!this.graph&&!this.grant&&!this.aborter)return;this.frame=null;this.cut();}
 close(){this.suspend();this.sent.clear();}
 invalidateOwner(){if(this.frame?.page.state.source.kind==="personal"&&this.frame.page.state.source.publisher_id===this.frame.target.publisherId)this.suspend();}
 private current(g:number){return this.generation===g&&!!this.frame&&this.frame.provider.musicScope?.()===this.frame.token;}
 private async event(action:"ready"|"failed"|"ended"|"restore",g:number){
  const f=this.frame;if(!f||!this.current(g)||this.waiting)return;const s=f.page.state,p=s.source,c=f.page.consent;if(p.kind!=="personal"||p.publisher_id!==f.target.publisherId||!c?.allowed||!f.page.can_publish)return;
  const own=f.page.publishers.find(v=>v.publisher_id===f.target.publisherId);if(!own)return;
  if(action==="restore"?s.readiness!=="recovering"||own.generation===p.generation:own.generation!==p.generation||s.desired!=="playing"||!(["preparing","ready"].includes(s.readiness)))return;
  if(action==="ready"&&s.readiness!=="preparing"||action==="ended"&&s.readiness!=="ready")return;
  const key=JSON.stringify([f.target.key,s.playback_epoch,s.revision,action,own.generation]);if(this.sent.has(key))return;this.sent.add(key);if(this.sent.size>128)this.sent.delete(this.sent.values().next().value!);
  const abort=new AbortController();this.eventAborters.add(abort);const timer=setTimeout(()=>abort.abort(),15000);
  try{const body=action==="restore"?{op:"restore",epoch:s.playback_epoch,generation:own.generation}:{op:"event",request_id:this.id(),revision:s.revision,epoch:s.playback_epoch,generation:own.generation,action};const result=await this.write(false,{...f.target.proof,consent_generation:c.generation,...body},abort.signal);if(!this.current(g)||abort.signal.aborted)return;if(!object(result)||!integer(result.revision)||result.revision<=s.revision)throw Error("MUSIC_EVENT_INVALID");if(this.terminalPending===action)this.terminalPending=null;this.refresh(result.revision);}catch{if(this.current(g)){this.status("event_error");this.refresh();if(this.terminalPending===action&&this.frame!==f&&!this.waiting)queueMicrotask(()=>{if(this.current(g)&&this.terminalPending===action)void this.event(action,g);});}}finally{clearTimeout(timer);this.eventAborters.delete(abort);}
 }
 observe(f:Frame|null){
  if(!f||f.provider.musicScope?.()!==f.token||f.token.meetingId!==f.target.proof.meeting_id||f.token.locationId!==f.target.locationId){this.suspend();return;}
  const s=f.page.state,p=s.source;const own=p.kind==="personal"&&p.publisher_id===f.target.publisherId;
  if(p.kind!=="personal"||s.desired!=="playing"||s.readiness==="idle"||s.readiness==="failed"){this.suspend();return;}
  const signature=JSON.stringify([f.target.key,s.playback_epoch,p.generation,p.track_id,own?"self":p.publisher_id,own?"":f.pair]);
  const before=this.frame;
  const extend=!!before&&before.target.key===f.target.key&&before.token===f.token&&before.provider===f.provider&&(own||before.pair===f.pair)&&sameReadySelection(before.page.state,s);
  if(signature!==this.signature||before?.token!==f.token||before?.provider!==f.provider){
   if(extend){if(this.failedSignature===this.signature)this.failedSignature=signature;this.signature=signature;}else{this.cut();this.signature=signature;}
  }
  this.releaseHold();this.frame=f;const g=this.generation;
  if(s.deadline_ms!==null&&this.now()-f.received>=s.deadline_ms-s.server_now_ms){this.suspend();return;}
  if(s.readiness==="recovering"){if(this.graph||this.grant){this.cut();this.signature=signature;this.frame=f;}if(own&&f.unlocked)void this.event("restore",this.generation);return;}
  if(!own){if(s.readiness==="ready"&&f.pair&&!this.grant){this.grant=f.provider.selectMusic?.(f.token,p.publisher_id)??null;this.grantProvider=f.provider;}return;}
  if(!f.unlocked){this.status("unlock");return;}
  if(!f.page.can_publish||!f.page.consent?.allowed){this.suspend();return;}
  if(this.terminalPending){void this.event(this.terminalPending,g);return;}
  if(this.failedSignature===signature)return;
  if(!this.graph&&!this.aborter&&this.failedSignature!==signature){const abort=new AbortController();this.aborter=abort;void this.prepare(f,p,g,abort);return;}
  if(this.ready&&this.graph&&this.grant&&!f.provider.publishMusic?.(this.grant,this.graph.track)){
   const grant=f.provider.selectMusic?.(f.token,"self");this.grant=grant??null;this.grantProvider=f.provider;if(!grant||!f.provider.publishMusic?.(grant,this.graph.track)){this.graph.silence();this.status("file_error");void this.event("failed",g);return;}
  }
  if(this.ready&&s.readiness==="preparing")void this.event("ready",g);
  if(this.ready&&s.readiness==="ready"&&!this.playing)this.start(g);
 }
 private async prepare(f:Frame,p:Personal,g:number,abort:AbortController){
  const timeout=setTimeout(()=>abort.abort(),20000);
  try{const file=await this.access(p.track_id,abort.signal);if(!this.current(g))return;if(abort.signal.aborted||!file)throw Error("MUSIC_FILE_UNAVAILABLE");
   const graph=this.create(()=>{if(this.current(g)&&this.playing)this.finish("ended",g);},()=>{if(this.current(g))this.finish("failed",g);});this.graph=graph;graph.gain(this.monitor.value,this.monitor.output);
   await graph.prepare(file,f.page.state.position_ms,abort.signal);if(!this.current(g))return;if(abort.signal.aborted)throw Error("MUSIC_FILE_UNAVAILABLE");
   const grant=f.provider.selectMusic?.(f.token,"self");if(!grant)throw Error("MUSIC_GRANT_UNAVAILABLE");this.grant=grant;this.grantProvider=f.provider;if(!f.provider.publishMusic?.(grant,graph.track))throw Error("MUSIC_GRANT_UNAVAILABLE");
   this.ready=true;const s=this.frame?.page.state;if(s?.readiness==="preparing")void this.event("ready",g);else if(s?.readiness==="ready")this.start(g);
  }catch{if(this.current(g)){this.graph?.silence();if(this.grant)this.grantProvider?.stopMusic?.(this.grant);this.grant=null;this.graph?.close();this.graph=null;this.failedSignature=this.signature;this.status("file_error");void this.event("failed",g);}}finally{clearTimeout(timeout);if(this.aborter===abort&&!this.ready)this.aborter=null;}
 }
 private finish(action:"ended"|"failed",g:number){this.terminal();this.terminalPending=action;void this.event(action,g);}
 private terminal(){this.failedSignature=this.signature;this.graph?.silence();if(this.grant)this.grantProvider?.stopMusic?.(this.grant);this.grant=null;this.graph?.close();this.graph=null;this.ready=false;this.playing=false;}
 private start(g:number){const f=this.frame,graph=this.graph;if(!f||!graph||!this.current(g))return;this.playing=true;void graph.play(position(f.page.state,this.now()-f.received)).then(()=>{if(this.current(g))this.status("playing");},()=>{if(this.current(g)){this.status("file_error");this.finish("failed",g);}});}
}
