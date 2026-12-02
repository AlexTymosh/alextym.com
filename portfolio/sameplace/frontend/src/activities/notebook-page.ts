/** Narrow, read-only response parser for the revision-fenced notebook API. */
export type NotebookRow={step:number;kind:"deal"|"manual"|"penalty";field:"hill"|"pool"|"vist";seat:number;against:number|null;delta:number;balance:number;reason:string};
export type NotebookPage={exact:boolean;offset:number;total:number;next_offset:number|null;rows:NotebookRow[]};
function object(value:unknown):Record<string,unknown>|null{return value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;}
function integer(value:unknown):value is number{return typeof value==="number"&&Number.isSafeInteger(value);}
function seat(value:unknown):value is number{return integer(value)&&value>=0&&value<=2;}
function row(value:unknown):value is NotebookRow{
  const r=object(value);if(!r)return false;
  return integer(r.step)&&r.step>=1&&(r.kind==="deal"||r.kind==="manual"||r.kind==="penalty")&&
    (r.field==="hill"||r.field==="pool"||r.field==="vist")&&seat(r.seat)&&
    (r.field==="vist"?seat(r.against)&&r.against!==r.seat:r.against===null)&&
    integer(r.delta)&&integer(r.balance)&&r.balance>=0&&typeof r.reason==="string"&&r.reason.length<=512;
}
export function parseNotebookPage(value:unknown,id:string,revision:number,offset:number,viewerSeat:string|null|undefined,generation:number|null|undefined):NotebookPage|null{
  const envelope=object(value);if(!envelope||envelope.activity_id!==id||envelope.revision!==revision||envelope.role!=="player"||envelope.viewer_seat_id!==viewerSeat||envelope.controller_generation!==generation)return null;
  const content=object(envelope.view),p=object(content?.notebook_page);
  if(!p||typeof p.exact!=="boolean"||p.offset!==offset||!integer(p.total)||p.total<offset||!Array.isArray(p.rows)||p.rows.length>20||!p.rows.every(row))return null;
  const end=offset+p.rows.length;
  if(end>p.total||p.next_offset!==(end<p.total?end:null)||p.rows.length!==Math.min(20,p.total-offset)||(!p.exact&&(p.total!==0||p.rows.length!==0)))return null;
  return {exact:p.exact,offset,total:p.total,next_offset:p.next_offset as number|null,rows:p.rows};
}
