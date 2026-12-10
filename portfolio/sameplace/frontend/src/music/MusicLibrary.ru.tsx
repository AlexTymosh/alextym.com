"use client";
import {useLayoutEffect,useRef,useState,type FormEvent,type ChangeEvent,type DragEvent,type RefObject} from "react";
import {LIBRARY_LIMITS,type LibraryCommand,type LibraryRecord,type LocalTrack,type MissingPolicy} from "./library-model";
import {openPersonalLibrary,type PersonalLibrary} from "./library-store";
import {AUDIO_ACCEPT,LibraryFiles,captureDrop,pickSources,supportsPicker,missingAction,removalUndo,newLibraryId,type FileState,type UndoReference} from "./library-files";
import {appendPlaylist,consentPreview,libraryPage,playlistChange} from "./library-view";
import {AutomaticPublication,type PublicationStatus,type PublicationTarget,type PublicationTransport} from "./publication-runtime";
import type {FileAccess} from "./shared-playback";

const labels:Record<FileState,string>={ready:"Доступен",permission:"Нужно разрешение", "missing-unconfirmed":"Файл или диск недоступен",relink:"Нужно заново выбрать файл",unsupported:"Формат не поддерживается",unreadable:"Не удалось прочитать аудио"};
const failure=(error:unknown)=>error instanceof Error&&error.message==="MUSIC_LIBRARY_CONFLICT"?"Библиотека изменена в другой вкладке. Данные обновлены; повтори действие.":"Операция не завершена. Обнови библиотеку и проверь доступ к файлам.";
type Session={store:PersonalLibrary;files:LibraryFiles;publisher?:AutomaticPublication<LocalTrack>;channel:BroadcastChannel|null;active:boolean;busy:boolean};
const publicationLabels:Record<PublicationStatus,string>={inactive:"Ожидаем доступ к медиа в текущей локации",checking:"Проверяем доступность и согласие",publishing:"Публикуем каталог",published:"Каталог опубликован",limited:"Каталог опубликован частично: доступность или лимиты",off:"Общая публикация отключена",waiting:"Публикация отложена",error:"Публикация не подтверждена",withdrawal_pending:"Отзыв согласия не подтверждён сервером"};
const column={display:"grid",gap:8,minWidth:0} as const;
const row={display:"flex",gap:6,flexWrap:"wrap",alignItems:"center"} as const;
/** Account-bound editor and publication share one file-access lifetime. */
export function MusicLibraryPanel({account,publication,playbackAccess,playbackInvalidate}:{account:string;publication?:{target:PublicationTarget|null;send:PublicationTransport};playbackAccess?:RefObject<FileAccess|null>;playbackInvalidate?:RefObject<(()=>void)|null>}){
 const [expanded,setExpanded]=useState(false),[activated,setActivated]=useState(false),[record,setRecord]=useState<LibraryRecord|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState(""),[statuses,setStatuses]=useState<Record<string,FileState>>({});
 const [query,setQuery]=useState(""),[page,setPage]=useState(0),[playlistId,setPlaylistId]=useState(""),[playlistName,setPlaylistName]=useState(""),[entryPage,setEntryPage]=useState(0),[preview,setPreview]=useState(false),[previewPage,setPreviewPage]=useState(0),[edit,setEdit]=useState<{id:string;title:string;artist:string;revision:number}|null>(null),[undo,setUndo]=useState<UndoReference|null>(null);
 const [publicationStatus,setPublicationStatus]=useState<PublicationStatus>("inactive");
 const target=useRef<PublicationTarget|null>(null),send=publication?.send,needsLibrary=activated||!!send;
 const session=useRef<Session|null>(null),fileInput=useRef<HTMLInputElement>(null),folderInput=useRef<HTMLInputElement>(null),relinkInput=useRef<HTMLInputElement>(null),relinkTarget=useRef<{track:LocalTrack;revision:number}|null>(null);
 useLayoutEffect(()=>{
  if(!needsLibrary)return;let disposed=false;let owned:Session|null=null;
  const refresh=()=>{if(!owned?.active)return;playbackInvalidate?.current?.();const current=owned;current.publisher?.refresh();void current.store.read().then(value=>{if(current.active)setRecord(old=>!old||value.revision>=old.revision?value:old);}).catch(()=>{if(current.active)setError("Не удалось обновить локальную библиотеку.");});};
  void openPersonalLibrary(account).then(async store=>{
   if(disposed){store.close();return;}
   let channel:BroadcastChannel|null=null;try{if(typeof BroadcastChannel!=="undefined")channel=new BroadcastChannel("sameplace.personal-music.changed.v1");}catch{/* Focus/explicit refresh remains available. */}
   const current:Session={store,files:new LibraryFiles(store),channel,active:true,busy:false};owned=current;session.current=current;
   if(playbackAccess)playbackAccess.current=async(id,signal)=>{
    if(!current.active||signal.aborted)return null;const before=await current.store.read();const track=before.tracks.find(t=>t.id===id);if(!current.active||signal.aborted||!before.publicationConsent||!track)return null;
    const result=await current.files.access(track,false);if(!current.active||signal.aborted||result.state!=="ready")return null;const latest=await current.store.read();return current.active&&!signal.aborted&&latest.publicationConsent&&latest.revision===before.revision?result.file:null;
   };
   if(send){current.publisher=new AutomaticPublication(()=>current.store.read(),async track=>(await current.files.access(track,false)).state==="ready",send,newLibraryId,value=>{queueMicrotask(()=>{if(current.active)setPublicationStatus(value);});});current.publisher.observe(target.current);}
   if(channel)channel.onmessage=refresh;window.addEventListener("focus",refresh);
   const value=await store.read();if(current.active)setRecord(old=>!old||value.revision>=old.revision?value:old);
  }).catch(()=>{if(!disposed)setError("Локальное хранилище недоступно. Данные не удалены.");});
  return()=>{disposed=true;window.removeEventListener("focus",refresh);if(owned){playbackInvalidate?.current?.();if(playbackAccess)playbackAccess.current=null;owned.active=false;owned.publisher?.close();owned.channel?.close();owned.files.close();if(session.current===owned)session.current=null;}relinkTarget.current=null;};
 },[account,needsLibrary,send,playbackAccess,playbackInvalidate]);
 useLayoutEffect(()=>{target.current=publication?.target??null;session.current?.publisher?.observe(target.current);},[publication]);
 function refresh(){const current=session.current;if(!current?.active)return;playbackInvalidate?.current?.();current.publisher?.refresh();void current.store.read().then(value=>{if(current.active)setRecord(old=>!old||value.revision>=old.revision?value:old);}).catch(()=>{if(current.active)setError("Не удалось обновить библиотеку.");});}
 async function run(operation:(current:Session,base:LibraryRecord)=>Promise<void>,changed=true){
  const current=session.current,base=record;if(!current?.active||current.busy||!base)return;current.busy=true;setBusy(true);setError("");setNotice("");
  try{await operation(current,base);}catch(cause){if(current.active&&!(cause instanceof Error&&cause.name==="AbortError"))setError(failure(cause));}
  finally{if(current.active){if(changed){try{current.channel?.postMessage("changed");}catch{/* Focus refresh fallback. */}}refresh();current.busy=false;setBusy(false);}}
 }
 function accept(current:Session,value:LibraryRecord){if(current.active)setRecord(old=>!old||value.revision>=old.revision?value:old);}
 function change(command:LibraryCommand){void run(async(current,base)=>{const next=await current.store.apply(command,base.revision);if(current.active&&command.kind==="consent"&&!command.allowed){playbackInvalidate?.current?.();current.publisher?.refresh(true);}accept(current,next);if(current.active)setUndo(null);});}
 function importSources(sources:()=>Promise<(FileSystemHandle|File)[]>){void run(async(current,base)=>{const result=await current.files.importSources(await sources(),base);accept(current,result.record);if(current.active){setUndo(null);setNotice(`Добавлено: ${result.added}. Пропущено: ${result.skipped}.${result.limited?" Достигнут лимит; импорт остановлен.":""}`);}});}
 function choose(kind:"file"|"directory"){
  if(busy||!record)return;
  if(supportsPicker(kind))importSources(()=>pickSources(kind));else (kind==="file"?fileInput:folderInput).current?.click();
 }
 function inputFiles(event:ChangeEvent<HTMLInputElement>){const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value="";if(files.length)importSources(()=>Promise.resolve(files));}
 function drop(event:DragEvent<HTMLElement>){event.preventDefault();event.stopPropagation();if(!busy&&record)importSources(()=>captureDrop(event.dataTransfer));}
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
  else if(!window.confirm("Удалить ссылку из библиотеки и всех кассет? Исходный файл не удаляется."))return;
  void run(async(current,base)=>{const next=await current.store.apply({kind:"remove",id:track.id},base.revision);if(!current.active)return;current.files.forget(track.id);setUndo(removalUndo(base,track.id,next));accept(current,next);setNotice("Ссылка удалена. Можно отменить удаление.");});
 }
 function restore(){if(!undo)return;void run(async(current)=>{const next=await current.store.apply(undo.command,undo.revision);if(!current.active)return;current.files.restoreForgotten(undo.command.track.id);accept(current,next);setUndo(null);});}
 function saveEdit(event:FormEvent){event.preventDefault();if(!edit||!record)return;if(edit.revision!==record.revision){setError("Библиотека изменилась. Открой редактирование заново.");setEdit(null);return;}const t=record.tracks.find(t=>t.id===edit.id);if(!t)return;change({kind:"edit",id:t.id,title:edit.title.trim(),artist:edit.artist.trim(),durationMs:t.durationMs});setEdit(null);}
 const cassette=record?.playlists.find(p=>p.id===playlistId),pageView=record?libraryPage(record,playlistId,query,page):null;
 const entries=cassette?.trackIds??[],entryIndex=Math.min(entryPage,Math.max(0,Math.ceil(entries.length/25)-1));
 const previewValue=record&&preview?consentPreview(record):null,previewLength=previewValue?previewValue.tracks.length+previewValue.playlists.length:0,previewIndex=Math.min(previewPage,Math.max(0,Math.ceil(previewLength/25)-1));
 return <section data-music-library="true" style={column}>
  <button type="button" aria-expanded={expanded} onClick={()=>{setExpanded(v=>!v);setActivated(true);}}>Моя музыкальная библиотека</button>
  {expanded&&<div style={column} onDragOver={event=>{event.preventDefault();event.stopPropagation();}} onDrop={drop}>
   <small>Файлы остаются на этом устройстве. После согласия доступные метаданные публикуются в текущей локации, если общий музыкальный модуль включён. Воспроизведение будет подключено отдельно.</small>
   {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
   {!record&&<p role="status">{error?"Библиотека недоступна.":"Загрузка библиотеки…"}</p>}
   {record&&pageView&&<>
    <div style={row}><button type="button" disabled={busy} onClick={()=>choose("file")}>Добавить файлы</button><button type="button" disabled={busy} onClick={()=>choose("directory")}>Добавить папку</button><button type="button" disabled={busy} onClick={()=>fileInput.current?.click()}>Добавить на одну сессию</button><button type="button" disabled={busy} onClick={()=>folderInput.current?.click()}>Папка на одну сессию</button><button type="button" disabled={busy} onClick={refresh}>Обновить</button></div>
    <input hidden ref={fileInput} type="file" multiple accept={AUDIO_ACCEPT} onChange={inputFiles}/><input hidden ref={node=>{folderInput.current=node;node?.setAttribute("webkitdirectory","");}} type="file" multiple onChange={inputFiles}/><input hidden ref={relinkInput} type="file" accept={AUDIO_ACCEPT} onChange={relinkFallback}/>
    <small>Или перетащи аудиофайлы и папки сюда. Без постоянного доступа файл доступен только до закрытия этой библиотеки. После этого потребуется выбрать его заново.</small>
    <label>Политика отсутствующих файлов <select disabled={busy} value={record.missingPolicy} onChange={event=>change({kind:"missingPolicy",policy:event.currentTarget.value as MissingPolicy})}><option value="remove">Удалять подтверждённые ссылки</option><option value="keep">Сохранять ссылки</option><option value="ask">Спрашивать</option></select></label>
    <div style={column}><strong>Публикация коллекции: {record.publicationConsent?"разрешена":"выключена"}</strong><small>Названия и исполнители могут содержать личные сведения. Согласие разрешает автоматический показ доступных метаданных друзьям только в текущей локации при включённом общем музыкальном модуле. Сами файлы не отправляются.</small>
     {publication&&<small role="status">{publicationLabels[publicationStatus]}</small>}
     <button type="button" disabled={busy} aria-expanded={preview} onClick={()=>{setPreview(v=>!v);setPreviewPage(0);}}>Просмотреть метаданные</button>
     {previewValue&&<div style={column}><small>Композиции: {previewValue.tracks.length}; кассеты: {previewValue.playlists.length}. Предварительный просмотр всей локальной коллекции, не сетевой каталог.</small><ul style={{overflowWrap:"anywhere"}}>{[...previewValue.tracks.map(t=>`${t.title}${t.artist?` — ${t.artist}`:""}`),...previewValue.playlists.map(p=>`Кассета: ${p.title} (${p.count})`)].slice(previewIndex*25,(previewIndex+1)*25).map((value,i)=><li key={i}>{value}</li>)}</ul><div style={row}><button type="button" disabled={previewIndex===0} onClick={()=>setPreviewPage(previewIndex-1)}>Назад</button><span>{previewIndex+1} / {Math.max(1,Math.ceil(previewLength/25))}</span><button type="button" disabled={(previewIndex+1)*25>=previewLength} onClick={()=>setPreviewPage(previewIndex+1)}>Далее</button></div>{!record.publicationConsent&&<button type="button" disabled={busy} onClick={()=>{if(window.confirm("Разрешить автоматическую публикацию доступных метаданных в посещаемых локациях при включённом общем музыкальном модуле?"))change({kind:"consent",allowed:true});}}>Разрешить публикацию</button>}</div>}
     {record.publicationConsent&&<button type="button" disabled={busy} onClick={()=>change({kind:"consent",allowed:false})}>Отозвать согласие</button>}
    </div>
    <label>Кассета <select aria-label="Кассета" value={cassette?.id??""} onChange={event=>{setPlaylistId(event.currentTarget.value);setPage(0);setEntryPage(0);}}><option value="">Все композиции</option>{record.playlists.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
    <form style={column} onSubmit={event=>{event.preventDefault();if(!playlistName.trim())return;change({kind:"putPlaylist",playlist:{id:newLibraryId(),title:playlistName.trim(),trackIds:[]}});setPlaylistName("");}}><label>Название новой кассеты <input required maxLength={LIBRARY_LIMITS.title} value={playlistName} onChange={event=>setPlaylistName(event.currentTarget.value)} style={{maxWidth:"100%"}}/></label><button type="submit" disabled={busy||record.playlists.length>=LIBRARY_LIMITS.playlists}>Создать кассету</button></form>
    {cassette&&<div style={column}><div style={row}><button type="button" disabled={busy} onClick={()=>{const title=window.prompt("Название кассеты",cassette.title)?.trim();if(title&&title.length<=LIBRARY_LIMITS.title)change({kind:"putPlaylist",playlist:{...cassette,title}});}}>Переименовать кассету</button><button type="button" disabled={busy} onClick={()=>{if(window.confirm("Удалить кассету? Композиции останутся в библиотеке.")){change({kind:"removePlaylist",id:cassette.id});setPlaylistId("");}}}>Удалить кассету</button></div><strong>Порядок воспроизведения ({entries.length})</strong>{entries.slice(entryIndex*25,(entryIndex+1)*25).map((id,i)=>{const n=entryIndex*25+i,t=record.tracks.find(x=>x.id===id);return <div key={n} style={column}><span style={{overflowWrap:"anywhere"}}>{n+1}. {t?.title}</span><div style={row}><button type="button" disabled={busy||n===0} aria-label={`Переместить позицию ${n+1} выше`} onClick={()=>change({kind:"putPlaylist",playlist:playlistChange(cassette,n,"up")})}>↑</button><button type="button" disabled={busy||n===entries.length-1} aria-label={`Переместить позицию ${n+1} ниже`} onClick={()=>change({kind:"putPlaylist",playlist:playlistChange(cassette,n,"down")})}>↓</button><button type="button" disabled={busy} aria-label={`Убрать позицию ${n+1} из кассеты`} onClick={()=>change({kind:"putPlaylist",playlist:playlistChange(cassette,n,"remove")})}>Убрать</button></div></div>;})}<div style={row}><button type="button" disabled={!entryIndex} onClick={()=>setEntryPage(entryIndex-1)}>Предыдущие позиции</button><button type="button" disabled={(entryIndex+1)*25>=entries.length} onClick={()=>setEntryPage(entryIndex+1)}>Следующие позиции</button></div></div>}
    <label>Поиск <input value={query} onChange={event=>{setQuery(event.currentTarget.value);setPage(0);}} style={{maxWidth:"100%"}}/></label>
    <small>Композиции: {record.tracks.length} / {LIBRARY_LIMITS.tracks}; найдено: {pageView.total}</small>
    {!pageView.total&&<p>Нет композиций.</p>}
    {undo&&<button type="button" disabled={busy||record.revision!==undo.revision} onClick={restore}>Отменить удаление ссылки</button>}
    {pageView.tracks.map(track=><article key={track.id} style={column}><strong style={{overflowWrap:"anywhere"}}>{track.title}</strong><small style={{overflowWrap:"anywhere"}}>{track.artist||"Исполнитель не указан"} · {track.durationMs===null?"Длительность неизвестна":`${Math.round(track.durationMs/1000)} с`} · {statuses[track.id]?labels[statuses[track.id]]:track.handle?"Сохранена ссылка":"Ссылка текущей сессии / нужно проверить"}</small>
     {edit?.id===track.id?<form style={column} onSubmit={saveEdit}><label>Название <input required maxLength={LIBRARY_LIMITS.title} value={edit.title} onChange={event=>setEdit({...edit,title:event.currentTarget.value})}/></label><label>Исполнитель <input maxLength={LIBRARY_LIMITS.artist} value={edit.artist} onChange={event=>setEdit({...edit,artist:event.currentTarget.value})}/></label><div style={row}><button type="submit" disabled={busy}>Сохранить</button><button type="button" onClick={()=>setEdit(null)}>Отмена</button></div></form>:<div style={row}><button type="button" disabled={busy} onClick={()=>inspect(track)}>Проверить доступ</button><button type="button" disabled={busy} onClick={()=>relink(track)}>Выбрать файл заново</button><button type="button" disabled={busy} onClick={()=>setEdit({id:track.id,title:track.title,artist:track.artist,revision:record.revision})}>Изменить</button><button type="button" disabled={busy} onClick={()=>remove(track)}>Удалить ссылку</button>{statuses[track.id]==="missing-unconfirmed"&&<button type="button" disabled={busy} onClick={()=>remove(track,true)}>Подтвердить отсутствие</button>}</div>}
     {record.playlists.length>0&&<label>Добавить в кассету <select aria-label={`Добавить ${track.title} в кассету`} disabled={busy} value="" onChange={event=>{const p=record.playlists.find(p=>p.id===event.currentTarget.value);if(p&&p.trackIds.length<LIBRARY_LIMITS.entries)change({kind:"putPlaylist",playlist:appendPlaylist(p,track.id)});}}><option value="">Выбрать кассету</option>{record.playlists.map(p=><option key={p.id} disabled={p.trackIds.length>=LIBRARY_LIMITS.entries} value={p.id}>{p.title}</option>)}</select></label>}
    </article>)}
    <div style={row}><button type="button" disabled={pageView.index===0} onClick={()=>setPage(pageView.index-1)}>Предыдущая страница</button><span>{pageView.index+1} / {pageView.pages}</span><button type="button" disabled={pageView.index+1>=pageView.pages} onClick={()=>setPage(pageView.index+1)}>Следующая страница</button></div>
   </>}
  </div>}
 </section>;
}
