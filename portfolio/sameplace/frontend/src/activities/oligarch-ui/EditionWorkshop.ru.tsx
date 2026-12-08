"use client";

import {useEffect,useRef,useState} from "react";
import {roomRequest,RoomRequestError} from "../../rooms/client";
import {EDITIONS} from "./edition-catalog";
import {bytes,editDraft,LOCALES,MAX_PACKAGE_BYTES,moveItem,packageText,saveFingerprint,savePayload,type CardDraft,type CellDraft,type EditionDraft,type Labels,type LibraryList,type RevisionTarget} from "./edition-library-model";

const kinds=["start","property","transport","utility","tax","deck","jail_visit","go_to_jail","rest"];
const effects=["credit","debit","move","relative","nearest","jail","release","buildings","pay_each","collect_each"];
const labels={ru:"Русский",uk:"Українська",en:"English"};
const messages:Record<string,string>={INVALID_EDITION_PACKAGE:"Проверь структуру, значения, ссылки карточек, языки и контрольную сумму.",EDITION_LIMIT:"Достигнут лимит редакций или версий.",STALE_VERSION:"Редакция уже изменена. Открой последнюю версию или сохрани отдельную копию.",REQUEST_CONFLICT:"Конфликт повторного запроса. Обнови библиотеку.",EDITION_NOT_FOUND:"Редакция недоступна.",ACTIVITY_NOT_FOUND:"Нет разрешения на редактор в этой комнате.",ACCESS_DENIED:"Нет доступа.",RATE_LIMIT:"Слишком много запросов. Повтори позже.",REQUEST_TOO_LARGE:"Документ слишком большой."};
function errorText(error:unknown){return error instanceof RoomRequestError?(Object.prototype.hasOwnProperty.call(messages,error.code)?messages[error.code]:"Запрос не выполнен. Повтори после проверки соединения."):"Запрос не выполнен. Повтори после проверки соединения.";}
function TextField({label,value,change,limit=80}:{label:string;value:string;change:(v:string)=>void;limit?:number}){return <label>{label}<input value={value} maxLength={limit} onChange={e=>change(e.target.value)}/></label>;}
function NumberField({label,value,change,min=0,max=1000000}:{label:string;value:number;change:(v:number)=>void;min?:number;max?:number}){return <label>{label}<input type="number" min={min} max={max} step={1} value={value} onChange={e=>change(e.target.value===""?0:Number(e.target.value))}/></label>;}
function LabelFields({value,change,limit}:{value:Labels;change:(locale:keyof Labels,value:string)=>void;limit:number}){return <>{LOCALES.map(locale=><TextField key={locale} label={labels[locale]} value={value[locale]} limit={limit} change={v=>change(locale,v)}/>)}</>;}
const blankLabels=():Labels=>({ru:"Новый объект",uk:"Новий об'єкт",en:"New item"});
function unique(prefix:string,ids:string[]){let i=1;while(ids.includes(`${prefix}_${i}`))i++;return `${prefix}_${i}`;}
function newCell(id:string):CellDraft{return {id,kind:"rest",group:null,price:0,build_cost:0,rents:[],tax:0,deck:null};}
function newCard(id:string):CardDraft{return {id,effect:"credit",amount:1,final_amount:0,target:null,distance:0,collect_start:false,rent_multiplier:1,utility_roll:false,personalized:false};}

/** No polling, upload of artwork, global cache, or runtime publication. */
export function EditionWorkshop({slug}:{slug:string}){
  const [opened,setOpened]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[problem,setProblem]=useState("");
  const [library,setLibrary]=useState<LibraryList|null>(null),[target,setTarget]=useState<RevisionTarget|null>(null);
  const [raw,setRaw]=useState(""),[doc,setDoc]=useState<EditionDraft|null>(null),[validated,setValidated]=useState(false);
  const [cellIndex,setCellIndex]=useState(0),[deckIndex,setDeckIndex]=useState(0),[cardIndex,setCardIndex]=useState(0),[readRevision,setReadRevision]=useState(1);
  const [download,setDownload]=useState("");
  const active=useRef<AbortController|null>(null),pending=useRef<{fingerprint:string;requestId:string}|null>(null),downloadRef=useRef("");
  useEffect(()=>()=>{active.current?.abort();active.current=null;if(downloadRef.current)URL.revokeObjectURL(downloadRef.current);},[]);
  function clearDownload(){if(downloadRef.current)URL.revokeObjectURL(downloadRef.current);downloadRef.current="";setDownload("");}
  function replace(value:EditionDraft,next:RevisionTarget|null){setDoc(value);setRaw(packageText(value));setTarget(next);setValidated(true);setCellIndex(0);setDeckIndex(0);setCardIndex(0);setReadRevision(next?.revision??1);clearDownload();}
  function change(edit:(copy:EditionDraft)=>void){if(!doc)return;const next=editDraft(doc,edit);setDoc(next);setRaw(packageText(next));setValidated(false);clearDownload();}
  function changeRaw(value:string){setRaw(value);setDoc(null);setValidated(false);clearDownload();}
  async function run<T>(action:string,payload:object,done:(result:T)=>void){
    if(active.current)return;
    const controller=new AbortController();active.current=controller;setBusy(true);setProblem("");setMessage("");
    try{const result=await roomRequest<T>(`rooms/${slug}/oligarch/${action}`,payload,controller.signal);if(active.current===controller&&!controller.signal.aborted)done(result);}
    catch(error){if(!controller.signal.aborted)setProblem(errorText(error));}
    finally{if(active.current===controller){active.current=null;setBusy(false);}}
  }
  function refresh(){void run<LibraryList>("list",{},setLibrary);}
  function seed(edition_id:string,version:number){void run<{package:EditionDraft}>("seed",{edition_id,version},result=>replace(result.package,null));}
  function read(library_id:string,revision:number){void run<RevisionTarget&{package:EditionDraft}>("read",{library_id,revision},result=>replace(result.package,{library_id:result.library_id,revision:result.revision}));}
  function validate(){void run<{package:EditionDraft}>("validate",{package_json:raw},result=>{replace(result.package,target);setMessage("Документ проверен сервером. Можно сохранить или экспортировать.");});}
  function save(){
    const fingerprint=saveFingerprint(raw,target);
    if(pending.current?.fingerprint!==fingerprint)pending.current={fingerprint,requestId:crypto.randomUUID()};
    const payload=savePayload(raw,target,pending.current.requestId);
    void run<RevisionTarget&{content_hash:string}>("save",payload,result=>{
      pending.current=null;setTarget({library_id:result.library_id,revision:result.revision});setReadRevision(result.revision);setLibrary(null);
      // A saved receipt is authoritative, but the untrusted local JSON still needs a read/validate for canonical export.
      setMessage(`Сохранена версия ${result.revision}. Для загрузки точной сохранённой копии нажми «Открыть версию».`);
    });
  }
  function exportFile(){if(!doc||!validated||!doc.content_hash)return;clearDownload();const url=URL.createObjectURL(new Blob([JSON.stringify(doc)],{type:"application/json"}));downloadRef.current=url;setDownload(url);}
  async function importFile(file:File|undefined){if(!file||busy)return;if(file.size>MAX_PACKAGE_BYTES){setProblem("Файл больше 128 КиБ.");return;}const controller=new AbortController();if(active.current)return;active.current=controller;setBusy(true);setProblem("");try{const value=await file.text();if(active.current===controller&&!controller.signal.aborted){setTarget(null);changeRaw(value);setMessage("Файл загружен. Проверь документ на сервере.");}}catch{if(!controller.signal.aborted)setProblem("Не удалось прочитать файл.");}finally{if(active.current===controller){active.current=null;setBusy(false);}}}
  const cell=doc?.economy.cells[cellIndex],deck=doc?.economy.decks[deckIndex],card=deck?.cards[cardIndex];
  const usable=!!raw&&bytes(raw)<=MAX_PACKAGE_BYTES;
  const editCell=(patch:Partial<CellDraft>)=>change(d=>Object.assign(d.economy.cells[cellIndex],patch));
  const editCard=(patch:Partial<CardDraft>)=>change(d=>Object.assign(d.economy.decks[deckIndex].cards[cardIndex],patch));
  return <details open={opened} onToggle={e=>setOpened(e.currentTarget.open)}><summary>Мои редакции города</summary>{opened&&<fieldset disabled={busy}>
    <p>Личная библиотека черновиков: до 6 редакций и 8 неизменяемых версий каждой. Черновики пока нельзя запускать в игре. Запуск установленной редакции регулируется отдельно.</p>
    <button type="button" onClick={refresh}>Обновить мою библиотеку</button>
    {library&&<><p>{library.editions.length} / {library.max_editions}</p><ul>{library.editions.map(entry=><li key={entry.library_id}><button type="button" onClick={()=>read(entry.library_id,entry.revision)}>{entry.title} · версия {entry.revision}</button></li>)}</ul></>}
    <p>Создать копию установленной редакции:</p>{EDITIONS.map(entry=><button type="button" key={entry.city.economic_digest} onClick={()=>seed(entry.city.edition_id,entry.city.edition_version)}>{entry.city.titles.ru} v{entry.city.edition_version}</button>)}
    {target&&<p>Сохранённая версия: {target.revision}. <label>Номер версии<input type="number" value={readRevision} min={1} max={8} onChange={e=>setReadRevision(Number(e.target.value))}/></label><button type="button" disabled={!Number.isInteger(readRevision)||readRevision<1||readRevision>8} onClick={()=>read(target.library_id,readRevision)}>Открыть версию</button><button type="button" onClick={()=>setTarget(null)}>Сохранить как новую копию</button></p>}
    <label>Импорт JSON<input type="file" accept="application/json,.json" onChange={e=>{const file=e.target.files?.[0];e.target.value="";void importFile(file);}}/></label>
    {doc&&<><h4>Название и экономика</h4><LabelFields value={doc.titles} limit={100} change={(locale,v)=>change(d=>{d.titles[locale]=v;})}/><TextField label="Идентификатор редакции" value={doc.economy.id} limit={48} change={v=>change(d=>{d.economy.id=v;})}/><NumberField label="Версия содержимого" value={doc.economy.version} min={1} change={v=>change(d=>{d.economy.version=v;})}/><TextField label="Исторический период" value={doc.historical_period} limit={120} change={v=>change(d=>{d.historical_period=v;})}/><TextField label="Валюта (ISO)" value={doc.economy.currency} limit={3} change={v=>change(d=>{d.economy.currency=v;})}/>
    {([['initial_cash','Стартовый капитал'],['salary','Доход за круг'],['jail_fee','Выход из тюрьмы'],['ordinary_stock','Дома'],['final_stock','Отели']] as const).map(([key,label])=><NumberField key={key} label={label} value={doc.economy[key]} change={v=>change(d=>{d.economy[key]=v;})}/>)}
    <h4>Игровое поле ({doc.economy.cells.length})</h4><label>Клетка<select value={cellIndex} onChange={e=>setCellIndex(Number(e.target.value))}>{doc.economy.cells.map((c,i)=><option key={i} value={i}>{i+1}. {doc.cell_labels[c.id]?.ru??c.id}</option>)}</select></label>
    <button type="button" disabled={doc.economy.cells.length>=40} onClick={()=>{const id=unique("cell",doc.economy.cells.map(c=>c.id));change(d=>{d.economy.cells.push(newCell(id));d.cell_labels[id]=blankLabels();});setCellIndex(doc.economy.cells.length);}}>Добавить клетку</button>
    {cell&&<><button type="button" disabled={cellIndex<=1} onClick={()=>{change(d=>{moveItem(d.economy.cells,cellIndex,-1);});setCellIndex(cellIndex-1);}}>Выше</button><button type="button" disabled={cellIndex===0||cellIndex>=doc.economy.cells.length-1} onClick={()=>{change(d=>{moveItem(d.economy.cells,cellIndex,1);});setCellIndex(cellIndex+1);}}>Ниже</button><button type="button" disabled={cellIndex===0||doc.economy.cells.length<=8} onClick={()=>{change(d=>{d.economy.cells.splice(cellIndex,1);delete d.cell_labels[cell.id];});setCellIndex(Math.max(0,cellIndex-1));}}>Удалить клетку</button><p>ID: {cell.id}. Ссылки на удалённые клетки нужно исправить до проверки.</p>
    <LabelFields value={doc.cell_labels[cell.id]} limit={80} change={(locale,v)=>change(d=>{d.cell_labels[cell.id][locale]=v;})}/><label>Тип<select value={cell.kind} onChange={e=>editCell({kind:e.target.value})}>{kinds.map(k=><option key={k}>{k}</option>)}</select></label><TextField label="Группа" value={cell.group??""} limit={48} change={v=>editCell({group:v||null})}/><TextField label="Колода" value={cell.deck??""} limit={48} change={v=>editCell({deck:v||null})}/>
    {([['price','Цена'],['build_cost','Строительство'],['tax','Налог']] as const).map(([key,label])=><NumberField key={key} label={label} value={cell[key]} change={v=>editCell({[key]:v})}/>)}<p>Рента по уровням / числу активов:</p>{cell.rents.map((rent,i)=><NumberField key={i} label={`Рента ${i+1}`} value={rent} min={1} change={v=>editCell({rents:cell.rents.map((r,j)=>i===j?v:r)})}/>)}<button type="button" disabled={cell.rents.length>=8} onClick={()=>editCell({rents:[...cell.rents,1]})}>Добавить уровень ренты</button><button type="button" disabled={!cell.rents.length} onClick={()=>editCell({rents:cell.rents.slice(0,-1)})}>Удалить последний уровень</button></>}
    <h4>Колоды и карточки</h4><label>Колода<select value={deckIndex} onChange={e=>{setDeckIndex(Number(e.target.value));setCardIndex(0);}}>{doc.economy.decks.map((d,i)=><option key={d.id} value={i}>{d.id}</option>)}</select></label><button type="button" disabled={doc.economy.decks.length>=4||doc.economy.decks.reduce((n,d)=>n+d.cards.length,0)>62} onClick={()=>{const id=unique("deck",doc.economy.decks.map(d=>d.id));change(d=>{const ids=d.economy.decks.flatMap(v=>v.cards.map(c=>c.id)),a=unique("card",ids),b=unique("card",[...ids,a]);d.economy.decks.push({id,cards:[newCard(a),newCard(b)]});d.card_labels[a]=blankLabels();d.card_labels[b]=blankLabels();});setDeckIndex(doc.economy.decks.length);setCardIndex(0);}}>Добавить колоду</button>
    {deck&&<><button type="button" disabled={doc.economy.decks.length<=1} onClick={()=>{change(d=>{d.economy.decks.splice(deckIndex,1);for(const c of deck.cards)delete d.card_labels[c.id];});setDeckIndex(Math.max(0,deckIndex-1));setCardIndex(0);}}>Удалить колоду</button><label>Карточка<select value={cardIndex} onChange={e=>setCardIndex(Number(e.target.value))}>{deck.cards.map((c,i)=><option key={c.id} value={i}>{c.id}: {doc.card_labels[c.id]?.ru??c.id}</option>)}</select></label><button type="button" disabled={doc.economy.decks.reduce((n,d)=>n+d.cards.length,0)>=64} onClick={()=>{const id=unique("card",doc.economy.decks.flatMap(d=>d.cards.map(c=>c.id)));change(d=>{d.economy.decks[deckIndex].cards.push(newCard(id));d.card_labels[id]=blankLabels();});setCardIndex(deck.cards.length);}}>Добавить карточку</button></>}
    {card&&deck&&<><button type="button" disabled={cardIndex===0} onClick={()=>{change(d=>{moveItem(d.economy.decks[deckIndex].cards,cardIndex,-1);});setCardIndex(cardIndex-1);}}>Выше</button><button type="button" disabled={cardIndex>=deck.cards.length-1} onClick={()=>{change(d=>{moveItem(d.economy.decks[deckIndex].cards,cardIndex,1);});setCardIndex(cardIndex+1);}}>Ниже</button><button type="button" disabled={deck.cards.length<=2} onClick={()=>{change(d=>{d.economy.decks[deckIndex].cards.splice(cardIndex,1);delete d.card_labels[card.id];});setCardIndex(Math.max(0,cardIndex-1));}}>Удалить карточку</button><p>ID: {card.id}</p><LabelFields value={doc.card_labels[card.id]} limit={400} change={(locale,v)=>change(d=>{d.card_labels[card.id][locale]=v;})}/><label>Эффект<select value={card.effect} onChange={e=>editCard({effect:e.target.value})}>{effects.map(e=><option key={e}>{e}</option>)}</select></label><TextField label="Цель" value={card.target??""} limit={48} change={v=>editCard({target:v||null})}/>
    {([['amount','Сумма'],['final_amount','Сумма за отель'],['distance','Смещение'],['rent_multiplier','Множитель ренты']] as const).map(([key,label])=><NumberField key={key} label={label} value={card[key]} min={key==="distance"?-80:0} change={v=>editCard({[key]:v})}/>)}
    {([['collect_start','Начислять доход за круг'],['utility_roll','Бросок для коммунального тарифа'],['personalized','Персонализация {guest}']] as const).map(([key,label])=><label key={key}><input type="checkbox" checked={card[key]} onChange={e=>editCard({[key]:e.target.checked})}/>{label}</label>)}</>}
    </>}
    <details><summary>JSON редакции (импорт, расширенные настройки)</summary><textarea aria-label="JSON редакции" value={raw} maxLength={MAX_PACKAGE_BYTES} rows={12} onChange={e=>changeRaw(e.target.value)}/><p>При ручном редактировании ранее экспортированного JSON удали поле content_hash, затем проверь документ.</p></details>
    <p>{bytes(raw)} / {MAX_PACKAGE_BYTES} байт. {validated?"Проверенная копия":"Черновик требует проверки"}</p><button type="button" disabled={!usable} onClick={validate}>Проверить на сервере</button><button type="button" disabled={!usable} onClick={save}>{target?"Сохранить новую версию":"Сохранить новую редакцию"}</button><button type="button" disabled={!validated||!doc?.content_hash} onClick={exportFile}>Подготовить JSON для скачивания</button>{download&&<a href={download} download="oligarch-edition.json">Скачать JSON</a>}
    {busy&&<p role="status">Выполняется запрос...</p>}{message&&<p role="status">{message}</p>}{problem&&<p role="alert">{problem}</p>}
  </fieldset>}</details>;
}
