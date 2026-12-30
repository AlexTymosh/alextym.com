/** Pure publication planning. No I/O, consent grants, paths, file bytes or handles. */
export type CandidateTrack={id:string;title:string;artist:string;durationMs:number|null};
export type CandidatePlaylist={id:string;title:string;trackIds:string[]};
export type Track={id:string;title:string;artist:string;duration_ms:number|null};
export type Playlist={id:string;title:string;track_ids:string[]};
export type Batch={index:number;kind:"tracks";items:Track[]}|{index:number;kind:"playlists";items:Playlist[]};
export type Projection={tracks:Track[];playlists:Playlist[];batches:Batch[];limited:boolean};
export const MAX_PUBLICATION_BATCHES=20;
const MAX_DOCUMENT=256*1024-512, MAX_BATCH=32*1024;
const bytes=(value:unknown)=>new TextEncoder().encode(JSON.stringify(value)).length;
const opaque=(x:unknown):x is string=>typeof x==="string"&&/^[a-f0-9]{32}$/.test(x);
const label=(x:unknown,max:number,empty=false):x is string=>typeof x==="string"&&x.length<=max&&(empty||!!x.trim())&&!/^[a-z]:[\\/]|^[/\\]|^(?:file:|blob:|https?:)/i.test(x.trim())&&!/[\u0000-\u001f\u007f-\u009f]|[\ud800-\udbff](?![\udc00-\udfff])|(?:^|[^\ud800-\udbff])[\udc00-\udfff]/.test(x);
const duration=(x:unknown):x is number|null=>x===null||typeof x==="number"&&Number.isSafeInteger(x)&&x>=0&&x<=3600000;
export function plan(consent:boolean,tracks:readonly CandidateTrack[],playlists:readonly CandidatePlaylist[],available:ReadonlySet<string>):Projection|null{
 if(consent!==true)return null;
 const result:Projection={tracks:[],playlists:[],batches:[],limited:false};
 const document={tracks:result.tracks,playlists:result.playlists};
 const ids=new Set<string>(),playlistIds=new Set<string>();
 let size=bytes(document);
 for(const t of tracks){
  if(!available.has(t.id)){result.limited=true;continue;}
  if(!opaque(t.id)||ids.has(t.id)||!label(t.title,256)||!label(t.artist,128,true)||!duration(t.durationMs)){result.limited=true;continue;}
  const item={id:t.id,title:t.title,artist:t.artist,duration_ms:t.durationMs};
  const added=bytes(item)+(result.tracks.length?1:0);
  if(result.tracks.length===500||size+added>MAX_DOCUMENT){result.limited=true;continue;}
  ids.add(t.id);result.tracks.push(item);size+=added;
 }
 for(const p of playlists){
  if(!opaque(p.id)||playlistIds.has(p.id)||!label(p.title,256)||!Array.isArray(p.trackIds)){result.limited=true;continue;}
  const known=p.trackIds.filter(t=>ids.has(t));
  if(known.length!==p.trackIds.length||known.length>500)result.limited=true;
  const item={id:p.id,title:p.title,track_ids:known.slice(0,500)};
  if(!item.track_ids.length)continue;
  const added=bytes(item)+(result.playlists.length?1:0);
  if(result.playlists.length===20||size+added>MAX_DOCUMENT){result.limited=true;continue;}
  playlistIds.add(p.id);result.playlists.push(item);size+=added;
 }
 const add=(kind:Batch["kind"],items:Track[]|Playlist[])=>{
  let pending: (Track|Playlist)[]=[];
  const fits=(v:(Track|Playlist)[])=>v.length<=50&&bytes({generation:"0".repeat(32),index:result.batches.length,kind,items:v})<=MAX_BATCH;
  const flush=()=>{if(!pending.length)return;result.batches.push({index:result.batches.length,kind,items:pending} as Batch);pending=[];};
  for(const item of items){if(!fits([...pending,item]))flush();if(!fits([item]))throw Error("MUSIC_CATALOGUE_LIMIT");pending.push(item);}flush();
 };
 add("tracks",result.tracks);add("playlists",result.playlists);
 // Bound each transaction and leave publication-lane capacity for consent and fresh membership.
 if(result.batches.length>MAX_PUBLICATION_BATCHES){
  result.batches=result.batches.slice(0,MAX_PUBLICATION_BATCHES);result.limited=true;
  result.tracks=[];result.playlists=[];
  for(const batch of result.batches){if(batch.kind==="tracks")result.tracks.push(...batch.items);else result.playlists.push(...batch.items);}
 }
 if(bytes({tracks:result.tracks,playlists:result.playlists})>MAX_DOCUMENT)throw Error("MUSIC_CATALOGUE_LIMIT");
 return result;
}
