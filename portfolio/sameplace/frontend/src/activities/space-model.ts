import type {ModuleRef} from "./wire.generated";
export type SpaceView={id:string;module:ModuleRef;sender:string;state:"invited"|"joined";activity_id:string|null;isolate:boolean;watching:boolean;members:string[]};
const id=(v:unknown)=>typeof v==="string"&&/^[a-f0-9]{32}$/.test(v);
export function validSpace(v:unknown):v is SpaceView {
  if(!v||typeof v!=="object")return false;
  const s=v as SpaceView;
  return id(s.id)&&!!s.module&&typeof s.module.module_id==="string"&&s.module.module_id.length<=80&&typeof s.module.module_version==="string"&&s.module.module_version.length<=80&&[s.module.contract_version,s.module.state_schema_version,s.module.rules_schema_version].every(n=>Number.isSafeInteger(n)&&n>=1)&&typeof s.sender==="string"&&s.sender.length<=160&&["invited","joined"].includes(s.state)&&(s.activity_id===null||id(s.activity_id))&&typeof s.isolate==="boolean"&&typeof s.watching==="boolean"&&Array.isArray(s.members)&&s.members.length<=10&&s.members.every(id)&&new Set(s.members).size===s.members.length&&(s.state!=="invited"||s.members.length===0);
}
