"use client";
import {useEffect,useState} from "react";
import {roomRequest} from "../rooms/client";
import {failure} from "../social/helpers";
import {GameButton} from "./GameChrome.ru";
import type {SessionSummary,AuthorizedView,JsonValue} from "./wire.generated";
import styles from "./game-chrome.module.css";

type Page={sessions:SessionSummary[];next_offset:number|null};
type Result={completed_ms:number;eligibility:string;result:Record<string,JsonValue>};
type Rank={participant_id:string;games:number;gold:number;silver:number;third:number;net_vists:number;technical_losses:number};
const object=(value:unknown):Record<string,unknown>=>value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};
const labels:Record<SessionSummary["lifecycle"],string>={configuring:"Настройка",ready:"Готова",running:"Идёт",paused:"Не завершена",final_review:"Итоговый расчёт",completed:"Завершена",abandoned:"Прервана",archived:"Архив"};
type Props={slug:string;connection:string;activityId:string;people:{id:string;name:string}[]};
type QueryResult={key:string;page?:Page;ranks?:Rank[];error?:string};
type DetailResult={key:string;result?:Result;error?:string};

// A new authorization scope must never display a previous connection's data.
export function PreferansHistory(props:Props){
  return <HistoryScope key={JSON.stringify([props.slug,props.connection,props.activityId])} {...props}/>;
}
function HistoryScope({slug,connection,activityId,people}:Props){
  const [tab,setTab]=useState<"history"|"rank"|null>(null),[offset,setOffset]=useState(0),[refresh,setRefresh]=useState(0);
  const [query,setQuery]=useState<QueryResult|null>(null);
  const [selection,setSelection]=useState<{key:string;session:SessionSummary}|null>(null),[selectionRevision,setSelectionRevision]=useState(0);
  const [detail,setDetail]=useState<DetailResult|null>(null);
  const queryKey=JSON.stringify([tab,offset,refresh]);
  const current=query?.key===queryKey?query:null;
  const page=current?.page??null,ranks=current?.ranks??null,error=current?.error??"";
  const loading=tab!==null&&current===null;
  const selected=tab==="history"&&selection?.key===queryKey?selection.session:null;
  const selectedId=selected?.activity_id;
  const detailKey=JSON.stringify([queryKey,selectedId,selectionRevision]);
  const currentDetail=detail?.key===detailKey?detail:null;
  const result=currentDetail?.result??null;
  const name=(id:string|null|undefined,i:number)=>people.find(p=>p.id===id)?.name??`Игрок ${i+1}`;
  function navigate(nextTab:"history"|"rank",nextOffset:number){
    setTab(nextTab);setOffset(nextOffset);setRefresh(n=>n+1);setSelection(null);
  }
  function selectResult(session:SessionSummary){
    setSelection({key:queryKey,session});setSelectionRevision(n=>n+1);
  }
  useEffect(()=>{
    if(!tab)return;
    const abort=new AbortController();
    const failed=(e:unknown)=>{if(!abort.signal.aborted)setQuery({key:queryKey,error:failure(e)});};
    if(tab==="history"){
      void roomRequest<Page>(`rooms/${slug}/activity/list`,{connection_id:connection,offset,limit:10},abort.signal).then(value=>{if(!abort.signal.aborted)setQuery({key:queryKey,page:value});}).catch(failed);
    }else{
      void roomRequest<AuthorizedView>(`rooms/${slug}/activity/view`,{connection_id:connection,activity_id:activityId,table_rankings:true},abort.signal).then(value=>{
        if(abort.signal.aborted)return;
        const data=object(value.view.table_rankings);
        if(data.scope!=="room_current_table"||!Array.isArray(data.rows)||data.rows.length!==3)throw new Error("Invalid ranking response");
        const rows=data.rows.map(object);
        if(!rows.every(r=>typeof r.participant_id==="string"&&["games","gold","silver","third","net_vists","technical_losses"].every(k=>typeof r[k]==="number"&&Number.isSafeInteger(r[k]))))throw new Error("Invalid ranking response");
        setQuery({key:queryKey,ranks:rows as unknown as Rank[]});
      }).catch(failed);
    }
    return()=>abort.abort();
  },[tab,offset,slug,connection,activityId,queryKey]);
  useEffect(()=>{
    if(!selectedId)return;
    const abort=new AbortController();
    void roomRequest<Result>(`rooms/${slug}/activity/result`,{connection_id:connection,activity_id:selectedId},abort.signal).then(value=>{if(!abort.signal.aborted)setDetail({key:detailKey,result:value});}).catch(e=>{if(!abort.signal.aborted)setDetail({key:detailKey,error:failure(e)});});
    return()=>abort.abort();
  },[slug,connection,selectedId,detailKey]);
  const sessions=page?.sessions.filter(s=>s.module.module_id==="preferans")??[];
  return <section className={styles.history} aria-label="История и рейтинг SamePlace"><div><GameButton aria-pressed={tab==="history"} onClick={()=>navigate("history",0)}>История партий</GameButton><GameButton aria-pressed={tab==="rank"} onClick={()=>navigate("rank",0)}>Рейтинг игроков</GameButton>{tab&&<GameButton disabled={loading} onClick={()=>tab&&navigate(tab,offset)}>Обновить</GameButton>}</div>
    {loading&&<p role="status">Загрузка…</p>}{error&&<p role="alert">{error}</p>}
    {tab==="history"&&page&&<><p>Партии этой локации, доступные тебе.</p>{sessions.length===0&&<p>На этой странице нет партий преферанса.</p>}<ul>{sessions.map(s=><li key={s.activity_id}><strong>{labels[s.lifecycle]}</strong> · {s.seats.map((p,i)=>name(p.participant_id,i)).join(", ")}{s.result_available&&<GameButton onClick={()=>selectResult(s)}>Результат</GameButton>}</li>)}</ul><div><GameButton disabled={offset===0||loading} onClick={()=>navigate("history",Math.max(0,offset-10))}>Назад</GameButton><GameButton disabled={page.next_offset===null||loading} onClick={()=>{if(page.next_offset!==null)navigate("history",page.next_offset);}}>Далее</GameButton></div>
    {selected&&<section><GameButton onClick={()=>setSelection(null)}>Закрыть результат</GameButton>{result?<><p>{new Date(result.completed_ms).toLocaleString("ru-RU")} · {result.eligibility==="human_only"?"Рейтинговая партия":"Вне рейтинга"}</p><ul>{(Array.isArray(result.result.players)?result.result.players:[]).map((raw,i)=>{const player=object(raw),seat=typeof player.seat==="number"?player.seat:i;return <li key={i}>{name(selected.seats[seat]?.participant_id,seat)}: {typeof player.net_vists==="number"?player.net_vists:"—"} вистов</li>;})}</ul></>:currentDetail?.error?<p role="alert">{currentDetail.error}</p>:<p role="status">Загрузка результата…</p>}</section>}</>}
    {tab==="rank"&&ranks&&<><p>Накопленные результаты игроков текущего стола в этой локации, по совместимым правилам. Партии с ботами не учитываются.</p><table><thead><tr><th>Игрок</th><th>Игры</th><th>1-е</th><th>2-е</th><th>3-е</th><th>Висты</th><th>Тех. пораж.</th></tr></thead><tbody>{[...ranks].sort((a,b)=>b.gold-a.gold||b.silver-a.silver||b.net_vists-a.net_vists).map((r,i)=><tr key={r.participant_id}><td>{name(r.participant_id,i)}</td><td>{r.games}</td><td>{r.gold}</td><td>{r.silver}</td><td>{r.third}</td><td>{r.net_vists}</td><td>{r.technical_losses}</td></tr>)}</tbody></table></>}
  </section>;
}
