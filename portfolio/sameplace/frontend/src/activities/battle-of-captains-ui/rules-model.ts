import type {JsonValue} from "../wire.generated";
export const DIFFICULTIES=["Easy","Normal","Hard"] as const;
export type Difficulty=typeof DIFFICULTIES[number];
export type CaptainsRules={duration:number;early_percent:number|null;mode:"aggressive"|"guest";lives:number|null;speed:number;bots:Difficulty[]};
export const defaults=():CaptainsRules=>({duration:120,early_percent:50,mode:"aggressive",lives:null,speed:82,bots:[]});
/** Mirrors tropical() for the preflight threshold check; the server owns the mask. */
export function waterCells(slots:number){
  const size=Math.max(24,2*Math.floor(Math.sqrt(180*slots)));
  const w=slots>=7?size:Math.floor(size*13/10),h=slots>=7?size:Math.floor(size*4/5);
  let water=w*h-9;
  const shoulder=Math.floor((h+1)/3);
  for(let y=0;y<h;y++){
    if(slots===3||slots===6)water-=2*Math.floor(w*Math.abs(2*y+1-h)/(4*h));
    if(slots===5)water-=2*Math.floor(y<shoulder?w*(2*(shoulder-y)-1)/(4*shoulder):w*(2*(y-shoulder)+1)/(10*(h-shoulder)));
  }
  return water;
}
const keys=Object.keys(defaults());
function integer(value:unknown,min:number,max:number):value is number{return typeof value==="number"&&Number.isSafeInteger(value)&&value>=min&&value<=max;}
export function maxBots(humans:number){return integer(humans,1,8)?8-humans:0;}
export function readRules(value:unknown,humans:number):CaptainsRules|null{
  if(!integer(humans,1,8)||!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))return null;
  const v={...defaults(),...value} as CaptainsRules;
  if(!integer(v.duration,30,900)||!(v.early_percent===null||integer(v.early_percent,1,99))||!(v.mode==="aggressive"||v.mode==="guest")||!(v.lives===null||integer(v.lives,1,10))||!integer(v.speed,32,256)||!Array.isArray(v.bots)||v.bots.length>maxBots(humans)||!v.bots.every(b=>DIFFICULTIES.includes(b)))return null;
  const slots=humans+v.bots.length,water=waterCells(slots);
  if(v.early_percent!==null&&100*(water-4*(slots-1))<=v.early_percent*water)return null;
  return {...v,bots:[...v.bots]};
}
export function parseRules(raw:string,humans:number):CaptainsRules|null{try{return readRules(JSON.parse(raw),humans);}catch{return null;}}
export function resizeRules(raw:string,humans:number):string{
  // Preserve all other rules and bot difficulty order. Invalid source is not silently rewritten.
  try{const value:unknown=JSON.parse(raw);if(!value||typeof value!=="object"||Array.isArray(value))return raw;
    const bots=(value as {bots?:unknown}).bots;
    if(!Array.isArray(bots)||bots.length<=maxBots(humans))return raw;
    if(!bots.every(b=>DIFFICULTIES.includes(b)))return raw;
    return JSON.stringify({...value,bots:bots.slice(0,maxBots(humans))});
  }catch{return raw;}
}
export function validateRules(config:Record<string,JsonValue>,humans:number):string|null{return readRules(config,humans)?null:"\u041f\u0440\u043e\u0432\u0435\u0440\u044c\u0442\u0435 \u043d\u0430\u0441\u0442\u0440\u043e\u0439\u043a\u0438 \u043f\u0430\u0440\u0442\u0438\u0438.";}
