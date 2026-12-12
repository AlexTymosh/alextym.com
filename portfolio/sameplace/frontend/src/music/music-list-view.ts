import type {Cassette,State,Track} from "./shared-playback";

export type CatalogueSlice={tracks:readonly Track[];cassettes:readonly Cassette[];offset:number;total:number};
export type TrackRow={index:number;track:Track;selectable:boolean};
export type Upcoming={kind:"unavailable"|"shuffle"|"ready";rows:{index:number;track:Track|null}[]};

/** The server selects the first occurrence of a track ID in a cassette.
 * Preserve repeated positions, but never pretend a later duplicate is selectable. */
export function trackRows(list:CatalogueSlice,cassette:Cassette|undefined):TrackRow[]{
 if(!cassette)return list.tracks.map((track,index)=>({index:list.offset+index,track,selectable:true}));
 const byId=new Map(list.tracks.map(track=>[track.id,track]));
 const seen=new Set<string>();
 return cassette.track_ids.flatMap((id,index)=>{const selectable=!seen.has(id);seen.add(id);const track=byId.get(id);return track?[{index,track,selectable}]:[];});
}

/** Bounded preview of automatic advancement, not a second playback queue.
 * Call only for the active publisher/generation. The server owns shuffled order;
 * unpaged metadata stays unknown, never guessed from a different collection. */
export function upcoming(state:State,list:CatalogueSlice):Upcoming{
 const source=state.source;
 const unavailable:Upcoming={kind:"unavailable",rows:[]};
 if(source.kind!=="personal"||state.readiness==="recovering")return unavailable;
 const cassette=source.playlist_id===null?undefined:list.cassettes.find(c=>c.id===source.playlist_id);
 if(source.playlist_id!==null&&!cassette)return unavailable;
 const count=cassette?.track_ids.length??list.total;
 const at=(index:number)=>cassette?list.tracks.find(t=>t.id===cassette.track_ids[index])??null:list.tracks[index-list.offset]??null;
 if(source.entry_index<0||source.entry_index>=count)return unavailable;
 const current=at(source.entry_index);
 if((cassette&&cassette.track_ids[source.entry_index]!==source.track_id)||(current&&current.id!==source.track_id))return unavailable;
 if(state.repeat==="one")return {kind:"ready",rows:[{index:source.entry_index,track:current}]};
 if(state.shuffle)return {kind:"shuffle",rows:[]};
 const limit=Math.min(5,state.repeat==="all"?count:count-source.entry_index-1);
 const rows=Array.from({length:limit},(_,i)=>{const index=(source.entry_index+i+1)%count;return {index,track:at(index)};});
 return {kind:"ready",rows};
}
