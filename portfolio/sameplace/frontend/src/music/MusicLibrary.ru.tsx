"use client";
import {useEffect,useLayoutEffect,useRef,useState,type FormEvent,type ChangeEvent,type DragEvent,type KeyboardEvent,type ReactNode} from "react";
import {LIBRARY_LIMITS,type LibraryCommand,type LibraryRecord,type LocalTrack,type MissingPolicy} from "./library-model";
import {openPersonalLibrary,type PersonalLibrary} from "./library-store";
import {AUDIO_ACCEPT,LibraryFiles,captureDrop,pickSources,supportsPicker,missingAction,removalUndo,newLibraryId,type FileState,type UndoReference} from "./library-files";
import {appendPlaylist,consentPreview,libraryPage,playlistChange} from "./library-view";
import {AutomaticPublication,type PublicationStatus,type PublicationTarget,type PublicationTransport} from "./publication-runtime";
import type {FileAccess} from "./shared-playback";
import {LocalQueueActionsContext,type LocalQueueView} from "./queue-local";

const labels:Record<FileState,string>={ready:"Доступен",permission:"Нужно разрешение", "missing-unconfirmed":"Файл или диск недоступен",relink:"Нужно заново выбрать файл",unsupported:"Формат не поддерживается",unreadable:"Не удалось прочитать аудио"};
const failure=(error:unknown)=>error instanceof Error&&error.message==="MUSIC_LIBRARY_CONFLICT"?"Библиотека изменена в другой вкладке. Данные обновлены; повтори действие.":"Операция не завершена. Обнови библиотеку и проверь доступ к файлам.";
type Session={store:PersonalLibrary;files:LibraryFiles;publisher?:AutomaticPublication<LocalTrack>;channel:BroadcastChannel|null;active:boolean;busy:boolean;importing:boolean};
const publicationLabels:Record<PublicationStatus,string>={inactive:"Ожидаем доступ к медиа в текущей локации",checking:"Проверяем доступность и согласие",publishing:"Публикуем каталог",published:"Каталог опубликован",limited:"Каталог опубликован частично: доступность или лимиты",off:"Общая публикация отключена",waiting:"Публикация отложена",error:"Публикация не подтверждена",withdrawal_pending:"Отзыв согласия не подтверждён сервером"};
const column={display:"grid",gap:8,minWidth:0} as const;
const row={display:"flex",gap:6,flexWrap:"wrap",alignItems:"center"} as const;
type LibraryIconName="relink"|"trash"|"more"|"file"|"folder"|"refresh";
function LibraryIcon({name}:{name:LibraryIconName}){
 const paths:Record<LibraryIconName,string>={relink:"M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2m3 5a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l2-2",trash:"M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5",more:"M4 12h1m6 0h2m6 0h1",file:"M6 3h8l4 4v14H6zM14 3v5h4M10 16v-4l4-1v4m-4 1c0 1-2 1-2 0s2-1 2 0m4-1c0 1-2 1-2 0s2-1 2 0",folder:"M3 6h7l2 2h9v12H3z",refresh:"M20 11a8 8 0 1 0-2 6M20 4v7h-7"};
 return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}
/** Account-bound editor and publication share one file-access lifetime. */
export function MusicLibraryPanel({account,publication,registerPlaybackAccess,invalidatePlayback,renderLayout,activePlaylist,queueScope,joinMedia}:{account:string;queueScope?:string;joinMedia?:()=>void;renderLayout?:(settings:ReactNode,importZone:ReactNode,local?:LocalQueueView)=>ReactNode;activePlaylist?:string|null;publication?:{target:PublicationTarget|null;send:PublicationTransport};registerPlaybackAccess?:(access:FileAccess)=>()=>void;invalidatePlayback?:()=>void}){
 const [expanded,setExpanded]=useState(!!renderLayout),[activated,setActivated]=useState(!!renderLayout),[record,setRecord]=useState<LibraryRecord|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState(""),[statuses,setStatuses]=useState<Record<string,FileState>>({});
 const [query,setQuery]=useState(""),[page,setPage]=useState(0),[playlistId,setPlaylistId]=useState(""),[playlistName,setPlaylistName]=useState(""),[entryPage,setEntryPage]=useState(0),[preview,setPreview]=useState(false),[previewPage,setPreviewPage]=useState(0),[edit,setEdit]=useState<{id:string;title:string;artist:string;revision:number}|null>(null),[undo,setUndo]=useState<(UndoReference&{expiresAt:number})|null>(null);
 const [undoClock,setUndoClock]=useState(0);
 const [publicationStatus,setPublicationStatus]=useState<PublicationStatus>("inactive");
 const [libraryView,setLibraryView]=useState<"settings"|"rules"|"links">("settings");
 const composed=!!renderLayout,view=composed?libraryView:"settings";
 const subviewBack=useRef<HTMLButtonElement>(null),rulesButton=useRef<HTMLButtonElement>(null),linksButton=useRef<HTMLButtonElement>(null),subviewOrigin=useRef<"rules"|"links"|null>(null);
 useLayoutEffect(()=>{if(!composed)return;if(view!=="settings")subviewBack.current?.focus();else{if(subviewOrigin.current==="rules")rulesButton.current?.focus();if(subviewOrigin.current==="links")linksButton.current?.focus();subviewOrigin.current=null;}},[composed,view]);
 function showSubview(next:"rules"|"links"){subviewOrigin.current=next;setLibraryView(next);}
 function leaveSubview(){setPreview(false);setLibraryView("settings");}
 const subviewKey=(event:KeyboardEvent<HTMLElement>)=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();leaveSubview();}};
 const target=useRef<PublicationTarget|null>(null),send=publication?.send,needsLibrary=composed||activated||!!send;
 const importPlaylist=useRef<string|undefined>(undefined),importToQueue=useRef<{scope:string}|null>(null);
 const shared=useRef<{scope:string}>({scope:queueScope??""});
 const localQueue=record?.queueIds??[];
 const [duplicate,setDuplicate]=useState<{scope:string;ids:string[];count:number}|null>(null),[readd,setReadd]=useState<{scope:string;ids:string[]}|null>(null);
 useEffect(()=>{if(!duplicate)return;const timer=setTimeout(()=>setDuplicate(old=>old===duplicate?null:old),3000);return()=>clearTimeout(timer);},[duplicate]);
 const queueAvailable=useRef(false);
 const session=useRef<Session|null>(null),fileInput=useRef<HTMLInputElement>(null),folderInput=useRef<HTMLInputElement>(null),relinkInput=useRef<HTMLInputElement>(null),relinkTarget=useRef<{track:LocalTrack;revision:number}|null>(null);
 useLayoutEffect(()=>{queueAvailable.current=!!queueScope;if(shared.current.scope!==(queueScope??"")){shared.current={scope:queueScope??""};session.current?.publisher?.refresh();}},[queueScope]);
 useLayoutEffect(()=>{
  if(!needsLibrary)return;let disposed=false;let owned:Session|null=null;let releaseAccess:(()=>void)|undefined;
  const refresh=()=>{if(!owned?.active)return;invalidatePlayback?.();const current=owned;current.publisher?.refresh();void current.store.read().then(value=>{if(current.active)setRecord(old=>!old||value.revision>=old.revision?value:old);}).catch(()=>{if(current.active)setError("Не удалось обновить локальную библиотеку.");});};
  const focus=()=>{if(!owned?.importing)refresh();};
  void openPersonalLibrary(account).then(async store=>{
   if(disposed){store.close();return;}
   let channel:BroadcastChannel|null=null;try{if(typeof BroadcastChannel!=="undefined")channel=new BroadcastChannel("sameplace.personal-music.changed.v1");}catch{/* Focus/explicit refresh remains available. */}
   const current:Session={store,files:new LibraryFiles(store),channel,active:true,busy:false,importing:false};owned=current;session.current=current;
   if(registerPlaybackAccess)releaseAccess=registerPlaybackAccess(async(id,signal)=>{
    if(!current.active||signal.aborted)return null;const before=await current.store.read();const track=before.tracks.find(t=>t.id===id);if(!current.active||signal.aborted||(!before.publicationConsent&&(!queueAvailable.current||!before.queueIds?.includes(id)))||!track)return null;
    const result=await current.files.access(track,false);if(!current.active||signal.aborted||result.state!=="ready")return null;const latest=await current.store.read();return current.active&&!signal.aborted&&(latest.publicationConsent||queueAvailable.current&&latest.queueIds?.includes(id))&&latest.revision===before.revision?result.file:null;
   });
   if(send){current.publisher=new AutomaticPublication(async()=>{const value=await current.store.read();if(value.publicationConsent||!queueAvailable.current||!value.queueIds?.length)return value;const byId=new Map(value.tracks.map(t=>[t.id,t]));return {...value,publicationConsent:true,tracks:value.queueIds.flatMap(id=>{const track=byId.get(id);return track?[track]:[];}),playlists:[]};},track=>current.files.publicationAccess(track),send,newLibraryId,value=>{queueMicrotask(()=>{if(current.active)setPublicationStatus(value);});});current.publisher.observe(target.current);}
   if(channel)channel.onmessage=refresh;window.addEventListener("focus",focus);
   const value=await store.read();if(current.active)setRecord(old=>!old||value.revision>=old.revision?value:old);
  }).catch(()=>{if(!disposed)setError("Локальное хранилище недоступно. Данные не удалены.");});
  return()=>{disposed=true;window.removeEventListener("focus",focus);if(owned){invalidatePlayback?.();releaseAccess?.();owned.active=false;owned.publisher?.close();owned.channel?.close();owned.files.close();if(session.current===owned)session.current=null;}relinkTarget.current=null;};
 },[account,needsLibrary,send,registerPlaybackAccess,invalidatePlayback]);
 useLayoutEffect(()=>{target.current=publication?.target??null;session.current?.publisher?.observe(target.current);},[publication]);
 function refresh(invalidate=true){const current=session.current;if(!current?.active)return;if(invalidate)invalidatePlayback?.();current.publisher?.refresh();void current.store.read().then(value=>{if(current.active)setRecord(old=>!old||value.revision>=old.revision?value:old);}).catch(()=>{if(current.active)setError("Не удалось обновить библиотеку.");});}
 async function run(operation:(current:Session,base:LibraryRecord)=>Promise<void>,changed=true,additive=false){
  const current=session.current,base=record;if(!current?.active||current.busy||!base)return;current.busy=true;current.importing=additive;setBusy(true);setError("");setNotice("");
  let succeeded=false;try{await operation(current,base);succeeded=true;}catch(cause){if(current.active&&!(cause instanceof Error&&cause.name==="AbortError"))setError(failure(cause));}
  finally{if(current.active){if(changed){try{current.channel?.postMessage("changed");}catch{/* Focus refresh fallback. */}}refresh(!additive||!succeeded);current.busy=false;current.importing=false;setBusy(false);}}
 }
 function accept(current:Session,value:LibraryRecord){if(current.active)setRecord(old=>!old||value.revision>=old.revision?value:old);}
 function change(command:LibraryCommand){void run(async(current,base)=>{const next=await current.store.apply(command,base.revision);if(current.active&&command.kind==="consent"&&!command.allowed){invalidatePlayback?.();current.publisher?.refresh(true);}accept(current,next);if(current.active)setUndo(null);});}
 async function remember(current:Session,base:LibraryRecord,ids:string[],token:{scope:string}){
  if(!current.active||!queueAvailable.current||shared.current!==token||!ids.length)return base;
  const selected=base.queueIds??[],known=new Set(base.tracks.map(t=>t.id));
  const wanted=Array.from(new Set(ids)).filter(id=>known.has(id));
  if(!wanted.length)return base;
  if(new Set([...selected,...wanted]).size>500)throw Error("MUSIC_LIBRARY_INVALID");
  const next=wanted.some(id=>!selected.includes(id))?await current.store.apply({kind:"rememberQueue",ids:wanted},base.revision):base;
  accept(current,next);
  if(current.active&&shared.current===token){const already=wanted.filter(id=>selected.includes(id)||base.publicationConsent);if(already.length)setReadd(old=>({scope:token.scope,ids:Array.from(new Set([...(old?.scope===token.scope?old.ids:[]),...already]))}));joinMedia?.();}
  return next;
 }
 function share(ids:string[]){const token=shared.current;if(!queueScope||token.scope!==queueScope)return;void run(async(current,base)=>{await remember(current,base,ids,token);},true,true);}
 function importSources(sources:()=>Promise<(FileSystemHandle|File)[]>,playlistId?:string,toQueue=false){const queueToken=shared.current;void run(async(current,base)=>{const result=await current.files.importSources(await sources(),base,playlistId);accept(current,result.record);if(current.active){if(toQueue&&shared.current===queueToken){await remember(current,result.record,result.queueIds,queueToken);if(result.duplicates)setDuplicate({scope:queueToken.scope,ids:result.duplicateIds,count:result.duplicates});}setUndo(null);setNotice(`Добавлено: ${result.added}. Пропущено: ${result.skipped}.${result.duplicates?` ${result.duplicates===1?"Композиция уже есть в списке.":`Дубликатов: ${result.duplicates}.`}`:""}${playlistId?` В активную кассету: ${result.addedToPlaylist}.`:""}${result.limited?" Достигнут лимит; импорт остановлен.":""}${result.requiresRelink?` Для ${result.requiresRelink} файлов браузер не сохранил постоянный доступ. После перезагрузки потребуется восстановить ссылку.`:""}`);}},true,publication?.target?.preserveReady===true);}
 function choose(kind:"file"|"directory",playlistId?:string,toQueue=false){
  if(busy||!record)return;
  if(supportsPicker(kind))importSources(()=>pickSources(kind),playlistId,toQueue);else{importPlaylist.current=playlistId;importToQueue.current=toQueue?shared.current:null;(kind==="file"?fileInput:folderInput).current?.click();}
 }
 function inputFiles(event:ChangeEvent<HTMLInputElement>){const files=Array.from(event.currentTarget.files??[]),playlistId=importPlaylist.current;importPlaylist.current=undefined;event.currentTarget.value="";const toQueue=importToQueue.current!==null&&importToQueue.current===shared.current;importToQueue.current=null;if(files.length)importSources(()=>Promise.resolve(files),playlistId,toQueue);}
 function drop(event:DragEvent<HTMLElement>){if(!Array.from(event.dataTransfer.types).includes("Files"))return;event.preventDefault();event.stopPropagation();setExpanded(true);setActivated(true);if(!busy&&record)importSources(()=>captureDrop(event.dataTransfer));else setNotice("Дождись загрузки библиотеки и перетащи файлы ещё раз.");}
 function inspect(track:LocalTrack){void run(async(current,base)=>{const value=await current.files.inspect(track,true);if(!current.active)return;setStatuses(old=>({...old,[track.id]:value.state}));if(value.state==="ready"&&value.durationMs!==undefined&&value.durationMs!==track.durationMs){const next=await current.store.apply({kind:"edit",id:track.id,title:track.title,artist:track.artist,durationMs:value.durationMs},base.revision);accept(current,next);setUndo(null);}},true);}
 function relink(track:LocalTrack){
  if(busy||!record)return;
  if(supportsPicker("file")){void run(async(current,base)=>{const files=await pickSources("file");if(files.length!==1)throw Error("MUSIC_LIBRARY_INVALID");accept(current,await current.files.relink(track,files[0],base.revision));if(current.active){setStatuses(old=>({...old,[track.id]:"ready"}));setUndo(null);}});}
  else{relinkTarget.current={track,revision:record.revision};relinkInput.current?.click();}
 }
 function relinkFallback(event:ChangeEvent<HTMLInputElement>){const file=event.currentTarget.files?.[0],target=relinkTarget.current;event.currentTarget.value="";relinkTarget.current=null;if(!target||!file)return;const track=target.track;void run(async(current,base)=>{if(base.revision!==target.revision)throw Error("MUSIC_LIBRARY_CONFLICT");accept(current,await current.files.relink(track,file,base.revision));if(current.active){setStatuses(old=>({...old,[track.id]:"ready"}));setUndo(null);}});}
 function remove(track:LocalTrack,confirmedMissing=false){
  if(!record||busy)return;
  if(confirmedMissing){if(!window.confirm("Подтверди: файл действительно удалён, а не находится на отключённом диске."))return;const action=missingAction(record.missingPolicy,statuses[track.id],true);if(action==="keep"){setNotice("Ссылка сохранена согласно настройке.");return;}if(action==="ask"&&!window.confirm("Удалить только ссылку из библиотеки и кассет?"))return;}
  void run(async(current,base)=>{const next=await current.store.apply({kind:"remove",id:track.id},base.revision);if(!current.active)return;current.files.forget(track.id);const now=performance.now();setUndoClock(now);setUndo({...removalUndo(base,track.id,next),expiresAt:now+10000});accept(current,next);});
 }
 useEffect(()=>{if(!undo)return;const owner=session.current;const tick=()=>{const now=performance.now();setUndoClock(now);if(now>=undo.expiresAt){owner?.files.discardForgotten(undo.command.track.id);setUndo(old=>old===undo?null:old);}};const timer=setInterval(tick,200);return()=>{clearInterval(timer);owner?.files.discardForgotten(undo.command.track.id);};},[undo]);
 function removeAll(){if(!record||busy||!record.tracks.length||!window.confirm("Вы уверены? Удалить все ссылки из библиотеки и кассет? Исходные файлы останутся на устройстве."))return;void run(async(current,base)=>{const next=await current.store.apply({kind:"removeAll"},base.revision);if(!current.active)return;current.files.forgetAll();accept(current,next);setUndo(null);setReadd(null);setDuplicate(null);setEdit(null);setStatuses({});setNotice("Все ссылки удалены. Исходные файлы сохранены.");});}
 function restore(){if(!undo||undoClock>=undo.expiresAt)return;void run(async(current)=>{if(performance.now()>=undo.expiresAt)return;const next=await current.store.apply(undo.command,undo.revision);if(!current.active)return;current.files.restoreForgotten(undo.command.track.id);accept(current,next);setUndo(null);});}
 function saveEdit(event:FormEvent){event.preventDefault();if(!edit||!record)return;if(edit.revision!==record.revision){setError("Библиотека изменилась. Открой редактирование заново.");setEdit(null);return;}const t=record.tracks.find(t=>t.id===edit.id);if(!t)return;change({kind:"edit",id:t.id,title:edit.title.trim(),artist:edit.artist.trim(),durationMs:t.durationMs});setEdit(null);}
 const cassette=record?.playlists.find(p=>p.id===playlistId),pageView=record?libraryPage(record,playlistId,query,page):null;
 const entries=cassette?.trackIds??[],entryIndex=Math.min(entryPage,Math.max(0,Math.ceil(entries.length/25)-1));
 const previewValue=record&&preview?consentPreview(record):null,previewLength=previewValue?previewValue.tracks.length+previewValue.playlists.length:0,previewIndex=Math.min(previewPage,Math.max(0,Math.ceil(previewLength/25)-1));
 const mainPlaylist=activePlaylist&&record?.playlists.some(p=>p.id===activePlaylist)?activePlaylist:undefined;
 function dropToQueue(data:DataTransfer){if(!queueScope)return;if(busy||!record){setNotice("Дождись готовности библиотеки и повтори добавление.");return;}importSources(()=>captureDrop(data),mainPlaylist,true);}
 const importZone=<section data-music-drop-zone="true" aria-label="Добавление музыки" onDragOver={event=>{if(Array.from(event.dataTransfer.types).includes("Files")){event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect=busy||!record?"none":"copy";}}} onDrop={event=>{if(!Array.from(event.dataTransfer.types).includes("Files"))return;event.preventDefault();event.stopPropagation();if(busy||!record){setNotice("Дождись готовности библиотеки и повтори добавление.");return;}importSources(()=>captureDrop(event.dataTransfer),mainPlaylist,!!queueScope);}}>
   <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5" strokeLinecap="round" strokeLinejoin="round"/></svg>
   <strong>Перетащи музыку сюда</strong><small>{queueScope?"В общий плейлист · файлы остаются на устройстве":mainPlaylist?"В мою библиотеку и активную кассету":"В мою музыкальную библиотеку"}</small>
   <div style={row}><button type="button" disabled={busy||!record} onClick={()=>choose("file",mainPlaylist,!!queueScope)}>Выбрать файлы</button><button type="button" disabled={busy||!record} onClick={()=>choose("directory",mainPlaylist,!!queueScope)}>Выбрать папку</button></div>
   {busy&&<small role="status">Добавляем музыку…</small>}{notice&&<small role="status">{notice}</small>}{error&&<small role="alert">{error}</small>}{publication&&<small>{publicationLabels[publicationStatus]}</small>}
  </section>;
 const settings=<section data-music-library="true" style={column} onDragOver={event=>{if(Array.from(event.dataTransfer.types).includes("Files")){event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect="copy";}}} onDrop={drop}>
  <input hidden ref={fileInput} type="file" multiple accept={AUDIO_ACCEPT} onChange={inputFiles}/><input hidden ref={node=>{folderInput.current=node;node?.setAttribute("webkitdirectory","");}} type="file" multiple onChange={inputFiles}/><input hidden ref={relinkInput} type="file" accept={AUDIO_ACCEPT} onChange={relinkFallback}/>
  {!composed&&<button type="button" aria-expanded={expanded} onClick={()=>{setExpanded(v=>!v);setActivated(true);}}>Моя музыкальная библиотека</button>}
  {!composed&&!expanded&&<small>Перетащи файлы или папки сюда, чтобы открыть и пополнить библиотеку.</small>}
  {(composed||expanded)&&<div style={column}>
   {!composed&&<small>Файлы остаются на этом устройстве. После согласия доступные метаданные публикуются в текущей локации, если общий музыкальный модуль включён. Общее воспроизведение использует только текущую локацию.</small>}
   {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   {!record&&<p role="status">{error?"Библиотека недоступна.":"Загрузка библиотеки…"}</p>}
   {record&&pageView&&<>
    {view==="settings"&&<>
    <div data-library-toolbar="true"><button type="button" disabled={busy} onClick={()=>choose("file")}><LibraryIcon name="file"/>Добавить файлы</button><button type="button" disabled={busy} onClick={()=>choose("directory")}><LibraryIcon name="folder"/>Добавить папку</button><button type="button" disabled={busy} onClick={()=>refresh()} aria-label="Обновить библиотеку" title="Обновить библиотеку"><LibraryIcon name="refresh"/></button></div>
    {!composed&&<small>Ссылки сохраняются на устройстве. Если браузер не выдал постоянный доступ, после перезагрузки потребуется восстановить ссылку.</small>}
    <section data-library-group="true" style={column}><strong>Управление музыкой в комнатах</strong><small>Выбранные для общего плейлиста композиции сохраняются и доступны в посещаемых локациях. Можно отозвать согласие без удаления файлов.</small>
    <label>Политика отсутствующих файлов <select disabled={busy} value={record.missingPolicy} onChange={event=>change({kind:"missingPolicy",policy:event.currentTarget.value as MissingPolicy})}><option value="remove">Удалять подтверждённые ссылки</option><option value="keep">Сохранять ссылки</option><option value="ask">Спрашивать</option></select></label>
    <div style={column}><strong>Публикация коллекции: {record.publicationConsent?"разрешена":"выключена"}</strong>{!composed&&<small>Названия и исполнители могут содержать личные сведения. Согласие разрешает автоматический показ доступных метаданных друзьям только в текущей локации при включённом общем музыкальном модуле. Сами файлы не отправляются.</small>}
     {publication&&<small role="status">{publicationLabels[publicationStatus]}</small>}
     {(record.publicationConsent||localQueue.length>0)&&<button type="button" disabled={busy} onClick={()=>change({kind:"consent",allowed:false})}>Отозвать согласие</button>}
     </div>
    </section>
    {composed&&<><button ref={linksButton} type="button" onClick={()=>showSubview("links")}>Управление ссылками</button><button ref={rulesButton} type="button" onClick={()=>showSubview("rules")}>Правила публикации</button></>}
    </>}
    {(!composed||view==="rules")&&<section style={column} {...(composed?{"data-library-subview":"rules",role:"dialog","aria-label":"Правила публикации"}:{})} onKeyDown={composed?subviewKey:undefined}>
     {composed&&<><button ref={subviewBack} type="button" onClick={leaveSubview}>Вернуться в библиотеку</button><strong>Правила публикации</strong><small>Файлы остаются на этом устройстве. После согласия доступные метаданные публикуются в текущей локации, если общий музыкальный модуль включён. Общее воспроизведение использует только текущую локацию.</small><small>Названия и исполнители могут содержать личные сведения. Композиции, добавленные в общий плейлист, сохраняются на этом устройстве и автоматически публикуются в посещаемых локациях при доступе к файлам. Отзыв согласия очищает этот список публикации, но не библиотеку. Сами файлы не отправляются на сервер. Согласие можно отозвать в любой момент.</small><small>Ссылки сохраняются на устройстве. Если браузер не выдал постоянный доступ, после перезагрузки потребуется восстановить ссылку.</small><small>Используй только файлы, которыми вправе делиться. Храни оригиналы и резервные копии самостоятельно: SamePlace не является файловым хранилищем и не гарантирует сохранность или доступность локальных файлов. Удаление ссылки не удаляет исходный файл.</small></>}
     <button type="button" disabled={busy} aria-expanded={preview} onClick={()=>{setPreview(v=>!v);setPreviewPage(0);}}>Просмотреть метаданные</button>
     {previewValue&&<div style={column}><small>Композиции: {previewValue.tracks.length}; кассеты: {previewValue.playlists.length}. Предварительный просмотр всей локальной коллекции, не сетевой каталог.</small><ul style={{overflowWrap:"anywhere"}}>{[...previewValue.tracks.map(t=>`${t.title}${t.artist?` — ${t.artist}`:""}`),...previewValue.playlists.map(p=>`Кассета: ${p.title} (${p.count})`)].slice(previewIndex*25,(previewIndex+1)*25).map((value,i)=><li key={i}>{value}</li>)}</ul><div style={row}><button type="button" disabled={previewIndex===0} onClick={()=>setPreviewPage(previewIndex-1)}>Назад</button><span>{previewIndex+1} / {Math.max(1,Math.ceil(previewLength/25))}</span><button type="button" disabled={(previewIndex+1)*25>=previewLength} onClick={()=>setPreviewPage(previewIndex+1)}>Далее</button></div>{!record.publicationConsent&&<button type="button" disabled={busy} onClick={()=>{if(window.confirm("Разрешить автоматическую публикацию доступных метаданных в посещаемых локациях при включённом общем музыкальном модуле?"))change({kind:"consent",allowed:true});}}>Разрешить публикацию</button>}</div>}
    </section>}
    {(!composed||view==="links")&&<section style={column} {...(composed?{"data-library-subview":"links",role:"dialog","aria-label":"Управление ссылками"}:{})} onKeyDown={composed?subviewKey:undefined}>
    {composed&&<><button ref={subviewBack} type="button" onClick={leaveSubview}>Вернуться в библиотеку</button><strong>Управление ссылками</strong></>}
    <section data-library-group="true" style={column}><strong>Кассеты</strong>
    <label>Кассета <select aria-label="Кассета" value={cassette?.id??""} onChange={event=>{setPlaylistId(event.currentTarget.value);setPage(0);setEntryPage(0);}}><option value="">Все композиции</option>{record.playlists.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
    <form style={column} onSubmit={event=>{event.preventDefault();if(!playlistName.trim())return;change({kind:"putPlaylist",playlist:{id:newLibraryId(),title:playlistName.trim(),trackIds:[]}});setPlaylistName("");}}><label>Название новой кассеты <input required maxLength={LIBRARY_LIMITS.title} value={playlistName} onChange={event=>setPlaylistName(event.currentTarget.value)} style={{maxWidth:"100%"}}/></label><button type="submit" disabled={busy||record.playlists.length>=LIBRARY_LIMITS.playlists}>Создать кассету</button></form>
    {cassette&&<div style={column}><div style={row}><button type="button" disabled={busy} onClick={()=>{const title=window.prompt("Название кассеты",cassette.title)?.trim();if(title&&title.length<=LIBRARY_LIMITS.title)change({kind:"putPlaylist",playlist:{...cassette,title}});}}>Переименовать кассету</button><button type="button" disabled={busy} onClick={()=>{if(window.confirm("Удалить кассету? Композиции останутся в библиотеке.")){change({kind:"removePlaylist",id:cassette.id});setPlaylistId("");}}}>Удалить кассету</button></div><strong>Порядок воспроизведения ({entries.length})</strong>{entries.slice(entryIndex*25,(entryIndex+1)*25).map((id,i)=>{const n=entryIndex*25+i,t=record.tracks.find(x=>x.id===id);return <div key={n} style={column}><span style={{overflowWrap:"anywhere"}}>{n+1}. {t?.title}</span><div style={row}><button type="button" disabled={busy||n===0} aria-label={`Переместить позицию ${n+1} выше`} onClick={()=>change({kind:"putPlaylist",playlist:playlistChange(cassette,n,"up")})}>↑</button><button type="button" disabled={busy||n===entries.length-1} aria-label={`Переместить позицию ${n+1} ниже`} onClick={()=>change({kind:"putPlaylist",playlist:playlistChange(cassette,n,"down")})}>↓</button><button type="button" disabled={busy} aria-label={`Убрать позицию ${n+1} из кассеты`} onClick={()=>change({kind:"putPlaylist",playlist:playlistChange(cassette,n,"remove")})}>Убрать</button></div></div>;})}<div style={row}><button type="button" disabled={!entryIndex} onClick={()=>setEntryPage(entryIndex-1)}>Предыдущие позиции</button><button type="button" disabled={(entryIndex+1)*25>=entries.length} onClick={()=>setEntryPage(entryIndex+1)}>Следующие позиции</button></div></div>}
    </section>
    <strong>Мои композиции</strong><button type="button" disabled={busy||!record.tracks.length} onClick={removeAll}>Удалить все ссылки</button>
    <label>Поиск <input value={query} onChange={event=>{setQuery(event.currentTarget.value);setPage(0);}} style={{maxWidth:"100%"}}/></label>
    <small>Композиции: {record.tracks.length} / {LIBRARY_LIMITS.tracks}; найдено: {pageView.total}</small>
    {!pageView.total&&<p>Нет композиций.</p>}
    {undo&&record.revision===undo.revision&&undoClock<undo.expiresAt&&<div data-library-undo="true" style={{...row,padding:8,border:"1px solid currentColor",borderRadius:8}}><span role="status">Ссылка удалена: {undo.command.track.title}. Исходный файл сохранён.</span><button type="button" disabled={busy} onClick={restore}>Отменить удаление ссылки</button><span aria-label="Осталось секунд">{Math.ceil((undo.expiresAt-undoClock)/1000)} с</span></div>}
    <div data-library-track-list="true">{pageView.tracks.map(track=><article key={track.id} data-library-track="true">
     <div data-library-track-head="true"><div data-library-track-text="true"><strong title={track.title}>{track.title}</strong><small>{track.artist||"Исполнитель не указан"} · {track.durationMs===null?"Длительность неизвестна":`${Math.round(track.durationMs/1000)} с`} · {statuses[track.id]?labels[statuses[track.id]]:track.handle?"Сохранена ссылка":"Доступ требует проверки"}</small></div>
     <button type="button" data-library-icon="true" disabled={busy} aria-label="Выбрать файл заново" title="Восстановить ссылку на файл" onClick={()=>relink(track)}><LibraryIcon name="relink"/></button>
     <button type="button" data-library-icon="true" disabled={busy} aria-label="Удалить ссылку" title="Удалить ссылку, не исходный файл" onClick={()=>remove(track)}><LibraryIcon name="trash"/></button>
     </div>
     {edit?.id===track.id?<form style={column} onSubmit={saveEdit}><label>Название <input required maxLength={LIBRARY_LIMITS.title} value={edit.title} onChange={event=>setEdit({...edit,title:event.currentTarget.value})}/></label><label>Исполнитель <input maxLength={LIBRARY_LIMITS.artist} value={edit.artist} onChange={event=>setEdit({...edit,artist:event.currentTarget.value})}/></label><div style={row}><button type="submit" disabled={busy}>Сохранить</button><button type="button" onClick={()=>setEdit(null)}>Отмена</button></div></form>:<details data-library-track-menu="true"><summary aria-label={`Дополнительные действия ${track.title}`} title="Дополнительные действия"><LibraryIcon name="more"/></summary><div data-library-track-menu-body="true"><button type="button" disabled={busy} onClick={()=>inspect(track)}>Проверить доступ</button><button type="button" disabled={busy} onClick={()=>setEdit({id:track.id,title:track.title,artist:track.artist,revision:record.revision})}>Название и исполнитель</button>{statuses[track.id]==="missing-unconfirmed"&&<button type="button" disabled={busy} onClick={()=>remove(track,true)}>Подтвердить отсутствие</button>}
     {record.playlists.length>0&&<label>Добавить в кассету <select aria-label={`Добавить ${track.title} в кассету`} disabled={busy} value="" onChange={event=>{const p=record.playlists.find(p=>p.id===event.currentTarget.value);if(p&&p.trackIds.length<LIBRARY_LIMITS.entries)change({kind:"putPlaylist",playlist:appendPlaylist(p,track.id)});}}><option value="">Выбрать кассету</option>{record.playlists.map(p=><option key={p.id} disabled={p.trackIds.length>=LIBRARY_LIMITS.entries} value={p.id}>{p.title}</option>)}</select></label>}
    </div></details>}
    </article>)}</div>
    <div style={row}><button type="button" disabled={pageView.index===0} onClick={()=>setPage(pageView.index-1)}>Предыдущая страница</button><span>{pageView.index+1} / {pageView.pages}</span><button type="button" disabled={pageView.index+1>=pageView.pages} onClick={()=>setPage(pageView.index+1)}>Следующая страница</button></div>
    </section>}
   </>}
  </div>}
 </section>;
 const local:LocalQueueView|undefined=queueScope&&record?{tracks:[...record.tracks.filter(t=>localQueue.includes(t.id)),...record.tracks.filter(t=>!localQueue.includes(t.id))].slice(0,500).map(t=>({id:t.id,title:t.title,artist:t.artist,durationMs:t.durationMs,queued:localQueue.includes(t.id),shared:localQueue.includes(t.id)||record.publicationConsent})),pending:publicationStatus!=="published"&&publicationStatus!=="limited",status:publicationLabels[publicationStatus],duplicate:duplicate?.scope===queueScope?duplicate:undefined,readd:readd?.scope===queueScope?readd.ids:undefined}:undefined;
 return renderLayout?<LocalQueueActionsContext.Provider value={{share,join:joinMedia,drop:dropToQueue,ackReadd:id=>setReadd(old=>old!==null&&old.scope===queueScope?{...old,ids:old.ids.filter(value=>value!==id)}:old)}}>{renderLayout(settings,importZone,local)}</LocalQueueActionsContext.Provider>:settings;
}
