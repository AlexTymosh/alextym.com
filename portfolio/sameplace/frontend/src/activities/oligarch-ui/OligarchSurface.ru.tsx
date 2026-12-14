"use client";

import {useEffect, useLayoutEffect, useRef, useState} from "react";
import type {ActivityCommand, AuthorizedView, CommandReceipt, JsonValue, SessionSummary, PresentationEvent} from "../wire.generated";
import {ReliableCommandDispatcher, commandFence} from "../reliable-command";
import {roomRequest} from "../../rooms/client";
import {errorKey,type MessageKey} from "./localization";
import {OligarchLocaleContext,useOligarchI18n,usePresentationPreferences} from "./OligarchPreferences";
import {DEFAULT_PREFERENCES,LOCALES,type Preferences} from "./presentation-preferences";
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
const color=(n:number)=>`hsl(${(n*137.508+33)%360} 60% 48%)`;
const text=(v:unknown)=>typeof v==="string"?v:"";
const number=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)?v:null;
function useBoardText(){
  const {locale,tr,money,short}=useOligarchI18n();
  const kinds:Record<Cell["kind"],string>={start:tr("start"),property:tr("property"),transport:tr("transport"),utility:tr("utility"),tax:tr("tax"),deck:tr("event"),jail_visit:tr("jail"),go_to_jail:tr("go_jail"),rest:tr("rest")};
  const labels:Record<string,string>={order_roll:tr("order_roll"),roll:tr("roll_dice"),end_turn:tr("end_turn"),buy:tr("buy"),decline_purchase:tr("decline_purchase"),jail_roll:tr("try_release"),jail_pay:tr("pay_release"),auction_pass:tr("auction_pass"),debt_pay:tr("pay_debt"),counter_start:tr("counter_start"),counter_cancel:tr("counter_cancel"),build:tr("build"),sell_building:tr("sell_building"),mortgage:tr("mortgage_action"),redeem:tr("redeem_action"),liquidate_group:tr("liquidate_group"),jail_card:tr("use_card"),auction_bid:tr("bid"),trade_accept:tr("accept"),trade_cancel:tr("withdraw"),trade_decline:tr("decline"),declare_bankruptcy:tr("bankruptcy")};
  const phases:Record<string,string>={initial_order:tr("order"),await_roll:tr("roll"),await_jail_choice:tr("jail_choice"),purchase_choice:tr("purchase"),auction:tr("auction"),debt_resolution:tr("debt_resolution"),end_turn:tr("turn_end"),completed:tr("completed")};
  const name=(c:Cell,city:City|null)=>`${c.position+1}. ${cellLabel(city,c.position,locale)??kinds[c.kind]}`;
  return {locale,tr,money,short,name,labels,phases};
}

function BoardScene({board,city,selected,onSelect,mode,zoom}:{board:Board;city:City|null;selected:number;onSelect:(position:number)=>void;mode:CameraMode;zoom:BoardZoom}){
  const {locale,tr,money,short,name}=useBoardText();
  const rects=perimeter(board.cells.length),camera=boardCamera(board.cells.length,mode,zoom);
  if(!camera)return null;
  return <div className={styles.boardScroll}><div className={styles.boardStage} data-camera-mode={mode} style={{width:`${camera.widthPercent}%`,minWidth:camera.minWidth,aspectRatio:camera.aspectRatio}}>
    <div className={styles.board} style={{width:`${camera.planePercent}%`,transform:`translate(-50%, -50%) ${camera.matrix}`}}>
    <div className={styles.center}><OligarchDiorama mode={mode} city={city?.edition_id==="zaporizhzhia"}/><div className={styles.centerText}><strong>{city?.titles[locale]??tr("oligarch")}</strong><span>{city?tr("miniature"):tr("beloved_city")}</span></div></div>
    <div className={styles.motionLayer} data-scene-anchor="oligarch.motion" aria-hidden="true"/>
    {board.cells.map(c=>{const r=rects[c.position],owner=board.players.findIndex(p=>p.seat===c.asset?.owner),visitors=board.players.filter(p=>p.position===c.position&&!board.retired.includes(p.seat));return <button type="button" key={c.position} className={styles.cell} aria-label={`${name(c,city)}${c.asset?.owner?`${tr("owner_comma") + " "}${owner+1}${tr("level_comma") + " "}${c.asset.level}${c.asset.mortgaged?tr("mortgaged_comma"):""}`:""}${visitors.length?`${tr("players_comma") + " "}${visitors.map(p=>board.players.indexOf(p)+1).join(", ")}`:""}`} title={name(c,city)} aria-pressed={selected===c.position} onClick={()=>onSelect(c.position)} style={{left:`${r.x}%`,top:`${r.y}%`,width:`${r.width}%`,height:`${r.height}%`,borderTopColor:c.group>=0?color(c.group):"#8b968b"}}>
      <span className={styles.cellTitle}>{name(c,city)}</span>
      {c.group>=0&&<small>{tr("group") + " "}{c.group+1}</small>}
      {(c.price>0||c.tax>0)&&<span title={money(c.price||c.tax,board.currency)}>{short(c.price||c.tax)}</span>}
      {owner>=0&&<span className={styles.owner} style={{background:color(owner)}}>{tr("owner_abbrev")}{owner+1}{c.asset?.mortgaged?(" " + tr("mortgage_dot")):c.asset?.level?`${" " + tr("level_short") + " "}${c.asset.level}`:""}{c.kind==="property"&&c.asset&&c.asset.level>0&&<BuildingLevel level={c.asset.level}/>}</span>}
      <span className={styles.tokens}>{visitors.map(p=>{const i=board.players.indexOf(p);return <span key={p.seat} title={`${tr("player") + " "}${i+1}${p.jailed?(" " + tr("jailed_parenthesis")):""}`} style={{background:color(i)}}>{i+1}</span>;})}</span>
    </button>;})}
  </div></div></div>;
}

function Details({cell,board,city}:{cell:Cell;board:Board;city:City|null}){
  const {tr,money,name}=useBoardText();
  const owner=board.players.findIndex(p=>p.seat===cell.asset?.owner);
  return <section className={styles.panel}><h3>{name(cell,city)}</h3>{cell.group>=0&&<p>{tr("group") + " "}{cell.group+1}</p>}{cell.deck>=0&&<p>{tr("deck") + " "}{cell.deck+1}</p>}{cell.price>0&&<p>{tr("price") + " "}<strong>{money(cell.price,board.currency)}</strong></p>}{cell.tax>0&&<p>{tr("tax_colon") + " "}{money(cell.tax,board.currency)}</p>}{cell.build>0&&<p>{tr("build_cost") + " "}{money(cell.build,board.currency)}</p>}{cell.asset&&<p>{tr("owner") + " "}{owner<0?tr("bank"):`${tr("player") + " "}${owner+1}`}{" " + tr("level_dot") + " "}{cell.asset.level}{cell.asset.mortgaged?(" " + tr("mortgaged_dot")):""}</p>}{cell.rents.length>0&&<><h4>{cell.kind==="utility"?tr("utility_tariff"):tr("base_rent")}</h4><dl className={styles.rents}>{cell.rents.map((r,i)=><div key={i}><dt>{cell.kind==="property"?`${tr("level") + " "}${i}`:`${tr("asset_count") + " "}${i+1}`}</dt><dd>{money(r,board.currency)}</dd></div>)}</dl></>}</section>;
}

/** Registered presentation candidate; publication and multiplayer acceptance remain separate. */
export default function OligarchSurface(props:Props){
  const publicId=props.workspace?.people.find(p=>p.self)?.id;
  return <PreferenceScope key={publicId??"anonymous"} publicId={publicId} {...props}/>;
}
function PreferenceScope({publicId,...props}:Props&{publicId?:string}){
  const {value,update}=usePresentationPreferences(publicId);
  const {view,slug,connection}=props;
  const key=JSON.stringify([slug,connection,view.activity_id,view.role,view.viewer_seat_id,view.controller_generation,view.module]);
  return <OligarchLocaleContext.Provider value={value.locale}><Surface key={key} {...props} preferences={value} updatePreferences={update}/></OligarchLocaleContext.Provider>;
}

function Surface({view,session,fresh,slug,connection,onRefresh,workspace,events=NO_EVENTS,preferences,updatePreferences}:Props&{preferences:Preferences;updatePreferences:(patch:Partial<Omit<Preferences,"version">>)=>void}){
  const {locale,tr,money,name,labels,phases}=useBoardText();
  const safe=fresh&&!!connection&&!workspace?.recovering&&session.activity_id===view.activity_id&&session.revision===view.revision&&session.lifecycle===view.lifecycle&&session.module.module_id==="oligarch"&&session.module.module_version===view.module.module_version&&session.module.contract_version===view.module.contract_version&&session.module.state_schema_version===view.module.state_schema_version&&session.module.rules_schema_version===view.module.rules_schema_version&&view.module.module_id==="oligarch"&&view.module.module_version==="0.1.0"&&view.module.contract_version===1&&view.module.state_schema_version===1&&view.module.rules_schema_version===1;
  const board=safe?readBoard(view.view):null;
  const city=board?readCity(board,view.view):null;
  const [selected,setSelected]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState<MessageKey|"">("");
  const [bid,setBid]=useState("");
  const root=useRef<HTMLDivElement>(null);
  const {mode:cameraMode,zoom,animate}=preferences;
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
    catch(e){if(!live.signal.aborted)setError(errorKey(e));}
    finally{busyRef.current=false;if(!live.signal.aborted){setBusy(false);onRefresh();}}
  }
  const ask=(action:string,payload:Payload)=>setConfirm({revision:view.revision,action,payload});
  if(!safe)return <>{workspace?.headerFallback}<p role="status" lang={locale}>{tr("syncing")}</p></>;
  const self=workspace?.people?.find(p=>p.self)?.id;
  const historical=self?session.seats.find(s=>s.participant_id===self)?.seat_id:undefined;
  const retiredHistory=!!historical&&Array.isArray(view.view.retired)&&view.view.retired.includes(historical);
  const activeHistory=view.role==="player"&&typeof view.view.notebook_count==="number";
  const currency=board?.currency??(typeof view.view.currency==="string"?view.view.currency:"");
  const notebook=(activeHistory||retiredHistory)&&/^[A-Z]{3}$/.test(currency)?<FinancialNotebook key={`journal:${view.revision}`} view={view} slug={slug} connection={connection} currency={currency} board={board} city={city}/>:null;
  if(!board||!cell)return <>{workspace?.headerFallback}<div className={styles.surface} lang={locale}><p role="status">{tr("board_unavailable")}</p>{notebook}</div></>;
  const auction=object(view.view.auction),amount=Number(bid),last=number(auction?.bid),multiplier=number(view.view.multiplier),min=last!==null&&multiplier!==null?last+multiplier:null;
  const player=board.players.find(p=>p.seat===view.viewer_seat_id),bidValid=min!==null&&multiplier!==null&&multiplier>0&&/^\d+$/.test(bid)&&Number.isSafeInteger(amount)&&amount>=min&&amount%multiplier===0&&amount<=(player?.available??0)&&(auction?.kind==="property"||buildBidTarget(board,cell,view.viewer_seat_id??"",view.view.stock,auction?.kind,amount));
  const active=board.players.findIndex(p=>p.seat===board.current);
  const purchase=board.phase==="purchase_choice"&&active>=0?board.cells[board.players[active].position]:null;
  const debt=Array.isArray(view.view.obligations)?view.view.obligations.map(object).filter(d=>d!==null):[];
  const held=Array.isArray(view.view.held)?view.view.held.filter((c):c is string=>typeof c==="string"):[];
  const pending=confirm?.revision===view.revision&&ready?confirm:null;
  const localSettings=<><label className={styles.motionToggle}><input type="checkbox" checked={animate} onChange={e=>updatePreferences({animate:e.target.checked})}/>{" " + tr("animation")}</label><label className={styles.motionToggle}>{tr("language")} <select value={locale} onChange={e=>{const value=LOCALES.find(l=>l===e.target.value);if(value)updatePreferences({locale:value});}}>{LOCALES.map(l=><option key={l} value={l}>{l==="ru"?"Русский":l==="uk"?"Українська":"English"}</option>)}</select></label><button type="button" onClick={()=>updatePreferences(DEFAULT_PREFERENCES)}>{tr("reset_settings")}</button></>;
  return <div className={styles.surface} ref={root} data-unified-room-chrome={!!workspace?.renderHeader||undefined} lang={locale}>
    {workspace?.renderHeader?<>{workspace.renderHeader(city?.titles[locale]??tr("game_title"),<><details data-nav-context-disclosure="true" data-dismiss-outside="true"><summary aria-label={tr("room_manage_game")} title={tr("room_manage_game")}>⚙</summary><div data-nav-context-panel="true">{workspace.menu}{workspace.controls}</div></details><details data-nav-context-disclosure="true" data-dismiss-outside="true"><summary aria-label={tr("room_game_settings")} title={tr("room_game_settings")}>◈</summary><div data-nav-context-panel="true">{localSettings}</div></details>{workspace.nextWish}</>)}<div className={styles.header} data-game-status="true"><div><h2>{city?.titles[locale]??tr("game_title")}</h2><p>{phases[board.phase]??board.phase}{" " + tr("turn_dot") + " "}{board.turn}{active>=0?`${" " + tr("player_dot") + " "}${active+1}`:""}</p></div><small>OLI03.6 · {city?tr("draft_edition"):tr("prototype")}</small></div></>:<header className={styles.header}><div><h2>{city?.titles[locale]??tr("game_title")}</h2><p>{phases[board.phase]??board.phase}{" " + tr("turn_dot") + " "}{board.turn}{active>=0?`${" " + tr("player_dot") + " "}${active+1}`:""}</p></div><small>OLI03.6 · {city?tr("draft_edition"):tr("prototype")}</small>{localSettings}</header>}
    <OligarchAvatars board={board} view={view} session={session} workspace={workspace} authorized={safe}/>
    <OligarchEvents board={board} city={city} activityId={view.activity_id} revision={view.revision} events={events} lastRoll={view.view.last_roll}/>
    <div className={styles.content}><div className={styles.boardWorkspace}><div className={styles.cameraControls} role="group" aria-label={tr("board_view")}><button type="button" aria-pressed={cameraMode==="top"} onClick={()=>updatePreferences({mode:"top"})}>{tr("top")}</button><button type="button" aria-pressed={cameraMode==="isometric"} onClick={()=>updatePreferences({mode:"isometric"})}>{tr("isometric")}</button><label>{tr("zoom") + " "}<select value={zoom} onChange={e=>{const value=ZOOM_LEVELS.find(n=>n===Number(e.target.value));if(value!==undefined)updatePreferences({zoom:value});}}>{ZOOM_LEVELS.map(n=><option value={n} key={n}>{n}%</option>)}</select></label></div><BoardScene board={board} city={city} selected={cell.position} onSelect={setSelected} mode={cameraMode} zoom={zoom}/></div><aside className={styles.sidebar}><Details cell={cell} board={board} city={city}/><section className={styles.panel}><h3>{tr("current_actions")}</h3>{purchase&&<p>{tr("purchase_colon") + " "}{name(purchase,city)} · {money(purchase.price,board.currency)}</p>}{typeof view.view.remaining_ms==="number"&&<p>{tr("next_event") + " "}{Math.ceil(view.view.remaining_ms/1000)}{" " + tr("seconds_snapshot")}</p>}{debt.map((d,i)=><p key={i}>{tr("player_debt") + " "}{board.players.findIndex(p=>p.seat===d.debtor)+1}: {money(number(d.amount)??0,board.currency)}</p>)}
      {SIMPLE_ACTIONS.filter(a=>canSendBasic(a,allowed,ready,view.lifecycle==="running",view.role==="player")).map(a=><button type="button" key={a} onClick={()=>a==="buy"?ask(a,{}):void send(a)}>{labels[a]}</button>)}
      {allowed.includes("jail_card")&&held.map((card,i)=><button type="button" key={card} onClick={()=>ask("jail_card",{card_id:card})}>{labels.jail_card} № {i+1}</button>)}
      {cell.asset&&assetActions(board,cell,view.viewer_seat_id??"",view.view.stock,allowed).map(a=><button type="button" key={a} onClick={()=>ask(a,{cell_id:cell.asset!.cell})}>{labels[a]}</button>)}
      {allowed.includes("declare_bankruptcy")&&<button type="button" className={styles.danger} onClick={()=>ask("declare_bankruptcy",{})}>{labels.declare_bankruptcy}</button>}
      {auction&&<p data-scene-anchor="oligarch.auction">{tr("current_bid") + " "}{money(last??0,board.currency)}{min!==null?`${" " + tr("minimum") + " "}${money(min,board.currency)}`:""}</p>}
      {allowed.includes("auction_bid")&&<form onSubmit={e=>{e.preventDefault();if(bidValid)ask("auction_bid",auction?.kind==="property"?{amount}:{amount,cell_id:cell.asset!.cell});}}><label>{tr("bid")}<input inputMode="numeric" value={bid} onChange={e=>setBid(e.target.value)} maxLength={16}/></label><button disabled={!bidValid} type="submit">{tr("confirm_bid")}</button></form>}
      {ready&&!allowed.length&&<p>{tr("waiting")}</p>}{busy&&<p role="status">{tr("confirming")}</p>}{error&&<p role="alert">{tr(error)}</p>}
      {pending&&allowed.includes(pending.action)&&<div className={styles.confirm}><p>{tr("confirm_colon") + " "}{labels[pending.action]??pending.action}.</p>{pending.action==="buy"&&purchase&&<p>{name(purchase,city)} · {money(purchase.price,board.currency)}</p>}{text(pending.payload.cell_id)&&<small>{tr("asset_colon") + " "}{text(pending.payload.cell_id)}</small>}{typeof pending.payload.amount==="number"&&<p>{money(pending.payload.amount,board.currency)}</p>}<button type="button" onClick={()=>void send(pending.action,pending.payload)}>{tr("confirm")}</button><button type="button" onClick={()=>setConfirm(null)}>{tr("cancel")}</button></div>}
      </section>{view.role==="player"&&!board.retired.includes(view.viewer_seat_id??"")&&<TradePanel key={`trade:${view.revision}`} board={board} city={city} view={view} allowed={allowed} onSelect={setSelected} onSend={(action,payload)=>void send(action,payload)}/>}{notebook}<p className={styles.notice}>{tr("notice")}</p></aside></div>
  </div>;
}
