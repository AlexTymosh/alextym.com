/** Presentation-only selection from the verified board and the admitted room view.
 * Never derives an identity from a bot, a public score summary or a stream ID.
 */
import type {BoardFrame} from "./board-model";
export type AvatarSeat={seat:number;participant:string};
export function avatarRoster(frame:BoardFrame|null,seats:readonly {participant_id:string}[],self:string|undefined,members:readonly string[]):AvatarSeat[]{
  if(!frame||frame.projection.kind!=="board"||!self||!members.includes(self))return [];
  const boats=frame.projection.board.boats;
  if(seats.length<1||seats.length>boats.length||seats.some(s=>!s.participant_id)||new Set(seats.map(s=>s.participant_id)).size!==seats.length)return [];
  if(boats.some((b,i)=>(b.bot===null)!==(i<seats.length)))return [];
  if(frame.seat!==null&&seats[frame.seat]?.participant_id!==self)return [];
  return seats.flatMap((s,seat)=>members.includes(s.participant_id)&&boats[seat].status!=="dnf"?[{seat,participant:s.participant_id}]:[]);
}
type Person={id:string;self:boolean;nickname:string};
type Profile={public_id:string;display_name:string;photo_url?:string|null};
type Media={local:MediaStream|null;remote:Record<string,MediaStream>;camera:boolean;restoring?:boolean;state:{joined:boolean;peers:readonly {id:string;camera:boolean}[]}|null};
export type AvatarSource={name:string;photo?:string|null;stream?:MediaStream|null;camera:boolean};
/** The shared PlayerAvatarMedia alone decides live-track availability/fallback. */
export function avatarSource(id:string,people:readonly Person[],profiles:readonly Profile[],media:Media):AvatarSource|null{
  const person=people.find(p=>p.id===id);
  if(!person)return null;
  const profile=profiles.find(p=>p.public_id===id);
  const name=profile?.display_name||person.nickname;
  const peer=media.state?.joined&&!media.restoring&&!person.self?media.state.peers.find(p=>p.id===id):undefined;
  const joined=!!media.state?.joined&&!media.restoring;
  const camera=joined&&(person.self?media.camera:!!peer?.camera);
  const stream=camera?(person.self?media.local:media.remote[id]):undefined;
  return {name,photo:profile?.photo_url,stream,camera};
}
