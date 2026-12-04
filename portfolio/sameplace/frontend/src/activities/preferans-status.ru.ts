import type {Bid,Card,RoomView,Suit} from "./preferans-ui/game-model.ru";
export function settlementMessage(v:RoomView,name:(seat:number)=>string):string|null {
  if(v.status==="between")return "Новая раздача";
  if(v.status!=="awaiting_settlement")return null;
  const waiting=v.settlement_options?.passout_pending??[];
  if(waiting.length)return `${waiting.map(name).join(", ")} ${waiting.length===1?"решает":"решают"} куда записать выигрыш`;
  if(v.settlement_options?.regular_choice&&v.declarer!=null)return `${name(v.declarer)} решает куда записать — снять с горы или записать соперникам в пулю`;
  return "Подсчёт результатов";
}
export function passoutHelpLabel(targets:number[],name:(seat:number)=>string):string {
  return targets.length?`Написать ${targets.length>1?"поровну ":""}на ${targets.map(name).join(" и ")}`:"Расписать висты поровну";
}

/** Original Preferans copy, derived only from the legal moves of the active hand. */
export function illegalCardMessage(cards:readonly Card[],trump?:Suit|null):string {
  const suits=new Set(cards.map(card=>card.suit));
  const suit=suits.size===1?Array.from(suits)[0]:null;
  if(suit&&suit===trump)return "Ты че слепой? Козырь выкладывай давай!";
  const labels={S:"пики",C:"трефы",D:"бубны",H:"червы"};
  return suit?`Ты чё, слепой? У тебя ${labels[suit]} есть!`:"Этой картой сейчас ходить нельзя.";
}
export function auctionStatus(view:RoomView,name:(seat:number)=>string):string|null {
  if(view.phase!=="auction"||view.turn==null)return null;
  const level=view.score?.passout_level;
  return level===7||level===8?`${name(view.turn)} · Распасы, ${level===7?"семерная":"восьмерная"}`:null;
}
export function playStatus(view:RoomView,name:(seat:number)=>string,formatBid:(bid:Bid)=>string):string|null {
  if(view.status!=="playing"||view.turn==null||!(view.phase==="play"||view.phase==="opening_lead"))return null;
  if(view.is_passout){
    const level=view.score?.passout_level??6;
    return `ходит ${name(view.turn)} · Распасы, ${[6,7,8].includes(level)?level:6}-ная`;
  }
  if(view.declarer!=null&&view.contract)return `${name(view.turn)} · ${name(view.declarer)} играет ${formatBid(view.contract)}`;
  return null;
}

/** Authoritative actor is resolved by table-model.actorSeat; never use button expansion,
 * locally selected cards, busy state or the first-hand marker to decide whose turn it is. */
export function gameStatus(view:RoomView,actor:number|null,name:(seat:number)=>string,formatBid:(bid:Bid)=>string,phaseName:(phase:RoomView["phase"])=>string):string {
  const settled=settlementMessage(view,name);
  if(settled)return settled;
  if(view.status==="closed")return "Партия завершена";
  if(view.status==="lobby")return "Ожидание игроков";
  const own=actor!==null&&actor===view.my_seat;
  const prefix=own?"Ход за тобой":actor!==null?name(actor):null;
  const phase=view.phase;
  if(phase==="auction"){
    const level=view.score?.passout_level;
    const context=level===7||level===8?`Распасы, ${level===7?"семерная":"восьмерная"}`:phaseName(phase);
    return prefix?`${prefix} · ${context}`:context;
  }
  if(phase==="play"||phase==="opening_lead"){
    if(!own){const status=playStatus(view,name,formatBid);if(status)return status;}
    if(view.is_passout){const level=view.score?.passout_level??6;const context=`Распасы, ${[6,7,8].includes(level)?level:6}-ная`;return prefix?`${prefix} · ${context}`:context;}
    if(view.declarer!=null&&view.contract){const context=`${name(view.declarer)} играет ${formatBid(view.contract)}`;return prefix?`${prefix} · ${context}`:context;}
  }
  const context=own&&phase==="discard"?"Перетащи две карты в снос":own&&phase==="choose_mode"?"Выбери: в светлую или в тёмную":phaseName(phase);
  return prefix?`${prefix} · ${context}`:context;
}

export function extraTrickLabel(count:number):string {
  const last=count%10,teen=count%100;
  const word=teen>=11&&teen<=14?"взяток":last===1?"взятку":last>=2&&last<=4?"взятки":"взяток";
  return `ещё +${count} ${word}`;
}
