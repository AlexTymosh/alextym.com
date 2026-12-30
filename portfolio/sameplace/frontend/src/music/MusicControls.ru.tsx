"use client";
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {newLibraryId} from "./library-files";
import {integer,parseCatalogue,parseRadioMetadata,radioMetadataSupported,type RadioMetadata,type Page,type Port,type Target,type Track,type Cassette} from "./shared-playback";
import {name} from "../decor/labels";
import {MusicSkinSurface,type SkinContext} from "./MusicSkinSurface.ru";
import {MusicPopover} from "./MusicPopover.ru";
import {SharedQueue} from "./SharedQueue.ru";
import {WinampMusicPanel} from "./WinampMusicPanel.ru";
import type {LocalQueueView} from "./queue-local";
import {MusicTrackList,MusicUpcoming} from "./MusicTrackList.ru";
import {trackRows,upcoming} from "./music-list-view";
import {canTransport,skinPreferenceKey} from "./music-skins";
const row={display:"flex",flexWrap:"wrap",gap:6,alignItems:"center"} as const;
const column={display:"grid",gap:6,minWidth:0} as const;
const format=(ms:number|null)=>ms===null?"—":`${Math.floor(ms/60000)}:${String(Math.floor(ms/1000)%60).padStart(2,"0")}`;
const desired={playing:"Играет",paused:"Пауза",stopped:"Остановлено"};
const readiness={idle:"",preparing:"Подготовка файла",ready:"",recovering:"Восстановление владельца (до 30 с)",failed:"Источник недоступен"};
export function MusicControls({target,page,port,open,people,refresh,skin,localQueue,onUserPlay,importZone,queueEnabled,displayPage,staleCatalogue=false,continuityDisplay=false,notice="",unlocked=false,unlock=()=>undefined}:{queueEnabled?:boolean;displayPage?:Page|null;staleCatalogue?:boolean;continuityDisplay?:boolean;notice?:string;unlocked?:boolean;unlock?:()=>void;importZone?:ReactNode;localQueue?:LocalQueueView;onUserPlay?:(action:string)=>void;target:Target;page:Page|null;port:Port;open:boolean;people:readonly {id:string;nickname:string;self:boolean}[];refresh:(revision?:number,continuity?:unknown)=>void;skin?:SkinContext}){
 const [publisherId,setPublisher]=useState(""),[cassetteId,setCassette]=useState(""),[offset,setOffset]=useState(0),[seek,setSeek]=useState("0"),[moderated,setModerated]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[reload,setReload]=useState(0);
 const [catalogue,setCatalogue]=useState<{key:string;tracks:Track[];cassettes:Cassette[];total:number}|null>(null);
 const active=useRef<AbortController|null>(null),alive=useRef(false);
 const current=page?.state,source=current?.source;
 const station=source?.kind==="radio"?page?.sources[source.source_id]:undefined;
 const metadataId=queueEnabled&&open&&current?.desired==="playing"&&station?.available&&station.mode==="live_radio"&&radioMetadataSupported(station.url)?station.id:"";
 const metadataEpoch=metadataId?current?.playback_epoch??"":"",metadataUrl=metadataId?station?.url??"":"";
 const {meeting_id,connection_id,membership_id}=target.proof;
 const metadataKey=metadataId?JSON.stringify([target.key,metadataEpoch,metadataId,metadataUrl]):"";
 const [radioInfo,setRadioInfo]=useState<{key:string;data:RadioMetadata}|null>(null);
 const radioMetadata=metadataKey&&radioInfo?.key===metadataKey?radioInfo.data:null;
 useEffect(()=>{
  if(!metadataKey)return;
  let disposed=false,scheduled:ReturnType<typeof setTimeout>|undefined,timeout:ReturnType<typeof setTimeout>|undefined,abort:AbortController|undefined;
  const clear=()=>{if(!disposed)setRadioInfo(old=>old?.key===metadataKey?null:old);};
  function poll(){
   if(disposed)return;
   const request=new AbortController();abort=request;
   timeout=setTimeout(()=>request.abort(),9000);
   void port(true,{meeting_id,connection_id,membership_id,op:"radio_metadata",playback_epoch:metadataEpoch,source_id:metadataId},request.signal).then(raw=>{
    if(disposed)return;if(request.signal.aborted){clear();scheduled=setTimeout(poll,90000);return;}
    const data=parseRadioMetadata(raw,membership_id,metadataEpoch,metadataId);
    if(!data){clear();scheduled=setTimeout(poll,90000);return;}
    setRadioInfo({key:metadataKey,data});
    if(data.supported)scheduled=setTimeout(poll,data.title||data.artwork_url?60000:90000);
   }).catch((cause:unknown)=>{
    if(disposed)return;clear();
    const status=cause&&typeof cause==="object"&&"status" in cause?cause.status:0;
    if(status!==422&&status!==404&&status!==401&&status!==403)scheduled=setTimeout(poll,status===429?120000:90000);
   }).finally(()=>clearTimeout(timeout));
  }
  // Remove information retained across a closed/reopened drawer before polling.
  queueMicrotask(()=>{if(!disposed){clear();poll();}});
  return()=>{disposed=true;abort?.abort();clearTimeout(timeout);clearTimeout(scheduled);};
 },[metadataKey,metadataId,metadataEpoch,meeting_id,connection_id,membership_id,port]);
 const publisher=queueEnabled||page?.queue?undefined:page?.publishers.find(p=>p.publisher_id===publisherId)??page?.publishers.find(p=>source?.kind==="personal"&&p.publisher_id===source.publisher_id)??page?.publishers[0];
 const publisherKey=publisher?`${publisher.publisher_id}:${publisher.generation}`:"";
 const pageOffset=publisher?Math.min(offset,Math.max(0,Math.floor((publisher.track_count-1)/50)*50)):0;
 const catalogueKey=publisherKey?`${publisherKey}:${pageOffset}`:"";
 const list= catalogueKey&&catalogue?.key===catalogueKey?catalogue:null;
 const selectedCassette=list?.cassettes.find(p=>p.id===cassetteId);
 const slice=list?{...list,offset:pageOffset}:null;
 const rows=slice?trackRows(slice,selectedCassette):[];
 const nickname=(id:string)=>people.find(p=>p.id===id)?.nickname??"Участник";
 useLayoutEffect(()=>{alive.current=true;return()=>{alive.current=false;active.current?.abort();active.current=null;};},[]);
 useEffect(()=>{if(!open||!publisher||!catalogueKey)return;const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),15000),proof=target.proof;
  const get=async(kind:"tracks"|"playlists",start:number)=>{const raw=await port(true,{...proof,op:"catalogue_page",publisher_id:publisher.publisher_id,generation:publisher.generation,kind,offset:start},abort.signal);const result=parseCatalogue(raw,publisher,kind,start);if(!result)throw Error("MUSIC_CATALOGUE_INVALID");return result;};
  void Promise.all([get("tracks",pageOffset),get("playlists",0)]).then(([t,p])=>{if(!abort.signal.aborted){setCatalogue({key:catalogueKey,tracks:t.items as Track[],cassettes:p.items as Cassette[],total:t.total});setError("");}}).catch(()=>{if(!abort.signal.aborted){setCatalogue(null);setError("Каталог изменился или недоступен. Обнови список.");}}).finally(()=>clearTimeout(timer));
  return()=>{abort.abort();clearTimeout(timer);};
 // Exact catalogue generation and offset, not page object identity, invalidate the reads.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[open,catalogueKey,port,reload]);
 async function write(fields:object,moderation=false){if(!current||!page||active.current||(!moderation&&!current.can_control&&!["queue_star","queue_unstar"].includes((fields as {action?:string}).action??""))||(moderation&&!page.can_moderate))return;
  const abort=new AbortController();active.current=abort;setBusy(true);setError("");const timer=setTimeout(()=>abort.abort(),15000);
  try{const metadata=queueEnabled&&["repeat","shuffle","queue_move","queue_play_next","queue_add","queue_remove","queue_restore","queue_star","queue_unstar"].includes((fields as {action?:string}).action??"");const body={...target.proof,request_id:newLibraryId(),revision:current.revision,...fields};let raw:unknown;try{raw=await port(false,{...body,...(metadata?{include_continuity:true}:{})},abort.signal);}catch(cause){if(!metadata||abort.signal.aborted||!cause||typeof cause!=="object"||!("status" in cause)||cause.status!==422||!("code" in cause)||cause.code!=="INVALID_REQUEST")throw cause;raw=await port(false,body,abort.signal); }
   if(!alive.current||abort.signal.aborted)return;const revision=(raw as {revision?:unknown}|null)?.revision;if(!integer(revision)||revision<=current.revision)throw Error("MUSIC_COMMAND_INVALID");refresh(revision,metadata?(raw as {continuity?:unknown}).continuity:undefined);
  }catch(cause){if(alive.current){setError(cause&&typeof cause==="object"&&"code" in cause&&cause.code==="MUSIC_QUEUE_DUPLICATE"?"Композиция уже есть в списке":cause&&typeof cause==="object"&&"code" in cause&&cause.code==="MUSIC_UNDO_EXPIRED"?"Время отмены удаления истекло.":"Команда не подтверждена. Состояние обновляется; повтори действие при необходимости.");refresh();}}
  finally{clearTimeout(timer);if(active.current===abort){active.current=null;if(alive.current)setBusy(false);}}
 }
 const command=(action:string,payload:object={})=>{if(["queue_select","queue_select_owner","radio_play","play","select"].includes(action))onUserPlay?.(action);void write({op:"command",action,payload});};
 useEffect(()=>{if(error!=="Композиция уже есть в списке")return;const timer=setTimeout(()=>setError(old=>old===error?"":old),3000);return()=>clearTimeout(timer);},[error]);
 const blocked=!current?.can_control||busy;
 const personal=source?.kind==="personal";
 const samePublisher=personal&&source.publisher_id===publisher?.publisher_id&&source.generation===publisher?.generation;
 const currentQueueId=page?.queue?.current_id;
 const activeTrack=page?.queue?.entries.find(r=>r.id===currentQueueId)?.track??page?.playback_preview?.current.track??(samePublisher?list?.tracks.find(t=>t.id===source.track_id):undefined);
 const activeIndex=samePublisher&&source.playlist_id===(selectedCassette?.id??null)?source.entry_index:null;
 const preview=page?.playback_preview?{kind:"ready" as const,rows:page.playback_preview.next}:page?.playback_preview===null?null:current&&samePublisher&&slice?upcoming(current,slice):null;
 const activePublisher=personal?page?.publishers.find(p=>p.publisher_id===source.publisher_id&&p.generation===source.generation):undefined;
 const activeTitle=activeTrack?.title;
 const trackTitle=source?.kind==="radio"?(page?.sources[source.source_id]?.name??name(source.source_id)):personal?(page?.queue?(activeTitle??"Локальная композиция"):`${nickname(source.publisher_id)} · ${activeTitle??"Локальная композиция"}`):"Нет источника";
 const duration=personal?activeTrack?.duration_ms??null:source?.kind==="radio"?page?.sources[source.source_id]?.duration_ms??null:null;
 const transport=<div style={row}>{([['previous','Предыдущая','◀◀'],['play','Играть','▶'],['pause','Пауза','Ⅱ'],['stop','Стоп','■'],['next','Следующая','▶▶']] as const).map(([action,title,symbol])=><button key={action} type="button" data-music-action={action} title={title} aria-label={title} disabled={!canTransport(action,current,busy)} onClick={()=>command(action)}>{skin&&<span data-music-symbol="true" aria-hidden="true">{symbol}</span>}<span data-music-title="true">{title}</span></button>)}</div>;
 const seekMs=Math.round(Number(seek)*1000),seekable=personal||source?.kind==="radio"&&page?.sources[source.source_id]?.mode==="recorded";
 const live=source?.kind==="radio"&&page?.sources[source.source_id]?.mode==="live_radio";
 const seekFallback=<div style={row}><label>Позиция (сек) <input aria-label="Позиция (сек)" type="number" min="0" max="3600" step="1" value={seek} disabled={blocked||!seekable} onChange={e=>setSeek(e.target.value)}/></label><button type="button" disabled={blocked||!seekable||!integer(seekMs,3600000)} onClick={()=>command("seek",{position_ms:seekMs})}>Перейти</button></div>;
 const legacyExtras=<>{seekFallback}<label><input type="checkbox" checked={current?.shuffle??false} disabled={blocked||!personal} onChange={e=>command("shuffle",{enabled:e.target.checked})}/>Случайный порядок</label><label>Повтор <select aria-label="Повтор" disabled={blocked||!personal} value={current?.repeat??"off"} onChange={e=>command("repeat",{mode:e.target.value})}><option value="off">Нет</option><option value="one">Одна композиция</option><option value="all">Вся кассета</option></select></label></>;
 if(queueEnabled&&skin)return <WinampMusicPanel radioMetadata={radioMetadata} target={target} page={page} displayPage={displayPage??page} staleCatalogue={staleCatalogue} continuityDisplay={continuityDisplay} open={open} people={people} skin={skin} local={localQueue} importZone={importZone} command={command} busy={busy} notice={error||notice} unlocked={unlocked} unlock={unlock}/>;
 return <div style={column} data-shared-music-controls="true">
  {skin&&<MusicSkinSurface key={skinPreferenceKey(skin.account,skin.template)} context={skin} current={current} title={trackTitle} artist={page?.queue&&personal?`${nickname(source.publisher_id)}${activeTrack?.artist?` · ${activeTrack.artist}`:""}`:activeTrack?.artist??""} duration={duration} busy={busy} open={open} onAction={command} onSeek={ms=>{if(seekable&&integer(ms,3600000))command("seek",{position_ms:ms});}} onShuffle={enabled=>command("shuffle",{enabled})} onRepeat={mode=>command("repeat",{mode})} live={live} legacyExtras={legacyExtras} seekFallback={seekFallback}>{transport}</MusicSkinSurface>}
  {current?<>{!skin&&<><strong>{trackTitle} — {desired[current.desired]}</strong><small>{readiness[current.readiness]} · {format(current.position_ms)}</small></>}{!current.can_control&&<small>Управление ограничено модератором. Локальный звук доступен.</small>}</>:!skin&&<p>Ожидаем подтверждение сервера.</p>}
  {error&&<p role="alert">{error}</p>}
  {(page?.queue||localQueue)&&<SharedQueue queue={page?.queue??{current_id:null,entries:[]}} local={localQueue} self={target.publisherId} blocked={blocked} nickname={nickname} command={command}/>}
  {importZone}
  {page&&<><fieldset data-music-source-picker="true" data-queue-radio={!!page.queue}>{!page.queue&&<legend>Источники музыки</legend>}<details open={!page.queue}><summary>Радиостанции</summary><label>Радиостанция <select aria-label="Радиостанция" value={source?.kind==="radio"?source.source_id:""} disabled={blocked} onChange={e=>{if(e.target.value)command("select",{source:{kind:"radio",source_id:e.target.value}});}}><option value="">Выбрать радио</option>{Object.values(page.sources).map(s=><option key={s.id} value={s.id} disabled={!s.available}>{s.name??name(s.id)}{s.available?"":" — недоступно"}</option>)}</select></label>
  {!Object.values(page.sources).some(s=>s.mode==="live_radio"&&s.available)&&<small role="status">Прямые радиостанции пока недоступны. Тестовые мелодии не являются эфиром радио.</small>}</details>
  {!page.queue&&<label>Владелец музыки <select aria-label="Владелец музыки" value={publisher?.publisher_id??""} onChange={e=>{setPublisher(e.target.value);setCassette("");setOffset(0);}}><option value="" disabled>Нет доступных владельцев</option>{page.publishers.map(p=><option key={p.publisher_id} value={p.publisher_id}>{nickname(p.publisher_id)} ({p.track_count})</option>)}</select></label>}
  {publisher&&<><label>Кассета <select aria-label="Кассета" value={selectedCassette?.id??""} disabled={!list} onChange={e=>{setCassette(e.target.value);}}><option value="">Все композиции</option>{list?.cassettes.map(p=><option key={p.id} value={p.id}>{p.title} ({p.track_ids.length})</option>)}</select></label>
   <div style={row}><strong>Композиции</strong>{activePublisher&&personal&&<button type="button" onClick={()=>{setPublisher(source.publisher_id);setCassette(source.playlist_id??"");setOffset(source.playlist_id===null?Math.floor(source.entry_index/50)*50:0);}}>Текущий список</button>}</div>
   {list?<MusicTrackList rows={rows} activeIndex={activeIndex} blocked={blocked} onSelect={id=>command("select",{source:{kind:"personal",publisher_id:publisher.publisher_id,generation:publisher.generation,playlist_id:selectedCassette?.id??null,track_id:id}})}/>:<small role="status">Ожидаем каталог…</small>}
   <div style={row}><button type="button" disabled={pageOffset===0} onClick={()=>{setOffset(v=>Math.max(0,v-50));}}>Назад</button><span>{pageOffset+1}–{Math.min(pageOffset+50,publisher.track_count)} / {publisher.track_count}</span><button type="button" disabled={pageOffset+50>=publisher.track_count} onClick={()=>{setOffset(v=>v+50);}}>Далее</button><button type="button" onClick={()=>setReload(v=>v+1)}>Обновить каталог</button></div>
   {selectedCassette&&<small>Позиции кассеты показаны для загруженной страницы каталога; остальные песни доступны на следующих страницах.</small>}</>}</fieldset>
  {current&&!page?.queue&&<MusicUpcoming state={current} preview={preview}/>}
  {!skin&&transport}
  {!skin&&legacyExtras}
  {page.can_moderate&&<MusicPopover label="Права управления музыкой" enabled={open} scopeKey={target.key}><div style={column}><small>Ограничение влияет только на управление общим плеером, не на прослушивание.</small><label>Управление участником <select aria-label="Управление участником" value={moderated} onChange={e=>setModerated(e.target.value)}><option value="">Выбрать участника</option>{people.filter(p=>!p.self).map(p=><option key={p.id} value={p.id}>{p.nickname}</option>)}</select></label><div style={row}><button type="button" disabled={busy||!people.some(p=>!p.self&&p.id===moderated)} onClick={()=>void write({op:"moderate",target:moderated,denied:true},true)}>Ограничить</button><button type="button" disabled={busy||!people.some(p=>!p.self&&p.id===moderated)} onClick={()=>void write({op:"moderate",target:moderated,denied:false},true)}>Разрешить</button></div></div></MusicPopover>}</>}
 </div>;
}
