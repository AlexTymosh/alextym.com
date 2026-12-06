/** Catalogue selectors operate only on the server-authorized room snapshot. */
export const filters = ["all", "favourites", "active", "recent", "own", "accessible"] as const;
export type RoomFilter = typeof filters[number];
export type CatalogueFilter = RoomFilter | "places" | "group";
export const sorts = ["activity", "name", "recent", "favourites", "capacity"] as const;
export type RoomSort = typeof sorts[number];
export type RoomView = "grid" | "list";
export type LibraryPreferences = {sort: RoomSort; view: RoomView};
export const defaultLibraryPreferences:LibraryPreferences = {sort:"activity",view:"grid"};
export function normalizeLibraryPreferences(value:unknown):LibraryPreferences {
  const item=value && typeof value==="object" ? value as Partial<LibraryPreferences> : {};
  return {sort:sorts.some(sort=>sort===item.sort)?item.sort!:"activity",view:item.view==="list"?"list":"grid"};
}
export type CatalogueRoom = {id:string;name:string;status:"active"|"archived";is_owner:boolean;capacity:number;interior?:string;people?:readonly unknown[]};
export function normalizeSearch(value:string):string {
  return value.normalize("NFKC").toLocaleLowerCase("ru").replace(/\u0451/g,"\u0435").trim();
}
const collator=new Intl.Collator("ru",{sensitivity:"base",numeric:true});
export function selectRooms<T extends CatalogueRoom>(rooms:readonly T[],options:{filter:RoomFilter;query:string;sort:RoomSort;favourites:readonly string[];recent:readonly string[];interiorLabel:(room:T)=>string;searchLabel?:(room:T)=>string}):T[]{
  const {filter,sort,favourites,recent,interiorLabel}=options;
  const fav=new Set(favourites), recentIndex=new Map(recent.map((id,index)=>[id,index] as const));
  const rank=(r:T)=>recentIndex.get(r.id)??Number.MAX_SAFE_INTEGER;
  const favourite=(a:T,b:T)=>Number(fav.has(b.id))-Number(fav.has(a.id));
  const presence=(a:T,b:T)=>(b.people?.length??0)-(a.people?.length??0);
  const query=normalizeSearch(options.query);
  return rooms.filter(r=>r.status==="active"&&(
    filter==="all"||filter==="favourites"&&fav.has(r.id)||filter==="active"&&(r.people?.length??0)>0||
    filter==="recent"&&recentIndex.has(r.id)||filter==="own"&&r.is_owner||filter==="accessible"&&!r.is_owner
  )&&(!query||normalizeSearch(`${r.name} ${interiorLabel(r)} ${options.searchLabel?.(r)??""}`).includes(query))).sort((a,b)=>{
    const byName=collator.compare(a.name,b.name)||(a.id<b.id?-1:a.id>b.id?1:0);
    if(sort==="name")return byName;
    if(sort==="recent"||filter==="recent"&&sort==="activity")return rank(a)-rank(b)||byName;
    if(sort==="capacity")return b.capacity-a.capacity||byName;
    if(sort==="favourites")return favourite(a,b)||byName;
    return presence(a,b)||favourite(a,b)||byName;
  });
}
export function visiblePresence(room:CatalogueRoom):number|null{return Array.isArray(room.people)?room.people.length:null;}
