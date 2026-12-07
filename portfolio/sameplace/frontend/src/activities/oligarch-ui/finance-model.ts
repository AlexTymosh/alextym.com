/** Presentation-only validation. The backend decides every trade and posting. */
import {object, type Board, type Cell} from "./board-model";

export type TradeItem={cell:string;mortgaged:boolean;redeem:boolean};
export type Bundle={cash:number;assets:TradeItem[];cards:string[]};
export type Offer={id:number;sender:string;recipient:string;give:Bundle;receive:Bundle;expires_turn:number};
export type Draft={recipient:string;give:Bundle;receive:Bundle;counter_id:number|null};
export const emptyBundle=():Bundle=>({cash:0,assets:[],cards:[]});
export const emptyDraft=(recipient:string):Draft=>({recipient,give:emptyBundle(),receive:emptyBundle(),counter_id:null});
const nat=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const id=(v:unknown):v is string=>typeof v==="string"&&/^[a-z][a-z0-9_]{0,47}$/.test(v);
const unique=(items:readonly string[])=>new Set(items).size===items.length;
const array=(v:unknown):unknown[]|null=>Array.isArray(v)?v:null;
export function tradeable(board:Board,owner:string):Cell[]{
  return board.cells.filter(c=>c.asset?.owner===owner&&c.asset.level===0&&
    (c.group<0||!board.cells.some(other=>other.group===c.group&&!!other.asset?.level)));
}
export function pledgeFee(cell:Cell,redeem:boolean):number{
  const principal=Math.floor(cell.price/2);
  return Math.ceil(principal*(redeem?11:1)/10);
}
/** Raw asset order, not perimeter order. Stale terms remain visible verbatim. */
export function readOffers(raw:unknown,board:Board,seat:string):Offer[]|null{
  const v=object(raw), assets=array(v?.assets), offers=array(v?.offers);
  if(!v||v.offer_assets_format!=="asset_index_v1"||!assets||!offers||offers.length>10||board.retired.includes(seat)||!board.players.some(p=>p.seat===seat))return null;
  const rawAssets=assets;
  const byCell=new Map(board.cells.flatMap(c=>c.asset?[[c.asset.cell,c] as const]:[]));
  function bundle(rawBundle:unknown):Bundle|null{
    const b=object(rawBundle), rows=array(b?.assets), cards=array(b?.cards);
    if(!b||!nat(b.cash)||!rows||rows.length>12||!cards||cards.length>8||!cards.every(id)||!unique(cards))return null;
    const items:TradeItem[]=[];
    for(const row of rows){
      if(!Array.isArray(row)||row.length!==3||!nat(row[0])||row[0]>=rawAssets.length||typeof row[1]!=="boolean"||typeof row[2]!=="boolean"||row[2]&&!row[1])return null;
      const asset=object(rawAssets[row[0]]),cell=asset?.cell;
      if(!id(cell)||!byCell.has(cell)||items.some(a=>a.cell===cell))return null;
      items.push({cell,mortgaged:row[1],redeem:row[2]});
    }
    return {cash:b.cash,assets:items,cards:[...cards]};
  }
  const result:Offer[]=[];
  for(const rawOffer of offers){
    const o=object(rawOffer);
    if(!o||!nat(o.id)||o.id===0||result.some(a=>a.id===o.id)||!id(o.sender)||!id(o.recipient)||o.sender===o.recipient||![o.sender,o.recipient].includes(seat)||!nat(o.expires_turn)||o.expires_turn<=board.turn||o.expires_turn>board.turn+3||![o.sender,o.recipient].every(s=>board.players.some(p=>p.seat===s)&&!board.retired.includes(s)))return null;
    const give=bundle(o.give),receive=bundle(o.receive);
    if(!give||!receive||give.assets.length+receive.assets.length>12||give.cards.length+receive.cards.length>8||!unique([...give.assets,...receive.assets].map(a=>a.cell))||!unique([...give.cards,...receive.cards]))return null;
    result.push({id:o.id,sender:o.sender,recipient:o.recipient,give,receive,expires_turn:o.expires_turn});
  }
  return result;
}
export function counterDraft(offer:Offer,seat:string):Draft|null{
  if(offer.recipient!==seat)return null;
  const copy=(b:Bundle):Bundle=>({cash:b.cash,assets:b.assets.map(a=>({...a})),cards:[...b.cards]});
  return {recipient:offer.sender,give:copy(offer.receive),receive:copy(offer.give),counter_id:offer.id};
}
export function quote(board:Board,seat:string,draft:Draft,held:readonly string[],debtor:string|null=null){
  const mine=board.players.find(p=>p.seat===seat),other=board.players.find(p=>p.seat===draft.recipient);
  if(!mine||!other||seat===other.seat||board.retired.includes(seat)||board.retired.includes(other.seat))return null;
  if(board.phase==="debt_resolution"&&(!debtor||![seat,other.seat].includes(debtor)))return null;
  const {give,receive}=draft;
  if(!nat(give.cash)||!nat(receive.cash)||give.cash>mine.available||receive.cash>other.available||give.assets.length+receive.assets.length>12||give.cards.length+receive.cards.length>8||!unique([...give.assets,...receive.assets].map(a=>a.cell))||!unique([...give.cards,...receive.cards])||!give.cards.every(c=>id(c)&&held.includes(c))||!receive.cards.every(id)||receive.cards.length>other.held_count||!(give.cash||receive.cash||give.assets.length||receive.assets.length||give.cards.length||receive.cards.length))return null;
  const fee=(bundle:Bundle,owner:string)=>{
    const available=tradeable(board,owner);let sum=0;
    for(const a of bundle.assets){const c=available.find(c=>c.asset?.cell===a.cell);if(!c||c.asset?.mortgaged!==a.mortgaged||a.redeem&&!a.mortgaged)return null;if(a.mortgaged)sum+=pledgeFee(c,a.redeem);}
    return sum;
  };
  const feeOther=fee(give,seat),feeMine=fee(receive,other.seat);
  if(feeOther===null||feeMine===null)return null;
  const deltaMine=receive.cash-give.cash-feeMine,deltaOther=give.cash-receive.cash-feeOther;
  const cashMine=mine.cash+deltaMine,cashOther=other.cash+deltaOther;
  if(!nat(cashMine)||!nat(cashOther)||(board.phase==="debt_resolution"&&(debtor===seat?deltaMine:deltaOther)<=0))return null;
  return {feeMine,feeOther,cashMine,cashOther};
}
export function tradePayload(draft:Draft){
  const encode=(b:Bundle)=>({cash:b.cash,assets:b.assets.map(a=>({cell:a.cell,mortgaged:a.mortgaged,redeem:a.redeem})),cards:[...b.cards]});
  return {recipient:draft.recipient,give:encode(draft.give),receive:encode(draft.receive),counter_id:draft.counter_id};
}
export type Page={offset:number;total:number;next_offset:number|null;rows:Record<string,unknown>[]};
/** Pages may shrink below eight rows due to the SDK text budget. */
export function readPage(value:unknown,offset:number):Page|null{
  const p=object(value),rows=array(p?.rows);
  if(!p||p.exact!==true||p.offset!==offset||!nat(offset)||!nat(p.total)||p.total<offset||!rows||rows.length>8||rows.length>p.total-offset||(p.total>offset&&!rows.length)||p.next_offset!==(offset+rows.length<p.total?offset+rows.length:null))return null;
  const decoded:Record<string,unknown>[]=[];
  for(const [i,row] of rows.entries()){
    const r=object(row),postings=array(r?.postings),assets=array(r?.assets);
    if(!r||r.id!==offset+i+1||typeof r.kind!=="string"||!id(r.actor)||!postings||!assets||typeof r.bank_delta!=="number"||!Number.isSafeInteger(r.bank_delta)||!postings.every(item=>{const p=object(item);return !!p&&id(p.seat)&&nat(p.before)&&nat(p.after);})||!assets.every(item=>{const a=object(item),b=object(a?.before),c=object(a?.after);return !!b&&!!c&&id(b.cell)&&b.cell===c.cell;})||!Array.isArray(r.stock_before)||!Array.isArray(r.stock_after))return null;
    decoded.push(r);
  }
  return {offset,total:p.total,next_offset:p.next_offset as number|null,rows:decoded};
}

/** Local control hints only; global action authorization is always required. */
export function assetActions(board:Board,cell:Cell,seat:string,stock:unknown,allowed:readonly string[]):string[]{
  const a=cell.asset,player=board.players.find(p=>p.seat===seat);
  if(!a||a.owner!==seat||!player||board.retired.includes(seat)||!Array.isArray(stock)||stock.length!==2||!stock.every(nat))return [];
  const group=cell.group<0?[cell]:board.cells.filter(c=>c.group===cell.group);
  const levels=group.map(c=>c.asset?.level??0),complete=cell.kind==="property"&&group.every(c=>c.asset?.owner===seat),actions:string[]=[];
  if(a.mortgaged){if(player.available>=pledgeFee(cell,true))actions.push("redeem");}
  else if(cell.price>=2&&!levels.some(Boolean))actions.push("mortgage");
  if(a.level>0&&a.level===Math.max(...levels)&&(a.level<5||stock[0]>=4))actions.push("sell_building");
  if(complete&&levels.some(Boolean))actions.push("liquidate_group");
  if(complete&&group.every(c=>!c.asset?.mortgaged)&&a.level===Math.min(...levels)&&a.level<5&&stock[a.level===4?1:0]>0&&player.available>=cell.build)actions.push("build");
  return actions.filter(action=>allowed.includes(action));
}
export function buildBidTarget(board:Board,cell:Cell,seat:string,stock:unknown,kind:unknown,amount:number):boolean{
  if(!nat(amount)||!(kind==="ordinary"||kind==="final")||!cell.asset||(kind==="ordinary"?cell.asset.level>=4:cell.asset.level!==4)||amount<cell.build)return false;
  const player=board.players.find(p=>p.seat===seat);
  return !!player&&amount<=player.available&&assetActions(board,cell,seat,stock,["build"]).includes("build");
}
