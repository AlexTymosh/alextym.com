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

/** Display-only state, never a substitute for a fresh authorized projection. */
export function publicPreferansProjection(view:AuthorizedView,session:SessionSummary):{view:AuthorizedView;session:SessionSummary} {
  const publicView:AuthorizedView={activity_id:view.activity_id,module:view.module,revision:view.revision,lifecycle:"paused",role:view.role,viewer_seat_id:view.viewer_seat_id,controller_generation:null,seats:view.seats.map(s=>({seat_id:s.seat_id,order:s.order,participant_id:s.participant_id,controller:s.controller})),actions:[],view:{}};
  const publicSession:SessionSummary={activity_id:session.activity_id,module:session.module,revision:session.revision,lifecycle:"paused",organizer:session.organizer,seats:session.seats.map(s=>({seat_id:s.seat_id,participant_id:s.participant_id,ready:false})),can_organize:false,compatible:session.compatible};
  return {view:publicView,session:publicSession};
}

export type RecoveryScene={snapshot:Snapshot;packet:ActivityUpdate};
/** Only seating/renderer metadata crosses an authorization fence; no card data,
 * old connection, hints, commands, score sheets, history or event payloads. */
export function recoveryScene(packet:ActivityUpdate,snapshot:Snapshot):RecoveryScene|null {
  const space=snapshot.activity_runtime?.space,view=packet.view,session=packet.session;
  if(packet.code||!packetFor(packet,snapshot)||!space||!view||!session||view.module.module_id!=="preferans"||!packet.presentations?.some(p=>p.loader_key==="preferans_classic"))return null;
  const publicSpace={id:space.id,module:space.module,sender:"",state:"joined" as const,activity_id:space.activity_id,isolate:space.isolate,watching:space.watching,members:[...space.members]};
  const publicSnapshot:Snapshot={type:"room.snapshot",protocol_version:1,room_id:snapshot.room_id,meeting_id:snapshot.meeting_id,sequence:snapshot.sequence,chat_revision:0,room_revision:snapshot.room_revision,inbox_revision:0,server_now_ms:snapshot.server_now_ms,people:snapshot.people.filter(p=>space.members.includes(p.id)).map(p=>({id:p.id,nickname:p.nickname,avatar:p.avatar,location:p.location,role:p.role,self:p.self})),proposals:[],activity_runtime:{connection_id:"",revision:packet.runtime_revision,spaces:true,live_views:true,space:publicSpace}};
  const {view:publicView,session:publicSession}=publicPreferansProjection(view,session);
  return {snapshot:publicSnapshot,packet:{type:"activity.update",protocol_version:1,room_id:packet.room_id,meeting_id:packet.meeting_id,connection_id:"",space_id:packet.space_id,activity_id:packet.activity_id,runtime_revision:packet.runtime_revision,room_revision:packet.room_revision,code:"RETRY_REALTIME",view:publicView,session:publicSession,events:[],presentations:packet.presentations.map(p=>({presentation_id:p.presentation_id,mode_id:p.mode_id,adapter_version:p.adapter_version,host_contract_version:p.host_contract_version,loader_key:p.loader_key,layout_profiles:p.layout_profiles,scene_surfaces:p.scene_surfaces}))}};
}
export function recoveryFor(scene:RecoveryScene|null,spaceId:string|null,active:Snapshot|null):RecoveryScene|null{
  if(!scene||scene.packet.space_id!==spaceId)return null;
  if(active&&(active.room_id!==scene.packet.room_id||active.meeting_id!==scene.packet.meeting_id))return null;
  const space=active?.activity_runtime?.space;
  if(space&&(space.state!=="joined"||space.id!==scene.packet.space_id||space.activity_id!==scene.packet.activity_id))return null;
  return scene;
}
