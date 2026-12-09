import {readScopeFence} from "../media/scope-fence";

export type LocalChatMessage={id:string;sender:string;nickname:string;text:string;created_at_ms:number};
export type LocalChatScope={meetingId:string;locationId:string;membershipId:string;connectionId:string;revision:number;key:string};
export type LocalChatPage={membership_id:string;revision:number;messages:LocalChatMessage[]};
const opaque=(value:unknown):value is string=>typeof value==="string"&&/^[a-f0-9]{32}$/.test(value);
const revision=(value:unknown):value is number=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;

/** Only the latest authorized snapshot can identify the active local chat. */
export function localChatScope(snapshot:{meeting_id:string;sequence:number;media_scope?:unknown;local_chat?:unknown;activity_runtime?:{connection_id:string}}|null):LocalChatScope|null{
  if(!snapshot)return null;
  const fence=readScopeFence(snapshot.media_scope,snapshot.meeting_id,snapshot.sequence);
  const raw=snapshot.local_chat;
  if(!fence||!raw||typeof raw!=="object")return null;
  const v=raw as {location_id?:unknown;membership_id?:unknown;connection_id?:unknown;revision?:unknown};
  if(v.location_id!==fence.locationId||!opaque(v.membership_id)||!opaque(v.connection_id)||!revision(v.revision)||snapshot.activity_runtime&&snapshot.activity_runtime.connection_id!==v.connection_id)return null;
  return {meetingId:fence.meetingId,locationId:fence.locationId,membershipId:v.membership_id,connectionId:v.connection_id,revision:v.revision,key:`${fence.meetingId}:${v.connection_id}:${v.membership_id}`};
}
export function localChatProof(scope:LocalChatScope){return {meeting_id:scope.meetingId,connection_id:scope.connectionId,membership_id:scope.membershipId};}
export function localChatPage(raw:unknown,scope:LocalChatScope):LocalChatPage|null{
  if(!raw||typeof raw!=="object")return null;
  const page=raw as LocalChatPage;
  if(page.membership_id!==scope.membershipId||!revision(page.revision)||page.revision<scope.revision||!Array.isArray(page.messages)||page.messages.length>40)return null;
  if(!page.messages.every(m=>m&&opaque(m.id)&&opaque(m.sender)&&typeof m.nickname==="string"&&m.nickname.length<=160&&typeof m.text==="string"&&m.text.length<=2000&&revision(m.created_at_ms)&&m.created_at_ms<=8640000000000000)||new Set(page.messages.map(m=>m.id)).size!==page.messages.length)return null;
  return page;
}
