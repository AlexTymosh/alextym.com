/** Strict setup contract. The host validates the same frozen configuration again. */
import {EDITIONS,findEdition,type EditionEntry} from "./edition-catalog";

export type OligarchConfig = {
  edition_id:string;
  edition_version:number;
  edition_digest:string;
  multiplier:number;
  full_group_with_mortgage:boolean;
  count_mortgaged_network:boolean;
  auction_ms:number;
  express_ms:number|null;
};
export function defaultConfig(entry:EditionEntry=EDITIONS[0]):OligarchConfig {
  return {
    edition_id:entry.city.edition_id,
    edition_version:entry.city.edition_version,
    edition_digest:entry.city.economic_digest,
    multiplier:100,
    full_group_with_mortgage:true,
    count_mortgaged_network:true,
    auction_ms:15000,
    express_ms:null,
  };
}
export const EXPRESS_DEFAULT_MS=1800000;
const keys=Object.keys(defaultConfig());
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v);
const integer=(v:unknown,min:number,max:number)=>finite(v)&&Number.isSafeInteger(v)&&v>=min&&v<=max;

/** Keep an out-of-range numeric draft editable, but never coerce a saved invalid config. */
export function readConfig(value:unknown):OligarchConfig|null {
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  const v=value as Record<string,unknown>;
  if(Object.keys(v).length!==keys.length||!keys.every(k=>Object.prototype.hasOwnProperty.call(v,k)))return null;
  const entry=findEdition(v.edition_id,v.edition_version,v.edition_digest);
  if(!entry||!finite(v.multiplier)||typeof v.full_group_with_mortgage!=="boolean"||typeof v.count_mortgaged_network!=="boolean"||
     !finite(v.auction_ms)||!(v.express_ms===null||finite(v.express_ms)))return null;
  const d=defaultConfig(entry);
  return {edition_id:d.edition_id,edition_version:d.edition_version,edition_digest:d.edition_digest,
    multiplier:v.multiplier,full_group_with_mortgage:v.full_group_with_mortgage,count_mortgaged_network:v.count_mortgaged_network,
    auction_ms:v.auction_ms,express_ms:v.express_ms};
}
export function readDraft(raw:string):OligarchConfig|null {
  if(typeof raw!=="string"||raw.length>8192)return null;
  try{return readConfig(JSON.parse(raw));}catch{return null;}
}
export function validRules(value:unknown,count:number):boolean {
  const c=readConfig(value);
  return !!c&&integer(count,2,6)&&integer(c.multiplier,1,1000)&&integer(c.auction_ms,1000,120000)&&
    (c.express_ms===null||integer(c.express_ms,1000,86400000));
}
