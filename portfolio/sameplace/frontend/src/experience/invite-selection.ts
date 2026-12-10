// Client selection only. The server independently resolves circles and consent.
export const circles = ["friend", "colleague", "acquaintance"] as const;
export type Circle = typeof circles[number];
export type Group = Circle | "all";
export type Candidate = {public_id:string; contact?:{circle?:Circle}};
export type Selection = {invite_groups:Group[];invite_targets:string[];invite_excluded_targets:string[]};
export function defaultSelection():Selection{return {invite_groups:["all"],invite_targets:[],invite_excluded_targets:[]};}
export function emptySelection():Selection{return {invite_groups:[],invite_targets:[],invite_excluded_targets:[]};}
const circleOf=(person:Candidate):Circle=>person.contact?.circle??"friend";
const covered=(value:Selection,person:Candidate)=>value.invite_groups.includes("all")||value.invite_groups.includes(circleOf(person));
const without=(items:string[],id:string)=>items.filter(x=>x!==id);
export function selected(value:Selection,person:Candidate){return !value.invite_excluded_targets.includes(person.public_id)&&(covered(value,person)||value.invite_targets.includes(person.public_id));}
export function selectedCount(value:Selection,contacts:readonly Candidate[]){return new Set(contacts.filter(person=>selected(value,person)).map(person=>person.public_id)).size;}
export function groupSelected(value:Selection,group:Group,contacts:readonly Candidate[]){const relevant=group==="all"?contacts:contacts.filter(person=>circleOf(person)===group);return relevant.length?relevant.every(person=>selected(value,person)):value.invite_groups.includes("all")||value.invite_groups.includes(group);}
export function togglePerson(value:Selection,person:Candidate,checked:boolean):Selection{
 const id=person.public_id;
 const invite_targets=without(value.invite_targets,id),invite_excluded_targets=without(value.invite_excluded_targets,id);
 if(checked&&!covered(value,person))invite_targets.push(id);
 if(!checked&&covered(value,person))invite_excluded_targets.push(id);
 return {...value,invite_targets,invite_excluded_targets};
}
export function toggleGroup(value:Selection,group:Group,checked:boolean,contacts:readonly Candidate[]):Selection{
 if(group==="all")return checked?defaultSelection():emptySelection();
 const groups:Circle[]=value.invite_groups.includes("all")?[...circles]:circles.filter(x=>value.invite_groups.includes(x));
 const next=circles.filter(x=>x===group?checked:groups.includes(x));
 const ids=new Set(contacts.filter(person=>circleOf(person)===group).map(person=>person.public_id));
 return {invite_groups:next.length===circles.length?["all"]:next,invite_targets:value.invite_targets.filter(id=>!ids.has(id)),invite_excluded_targets:value.invite_excluded_targets.filter(id=>!ids.has(id))};
}
export function hasInvitations(value:Selection){return value.invite_groups.length>0||value.invite_targets.length>0;}
export function invitationPayload(value:Selection){return {invite_groups:value.invite_groups,invite_targets:value.invite_targets,...(value.invite_excluded_targets.length?{invite_excluded_targets:value.invite_excluded_targets}:{})};}
