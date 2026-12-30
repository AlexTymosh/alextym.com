"use client";
import {createContext,useContext,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type PointerEvent,type CSSProperties,type RefObject} from "react";
import type {ActivityCommand,AuthorizedView,CommandReceipt,JsonValue,SessionSummary,PresentationEvent} from "../wire.generated";
import type {WorkspaceMedia} from "../PreferansSurface.ru";
import {AvatarMicControl} from "../../media/MediaPanel";
import {RoomSwitch} from "../../design-system/RoomSwitch";
import {PlayerAvatarMedia} from "../ui/PlayerAvatarMedia";
import {ThinkingClock} from "../ui/ThinkingClock.ru";
import {roomRequest,RoomRequestError} from "../../rooms/client";
import {failure} from "../../social/helpers";
import {ReliableCommandDispatcher,CommandOutcomeUnknown,commandFence} from "../reliable-command";
import {dominoTurnAuthorityMissing,recoverableProjection,awaitingReceiptProjection} from "../launch-defaults";
import {actualBends,bounds,branchTargets,layoutBoard,magnetic,openingSide,readBoard,targets,validTile,values,type Bend,type BoardRow,type BranchTarget,type Placed,type Snap,type Tile} from "./geometry";
import styles from "./domino.module.css";
import {moved,sameGesture,type PointerStart} from "./pointer-model";
import {playDominoSound} from "./sound";
import {GameMenu,GameIconButton,GameButton,CycleSetting,GamePrompt,GamePromptLayer} from "../GameChrome.ru";
import chrome from "../game-chrome.module.css";
import {RoomIcon} from "../../social/RoomIcon";
import Link from "next/link";
import {DominoRulesReview} from "./DominoRules.ru";
import {usePaperLift} from "../preferans-ui/paper-lift";
import {activityScale,activityTableScale,activityBoardHeightLimit,activityBoardReferenceWidth,opponentPositions,insideRect,pickPayload,stockPosition,orderHand,displayHalves,stockRows,mergeHandOrder,moveHandTile,remainingDoubleMoves,randomStock,resolveMatchingMove,canDisplayHand,requiresCommandReconciliation} from "./scene-layout";
import {useAutoDeal} from "./use-auto-deal";
import {expandedBoardMetrics,boardZoom,isBoardClipped,SIX_PIPS,tilePatina,shuffleOrbit,BOARD_ART_TRANSFORM,handPlacementKnown,decisionHighlightSeat} from "./board-presentation";
import {BoardFlights,StockFlights,arrivalTiles,type BoardSnapshot} from "./board-animation";
import {useDominoGoat} from "./goat-scene";

type Obj=Record<string,JsonValue>;
const obj=(v:unknown):Obj=>v&&typeof v==="object"&&!Array.isArray(v)?v as Obj:{};
const arr=(v:unknown):JsonValue[]=>Array.isArray(v)?v:[];
const strings=(v:unknown):string[]=>arr(v).filter((x):x is string=>typeof x==="string");
const integer=(v:unknown,fallback=0)=>typeof v==="number"&&Number.isSafeInteger(v)?v:fallback;
const emptyDraft=(revision:number)=>({revision,tile:null as Tile|null,slots:[] as string[],group:[] as Snap[],closed:false,combine:false,prompt:null as "more"|"select"|"close"|null});
const dots:Record<number,[number,number][]>={0:[],1:[[.5,.5]],2:[[.25,.25],[.75,.75]],3:[[.25,.25],[.5,.5],[.75,.75]],4:[[.25,.25],[.75,.25],[.25,.75],[.75,.75]],5:[[.25,.25],[.75,.25],[.5,.5],[.25,.75],[.75,.75]],6:SIX_PIPS.map(([x,y])=>[x,y])};
// A presentation-only alternative. The legacy TileFace branch stays unchanged.
const RealisticTileContext=createContext(false);
function RealisticTileFace({id,a,b,ivory,back}:{id:string;a:number;b:number;ivory:boolean;back:boolean}){
  const enamel=`${id}-real-enamel`,side=`${id}-real-side`,bevel=`${id}-real-bevel`,well=`${id}-real-well`,pin=`${id}-real-pin`;
  return <g data-tile-realistic="true" data-tile-color={ivory?"ivory":"white"} data-tile-side={back?"back":"front"} pointerEvents="none">
    <defs>
      <linearGradient id={side} x1="0" y1="0" x2=".25" y2="1"><stop stopColor={ivory?"#d5bc8e":"#d7d2c7"}/><stop offset=".72" stopColor={ivory?"#b39a6a":"#a49c89"}/><stop offset="1" stopColor={ivory?"#74613d":"#6c675c"}/></linearGradient>
      <linearGradient id={enamel} x1=".07" y1="0" x2=".8" y2="1"><stop stopColor={ivory?"#fff4d3":"#ffffff"}/><stop offset=".48" stopColor={ivory?"#f3e3ba":"#f8f6ed"}/><stop offset="1" stopColor={ivory?"#e0c899":"#dcd7c8"}/></linearGradient>
      <linearGradient id={bevel} x1="0" y1="0" x2=".2" y2="1"><stop stopColor="#fffef4"/><stop offset=".54" stopColor={ivory?"#dbc394":"#e5e0d5"}/><stop offset="1" stopColor={ivory?"#8a744f":"#8b8273"}/></linearGradient>
      <radialGradient id={well} cx=".4" cy=".62" r=".68"><stop stopColor="#34312b"/><stop offset=".64" stopColor="#181715"/><stop offset="1" stopColor="#030303"/></radialGradient>
      <radialGradient id={pin} cx=".32" cy=".24" r=".72"><stop stopColor="#fff3b5"/><stop offset=".42" stopColor="#bd9855"/><stop offset="1" stopColor="#684921"/></radialGradient>
    </defs>
    {/* All painted solid surfaces stay inside the existing 2 x 1 logical cell. */}
    <rect className={styles.tileDepth} x=".018" y=".117" width="1.964" height=".875" rx=".12" fill={`url(#${side})`} stroke="#665b49" strokeWidth=".012"/>
    <path d="M.12 .925Q.2 .973 .34 .973H1.74Q1.87 .973 1.94 .9" fill="none" stroke="#514735" opacity=".46" strokeWidth=".014"/>
    <rect x=".018" y=".012" width="1.964" height=".855" rx=".12" fill={`url(#${bevel})`} stroke="#a69a84" strokeWidth=".012"/>
    <rect x=".052" y=".042" width="1.896" height=".788" rx=".09" fill={`url(#${enamel})`} stroke="#fffdf4" strokeOpacity=".8" strokeWidth=".012"/>
    <path d="M.125 .07H1.78M.075 .16V.66" stroke="#fff" strokeWidth=".012" opacity=".63" fill="none" strokeLinecap="round"/>
    <path d="M.15 .79h.10m1.45-.71h.10M.085 .28v.035" stroke="#917e62" strokeWidth=".009" opacity=".25" fill="none" strokeLinecap="round"/>
    {back?<><rect x=".16" y=".135" width="1.68" height=".60" rx=".075" fill="none" stroke="#a69a81" strokeOpacity=".5" strokeWidth=".015"/><path d="M.24 .19H1.76" stroke="#fff" strokeOpacity=".58" strokeWidth=".012"/></>:<>
      <path d="M1 .09V.78" stroke="#6e6252" strokeWidth=".036" strokeLinecap="round"/><path d="M1.022 .09V.78" stroke="#fffdf5" strokeWidth=".012" opacity=".86"/>
      <circle cx="1" cy=".435" r=".058" fill={`url(#${pin})`} stroke="#705530" strokeWidth=".01"/>
      {[a,b].flatMap((n,i)=>(dots[n]??[]).map(([x,y],k)=>{const cx=x+i,cy=.035+y*.80;return <g key={`${i}:${k}`} data-realistic-pip="true"><circle cx={cx} cy={cy} r=".099" fill="#8f8676" opacity=".9"/><circle cx={cx} cy={cy+.008} r=".087" fill={`url(#${well})`}/><path d={`M${cx-.06} ${cy-.045}q.06 -.047 .12 0`} stroke="#302c25" strokeWidth=".011" fill="none"/><path d={`M${cx-.057} ${cy+.057}q.057 .045 .114 0`} stroke="#fffaf0" strokeWidth=".014" opacity=".83" fill="none"/></g>;}))}
    </>}
  </g>;
}
function TileFace({a,b,ivory=false,back=false}:{a:number;b:number;ivory?:boolean;back?:boolean}){
  const realistic=useContext(RealisticTileContext),id=useId(),face=`${id}-face`,edge=`${id}-edge`,pit=`${id}-pit`,brass=`${id}-brass`;
  if(realistic)return <RealisticTileFace id={id} a={a} b={b} ivory={ivory} back={back}/>;
  return <><defs><linearGradient id={face} x1="0" y1="0" x2=".8" y2="1"><stop stopColor={ivory?"#fff6d8":"#ffffff"}/><stop offset=".53" stopColor={ivory?"#f1e3bc":"#fffef7"}/><stop offset="1" stopColor={ivory?"#d9c79b":"#dcd8cb"}/></linearGradient><linearGradient id={edge} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#eee7d4"/><stop offset="1" stopColor={ivory?"#ab9365":"#a99f8c"}/></linearGradient><radialGradient id={pit} cx=".35" cy=".27" r=".75"><stop stopColor="#4a4742"/><stop offset=".4" stopColor="#1a1916"/><stop offset="1" stopColor="#050505"/></radialGradient><radialGradient id={brass} cx=".3" cy=".25" r=".8"><stop stopColor="#fff2ad"/><stop offset=".47" stopColor="#bd9347"/><stop offset="1" stopColor="#68451d"/></radialGradient></defs>
    <rect className={styles.tileDepth} x=".012" y=".005" width="1.976" height=".99" rx=".12" fill={`url(#${edge})`} stroke="#847760" strokeWidth=".018"/>
    <rect className={styles.tileDepth} x=".023" y=".018" width="1.954" height=".964" rx=".11" fill="none" stroke="#a39983" strokeWidth=".028"/>
    <rect x=".035" y=".035" width="1.93" height=".93" rx=".105" fill={`url(#${face})`} stroke="#b3a68d" strokeWidth=".012"/>
    <rect x=".066" y=".066" width="1.868" height=".868" rx=".083" fill="none" stroke="#fff" strokeOpacity=".75" strokeWidth=".019"/>
    {back?<><rect x=".15" y=".13" width="1.7" height=".68" rx=".075" fill="none" stroke="#b2a486" strokeOpacity=".44" strokeWidth=".012"/><path d="M.24 .23H1.76" stroke="#fff" strokeOpacity=".5" strokeWidth=".018"/></>:<><path d="M1 .085V.855" stroke="#7e7566" strokeWidth=".04" strokeLinecap="round"/><path d="M1.019 .092V.85" stroke="#fff" strokeWidth=".013" opacity=".7"/><path d="M.992 .09V.85" stroke="#252320" strokeWidth=".016"/><circle cx="1" cy=".5" r=".06" fill={`url(#${brass})`} stroke="#846333" strokeWidth=".012"/>{[a,b].flatMap((n,i)=>(dots[n]??[]).map(([x,y],k)=><g key={`${i}:${k}`}><circle cx={x+i} cy={.05+y*.9} r=".099" fill="#a59e91" opacity=".65"/><circle cx={x+i} cy={.05+y*.9} r=".087" fill={`url(#${pit})`}/><path d={`M${x+i-.052} ${.05+y*.9+.058}q.052 .047 .104 0`} stroke="#e9e5db" strokeWidth=".013" opacity=".65" fill="none"/></g>))}</>}
  </>;
}
function TileIcon({tile,ivory,back=false,vertical=false,highTop=false}:{tile?:Tile;ivory:boolean;back?:boolean;vertical?:boolean;highTop?:boolean}){const [a,b]=tile&&!back?displayHalves(values(tile),highTop):[0,0];return <svg viewBox={vertical?"0 0 1.08 2":"0 0 2 1.08"} className={styles.tileIcon} aria-hidden="true"><g transform={vertical?"translate(1.04 0) rotate(90)":undefined}><TileFace a={a} b={b} ivory={ivory} back={back}/></g></svg>;}
function PlacedTile({p,ivory,ghost=false,active=false,magnet=false,impact=false,bounce=false,description,onClick,onPointerDown,onPointerMove,onPointerUp,onPointerCancel,onLostPointerCapture}:{p:Placed;ivory:boolean;ghost?:boolean;active?:boolean;magnet?:boolean;impact?:boolean;bounce?:boolean;description?:string;onClick?:(detail:number)=>void;onPointerDown?:(e:PointerEvent<SVGGElement>)=>void;onPointerMove?:(e:PointerEvent<SVGGElement>)=>void;onPointerUp?:(e:PointerEvent<SVGGElement>)=>void;onPointerCancel?:(e:PointerEvent<SVGGElement>)=>void;onLostPointerCapture?:(e:PointerEvent<SVGGElement>)=>void}){
  const angle=p.direction*90,patina=tilePatina(p.row.tile);
  return <g transform={`translate(${p.near.x+.5} ${p.near.y+.5}) rotate(${angle}) translate(-.5 -.5)`} opacity={ghost ? (magnet ? .93 : active ? .5 : .37) : 1} className={onClick?styles.clickableTile:undefined} onClick={onClick?e=>onClick(e.detail):undefined} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onLostPointerCapture={onLostPointerCapture} data-ghost={ghost} data-magnet={magnet} data-impact={impact} data-bounce={bounce} data-domino-tile={p.row.tile} data-direction={p.direction} role={onClick?"button":undefined} tabIndex={onClick?0:undefined} aria-label={onClick?(description??`Костяшка ${p.row.tile}`):undefined} onKeyDown={e=>{if(onClick&&(e.key==="Enter"||e.key===" ")){e.preventDefault();onClick(0);}}}><g className={ghost?undefined:styles.placedFace}><g data-domino-art="true" transform={ghost?undefined:`translate(${1+patina.x} ${.5+patina.y}) rotate(${patina.angle}) translate(-1 -.5)`}><rect data-domino-hit="true" x=".012" y=".005" width="1.976" height=".99" rx=".12" fill="transparent" stroke="transparent" strokeWidth=".018"/><g data-domino-visual="true" transform={BOARD_ART_TRANSFORM} pointerEvents="none"><TileFace a={p.values[0]} b={p.values[1]} ivory={ivory} back={p.row.closed}/></g></g>{impact&&p.row.closed&&<g className={styles.closingFront}><g transform={BOARD_ART_TRANSFORM}><TileFace a={p.values[0]} b={p.values[1]} ivory={ivory}/></g></g>}</g>{impact&&<g className={styles.impactDust} pointerEvents="none">{Array.from({length:12},(_,i)=><circle key={i} cx={1+Math.cos(i*Math.PI/6)*(0.6+i%2*.4)} cy={.5+Math.sin(i*Math.PI/6)*.65} r={.035+i%3*.012} fill="#d1ae79"/>)}</g>}</g>;
}
const labels:Record<string,string>={ready:"Подготовка",dealing:"Раздача",opening_draw:"Добор для первого дубля",opening:"Первый ход",playing:"Игра",review:"Подсчёт очков",between:"Между раздачами",redeal_required:"Нужна пересдача",completed:"Партия завершена"};
const actions:Record<string,string>={pass:"Пропустить ход",redeal:"Пересдать",redeal_request:"Предложить пересдачу",cancel_vote:"Отменить голосование",shuffle_seats:"Случайная рассадка",confirm_round:"Подтвердить запись",next_round:"Следующая раздача"};

type Page={offset:number;total:number;next_offset:number|null;rows:Obj[]};
function parsePage(raw:AuthorizedView,view:AuthorizedView,offset:number):Page|null{
  if(raw.activity_id!==view.activity_id||raw.revision!==view.revision||raw.role!==view.role||raw.viewer_seat_id!==view.viewer_seat_id||raw.controller_generation!==view.controller_generation)return null;
  const p=obj(raw.view.notebook_page),total=integer(p.total,-1),rows=arr(p.rows).map(obj);
  if(p.exact!==true||p.offset!==offset||total<offset||rows.length!==Math.min(8,total-offset)||p.next_offset!==(offset+rows.length<total?offset+rows.length:null)||rows.some((r,i)=>r.id!==offset+i+1))return null;
  return {offset,total,next_offset:p.next_offset as number|null,rows};
}
function Notebook({view,slug,connection,submit,allowed,name,onClose,scores}:{view:AuthorizedView;slug:string;connection:string;submit:(action:string,payload:Obj)=>void;allowed:Set<string>;name:(id:string)=>string;onClose:()=>void;scores:Obj}){
  const [page,setPage]=useState<Page|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
  async function load(offset:number){if(active.current)return;const abort=new AbortController();active.current=abort;setBusy(true);setError("");const deadline=setTimeout(()=>abort.abort(),15000);try{const raw=await roomRequest<AuthorizedView>(`rooms/${slug}/activity/view`,{activity_id:view.activity_id,connection_id:connection,notebook_offset:offset,notebook_revision:view.revision},abort.signal);if(abort.signal.aborted)return;const p=parsePage(raw,view,offset);if(!p)throw Error("STALE_VERSION");setPage(p);}catch(e){if(active.current===abort)setError(abort.signal.aborted?"Время ожидания истекло. Повтори запрос.":failure(e));}finally{clearTimeout(deadline);if(active.current===abort){active.current=null;setBusy(false);}}}
  const rows=page?.rows??arr(view.view.notebook).map(obj);
  const [reversalId,setReversalId]=useState<number|null>(null);
  const reversed=new Set([...arr(view.view.notebook).map(obj),...rows].map(r=>integer(r.reverses,-1)).filter(id=>id>0));
  const canReverse=(r:Obj)=>allowed.has("score_adjust")&&!busy&&r.kind==="adjustment"&&integer(r.id)>0&&!r.reverses&&!reversed.has(integer(r.id));
  const selectedReversal=rows.find(r=>r.id===reversalId&&canReverse(r));
  // Discard invalid selection before committing the render; never reopen a stale dialog.
  if(reversalId!==null&&!selectedReversal)setReversalId(null);
  return <section className={styles.notebook} role="dialog" aria-label="Листок счёта" data-paper-lift="true"><header className={styles.sheetHeader}><h3>Листок счёта</h3><button type="button" className={styles.paperClose} title="Закрыть листок" aria-label="Закрыть листок" onClick={onClose}>×</button></header><div className={styles.historyControls} data-notebook-history="true">{page?<div className={styles.inline}><button type="button" disabled={busy||page.offset===0} onClick={()=>void load(Math.max(0,page.offset-8))}>Назад</button><span>{page.total?page.offset+1:0}–{page.offset+page.rows.length} из {page.total}</span><button type="button" disabled={busy||page.next_offset===null} onClick={()=>{if(page.next_offset!==null)void load(page.next_offset);}}>Вперёд</button><button type="button" disabled={busy} onClick={()=>setPage(null)}>Последние</button></div>:<button type="button" disabled={busy} onClick={()=>void load(0)}>Полная история</button>}{error&&<p role="alert">{error}</p>}{busy&&<p role="status">Загрузка…</p>}</div>{allowed.has("score_adjust")&&<ScoreCorrection scores={scores} name={name} submit={submit}/>}<div className={styles.sheetScroll}><table className={styles.scoreTable}><thead><tr><th scope="col">Запись</th>{Object.keys(scores).map(id=><th scope="col" key={id}>{name(id)}</th>)}</tr></thead><tbody className={styles.journal}>{rows.map(r=><tr key={String(r.id)} className={styles.journalRow}><th scope="row"><strong>№ {String(r.id)} · {r.kind==="round"?"Раздача":r.kind==="undo"?"Отмена":r.kind==="penalty"?"Штраф за время":"Коррекция"}</strong>{typeof r.reason==="string"&&r.kind!=="penalty"&&<small>{r.reason}</small>}{r.kind==="round"&&<details className={styles.rowDetails}><summary>Раздача {String(r.round??"")} · {r.end_reason==="fish"?"Рыба":r.end_reason==="exit"?"Выход":"Детали"}</summary>{typeof r.end_actor==="string"&&<small>{r.end_reason==="fish"?"Закрыл(а): ":"Вышел(а): "}{name(r.end_actor)}</small>}{strings(r.winners).length>0&&<small>Победители: {strings(r.winners).map(name).join(", ")}</small>}{Object.entries(obj(r.residuals)).map(([id,n])=><small key={id}>{name(id)}: остаток {String(n)} · начислено {String(obj(r.delta)[id]??0)} · до порога {String(obj(r.raw)[id]??0)}</small>)}</details>}{canReverse(r)&&<button type="button" className={styles.compensationIcon} data-score-reversal-id={integer(r.id)} title="Отменить корректировку" aria-label={`Отменить корректировку № ${String(r.id)}`} onClick={()=>setReversalId(integer(r.id))}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-2"/></svg></button>}</th>{Object.keys(scores).map(id=>{const n=obj(r.delta)[id];return <td key={id}>{n===undefined?"—":`${Number(n)>0?"+":""}${String(n)}`}</td>;})}</tr>)}</tbody><tfoot><tr><th scope="row">Текущий итог</th>{Object.keys(scores).map(id=><td key={id}>{String(scores[id])}</td>)}</tr></tfoot></table></div>{selectedReversal&&<ScoreReversal row={selectedReversal} submit={submit} onClose={()=>setReversalId(null)}/>}</section>;
}
function ScoreReversal({row,submit,onClose}:{row:Obj;submit:(action:string,payload:Obj)=>void;onClose:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null),input=useRef<HTMLInputElement>(null),sent=useRef(false),[reason,setReason]=useState("");
  useEffect(()=>{const node=dialog.current;if(node&&!node.open){node.showModal();input.current?.focus();}return()=>{if(node?.open)node.close();};},[]);
  function dismiss(){dialog.current?.close();onClose();}
  return <dialog ref={dialog} className={styles.compensationDialog} data-score-reversal="true" aria-label="Компенсация записи" onCancel={e=>{e.preventDefault();dismiss();}}><form onSubmit={e=>{e.preventDefault();const trimmed=reason.trim();if(sent.current||!trimmed||trimmed.length>240)return;sent.current=true;dismiss();submit("score_adjust",{delta:Object.fromEntries(Object.entries(obj(row.delta)).map(([k,v])=>[k,-Number(v)])),reason:trimmed,reverses:integer(row.id)});}}><h4>Отменить корректировку?</h4><label>Причина компенсации<input ref={input} value={reason} maxLength={240} onChange={e=>setReason(e.target.value)}/></label><div className={styles.compensationActions}><button type="button" onClick={dismiss}>Отмена</button><button type="submit" disabled={!reason.trim()}>Подтвердить</button></div></form></dialog>;
}

function ScoreCorrection({scores,name,submit}:{scores:Obj;name:(s:string)=>string;submit:(action:string,payload:Obj)=>void}){
  const [unit,setUnit]=useState(Object.keys(scores)[0]??""),[amount,setAmount]=useState(""),[reason,setReason]=useState("");const delta=Number(amount);return <details><summary>Корректировать запись</summary><div className={styles.inline}><select aria-label="Игрок или команда" value={unit} onChange={e=>setUnit(e.target.value)}>{Object.keys(scores).map(k=><option key={k} value={k}>{name(k)}</option>)}</select><input aria-label="Изменение очков" type="number" value={amount} onChange={e=>setAmount(e.target.value)}/><input aria-label="Причина" maxLength={240} value={reason} onChange={e=>setReason(e.target.value)}/><button type="button" disabled={!unit||!amount||!Number.isSafeInteger(delta)||delta===0||!reason.trim()} onClick={()=>submit("score_adjust",{delta:{[unit]:delta},reason:reason.trim()})}>Сохранить</button></div></details>;
}
function StockTiles({slots,layoutSlots,count,round,action,revision,ivory,enabled,selected,limit,handRef,toggle,take,docked,onManualStart}:{slots:string[];layoutSlots:string[];count:number;round:number;action:string|null;revision:number;ivory:boolean;enabled:boolean;selected:string[];limit:number;handRef:RefObject<HTMLDivElement|null>;toggle:(slot:string)=>void;take:(slots:string[])=>void;onManualStart:()=>void;docked:boolean}){
  const gesture=useRef<{pointer:number;slot:string;revision:number;x:number;y:number;moved:boolean;capture:HTMLButtonElement}|null>(null);
  const suppress=useRef(false),[drag,setDrag]=useState<{x:number;y:number;slot:string;revision:number}|null>(null);
  const activeDrag=enabled&&drag?.revision===revision?drag:null;
  function cancel(){const g=gesture.current;gesture.current=null;if(g?.capture.hasPointerCapture(g.pointer))g.capture.releasePointerCapture(g.pointer);setDrag(null);}
  useLayoutEffect(()=>{const g=gesture.current;if(g&&(!enabled||g.revision!==revision)){gesture.current=null;suppress.current=true;if(g.capture.hasPointerCapture(g.pointer))g.capture.releasePointerCapture(g.pointer);}},[enabled,revision]);
  useEffect(()=>()=>{const g=gesture.current;gesture.current=null;if(g?.capture.hasPointerCapture(g.pointer))g.capture.releasePointerCapture(g.pointer);},[]);
  const rows=stockRows(layoutSlots,slots,count);
  const [shuffleAtStart]=useState(()=>!docked&&count===28);
  return <div className={styles.dealBox} data-stock-on-table="true" data-docked={docked}><div className={styles.stock} key={`stock:${round}`} data-round={round} data-shuffle={!docked&&shuffleAtStart}>{!docked&&shuffleAtStart&&<div className={styles.shuffleHand} aria-hidden="true"><span className={styles.shuffleShadow}/><span className={styles.shuffleSkin}/><span className={styles.shuffleFingers}/></div>}{rows.map((slot,i)=><button type="button" key={slot} data-stock-slot={slot} style={{...stockPosition(slot,round),...shuffleOrbit(slot,round)} as CSSProperties} aria-label={`Закрытая костяшка ${i+1}`} aria-pressed={selected.includes(slot)} disabled={!enabled||!slots.includes(slot)||action==="deal_pick"&&limit<=0} data-dragging={activeDrag?.slot===slot} onPointerDown={e=>{if(!enabled||!e.isPrimary||e.button!==0||gesture.current)return;onManualStart();suppress.current=false;gesture.current={pointer:e.pointerId,slot,revision,x:e.clientX,y:e.clientY,moved:false,capture:e.currentTarget};e.currentTarget.setPointerCapture(e.pointerId);}} onPointerMove={e=>{const g=gesture.current;if(!g||g.pointer!==e.pointerId||!sameGesture(g,e.pointerId,revision,enabled))return;if(!g.moved&&!moved(g,e.clientX,e.clientY))return;g.moved=true;e.preventDefault();setDrag({x:e.clientX,y:e.clientY,slot,revision});}} onPointerUp={e=>{const g=gesture.current;if(!g||g.pointer!==e.pointerId)return;if(g.moved){suppress.current=true;if(sameGesture(g,e.pointerId,revision,enabled)&&insideRect(e.clientX,e.clientY,handRef.current?.getBoundingClientRect()))take([slot]);}cancel();}} onPointerCancel={()=>{suppress.current=true;cancel();}} onLostPointerCapture={()=>{if(gesture.current){suppress.current=true;cancel();}}} onClick={e=>{if(e.detail!==0&&suppress.current){suppress.current=false;return;}if(e.detail===0){onManualStart();take([slot]);}else if(action==="deal_pick")toggle(slot);else take([slot]);}} onDoubleClick={()=>{if(action==="deal_pick"&&!suppress.current)take([slot]);}}><TileIcon ivory={ivory} back/></button>)}</div>{activeDrag&&<div aria-hidden="true" className={styles.dragTile} style={{left:activeDrag.x,top:activeDrag.y}}><TileIcon ivory={ivory} back/></div>}</div>;
}
function RoundCountdown({remaining,running,final,holder,shuffle,hold}:{remaining:number;running:boolean;final:boolean;holder:string|null;shuffle?:()=>void;hold?:()=>void}){
  const [seconds,setSeconds]=useState(()=>Math.ceil(remaining/1000));
  const [sample,setSample]=useState(remaining);
  if(sample!==remaining){
    setSample(remaining);
    setSeconds(Math.ceil(remaining/1000));
  }
  useEffect(()=>{
    if(!running)return;
    const end=performance.now()+remaining;
    const timer=window.setInterval(()=>setSeconds(Math.max(0,Math.ceil((end-performance.now())/1000))),200);
    return()=>window.clearInterval(timer);
  },[running,remaining]);
  return <div className={styles.roundCountdown}>
    {holder&&<small>Автораздачу остановил(а): {holder}</small>}
    <small>{final?"До подтверждения итогов":"До автораздачи"}: <span role="timer">{seconds}</span> с</small>
    {shuffle&&<GameButton disabled={!running||seconds===0} onClick={shuffle}>Размешать костяшки</GameButton>}
    {hold&&<GameButton disabled={!running||seconds===0} onClick={hold}>Отмена автораздачи</GameButton>}
  </div>;
}

export default function DominoSurface({view,session,fresh,slug,connection,onRefresh,workspace,streamed=false,events=[]}:{view:AuthorizedView;session:SessionSummary;fresh:boolean;slug:string;connection:string;onRefresh:()=>void;workspace?:WorkspaceMedia;streamed?:boolean;events?:PresentationEvent[]}){
  const [mode,setMode]=useState<"flat"|"tilt"|"realistic">("tilt"),[seating,setSeating]=useState<"row"|"around">("around"),[ivory,setIvory]=useState(false),[concentrate,setConcentrate]=useState(false),[hints,setHints]=useState<Record<string,Bend>>({});
  const [draftState,setDraft]=useState(()=>emptyDraft(view.revision)),[hover,setHover]=useState<Snap|null>(null),[reflow,setReflow]=useState(false),[openNotebook,setOpenNotebook]=useState(false),[swap,setSwap]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [sound,setSound]=useState(true),[animate,setAnimate]=useState(true),[sort,setSort]=useState<"desc"|"asc">("desc"),[doublesFirst,setDoublesFirst]=useState(false),[highTop,setHighTop]=useState(false),[backgroundDim,setBackgroundDim]=useState(75),[surface,setSurface]=useState<"pine"|"spain2026"|"felt"|"walnut"|"slate"|"leather">("pine"),[tableOpacity,setTableOpacity]=useState(100),[tableDim,setTableDim]=useState(0),[autoAlign,setAutoAlign]=useState(true);
  const [manualOrder,setManualOrder]=useState<{round:number;tiles:Tile[]}|null>(null);
  const zoom=activityScale(workspace?.scale),handRef=useRef<HTMLDivElement>(null),sceneRef=useRef<HTMLElement>(null);
  const [stockPending,setStockPending]=useState<number|null>(null);
  const [recoveryRevision,setRecoveryRevision]=useState<number|null>(null);
  const recoveryError=requiresCommandReconciliation(recoveryRevision,view.revision);
  const [waitingRevision,setWaitingRevision]=useState<number|null>(null),[stalledReceipt,setStalledReceipt]=useState<number|null>(null);
  const awaitingProjection=awaitingReceiptProjection(waitingRevision,view.revision);
  const autoRecover=workspace?.recoverAutomatically;
  useEffect(()=>{
    if(!autoRecover||!connection||!fresh||workspace?.recovering||!(recoveryError||awaitingProjection))return;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const schedule=()=>{clearTimeout(timer);if(document.visibilityState==="visible")timer=setTimeout(autoRecover,12000);};
    schedule();document.addEventListener("visibilitychange",schedule);
    return()=>{clearTimeout(timer);document.removeEventListener("visibilitychange",schedule);};
  },[autoRecover,connection,view.activity_id,view.controller_generation,fresh,workspace?.recovering,recoveryError,awaitingProjection]);
  useEffect(()=>{if(!awaitingProjection||waitingRevision===null)return;const timer=setTimeout(()=>setStalledReceipt(waitingRevision),6000);return()=>clearTimeout(timer);},[awaitingProjection,waitingRevision]);
  const [pointerPreview,setPointerPreview]=useState<{revision:number;tile:Tile;kind:"hand"|"branch";x:number;y:number;branch:BranchTarget|null}|null>(null);
  const gesture=useRef<(PointerStart&{identity:string;tile:Tile;kind:"hand"|"branch";moved:boolean;choices:Snap[];branches:BranchTarget[];snap:Snap|null;branch:BranchTarget|null;capture:Element})|null>(null);
  const suppressClick=useRef(false),audio=useRef<AudioContext|null>(null),lastAudio=useRef<{round:string;board:BoardRow[];fish:boolean}|null>(null);
  const flightLayer=useRef<HTMLDivElement>(null),flights=useRef(new BoardFlights()),flightPrevious=useRef<BoardSnapshot|null>(null),stockFlights=useRef(new StockFlights());
  const svg=useRef<SVGSVGElement>(null),busyRef=useRef(false),dispatcher=useRef(new ReliableCommandDispatcher()),abort=useRef<AbortController|null>(null),fence=useRef(commandFence(slug,connection,view,false));
  useLayoutEffect(()=>{const next=commandFence(slug,connection,view,fresh&&!workspace?.recovering);fence.current=next;dispatcher.current.observe(next);},[slug,connection,view,fresh,workspace?.recovering]);
  useEffect(()=>{const controller=new AbortController();abort.current=controller;return()=>{controller.abort();abort.current=null;};},[slug,connection,view.activity_id]);
  const safe=fresh&&!workspace?.recovering&&!!connection&&!awaitingProjection&&!recoveryError, data=safe?view.view:{};
  // A revision gap can display the still-authorized scoped envelope read-only.
  // Error envelopes are emptied by acceptPacket; recovery never renders it.
  const stockView=safe||streamed&&!workspace?.recovering&&!!connection?view.view:{};
  const boardVisible=safe||Array.isArray(stockView.board);
  const placeAuthority=safe&&view.actions.some(a=>a.action==="place");
  const draftIdentity=JSON.stringify([slug,connection,view.activity_id,view.controller_generation,view.viewer_seat_id]);
  const [localScope,setLocalScope]=useState({safe,revision:view.revision,identity:draftIdentity,placeAuthority});
  if(localScope.safe!==safe||localScope.revision!==view.revision||localScope.identity!==draftIdentity||localScope.placeAuthority!==placeAuthority){
    setLocalScope({safe,revision:view.revision,identity:draftIdentity,placeAuthority});setPointerPreview(null);setHover(null);
    if(!safe||localScope.revision!==view.revision||localScope.identity!==draftIdentity||!placeAuthority&&draftState.group.length>0)setDraft(emptyDraft(view.revision));
  }
  const allowed=new Set(safe&&!busy?view.actions.map(x=>x.action):[]),draft=safe&&draftState.revision===view.revision?draftState:emptyDraft(view.revision);
  // The host already fences live packets by room, meeting, connection, space and
  // activity. No cached private state may outlive that packet or its controller.
  const handVisible=canDisplayHand(safe,streamed,!!workspace?.recovering,!!connection,view.role,view.controller_generation,stockView.hand);
  const hand=handVisible?strings(stockView.hand).filter(validTile):[],stock=strings(data.stock_slots),scores=obj(stockView.scores),teams=obj(stockView.teams),active=strings(stockView.active),phase=String(stockView.phase??""),topology=String(session.config?.topology??"central_four");
  const parsed=useMemo(()=>{try{return {board:readBoard(stockView.board??[]),error:false};}catch{return {board:[] as BoardRow[],error:true};}},[stockView.board]);
  const stockPresent=integer(stockView.stock_count)>0;
  const layout=useMemo(()=>layoutBoard(parsed.board,topology,autoAlign?{}:hints,false,stockPresent),[parsed.board,topology,hints,autoAlign,stockPresent]);
  const canPlace=allowed.has("place");
  const legal=useMemo<{tile:Tile;end:string|null}[]>(()=>canPlace?(phase==="opening"&&validTile(data.opening_tile)?[{tile:data.opening_tile,end:null}]:arr(data.placements).flatMap(x=>{const p=obj(x);return validTile(p.tile)&&typeof p.end==="string"?[{tile:p.tile,end:p.end}]:[];})):[],[canPlace,phase,data.opening_tile,data.placements]);
  const selected=draft.tile&&hand.includes(draft.tile)?draft.tile:null;
  const stagedBoard=[...parsed.board,...draft.group.map(g=>({tile:g.tile,parent:g.end,closed:false}))];
  const stagedHints=autoAlign?{}:layout&&draft.group.length?{...actualBends(layout,topology),...Object.fromEntries(draft.group.map(g=>[g.tile,g.bend]))}:hints;
  const stagedLayout=layout&&draft.group.length?(autoAlign?layoutBoard(stagedBoard,topology,{},false,stockPresent):(layoutBoard(stagedBoard,topology,stagedHints,true,stockPresent)??layoutBoard(stagedBoard,topology,stagedHints,false,stockPresent))):layout;
  const possible=draft.group.length?remainingDoubleMoves(legal,draft.group,integer(session.config?.max_doubles,4)):legal;
  // The offer to add a double does not lock the hand or valid placement targets.
  const selectionOpen=draft.prompt!=="close";
  const snaps=stagedLayout&&selected&&selectionOpen?targets(stagedLayout,stagedBoard,selected,possible,topology,stockPresent):[];
  const boardViewport=useRef<HTMLDivElement>(null);
  const [boardSize,setBoardSize]=useState({width:0,height:0,referenceWidth:0,referenceHeight:0});
  const boardAvailable=!!layout&&!parsed.error;
  useLayoutEffect(()=>{
    const element=boardViewport.current,scroll=element?.parentElement,table=scroll?.parentElement;
    if(!element||!scroll||!table)return;
    const measure=()=>{
      const width=element.offsetWidth,height=element.offsetHeight;
      if(width<=0||height<=0)return;
      const fraction=Number.parseFloat(getComputedStyle(table).getPropertyValue("--domino-table-fraction"));
      const nominalHeight=Number.parseFloat(getComputedStyle(scroll,"::after").height);
      const referenceWidth=activityBoardReferenceWidth(width,table.offsetWidth,zoom,fraction);
      const referenceHeight=Number.isFinite(nominalHeight)&&nominalHeight>0?nominalHeight:height;
      setBoardSize(old=>old.width===width&&old.height===height&&old.referenceWidth===referenceWidth&&old.referenceHeight===referenceHeight?old:{width,height,referenceWidth,referenceHeight});
    };
    // The canvas can change without changing the baseline tile scale. Measure both
    // immediately and on host/viewport changes, including a different CSS zoom.
    measure();const observer=new ResizeObserver(measure);observer.observe(element);observer.observe(table);
    window.addEventListener("resize",measure);
    return()=>{observer.disconnect();window.removeEventListener("resize",measure);};
  },[boardAvailable,zoom]);
  // Measure the real room, including its current header and participant rails.
  // No global transform, remount or change to the board coordinate system.
  useLayoutEffect(()=>{
    const scene=sceneRef.current,board=boardViewport.current?.parentElement,stage=board?.closest<HTMLElement>("[data-domino-play-stage]"),host=scene?.parentElement;
    if(!scene||!board||!stage||!host)return;
    let frame=0;
    const pixels=(value:string)=>Number.parseFloat(value)||0;
    const measure=()=>{
      frame=0;
      const rect=host.getBoundingClientRect(),ratio=host.offsetWidth>0?rect.width/host.offsetWidth:1;
      if(!Number.isFinite(ratio)||ratio<=0)return;
      const viewport=Math.max(0,window.innerHeight-Math.max(0,rect.top))/ratio;
      const bounded=["auto","scroll","hidden"].includes(getComputedStyle(host).overflowY)&&host.clientHeight>0;
      const available=bounded?Math.min(host.clientHeight,viewport):viewport;
      const s=getComputedStyle(scene);
      const siblings=Array.from(scene.children).filter((node):node is HTMLElement=>node instanceof HTMLElement&&node!==stage&&!node.hidden&&getComputedStyle(node).display!=="none"&&!['absolute','fixed'].includes(getComputedStyle(node).position));
      // Auto margins fill spare space; they are not reserved content.
      const reserved=siblings.reduce((sum,node)=>sum+node.offsetHeight,0);
      const overhead=reserved+Math.max(0,stage.offsetHeight-board.offsetHeight)+pixels(s.paddingTop)+pixels(s.paddingBottom)+pixels(s.borderTopWidth)+pixels(s.borderBottomWidth)+siblings.length*pixels(s.rowGap);
      const next=`${activityBoardHeightLimit(available,overhead)}px`;
      if(scene.style.getPropertyValue("--domino-board-limit")!==next)scene.style.setProperty("--domino-board-limit",next);
    };
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(measure);};
    const observer=new ResizeObserver(schedule);
    for(const target of [scene,host,stage,board,...Array.from(scene.children)])observer.observe(target);
    window.addEventListener("resize",schedule);schedule();
    return()=>{observer.disconnect();window.removeEventListener("resize",schedule);if(frame)cancelAnimationFrame(frame);scene.style.removeProperty("--domino-board-limit");};
  },[boardAvailable,zoom,seating,concentrate]);
  const [tableZoom,setTableZoom]=useState(100);
  const boardBasis={width:boardSize.referenceWidth||boardSize.width||640,height:boardSize.referenceHeight||boardSize.height||360};
  const extent=bounds(stagedLayout??layout,snaps);
  const metrics=expandedBoardMetrics(boardSize.width||640,boardSize.height||360,tableZoom,boardBasis,extent,snaps.length>0);
  const clipped=isBoardClipped(metrics.frame,extent);
  const fitTable=()=>setTableZoom(100);
  const preview=safe&&pointerPreview?.revision===view.revision?pointerPreview:null;
  const visibleHover=preview?.kind==="hand"?hover:null;
  const [handMotion,setHandMotion]=useState<{revision:number;safe:boolean;round:number;tiles:Tile[];added:Tile[]}>({revision:view.revision,safe,round:integer(data.round),tiles:hand,added:[]});
  if(safe&&(handMotion.revision!==view.revision||!handMotion.safe)){setHandMotion({revision:view.revision,safe,round:integer(data.round),tiles:hand,added:handMotion.safe&&handMotion.round===integer(data.round)?hand.filter(t=>!handMotion.tiles.includes(t)):[]});}
  const automaticHand=orderHand(hand,sort,doublesFirst);
  const displayHand=manualOrder?.round===integer(stockView.round)?mergeHandOrder(manualOrder.tiles,automaticHand):automaticHand;
  function reorder(tile:Tile,index:number){if(!safe)return;setManualOrder({round:integer(data.round),tiles:moveHandTile(displayHand,tile,index)});}
  function reorderAt(tile:Tile,x:number,y:number){if(!insideRect(x,y,handRef.current?.getBoundingClientRect()))return false;const nodes=Array.from(handRef.current?.querySelectorAll<HTMLButtonElement>("[data-hand-tile]")??[]);let nearest=-1,distance=Infinity;nodes.forEach((node,i)=>{const r=node.getBoundingClientRect(),d=Math.hypot(x-(r.left+r.width/2),y-(r.top+r.height/2));if(d<distance){distance=d;nearest=i;}});if(nearest>=0)reorder(tile,nearest);return true;}
  const ownDoubles=hand.filter(tile=>values(tile)[0]===values(tile)[1]).length;
  const dealLimit=Math.max(0,integer(obj(obj(session.config?.profiles)[String(active.length)]).hand,active.length===6?4:active.length===5?5:7)-hand.length);
  const eligibleHand=(tile:Tile)=>canPlace&&selectionOpen&&possible.some(x=>x.tile===tile)&&!draft.group.some(x=>x.tile===tile);
  const submit=async(action:string,payload:Obj)=>{
    const controller=abort.current;
    if(!safe||busyRef.current||!allowed.has(action)||!controller||document.visibilityState==="hidden"||!view.controller_generation)return false;
    busyRef.current=true;setBusy(true);setError("");setRecoveryRevision(null);setStalledReceipt(null);
    const command:ActivityCommand={request_id:crypto.randomUUID(),activity_id:view.activity_id,expected_revision:view.revision,controller_generation:view.controller_generation,module:view.module,action,payload};
    const active=()=>abort.current===controller&&!controller.signal.aborted;
    try{
      const receipt=await dispatcher.current.dispatch(command,()=>fence.current?{...fence.current,ready:fence.current.ready&&document.visibilityState!=="hidden"}:null,(exact,signal)=>roomRequest<CommandReceipt>(`rooms/${slug}/activity/command`,{connection_id:connection,command:exact},signal),controller.signal);
      if(!active())return false;
      setWaitingRevision(receipt.revision);return true;
    }catch(e){
      if(active()){
        setError(failure(e));
        const uncertain=e instanceof CommandOutcomeUnknown||e instanceof RoomRequestError&&recoverableProjection(e.code);
        if(uncertain){
          // Never let another stock pick reuse an uncertain revision. The server
          // may already have committed; only a newer view or reentry can unlock it.
          setRecoveryRevision(command.expected_revision);
          console.warn("sameplace.domino.command_reconciliation",{action,revision:command.expected_revision,phase,code:e instanceof CommandOutcomeUnknown?"COMMAND_OUTCOME_UNKNOWN":e instanceof RoomRequestError?e.code:"UNKNOWN"});
        }
      }
      return false;
    }finally{
      busyRef.current=false;if(active()){setBusy(false);onRefresh();}
    }
  };
  const send=(action:string,payload:Obj={})=>void submit(action,payload);
  const stockAction=safe?(view.actions.find(x=>["deal_pick","opening_draw","draw"].includes(x.action))?.action??null):null;
  const manualStock=stockAction==="deal_pick"||!!stockAction&&session.config?.draw_choice!=="auto";
  function takeStock(ids:string[]){if(!safe||!stockAction||!manualStock||busyRef.current||stockPending===view.revision)return;const payload=pickPayload(stockAction,ids,stock,dealLimit);if(!payload)return;setStockPending(view.revision);void submit(stockAction,payload).then(ok=>{if(!ok)setStockPending(previous=>previous===view.revision?null:previous);});}
  const dealScope=stockView.phase==="dealing"&&view.role==="player"&&(!safe||dealLimit>0)?`${view.activity_id}:${integer(stockView.round)}:${integer(stockView.deal_attempt)}`:null;
  const [manualDeal,setManualDeal]=useState<string|null>(null);
  const manualDealRef=useRef<string|null>(null);
  function markManualDeal(){if(dealScope){manualDealRef.current=dealScope;setManualDeal(dealScope);}}
  const dealCountdown=useAutoDeal(dealScope,manualDeal===dealScope, safe&&stockAction==="deal_pick"&&dealLimit>0&&stock.length>0&&!busy&&stockPending!==view.revision,view.revision,()=>{
    if(dealScope&&manualDealRef.current!==dealScope)takeStock(randomStock(stock,dealLimit));
  });
  const dealHintId=useId();
  const dealTarget=safe&&handVisible&&phase==="dealing"&&allowed.has("deal_pick")&&dealLimit>0&&stock.length>0&&stockPending!==view.revision&&view.lifecycle==="running"&&session.lifecycle==="running";
  function finishGroup(group:Snap[],closed:boolean){
    if(!safe||!allowed.has("place")||!group.length||group.some(g=>!legal.some(l=>l.tile===g.tile&&l.end===g.end)))return;
    if(!autoAlign)setHints(old=>({...old,...(layout?actualBends(layout,topology):{}),...Object.fromEntries(group.map(g=>[g.tile,g.bend]))}));
    void submit("place",{placements:group.map(g=>({tile:g.tile,end:g.end})),closed}).then(ok=>{if(ok)setDraft(emptyDraft(view.revision));});
  }
  function askClose(group:Snap[]){if(group.every(g=>g.end!==null&&values(g.tile)[0]===values(g.tile)[1])&&session.config?.close_doubles!==false){setDraft({...draft,tile:null,group,prompt:"close"});}else finishGroup(group,false);}
  function choose(snap:Snap){
    if(!safe||!allowed.has("place")||!selectionOpen||!possible.some(l=>l.tile===snap.tile&&l.end===snap.end))return;
    setHover(null);const double=values(snap.tile)[0]===values(snap.tile)[1];
    if(!double||snap.end===null){if(!draft.group.length)finishGroup([snap],false);return;}
    const group=[...draft.group,snap],max=integer(session.config?.max_doubles,4);
    if(remainingDoubleMoves(legal,group,max).length)setDraft({...draft,tile:null,group,prompt:"more"});else askClose(group);
  }
  function chooseHand(tile:Tile){if(!safe||!hand.includes(tile)||draft.group.some(g=>g.tile===tile))return;setDraft({...draft,tile});setHover(null);setError("");}
  function cancelPointer(e?:PointerEvent){const g=gesture.current;if(!g||e&&g.pointer!==e.pointerId)return;gesture.current=null;if(g.capture.hasPointerCapture(g.pointer))g.capture.releasePointerCapture(g.pointer);setPointerPreview(null);setHover(null);}
  function beginPointer(e:PointerEvent,tile:Tile,kind:"hand"|"branch"){
    if(!e.isPrimary||e.button!==0||!safe||!layout||gesture.current||kind==="hand"&&!hand.includes(tile)||kind==="branch"&&!reflow)return;
    suppressClick.current=false;
    const choices=kind==="hand"&&eligibleHand(tile)&&stagedLayout?targets(stagedLayout,stagedBoard,tile,possible,topology,stockPresent).filter(s=>!s.reflow):[];
    const branches=kind==="branch"?branchTargets(layout,parsed.board,tile,topology,stockPresent):[];
    if(kind==="branch"&&!branches.length)return;
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current={pointer:e.pointerId,x:e.clientX,y:e.clientY,revision:view.revision,identity:draftIdentity,tile,kind,moved:false,choices,branches,snap:null,branch:null,capture:e.currentTarget};
  }
  function pointFor(e:PointerEvent){const matrix=svg.current?.getScreenCTM();if(!matrix)return null;try{const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());return {x:p.x-.5,y:p.y-.5};}catch{return null;}}
  function insideBoard(e:PointerEvent){const element=svg.current,rect=element?.getBoundingClientRect(),clip=element?.parentElement?.getBoundingClientRect();return !!rect&&!!clip&&e.clientX>=Math.max(rect.left,clip.left)&&e.clientX<=Math.min(rect.right,clip.right)&&e.clientY>=Math.max(rect.top,clip.top)&&e.clientY<=Math.min(rect.bottom,clip.bottom);}
  function updatePointer(e:PointerEvent){const g=gesture.current;if(!g||g.pointer!==e.pointerId)return;
    if(!sameGesture(g,e.pointerId,view.revision,safe)){suppressClick.current=true;cancelPointer(e);return;}
    if(!g.moved&&!moved(g,e.clientX,e.clientY))return;
    if(!g.moved&&g.kind==="hand")chooseHand(g.tile);
    g.moved=true;e.preventDefault();const point=pointFor(e);if(!point)return;
    const inside=insideBoard(e);
    g.snap=inside?magnetic(g.choices,point,g.snap):null;g.branch=inside?magnetic(g.branches,point,g.branch):null;
    setHover(g.snap);setPointerPreview({revision:g.revision,tile:g.tile,kind:g.kind,x:e.clientX,y:e.clientY,branch:g.branch});
  }
  function endPointer(e:PointerEvent){const g=gesture.current;if(!g||g.pointer!==e.pointerId)return;
    if(!sameGesture(g,e.pointerId,view.revision,safe)){suppressClick.current=true;cancelPointer(e);return;}
    if(g.moved){suppressClick.current=true;const point=pointFor(e),inside=insideBoard(e);
      if(g.kind==="hand"&&reorderAt(g.tile,e.clientX,e.clientY)){setDraft({...draft,tile:null});}else if(inside&&point){if(g.kind==="hand"){const snap=magnetic(g.choices,point,g.snap);if(snap)choose(snap);}else{const branch=magnetic(g.branches,point,g.branch);if(branch)setHints(branch.hints);}}}
    cancelPointer(e);
  }
  const [tailHint,setTailHint]=useState<{identity:string;revision:number;tile:Tile}|null>(null);
  useEffect(()=>{
    if(!tailHint)return;
    const timer=window.setTimeout(()=>setTailHint(null),5000);
    return()=>window.clearTimeout(timer);
  },[tailHint]);
  function doubleClickHand(tile:Tile){
    if(!safe||!stagedLayout||!eligibleHand(tile)||busyRef.current||suppressClick.current)return;
    const moves=possible.filter(move=>move.tile===tile&&openingSide(move.end,stagedBoard));
    const resolution=resolveMatchingMove(moves,targets(stagedLayout,stagedBoard,tile,possible,topology,stockPresent),obj(data.ends));
    if(resolution.kind==="unique"&&resolution.snap){choose(resolution.snap);return;}
    chooseHand(tile);
    if(resolution.kind==="ambiguous")setTailHint({identity:draftIdentity,revision:view.revision,tile});
    else if(resolution.kind==="unavailable")setError("Выберите место на столе вручную.");
  }
  function clickHand(tile:Tile,detail:number){if(detail!==0&&suppressClick.current){suppressClick.current=false;return;}if(detail>1)return;if(selected===tile){setDraft({...draft,tile:null});setHover(null);}else chooseHand(tile);}
  function clickBranch(tile:Tile,detail:number){if(detail!==0&&suppressClick.current){suppressClick.current=false;return;}if(!layout)return;const choices=branchTargets(layout,parsed.board,tile,topology,stockPresent),current=layout.tiles.find(p=>p.row.tile===tile);const next=choices.find(c=>c.placed.direction!==current?.direction);if(next)setHints(next.hints);}
  useEffect(()=>{
    if(!sound){
      const context=audio.current;
      audio.current=null;
      if(context)void context.close().catch(()=>undefined);
      return;
    }
    function unlock(){
      try{
        const context=audio.current??new AudioContext();
        audio.current=context;
        if(context.state!=="running")void context.resume().catch(()=>undefined);
      }catch{/* Sound is optional on devices without Web Audio. */}
    }
    if(navigator.userActivation?.hasBeenActive)unlock();
    window.addEventListener("pointerup",unlock);
    window.addEventListener("keydown",unlock);
    return()=>{
      window.removeEventListener("pointerup",unlock);
      window.removeEventListener("keydown",unlock);
    };
  },[sound]);
  function resetVisualization(){
    // Only local presentation state: never reset an authorized game draft or media.
    if(gesture.current){suppressClick.current=true;cancelPointer();}
    setSound(true);flights.current.cancel();setMode("tilt");setSeating("around");setIvory(false);setConcentrate(false);setAnimate(true);setSort("desc");setDoublesFirst(false);setHighTop(false);setBackgroundDim(75);setSurface("pine");setTableOpacity(100);setTableDim(0);setAutoAlign(true);setHints({});setReflow(false);setManualOrder(null);setTableZoom(100);
  }
  useEffect(()=>()=>{const g=gesture.current;gesture.current=null;if(g&&g.capture.hasPointerCapture(g.pointer))g.capture.releasePointerCapture(g.pointer);const context=audio.current;audio.current=null;if(context)void context.close().catch(()=>undefined);},[]);
  const roundNo=integer(stockView.round);
  const [impactState,setImpactState]=useState<{revision:number;round:number;tiles:Tile[];closed:Tile[]}>({revision:view.revision,round:roundNo,tiles:parsed.board.map(r=>r.tile),closed:[]});
  if(safe&&(impactState.revision!==view.revision||impactState.round!==roundNo)){const prefix=impactState.round===roundNo&&impactState.tiles.every((t,i)=>parsed.board[i]?.tile===t);setImpactState({revision:view.revision,round:roundNo,tiles:parsed.board.map(r=>r.tile),closed:prefix?parsed.board.slice(impactState.tiles.length).filter(r=>r.closed).map(r=>r.tile):[]});}
  const closedImpact=animate&&safe&&impactState.revision===view.revision?impactState.closed:[];
  const impactPoints=layout?.tiles.filter(p=>closedImpact.includes(p.row.tile))??[];
  const fish=phase==="review"&&obj(stockView.last_round).reason==="fish";
  const motionRound=`${integer(stockView.round)}:${integer(stockView.deal_attempt)}`;
  const moveActor=typeof stockView.last_player==="string"?stockView.last_player:null;
  const currentTurn=typeof stockView.turn==="string"?stockView.turn:null;
  useDominoGoat(sceneRef,{activity:view.activity_id,scope:draftIdentity,revision:view.revision,round:roundNo,attempt:integer(stockView.deal_attempt),authorized:fresh&&!!connection&&!workspace?.recovering&&view.lifecycle==="running"&&session.lifecycle==="running"&&boardVisible&&!parsed.error,phase,voting:!!stockView.vote,direction:session.config?.direction,active,turn:currentTurn,lastPlayer:moveActor,stock:integer(stockView.stock_count,-1),board:parsed.board},events,animate,sound,audio);
  useLayoutEffect(()=>{
    const engine=flights.current;
    if(!safe||!boardVisible||!animate){engine.cancel();flightPrevious.current=null;return;}
    const next:BoardSnapshot={round:motionRound,revision:view.revision,board:parsed.board,turn:currentTurn};
    const previous=flightPrevious.current;flightPrevious.current=next;
    if(previous?.round!==next.round)engine.cancel();else engine.retain(next.board);
    if(animate&&moveActor&&sceneRef.current&&flightLayer.current)engine.play(sceneRef.current,flightLayer.current,arrivalTiles(previous,next,moveActor),moveActor);
  },[safe,boardVisible,animate,motionRound,view.revision,parsed.board,currentTurn,moveActor]);
  useLayoutEffect(()=>{
    const engine=stockFlights.current,root=sceneRef.current;
    if(!root||!fresh||!connection||workspace?.recovering||view.lifecycle!=="running"||session.lifecycle!=="running"||!boardVisible||!animate||parsed.error){engine.reset();return;}
    engine.accept(root,{scope:draftIdentity,activity:view.activity_id,revision:view.revision,round:roundNo,attempt:integer(stockView.deal_attempt),phase,stock:integer(stockView.stock_count,-1)},events);
  },[fresh,connection,workspace?.recovering,view.lifecycle,session.lifecycle,boardVisible,animate,parsed.error,draftIdentity,view.activity_id,view.revision,roundNo,stockView.deal_attempt,phase,stockView.stock_count,events]);
  useEffect(()=>{
    const engine=flights.current,stockEngine=stockFlights.current;
    const reset=()=>stockEngine.reset();
    const motion=window.matchMedia("(prefers-reduced-motion: reduce)");
    motion.addEventListener("change",reset);document.addEventListener("visibilitychange",reset);
    return()=>{engine.cancel();stockEngine.reset();motion.removeEventListener("change",reset);document.removeEventListener("visibilitychange",reset);};
  },[]);
  useEffect(()=>{
    if(!safe){if(!boardVisible)lastAudio.current=null;return;}
    const previous=lastAudio.current;lastAudio.current={round:motionRound,board:parsed.board,fish};const context=audio.current;
    if(!sound||!context||!previous||document.visibilityState==="hidden")return;
    if(fish&&!previous.fish)playDominoSound(context,"fish");
    if(motionRound!==previous.round&&phase==="dealing")playDominoSound(context,"shuffle");
    else if(motionRound===previous.round&&parsed.board.length>previous.board.length&&previous.board.every((p,i)=>p.tile===parsed.board[i]?.tile)){
      const added=parsed.board.slice(previous.board.length);playDominoSound(context,added.some(p=>p.closed)?"closed":added.some(p=>p.tile[0]===p.tile[2])?"double":"tile",animate ? .76 : 0);
    }
  },[safe,boardVisible,sound,motionRound,parsed.board,fish,phase,animate]);
  useLayoutEffect(()=>{const g=gesture.current;if(g&&(!safe||g.revision!==view.revision||g.identity!==draftIdentity||g.choices.length>0&&!placeAuthority)){gesture.current=null;suppressClick.current=true;if(g.capture.hasPointerCapture(g.pointer))g.capture.releasePointerCapture(g.pointer);}},[safe,view.revision,draftIdentity,placeAuthority]);
  const name=(id:string)=>{const seat=view.seats.find(s=>s.seat_id===id);return workspace?.people.find(p=>p.id===seat?.participant_id)?.nickname??(id.startsWith("team_")?`Команда ${id.slice(5)}`:id==="game_master"?"Ведущий":`Игрок ${seat?seat.order+1:id.replace("seat_","")}`);};
  const profileHand=integer(obj(obj(session.config?.profiles)[String(active.length)]).hand,active.length===6?4:active.length===5?5:7);
  const actionSeats=Array.isArray(stockView.action_seats)?strings(stockView.action_seats):phase==="dealing"?active.filter(id=>integer(obj(stockView.hand_counts)[id])<profileHand):["opening","playing"].includes(phase)&&typeof stockView.turn==="string"?[stockView.turn]:[];
  const mine=view.viewer_seat_id,orderedSeats=[...view.seats].sort((a,b)=>{const ai=active.indexOf(a.seat_id),bi=active.indexOf(b.seat_id);return (ai<0?99+a.order:ai)-(bi<0?99+b.order:bi);});
  const fadeHand=handPlacementKnown({safe,ownTurn:!!mine&&actionSeats.includes(mine)&&view.lifecycle==="running"&&session.lifecycle==="running"&&!stockView.vote,phase,canPlace,legalCount:legal.length,selectionOpen});
  const decisionSeat=decisionHighlightSeat({safe,running:view.lifecycle==="running"&&session.lifecycle==="running",voting:!!stockView.vote,phase,turn:stockView.turn,active,actionSeats});
  const ownIndex=orderedSeats.findIndex(s=>s.seat_id===mine),opponents=(ownIndex<0?orderedSeats:[...orderedSeats.slice(ownIndex+1),...orderedSeats.slice(0,ownIndex)]),avatar=(seat:typeof view.seats[number],self=false,position?:string)=>{const p=workspace?.people.find(x=>x.id===seat.participant_id);const profile=workspace?.profiles.find(x=>x.public_id===seat.participant_id);const nickname=profile?.display_name??p?.nickname??name(seat.seat_id);const media=workspace?.media;const stream=p?.self?media?.local:p?media?.remote[p.id]:undefined;const cam=p?.self?media?.camera:media?.state?.peers.find(x=>x.id===p?.id)?.camera;const counterActive=boardVisible&&obj(stockView.counter).target===seat.seat_id;
    const counterStart=view.actions.some(a=>a.action==="counter_start"),counterCancel=view.actions.some(a=>a.action==="counter_cancel");
    const team=String(teams[seat.seat_id]??seat.seat_id),trophy=boardVisible&&strings(stockView.previous_company_losers).includes(seat.participant_id??"");return <article key={seat.seat_id} className={styles.avatar} data-position={position} data-seat={seat.seat_id} data-turn={boardVisible&&actionSeats.includes(seat.seat_id)} data-decision-active={decisionSeat===seat.seat_id} data-retired={boardVisible&&active.length>0&&!active.includes(seat.seat_id)}><div className={styles.video}><PlayerAvatarMedia stream={stream} camera={cam} photo={profile?.photo_url} name={nickname} diagnostics={workspace?.showFps?media:undefined}/><div className={styles.avatarCaption}><strong>{nickname}</strong><span className={styles.avatarScore}>{boardVisible&&stockView.first_player===seat.seat_id&&parsed.board[0]&&<span className={styles.firstTile} title="Ходил(а) первый(ая)" aria-label={`Ходил(а) первый(ая): ${parsed.board[0].tile}`}><TileIcon tile={parsed.board[0].tile} ivory={ivory} vertical/></span>}{boardVisible?`${integer(scores[team])} / ${integer(stockView.target,125)}`:"—"}</span></div>{boardVisible&&actionSeats.includes(seat.seat_id)&&<div className={styles.thinkingBadge}><ThinkingClock key={`${seat.seat_id}:${String(stockView.thinking_started_at_ms??"")}:${String(obj(stockView.counter).remaining_ms??"")}:${view.lifecycle}:${!!stockView.vote}`} ring since={typeof stockView.thinking_started_at_ms==="number"?stockView.thinking_started_at_ms:undefined} serverNow={workspace?.serverNowMs} paused={view.lifecycle!=="running"||!!stockView.vote} remaining={obj(stockView.counter).target===seat.seat_id&&typeof obj(stockView.counter).remaining_ms==="number"?Number(obj(stockView.counter).remaining_ms):undefined} charged={integer(obj(stockView.counter).charged)}/></div>}{boardVisible&&stockView.turn===seat.seat_id&&(counterActive||counterStart||counterCancel)&&<GameIconButton className={styles.counterAlarm} disabled={!safe||busy||!(counterStart||counterCancel)} label={counterCancel?"Снять со счётчика":counterActive?"Счётчик включён":"Поставить на счётчик"} onClick={()=>send(counterCancel?"counter_cancel":"counter_start")}>
      <svg data-counter-active={counterActive} data-ticking={counterActive&&decisionSeat===seat.seat_id} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 3h14M5 21h14M7 3v3c0 3 5 5 5 6s-5 3-5 6v3M17 3v3c0 3-5 5-5 6s5 3 5 6v3"/><path d="M9 6h6l-3 3zM9 18l3-3 3 3z" fill="currentColor" stroke="none"/></svg>
    </GameIconButton>}{trophy&&<span className={styles.goatTrophy} title="Проиграл(а) предыдущую партию в этой компании" role="img" aria-label="Проиграл(а) предыдущую партию в этой компании"/>}<div className={styles.avatarControls}>{self?(boardVisible?workspace?.controls:null):p&&media&&<AvatarMicControl person={p} view={media} onModerate={boardVisible?workspace?.moderateMic:undefined}/>}</div></div></article>;};
  const own=view.seats.find(s=>s.seat_id===mine);
  const result=obj(data.result),vote=obj(data.vote),feedback=obj(data.undo_feedback);
  const feedbackKey=safe&&feedback.actor===mine&&typeof feedback.at_ms==="number"&&typeof feedback.approved==="boolean"?`${view.activity_id}:${feedback.at_ms}:${feedback.approved}`:null;
  const [undoNotice,setUndoNotice]=useState<{seen:string|null;text:string}>({seen:feedbackKey,text:""});
  if(safe&&vote.kind==="undo_request"&&vote.actor===mine&&undoNotice.seen!==null)setUndoNotice({seen:null,text:""});
  if(feedbackKey&&undoNotice.seen!==feedbackKey)setUndoNotice({seen:feedbackKey,text:feedback.approved===true?"Тебя простили, переходи":"Тебе не разрешили переходить"});
  useEffect(()=>{if(!undoNotice.text)return;const id=window.setTimeout(()=>setUndoNotice(old=>({...old,text:""})),6500);return()=>window.clearTimeout(id);},[undoNotice.seen,undoNotice.text]);
  const finishOpen=boardVisible&&phase==="completed"&&obj(stockView.result).final===true&&!openNotebook&&workspace?.finish!==null;
  const visibleOpponents=opponents.filter(s=>!boardVisible||!active.length||active.includes(s.seat_id));
  const positions=opponentPositions(visibleOpponents.length);
  // Workspace people are already filtered by the authoritative activity scope.
  // Spectators never become seats, receive a hand or participate in turn order.
  const spectators=workspace&&!workspace.recovering&&connection?workspace.people.filter(person=>!view.seats.some(seat=>seat.participant_id===person.id)):[];
  const showStock=integer(stockView.stock_count)>0&&(stockView.phase==="dealing"||Array.isArray(stockView.board));
  const stockDock=showStock&&stockView.phase!=="dealing";
  const layoutSlots=strings(stockView.stock_layout);
  const paperVisible=(safe||streamed&&!workspace?.recovering&&!!connection)&&Array.isArray(stockView.notebook)&&(view.role==="player"||view.role==="game_master");
  const canOpenPaper=safe&&paperVisible;
  usePaperLift(sceneRef,openNotebook&&canOpenPaper);
  useEffect(()=>{if(!openNotebook||!canOpenPaper)return;const close=(e:KeyboardEvent)=>{if(e.key==="Escape"&&!sceneRef.current?.querySelector("dialog[data-score-reversal][open]"))setOpenNotebook(false);};document.addEventListener("keydown",close);return()=>document.removeEventListener("keydown",close);},[openNotebook,canOpenPaper]);
  const settings=<div className={styles.menuSettings}><CycleSetting label="Игровое поле" value={mode} options={[["flat","2D"],["tilt","2,5D"],["realistic","2,5D реалистичный"]]} onChange={value=>{flights.current.cancel();setMode(value);}}/><CycleSetting label="Расположение игроков" value={seating} options={[["around","Вокруг стола"],["row","В ряд"]]} onChange={setSeating}/><CycleSetting label="Цвет костяшек" value={ivory?"ivory":"white"} options={[["white","Белые"],["ivory","Слоновая кость"]]} onChange={value=>setIvory(value==="ivory")}/><RoomSwitch className={styles.visualSwitch} label="Компактные аватары" checked={concentrate} onChange={setConcentrate}/><RoomSwitch className={styles.visualSwitch} label="Звуки игры" checked={sound} onChange={setSound}/><RoomSwitch className={styles.visualSwitch} label="Анимация" checked={animate} onChange={setAnimate}/><CycleSetting label="Сортировка" value={sort} options={[["desc","От большего к меньшему"],["asc","От меньшего к большему"]]} onChange={v=>{setSort(v);setManualOrder(null);}}/><RoomSwitch className={styles.visualSwitch} label="Дубли первые" checked={doublesFirst} onChange={value=>{setDoublesFirst(value);setManualOrder(null);}}/><CycleSetting label="Старшая половина" value={highTop?"top":"bottom"} options={[["top","Сверху"],["bottom","Снизу"]]} onChange={value=>setHighTop(value==="top")}/><CycleSetting label="Поверхность стола" value={surface} options={[["pine","Сосна"],["spain2026","Скатерть Испания-2026"],["felt","Зелёное сукно"],["walnut","Тёмный орех"],["slate","Графитовый сланец"],["leather","Тёмно-коричневая кожа"]]} onChange={setSurface}/><label>Прозрачность стола · {100-tableOpacity}%<input type="range" min={0} max={85} step={5} value={100-tableOpacity} onChange={e=>setTableOpacity(100-Number(e.target.value))}/></label><label>Затемнение фона стола · {tableDim}%<input type="range" min={0} max={85} step={5} value={tableDim} onChange={e=>setTableDim(Number(e.target.value))}/></label><label>Затемнение заднего фона · {backgroundDim}%<input type="range" min={0} max={85} step={5} value={backgroundDim} onChange={e=>setBackgroundDim(Number(e.target.value))}/></label><GameButton onClick={resetVisualization}>Восстановить исходные настройки</GameButton></div>;
  const gameMenu=<GameMenu items={[{id:"manage",icon:"manage",label:"Управление партией",shortLabel:"Управление",content:<>{safe&&workspace?.menu}{safe&&data.round_auto_pending!==true&&allowed.has("confirm_round")&&<GameButton onClick={()=>send("confirm_round")}>Завершить старую запись</GameButton>}{safe&&data.round_auto_pending!==true&&allowed.has("next_round")&&<GameButton onClick={()=>send("next_round")}>Продолжить сохранённую партию</GameButton>}{safe&&allowed.has("redeal_request")&&<GameButton onClick={()=>send("redeal_request")}>Пересдача по согласию всех игроков</GameButton>}{!own&&safe&&workspace?.controls}</>},{id:"settings",icon:"palette",label:"Визуализация",shortLabel:"Вид",content:settings},{id:"rules",icon:"diagnostics",label:"Правила и история",shortLabel:"Правила",content:<><DominoRulesReview config={session.config??{}}/><GameButton disabled={!canOpenPaper} onClick={()=>setOpenNotebook(true)}>Листок счёта</GameButton></>}]} actions={<>{safe&&workspace?.nextWish}{workspace?.leave&&<GameButton onClick={workspace.leave}><RoomIcon name="door"/> В гостиную</GameButton>}{!workspace?.renderHeader&&workspace?.exitHref&&<Link className={chrome.exit} href={workspace.exitHref} onClick={e=>{if(workspace.exit){e.preventDefault();workspace.exit();}else if(workspace.onExitIntent?.()===false)e.preventDefault();}}><RoomIcon name="exit"/> EXIT</Link>}</>}/>;
  return <RealisticTileContext.Provider value={mode==="realistic"}><section ref={sceneRef} className={`${styles.scene} ${chrome.dominoTheme}`} data-unified-room-chrome={!!workspace?.renderHeader||undefined} data-seating={seating} data-concentrate={concentrate} data-animate={animate} data-mode={mode} data-theme="spain2023_glass_amber" data-paper-open={openNotebook&&canOpenPaper} data-opponent-count={visibleOpponents.length} style={{"--domino-scale":zoom/100,"--domino-table-scale":activityTableScale(zoom),"--kitchen-dim":backgroundDim/100,"--table-opacity":tableOpacity/100,"--table-dim":tableDim/100} as CSSProperties} aria-label="Домино — испанская кухня" aria-busy={!safe}>
    {workspace?.renderHeader?workspace.renderHeader("ДОМИНО · версия «Испания-2023»",gameMenu):<header className={styles.toolbar}><strong>· ДОМИНО · версия «Испания-2023»</strong>{gameMenu}</header>}
    <div className={styles.playStage} data-domino-play-stage="true">
    <div className={styles.opponents} style={{"--opponents":Math.max(1,visibleOpponents.length)} as CSSProperties}>{visibleOpponents.map((s,i)=>avatar(s,false,positions[i]))}</div>
    <div className={styles.table} data-goat-table="true" data-mode={mode} data-surface={surface}><div className={styles.tableHeader}><div className={styles.gameStatus}><span className={styles.statusPill} role="status"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/></svg>{!boardVisible?"Синхронизация…":((!safe||dominoTurnAuthorityMissing(view))&&["opening","playing"].includes(phase)&&stockView.turn===mine)?"Синхронизация управления…":session.lifecycle==="paused"?"Партия приостановлена · ожидаем участников":actionSeats.length?(["opening","playing"].includes(phase)&&!stockView.vote?(actionSeats.includes(mine??"")?"Ваш ход":`Ходит: ${actionSeats.map(name).join(", ")}`):`Ожидаем: ${actionSeats.map(name).join(", ")}`):phase==="playing"?"Игра":labels[phase]??phase}</span>{safe&&phase==="dealing"&&<small>{stockAction==="deal_pick"?`Выбери костяшки · осталось ${dealLimit}`:"Ожидание других игроков"}</small>}{safe&&fish&&<small>Рыба! · Подсчёт оставшихся очков</small>}{safe&&phase==="review"&&!fish&&<small>Раздача завершена</small>}{safe&&["review","between"].includes(phase)&&typeof data.round_auto_remaining_ms==="number"&&<RoundCountdown key={`${draftIdentity}:${roundNo}:${data.round_hold_by??""}:${view.lifecycle}`} remaining={data.round_auto_remaining_ms} running={view.lifecycle==="running"} final={result.final===true} holder={typeof data.round_hold_by==="string"?name(data.round_hold_by):null} shuffle={allowed.has("shuffle_now")?()=>send("shuffle_now"):undefined} hold={allowed.has("hold_auto_deal")?()=>send("hold_auto_deal"):undefined}/>}{reflow&&<small>Перетащи выложенную костяшку, чтобы повернуть весь присоединённый участок. Нажатие переключает допустимый поворот. Игровой ход не меняется.</small>}{layout?.expanded&&<small role="status">Расширенная раскладка: сложное ветвление требует дополнительного пространства.</small>}{parsed.error||!layout?<small role="alert">Не удалось разместить поле. Игровые связи сохранены. Включи автоматическое выравнивание.</small>:null}{error&&(recoveryRevision===null||recoveryError)&&<small role="alert">{error}</small>}{awaitingProjection&&<small role="status">Ожидаем подтверждённое состояние партии…</small>}{recoveryError&&<small role="status">Проверяем состояние партии. Новый ход заблокирован до синхронизации.</small>}{(recoveryError||awaitingProjection&&stalledReceipt===waitingRevision)&&workspace?.recover&&<GameButton onClick={workspace.recover}>Восстановить связь с игрой</GameButton>}{safe&&undoNotice.text&&<small className={styles.undoFeedback} role="status">{undoNotice.text}</small>}{safe&&selected&&snaps.some(s=>s.reflow)&&<div className={styles.inline}>{snaps.filter(s=>s.reflow).map(s=><button type="button" key={`${s.end}:${s.bend}`} onClick={()=>choose(s)}>{s.end??"Начало"} · {s.bend===0?"Прямо":s.bend===-1?"Налево":"Направо"}{s.reflow?" · перестроить":""}</button>)}</div>}</div><div className={styles.boardHead}><div className={styles.boardTools}><div className={styles.boardZoom} role="group" aria-label="Масштаб игрового поля"><GameIconButton label="Уменьшить игровое поле" disabled={tableZoom<=15} onClick={()=>setTableZoom(v=>boardZoom(v-10))}>−</GameIconButton><GameButton data-board-zoom-value="true" title="Сбросить масштаб игрового поля" onClick={()=>setTableZoom(100)}>{tableZoom}%</GameButton><GameIconButton label="Увеличить игровое поле" disabled={tableZoom>=180} onClick={()=>setTableZoom(v=>boardZoom(v+10))}>+</GameIconButton><GameIconButton label="Вместить все костяшки" disabled={!clipped} onClick={fitTable}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/></svg></GameIconButton></div><GameIconButton label="Размотать ветвь" aria-pressed={reflow} onClick={()=>{setAutoAlign(false);setReflow(v=>!v);}}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 19V7a2 2 0 0 1 2-2h12m-5-4 5 4-5 4M5 12h7v7m-4-4 4 4 4-4"/></svg></GameIconButton><GameIconButton label="Автоматическое выравнивание костяшек на столе" aria-pressed={autoAlign} onClick={()=>{setAutoAlign(v=>!v);setHints({});setReflow(false);}}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 5h18M3 19h18M7 8v8m5-8v8m5-8v8"/></svg></GameIconButton></div></div>
      </div>{parsed.error||!layout?null:<div className={styles.boardScroll} data-stock-dock={stockDock}><div ref={boardViewport} className={styles.boardViewport}><svg ref={svg} className={styles.board} viewBox={metrics.frame.join(" ")} style={{width:"100%",height:"100%"}} aria-label="Игровое поле">{(stagedLayout??layout).tiles.filter(p=>!draft.group.some(g=>g.tile===p.row.tile)).map(p=><PlacedTile key={p.row.tile} p={p} ivory={ivory} impact={closedImpact.includes(p.row.tile)} bounce={!closedImpact.includes(p.row.tile)&&impactPoints.some(q=>Math.hypot(q.near.x-p.near.x,q.near.y-p.near.y)<3.5)} onClick={safe&&reflow&&!draft.group.length&&p.row.parent!==null?detail=>clickBranch(p.row.tile,detail):undefined} onPointerDown={safe&&reflow&&!draft.group.length&&p.row.parent!==null?e=>beginPointer(e,p.row.tile,"branch"):undefined} onPointerMove={updatePointer} onPointerUp={endPointer} onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer}/>)}{safe&&parsed.board.length===1&&Array.from(layout.ports.entries()).filter(([id])=>openingSide(id,parsed.board)).map(([id,port])=>{const dx=[1,0,-1,0][port.direction],dy=[0,1,0,-1][port.direction];const x=port.anchor.x+.5,y=port.anchor.y+.5;return <path key={id} d={`M${x+dx*.58} ${y+dy*.58}l${dx*.6} ${dy*.6}`} stroke="#fff4d8" strokeWidth=".045" strokeDasharray=".10 .09" opacity=".7" pointerEvents="none"/>;})}{safe&&draft.group.map(g=><PlacedTile key={`draft:${g.tile}`} p={stagedLayout?.tiles.find(p=>p.row.tile===g.tile)??g.placed} ivory={ivory} ghost active/>)}{safe&&snaps.filter(s=>!s.reflow).map(s=><PlacedTile key={`${s.end}:${s.bend}`} p={s.placed} ivory={ivory} ghost active={visibleHover?.end===s.end&&visibleHover.bend===s.bend} magnet={!!visibleHover&&visibleHover.end===s.end&&visibleHover.bend===s.bend} description={`Положить ${s.tile} ${s.bend===0?"прямо":s.bend===-1?"налево":"направо"} · ${s.end??"начало"}`} onClick={()=>choose(s)}/>)}{preview?.kind==="branch"&&preview.branch&&<g pointerEvents="none" opacity=".75">{preview.branch.layout.tiles.map(p=><PlacedTile key={p.row.tile} p={p} ivory={ivory} ghost active/>)}</g>}</svg></div>{boardVisible&&animate&&fish&&<div className={styles.fishEffect} key={`fish:${roundNo}`} aria-hidden="true"><svg viewBox="0 0 140 75"><path d="M20 37 2 14v46z" fill="#a8b5a5" stroke="#374d48" strokeWidth="2"/><path d="M18 37Q55 -3 120 23Q145 36 120 51Q55 77 18 37" fill="#c6d5c1" stroke="#374d48" strokeWidth="2"/><path d="M73 20q-12 17 0 34M93 28q-10 10 0 20" fill="none" stroke="#657c71" strokeWidth="2"/><circle cx="115" cy="31" r="5" fill="#172925"/><circle cx="116" cy="29.5" r="1.6" fill="white"/><path d="m126 42 8 1" stroke="#374d48" strokeWidth="2"/></svg><span>Приплыли!</span></div>}{showStock&&<StockTiles key={`${integer(stockView.round)}:${integer(stockView.deal_attempt)}`} docked={stockDock} slots={stock} layoutSlots={layoutSlots.length?layoutSlots:strings(stockView.stock_slots)} count={integer(stockView.stock_count)} round={integer(stockView.round)*21+integer(stockView.deal_attempt)} action={manualStock?stockAction:null} revision={view.revision} ivory={ivory} enabled={safe&&!!stockAction&&manualStock&&!busy&&stockPending!==view.revision} selected={draft.slots} limit={dealLimit} handRef={handRef} toggle={slot=>setDraft({...draft,slots:draft.slots.includes(slot)?draft.slots.filter(x=>x!==slot):draft.slots.length<dealLimit?[...draft.slots,slot]:draft.slots})} take={takeStock} onManualStart={markManualDeal}/>}</div>}

    {finishOpen&&<dialog open className={styles.finishCard} aria-label="Результат партии"><h2>Партия завершена</h2><p>Победители: {strings(obj(stockView.result).winners).map(name).join(", ")||"нет"}</p><ol>{Object.entries(obj(obj(stockView.result).places)).sort((a,b)=>Number(a[1])-Number(b[1])).map(([id,place])=><li key={id}><span>{String(place)}. {name(id)}</span><strong>{String(scores[id]??0)} очков</strong></li>)}</ol>{workspace?.finish}{!workspace?.finish&&<div className={styles.promptActions}>{workspace?.leave&&<GameButton onClick={workspace.leave}>Вернуться в гостиную</GameButton>}{workspace?.exit&&<GameButton onClick={workspace.exit}>Покинуть проект</GameButton>}</div>}<GameButton disabled={!canOpenPaper} onClick={()=>setOpenNotebook(true)}>Листок счёта</GameButton></dialog>}
    </div></div>
    <div className={styles.bottom}>{own?avatar(own,true):<div className={styles.viewer}> {view.role==="game_master"?"Ведущий":"Зритель"}</div>}<div className={styles.handArea} data-hand-syncing={!safe}><div className={styles.handActions}>{safe&&<GamePromptLayer>
      <div className={styles.handTools}>{allowed.has("undo_request")&&<GameIconButton className={styles.undoIcon} label="Попросить отмену последнего хода" onClick={()=>send("undo_request")}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 4 3 10l6 6M3 10h10a6 6 0 0 1 0 12h-3"/></svg></GameIconButton>}</div>
      {allowed.has("place")&&tailHint?.identity===draftIdentity&&tailHint.revision===view.revision&&tailHint.tile===selected&&!draft.group.length&&<GamePrompt kind="hint" label="Выбор хвоста">Имеется несколько вариантов хода, выберите, к какому хвосту хотите добавить костяшку.</GamePrompt>}
      {allowed.has("place")&&draft.group.length>0&&<GamePrompt kind={draft.prompt==="close"?"confirmation":"action"} label="Выбор дублей" className={styles.actionPrompt}><div className={styles.promptHeading}><strong>{draft.prompt==="more"?"Вы можете положить сразу несколько дублей":draft.prompt==="select"?"Выбери ещё один допустимый дубль":draft.group.length===1?"Хотите закрыть дубль?":"Закрыть выбранные дубли?"}</strong><GameIconButton className={styles.cancelChoice} label="Отменить выбор" onClick={()=>setDraft(emptyDraft(view.revision))}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></GameIconButton></div><div className={styles.promptActions}>
        {draft.prompt==="more"&&<><GameButton onClick={()=>setDraft({...draft,prompt:"select"})}>Добавить ещё дубль</GameButton><GameButton onClick={()=>askClose(draft.group)}>{draft.group.length===1?"Походить одним дублем":"Завершить выбор дублей"}</GameButton></>}
        {draft.prompt==="select"&&<GameButton onClick={()=>askClose(draft.group)}>Завершить выбор дублей</GameButton>}
        {draft.prompt==="close"&&<><GameButton onClick={()=>finishGroup(draft.group,true)}>{draft.group.length===1?"Закрыть дубль":draft.group.length===2?"Закрыть оба дубля":`Закрыть ${draft.group.length} дубля`}</GameButton><GameButton onClick={()=>finishGroup(draft.group,false)}>{draft.group.length===1?"Оставить открытым":"Оставить дубли открытыми"}</GameButton></>}
      </div></GamePrompt>}
      {phase==="playing"&&stockAction==="draw"&&<GamePrompt kind="hint" label="Базар"><strong className={styles.marketHint}>Стучи копытом и отправляйся на базар!</strong></GamePrompt>}{stockAction&&stockAction!=="deal_pick"&&!manualStock&&<button type="button" disabled={busy} onClick={()=>send(stockAction)}>Взять из базара</button>}
      {allowed.has("redeal")&&<GamePrompt kind="confirmation" label="Пересдача" className={styles.redealNotice}><strong>{phase==="redeal_required"?"Первый ход невозможен. Необходима пересдача.":`У вас ${ownDoubles} дублей. Хотите запросить пересдачу?`}</strong><GameButton onClick={()=>send("redeal")}>{phase==="redeal_required"?"Пересдать":"Запросить пересдачу"}</GameButton></GamePrompt>}{stockAction==="deal_pick"&&draft.slots.length>1&&<GameButton disabled={busy||draft.slots.length>dealLimit||stockPending===view.revision} onClick={()=>takeStock(draft.slots)}>Взять выбранные ({draft.slots.length})</GameButton>}<div className={styles.inline}>{Object.entries(actions).filter(([a])=>allowed.has(a)&&a!=="redeal_request"&&a!=="redeal"&&a!=="confirm_round"&&a!=="next_round"&&!(a==="cancel_vote"&&vote.kind==="undo_request")&&!(a==="shuffle_seats"&&active.length<=2)).map(([a,l])=><button type="button" key={a} onClick={()=>send(a)}>{l}</button>)}{vote.kind==="undo_request"&&vote.actor===mine&&<GamePrompt kind="action" label="Запрос переходить"><span>Вы попросили переходить. Ждите ответ от соперников</span>{allowed.has("cancel_vote")&&<GameIconButton className={styles.cancelChoice} label="Отозвать просьбу переходить" onClick={()=>send("cancel_vote")}>×</GameIconButton>}</GamePrompt>}{allowed.has("vote")&&<GamePrompt kind="confirmation" label="Голосование" className={styles.votePrompt}><strong>{vote.kind==="undo_request"&&typeof vote.actor==="string"?`${name(vote.actor)} просит переходить`:vote.kind==="redeal_request"&&typeof vote.actor==="string"?`${name(vote.actor)} предлагает пересдачу`:vote.kind==="swap_request"&&typeof vote.actor==="string"?`${name(vote.actor)} предлагает обмен местами`:"Согласны с предложением?"}</strong><div><GameButton onClick={()=>send("vote",{approve:true})}>Согласен</GameButton><GameButton onClick={()=>send("vote",{approve:false})}>Против</GameButton></div></GamePrompt>}{active.length>2&&allowed.has("swap_request")&&<><select aria-label="Обмен местами" value={swap} onChange={e=>setSwap(e.target.value)}><option value="">Обмен местами</option>{active.filter(id=>id!==mine).map(id=><option key={id} value={id}>{name(id)}</option>)}</select><button type="button" disabled={!swap||!active.includes(swap)} onClick={()=>send("swap_request",{target:swap})}>Предложить</button></>}</div>{phase==="dealing"&&allowed.has("deal_pick")&&dealLimit>0&&<GamePrompt kind="action" label="Раздача костяшек" className={styles.dealHint}><GameButton disabled={busy||stockPending===view.revision||!stock.length} onClick={()=>{markManualDeal();takeStock(randomStock(stock,dealLimit));}}>Выбрать автоматически{manualDeal!==dealScope?` (${dealCountdown})`:""}</GameButton></GamePrompt>}</GamePromptLayer>}</div>{handVisible?<div className={styles.hand} ref={handRef} aria-label="Мои костяшки" data-empty={!displayHand.length} data-dealing={phase==="dealing"} data-deal-target={dealTarget} aria-describedby={dealTarget?dealHintId:undefined} style={{"--hand-count":Math.max(1,displayHand.length)} as CSSProperties}>{dealTarget&&<span id={dealHintId} className={styles.dealTargetHint}>Перетащи сюда костяшки или дважды кликни по закрытой костяшке</span>}{displayHand.map(tile=><button key={tile} type="button" className={styles.tileButton} data-new={handMotion.revision===view.revision&&handMotion.added.includes(tile)} aria-label={`Костяшка ${tile}`} aria-pressed={selected===tile} disabled={!safe} data-playable={eligibleHand(tile)} data-raised={fadeHand&&eligibleHand(tile)} data-dimmed={fadeHand&&!eligibleHand(tile)&&!draft.group.some(g=>g.tile===tile)} data-hand-tile={tile} data-staged={draft.group.some(g=>g.tile===tile)} onKeyDown={e=>{if(e.altKey&&(e.key==="ArrowLeft"||e.key==="ArrowRight")){e.preventDefault();reorder(tile,displayHand.indexOf(tile)+(e.key==="ArrowLeft"?-1:1));}}} onPointerDown={e=>beginPointer(e,tile,"hand")} onPointerMove={updatePointer} onPointerUp={endPointer} onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer} onClick={e=>clickHand(tile,e.detail)} onDoubleClick={()=>doubleClickHand(tile)}><span className={styles.tileFront}><TileIcon tile={tile} ivory={ivory} vertical highTop={highTop}/></span>{handMotion.revision===view.revision&&handMotion.added.includes(tile)&&<span className={styles.tileBack}><TileIcon ivory={ivory} back vertical/></span>}</button>)}</div>:<div className={styles.handPlaceholder} aria-hidden="true"/>}</div></div>
      <aside className={styles.paper}><button type="button" className={styles.paperMini} data-paper-miniature="true" onClick={()=>setOpenNotebook(v=>!v)} disabled={!canOpenPaper} aria-label="Открыть листок счёта" aria-expanded={openNotebook}><span className={styles.paperTitle}>Счёт · {paperVisible?integer(stockView.target,125):"—"}</span>{paperVisible&&<span className={styles.miniTable}><span className={styles.miniRow}>{Object.keys(scores).map(id=><strong title={name(id)} key={id}>{name(id)}</strong>)}</span>{arr(stockView.notebook).map(obj).slice(-3).map(row=><span className={styles.miniRow} key={String(row.id)}>{Object.keys(scores).map(id=><span key={id}>{String(obj(row.delta)[id]??"—")}</span>)}</span>)}<span className={`${styles.miniRow} ${styles.miniTotal}`}>{Object.keys(scores).map(id=><strong key={id}>{String(scores[id])}</strong>)}</span></span>}</button></aside>
    {!!spectators.length&&workspace&&<section className={styles.spectators} data-domino-spectators="true" aria-label="Зрители"><strong>Зрители</strong>{spectators.map(person=>{const media=workspace.media,profile=workspace.profiles.find(p=>p.public_id===person.id);return <article key={person.id} data-spectator-avatar={person.id} className={styles.spectatorAvatar}><div className={styles.spectatorVideo}><PlayerAvatarMedia stream={person.self?media.local:media.remote[person.id]} camera={person.self?media.camera:media.state?.peers.find(peer=>peer.id===person.id)?.camera} photo={profile?.photo_url} name={person.nickname}/></div><div className={styles.spectatorName}>{person.nickname}{!person.self&&<AvatarMicControl person={person} view={media} onModerate={workspace.moderateMic}/>}</div></article>;})}</section>}
    {preview?.kind==="hand"&&!visibleHover&&<div aria-hidden="true" className={styles.dragTile} style={{left:preview.x,top:preview.y}}><TileIcon tile={preview.tile} ivory={ivory}/></div>}
    
    <div ref={flightLayer} className={styles.flightLayer} aria-hidden="true"/>
    {openNotebook&&canOpenPaper&&<div className={styles.paperOverlay}><button type="button" className={styles.paperShade} tabIndex={-1} aria-label="Закрыть листок снаружи" onClick={()=>setOpenNotebook(false)}/><Notebook key={`${view.activity_id}:${view.revision}:${view.controller_generation}`} view={view} slug={slug} connection={connection} submit={send} allowed={allowed} name={name} scores={scores} onClose={()=>setOpenNotebook(false)}/></div>}

  </section></RealisticTileContext.Provider>;
}
