"use client";
import {useContext,useEffect,useState,type ReactNode} from "react";
import type {Page,QueueRow,Target,RadioMetadata} from "./shared-playback";
import type {LocalQueueView} from "./queue-local";
import {MusicPanelSettingsContext} from "./music-panel-settings";
import {MusicSkinSurface,type SkinContext} from "./MusicSkinSurface.ru";
import {WinampPlayer,MusicTimeline,MusicGlyph,RadioArtwork} from "./WinampPlayer.ru";
import {WinampPlaylist} from "./WinampPlaylist.ru";
import {activeRow,activeTab,filterRows,tabKey,validTab,trackLabel,emptyFavorites,readFavorites,favoriteStorageKey,toggleFavorite,sortFavoriteRadios,type Favorites,type MusicTab,type Person} from "./winamp-model";
import {canTransport} from "./music-skins";
import styles from "./winamp.module.css";
export function WinampMusicPanel({radioMetadata,target,page,displayPage,staleCatalogue,continuityDisplay=false,open,people,skin,local,importZone,command,busy,notice,unlocked,unlock}:{radioMetadata?:RadioMetadata|null;target:Target;page:Page|null;displayPage:Page|null;staleCatalogue:boolean;continuityDisplay?:boolean;open:boolean;people:readonly Person[];skin:SkinContext;local?:LocalQueueView;importZone?:ReactNode;command:(action:string,payload?:object)=>void;busy:boolean;notice:string;unlocked:boolean;unlock:()=>void}){
 const settings=useContext(MusicPanelSettingsContext),safe=staleCatalogue?null:displayPage,selectionPage=safe??(continuityDisplay?displayPage:null),display=selectionPage?.state,source=display?.source,serverTab=validTab(activeTab(displayPage),people),serverKey=tabKey(serverTab);
 const [browse,setBrowse]=useState<{base:string;tab:MusicTab}|null>(null),[query,setQuery]=useState(""),[selected,setSelected]=useState("");
 const account=skin.account;
 const [saved,setSaved]=useState<{account:string;value:Favorites}>(()=>({account,value:emptyFavorites()}));
 const favorites=saved.account===account?saved.value:emptyFavorites();
 useEffect(()=>{let active=true;const load=()=>{try{const value=readFavorites(window.localStorage,account);if(active)setSaved({account,value});}catch{if(active)setSaved({account,value:emptyFavorites()});}};queueMicrotask(load);const sync=(event:StorageEvent)=>{if(event.key===favoriteStorageKey(account))load();};window.addEventListener("storage",sync);return()=>{active=false;window.removeEventListener("storage",sync);};},[account]);
 function star(kind:keyof Favorites,id:string){const value=toggleFavorite(favorites,kind,id);setSaved({account,value});try{window.localStorage.setItem(favoriteStorageKey(account),JSON.stringify(value));}catch{/* Optional local preference. */}}
 const tab=validTab(browse&&(browse.base===serverKey||browse.tab.kind==="favorites"&&serverTab.kind==="all")?browse.tab:serverTab,people),queue=safe?.queue,blocked=!page?.state.can_control||busy;
 const row=activeRow(selectionPage),track=row?.track??selectionPage?.playback_preview?.current.track;
 const stoppedBy=display?.desired==="stopped"&&safe?.stopped_by?people.find(p=>p.id===safe.stopped_by)?.nickname:undefined;
 const liveStation=page?.state.source.kind==="radio"&&page.state.desired==="playing"&&page.sources[page.state.source.source_id]?.mode==="live_radio"&&page.sources[page.state.source.source_id]?.available?page.sources[page.state.source.source_id]:undefined;
 const nowPlaying=liveStation&&radioMetadata?.supported&&radioMetadata.membership_id===target.proof.membership_id&&radioMetadata.source_id===liveStation.id&&radioMetadata.playback_epoch===page?.state.playback_epoch?radioMetadata:null;
 const stationName=liveStation?.name??liveStation?.id??"";
 const title=stoppedBy?`${stoppedBy} остановил воспроизведение музыки`:staleCatalogue&&!selectionPage?"Обновляем композицию…":source?.kind==="radio"?nowPlaying?.title??safe?.sources[source.source_id]?.name??(safe?.sources[source.source_id]?.mode==="recorded"?"Тестовая мелодия":"Радио"):source?.kind==="personal"?track?trackLabel(track.title,track.artist):"Локальная композиция":"Нет выбранной композиции";
 const owner=!stoppedBy&&source?.kind==="personal"?people.find(p=>p.id===source.publisher_id)?.nickname??"Участник":nowPlaying?.title?stationName:"";
 const duration=source?.kind==="personal"?track?.duration_ms??null:source?.kind==="radio"?safe?.sources[source.source_id]?.duration_ms??null:null;
 const live=source?.kind==="radio"&&safe?.sources[source.source_id]?.mode==="live_radio";
 const rows=filterRows(queue,tab,query,people,favorites.tracks),selectedRow=rows.find(r=>r.id===selected)??rows[0];
 const radioChoice=tab.kind==="radio"?Object.values(safe?.sources??{}).find(s=>s.id===selected&&s.mode==="live_radio"&&s.available)??sortFavoriteRadios(Object.values(safe?.sources??{}),favorites.radios).find(s=>s.mode==="live_radio"&&s.available):undefined;
 const different=tabKey(tab)!==serverKey||source?.kind==="none"||source?.kind==="radio"&&!live&&tab.kind!=="radio"&&!!selectedRow;
 const canStart=tab.kind==="radio"?!!radioChoice:!!selectedRow;
 function choose(next:MusicTab){setBrowse({base:serverKey,tab:next});setSelected("");setQuery("");}
 function playRow(r:QueueRow){if(blocked)return;setSelected(r.id);command(tab.kind==="owner"?"queue_select_owner":"queue_select",{id:r.id});}
 function playRadio(id:string){if(blocked)return;setSelected(id);command("radio_play",{source_id:id});}
 function play(){if(blocked)return;if(!different&&display?.desired==="playing"){command("pause");return;}if(different||!source){if(tab.kind==="radio"&&radioChoice)playRadio(radioChoice.id);else if(selectedRow)playRow(selectedRow);return;}command("play");}
 const hardware=settings?.skin&&settings.skin!=="universal"?settings.skin:null;
 const shownState=display?{...display,can_control:!blocked}:undefined;
 const canPlay=!blocked&&(different?canStart:canStart||canTransport(display?.desired==="playing"?"pause":"play",page?.state,false));
 return <div className={styles.panel} data-winamp="true" data-refreshing={!!displayPage&&(busy||!page)}>
  {hardware?<div className={styles.hardware}><MusicSkinSurface context={skin} current={shownState} title={title} artist={owner} duration={duration} busy={blocked} open={open} onAction={action=>action==="play"?play():command(action)} onSeek={ms=>command("seek",{position_ms:ms})} onShuffle={enabled=>command("shuffle",{enabled})} onRepeat={mode=>command("repeat",{mode})} live={live} canPlay={canPlay} renderTimeline={position=><MusicTimeline current={page?.state} duration={duration} live={live} blocked={blocked} position={position} command={command}/>} legacyExtras={!unlocked?<button type="button" onClick={unlock}>Включить локальный звук</button>:null} seekFallback={null} selectedSkin={hardware} hideAppearance>{(["previous","play","pause","stop","next"] as const).map(action=><button key={action} type="button" disabled={action==="play"?!canPlay:blocked||!canTransport(action,page?.state,false)} aria-label={({previous:"Предыдущая",play:"Играть",pause:"Пауза",stop:"Стоп",next:"Следующая"})[action]} title={action} onClick={()=>action==="play"?play():command(action)}><MusicGlyph name={action}/></button>)}<button type="button" disabled={blocked||source?.kind!=="personal"} aria-label="Случайный порядок" aria-pressed={!!display?.shuffle} onClick={()=>command("shuffle",{enabled:!display?.shuffle})}><MusicGlyph name="shuffle"/></button><button type="button" disabled={blocked||source?.kind!=="personal"} aria-label={display?.repeat==="one"?"Повтор композиции":display?.repeat==="all"?"Повтор списка":"Повтор выключен"} aria-pressed={display?.repeat!==undefined&&display.repeat!=="off"} onClick={()=>command("repeat",{mode:display?.repeat==="off"?"all":display?.repeat==="all"?"one":"off"})}><MusicGlyph name="repeat"/></button></MusicSkinSurface>{liveStation&&<div className={styles.radioStationStrip}><RadioArtwork url={nowPlaying?.artwork_url??null}/><span>{stationName}</span></div>}</div>:<WinampPlayer radioArtwork={liveStation?nowPlaying?.artwork_url??null:undefined} current={page?.state} display={display} title={title} artist={owner} duration={duration} live={live} received={skin.received} open={open} blocked={blocked} volume={skin.volume} muted={skin.muted} setVolume={skin.setVolume} setMuted={skin.setMuted} signal={skin.signal} command={command} onPlay={play} canStart={canStart} playSelection={different} unlocked={unlocked} unlock={unlock}/>}
  <div className={styles.playerTabs}><small role="status" title={notice}>{notice||(!page?"Обновляем состояние…":!page.state.can_control?"Управление ограничено":display?.readiness==="recovering"?"Восстанавливаем источник…":display?.readiness==="preparing"?"Подготовка композиции…":" ")}</small></div>
  <WinampPlaylist queue={queue} layoutQueue={displayPage?.queue} page={safe} tab={tab} setTab={choose} people={people} self={target.publisherId} blocked={blocked} stale={staleCatalogue} query={query} setQuery={setQuery} selected={selected} setSelected={setSelected} playRow={playRow} playRadio={playRadio} command={command} local={local} importZone={importZone} open={open} favorites={favorites} star={star}/>
 </div>;
}
