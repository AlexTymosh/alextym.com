import type {TableTheme} from "./preferans-ui/game-model.ru";
import type {SortMode} from "./preferans-ui/interaction-model";
import type {BackTheme} from "./preferans-ui/table-interaction";
export const materials=["pine","cloth","plastic","green","blue","glass","walnut","marble","leather"] as const;
export type Material=typeof materials[number];
export type Settings={theme:TableTheme|"room";roundTable:boolean;material:Material;transparency:number;tableTransparency:number;sort:SortMode;back:BackTheme};
export const defaults:Settings={theme:"room",roundTable:true,material:"pine",transparency:10,tableTransparency:0,sort:"grouped",back:"classic"};
function option<T extends string>(value:unknown,allowed:readonly T[],fallback:T):T{return typeof value==="string"&&allowed.some(x=>x===value)?value as T:fallback;}
function percent(value:unknown,fallback=0){return typeof value==="number"&&Number.isFinite(value)?Math.max(0,Math.min(90,Math.round(value/5)*5)):fallback;}
export function parseSettings(value:unknown):Settings {
  const data=value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};
  return {theme:option(data.theme,["room","felt","blue","wood"],"room"),roundTable:data.roundTable!==false,material:option(data.material,materials,"pine"),transparency:percent(data.transparency,10),tableTransparency:percent(data.tableTransparency),sort:option(data.sort,["grouped","grouped_asc","suit","suit_asc"],"grouped"),back:option(data.back,["classic","red-blue","green"],"classic")};
}
export function suitBreaks<T extends {suit:string}>(hand:readonly T[]):number{return hand.filter((card,i)=>i>0&&hand[i-1].suit!==card.suit).length;}
export function readSettings(key:string):Settings{try{return parseSettings(JSON.parse(localStorage.getItem(key)??"null"));}catch{return defaults;}}
export function storeSettings(key:string,value:Settings){try{localStorage.setItem(key,JSON.stringify(parseSettings(value)));}catch{/* optional local preference */}}
