/** Reviewed, immutable data only. Same exact ID/version/digest as the server. */
import {ZAPORIZHZHIA} from "./zaporizhzhia.generated";
import {REVIEWED} from "./reviewed.generated";
import type {Kind} from "./board-model";

export type CityLocale = "ru"|"uk"|"en";
type Labels = Readonly<Record<CityLocale,string>>;
export type City = {
  readonly schema_version:number;readonly edition_id:string;readonly edition_version:number;
  readonly economic_digest:string;readonly content_hash:string;readonly status:string;
  readonly historical_period:string;readonly default_locale:CityLocale;readonly titles:Labels;
  readonly cells:readonly {readonly id:string;readonly kind:Kind;readonly labels:Labels}[];
  readonly cards:readonly {readonly id:string;readonly labels:Labels}[];
  readonly artwork:readonly unknown[];
};
export type EditionEntry = {readonly city:City;readonly currency:string;readonly initial_cash:number;readonly salary:number;readonly jail_fee:number};
export const EDITIONS:readonly EditionEntry[] = Object.freeze([
  {city:ZAPORIZHZHIA,currency:"UAH",initial_cash:1500,salary:200,jail_fee:50},
  ...REVIEWED,
]);
export function findEdition(id:unknown,version:unknown,digest:unknown):EditionEntry|undefined {
  return EDITIONS.find(({city})=>city.edition_id===id&&city.edition_version===version&&city.economic_digest===digest);
}
