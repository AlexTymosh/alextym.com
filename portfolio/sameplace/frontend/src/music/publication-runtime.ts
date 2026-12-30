import {plan,type CandidateTrack,type CandidatePlaylist} from "./publication-plan";
import {publishCatalogue,type PublicationProof} from "./publication-transaction";

export type PublicationTarget={key:string;slug:string;proof:PublicationProof;publisherId:string;preserveReady?:boolean;queue?:boolean};
export type PublicationStatus="inactive"|"checking"|"publishing"|"published"|"limited"|"off"|"waiting"|"error"|"withdrawal_pending";
export type PublicationLibrary<T extends CandidateTrack>={revision:number;publicationConsent:boolean;tracks:T[];playlists:CandidatePlaylist[]};
export type PublicationTransport=(target:PublicationTarget,read:boolean,body:object,signal:AbortSignal)=>Promise<unknown>;
export type PublicationContext={slug:string;scope:{meetingId:string;connectionId:string;membershipId:string;locationId:string}|null;hint:unknown;self:unknown;preserveReady?:boolean;queue?:boolean;media:{meeting_id:string;joined:boolean;occupied:boolean;track_layout_max?:number}|null|undefined};
const opaque=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
const object=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const stamp=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const count=(v:unknown,limit:number):boolean=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=limit;
const stale=()=>new Error("MUSIC_PUBLICATION_STALE");
const invalid=()=>new Error("MUSIC_PUBLICATION_INVALID");
/** The room snapshot proof is necessary, but only the fresh server view can
 * authorize publication. A media state can lag a snapshot by one frame. */
export function publicationTarget({slug,scope,hint,self,media,preserveReady,queue}:PublicationContext):PublicationTarget|null{
 if(!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug)||!scope||!object(hint)||!exact(hint,["protocol","catalogue_version"])||hint.protocol!==1||!stamp(hint.catalogue_version)||!opaque(self)||!opaque(scope.meetingId)||!opaque(scope.connectionId)||!opaque(scope.membershipId)||!(["lounge","table","gossip"].includes(scope.locationId)||opaque(scope.locationId))||!media||media.meeting_id!==scope.meetingId||media.joined!==true||media.occupied!==false||media.track_layout_max!==2)return null;
 const proof={meeting_id:scope.meetingId,connection_id:scope.connectionId,membership_id:scope.membershipId};
 return {key:JSON.stringify([slug,scope.meetingId,scope.connectionId,scope.membershipId,scope.locationId,self]),slug,proof,publisherId:self,...(preserveReady===true?{preserveReady:true}:{}),...(queue===true?{queue:true}:{})};
}
type Consent={generation:string;allowed:boolean};
type View={eligible:boolean;consent:Consent|null;generation:string|null;preserveEpoch?:string};
function view(raw:unknown,target:PublicationTarget):View{
 if(!object(raw)||raw.membership_id!==target.proof.membership_id||typeof raw.can_publish!=="boolean"||!stamp(raw.catalogue_version)||!Array.isArray(raw.publishers)||raw.publishers.length>10)throw invalid();
 const ids=new Set<string>();let generation:string|null=null;
 for(const p of raw.publishers){if(!object(p)||!exact(p,["publisher_id","generation","track_count","playlist_count"])||!opaque(p.publisher_id)||!opaque(p.generation)||!count(p.track_count,500)||!count(p.playlist_count,20)||ids.has(p.publisher_id))throw invalid();ids.add(p.publisher_id);if(p.publisher_id===target.publisherId)generation=p.generation;}
 let consent:Consent|null=null;
 if(raw.consent!==null){if(!object(raw.consent)||!exact(raw.consent,["generation","allowed"])||!opaque(raw.consent.generation)||typeof raw.consent.allowed!=="boolean")throw invalid();consent={generation:raw.consent.generation,allowed:raw.consent.allowed};}
 if(generation&&(!consent?.allowed||!raw.can_publish))throw invalid();
 const s=raw.state,p=object(s)?s.source:null;
 const preserveEpoch=target.preserveReady===true&&generation&&raw.can_publish&&consent?.allowed&&object(s)&&s.desired==="playing"&&s.readiness==="ready"&&s.recovering===false&&s.deadline_ms===null&&opaque(s.playback_epoch)&&object(p)&&p.kind==="personal"&&p.publisher_id===target.publisherId&&p.generation===generation?s.playback_epoch:undefined;
 return {eligible:raw.can_publish,consent,generation,preserveEpoch};
}
function receipt(raw:unknown):string{if(!object(raw)||!exact(raw,["generation"])||!opaque(raw.generation))throw invalid();return raw.generation;}
function errorCode(e:unknown){return object(e)&&typeof e.code==="string"?e.code:"";}
function abortable<T>(promise:Promise<T>,signal:AbortSignal):Promise<T>{
 return new Promise((resolve,reject)=>{if(signal.aborted){void promise.catch(()=>undefined);reject(stale());return;}const abort=()=>{signal.removeEventListener("abort",abort);reject(stale());};signal.addEventListener("abort",abort,{once:true});void promise.then(value=>{signal.removeEventListener("abort",abort);resolve(value);},error=>{signal.removeEventListener("abort",abort);reject(error);});});
}
type Known={key:string;generation:string;fingerprint:string;limited:boolean};
type Stage={key:string;consent:string;generation:string;fingerprint:string};
/** One account/editor-owned runtime. No polling; refresh is driven by local
 * committed changes, cross-tab invalidation, focus and authoritative scope.
 * Every network request is bounded; an uncertain write requires fresh view. */
export class AutomaticPublication<T extends CandidateTrack>{
 private target:PublicationTarget|null=null;
 private version=0;private active=true;private running=false;private queued=false;
 private aborter:AbortController|null=null;
 private known:Known|null=null;private stage:Stage|null=null;
 private mayEnable=false;private pendingWithdrawal=false;private lastConsent:Consent|null=null;
 private retry:ReturnType<typeof setTimeout>|undefined;
 private retryUsed=false;private notBefore=0;
 constructor(private read:()=>Promise<PublicationLibrary<T>>,private access:(track:T)=>Promise<boolean|{durationMs:number|null}>,private send:PublicationTransport,private id:()=>string,private status:(value:PublicationStatus)=>void,private now=()=>Date.now()){}
 observe(target:PublicationTarget|null){
  if(!this.active)return;if(this.target?.key===target?.key){this.target=target;return;}
  this.target=target;this.known=null;this.stage=null;this.lastConsent=null;this.mayEnable=false;this.pendingWithdrawal=false;this.retryUsed=false;
  this.invalidate();if(!target){this.status("inactive");return;}this.enqueue();
 }
 refresh(withdrawal=false){if(!this.active)return;this.pendingWithdrawal=this.pendingWithdrawal||withdrawal;this.retryUsed=false;this.invalidate();if(this.target)this.enqueue();}
 private invalidate(){this.version++;this.aborter?.abort();if(this.retry!==undefined){clearTimeout(this.retry);this.retry=undefined;}}
 close(){if(!this.active)return;this.active=false;this.invalidate();this.target=null;this.known=null;this.stage=null;this.queued=false;}
 private enqueue(){this.queued=true;queueMicrotask(()=>{if(this.active&&!this.running)void this.drain();});}
 private later(ms:number){if(!this.active||!this.target||this.retryUsed)return;this.retryUsed=true;this.retry=setTimeout(()=>{this.retry=undefined;if(this.active&&this.target)this.enqueue();},ms);}
 private async drain(){
  if(this.running)return;this.running=true;
  try{while(this.active&&this.queued){this.queued=false;const target=this.target;if(!target)continue;const version=this.version,abort=new AbortController();this.aborter=abort;
   const current=()=>this.active&&this.version===version&&this.target?.key===target.key&&!abort.signal.aborted;
   const check=()=>{if(!current())throw stale();};
   const io=async<R>(p:Promise<R>)=>{const value=await abortable(p,abort.signal);check();return value;};
   const call=async(read:boolean,body:object)=>{check();const timeout=setTimeout(()=>abort.abort(),15000);try{return await io(this.send(target,read,body,abort.signal));}finally{clearTimeout(timeout);}};
   const requestView=async()=>{const value=view(await call(true,{...target.proof,op:"view"}),target);this.lastConsent=value.consent;return value;};
   const consent=async(allowed:boolean,expected:string|null)=>{const generation=receipt(await call(false,{...target.proof,op:"consent",allowed,expected}));this.lastConsent={generation,allowed};return generation;};
   let withdrawing=this.pendingWithdrawal;
   try{
    this.status("checking");let library:PublicationLibrary<T>|null=null;
    try{library=await io(this.read());}catch{check();/* Unknown local consent fails closed. */}
    const explicitWithdrawal=this.pendingWithdrawal;
    withdrawing=withdrawing||library?.publicationConsent!==true;
    if(withdrawing){
     this.pendingWithdrawal=true;
     // False even with no current consent if an enable request might have been
     // processed late. A tombstone fences an old expected-null enable.
     let revoke=explicitWithdrawal||this.mayEnable||!!this.known||!library;
     // Use the last exact proof first. Withdrawal should not depend on the
     // normal read quota when the generation is already known.
     if(!revoke){const state=await requestView();if(!state.eligible){this.status("inactive");continue;}revoke=state.consent?.allowed===true;}
     if(revoke){try{await consent(false,this.lastConsent?.generation??null);}catch(e){if(errorCode(e)!=="MUSIC_CONSENT_STALE")throw e;const state=await requestView();if(!state.eligible)throw stale();if(state.consent?.allowed||!state.consent)await consent(false,state.consent?.generation??null);}}
     check();this.known=null;this.stage=null;this.mayEnable=false;this.pendingWithdrawal=false;this.status(library?"off":"error");if(library?.publicationConsent===true)this.queued=true;continue;
    }
    if(!library)throw invalid();
    if(this.now()<this.notBefore){this.status("waiting");this.later(this.notBefore-this.now());continue;}
    // Access probes never prompt or decode audio; bounded scan of the local
    // descriptor list completes before begin, with four concurrent probes.
    const available=new Set<string>(),durations=new Map<string,number|null>();
    const probeDeadline=setTimeout(()=>abort.abort(),30000);
    try{for(let i=0;i<Math.min(library.tracks.length,5000)&&available.size<500;i+=4){
     check();const batch=library.tracks.slice(i,i+4);const results=await io(Promise.all(batch.map(t=>this.access(t))));
     batch.forEach((t,j)=>{const value=results[j];if(value&&available.size<500){available.add(t.id);if(typeof value==="object")durations.set(t.id,value.durationMs);}});
    }}finally{clearTimeout(probeDeadline);}
    const tracks=library.tracks.map(t=>durations.has(t.id)?{...t,durationMs:durations.get(t.id)??null}:t);
    const projection=plan(true,tracks,library.playlists,available);if(!projection)throw invalid();
    const latest=await io(this.read());if(latest.revision!==library.revision||latest.publicationConsent!==true){this.queued=true;continue;}
    const fingerprint=JSON.stringify({tracks:projection.tracks,playlists:projection.playlists});
    let state=await requestView();if(!state.eligible){this.status("inactive");continue;}
    if(this.stage?.key===target.key&&state.generation===this.stage.generation&&state.consent?.allowed&&state.consent.generation===this.stage.consent){this.known={key:target.key,generation:state.generation,fingerprint:this.stage.fingerprint,limited:projection.limited};this.stage=null;}
    if(this.known?.key===target.key&&state.consent?.allowed&&state.generation===this.known.generation&&fingerprint===this.known.fingerprint){this.status(projection.limited?"limited":"published");continue;}
    // A prior stage can survive an interrupted request. Abort only the exact
    // locally observed stage with a fresh view and matching consent.
    if(this.stage?.key===target.key){const stage=this.stage;if(state.consent?.allowed&&state.consent.generation===stage.consent&&state.generation!==stage.generation){try{await call(false,{...target.proof,op:"abort",consent_generation:stage.consent,generation:stage.generation});}catch(e){if(errorCode(e)!=="MUSIC_STAGE_STALE")throw e;}state=await requestView();if(!state.eligible)throw stale();}this.stage=null;}
    // No request can enable consent after the local record has changed.
    const checked=await io(this.read());if(checked.revision!==library.revision||!checked.publicationConsent){this.queued=true;continue;}
    this.mayEnable=true;
    const generation=state.consent?.allowed?state.consent.generation:await consent(true,state.consent?.generation??null);
    this.status("publishing");const deadline=setTimeout(()=>abort.abort(),25000);
    try{
     const result=await publishCatalogue({proof:target.proof,consentGeneration:generation,expected:state.generation,preserveEpoch:state.preserveEpoch,enqueue:target.queue===true,requestId:this.id(),allowed:true,tracks,playlists:library.playlists,available},async(body)=>{
      const latest=await io(this.read());if(latest.revision!==library.revision||!latest.publicationConsent){this.queued=true;throw stale();}
      const raw=await call(false,body);if(object(body)&&body.op==="begin")this.stage={key:target.key,consent:generation,generation:receipt(raw),fingerprint};return raw;
     },abort.signal,current);
     check();if(!result)throw invalid();this.stage=null;this.known={key:target.key,generation:result.generation,fingerprint,limited:result.limited};this.status(result.limited?"limited":"published");
    }finally{clearTimeout(deadline);}
   }catch(e){
    if(!this.active||this.version!==version||this.target?.key!==target.key||this.queued)continue;
    const code=errorCode(e),rate=object(e)&&e.status===429;
    if(rate){const seconds=object(e)&&typeof e.retryAfterSeconds==="number"&&Number.isFinite(e.retryAfterSeconds)?e.retryAfterSeconds:60;const wait=Math.max(1000,Math.min(600000,Math.max(60,seconds)*1000));this.notBefore=this.now()+wait;this.status(withdrawing?"withdrawal_pending":"waiting");this.later(wait);}
    else if(code==="MUSIC_STAGE_BUSY"){this.status("waiting");this.later(31000);}
    else{this.status(withdrawing?"withdrawal_pending":"error");if(withdrawing)this.later(30000);}
   }finally{if(this.aborter===abort)this.aborter=null;}
  }}finally{this.running=false;if(this.active&&this.queued)this.enqueue();}
 }
}
