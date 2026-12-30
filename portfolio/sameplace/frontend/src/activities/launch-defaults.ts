import type {ActivityManifest,AuthorizedView,JsonValue,LobbyConfiguration} from "./wire.generated";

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

/** A controller projection can display a turn before its new transport owns it. */
export function dominoTurnAuthorityMissing(view:AuthorizedView|null|undefined):boolean {
  return !!view&&view.module.module_id==="domino"&&view.role==="player"&&view.lifecycle==="running"&&!!view.viewer_seat_id&&["opening","playing"].includes(String(view.view.phase))&&view.view.turn===view.viewer_seat_id&&!view.view.vote&&!view.actions.some(a=>["place","draw","pass"].includes(a.action));
}

/** A bounded recovery episode, not a reconnect loop. A new socket does not reset it. */
export class ActivityRecoveryBudget {
  private scope:string|null=null;
  private attempts=0;
  private lastAttempt=-Infinity;
  private healthySince:number|null=null;
  observe(scope:string|null,healthy:boolean,now:number){
    if(scope&&scope!==this.scope){this.scope=scope;this.attempts=0;this.lastAttempt=-Infinity;this.healthySince=null;}
    if(!scope||!healthy){this.healthySince=null;return;}
    if(this.healthySince===null)this.healthySince=now;
    if(now-this.healthySince>=20000){this.attempts=0;this.lastAttempt=-Infinity;}
  }
  delay(scope:string,now:number):number|null{
    return scope!==this.scope||this.attempts>=2?null:Math.max(0,20000-(now-this.lastAttempt));
  }
  take(scope:string,now:number):boolean{
    if(this.delay(scope,now)!==0)return false;
    this.attempts++;this.lastAttempt=now;this.healthySince=null;return true;
  }
}
