/** Pure presentation policy. Neither media transport nor game authority lives here. */
import {object,perimeter,type Board} from "./board-model";

export type Seat = {seat_id:string;participant_id?:string|null;controller?:string};
export type PresentPerson = {id:string;self:boolean};
export type PeerCamera = {id:string;camera:boolean};
export type CameraView<T> = {state:{joined:boolean;peers:readonly PeerCamera[]}|null;local:T|null;remote:Readonly<Record<string,T>>;camera:boolean};
export type ScenePacket = {activity_id:string;revision:number;ordinal:number;kind:string;payload:Record<string,unknown>};
export type Frame = {activityId:string;revision:number;board:Board};
export type Dice = {kind:"order_roll"|"rolled"|"jail_roll"|"utility_roll";seat:string;values:[number,number]};

/** Require an exact, unique human seat binding in both authorized envelopes. */
export function participantFor(seatId:string,viewSeats:readonly Seat[],sessionSeats:readonly Seat[]):string|null {
  const v=viewSeats.filter(s=>s.seat_id===seatId),s=sessionSeats.filter(x=>x.seat_id===seatId);
  if(v.length!==1||s.length!==1||v[0].controller!=="human")return null;
  const id=v[0].participant_id;
  if(typeof id!=="string"||!id||id!==s[0].participant_id)return null;
  return viewSeats.filter(x=>x.participant_id===id).length===1&&sessionSeats.filter(x=>x.participant_id===id).length===1?id:null;
}

export function presentPerson<P extends PresentPerson>(id:string|null,people:readonly P[]):P|null {
  if(!id)return null;
  const matches=people.filter(p=>p.id===id);
  return matches.length===1&&(!matches[0].self||people.filter(p=>p.self).length===1)?matches[0]:null;
}

/** Borrow only a current workspace stream. Never attach an old or unrelated peer. */
export function cameraFor<T>(person:PresentPerson|null,media:CameraView<T>|undefined,authorized:boolean):T|null {
  if(!authorized||!person||!media?.state?.joined)return null;
  if(person.self)return media.camera?media.local:null;
  const peers=media.state.peers.filter(p=>p.id===person.id);
  return peers.length===1&&peers[0].camera&&Object.prototype.hasOwnProperty.call(media.remote,person.id)?media.remote[person.id]??null:null;
}

/** Only one current, unambiguous committed event per ordinal; malformed duplicates are discarded. */
export function revisionEvents(activityId:string,revision:number,events:readonly ScenePacket[]):ScenePacket[]{
  if(!Number.isSafeInteger(revision)||revision<0)return [];
  const current=events.filter(e=>e.activity_id===activityId&&e.revision===revision&&Number.isSafeInteger(e.ordinal)&&e.ordinal>=0&&e.ordinal<32);
  if(current.length>32)return [];
  const counts=new Map<number,number>();
  for(const e of current)counts.set(e.ordinal,(counts.get(e.ordinal)??0)+1);
  return current.filter(e=>counts.get(e.ordinal)===1).sort((a,b)=>a.ordinal-b.ordinal);
}
const diceKind=(v:string):v is Dice["kind"]=>["order_roll","rolled","jail_roll","utility_roll"].includes(v);
export function diceEvent(e:ScenePacket,board:Board):Dice|null {
  const p=object(e.payload),args=p?.args,seat=p?.seat;
  if(!diceKind(e.kind)||typeof seat!=="string"||!board.players.some(x=>x.seat===seat)||!Array.isArray(args)||args.length!==2||!args.every(v=>typeof v==="number"&&Number.isInteger(v)&&v>=1&&v<=6))return null;
  return {kind:e.kind,seat,values:[args[0],args[1]]};
}
export function currentDice(frame:Frame,events:readonly ScenePacket[]):Dice|null {
  const list=revisionEvents(frame.activityId,frame.revision,events);
  for(let i=list.length-1;i>=0;i--){const dice=diceEvent(list[i],frame.board);if(dice)return dice;}
  return null;
}

/** Draw a route only for an exactly reconciled single move, never guess a chained card or jail transfer. */
export function movementRoute(previous:Frame|null,current:Frame,event:ScenePacket,events:readonly ScenePacket[]):number[] {
  if(!previous||previous.activityId!==current.activityId||previous.revision+1!==current.revision||previous.board.digest!==current.board.digest||previous.board.cells.length!==current.board.cells.length||event.kind!=="moved"||event.activity_id!==current.activityId||event.revision!==current.revision)return [];
  const p=object(event.payload),seat=p?.seat,args=p?.args;
  if(typeof seat!=="string"||!Array.isArray(args)||args.length!==3||typeof args[0]!=="string"||typeof args[1]!=="string"||typeof args[2]!=="number"||!Number.isSafeInteger(args[2]))return [];
  const n=current.board.cells.length,distance=args[2];
  if(distance===0||Math.abs(distance)>n)return [];
  const list=revisionEvents(current.activityId,current.revision,events);
  if(!list.includes(event)||list.filter(e=>e.kind==="moved"&&e.payload.seat===seat).length!==1||list.some(e=>e.kind==="jailed"&&e.payload.seat===seat))return [];
  const from=previous.board.players.find(x=>x.seat===seat),to=current.board.players.find(x=>x.seat===seat);
  if(!from||!to||to.jailed||current.board.retired.includes(seat)||previous.board.retired.includes(seat)||((from.position+distance)%n+n)%n!==to.position)return [];
  const fromAsset=previous.board.cells[from.position].asset,toAsset=current.board.cells[to.position].asset;
  if((fromAsset&&fromAsset.cell!==args[0])||(toAsset&&toAsset.cell!==args[1]))return [];
  return Array.from({length:Math.abs(distance)+1},(_,i)=>((from.position+Math.sign(distance)*i)%n+n)%n);
}

export function routeKeyframes(count:number,route:readonly number[]):Keyframe[]{
  const rects=perimeter(count);
  if(route.length<2||route.length>count+1||route.some(i=>!Number.isInteger(i)||i<0||i>=rects.length))return [];
  return route.map((i,j)=>({left:`${rects[i].x+rects[i].width/2}%`,top:`${rects[i].y+rects[i].height/2}%`,offset:j/(route.length-1)}));
}

export type Draw = {seat:string;deck:string;card:string;guest:string|null};
export function currentDraw(frame:Frame,events:readonly ScenePacket[]):Draw|null {
  const list=revisionEvents(frame.activityId,frame.revision,events);
  for(let i=list.length-1;i>=0;i--){
    const e=list[i],p=object(e.payload),args=p?.args,seat=p?.seat;
    if(e.kind!=="card_drawn"||typeof seat!=="string"||!frame.board.players.some(x=>x.seat===seat)||!Array.isArray(args)||args.length!==3||typeof args[0]!=="string"||typeof args[1]!=="string"||!/^[a-z][a-z0-9_]{0,47}$/.test(args[0])||!/^[a-z][a-z0-9_]{0,47}$/.test(args[1])||!(args[2]===null||typeof args[2]==="string"&&args[2]!==seat&&frame.board.players.some(x=>x.seat===args[2])))continue;
    return {seat,deck:args[0],card:args[1],guest:args[2]};
  }
  return null;
}
