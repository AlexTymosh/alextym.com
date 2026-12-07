"use client";

import {useEffect, useLayoutEffect, useRef, useState} from "react";
import type {ActivityCommand, AuthorizedView, CommandReceipt, JsonValue, SessionSummary, PresentationEvent} from "../wire.generated";
import {ReliableCommandDispatcher, commandFence} from "../reliable-command";
import {roomRequest} from "../../rooms/client";
import {failure} from "../../social/helpers";
import {readBoard, perimeter, canSendBasic, SIMPLE_ACTIONS, object, type Board, type Cell} from "./board-model";
import {cellLabel,readCity,type City} from "./city-model";
import {assetActions,buildBidTarget} from "./finance-model";
import {TradePanel,FinancialNotebook} from "./OligarchFinance.ru";
import {OligarchAvatars} from "./OligarchAvatars.ru";
import {OligarchEvents} from "./OligarchEvents.ru";
import {useOligarchScene} from "./use-oligarch-scene";
import {boardCamera,ZOOM_LEVELS,type CameraMode,type BoardZoom} from "./camera-model";
import {OligarchDiorama,BuildingLevel} from "./OligarchDiorama.ru";
import type {WorkspaceMedia} from "../PreferansSurface.ru";
import styles from "./oligarch.module.css";

type Props = {view:AuthorizedView; session:SessionSummary; fresh:boolean; slug:string; connection:string; onRefresh:()=>void; workspace?:WorkspaceMedia; events?:readonly PresentationEvent[]};
type Payload=Record<string,JsonValue>;
const NO_EVENTS:readonly PresentationEvent[]=[];
const kinds:Record<Cell["kind"],string>={start:"Старт",property:"Недвижимость",transport:"Транспорт",utility:"Коммунальные услуги",tax:"Налог",deck:"Событие",jail_visit:"Тюрьма",go_to_jail:"В тюрьму",rest:"Отдых"};
const labels:Record<string,string>={order_roll:"Бросок за очередь",roll:"Бросить кубики",end_turn:"Завершить ход",buy:"Купить",decline_purchase:"Отказаться — аукцион",jail_roll:"Попытка выйти",jail_pay:"Оплатить освобождение",auction_pass:"Пас на аукционе",debt_pay:"Погасить долг",counter_start:"Запустить счётчик",counter_cancel:"Отменить счётчик",build:"Строить",sell_building:"Продать улучшение",mortgage:"Заложить",redeem:"Выкупить",liquidate_group:"Ликвидировать улучшения",jail_card:"Использовать карту",auction_bid:"Ставка",trade_accept:"Принять",trade_cancel:"Отозвать",trade_decline:"Отклонить",declare_bankruptcy:"Объявить банкротство"};
const phases:Record<string,string>={initial_order:"Определение очереди",await_roll:"Бросок кубиков",await_jail_choice:"Решение в тюрьме",purchase_choice:"Покупка",auction:"Аукцион",debt_resolution:"Погашение долга",end_turn:"Конец хода",completed:"Партия завершена"};
const money=(n:number,currency:string)=>`${new Intl.NumberFormat("ru-RU").format(n)} ${currency}`;
const short=(n:number)=>new Intl.NumberFormat("ru-RU",{notation:"compact",maximumFractionDigits:1}).format(n);
const color=(n:number)=>`hsl(${(n*137.508+33)%360} 60% 48%)`;
const text=(v:unknown)=>typeof v==="string"?v:"";
const number=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)?v:null;
const name=(c:Cell,city:City|null)=>`${c.position+1}. ${cellLabel(city,c.position)??kinds[c.kind]}`;

function BoardScene({board,city,selected,onSelect,mode,zoom}:{board:Board;city:City|null;selected:number;onSelect:(position:number)=>void;mode:CameraMode;zoom:BoardZoom}){
  const rects=perimeter(board.cells.length),camera=boardCamera(board.cells.length,mode,zoom);
  if(!camera)return null;
  return <div className={styles.boardScroll}><div className={styles.boardStage} data-camera-mode={mode} style={{width:`${camera.widthPercent}%`,minWidth:camera.minWidth,aspectRatio:camera.aspectRatio}}>
    <div className={styles.board} style={{width:`${camera.planePercent}%`,transform:`translate(-50%, -50%) ${camera.matrix}`}}>
    <div className={styles.center}><OligarchDiorama mode={mode} city={!!city}/><div className={styles.centerText}><strong>{city?.titles.ru??"Олигарх"}</strong><span>{city?"Запорожье · условная миниатюра":"Любимый город"}</span></div></div>
    <div className={styles.motionLayer} data-scene-anchor="oligarch.motion" aria-hidden="true"/>
    {board.cells.map(c=>{const r=rects[c.position],owner=board.players.findIndex(p=>p.seat===c.asset?.owner),visitors=board.players.filter(p=>p.position===c.position&&!board.retired.includes(p.seat));return <button type="button" key={c.position} className={styles.cell} aria-label={`${name(c,city)}${c.asset?.owner?`, владелец ${owner+1}, уровень ${c.asset.level}${c.asset.mortgaged?", заложено":""}`:""}${visitors.length?`, игроки: ${visitors.map(p=>board.players.indexOf(p)+1).join(", ")}`:""}`} title={name(c,city)} aria-pressed={selected===c.position} onClick={()=>onSelect(c.position)} style={{left:`${r.x}%`,top:`${r.y}%`,width:`${r.width}%`,height:`${r.height}%`,borderTopColor:c.group>=0?color(c.group):"#8b968b"}}>
      <span className={styles.cellTitle}>{name(c,city)}</span>
      {c.group>=0&&<small>Группа {c.group+1}</small>}
      {(c.price>0||c.tax>0)&&<span title={money(c.price||c.tax,board.currency)}>{short(c.price||c.tax)}</span>}
      {owner>=0&&<span className={styles.owner} style={{background:color(owner)}}>В{owner+1}{c.asset?.mortgaged?" · залог":c.asset?.level?` · ур. ${c.asset.level}`:""}{c.kind==="property"&&c.asset&&c.asset.level>0&&<BuildingLevel level={c.asset.level}/>}</span>}
      <span className={styles.tokens}>{visitors.map(p=>{const i=board.players.indexOf(p);return <span key={p.seat} title={`Игрок ${i+1}${p.jailed?" (в тюрьме)":""}`} style={{background:color(i)}}>{i+1}</span>;})}</span>
    </button>;})}
  </div></div></div>;
}

function Details({cell,board,city}:{cell:Cell;board:Board;city:City|null}){
  const owner=board.players.findIndex(p=>p.seat===cell.asset?.owner);
  return <section className={styles.panel}><h3>{name(cell,city)}</h3>{cell.group>=0&&<p>Группа {cell.group+1}</p>}{cell.deck>=0&&<p>Колода {cell.deck+1}</p>}{cell.price>0&&<p>Цена: <strong>{money(cell.price,board.currency)}</strong></p>}{cell.tax>0&&<p>Налог: {money(cell.tax,board.currency)}</p>}{cell.build>0&&<p>Стоимость улучшения: {money(cell.build,board.currency)}</p>}{cell.asset&&<p>Владелец: {owner<0?"Банк":`Игрок ${owner+1}`} · уровень {cell.asset.level}{cell.asset.mortgaged?" · заложено":""}</p>}{cell.rents.length>0&&<><h4>{cell.kind==="utility"?"Тариф за очко кубиков":"Базовые тарифы аренды"}</h4><dl className={styles.rents}>{cell.rents.map((r,i)=><div key={i}><dt>{cell.kind==="property"?`Уровень ${i}`:`Объектов: ${i+1}`}</dt><dd>{money(r,board.currency)}</dd></div>)}</dl></>}</section>;
}

/** Candidate surface. Not in CLIENT_ADAPTERS until city edition and UI acceptance. */
export default function OligarchSurface(props:Props){
  const {view,slug,connection}=props;
  const key=JSON.stringify([slug,connection,view.activity_id,view.role,view.viewer_seat_id,view.controller_generation,view.module]);
  return <Surface key={key} {...props}/>;
}

function Surface({view,session,fresh,slug,connection,onRefresh,workspace,events=NO_EVENTS}:Props){
  const safe=fresh&&!!connection&&!workspace?.recovering&&session.activity_id===view.activity_id&&session.revision===view.revision&&session.lifecycle===view.lifecycle&&session.module.module_id==="oligarch"&&session.module.module_version===view.module.module_version&&session.module.contract_version===view.module.contract_version&&session.module.state_schema_version===view.module.state_schema_version&&session.module.rules_schema_version===view.module.rules_schema_version&&view.module.module_id==="oligarch"&&view.module.module_version==="0.1.0"&&view.module.contract_version===1&&view.module.state_schema_version===1&&view.module.rules_schema_version===1;
  const board=safe?readBoard(view.view):null;
  const city=board?readCity(board,view.view):null;
  const [selected,setSelected]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const [bid,setBid]=useState("");
  const root=useRef<HTMLDivElement>(null),[animate,setAnimate]=useState(true);
  const [cameraMode,setCameraMode]=useState<CameraMode>("top"),[zoom,setZoom]=useState<BoardZoom>(100);
  useOligarchScene(root,!!board&&safe&&view.lifecycle==="running"&&animate,view.activity_id,view.revision,board,events,`${cameraMode}:${zoom}`);
  const [confirm,setConfirm]=useState<{revision:number;action:string;payload:Payload}|null>(null);
  const draftFence=JSON.stringify([view.revision,safe]);
  const [draftScope,setDraftScope]=useState(draftFence);
  if(draftScope!==draftFence){setDraftScope(draftFence);setConfirm(null);setBid("");}
  const dispatcher=useRef(new ReliableCommandDispatcher()),fence=useRef(commandFence(slug,connection,view,false)),abort=useRef<AbortController|null>(null),busyRef=useRef(false);
  const ready=!!board&&safe&&view.lifecycle==="running"&&view.role==="player"&&!board.retired.includes(view.viewer_seat_id??"");
  useLayoutEffect(()=>{const next=commandFence(slug,connection,view,ready);fence.current=next;dispatcher.current.observe(next);},[slug,connection,view,ready]);
  useEffect(()=>{const controller=new AbortController();abort.current=controller;return()=>{controller.abort();abort.current=null;};},[slug,connection,view.activity_id]);
  const allowed=ready&&!busy?view.actions.map(a=>a.action):[];
  const cell=board?.cells[selected]??board?.cells[0];
  async function send(action:string,payload:Payload={}){
    const live=abort.current;
    if(!ready||!allowed.includes(action)||busyRef.current||!live||live.signal.aborted||document.visibilityState==="hidden"||!view.controller_generation)return;
    busyRef.current=true;setBusy(true);setError("");setConfirm(null);
    const command:ActivityCommand={request_id:crypto.randomUUID(),activity_id:view.activity_id,expected_revision:view.revision,controller_generation:view.controller_generation,module:view.module,action,payload};
    try{await dispatcher.current.dispatch(command,()=>fence.current?{...fence.current,ready:fence.current.ready&&document.visibilityState!=="hidden"}:null,(exact,signal)=>roomRequest<CommandReceipt>(`rooms/${slug}/activity/command`,{connection_id:connection,command:exact},signal),live.signal);}
    catch(e){if(!live.signal.aborted)setError(failure(e));}
    finally{busyRef.current=false;if(!live.signal.aborted){setBusy(false);onRefresh();}}
  }
  const ask=(action:string,payload:Payload)=>setConfirm({revision:view.revision,action,payload});
  if(!safe)return <p role="status">Ожидание подтверждённого состояния игры…</p>;
  const self=workspace?.people?.find(p=>p.self)?.id;
  const historical=self?session.seats.find(s=>s.participant_id===self)?.seat_id:undefined;
  const retiredHistory=!!historical&&Array.isArray(view.view.retired)&&view.view.retired.includes(historical);
  const activeHistory=view.role==="player"&&typeof view.view.notebook_count==="number";
  const currency=board?.currency??(typeof view.view.currency==="string"?view.view.currency:"");
  const notebook=(activeHistory||retiredHistory)&&/^[A-Z]{3}$/.test(currency)?<FinancialNotebook key={`journal:${view.revision}`} view={view} slug={slug} connection={connection} currency={currency} board={board} city={city}/>:null;
  if(!board||!cell)return <div className={styles.surface}><p role="status">Игровое поле недоступно для текущей роли или версии.</p>{notebook}</div>;
  const auction=object(view.view.auction),amount=Number(bid),last=number(auction?.bid),multiplier=number(view.view.multiplier),min=last!==null&&multiplier!==null?last+multiplier:null;
  const player=board.players.find(p=>p.seat===view.viewer_seat_id),bidValid=min!==null&&multiplier!==null&&multiplier>0&&/^\d+$/.test(bid)&&Number.isSafeInteger(amount)&&amount>=min&&amount%multiplier===0&&amount<=(player?.available??0)&&(auction?.kind==="property"||buildBidTarget(board,cell,view.viewer_seat_id??"",view.view.stock,auction?.kind,amount));
  const active=board.players.findIndex(p=>p.seat===board.current);
  const purchase=board.phase==="purchase_choice"&&active>=0?board.cells[board.players[active].position]:null;
  const debt=Array.isArray(view.view.obligations)?view.view.obligations.map(object).filter(d=>d!==null):[];
  const held=Array.isArray(view.view.held)?view.view.held.filter((c):c is string=>typeof c==="string"):[];
  const pending=confirm?.revision===view.revision&&ready?confirm:null;
  return <div className={styles.surface} ref={root}>
    <header className={styles.header}><div><h2>{city?.titles.ru??"Олигарх: любимый город"}</h2><p>{phases[board.phase]??board.phase} · ход {board.turn}{active>=0?` · игрок ${active+1}`:""}</p></div><small>OLI03.5 · {city?"черновик редакции":"технический прототип"}</small><label className={styles.motionToggle}><input type="checkbox" checked={animate} onChange={e=>setAnimate(e.target.checked)}/> Анимация</label></header>
    <OligarchAvatars board={board} view={view} session={session} workspace={workspace} authorized={safe}/>
    <OligarchEvents board={board} city={city} activityId={view.activity_id} revision={view.revision} events={events} lastRoll={view.view.last_roll}/>
    <div className={styles.content}><div className={styles.boardWorkspace}><div className={styles.cameraControls} role="group" aria-label="Вид игрового поля"><button type="button" aria-pressed={cameraMode==="top"} onClick={()=>setCameraMode("top")}>2D · сверху</button><button type="button" aria-pressed={cameraMode==="isometric"} onClick={()=>setCameraMode("isometric")}>2.5D · изометрия</button><label>Масштаб <select value={zoom} onChange={e=>{const value=ZOOM_LEVELS.find(n=>n===Number(e.target.value));if(value!==undefined)setZoom(value);}}>{ZOOM_LEVELS.map(n=><option value={n} key={n}>{n}%</option>)}</select></label></div><BoardScene board={board} city={city} selected={cell.position} onSelect={setSelected} mode={cameraMode} zoom={zoom}/></div><aside className={styles.sidebar}><Details cell={cell} board={board} city={city}/><section className={styles.panel}><h3>Текущие действия</h3>{purchase&&<p>Покупка: {name(purchase,city)} · {money(purchase.price,board.currency)}</p>}{typeof view.view.remaining_ms==="number"&&<p>До ближайшего события: {Math.ceil(view.view.remaining_ms/1000)} с (на момент обновления)</p>}{debt.map((d,i)=><p key={i}>Долг игрока {board.players.findIndex(p=>p.seat===d.debtor)+1}: {money(number(d.amount)??0,board.currency)}</p>)}
      {SIMPLE_ACTIONS.filter(a=>canSendBasic(a,allowed,ready,view.lifecycle==="running",view.role==="player")).map(a=><button type="button" key={a} onClick={()=>a==="buy"?ask(a,{}):void send(a)}>{labels[a]}</button>)}
      {allowed.includes("jail_card")&&held.map((card,i)=><button type="button" key={card} onClick={()=>ask("jail_card",{card_id:card})}>{labels.jail_card} № {i+1}</button>)}
      {cell.asset&&assetActions(board,cell,view.viewer_seat_id??"",view.view.stock,allowed).map(a=><button type="button" key={a} onClick={()=>ask(a,{cell_id:cell.asset!.cell})}>{labels[a]}</button>)}
      {allowed.includes("declare_bankruptcy")&&<button type="button" className={styles.danger} onClick={()=>ask("declare_bankruptcy",{})}>{labels.declare_bankruptcy}</button>}
      {auction&&<p data-scene-anchor="oligarch.auction">Текущая ставка: {money(last??0,board.currency)}{min!==null?` · минимум ${money(min,board.currency)}`:""}</p>}
      {allowed.includes("auction_bid")&&<form onSubmit={e=>{e.preventDefault();if(bidValid)ask("auction_bid",auction?.kind==="property"?{amount}:{amount,cell_id:cell.asset!.cell});}}><label>Ставка<input inputMode="numeric" value={bid} onChange={e=>setBid(e.target.value)} maxLength={16}/></label><button disabled={!bidValid} type="submit">Подтвердить ставку</button></form>}
      {ready&&!allowed.length&&<p>Ожидание действий участников.</p>}{busy&&<p role="status">Подтверждение команды…</p>}{error&&<p role="alert">{error}</p>}
      {pending&&allowed.includes(pending.action)&&<div className={styles.confirm}><p>Подтверди: {labels[pending.action]??pending.action}.</p>{pending.action==="buy"&&purchase&&<p>{name(purchase,city)} · {money(purchase.price,board.currency)}</p>}{text(pending.payload.cell_id)&&<small>Объект: {text(pending.payload.cell_id)}</small>}{typeof pending.payload.amount==="number"&&<p>{money(pending.payload.amount,board.currency)}</p>}<button type="button" onClick={()=>void send(pending.action,pending.payload)}>Подтвердить</button><button type="button" onClick={()=>setConfirm(null)}>Отмена</button></div>}
      </section>{view.role==="player"&&!board.retired.includes(view.viewer_seat_id??"")&&<TradePanel key={`trade:${view.revision}`} board={board} city={city} view={view} allowed={allowed} onSelect={setSelected} onSend={(action,payload)=>void send(action,payload)}/>}{notebook}<p className={styles.notice}>Поле использует серверные данные. Видео использует существующее соединение комнаты. Городская миниатюра условная, не историческая реконструкция. Полная локализация и финальный арт ещё не завершены. Допустимость конкретного объекта окончательно проверяется сервером.</p></aside></div>
  </div>;
}
