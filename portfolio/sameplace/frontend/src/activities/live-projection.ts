import type {AuthorizedView,SessionSummary,PresentationEvent,PresentationDescriptor} from "./wire.generated";
import type {Snapshot} from "../social/types";

export type ActivityUpdate = {
  type:"activity.update";protocol_version:1;room_id:string;meeting_id:string;connection_id:string;
  space_id:string;activity_id:string;runtime_revision:number;room_revision:number;
  session:SessionSummary|null;view:AuthorizedView|null;events:PresentationEvent[];code:string|null;presentations?:PresentationDescriptor[];
};
const id=(v:unknown)=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
const rev=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const identifier=(v:unknown)=>typeof v==="string"&&/^[a-z][a-z0-9_]{0,63}$/.test(v);
function validPresentations(value:unknown):boolean{
  if(!Array.isArray(value)||value.length>32)return false;
  return value.every((d:PresentationDescriptor)=>!!d&&identifier(d.presentation_id)&&identifier(d.mode_id)&&identifier(d.loader_key)&&typeof d.adapter_version==="string"&&d.adapter_version.length<=80&&Number.isSafeInteger(d.host_contract_version)&&d.host_contract_version>=1&&[d.layout_profiles,d.scene_surfaces].every(xs=>Array.isArray(xs)&&xs.length>=1&&xs.length<=32&&xs.every(identifier)));
}
export function validActivityUpdate(raw:unknown):raw is ActivityUpdate {
  if(!raw||typeof raw!=="object")return false;
  const v=raw as ActivityUpdate;
  if(v.type!=="activity.update"||v.protocol_version!==1||![v.room_id,v.meeting_id,v.connection_id,v.space_id,v.activity_id].every(id)||!rev(v.runtime_revision)||!rev(v.room_revision)||!Array.isArray(v.events)||v.events.length>32)return false;
  if(v.presentations!==undefined&&(v.code!==null||!validPresentations(v.presentations)))return false;
  if(v.code!==null)return typeof v.code==="string"&&/^[A-Z_]{3,50}$/.test(v.code)&&v.view===null&&v.session===null&&v.events.length===0;
  const s=v.session,p=v.view;
  if(!s||!p||s.activity_id!==v.activity_id||p.activity_id!==v.activity_id||!rev(s.revision)||s.revision!==p.revision||s.lifecycle!==p.lifecycle||!s.module||!p.module||s.module.module_id!==p.module.module_id||s.module.module_version!==p.module.module_version||!Array.isArray(s.seats)||s.seats.length>10||!Array.isArray(p.seats)||p.seats.length>10||!Array.isArray(p.actions)||p.actions.length>64||!["player","spectator","game_master"].includes(p.role)||!p.view||typeof p.view!=="object"||Array.isArray(p.view))return false;
  if(p.role==="spectator"&&(p.actions.length>0||p.viewer_seat_id!=null||p.controller_generation!=null))return false;
  return v.events.every(e=>!!e&&e.contract_version===1&&e.activity_id===v.activity_id&&e.revision===p.revision&&rev(e.ordinal)&&typeof e.kind==="string"&&e.kind.length<=64&&!!e.payload&&typeof e.payload==="object"&&!Array.isArray(e.payload));
}

/** Activity revision can lag briefly; room/connection/space fences may never lag. */
export function packetFor(packet:ActivityUpdate|null,snapshot:Snapshot|null):ActivityUpdate|null {
  const runtime=snapshot?.activity_runtime,space=runtime?.space;
  if(!packet||!snapshot||!runtime?.live_views||space?.state!=="joined"||packet.room_id!==snapshot.room_id||packet.meeting_id!==snapshot.meeting_id||packet.connection_id!==runtime.connection_id||packet.space_id!==space.id||packet.activity_id!==space.activity_id||packet.room_revision!==snapshot.room_revision||packet.runtime_revision>runtime.revision)return null;
  return packet;
}
export function acceptPacket(previous:ActivityUpdate|null,next:ActivityUpdate,snapshot:Snapshot|null):ActivityUpdate|null {
  if(!packetFor(next,snapshot))return packetFor(previous,snapshot);
  const old=packetFor(previous,snapshot);
  if(old&&old.runtime_revision>next.runtime_revision)return old;
  if(old?.view&&next.view&&old.view.revision>next.view.revision)return old;
  if(old?.view&&old.session&&next.code&&["ACTIVITY_UNAVAILABLE","ACTIVITY_RECOVERY_REQUIRED","RETRY_REALTIME","CONTROLLER_STALE","STALE_VERSION"].includes(next.code)){
    // Internal display-only envelope. The strict wire validator still rejects
    // error frames with a view. Retain no private content on projection errors.
    return {...old,code:next.code,events:[],view:{...old.view,actions:[],view:{}}};
  }
  return next;
}
