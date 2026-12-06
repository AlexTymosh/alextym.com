export type RoomGroup={id:string;name:string;room_ids:string[]};
export type RoomGroups={revision:number;groups:RoomGroup[]};
export type GroupAction=
 | {action:"create";name:string}
 | {action:"rename";group_id:string;name:string}
 | {action:"delete";group_id:string}
 | {action:"add"|"remove";group_id:string;room_id:string}
 | {action:"move";group_id:string;direction:"up"|"down"};
export const emptyGroups:RoomGroups={revision:0,groups:[]};
/** Never use groups as an authorization source; callers intersect with catalogue. */
export function groupRoomIds(groups:RoomGroups,id:string|null):ReadonlySet<string>{return new Set(groups.groups.find(g=>g.id===id)?.room_ids??[]);}
export function groupNames(groups:RoomGroups,roomId:string):string{return groups.groups.filter(g=>g.room_ids.includes(roomId)).map(g=>g.name).join(" ");}
export function groupHeading(groups:RoomGroups,id:string|null):string|undefined{return groups.groups.find(g=>g.id===id)?.name;}
/** Apply only an authoritative newer/equal revision to the current actor snapshot. */
export function acceptGroupSnapshot(current:RoomGroups|undefined,next:RoomGroups):RoomGroups{return current&&current.revision>next.revision?current:next;}
export function projectGroupSnapshot(snapshot:RoomGroups,rooms:readonly {id:string;status:string}[]):RoomGroups{
 const allowed=new Set(rooms.filter(room=>room.status==="active").map(room=>room.id));
 return {revision:snapshot.revision,groups:snapshot.groups.map(g=>({...g,room_ids:g.room_ids.filter(id=>allowed.has(id))}))};
}
