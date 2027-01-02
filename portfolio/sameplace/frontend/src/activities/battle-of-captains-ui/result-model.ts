/** Validate only the saved public result. Never infer a winner from live state. */
export type CaptainsResultPlayer={seat:number;bot:null|"Easy"|"Normal"|"Hard";status:"alive"|"respawning"|"eliminated"|"dnf";area:number;peak:number;largest:number;deaths:number;kills:number};
export type CaptainsResult={reason:"time"|"threshold"|"no_survivors";category:"training"|"mixed"|"human_only";ticks:number;water:number;winners:number[];players:CaptainsResultPlayer[]};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const count=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const exact=(v:Record<string,unknown>,keys:readonly string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const eligible=(p:CaptainsResultPlayer)=>p.status==="alive"||p.status==="respawning";
export function readCaptainsResult(raw:unknown):CaptainsResult|null{
  if(!object(raw)||!exact(raw,["reason","category","ticks","water","winners","players",...("chart" in raw?["chart"]:[])]))return null;
  const {reason,category,ticks,water,winners,players}=raw;
  if(!(reason==="time"||reason==="threshold"||reason==="no_survivors")||!(category==="training"||category==="mixed"||category==="human_only")||!count(ticks)||!count(water)||water<1||water>128*128||!Array.isArray(players)||players.length<1||players.length>8||!Array.isArray(winners)||winners.length>players.length)return null;
  const rows:CaptainsResultPlayer[]=[];
  for(let seat=0;seat<players.length;seat++){
    const p:unknown=players[seat];
    if(!object(p)||!exact(p,["seat","bot","status","area","peak","largest","deaths","kills"])||p.seat!==seat)return null;
    const {bot,status,area,peak,largest,deaths,kills}=p;
    if(!(bot===null||bot==="Easy"||bot==="Normal"||bot==="Hard")||!(status==="alive"||status==="respawning"||status==="eliminated"||status==="dnf")||!count(area)||!count(peak)||!count(largest)||!count(deaths)||!count(kills)||area>water||peak>water||largest>water)return null;
    rows.push({seat,bot,status,area,peak,largest,deaths,kills});
  }
  const humans=rows.filter(p=>p.bot===null).length;
  if(!humans||category!==(humans<rows.length?"mixed":humans===1?"training":"human_only")||rows.reduce((sum,p)=>sum+p.area,0)>water)return null;
  const seats:number[]=[];
  for(const seat of winners){if(!count(seat)||seat>=rows.length||seats.includes(seat)||!eligible(rows[seat]))return null;seats.push(seat);}
  // The engine produces no winner only when no eligible boat remains.
  if(reason==="no_survivors"?(seats.length>0||rows.some(eligible)):seats.length===0)return null;
  return {reason,category,ticks,water,winners:seats,players:rows};
}
/** Competition places within this match only. Retired seats have no place. */
export function resultRows(result:CaptainsResult){
  return result.players.map(p=>({...p,winner:result.winners.includes(p.seat),
    place:eligible(p)?1+result.players.filter(q=>eligible(q)&&(q.area>p.area||q.area===p.area&&q.kills>p.kills)).length:null,
    share:100*p.area/result.water,peakShare:100*p.peak/result.water,largestShare:100*p.largest/result.water}));
}
export function resultDuration(ticks:number){const seconds=Math.floor(ticks/30);return `${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,"0")}`;}
