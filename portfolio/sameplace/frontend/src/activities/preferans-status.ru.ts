import type {RoomView} from "./preferans-ui/game-model.ru";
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
