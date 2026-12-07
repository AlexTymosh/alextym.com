export type IndexedContact={public_id:string;display_name:string;nickname:string;status:string};
const alphabet=new Intl.Collator("ru",{sensitivity:"base",numeric:true});
export function contactName(person:IndexedContact):string{return person.display_name.trim()||person.nickname.trim()||person.public_id;}
/** Order the entire authorized snapshot, not the current search page or presence. */
export function orderedContacts<T extends IndexedContact>(items:readonly T[]):T[]{
 const seen=new Set<string>();
 return items.filter(person=>{if(person.status!=="accepted"||seen.has(person.public_id))return false;seen.add(person.public_id);return true;}).sort((a,b)=>alphabet.compare(contactName(a),contactName(b))||a.public_id.localeCompare(b.public_id));
}
export function contactRank(items:readonly IndexedContact[],id:string):number|null{
 const index=items.findIndex(person=>person.public_id===id);return index<0?null:index+1;
}
