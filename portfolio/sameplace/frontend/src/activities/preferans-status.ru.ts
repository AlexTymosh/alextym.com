import type {Card,RoomView} from "./preferans-ui/game-model.ru";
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
export function illegalCardMessage(cards:readonly Card[]):string {
  const suits=new Set(cards.map(card=>card.suit));
  const suit=suits.size===1?Array.from(suits)[0]:null;
  const labels={S:"пики",C:"трефы",D:"бубны",H:"червы"};
  return suit?`Ты чё, слепой? У тебя ${labels[suit]} есть!`:"Этой картой сейчас ходить нельзя.";
}
export function auctionStatus(view:RoomView,name:(seat:number)=>string):string|null {
  if(view.phase!=="auction"||view.turn==null)return null;
  const level=view.score?.passout_level;
  return level===7||level===8?`${name(view.turn)} · Распасы, ${level===7?"семерная":"восьмерная"}`:null;
}
