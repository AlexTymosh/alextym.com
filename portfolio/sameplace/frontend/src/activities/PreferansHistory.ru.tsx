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
export function PreferansHistory({slug,connection,activityId,people}:{slug:string;connection:string;activityId:string;people:{id:string;name:string}[]}){
  const [tab,setTab]=useState<"history"|"rank"|null>(null),[offset,setOffset]=useState(0),[page,setPage]=useState<Page|null>(null),[selected,setSelected]=useState<SessionSummary|null>(null),[result,setResult]=useState<Result|null>(null),[ranks,setRanks]=useState<Rank[]|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(false),[refresh,setRefresh]=useState(0);
  const name=(id:string|null|undefined,i:number)=>people.find(p=>p.id===id)?.name??`Игрок ${i+1}`;
  useEffect(()=>{if(!tab)return;const abort=new AbortController();setLoading(true);setError("");
    if(tab==="history"){
      setPage(null);setSelected(null);setResult(null);
      void roomRequest<Page>(`rooms/${slug}/activity/list`,{connection_id:connection,offset,limit:10},abort.signal).then(value=>{if(!abort.signal.aborted)setPage(value);}).catch(e=>{if(!abort.signal.aborted)setError(failure(e));}).finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    }else{
      setRanks(null);
      void roomRequest<AuthorizedView>(`rooms/${slug}/activity/view`,{connection_id:connection,activity_id:activityId,table_rankings:true},abort.signal).then(value=>{if(abort.signal.aborted)return;const data=object(value.view.table_rankings);if(data.scope!=="room_current_table"||!Array.isArray(data.rows)||data.rows.length!==3)throw new Error("Invalid ranking response");const rows=data.rows.map(object);if(!rows.every(r=>typeof r.participant_id==="string"&&["games","gold","silver","third","net_vists","technical_losses"].every(k=>typeof r[k]==="number"&&Number.isSafeInteger(r[k]))))throw new Error("Invalid ranking response");setRanks(rows as unknown as Rank[]);}).catch(e=>{if(!abort.signal.aborted)setError(failure(e));}).finally(()=>{if(!abort.signal.aborted)setLoading(false);});
    }
    return()=>abort.abort();
  },[tab,offset,slug,connection,activityId,refresh]);
  const selectedId=selected?.activity_id;
  useEffect(()=>{if(tab!=="history"||!selectedId)return;const abort=new AbortController();setResult(null);setError("");void roomRequest<Result>(`rooms/${slug}/activity/result`,{connection_id:connection,activity_id:selectedId},abort.signal).then(value=>{if(!abort.signal.aborted)setResult(value);}).catch(e=>{if(!abort.signal.aborted)setError(failure(e));});return()=>abort.abort();},[tab,slug,connection,selectedId]);
  const sessions=page?.sessions.filter(s=>s.module.module_id==="preferans")??[];
  return <section className={styles.history} aria-label="История и рейтинг SamePlace"><div><GameButton aria-pressed={tab==="history"} onClick={()=>{setOffset(0);setTab("history");}}>История партий</GameButton><GameButton aria-pressed={tab==="rank"} onClick={()=>setTab("rank")}>Рейтинг игроков</GameButton>{tab&&<GameButton disabled={loading} onClick={()=>setRefresh(n=>n+1)}>Обновить</GameButton>}</div>
    {loading&&<p role="status">Загрузка…</p>}{error&&<p role="alert">{error}</p>}
    {tab==="history"&&page&&<><p>Партии этой локации, доступные тебе.</p>{sessions.length===0&&<p>На этой странице нет партий преферанса.</p>}<ul>{sessions.map(s=><li key={s.activity_id}><strong>{labels[s.lifecycle]}</strong> · {s.seats.map((p,i)=>name(p.participant_id,i)).join(", ")}{s.result_available&&<GameButton onClick={()=>setSelected(s)}>Результат</GameButton>}</li>)}</ul><div><GameButton disabled={offset===0||loading} onClick={()=>setOffset(n=>Math.max(0,n-10))}>Назад</GameButton><GameButton disabled={page.next_offset===null||loading} onClick={()=>{if(page.next_offset!==null)setOffset(page.next_offset);}}>Далее</GameButton></div>
    {selected&&<section><GameButton onClick={()=>{setSelected(null);setResult(null);}}>Закрыть результат</GameButton>{result?<><p>{new Date(result.completed_ms).toLocaleString("ru-RU")} · {result.eligibility==="human_only"?"Рейтинговая партия":"Вне рейтинга"}</p><ul>{(Array.isArray(result.result.players)?result.result.players:[]).map((raw,i)=>{const player=object(raw),seat=typeof player.seat==="number"?player.seat:i;return <li key={i}>{name(selected.seats[seat]?.participant_id,seat)}: {typeof player.net_vists==="number"?player.net_vists:"—"} вистов</li>;})}</ul></>:<p role="status">{error||"Загрузка результата…"}</p>}</section>}</>}
    {tab==="rank"&&ranks&&<><p>Накопленные результаты игроков текущего стола в этой локации, по совместимым правилам. Партии с ботами не учитываются.</p><table><thead><tr><th>Игрок</th><th>Игры</th><th>1-е</th><th>2-е</th><th>3-е</th><th>Висты</th><th>Тех. пораж.</th></tr></thead><tbody>{[...ranks].sort((a,b)=>b.gold-a.gold||b.silver-a.silver||b.net_vists-a.net_vists).map((r,i)=><tr key={r.participant_id}><td>{name(r.participant_id,i)}</td><td>{r.games}</td><td>{r.gold}</td><td>{r.silver}</td><td>{r.third}</td><td>{r.net_vists}</td><td>{r.technical_losses}</td></tr>)}</tbody></table></>}
  </section>;
}
