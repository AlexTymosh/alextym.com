/** UI policy only. The server remains the authority for every mutation. */
import type {RealtimeChannel,RealtimeScope,RealtimeState} from "./realtime-channel";
export type PartySession={activity_id:string;revision:number;lifecycle:string;compatible?:boolean;can_organize:boolean;seats:readonly {participant_id:string;ready:boolean}[];result_available?:boolean};
export function partyPolicy(channel:RealtimeChannel|null,scope:RealtimeScope|null,session:PartySession|null,fresh:boolean,self:string|undefined,watching:boolean,state:RealtimeState,busy=false){
  const valid=!!(scope&&session&&fresh&&session.compatible!==false&&session.activity_id===scope.activity&&channel?.matchesScope(scope));
  const active=!!session&&["running","paused"].includes(session.lifecycle);
  const preparing=!!session&&["configuring","ready"].includes(session.lifecycle);
  const mine=session?.seats.find(seat=>seat.participant_id===self);
  const eligible=!!mine||watching;
  const ending=active&&state.code==="SESSION_TERMINAL";
  // A room revision can reach the socket before React receives the new scope.
  // Keep only the media container; the adapter must clear all game data and input.
  const mediaOnly=!!((!valid||ending)&&scope&&session&&self&&eligible&&session.compatible!==false&&
    session.activity_id===scope.activity&&(active||session.lifecycle==="completed")&&
    (state.code==="SESSION_TERMINAL"||state.phase==="attaching"||state.phase==="live")&&
    channel?.matchesLocation(scope));
  const snapshot=valid&&active&&eligible&&state.phase==="live"&&state.snapshot?.activity_id===session?.activity_id?state.snapshot:null;
  return {valid,active,preparing,mine,mediaOnly,ending,showBoard:valid&&active&&eligible&&!ending,
    canReady:valid&&preparing&&!!mine&&!busy&&state.phase!=="attaching",
    canStart:valid&&session?.lifecycle==="ready"&&session.can_organize&&!busy&&state.phase!=="live",
    canAttach:valid&&active&&eligible&&!ending&&!busy&&state.phase!=="live",
    autoAttach:valid&&active&&eligible&&!busy&&state.phase==="idle",
    canWatch:valid&&active&&!eligible&&!ending&&!busy,
    canPause:!!snapshot&&!!session?.can_organize&&!busy,
    paused:snapshot?.phase==="paused"};
}
/** Only a live, exact-scope realtime role may suppress a departure warning.
 * No inference from cached names, the renderer, or an old activity snapshot. */
export function realtimeDepartureContext(channel:RealtimeChannel|null,scope:RealtimeScope|null,activityId:string):{lifecycle:"running"|"paused";role:"player"|"spectator"}|null {
  if(!channel||!scope||scope.activity!==activityId||!channel.matchesScope(scope))return null;
  const {phase,snapshot,code}=channel.state;
  if(phase!=="live"||code!==null||!snapshot||snapshot.activity_id!==activityId)return null;
  return {lifecycle:snapshot.phase,role:snapshot.role};
}
/** Reopening preparation is not consent to occupy a playing seat. */
export function nextLobbyAction(session:PartySession|null,self:string|undefined,members:readonly string[],accepted:readonly string[],canOrganize:boolean,valid:boolean,busy=false):"again"|"restart"|null {
  if(!valid||busy||session?.lifecycle!=="completed"||!self||!members.includes(self))return null;
  if(canOrganize&&members.every(id=>id===self||accepted.includes(id)))return "restart";
  return accepted.includes(self)?null:"again";
}
/** Explicit retries of one start request reuse its ID; never replay a start automatically. */
export class StartRequest {
  private key:string|null=null;
  private id:string|null=null;
  for(scope:RealtimeScope,revision:number,create:()=>string):string {
    const key=JSON.stringify([scope.room,scope.meeting,scope.connection,scope.space,scope.activity,revision]);
    if(this.key!==key||this.id===null){this.id=create();this.key=key;}
    return this.id;
  }
}
