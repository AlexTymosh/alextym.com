import type {ActivityManifest,JsonValue,LobbyConfiguration} from "./wire.generated";

/** Invitations use a validated module default; never create a hidden seat or a game. */
export function initialLaunchConfiguration(manifest:ActivityManifest,config:Record<string,JsonValue>,capacity:number,expected:number):LobbyConfiguration|null {
  if(manifest.roles.game_master==="required")return null;
  const allowed=Array.from(new Set(manifest.players.allowed)).filter(n=>Number.isSafeInteger(n)&&n>0&&n<=capacity).sort((a,b)=>a-b);
  if(!allowed.length)return null;
  const fitting=allowed.filter(n=>n<=expected);
  const player_count=fitting[fitting.length-1]??allowed[0];
  const spectator_mode=manifest.spectator_modes.includes("public_board")?"public_board":manifest.spectator_modes.includes("public_summary")?"public_summary":manifest.spectator_modes[0]??null;
  const {module_id,module_version,contract_version,state_schema_version,rules_schema_version}=manifest;
  return {module:{module_id,module_version,contract_version,state_schema_version,rules_schema_version},config,player_count,spectator_mode,game_master:null};
}
/** A missing/invalid packet must never be treated as command authority. */
export function recoverableProjection(code:string|null|undefined):boolean {
  return !code||["RETRY_REALTIME","STALE_VERSION","CONTROLLER_STALE","ACTIVITY_UNAVAILABLE","ACTIVITY_RECOVERY_REQUIRED"].includes(code);
}
export function spectatorNextWish(role:string|undefined,watching:boolean,mine:boolean):boolean {
  return !mine&&(role==="spectator"||watching);
}

/** A successful receipt can precede its stream projection. Do not issue another command. */
export function awaitingReceiptProjection(receiptRevision:number|null,viewRevision:number):boolean {
  return receiptRevision!==null&&viewRevision<receiptRevision;
}
