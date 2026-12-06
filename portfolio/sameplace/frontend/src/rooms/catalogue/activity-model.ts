/** Read-only projections from the authenticated APIs; never infer presence from room rosters. */
export type CalendarEvent={id:string;title:string;description:string;starts_at_ms:number;ends_at_ms:number;owner:boolean;organizer:string;cancelled:boolean;answer:"organizer"|"pending"|"accepted"|"maybe"|"declined";room:{slug:string;name:string}|null;responses?:{public_id:string;name:string;answer:"pending"|"accepted"|"maybe"|"declined"}[]};
export type VisibleRoom={slug:string;status:"active"|"archived"};
export type FriendProjection={public_id:string;nickname:string;status:string;presence:string;room?:{slug:string;name:string}};
export function activeSlugs(rooms:readonly VisibleRoom[]){return new Set(rooms.filter(r=>r.status==="active").map(r=>r.slug));}
export function friendSections<T extends FriendProjection>(friends:readonly T[],rooms:readonly VisibleRoom[]){
 const allowed=activeSlugs(rooms);
 const result:{inRoom:T[];online:T[];unknown:T[]}={inRoom:[],online:[],unknown:[]};
 for(const friend of friends){if(friend.status!=="accepted")continue;
  if(friend.presence==="online"&&friend.room&&allowed.has(friend.room.slug))result.inRoom.push(friend);
  else if(friend.presence==="online")result.online.push(friend);
  else result.unknown.push(friend);
 }
 const compare=(a:T,b:T)=>a.nickname.localeCompare(b.nickname,"ru")||a.public_id.localeCompare(b.public_id);
 result.inRoom.sort(compare);result.online.sort(compare);result.unknown.sort(compare);return result;
}
export function upcomingEvents(events:readonly CalendarEvent[],now:number){
 const end=now+14*86400000;
 return events.filter(e=>!e.cancelled&&e.answer!=="declined"&&Number.isFinite(e.starts_at_ms)&&Number.isFinite(e.ends_at_ms)&&e.ends_at_ms>now&&e.starts_at_ms<end&&e.ends_at_ms>e.starts_at_ms).sort((a,b)=>a.starts_at_ms-b.starts_at_ms||a.id.localeCompare(b.id)).slice(0,5);
}
export function currentInvitations<T extends {id:string;expires_at_ms:number}>(items:readonly T[],now:number){const seen=new Set<string>();return items.filter(i=>i.expires_at_ms>now&&!seen.has(i.id)&&!!seen.add(i.id));}
export function unreadNotices(items:readonly {id:string;read:boolean}[]){return new Set(items.filter(i=>!i.read).map(i=>i.id)).size;}
export type HubSnapshot<T>={data:T|null;error:string;loading:boolean;receivedAt:number|null;refresh:()=>void};
