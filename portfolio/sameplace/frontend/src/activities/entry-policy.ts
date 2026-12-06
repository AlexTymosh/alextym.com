import type {SpaceView} from "./space-model";
import type {ActivityUpdate} from "./live-projection";
import type {Snapshot} from "../social/types";

/** An addressed invitation to a NEW Preferans party, not a resume or rematch. */
export function loungePreparation(space:SpaceView|null|undefined):boolean {
  return !!space&&space.module.module_id==="preferans"&&!!space.organizer_id&&!space.activity_id;
}

/** Called only with a packet already checked by packetFor (room/connection/scope fences). */
export function firstTableReady(space:SpaceView|null|undefined,packet:ActivityUpdate|null,revision:number|undefined):boolean {
  return !!space&&space.state==="joined"&&!!space.activity_id&&!!packet&&!packet.code&&
    packet.space_id===space.id&&packet.activity_id===space.activity_id&&packet.runtime_revision===revision&&
    !!packet.session&&packet.session.compatible!==false&&!!packet.view&&
    packet.view.module.module_id==="preferans"&&packet.session.revision===packet.view.revision&&
    ["running","paused","final_review","completed"].includes(packet.session.lifecycle)&&
    (packet.view.role!=="spectator"||space.watching||Object.keys(packet.view.view).length>0)&&
    !!packet.presentations?.some(p=>p.loader_key==="preferans_classic");
}

/** Presentation only: during the final packet wait retain the lounge layout.
 * Never use this copy for authorization, media routing or gameplay commands. */
export function loungeScene(snapshot:Snapshot|null,space:SpaceView|null,inLounge:boolean):Snapshot|null {
  if(!inLounge||!snapshot||!space?.activity_id)return snapshot;
  return {...snapshot,people:snapshot.people.map(p=>space.members.includes(p.id)&&p.location==="table"?{...p,location:"lounge" as const}:p)};
}

/** A preview can show actual arrivals without granting them authoritative seats. */
export function previewSeats(order:string[]|undefined,people:{id:string}[]):string[] {
  return order?.length?order:people.map(p=>p.id).sort().slice(0,3);
}

/** Hold the current lounge on a new entry, including saved-game invitations.
 * A reconnect without a snapshot is not proof that the launch was cancelled. */
export function launchTarget(previousSpaceId:string|null,current:string|null,space:SpaceView|null|undefined,reconnecting:boolean):string|null {
  if(!space)return reconnecting?current:null;
  if(space.module.module_id!=="preferans")return null;
  if(loungePreparation(space)||space.state==="invited"||previousSpaceId!==space.id&&!!space.activity_id)return space.id;
  return current===space.id?current:null;
}

/** A saved pre-start session must expose its existing setup controls rather
 * than wait forever for a running game. Called with a fenced packet. */
export function savedSetupReady(space:SpaceView|null|undefined,packet:ActivityUpdate|null,revision:number|undefined):boolean {
  return !!space&&space.state==="joined"&&!!space.activity_id&&!!packet&&!packet.code&&
    packet.space_id===space.id&&packet.activity_id===space.activity_id&&packet.runtime_revision===revision&&
    !!packet.session&&packet.session.compatible!==false&&!!packet.view&&
    packet.session.revision===packet.view.revision&&packet.view.module.module_id==="preferans"&&
    ["configuring","ready"].includes(packet.session.lifecycle);
}

/** Within one verified live scope, revision lag alone is not an authorization loss. */
export function retainAuthorizedPresentation(fresh:boolean,streamed:boolean,recovering:boolean):boolean {
  return !recovering&&(fresh||streamed);
}

export function fatalActivityCode(code:string|null|undefined):boolean {
  return !!code&&["ACCESS_DENIED","ROOM_NOT_FOUND","REALTIME_REVOKED","ACTIVITY_NOT_FOUND"].includes(code);
}
