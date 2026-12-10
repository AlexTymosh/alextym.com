"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {ROOM_ROOT} from "../room-transport";
import {roomRequest,type RoomSummary} from "../rooms/client";
import {command,failure,t,label} from "./helpers";
import type {Social} from "./types";
import {PlatformBadge,PlatformButton,PlatformCheckbox,PlatformDialog,PlatformField,PlatformInput,PlatformPageHeader,PlatformPageLayout,PlatformSelect,PlatformState,PlatformTextarea} from "../design-system/PlatformPrimitives";
import styles from "../design-system/platform.module.css";
import {addDays,calendarCells,calendarEvents,calendarMove,calendarRange,dayStart,defaultEventRange,localInput,sameDay,type CalendarMode} from "./calendar-view";
import type {CalendarEvent as Event,HubSnapshot} from "../rooms/catalogue/activity-model";
const format=(ms:number)=>new Date(ms).toLocaleString("ru-RU",{dateStyle:"medium",timeStyle:"short"});
const dateLabel=(day:Date)=>day.toLocaleDateString("ru-RU",{dateStyle:"full"});
const modes:CalendarMode[]=["month","week","agenda"];
const clock=(ms:number)=>new Date(ms).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"});
export function Calendar({rooms,sharedCalendar,sharedAccount}:{rooms:RoomSummary[];sharedCalendar?:HubSnapshot<Event[]>;sharedAccount?:HubSnapshot<Social>}) {
  const [localItems,setItems]=useState<Event[]>([]),[localFriends,setFriends]=useState<Social["friends"]>([]),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(""),[title,setTitle]=useState(""),[description,setDescription]=useState(""),[start,setStart]=useState(""),[end,setEnd]=useState(""),[room,setRoom]=useState(""),[recipients,setRecipients]=useState<string[]>([]),[creating,setCreating]=useState(false);
  const [mode,setMode]=useState<CalendarMode>("month"),[anchor,setAnchor]=useState(()=>dayStart(new Date())),[selectedDate,setSelectedDate]=useState<Date|null>(null),[eventId,setEventId]=useState<string|null>(null),[localReady,setLocalReady]=useState(false);
  const external=sharedCalendar!==undefined&&sharedAccount!==undefined;
  const items=external?sharedCalendar.data??[]:localItems,friends=external?sharedAccount.data?.friends.filter(friend=>friend.status==="accepted")??[]:localFriends;
  const loadError=error||sharedCalendar?.error||sharedAccount?.error||"";
  const loading=external?sharedCalendar.loading||!sharedCalendar.data&&!sharedCalendar.error:!localReady&&!error;
  const today=new Date(),range=calendarRange(anchor,mode);
  const selectedEvent=items.find(event=>event.id===eventId);
  const events=selectedDate?calendarEvents(items,dayStart(selectedDate),addDays(selectedDate,1),true):calendarEvents(items,range.start,range.end,true);
  function reload(){setError("");if(sharedCalendar)sharedCalendar.refresh();else setRevision(n=>n+1);}
  function openCreate(){const range=defaultEventRange(selectedDate??today,today);if(!range)return;setStart(localInput(range.start));setEnd(localInput(range.end));setCreating(true);setError("");}
  function navigate(delta:number){setAnchor(old=>calendarMove(old,mode,delta));setSelectedDate(null);}
  useEffect(()=>{if(external)return;const abort=new AbortController();void Promise.all([roomRequest<{events:Event[]}>("calendar/events",undefined,abort.signal),roomRequest<Social>("social/me",undefined,abort.signal)]).then(([events,social])=>{if(!abort.signal.aborted){setItems(events.events);setFriends(social.friends.filter(friend=>friend.status==="accepted"));setError("");setLocalReady(true);}}).catch(cause=>{if(!abort.signal.aborted)setError(failure(cause));});return()=>abort.abort();},[revision,external]);
  async function act(path:string,data:object){if(busy)return;setBusy(true);setError("");try{await roomRequest(path,{...command(),...data});reload();if(path==="calendar/create"){setCreating(false);setTitle("");setDescription("");setRecipients([]);setRoom("");const date=new Date(start);setAnchor(dayStart(date));setSelectedDate(dayStart(date));}}catch(cause){setError(failure(cause));}finally{setBusy(false);}}
  const rangeLabel=mode==="month"?range.start.toLocaleDateString("ru-RU",{month:"long",year:"numeric"}):`${range.start.toLocaleDateString("ru-RU",{dateStyle:"medium"})} — ${addDays(range.end,-1).toLocaleDateString("ru-RU",{dateStyle:"medium"})}`;
  const createAllowed=!!defaultEventRange(selectedDate??today,today);
  return <PlatformPageLayout>
    <PlatformPageHeader title={t("retro.calendar")}><div className={styles.experienceActions}><PlatformButton onClick={()=>{reload();sharedAccount?.refresh();}} disabled={loading||busy}>{t("room.refresh")}</PlatformButton><PlatformButton variant="primary" disabled={!createAllowed||busy} onClick={openCreate}>{t("calendar.create")}</PlatformButton></div></PlatformPageHeader>
    <section className={styles.experiencePanel} aria-label={t("retro.calendar")}>
      <div className={styles.calendarToolbar}><div className={styles.experienceActions}><PlatformButton onClick={()=>navigate(-1)} aria-label={t("platform.previous")}>&#8249;</PlatformButton><PlatformButton onClick={()=>{setAnchor(dayStart(today));setSelectedDate(null);}}>{t("calendar.today")}</PlatformButton><PlatformButton onClick={()=>navigate(1)} aria-label={t("platform.next")}>&#8250;</PlatformButton></div><h3>{rangeLabel}</h3><div className={styles.experienceActions} role="group" aria-label={t("platform.calendar_view")}>{modes.map(value=><PlatformButton key={value} variant="quiet" aria-pressed={mode===value} onClick={()=>{setMode(value);setSelectedDate(null);}}>{t(`platform.calendar_${value}`)}</PlatformButton>)}</div></div>
      <p className={styles.experienceHint}>{t("calendar.local_time")} ({Intl.DateTimeFormat().resolvedOptions().timeZone})</p>
      {mode!=="agenda"&&<div className={styles.calendarScroll}><div className={styles.calendarGrid} data-view={mode}>
        {Array.from({length:7},(_,i)=><span className={styles.calendarWeekday} key={i}>{new Date(2024,0,i+1).toLocaleDateString("ru-RU",{weekday:"short"})}</span>)}
        {calendarCells(anchor,mode).map(day=>{const dayEvents=calendarEvents(items,day,addDays(day,1));return <div key={localInput(day)} className={styles.calendarCell} data-outside={day<range.start||day>=range.end} data-today={sameDay(day,today)} data-selected={!!selectedDate&&sameDay(day,selectedDate)}>
          <button type="button" className={styles.calendarDate} aria-current={sameDay(day,today)?"date":undefined} aria-pressed={!!selectedDate&&sameDay(day,selectedDate)} aria-label={dateLabel(day)} onClick={()=>setSelectedDate(day)}>{day.getDate()}</button>
          {dayEvents.slice(0,mode==="month"?3:8).map(event=><button type="button" key={event.id} className={styles.calendarChip} onClick={()=>{setEventId(event.id);setError("");}} title={event.title}><span>{clock(event.starts_at_ms)}</span>{event.title}</button>)}
          {dayEvents.length>(mode==="month"?3:8)&&<button className={styles.calendarDate} type="button" onClick={()=>setSelectedDate(day)}>+{dayEvents.length-(mode==="month"?3:8)}</button>}
        </div>;})}
      </div></div>}
    </section>
    <section className={styles.experiencePanel}><div className={styles.calendarToolbar}><h3>{selectedDate?dateLabel(selectedDate):t("calendar.show_all")}</h3>{selectedDate&&<PlatformButton onClick={()=>setSelectedDate(null)}>{t("calendar.show_all")}</PlatformButton>}</div>
      {loadError&&<PlatformState kind="error" action={<PlatformButton onClick={reload}>{t("room.refresh")}</PlatformButton>}>{loadError}</PlatformState>}
      {loading&&<PlatformState kind="loading">{t("room.loading")}</PlatformState>}
      {!loading&&!loadError&&events.length===0&&<PlatformState kind="empty">{t("calendar.empty")}</PlatformState>}
      <div className={styles.experienceList}>{events.map(event=><button key={event.id} type="button" className={styles.calendarAgenda} onClick={()=>{setEventId(event.id);setError("");}}><span><strong>{event.title}</strong><small>{format(event.starts_at_ms)} — {format(event.ends_at_ms)}</small></span><PlatformBadge tone={event.cancelled?"danger":event.answer==="accepted"?"success":"neutral"}>{t(`calendar.${event.cancelled?"cancelled":event.answer}`)}</PlatformBadge></button>)}</div>
    </section>
    {creating&&<PlatformDialog title={t("calendar.create")} onDismiss={()=>{if(!busy)setCreating(false);}} drawer><form className={styles.experienceForm} onSubmit={e=>{e.preventDefault();const starts_at_ms=new Date(start).getTime(),ends_at_ms=new Date(end).getTime();if(!Number.isFinite(starts_at_ms)||!Number.isFinite(ends_at_ms)||starts_at_ms<Date.now()||ends_at_ms<=starts_at_ms){setError(t("error.EVENT_TIME"));return;}void act("calendar/create",{title,description,starts_at_ms,ends_at_ms,room_slug:room||null,recipients});}}>
      <PlatformField label={t("calendar.title")}><PlatformInput required maxLength={100} value={title} onChange={e=>setTitle(e.target.value)}/></PlatformField>
      <PlatformField label={t("calendar.description")}><PlatformTextarea maxLength={500} value={description} onChange={e=>setDescription(e.target.value)}/></PlatformField>
      <PlatformField label={t("calendar.start")}><PlatformInput required type="datetime-local" value={start} onChange={e=>setStart(e.target.value)}/></PlatformField>
      <PlatformField label={t("calendar.end")}><PlatformInput required type="datetime-local" value={end} onChange={e=>setEnd(e.target.value)}/></PlatformField>
      <PlatformField label={t("calendar.room")}><PlatformSelect value={room} onChange={e=>setRoom(e.target.value)}><option value="">{t("calendar.no_room")}</option>{rooms.filter(r=>r.status==="active").map(r=><option key={r.id} value={r.slug}>{r.name}</option>)}</PlatformSelect></PlatformField>
      <fieldset><legend>{t("calendar.invitees")}</legend>{friends.map(friend=><PlatformCheckbox key={friend.public_id} label={label(friend.public_id,friend.nickname)} disabled={!recipients.includes(friend.public_id)&&recipients.length>=10} checked={recipients.includes(friend.public_id)} onChange={e=>setRecipients(old=>e.target.checked?[...old,friend.public_id]:old.filter(id=>id!==friend.public_id))}/>)}</fieldset>
      {loadError&&<PlatformState kind="error">{loadError}</PlatformState>}<PlatformButton variant="primary" type="submit" disabled={busy}>{t("room.save")}</PlatformButton><PlatformButton onClick={()=>setCreating(false)} disabled={busy}>{t("company.close")}</PlatformButton>
    </form></PlatformDialog>}
    {selectedEvent&&<PlatformDialog title={selectedEvent.title} onDismiss={()=>{if(!busy)setEventId(null);}} drawer><div className={styles.experienceForm}><time dateTime={new Date(selectedEvent.starts_at_ms).toISOString()}>{format(selectedEvent.starts_at_ms)} — {format(selectedEvent.ends_at_ms)}</time><p className={styles.eventDescription}>{selectedEvent.description}</p><p>{t("calendar.organizer")}: {selectedEvent.organizer||t("retro.guest")}</p><PlatformBadge>{t(`calendar.${selectedEvent.cancelled?"cancelled":selectedEvent.answer}`)}</PlatformBadge>
      {selectedEvent.room&&(!external||rooms.some(r=>r.status==="active"&&r.slug===selectedEvent.room?.slug))&&<Link prefetch={false} href={`${ROOM_ROOT}/r/${selectedEvent.room.slug}`}>{selectedEvent.room.name}</Link>}
      {selectedEvent.owner&&selectedEvent.responses?.map(person=><small key={person.public_id}>{person.name||t("retro.guest")}: {t(`calendar.${person.answer}`)}</small>)}
      {!selectedEvent.cancelled&&(selectedEvent.owner?<PlatformButton disabled={busy} onClick={()=>{if(window.confirm(t("calendar.confirm_cancel")))void act("calendar/cancel",{event_id:selectedEvent.id});}}>{t("calendar.cancel")}</PlatformButton>:<div className={styles.experienceActions}>{(["accepted","maybe","declined"] as const).map(answer=><PlatformButton key={answer} aria-pressed={selectedEvent.answer===answer} disabled={busy} onClick={()=>void act("calendar/answer",{event_id:selectedEvent.id,answer})}>{t(`calendar.${answer}`)}</PlatformButton>)}</div>)}
      {loadError&&<PlatformState kind="error">{loadError}</PlatformState>}<PlatformButton disabled={busy} onClick={()=>setEventId(null)}>{t("company.close")}</PlatformButton>
    </div></PlatformDialog>}
  </PlatformPageLayout>;
}
