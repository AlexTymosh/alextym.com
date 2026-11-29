/** Local-time calendar presentation; server events remain UTC milliseconds. */
export function localInput(date:Date){const p=(n:number)=>String(n).padStart(2,"0");return `${date.getFullYear()}-${p(date.getMonth()+1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;}
export function sameDay(a:Date,b:Date){return a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate();}
export function visibleMonths(now:Date,offset=0){return [-1,0,1].map(delta=>new Date(now.getFullYear(),now.getMonth()+offset+delta,1));}
export function monthDays(month:Date){return {first:(month.getDay()+6)%7,count:new Date(month.getFullYear(),month.getMonth()+1,0).getDate()};}
export function defaultEventRange(day:Date,now:Date){
  const start=new Date(day.getFullYear(),day.getMonth(),day.getDate(),19);
  if(start.getTime()<=now.getTime()&&sameDay(day,now)){start.setTime(now.getTime()+3600000);start.setMinutes(0,0,0);if(start.getTime()<=now.getTime())start.setHours(start.getHours()+1);}
  if(start.getTime()<=now.getTime()||!sameDay(start,day))return null;
  return {start,end:new Date(start.getTime()+3600000)};
}
