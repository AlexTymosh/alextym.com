/** Local-time calendar presentation; server events remain UTC milliseconds. */
export function localInput(date:Date){const p=(n:number)=>String(n).padStart(2,"0");return `${date.getFullYear()}-${p(date.getMonth()+1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;}
export function sameDay(a:Date,b:Date){return a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate();}
export function visibleMonths(now:Date,offset=0){return [0,1].map(delta=>new Date(now.getFullYear(),now.getMonth()+offset+delta,1));}
export function monthDays(month:Date){return {first:(month.getDay()+6)%7,count:new Date(month.getFullYear(),month.getMonth()+1,0).getDate()};}
export function defaultEventRange(day:Date,now:Date){
  const start=new Date(day.getFullYear(),day.getMonth(),day.getDate(),19);
  if(start.getTime()<=now.getTime()&&sameDay(day,now)){start.setTime(now.getTime()+3600000);start.setMinutes(0,0,0);if(start.getTime()<=now.getTime())start.setHours(start.getHours()+1);}
  if(start.getTime()<=now.getTime()||!sameDay(start,day))return null;
  return {start,end:new Date(start.getTime()+3600000)};
}

export type CalendarMode = "month" | "week" | "agenda";
export function dayStart(day:Date){return new Date(day.getFullYear(),day.getMonth(),day.getDate());}
export function addDays(day:Date,delta:number){return new Date(day.getFullYear(),day.getMonth(),day.getDate()+delta);}
export function weekStart(day:Date){return addDays(day,-((day.getDay()+6)%7));}
export function calendarRange(anchor:Date,mode:CalendarMode){
  if(mode==="week"){const start=weekStart(anchor);return {start,end:addDays(start,7)};}
  if(mode==="agenda"){const start=dayStart(anchor);return {start,end:addDays(start,30)};}
  return {start:new Date(anchor.getFullYear(),anchor.getMonth(),1),end:new Date(anchor.getFullYear(),anchor.getMonth()+1,1)};
}
export function calendarMove(anchor:Date,mode:CalendarMode,delta:number){
  return mode==="month"?new Date(anchor.getFullYear(),anchor.getMonth()+delta,1):addDays(anchor,delta*(mode==="week"?7:30));
}
export function calendarCells(anchor:Date,mode:"month"|"week"){
  const range=calendarRange(anchor,mode),start=weekStart(range.start);
  const end=mode==="week"?range.end:addDays(weekStart(addDays(range.end,-1)),7);
  const days:Date[]=[];
  for(let day=start;day<end;day=addDays(day,1))days.push(day);
  return days;
}
export function calendarEvents<T extends {id:string;starts_at_ms:number;ends_at_ms:number;cancelled:boolean}>(items:readonly T[],start:Date,end:Date,includeCancelled=false){
  const left=start.getTime(),right=end.getTime();
  return items.filter(event=>(includeCancelled||!event.cancelled)&&Number.isFinite(event.starts_at_ms)&&Number.isFinite(event.ends_at_ms)&&event.ends_at_ms>event.starts_at_ms&&event.starts_at_ms<right&&event.ends_at_ms>left).sort((a,b)=>a.starts_at_ms-b.starts_at_ms||a.id.localeCompare(b.id));
}
