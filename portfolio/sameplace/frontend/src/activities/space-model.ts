import type {ModuleRef,LobbyConfiguration} from "./wire.generated";
import {validPredeal,validLaunchSeating,type PredealView} from "./predeal-model";
export type InviteStatus={id:string;name?:string;status:"joined"|"declined"|"pending"|"expired"|"left"};
export type FinishChoice={id:string;name:string;action:"again"|"lounge"|"exit"};
export type SpaceView={id:string;module:ModuleRef;sender:string;organizer_id?:string;state:"invited"|"joined";activity_id:string|null;isolate:boolean;watching:boolean;members:string[];invitation_statuses?:InviteStatus[];setup?:LobbyConfiguration|null;setup_generation?:number;rematch?:string[];finish_choices?:FinishChoice[];predeal?:PredealView;launch_seating?:PredealView;launch_protocol?:boolean;launch_revision?:number;invitation_config?:LobbyConfiguration|null;invitation_seconds?:number;retained?:boolean;slot_reserved?:boolean};
const id=(v:unknown)=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
export function validSpace(v:unknown):v is SpaceView {
  if(!v||typeof v!=="object")return false;
  const s=v as SpaceView;
  if(s.predeal!==undefined&&(!Array.isArray(s.members)||s.state!=="joined"||s.activity_id!==null||s.module?.module_id!=="preferans"||!validPredeal(s.predeal,s.members)))return false;
  if(s.launch_seating!==undefined&&(!Array.isArray(s.members)||s.state!=="joined"||s.activity_id!==null||s.module?.module_id==="preferans"||!s.launch_protocol||!validLaunchSeating(s.launch_seating,s.members)))return false;
  if(s.finish_choices!==undefined&&(s.state!=="joined"||!Array.isArray(s.finish_choices)||s.finish_choices.length>10||!s.finish_choices.every(x=>!!x&&id(x.id)&&typeof x.name==="string"&&x.name.length<=160&&["again","lounge","exit"].includes(x.action))||new Set(s.finish_choices.map(x=>x.id)).size!==s.finish_choices.length))return false;
  if(s.retained!==undefined&&(s.retained!==true||s.state!=="joined"||!id(s.activity_id)||typeof s.slot_reserved!=="boolean"))return false;
  if(s.retained!==true&&s.slot_reserved!==undefined)return false;
  if(s.launch_protocol!==undefined&&s.launch_protocol!==true)return false;
  if(s.launch_protocol&&(typeof s.launch_revision!=="number"||!Number.isSafeInteger(s.launch_revision)||s.launch_revision<1||typeof s.invitation_seconds!=="number"||!Number.isSafeInteger(s.invitation_seconds)||s.invitation_seconds<0||s.invitation_seconds>120))return false;
  if(s.invitation_config!=null&&(s.launch_protocol!==true||typeof s.invitation_config!=="object"||s.invitation_config.module?.module_id!==s.module?.module_id||!s.invitation_config.config||typeof s.invitation_config.config!=="object"||Array.isArray(s.invitation_config.config)||!Number.isSafeInteger(s.invitation_config.player_count)))return false;
  if(s.organizer_id!==undefined&&!id(s.organizer_id))return false;
  if(s.invitation_statuses!==undefined&&(!Array.isArray(s.invitation_statuses)||s.invitation_statuses.length>32||!s.invitation_statuses.every(x=>!!x&&id(x.id)&&(x.name===undefined||typeof x.name==="string"&&x.name.length<=160)&&["joined","declined","pending","expired","left"].includes(x.status))))return false;
  if(s.setup_generation!==undefined&&(!Number.isSafeInteger(s.setup_generation)||s.setup_generation<0))return false;
  if(s.rematch!==undefined&&(!Array.isArray(s.rematch)||s.rematch.length>10||!s.rematch.every(id)))return false;
  if(s.setup!=null&&(typeof s.setup!=="object"||!s.setup.module||!s.setup.config||typeof s.setup.config!=="object"||Array.isArray(s.setup.config)||!Number.isSafeInteger(s.setup.player_count)))return false;
  return id(s.id)&&!!s.module&&typeof s.module.module_id==="string"&&s.module.module_id.length<=80&&typeof s.module.module_version==="string"&&s.module.module_version.length<=80&&[s.module.contract_version,s.module.state_schema_version,s.module.rules_schema_version].every(n=>Number.isSafeInteger(n)&&n>=1)&&typeof s.sender==="string"&&s.sender.length<=160&&["invited","joined"].includes(s.state)&&(s.activity_id===null||id(s.activity_id))&&typeof s.isolate==="boolean"&&typeof s.watching==="boolean"&&Array.isArray(s.members)&&s.members.length<=10&&s.members.every(id)&&new Set(s.members).size===s.members.length&&(s.state!=="invited"||s.members.length===0);
}
