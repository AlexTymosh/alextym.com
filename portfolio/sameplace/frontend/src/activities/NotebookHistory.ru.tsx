"use client";
import {useEffect,useRef,useState} from "react";
import {roomRequest} from "../rooms/client";
import {failure} from "../social/helpers";
import {parseNotebookPage,type NotebookPage} from "./notebook-page";
import type {AuthorizedView} from "./wire.generated";

/** Mounted only in the expanded paper; no background reads or stale revision cache. */
export function NotebookHistory({view,slug,connection,names}:{view:AuthorizedView;slug:string;connection:string;names:(string|null)[]}){
  const [page,setPage]=useState<NotebookPage|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{const old=active.current;active.current=null;old?.abort();},[]);
  async function load(offset:number){
    if(active.current)return;
    const request=new AbortController();active.current=request;setBusy(true);setError("");
    const deadline=setTimeout(()=>request.abort(),15000);
    try{
      const data=await roomRequest<unknown>(`rooms/${slug}/activity/view`,{activity_id:view.activity_id,connection_id:connection,notebook_offset:offset,notebook_revision:view.revision},request.signal);
      const next=parseNotebookPage(data,view.activity_id,view.revision,offset,view.viewer_seat_id,view.controller_generation);
      if(active.current!==request||request.signal.aborted)return;
      if(!next)throw new Error("Invalid notebook page");
      setPage(next);
    }catch(cause){if(active.current===request)setError(request.signal.aborted?"Время ожидания истекло. Повтори запрос.":failure(cause));}
    finally{clearTimeout(deadline);if(active.current===request){active.current=null;setBusy(false);}}
  }
  const name=(seat:number)=>names[seat]??`Игрок ${seat+1}`;
  return <section aria-label="Журнал записей пульки">
    {!page&&<button type="button" disabled={busy} onClick={()=>void load(0)}>Открыть полный журнал записей</button>}
    {busy&&<span role="status">Загрузка...</span>}{error&&<p role="alert">{error}</p>}
    {page&&<><div><button type="button" disabled={busy||page.offset===0} onClick={()=>void load(Math.max(0,page.offset-20))}>Назад</button><span> {page.total?page.offset+1:0}–{page.offset+page.rows.length} из {page.total} </span><button type="button" disabled={busy||page.next_offset===null} onClick={()=>{if(page.next_offset!==null)void load(page.next_offset);}}>Вперёд</button><button type="button" disabled={busy} onClick={()=>setPage(null)}>Закрыть журнал</button></div>
      {!page.exact?<p>Для старых исправлений отсутствует точный порядок записей. Доступны только итоговые значения на листике.</p>:page.rows.length===0?<p>Записей пока нет.</p>:<div style={{maxHeight:"220px",overflow:"auto"}}><table><thead><tr><th scope="col">Запись</th><th scope="col">Игрок / поле</th><th scope="col">Изменение</th><th scope="col">Итого</th><th scope="col">Причина</th></tr></thead><tbody>{page.rows.map((r,i)=><tr key={page.offset+i}><td>{r.step}</td><td>{name(r.seat)} · {r.field==="hill"?"Гора":r.field==="pool"?"Пуля":`Висты на ${name(r.against!)}`}</td><td>{r.delta>0?"+":""}{r.delta}</td><td>{r.balance}</td><td>{r.kind==="manual"?r.reason:r.kind==="penalty"?"Штраф":"Розыгрыш"}</td></tr>)}</tbody></table></div>}
    </>}
  </section>;
}
