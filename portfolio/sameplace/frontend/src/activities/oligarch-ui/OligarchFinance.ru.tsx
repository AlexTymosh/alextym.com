"use client";

import {useState,useEffect,useRef} from "react";
import type {AuthorizedView,JsonValue} from "../wire.generated";
import {roomRequest} from "../../rooms/client";
import {errorKey,journalKey,type MessageKey} from "./localization";
import {useOligarchI18n} from "./OligarchPreferences";
import {object,type Board} from "./board-model";
import {cellLabel,type City} from "./city-model";
import {emptyDraft,counterDraft,tradeable,pledgeFee,quote,readOffers,tradePayload,readPage,type Bundle,type Draft,type Page} from "./finance-model";
import styles from "./oligarch.module.css";

const rows=(v:unknown)=>Array.isArray(v)?v.map(object).filter((r):r is Record<string,unknown>=>r!==null):[];
const ids=(v:unknown):string[]=>Array.isArray(v)?v.filter((r):r is string=>typeof r==="string"):[];
const num=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)?v:0;
const str=(v:unknown)=>typeof v==="string"?v:"";
function useFinanceText(){
  const {locale,tr,money:format}=useOligarchI18n();
  const playerName=(board:Board,seat:string)=>{const index=board.players.findIndex(p=>p.seat===seat);return index>=0?`${tr("player") + " "}${index+1}`:seat;};
  const propertyName=(board:Board,city:City|null,id:string)=>{const c=board.cells.find(c=>c.asset?.cell===id);return c?cellLabel(city,c.position,locale)??`${c.position+1}. ${id}`:id;};
  const cardName=(city:City|null,id:string)=>`${id}${city?.cards.find(c=>c.id===id)?` — ${city.cards.find(c=>c.id===id)!.labels[locale]}`:""}`;
  return {tr,format,playerName,propertyName,cardName};
}
type Payload=Record<string,JsonValue>;
type TradeProps={board:Board;city:City|null;view:AuthorizedView;allowed:readonly string[];onSend:(action:string,payload:Payload)=>void;onSelect:(position:number)=>void};

function BundleSummary({bundle,board,city}:{bundle:Bundle;board:Board;city:City|null}){
  const {tr,format,propertyName,cardName}=useFinanceText();
  return <div className={styles.bundle}><strong>{format(bundle.cash,board.currency)}</strong>{bundle.assets.map(a=>{const c=board.cells.find(c=>c.asset?.cell===a.cell);return <small key={a.cell}>{propertyName(board,city,a.cell)}{a.mortgaged?` · ${a.redeem?tr("redeem_lower"):tr("keep_lower")}${" " + tr("buyer_fee") + " "}${c?format(pledgeFee(c,a.redeem),board.currency):"—"}`:""}</small>;})}{bundle.cards.map(c=><small key={c}>{tr("card_colon") + " "}{cardName(city,c)}</small>)}{!bundle.cash&&!bundle.assets.length&&!bundle.cards.length&&<small>{tr("empty_bundle")}</small>}</div>;
}
function BundleEditor({title,bundle,board,city,owner,held,request,onChange,disabled}:{title:string;bundle:Bundle;board:Board;city:City|null;owner:string;held:readonly string[];request:boolean;onChange:(b:Bundle)=>void;disabled:boolean}){
  const {tr,format,propertyName,cardName}=useFinanceText();
  const [money,setMoney]=useState(String(bundle.cash)),[card,setCard]=useState("");
  const available=tradeable(board,owner),cash=board.players.find(p=>p.seat===owner)?.available??0;
  const changeCash=(value:string)=>{setMoney(value);const n=/^\d+$/.test(value)?Number(value):NaN;onChange({...bundle,cash:Number.isSafeInteger(n)&&n>=0?n:-1});};
  const toggleCard=(id:string)=>onChange({...bundle,cards:bundle.cards.includes(id)?bundle.cards.filter(c=>c!==id):[...bundle.cards,id]});
  const candidate=card.trim(),validCard=/^[a-z][a-z0-9_]{0,47}$/.test(candidate)&&!bundle.cards.includes(candidate)&&bundle.cards.length<8;
  return <fieldset className={styles.tradeEditor} disabled={disabled}><legend>{title}</legend>
    <label>{tr("cash_available") + " "}{format(cash,board.currency)})<input inputMode="numeric" value={money} maxLength={16} onChange={e=>changeCash(e.target.value)}/></label>
    <span>{tr("unimproved")}</span><div className={styles.tradeChoices}>{available.map(c=>{const a=c.asset!,chosen=bundle.assets.find(item=>item.cell===a.cell);return <div key={a.cell}><label><input type="checkbox" checked={!!chosen} disabled={!chosen&&bundle.assets.length>=12} onChange={()=>onChange({...bundle,assets:chosen?bundle.assets.filter(item=>item.cell!==a.cell):[...bundle.assets,{cell:a.cell,mortgaged:a.mortgaged,redeem:false}]})}/>{propertyName(board,city,a.cell)}{a.mortgaged?(" " + tr("mortgage_dot")):""}</label>{chosen&&chosen.mortgaged&&<label>{tr("recipient_condition")}<select value={chosen.redeem?"redeem":"keep"} onChange={e=>onChange({...bundle,assets:bundle.assets.map(item=>item.cell===a.cell?{...item,redeem:e.target.value==="redeem"}:item)})}><option value="keep">{tr("keep_fee") + " "}{format(pledgeFee(c,false),board.currency)}</option><option value="redeem">{tr("redeem_fee") + " "}{format(pledgeFee(c,true),board.currency)}</option></select></label>}</div>;})}{bundle.assets.filter(a=>!available.some(c=>c.asset?.cell===a.cell)).map(a=><button key={a.cell} type="button" onClick={()=>onChange({...bundle,assets:bundle.assets.filter(item=>item.cell!==a.cell)})}>{tr("remove_unavailable") + " "}{a.cell}</button>)}{!available.length&&<small>{tr("no_available")}</small>}</div>
    {request?<><label>{tr("request_card")}<input value={card} maxLength={48} onChange={e=>setCard(e.target.value)} placeholder={tr("card_id")}/></label><button type="button" disabled={!validCard} onClick={()=>{toggleCard(candidate);setCard("");}}>{tr("add_request")}</button><small>{tr("hidden_cards")}</small>{bundle.cards.map(c=><button key={c} type="button" onClick={()=>toggleCard(c)}>{tr("remove") + " "}{cardName(city,c)}</button>)}</>:<>{Array.from(new Set([...held,...bundle.cards])).map(c=><label key={c}><input type="checkbox" checked={bundle.cards.includes(c)} disabled={!bundle.cards.includes(c)&&bundle.cards.length>=8} onChange={()=>toggleCard(c)}/>{cardName(city,c)}</label>)}</>}
  </fieldset>;
}

/** Parent keys the subtree by revision. Never retain draft/offer data across authority loss. */
export function TradePanel({board,city,view,allowed,onSend,onSelect}:TradeProps){
  const {tr,format,playerName,propertyName}=useFinanceText();
  const seat=view.viewer_seat_id??"",held=ids(view.view.held),offers=readOffers(view.view,board,seat);
  const debtor=str(rows(view.view.obligations)[0]?.debtor)||null;
  const candidates=board.players.filter(p=>p.seat!==seat&&!board.retired.includes(p.seat)&&(board.phase!=="debt_resolution"||debtor===seat||debtor===p.seat));
  const [draft,setDraft]=useState<Draft|null>(null),[review,setReview]=useState(false),[accept,setAccept]=useState<number|null>(null);
  const mayPropose=allowed.includes("trade_propose")&&!!offers&&candidates.length>0;
  const update=(d:Draft)=>{setDraft(d);setReview(false);};
  const preview=draft?quote(board,seat,draft,held,debtor):null;
  const mine=board.cells.filter(c=>c.asset?.owner===seat);
  return <><section className={styles.panel}><h3>{tr("my_assets")}{mine.length})</h3><div className={styles.tradeChoices}>{mine.map(c=><button key={c.position} type="button" onClick={()=>onSelect(c.position)}>{propertyName(board,city,c.asset!.cell)} · {c.asset!.mortgaged?tr("mortgage"):`${tr("level_lower") + " "}${c.asset!.level}`}</button>)}{!mine.length&&<small>{tr("no_assets")}</small>}</div><small>{tr("choose_asset")}</small></section>
    <section className={styles.panel}><h3>{tr("private_trades")}</h3>{!offers?<p>{tr("unavailable_offers")}</p>:offers.length===0?<p>{tr("no_offers")}</p>:offers.map(o=>{const incoming=o.recipient===seat,other=incoming?o.sender:o.recipient,counter=counterDraft(o,seat),valid=incoming&&counter?quote(board,seat,counter,held,debtor):null;
      return <article className={styles.offer} key={o.id}><strong>№ {o.id} · {incoming?tr("incoming"):tr("outgoing")} {playerName(board,other)}</strong><small>{tr("expires") + " "}{o.expires_turn}</small><span>{tr("you_give")}</span><BundleSummary bundle={incoming?o.receive:o.give} board={board} city={city}/><span>{tr("you_receive")}</span><BundleSummary bundle={incoming?o.give:o.receive} board={board} city={city}/>{incoming?<>{valid?<p>{tr("post_balance") + " "}{format(valid.cashMine,board.currency)}{" " + tr("bank_fee") + " "}{format(valid.feeMine,board.currency)}</p>:<p>{tr("stale_offer")}</p>}{allowed.includes("trade_accept")&&<button type="button" disabled={!valid} onClick={()=>setAccept(o.id)}>{tr("accept_terms")}</button>}{accept===o.id&&valid&&allowed.includes("trade_accept")&&<div className={styles.confirm}><p>{tr("confirm_trade") + " "}{o.id}?</p><button type="button" onClick={()=>{setAccept(null);onSend("trade_accept",{offer_id:o.id});}}>{tr("commit_trade")}</button><button type="button" onClick={()=>setAccept(null)}>{tr("cancel")}</button></div>}{mayPropose&&counter&&candidates.some(p=>p.seat===counter.recipient)&&<button type="button" onClick={()=>update(counter)}>{tr("counter_offer")}</button>}{allowed.includes("trade_decline")&&<button type="button" onClick={()=>onSend("trade_decline",{offer_id:o.id})}>{tr("decline")}</button>}</>:allowed.includes("trade_cancel")&&<button type="button" onClick={()=>onSend("trade_cancel",{offer_id:o.id})}>{tr("withdraw")}</button>}</article>;})}
      {mayPropose&&!draft&&<button type="button" onClick={()=>update(emptyDraft(candidates[0].seat))}>{tr("create_offer")}</button>}
      {draft&&<div className={styles.offer}><h4>{draft.counter_id===null?tr("new_offer"):`${tr("reply") + " "}${draft.counter_id}`}</h4><label>{tr("participant")}<select disabled={draft.counter_id!==null||!mayPropose} value={draft.recipient} onChange={e=>update(emptyDraft(e.target.value))}>{candidates.map(p=><option key={p.seat} value={p.seat}>{playerName(board,p.seat)}</option>)}</select></label><BundleEditor key={`give:${draft.recipient}:${draft.counter_id}`} title={tr("i_give")} bundle={draft.give} board={board} city={city} owner={seat} held={held} request={false} disabled={!mayPropose} onChange={give=>update({...draft,give})}/><BundleEditor key={`receive:${draft.recipient}:${draft.counter_id}`} title={tr("i_receive")} bundle={draft.receive} board={board} city={city} owner={draft.recipient} held={[]} request disabled={!mayPropose} onChange={receive=>update({...draft,receive})}/>{preview?<p>{tr("projected_balance") + " "}{format(preview.cashMine,board.currency)}{" " + tr("fees") + " "}{format(preview.feeMine,board.currency)} / {format(preview.feeOther,board.currency)}</p>:<p>{tr("trade_limits")}</p>}{review&&preview&&mayPropose?<div className={styles.confirm}><p>{tr("review_terms")}</p><BundleSummary bundle={draft.give} board={board} city={city}/><BundleSummary bundle={draft.receive} board={board} city={city}/><button type="button" onClick={()=>{setReview(false);onSend("trade_propose",tradePayload(draft));}}>{tr("send_offer")}</button></div>:<button type="button" disabled={!preview||!mayPropose} onClick={()=>setReview(true)}>{tr("review_offer")}</button>}<button type="button" onClick={()=>{setDraft(null);setReview(false);}}>{tr("close_editor")}</button></div>}
      <small>{tr("private_notice")}</small>
    </section></>;
}

/** Explicit request only; no poll, no local cache, no write. Keyed by parent scope/revision. */
export function FinancialNotebook({view,slug,connection,currency,board,city}:{view:AuthorizedView;slug:string;connection:string;currency:string;board:Board|null;city:City|null}){
  const {tr,format,playerName,propertyName,cardName}=useFinanceText();
  const [page,setPage]=useState<Page|null>(null),[past,setPast]=useState<number[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState<MessageKey|"">("");
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
  async function load(offset:number,nextPast:number[]){
    if(active.current)return;
    const abort=new AbortController();active.current=abort;setBusy(true);setError("");setPage(null);
    const timer=setTimeout(()=>abort.abort(),15000);
    try{
      const raw=await roomRequest<AuthorizedView>(`rooms/${slug}/activity/view`,{activity_id:view.activity_id,connection_id:connection,notebook_offset:offset,notebook_revision:view.revision},abort.signal);
      if(abort.signal.aborted) return;
      if(raw.activity_id!==view.activity_id||raw.revision!==view.revision||raw.role!==view.role||(raw.viewer_seat_id??null)!==(view.viewer_seat_id??null)||(raw.controller_generation??null)!==(view.controller_generation??null)||(raw.module.module_id!==view.module.module_id||raw.module.module_version!==view.module.module_version||raw.module.contract_version!==view.module.contract_version||raw.module.state_schema_version!==view.module.state_schema_version||raw.module.rules_schema_version!==view.module.rules_schema_version))throw Error("STALE_VERSION");
      const p=readPage(raw.view.notebook_page,offset);if(!p)throw Error("ACTIVITY_STATE_UNAVAILABLE");setPage(p);setPast(nextPast);
    }catch(e){if(active.current===abort)setError(abort.signal.aborted?"timeout":errorKey(e));}
    finally{clearTimeout(timer);if(active.current===abort){active.current=null;setBusy(false);}}
  }
  const player=(id:string)=>board?playerName(board,id):`${tr("seat") + " "}${view.seats.find(s=>s.seat_id===id)?.order!==undefined?view.seats.find(s=>s.seat_id===id)!.order+1:id}`;
  const asset=(id:string)=>board?propertyName(board,city,id):id;
  return <section className={styles.panel}><h3>{tr("notebook")}</h3>{page?<><p>{page.rows.length?page.offset+1:0}–{page.offset+page.rows.length}{" " + tr("of") + " "}{page.total}</p>{page.rows.map(row=>{const trade=object(row.trade);return <details className={styles.offer} key={num(row.id)}><summary>№ {num(row.id)} · {tr(journalKey(row.kind))} · {player(str(row.actor))}</summary>{rows(row.postings).map(p=><p key={str(p.seat)}>{player(str(p.seat))}: {format(num(p.before),currency)} → {format(num(p.after),currency)}</p>)}<p>{tr("bank_colon") + " "}{format(num(row.bank_delta),currency)}</p>{rows(row.assets).map(a=>{const before=object(a.before)!,after=object(a.after)!;return <p key={str(before.cell)}>{asset(str(before.cell))}: {before.owner?player(str(before.owner)):tr("bank")} → {after.owner?player(str(after.owner)):tr("bank")}{" " + tr("level_dot") + " "}{num(before.level)} → {num(after.level)}{" " + tr("mortgage_dot") + " "}{before.mortgaged?tr("yes"):tr("no")} → {after.mortgaged?tr("yes"):tr("no")}</p>;})}<p>{tr("stock") + " "}{String(row.stock_before)} → {String(row.stock_after)}</p>{trade&&<><p>{tr("trade_no") + " "}{num(trade.offer_id)}{tr("recipient_comma") + " "}{player(str(trade.recipient))}</p><p>{tr("cash_colon") + " "}{format(num(trade.cash_given),currency)} / {format(num(trade.cash_received),currency)}{tr("fees_semicolon") + " "}{format(num(trade.fee_sender),currency)} / {format(num(trade.fee_recipient),currency)}</p><p>{tr("cards_colon") + " "}{ids(trade.cards_given).map(c=>cardName(city,c)).join(", ")||"—"} / {ids(trade.cards_received).map(c=>cardName(city,c)).join(", ")||"—"}</p></>}</details>;})}<button type="button" disabled={!past.length||busy} onClick={()=>void load(past[past.length-1],past.slice(0,-1))}>{tr("back")}</button><button type="button" disabled={page.next_offset===null||busy} onClick={()=>{if(page.next_offset!==null)void load(page.next_offset,[...past,page.offset]);}}>{tr("next")}</button><button type="button" onClick={()=>{setPage(null);setPast([]);}}>{tr("close_journal")}</button></>:<button type="button" disabled={busy} onClick={()=>void load(0,[])}>{tr("open_journal")}</button>}{busy&&<p role="status">{tr("loading")}</p>}{error&&<p role="alert">{tr(error)}</p>}</section>;
}
