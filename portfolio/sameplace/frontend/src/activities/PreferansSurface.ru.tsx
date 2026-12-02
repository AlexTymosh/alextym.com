"use client";
import {useEffect,useMemo,useRef,useState,type DragEvent,type ReactNode} from "react";
import {roomRequest,type RoomPerson} from "../rooms/client";
import {failure,t} from "../social/helpers";
import type {Person} from "../social/types";
import type {MediaView} from "../media/types";
import {VideoTile} from "../media/MediaPanel";
import type {AuthorizedView,JsonValue,SessionSummary,ActivityCommand,CommandReceipt,PresentationEvent} from "./wire.generated";
import {GameTable} from "./preferans-ui/GameTable.ru";
import {CardArtwork} from "./preferans-ui/CardArtwork.ru";
import {BidPanel} from "./preferans-ui/BidPanel.ru";
import {PreferansCommands} from "./PreferansCommands.ru";
import {NotebookHistory} from "./NotebookHistory.ru";
import {CounterDisplay} from "./CounterDisplay.ru";
import {EyeIcon} from "./preferans-ui/GameIcons";
import {AnimationRuntime,SceneAnchors} from "./animation-runtime";
import {Deck} from "./preferans-ui/Deck.ru";
import {CardBackContext} from "./preferans-ui/CardBackTheme";
import {useDiscardScene} from "./preferans-ui/HiddenDiscardScene.ru";
import {attachCardPointerDrag} from "./preferans-ui/pointer-drag";
import {cardId,cardLabel,moveCard,phaseLabel,type RoomView,type Card,type Bid,type TableTheme} from "./preferans-ui/game-model.ru";
import {isCard,type Seat} from "./preferans-ui/table-model";
import {orderHand,type SortMode} from "./preferans-ui/interaction-model";
import type {BackTheme} from "./preferans-ui/table-interaction";
import old from "./preferans-ui/preferans-game.module.css";
import styles from "./activity-space.module.css";

type Obj=Record<string,JsonValue>;
const obj=(v:unknown):Obj=>v&&typeof v==="object"&&!Array.isArray(v)?v as Obj:{};
const list=(v:unknown):JsonValue[]=>Array.isArray(v)?v:[];
const cards=(v:unknown):Card[]=>list(v).filter(isCard);
const num=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)?v:undefined;
const seat=(v:unknown):number|null=>typeof v==="number"&&[0,1,2].includes(v)?v:null;
function bid(v:unknown):Bid|null{const b=obj(v);return typeof b.kind==="string"&&["regular","misere","misere_no_widow","ten_no_widow"].includes(b.kind)&&(b.level===null||typeof b.level==="number")&&(b.suit===null||typeof b.suit==="string"&&["S","C","D","H"].includes(b.suit))?b as unknown as Bid:null;}
function plays(v:unknown){return list(v).flatMap(p=>{const a=obj(p);return seat(a.owner)!==null&&isCard(a.card)?[{owner:a.owner as number,card:a.card}]:[];});}
function same(a:unknown,b:unknown):boolean {
  if(a===b)return true;
  if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>same(v,b[i]));
  if(!a||!b||typeof a!=="object"||typeof b!=="object")return false;
  const x=a as Record<string,unknown>,y=b as Record<string,unknown>,keys=Object.keys(x);
  return keys.length===Object.keys(y).length&&keys.every(k=>Object.prototype.hasOwnProperty.call(y,k)&&same(x[k],y[k]));
}
export function choices(v:AuthorizedView,fresh:boolean):Record<string,Obj[]>{const data=obj(v.view.command_choices);const result:Record<string,Obj[]>={};if(fresh&&v.role==="player"&&v.lifecycle==="running")for(const a of v.actions)if(Object.prototype.hasOwnProperty.call(data,a.action)&&Array.isArray(data[a.action]))result[a.action]=list(data[a.action]).map(obj);return result;}
export function legacyView(v:AuthorizedView,s:SessionSummary,fresh:boolean):RoomView{
  const d=v.view,c=choices(v,fresh),mine=v.role==="player"?v.seats.find(x=>x.seat_id===v.viewer_seat_id)?.order??null:null;
  const status:RoomView["status"]=v.lifecycle==="completed"?"closed":v.lifecycle==="configuring"||v.lifecycle==="ready"?"lobby":d.session_phase==="between"?"between":d.session_phase==="settlement"||d.session_phase==="final_review"||v.lifecycle==="final_review"?"awaiting_settlement":"playing";
  const r:RoomView={room_id:v.activity_id,version:v.revision,status,occupied:[0,1,2].map(i=>v.seats.some(x=>x.order===i&&x.controller!=="vacant")),my_seat:mine,room_admin:s.can_organize,game_id:typeof d.round_no==="number"?`${v.activity_id}:${d.round_no}`:null,phase:typeof d.phase==="string"?d.phase as RoomView["phase"]:undefined,dealer:num(d.dealer),turn:seat(d.turn),controller:seat(d.controller),first_hand:num(d.first_hand),declarer:seat(d.declarer),high_bid:bid(d.high_bid),winning_bid:bid(d.winning_bid),contract:bid(d.contract),played_tricks:num(d.played_tricks),last_trick_winner:num(d.last_trick_winner),is_passout:d.is_passout===true,hand_counts:list(d.hand_counts).map(Number),tricks_won:list(d.tricks_won).map(Number),trick:plays(d.trick),last_trick:plays(d.last_trick),defense:list(d.defense).map(x=>typeof x==="string"?x:null),mode:typeof d.mode==="string"?d.mode:null};
  if(status==="lobby")r.lobby_setup={ready:s.seats.map(x=>x.ready),dealer:num(s.config?.dealer)??2,target:num(obj(s.config?.parameters).pool_target)??20,ruleset:"sdk",ruleset_version:v.module.rules_schema_version};
  if(d.score&&typeof d.score==="object"&&!Array.isArray(d.score))r.score=d.score as unknown as RoomView["score"];
  if(fresh&&mine!==null){r.hand=cards(d.phase==="discard"?d.discard_options??d.hand:d.hand);r.widow=cards(d.widow);r.own_discard=cards(d.own_discard);r.open_hands=list(d.open_hands).flatMap(x=>{const a=obj(x);return seat(a.seat)!==null?[{seat:a.seat as number,cards:cards(a.cards)}]:[];});r.legal_cards=(c.play??[]).map(x=>x.card).filter(isCard);r.legal_bids=(c.bid??[]).map(x=>bid(x.bid)).filter((x):x is Bid=>x!==null);r.legal_contracts=(c.declare??[]).map(x=>bid(x.bid)).filter((x):x is Bid=>x!==null);r.can_say_here=!!c.here;r.can_claim=c.claim_offer?true:undefined;r.can_offer_misere=c.misere_offer?true:undefined;if(d.controls&&typeof d.controls==="object"&&!Array.isArray(d.controls))r.controls=d.controls as unknown as RoomView["controls"];if(d.hidden_discard)r.hidden_discard=d.hidden_discard as unknown as RoomView["hidden_discard"];if(d.redeal_gag)r.redeal_gag=d.redeal_gag as unknown as RoomView["redeal_gag"];if(d.auction_calls)r.auction_calls=d.auction_calls as unknown as RoomView["auction_calls"];if(d.settlement_options)r.settlement_options=d.settlement_options as unknown as RoomView["settlement_options"];if(d.misere_offer)r.misere_offer=d.misere_offer as unknown as RoomView["misere_offer"];const claim=obj(d.claim);if(seat(claim.seat)!==null)r.claim={seat:claim.seat as number,status:"pending",voters:list(claim.voters).map(Number),approved:list(claim.approved).map(Number),rejected_by:null,awarded:0,cards:cards(claim.cards),...(typeof claim.defender_target==="number"?{defender_target:claim.defender_target}:{})};}
  if(typeof d.end_reason==="string")r.end_reason=d.end_reason;
  if(status==="closed"&&seat(d.sheet_loser)!==null)r.sheet_loser=d.sheet_loser as number;
  const accounting=obj(d.final_accounting),final=obj(d.final_settlement);
  const pairs=list(accounting.pairs).map(row=>list(row).map(Number)),net=list(accounting.net).map(Number);
  if(r.sheet_loser===undefined&&pairs.length===3&&pairs.every(row=>row.length===3&&row.every(Number.isSafeInteger))&&net.length===3&&net.every(Number.isSafeInteger)){
    r.final_settlement={pairs,net};
    if(status==="awaiting_settlement")r.final_review=true;
    r.final_hill_vists=list(accounting.hill_vists).map(Number);
    r.final_punches=list(final.punches) as unknown as RoomView["final_punches"];
  }
  if(d.notebook&&typeof d.notebook==="object"&&!Array.isArray(d.notebook))r.score_sheet=d.notebook as unknown as RoomView["score_sheet"];
  // The SDK's current notebook is a bounded history, not the original complete ledger.
  // Display authoritative totals without claiming full historical parity.
  return r;
}
const now=()=>Date.now();
export type WorkspaceMedia={media:MediaView;people:Person[];profiles:RoomPerson[];controls?:ReactNode;menu?:ReactNode;review?:()=>void};
export default function PreferansSurface({view,session,fresh,slug,connection,onRefresh,workspace,events,retainScene=false}:{view:AuthorizedView;session:SessionSummary;fresh:boolean;slug:string;connection:string;onRefresh:()=>void;workspace:WorkspaceMedia;events?:PresentationEvent[];retainScene?:boolean}){
  const root=useRef<HTMLDivElement>(null),running=useRef(false),drag=useRef<{id:string;owner:number;revision:number}|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[sort,setSort]=useState<SortMode>("grouped"),[manual,setManual]=useState<string[]>([]),[chosen,setChosen]=useState<string[]>([]),[theme,setTheme]=useState<TableTheme>("felt"),[back,setBack]=useState<BackTheme>("classic"),[peek,setPeek]=useState(false),[zoom,setZoom]=useState(100),[transparency,setTransparency]=useState(0),[pendingRevision,setPendingRevision]=useState<number|null>(null);
  const v=useMemo(()=>legacyView(view,session,retainScene||fresh),[view,session,retainScene,fresh]),allowed=choices(view,fresh),displayAllowed=choices(view,true),scene=useDiscardScene(v,now);
  const animation=useRef<AnimationRuntime|null>(null);
  useEffect(()=>{const node=root.current;if(!node)return;const anchors=new SceneAnchors(node);const instance=new AnimationRuntime(name=>anchors.find(name),()=>window.matchMedia("(prefers-reduced-motion: reduce)").matches);animation.current=instance;instance.register("deal_settled",async(_event,{signal,anchor})=>{const el=anchor("score.sheet");if(!el||typeof el.animate!=="function")return;const effect=el.animate([{opacity:.75},{opacity:1}],{duration:220});const cancel=()=>effect.cancel();signal.addEventListener("abort",cancel,{once:true});try{await effect.finished;}catch{/* replaced by newer snapshot */}finally{signal.removeEventListener("abort",cancel);}});return()=>{instance.dispose();animation.current=null;};},[]);
  useEffect(()=>{animation.current?.accept(view.activity_id,view.revision,events??[]);},[view.activity_id,view.revision,events]);
  useEffect(()=>{const el=root.current;if(el)return attachCardPointerDrag(el);},[]);
  const hand=orderHand(v.hand??[],manual,sort),discard=hand.filter(c=>chosen.includes(cardId(c))),blocked=busy||!fresh||(pendingRevision!==null&&view.revision<pendingRevision)||scene.phase!==null;
  async function send(action:string,payload:Record<string,unknown>={}){if(running.current||blocked||!Object.prototype.hasOwnProperty.call(allowed,action))return false;const variants=allowed[action];if(variants.length&&!variants.some(x=>same(x,payload))&&action!=="discard")return false;running.current=true;setBusy(true);setError("");try{const command:ActivityCommand={request_id:crypto.randomUUID(),activity_id:view.activity_id,expected_revision:view.revision,controller_generation:view.controller_generation??null,module:view.module,action,payload:payload as Record<string,JsonValue>};const receipt=await roomRequest<CommandReceipt>(`rooms/${slug}/activity/command`,{connection_id:connection,command});setPendingRevision(receipt.revision);setChosen([]);return true;}catch(e){setError(failure(e));return false;}finally{running.current=false;setBusy(false);onRefresh();}}
  const participants=[0,1,2].map(i=>{const id=view.seats.find(s=>s.order===i)?.participant_id;return workspace.people.find(p=>p.id===id);});
  const profiles=participants.map(p=>{const profile=workspace.profiles.find(x=>x.public_id===p?.id);return {name:profile?.display_name??p?.nickname??null,avatar:profile?.photo_url??null};});
  function mediaForSeat(i:Seat){const p=participants[i];if(!p)return null;const stream=p.self?workspace.media.local:workspace.media.remote[p.id];const camera=p.self?workspace.media.camera:workspace.media.state?.peers.find(x=>x.id===p.id)?.camera;return camera&&stream?<div className={styles.video}><VideoTile stream={stream}/></div>:null;}
  function play(c:Card,owner:number){const choice=allowed.play?.find(x=>x.owner===owner&&same(x.card,c));if(choice)void send("play",choice);}
  function onTableDrop(e:DragEvent){e.preventDefault();const d=drag.current;drag.current=null;if(!d||d.revision!==view.revision)return;const candidate=allowed.play?.find(x=>x.owner===d.owner&&isCard(x.card)&&cardId(x.card)===d.id);if(candidate)void send("play",candidate);}
  function renderCard(c:Card,owner:number,own=false){const id=cardId(c),legal=allowed.play?.some(x=>x.owner===owner&&same(x.card,c));return <button type="button" className={old.playingCard} data-card={id} data-playable={legal?"true":undefined} aria-label={cardLabel(c)} aria-pressed={own&&chosen.includes(id)} draggable={!blocked&&(own||!!legal)} disabled={blocked} onDragStart={e=>{drag.current={id,owner,revision:view.revision};e.dataTransfer.setData("text/plain",id);}} onDragOver={e=>{if(own)e.preventDefault();}} onDrop={e=>{if(!own)return;e.preventDefault();e.stopPropagation();const d=drag.current;if(d?.revision===view.revision&&d.owner===owner)setManual(moveCard(hand.map(cardId),d.id,id));drag.current=null;}} onClick={()=>{if(own&&v.phase==="discard"&&allowed.discard)setChosen(old=>old.includes(id)?old.filter(x=>x!==id):old.length<2?[...old,id]:old);else if(legal)play(c,owner);}}><CardArtwork card={c}/></button>;}
  const handNode=<div className={old.handsPanel}>{v.phase==="discard"&&displayAllowed.discard&&<div className={old.discardSlots} aria-label="Зона сноса">{[0,1].map(i=>{const c=discard[i];return <button key={i} type="button" className={old.discardSlot} disabled={blocked||!c} aria-label={c?`Вернуть карту ${cardLabel(c)} в руку`:"Место для сноса"} onClick={()=>c&&setChosen(old=>old.filter(x=>x!==cardId(c)))}>{c?<CardArtwork card={peek?c:undefined}/>:"+"}</button>;})}<div className={old.discardActions}><button type="button" aria-label="Посмотреть выбранный снос" aria-pressed={peek} onClick={()=>setPeek(p=>!p)}><EyeIcon/></button><button type="button" className={old.primary} disabled={blocked||discard.length!==2} onClick={()=>void send("discard",{cards:discard})}>Снести две карты</button><button type="button" disabled={blocked||discard.length!==2} onClick={()=>void send("discard",{cards:discard,hide_under_sheet:true})}>Спрятать надежно</button></div></div>}
    <div className={old.handRow}>{hand.filter(c=>v.phase!=="discard"||!chosen.includes(cardId(c))).map(c=><div key={cardId(c)} data-hand-card="true" className={old.cardWithSort}>{renderCard(c,v.my_seat??0,true)}</div>)}</div></div>;
  const bidPhase=(v.phase==="auction"&&(displayAllowed.bid||displayAllowed.pass))||(v.phase==="declare"&&displayAllowed.declare);
  const legacyReview=!session.seats.some(s=>s.participant_id===session.organizer)&&!displayAllowed.final_confirm;
  const skip=new Set(["play","discard","next_deal","counter_start","counter_cancel",...(legacyReview?[]:["final_prepare"]),...(bidPhase?["bid","pass","here","declare","without_three","misere_offer"]:[]),...((v.phase!=="play"||!(v.contract?.kind==="misere"||v.contract?.kind==="misere_no_widow"))?["misere_offer"]:[])]);
  const actions=<>{bidPhase&&<BidPanel view={v} busy={blocked} authorizedActions={Object.keys(displayAllowed)} command={(a,p)=>void send(a,p)}/>}<PreferansCommands key={`${view.activity_id}:${view.controller_generation}`} view={view} allowed={displayAllowed} blocked={blocked} skip={skip} send={send} error={error} profiles={profiles}/></>;
  const counter=v.controls?.counter;
  const counterDisplay=counter?<CounterDisplay key={`${view.activity_id}:${view.revision}:${view.lifecycle}`} counter={counter} paused={view.lifecycle!=="running"||!!v.controls?.paused} name={i=>profiles[i]?.name??`Игрок ${i+1}`} multiplier={v.controls?.policy?.counter_multiplier??3}/>:null;
  const paper=<>{fresh&&view.role==="player"&&v.score_sheet&&<NotebookHistory key={`${view.activity_id}:${view.revision}:${view.viewer_seat_id}:${view.controller_generation}:${connection}`} view={view} slug={slug} connection={connection} names={profiles.map(p=>p.name)}/>}<PreferansCommands placement="paper" view={view} allowed={displayAllowed} blocked={blocked} skip={skip} send={send} error={error} profiles={profiles}/>{session.can_confirm_review&&workspace.review&&<button type="button" disabled={blocked} onClick={workspace.review}>Подтвердить результат</button>}</>;
  return <div ref={root} className={`${old.tableRoot} ${styles.tableArea} ${styles.preferansRoom}`} aria-busy={!fresh} hidden={!retainScene&&!fresh}><CardBackContext.Provider value={back}><header className={styles.gameHeader}><span>{t("space.game_title")}</span><details data-dismiss-outside="true" className={styles.tableMenu}><summary>Меню</summary><div className={styles.tableMenuBody}>{workspace.menu}{view.role!=="player"&&workspace.controls}<label>Сортировка <select value={sort} onChange={e=>{setSort(e.target.value as SortMode);setManual([]);}}><option value="grouped">По группам</option><option value="suit">По мастям</option></select></label><label>Стол <select value={theme} onChange={e=>setTheme(e.target.value as TableTheme)}><option value="felt">Сукно</option><option value="blue">Синий</option><option value="wood">Дерево</option><option value="glass">Стекло</option></select></label><label>Рубашка <select value={back} onChange={e=>setBack(e.target.value as BackTheme)}><option value="classic">Классика</option><option value="ornament">Орнамент</option><option value="red-blue">Красно-синяя</option><option value="green">Зелёная</option></select></label><label>Масштаб <input type="range" min="75" max="125" step="5" value={zoom} onChange={e=>setZoom(Number(e.target.value))}/></label><label>Прозрачность стола <input type="range" min="0" max="90" step="5" value={transparency} onChange={e=>setTransparency(Number(e.target.value))}/></label></div></details><span role="status" className={styles.realtimeIndicator} data-live={fresh&&retainScene}>{t(fresh?(retainScene?"space.live":"space.fallback"):"space.syncing")}</span></header>{error&&<p role="alert" className={styles.error}>{error}</p>}<GameTable view={v} profiles={profiles} presence={participants.map(p=>p?"online":"offline")} tableZoom={zoom} roundTable={false} tableSurface="green" tableOpacity={1-transparency/100} handCount={hand.length} handBreaks={0} discardScene={scene} theme={theme} localConnected={true} surfaceOpacity={1} serverNow={now} statusLine={counterDisplay??phaseLabel(v.phase)} counterPanel={counterDisplay} sortMode={sort} busy={blocked} hand={handNode} actions={actions} scoreAdjustment={paper} renderOpenCard={(c,owner)=>renderCard(c,owner)} mediaForSeat={mediaForSeat} localControls={view.role==="player"?workspace.controls:null} onCounter={displayAllowed.counter_start?()=>void send("counter_start",{}):undefined} onCounterCancel={displayAllowed.counter_cancel?()=>void send("counter_cancel",{}):undefined} onTableDrop={onTableDrop} deck={displayAllowed.next_deal?<Deck enabled={!blocked} canDeal start={()=>void send("next_deal",displayAllowed.next_deal[0]??{})} drag={()=>{}} end={()=>{}}/>:undefined}/></CardBackContext.Provider></div>;
}
