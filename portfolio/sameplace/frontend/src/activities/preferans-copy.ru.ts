export function claimVoteCopy(passout:boolean,kind:unknown,declarer:unknown,claimant:unknown):{approve:string;reject:string}{
  if(passout)return {approve:"так ему и надо!",reject:"Я против! (вот это я гоню...)"};
  if(declarer===claimant&&(kind==="misere"||kind==="misere_no_widow"))return {approve:"Шикарно всунули!",reject:"Я туплю - я против!"};
  return {approve:"Согласен",reject:"Хер там!"};
}
export function validSeat(value:unknown):value is number{return typeof value==="number"&&Number.isInteger(value)&&value>=0&&value<=2;}
export function trickWord(value:number){return value===1?"взятка":value>=2&&value<=4?"взятки":"взяток";}
