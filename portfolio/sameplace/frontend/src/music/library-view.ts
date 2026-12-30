import {LIBRARY_LIMITS,type LibraryRecord,type LocalPlaylist} from "./library-model";
export const LIBRARY_PAGE_SIZE=25;
export function libraryPage(record:LibraryRecord,playlistId:string,query:string,page:number){
 const playlist=record.playlists.find(p=>p.id===playlistId),ids=playlist?new Set(playlist.trackIds):null;
 const q=query.trim().toLocaleLowerCase();
 const all=record.tracks.filter(t=>(!ids||ids.has(t.id))&&(!q||`${t.title} ${t.artist}`.toLocaleLowerCase().includes(q)));
 const pages=Math.max(1,Math.ceil(all.length/LIBRARY_PAGE_SIZE)),index=Math.min(Math.max(0,Number.isSafeInteger(page)?page:0),pages-1);
 return {tracks:all.slice(index*LIBRARY_PAGE_SIZE,(index+1)*LIBRARY_PAGE_SIZE),index,pages,total:all.length};
}
export function playlistChange(playlist:LocalPlaylist,index:number,action:"up"|"down"|"remove"):LocalPlaylist{
 if(!Number.isSafeInteger(index)||index<0||index>=playlist.trackIds.length)throw new Error("MUSIC_LIBRARY_INVALID");
 const trackIds=playlist.trackIds.slice();if(action==="remove")trackIds.splice(index,1);else{const target=index+(action==="up"?-1:1);if(target<0||target>=trackIds.length)throw new Error("MUSIC_LIBRARY_INVALID");[trackIds[index],trackIds[target]]=[trackIds[target],trackIds[index]];}return {...playlist,trackIds};
}
export function appendPlaylist(playlist:LocalPlaylist,id:string):LocalPlaylist{
 if(playlist.trackIds.length>=LIBRARY_LIMITS.entries)throw new Error("MUSIC_LIBRARY_INVALID");return {...playlist,trackIds:[...playlist.trackIds,id]};
}
/** Only metadata preview, not a publishable catalogue or network payload. */
export function consentPreview(record:LibraryRecord){return {tracks:record.tracks.map(({title,artist,durationMs})=>({title,artist,durationMs})),playlists:record.playlists.map(({title,trackIds})=>({title,count:trackIds.length}))};}
