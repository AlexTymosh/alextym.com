import {plan,type CandidateTrack,type CandidatePlaylist} from "./publication-plan";

/** The caller owns the authenticated scope, consent and cancellation lifecycle.
 * Never pass a local library record, a UID or a file object to the HTTP port. */
export type PublicationProof={meeting_id:string;connection_id:string;membership_id:string};
export type PublicationInput={proof:PublicationProof;consentGeneration:string;expected:string|null;preserveEpoch?:string;enqueue?:boolean;requestId:string;allowed:boolean;tracks:readonly CandidateTrack[];playlists:readonly CandidatePlaylist[];available:ReadonlySet<string>};
export type PublicationPort=(body:object,signal:AbortSignal)=>Promise<unknown>;
const opaque=(value:unknown):value is string=>typeof value==="string"&&/^[a-f0-9]{32}$/.test(value);
const response=(value:unknown,key:string):unknown=>value!==null&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).length===1&&Object.prototype.hasOwnProperty.call(value,key)?(value as Record<string,unknown>)[key]:undefined;
const stale=()=>new Error("MUSIC_PUBLICATION_STALE");
const invalid=()=>new Error("MUSIC_PUBLICATION_INVALID");

/** One bounded attempt; no network polling, blind retry or implicit consent grant.
 * A failed/uncertain attempt is reconciled by a fresh authorized view. An orphan
 * staging entry expires on the server. Do not reuse the request after a scope
 * change, and never start a second attempt before the first has settled. */
export async function publishCatalogue(input:PublicationInput,send:PublicationPort,signal:AbortSignal,current:()=>boolean,clock=()=>performance.now()){
 const check=()=>{if(signal.aborted||!current())throw stale();};
 check();
 if(input.allowed!==true)return null;
 const {meeting_id,connection_id,membership_id}=input.proof;
 const {consentGeneration,expected,requestId}=input;
 if(![meeting_id,connection_id,membership_id,consentGeneration,requestId].every(opaque)||(expected!==null&&!opaque(expected))||(input.preserveEpoch!==undefined&&(!opaque(input.preserveEpoch)||expected===null)))throw invalid();
 const projection=plan(true,input.tracks,input.playlists,input.available);
 if(!projection)throw invalid();
 const proof={meeting_id,connection_id,membership_id,consent_generation:consentGeneration};
 // Conservative client budget; server staging expires at 30 seconds.
 const deadline=clock()+25000;
 const call=async(body:object)=>{
  check();if(clock()>=deadline)throw new Error("MUSIC_PUBLICATION_TIMEOUT");
  const result=await send({...proof,...body},signal);
  check();if(clock()>=deadline)throw new Error("MUSIC_PUBLICATION_TIMEOUT");return result;
 };
 const generation=response(await call({op:"begin",expected,request_id:requestId,track_count:projection.tracks.length,playlist_count:projection.playlists.length}),"generation");
 if(!opaque(generation))throw invalid();
 for(const batch of projection.batches){
  const next=response(await call({op:"append",generation,index:batch.index,kind:batch.kind,items:batch.items}),"next_index");
  if(next!==batch.index+1)throw invalid();
 }
 const committed=response(await call({op:"commit",generation,...(input.preserveEpoch?{preserve_epoch:input.preserveEpoch}:{}),...(input.enqueue?{enqueue:true}:{})}),"generation");
 if(committed!==generation)throw invalid();
 return {generation,trackCount:projection.tracks.length,playlistCount:projection.playlists.length,limited:projection.limited};
}
