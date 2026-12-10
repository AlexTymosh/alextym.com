import {readScopeFence} from "../media/scope-fence";

/** Navigation uses only the viewer's authorized snapshot. No global gossip roster. */
type NavigationSnapshot = {
  meeting_id:string; sequence:number; media_scope?:unknown;
  people:readonly {id:string;self:boolean;location:string}[];
  proposals:readonly {id:string;location:string;responses:Record<string,string>}[];
  activity_runtime?:{connection_id:string;spaces?:boolean;space?:{id:string;state:string;module:{module_id:string};activity_id:string|null;members:readonly string[];launch_protocol?:boolean}|null};
};
export type LocationAction =
  | {kind:"lounge"}
  | {kind:"leave-activity";id:string;connection:string}
  | {kind:"accept-activity";id:string;connection:string}
  | {kind:"accept-gossip";id:string};
export type NavigationRow={id:string;kind:"lounge"|"table"|"gossip"|"activity";current:boolean;count?:number;moduleId?:string;activityId?:string|null;action?:LocationAction};
export type NavigationModel={key:string;current:NavigationRow;rows:NavigationRow[];catalogue:boolean};
const opaque=/^[a-f0-9]{32}$/;
export function locationNavigation(snapshot:NavigationSnapshot):NavigationModel|null{
  const self=snapshot.people.find(p=>p.self),runtime=snapshot.activity_runtime,space=runtime?.space;
  const fence=readScopeFence(snapshot.media_scope,snapshot.meeting_id,snapshot.sequence);
  if(!self||!fence)return null;
  const source=fence.locationId,connection=runtime?.connection_id??"";
  const isChild=opaque.test(source);
  if(isChild&&(!space||space.state!=="joined"||space.id!==source||!space.members.includes(self.id)||!connection))return null;
  if(!isChild&&space?.state==="joined")return null;
  const lounge:NavigationRow={id:"lounge",kind:"lounge",current:source==="lounge",count:snapshot.people.filter(p=>p.location==="lounge").length};
  if(!lounge.current)lounge.action=isChild?{kind:"leave-activity",id:source,connection}:{kind:"lounge"};
  const rows=[lounge];
  let current=lounge;
  if(isChild&&space){
    current={id:source,kind:"activity",current:true,count:fence.peers.size+1,moduleId:space.module.module_id,activityId:space.activity_id};rows.push(current);
  }else if(source==="gossip"||source==="table"){
    current={id:source,kind:source,current:true,count:fence.peers.size+1};rows.push(current);
  }else if(source!=="lounge")return null;
  if(source==="lounge"){
    if(space?.state==="invited"&&!space.launch_protocol&&connection&&opaque.test(space.id))rows.push({id:space.id,kind:"activity",current:false,moduleId:space.module.module_id,activityId:space.activity_id,action:{kind:"accept-activity",id:space.id,connection}});
    // A private conversation is shown only to an addressed, pending recipient.
    const invitation=snapshot.proposals.find(p=>p.location==="gossip"&&opaque.test(p.id)&&p.responses[self.id]==="pending");
    if(invitation)rows.push({id:"gossip",kind:"gossip",current:false,action:{kind:"accept-gossip",id:invitation.id}});
  }
  return {key:`${snapshot.meeting_id}:${connection}:${source}`,current,rows,catalogue:source==="lounge"&&!!runtime?.spaces};
}

/** No confirmation for known spectators or terminal games. Unknown active
 * sessions are conservative: a missing/stale projection is not proof of safety. */
export function departureNeedsConfirmation(activityId:string|null|undefined,lifecycle:string|undefined,role:string|undefined):boolean{
  return !!activityId&&role!=="spectator"&&!["completed","abandoned","archived","configuring","ready"].includes(lifecycle??"");
}
