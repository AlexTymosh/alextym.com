/** Return to the exact still-live private conversation, not the generic gossip location. */
export type GossipHint={meetingId:string;id:string;suppressed?:true};
export type GossipSource={key:string;meetingId:string;connectionId:string;membershipId:string;locationId:string};
export type GossipProof={request_id:string;meeting_id:string;connection_id:string;membership_id:string;location_id:string};
export type GossipFrame={source:GossipSource|null;raw:unknown;blocked:boolean};
type StoragePort=Pick<Storage,"getItem"|"setItem"|"removeItem">;
type Request=(id:string,proof:GossipProof,signal:AbortSignal)=>Promise<unknown>;
const opaque=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
export function gossipMetadata(raw:unknown):{state:"inside"|"available";id:string}|null{
  if(!raw||typeof raw!=="object")return null;
  const v=raw as {state?:unknown;id?:unknown};
  return (v.state==="inside"||v.state==="available")&&opaque(v.id)?{state:v.state,id:v.id}:null;
}
function read(storage:StoragePort,key:string):GossipHint|null{
  try{const raw=storage.getItem(key);if(!raw||raw.length>256)return null;const v=JSON.parse(raw) as GossipHint;return v&&opaque(v.meetingId)&&opaque(v.id)&&(v.suppressed===undefined||v.suppressed===true)?v:null;}catch{return null;}
}
function save(storage:StoragePort,key:string,hint:GossipHint|null){
  try{if(!hint){storage.removeItem(key);return;}const raw=JSON.stringify(hint);if(storage.getItem(key)!==raw)storage.setItem(key,raw);}catch{/* Storage is optional. */}
}
/** One bounded attempt per authenticated transport. HTTP success is not a move;
 * only a fresh authorized snapshot confirms entry. No background polling. */
export class GossipReentry{
  private hint:GossipHint|null;
  private suppressed:string|null=null;
  private armed=true;
  private active:AbortController|null=null;
  private sourceKey:string|null=null;
  private disposed=false;
  private timer:ReturnType<typeof setTimeout>|null=null;
  constructor(private storage:StoragePort,private key:string,private request:Request,private failed:()=>void=()=>{}){const stored=read(storage,key);this.hint=stored?.suppressed?null:stored;if(stored?.suppressed)this.suppressed=`${stored.meetingId}:${stored.id}`;}
  private stop(){if(this.timer!==null){clearTimeout(this.timer);this.timer=null;}const active=this.active;this.active=null;active?.abort();this.sourceKey=null;}
  private remember(hint:GossipHint|null){this.hint=hint;save(this.storage,this.key,hint);}
  forget(){const old=this.hint;this.suppressed=old?`${old.meetingId}:${old.id}`:this.suppressed;this.stop();this.armed=false;this.hint=null;if(old)save(this.storage,this.key,{...old,suppressed:true});else if(!this.suppressed)save(this.storage,this.key,null);}
  disconnected(){this.stop();this.armed=true;}
  dispose(){this.disposed=true;this.stop();}
  observe(frame:GossipFrame):boolean{
    if(this.disposed)return false;
    const source=frame.source,meta=gossipMetadata(frame.raw);
    if(source?.locationId==="gossip"&&meta?.state==="inside"){
      const identity=`${source.meetingId}:${meta.id}`;
      this.stop();this.armed=false;
      if(identity!==this.suppressed){this.suppressed=null;this.remember({meetingId:source.meetingId,id:meta.id});}
      return false;
    }
    if(this.active){
      if(!source||source.key!==this.sourceKey||frame.blocked||meta?.state!=="available"||meta.id!==this.hint?.id){this.forget();return false;}
      return true;
    }
    if(!this.armed){if(this.hint)this.forget();return false;}
    this.armed=false;
    const hint=this.hint;
    if(!hint||!source||source.locationId!=="lounge"||frame.blocked||meta?.state!=="available"||hint.meetingId!==source.meetingId||hint.id!==meta.id){this.forget();return false;}
    const abort=new AbortController();this.active=abort;this.sourceKey=source.key;
    const proof={request_id:crypto.randomUUID(),meeting_id:source.meetingId,connection_id:source.connectionId,membership_id:source.membershipId,location_id:source.locationId};
    const fail=()=>{if(this.active===abort){this.forget();if(!this.disposed)this.failed();}};
    this.timer=setTimeout(fail,12000);
    void Promise.resolve().then(()=>this.active===abort?this.request(hint.id,proof,abort.signal):undefined).catch(fail);
    return true;
  }
}
