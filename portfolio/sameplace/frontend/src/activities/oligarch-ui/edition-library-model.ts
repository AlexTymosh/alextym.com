/** Data-only draft editing helpers. The server is the validator and owner of history. */
export const MAX_PACKAGE_BYTES=128*1024;
export const LOCALES=["ru","uk","en"] as const;
export type Locale=typeof LOCALES[number];
export type Labels=Record<Locale,string>;
export type CellDraft={id:string;kind:string;group:string|null;price:number;build_cost:number;rents:number[];tax:number;deck:string|null};
export type CardDraft={id:string;effect:string;amount:number;final_amount:number;target:string|null;distance:number;collect_start:boolean;rent_multiplier:number;utility_roll:boolean;personalized:boolean};
export type Economy={id:string;version:number;schema_version:number;currency:string;initial_cash:number;salary:number;jail_fee:number;ordinary_stock:number;final_stock:number;cells:CellDraft[];decks:{id:string;cards:CardDraft[]}[]};
export type EditionDraft={schema_version:number;economy:Economy;titles:Labels;historical_period:string;cell_labels:Record<string,Labels>;card_labels:Record<string,Labels>;artwork:never[];content_hash?:string};
export type RevisionTarget={library_id:string;revision:number};
export type LibraryEntry=RevisionTarget&{title:string;edition_id:string;edition_version:number;content_hash:string};
export type LibraryList={editions:LibraryEntry[];max_editions:number;max_revisions:number};
export const bytes=(raw:string)=>new TextEncoder().encode(raw).length;
export function packageText(doc:EditionDraft):string {return JSON.stringify(doc);}
export function editDraft(doc:EditionDraft,change:(copy:EditionDraft)=>void):EditionDraft {
  const copy=structuredClone(doc);delete copy.content_hash;change(copy);return copy;
}
export function moveItem<T>(items:T[],index:number,offset:-1|1):boolean {
  const next=index+offset;if(!Number.isInteger(index)||index<0||index>=items.length||next<0||next>=items.length)return false;
  [items[index],items[next]]=[items[next],items[index]];return true;
}
export function savePayload(raw:string,target:RevisionTarget|null,requestId:string){
  return {request_id:requestId,package_json:raw,...(target?{library_id:target.library_id,expected_revision:target.revision}:{})};
}
export function saveFingerprint(raw:string,target:RevisionTarget|null):string {return JSON.stringify([raw,target?.library_id??null,target?.revision??null]);}
