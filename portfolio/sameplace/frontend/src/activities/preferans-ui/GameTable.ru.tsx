import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type DragEvent, type CSSProperties } from "react";
import { CardArtwork } from "./CardArtwork.ru";
import { EyeIcon } from "./GameIcons";
import { bidLabel, cardId, cardLabel, type Card, type RoomView, type TableTheme } from "./game-model.ru";
type Presence = "online" | "reconnecting" | "offline" | "unknown";
import { actorSeat, opponentCards, seatPosition, tableSeats, type Seat, type SeatProfile } from "./table-model";
import styles from "./preferans-table.module.css";
import { animationBetween, orderHand, passoutWidowFrame, replayWidow, visibleWidow, type SortMode } from "./interaction-model";
import { dealerFor } from "./table-interaction";
import { animateDeal, animateArrival, animateCollection, animateGather, animateWidow, DEAL_DURATION_MS, TRICK_DURATION_MS } from "./table-motion";
import { latestTrickSeat, trickTrain, opponentWidowCards } from "./table-refinements";
import { Notebook } from "./Notebook.ru";
import { WidowDisplay } from "./WidowDisplay.ru";
import { activityProgress } from "./table-details";
import { actualTrickCount } from "./claim-model";
import { counterTarget, GAG_FAKE_MS } from "./gag-model";
import { showFirstHand } from "./control-feedback";
import { lobbyReady, maySwapSeat } from "./room-preparation";
import { usePaperLift } from "./paper-lift";
import { HiddenDiscardScene } from "./HiddenDiscardScene.ru";
import {NetworkBadge} from "../../experience/NetworkBadge";
import { SheetTearScene, SHEET_TEAR_MS } from "./SheetTearScene.ru";

const positionNames = { left: "Слева", right: "Справа", bottom: "Перед собой" };
const statuses = { online: "В игре", reconnecting: "Переподключение", offline: "Отключён", unknown: "Связь неизвестна" };
const fallbackName = (seat: number) => `Игрок ${seat + 1}`;

function ActivityRing({since,now}: {since:number|undefined;now:()=>number}) {
  const [at,setAt]=useState(()=>now());
  useEffect(()=>{const timer=setInterval(()=>setAt(now()),250);return()=>clearInterval(timer);},[now,since]);
  const progress=activityProgress(since,at);
  const ringId=useId().replace(/[^a-zA-Z0-9_-]/g,"");
  return <svg className={styles.activityRing} viewBox="0 0 160 90" preserveAspectRatio="none" aria-hidden="true">
    <defs><mask id={`activity-${ringId}`} maskUnits="userSpaceOnUse" x="0" y="0" width="160" height="90"><path d="M3 81 V9 Q3 3 9 3 H151 Q157 3 157 9 V81 Q157 87 151 87 H9 Q3 87 3 81" pathLength="100" fill="none" stroke="white" strokeWidth="2.9155" strokeDasharray={`${progress} 100`}/></mask></defs>
    {progress>0&&<path d="M3 81 V9 Q3 3 9 3 H151 Q157 3 157 9 V81 Q157 87 151 87 H9 Q3 87 3 81" pathLength="100" fill="none" stroke="currentColor" strokeWidth="1.45775" strokeOpacity="0.5" strokeLinecap="butt" strokeDasharray="1.5 1.1" mask={`url(#activity-${ringId})`}/>}
  </svg>;
}

function Avatar({ seat, profile, active, presence, occupied, own, media, dealer, since, now, counterAction, controls }: {
  seat: Seat; profile?: SeatProfile; active: boolean; presence?: Presence; occupied: boolean; own: boolean; media?: ReactNode; dealer: boolean; since?:number; now:()=>number; counterAction?:ReactNode; controls?:ReactNode;
}) {
  const name = occupied ? profile?.name || fallbackName(seat) : "Свободное место";
  const link = occupied ? presence || "unknown" : "unknown";
  return <div className={styles.identity}>
    <div className={`${styles.avatar} ${active ? styles.activeAvatar : ""}`} title={name+(own?" (ты)":"")} aria-label={name} data-turn={active ? "true" : "false"} data-dealer={dealer?"true":undefined} data-connection={link}>
      {profile?.avatar && occupied ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={profile.avatar} alt="" width={64} height={64} draggable={false} />
      ) : <svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="31" fill="#263e39"/><circle cx="32" cy="24" r="11" fill="#d5c5a2"/><path d="M12 55c1-14 10-21 20-21s19 7 20 21" fill="#d5c5a2"/></svg>}
      {media}
      {dealer&&occupied&&<span className={styles.dealerBadge} title="Раздающий" aria-label="Раздающий">С</span>}
      {occupied&&profile?.networkBad===true&&<NetworkBadge/>}
      {counterAction}
      {controls&&<div className={styles.avatarControls}>{controls}</div>}
      {active&&<ActivityRing since={since} now={now}/>}
      {occupied && <span className={styles.connectionDot} data-presence={link} title={statuses[link]} />}
    </div>

  </div>;
}

function ThinkingClock({since,now}: {since:number|undefined;now:()=>number}) {
  const [at,setAt]=useState(()=>now());
  useEffect(()=>{const tick=()=>setAt(now());tick();const timer=setInterval(tick,250);return()=>clearInterval(timer);},[now,since]);
  const elapsed=since===undefined?null:Math.max(0,Math.floor((at-since)/1000));
  return <span className={styles.thinking}>Ждём… {elapsed===null?"":`${Math.floor(elapsed/60)}:${String(elapsed%60).padStart(2,"0")}`}</span>;
}
function TrickStack({view,seat,onReplay,busy}: {view:RoomView;seat:Seat;onReplay?:()=>void;busy:boolean}) {
  const [open,setOpen]=useState(false);
  const actual=actualTrickCount(view,seat);
  const count=view.tricks_won?.[seat]??0;
  const latest=latestTrickSeat(view)===seat;
  const cards=latest?view.last_trick:null;
  if(!count)return null;
  return <div className={styles.trickStackWrap} data-trick-position={seatPosition(view.my_seat,seat)??undefined} aria-label={`Взяток: ${count}`}>
    <div className={styles.trickStack} data-trick-train={seat}>
      {trickTrain(count).map(({index,turned})=><button type="button" key={index} className={styles.trickBundle} data-turned={(seatPosition(view.my_seat,seat)==="bottom"?turned:!turned)?"true":"false"} data-awarded={index>=actual?"true":undefined} data-latest={latest&&index===actual-1?"true":undefined} disabled={busy||!latest||index!==actual-1} aria-label={index>=actual?"Присуждённая взятка":latest&&index===actual-1?"Показать последнюю взятку":"Закрытая взятка"} onClick={()=>onReplay?onReplay():setOpen(v=>!v)}><span><CardArtwork decorative/></span></button>)}
    </div>
    {open&&cards&&!onReplay&&<div className={styles.trickPreview}>{cards.map(p=><span key={p.owner}><CardArtwork card={p.card}/></span>)}<button type="button" aria-label="Закрыть взятку" onClick={()=>setOpen(false)}>×</button></div>}
  </div>;
}
function SeatAtTable({ view, seat, profiles, presence, renderOpenCard, media, deck, localControls, onSeatDrop, serverNow, sortMode, onReplay, busy, localConnected, onCounter, onCounterCancel, onSwap }: {
  view: RoomView; seat: Seat; profiles: SeatProfile[] | null; presence: Presence[] | null; serverNow:()=>number; sortMode:SortMode; onReplay?:()=>void; busy:boolean; localConnected:boolean; onCounter?:(seat:Seat)=>void; onCounterCancel?:(seat:Seat)=>void; onSwap?:(seat:Seat)=>void;
  renderOpenCard: (card: Card, seat: Seat) => ReactNode; media?: ReactNode; deck?: ReactNode; localControls?: ReactNode; onSeatDrop?: (seat:Seat,e:DragEvent)=>void;
}) {
  const own = view.my_seat === seat;
  const position = seatPosition(view.my_seat, seat)!;
  const cards = opponentCards(view, seat);
  const active = actorSeat(view) === seat;
  const call = view.auction_calls?.[seat];
  const winning = view.winning_bid ?? (view.phase!=="auction"?view.high_bid:null);
  const speech = view.phase==="auction"&&call ? (call.kind==="pass"?"Пас":`${call.kind==="here"?"Здесь ":""}${call.bid?bidLabel(call.bid):""}`)
    : view.declarer===seat&&view.contract?(view.contract.kind==="regular"&&view.contract.level===6&&view.contract.suit==="S"?"Обязаловка":bidLabel(view.contract))
    : view.declarer===seat&&winning?bidLabel(winning)
    : view.defense?.[seat]?view.defense[seat]==="vist"?"Вист":view.defense[seat]==="half"?"Полвиста":"Пас":null;
  const opened = cards.open ? orderHand(cards.open, [], sortMode) : null;
  return <section className={`${styles.seat} ${styles[position]}`} data-seat={seat} data-position={position}
    aria-label={`${positionNames[position]}: ${profiles?.[seat]?.name || fallbackName(seat)}${own ? ", ты" : ""}`} onDragOver={e=>{if(onSeatDrop)e.preventDefault();}} onDrop={e=>onSeatDrop?.(seat,e)}>
    <div className={styles.avatarAnchor} data-scene-anchor={`seat.${seat}`}>{speech&&<span className={styles.callBubble}>{speech}</span>}<div className={styles.seatSignals}>{active&&<ThinkingClock since={view.activity_started_at_ms} now={serverNow}/>}</div><Avatar seat={seat} profile={profiles?.[seat]} active={active} presence={own?(localConnected?"online":"reconnecting"):presence?.[seat]} occupied={view.occupied[seat]} own={own} media={media} dealer={(dealerFor(view)??view.dealer)===seat} since={view.activity_started_at_ms} now={serverNow} controls={localControls} counterAction={view.controls?.counter?.target===seat&&onCounterCancel?<button type="button" className={styles.counterAlarm} aria-label="Снять со счётчика" title="Снять со счётчика" disabled={busy} onClick={()=>onCounterCancel(seat)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M4 3 2 5m18-2 2 2M3 3l18 18"/></svg></button>:!own&&view.my_seat!==null&&view.status==="playing"&&view.occupied[seat]&&onCounter&&counterTarget(view)===seat?<button type="button" className={styles.counterAlarm} aria-label={`Поставить на счётчик: ${profiles?.[seat]?.name||fallbackName(seat)}`} title="Поставить на счётчик" disabled={busy||counterTarget(view)!==seat} onClick={()=>onCounter(seat)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M4 3 2 5m18-2 2 2M6 19l-2 3m14-3 2 3"/></svg></button>:onSwap&&maySwapSeat(view,seat)?<button type="button" className={styles.swapSeatButton} disabled={busy} aria-label={`Поменяться с ${profiles?.[seat]?.name||fallbackName(seat)}`} title="Предложить обмен местами" onClick={()=>onSwap(seat)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h15l-4-4M19 7l-4 4M20 17H5l4-4M5 17l4 4"/></svg></button>:undefined} />
      {view.status==="lobby"&&view.occupied[seat]&&<span className={styles.lobbyPlayerName}>{profiles?.[seat]?.name||fallbackName(seat)}</span>}
      {position!=="bottom"&&<TrickStack key={`${view.game_id}:${view.played_tricks??0}:${seat}`} view={view} seat={seat} busy={busy} onReplay={onReplay}/>}
    </div>
    {deck}

    {!own && cards.count > 0 && !(view.claim?.status==="pending"&&view.claim.seat===seat)&&!(view.phase==="misere_offer"&&view.declarer===seat) && <div className={`${styles.opponentHand} ${cards.open ? styles.openHand : ""}`}
      aria-label={cards.open ? `Открытая рука: ${fallbackName(seat)}` : `Закрытых карт: ${cards.count}`}>
      {opened ? opened.map((card,index) => <div className={styles.rivalCard} data-suit-break={index>0&&opened[index-1].suit!==card.suit?"true":undefined} key={cardId(card)}>{renderOpenCard(card,seat)}</div>)
        : Array.from({length:cards.count},(_,i)=><span className={styles.rivalCard} key={i} data-card-back="true"><CardArtwork decorative /></span>)}
    </div>}
    {!own&&showFirstHand(view,seat)&&<span className={styles.firstHand}>Первым ходит {profiles?.[seat]?.name||fallbackName(seat)}</span>}
  </section>;
}

function CenterCards({ view, collecting, onField, onTableDrop, award, pendingPlay, deck, statusLine, announcement }: { statusLine:ReactNode; announcement?:ReactNode; pendingPlay?:{owner:number;card:Card}|null; view: RoomView; collecting: boolean; onField?: () => void; onTableDrop?: (e:DragEvent)=>void; award?: string; deck?:ReactNode }) {
  const frame=passoutWidowFrame(view,collecting);
  const widow = view.phase==="discard"&&!award?{count:0,cards:[]}:visibleWidow(frame.view);
  const publicWidow = replayWidow(frame.view);
  const [replay,setReplay] = useState(false);
  const showReplay = Boolean(view.is_passout && !frame.held && replay && publicWidow.length > 0);
  const opponentWidow = pendingPlay ? null : opponentWidowCards(view);
  const shown = collecting ? view.last_trick ?? [] : [...(view.trick ?? []), ...(pendingPlay&&!(view.trick??[]).some(p=>p.owner===pendingPlay.owner)?[pendingPlay]:[])];
  const names = tableSeats(view.my_seat);
  const widowNode=<>{opponentWidow&&!award?<WidowDisplay cards={opponentWidow}/>:<div className={styles.widow} data-widow-zone="true" aria-label="Прикуп" data-award={award}>
      {widow.count > 0 && <><div className={styles.widowCards}>
        {Array.from({length:widow.count},(_,i)=><span key={i} className={styles.tableCard} data-widow-card={widow.cards[i]?cardId(widow.cards[i]):undefined}><CardArtwork card={widow.cards[i]}/></span>)}
      </div></>}
      {view.is_passout&&view.status==="playing"&&widow.count===0&&publicWidow.length>0&&<><div className={styles.widowCards}>{publicWidow.map((card,i)=><span className={styles.widowGhost} key={i}>{showReplay&&<CardArtwork card={card}/>}</span>)}</div><button type="button" className={styles.widowEye} aria-label={showReplay?"Скрыть прикуп":"Показать прикуп"} aria-expanded={showReplay} onClick={()=>setReplay(v=>!v)}><EyeIcon/></button></>}
    </div>}</>;
  return <div className={styles.center}>
    {deck&&<div className={styles.nextDeck} aria-label="Колода для новой раздачи">{deck}</div>}
    <div className={styles.trickField} data-play-field="true" data-scene-anchor="table.center" aria-label="Текущая взятка" onDragOver={e=>{if(onTableDrop)e.preventDefault();}} onDrop={onTableDrop} data-collecting={collecting ? seatPosition(view.my_seat, view.last_trick_winner ?? -1) ?? undefined : undefined}>
      {widowNode}
      {(["left","right","bottom"] as const).map(position => {
        const played = shown.find(p=>p.owner===names[position]);
        return <div key={position} className={`${styles.trickSpot} ${styles[`trick_${position}`]}`} data-trick-seat={names[position]}>
          {played && <span className={styles.tableCard}><CardArtwork card={played.card}/></span>}
        </div>;
      })}
      <div className={styles.fieldStatus} data-has-cards={shown.length?"true":undefined} role="status" aria-live="polite">{announcement??statusLine}</div>
      {onField && <button type="button" className={styles.closeSharedField} onClick={onField}>Закрыть общий просмотр</button>}
    </div>
  </div>;
}

export function GameTable({view, suspended=false, tableZoom=100, counterPanel, profiles, presence, hand, actions, renderOpenCard, objects, onField, sharedPanel, mediaForSeat, deck, localControls, onSeatDrop, onTableDrop, theme, roomColor, serverNow, statusLine, pendingPlay, sortMode, onReplay, busy, onScore, announcement, sheetExit, surfaceOpacity, localConnected, claimPanel, claimButton, roundTable, tableSurface, tableOpacity, finalReviewAction, scoreAdjustment, handCount, handBreaks, onCounter, onCounterCancel, onSwap, discardScene, sharedOverlay, onOverlayClose}: {
  suspended?:boolean;view: RoomView; profiles: SeatProfile[] | null; presence: Presence[] | null;
  sharedOverlay?:{id:number;kind:"score_sheet"|"last_trick";seat:number}|null;onOverlayClose?:()=>void;
  tableZoom?:number;counterPanel?:ReactNode;claimPanel?:ReactNode;claimButton?:ReactNode;roundTable:boolean;tableSurface:string;tableOpacity:number;finalReviewAction?:ReactNode;scoreAdjustment?:ReactNode;handCount:number;handBreaks:number;onCounter?:(seat:Seat)=>void;onCounterCancel?:(seat:Seat)=>void;onSwap?:(seat:Seat)=>void;discardScene:{now:number;phase:"fake"|"deal"|null;hide:boolean};
  theme:TableTheme;roomColor?:string|null;localConnected:boolean;surfaceOpacity:number;sheetExit?:ReactNode;serverNow:()=>number;statusLine:ReactNode;sortMode:SortMode;onReplay?:()=>void;onScore?:()=>void;announcement?:ReactNode;busy:boolean;pendingPlay?:{owner:number;card:Card}|null;
  hand: ReactNode; actions: ReactNode; renderOpenCard: (card: Card, seat: Seat) => ReactNode;
  objects?: ReactNode; sharedPanel?: ReactNode; onField?: () => void;
  mediaForSeat?: (seat: Seat) => ReactNode;
  deck?: ReactNode; localControls?: ReactNode; onSeatDrop?: (seat:Seat,e:DragEvent)=>void; onTableDrop?: (e:DragEvent)=>void;
}) {
  const seats = tableSeats(view.my_seat);
  const readyLobby=lobbyReady(view);
  const inLobby = view.status === "lobby"&&!readyLobby;
  const between = view.status === "between";
  const centerChoice=view.status==="lobby"||Boolean(view.status==="awaiting_settlement"&&(view.settlement_options?.regular_choice&&view.my_seat===view.declarer||view.my_seat!==null&&view.settlement_options?.passout_pending?.includes(view.my_seat)));
  const [scoreOpen,setScoreOpen]=useState(false);
  const [dismissedFinal,setDismissedFinal]=useState<string|null>(null);
  const showFinal=Boolean(view.final_settlement&&dismissedFinal!==`${view.room_id}:${view.status}`);
  const closeScore=()=>{if(sharedOverlay?.kind==="score_sheet"){onOverlayClose?.();return;}setScoreOpen(false);if(showFinal)setDismissedFinal(`${view.room_id}:${view.status}`);};
  const [localReplay,setLocalReplay]=useState<string|null>(null);
  const replayId=`${view.game_id}:${view.played_tricks}:${view.version}`;
  const replay=onReplay??(()=>setLocalReplay(replayId));
  const previous = useRef<RoomView|null>(null);
  const tableRef=useRef<HTMLElement>(null);
  const deckPoint=useRef<{room:string;x:number;y:number}|null>(null);
  const localPaper=Boolean((sharedOverlay?.kind==="score_sheet"||showFinal||(scoreOpen&&!onScore))&&view.sheet_loser===undefined&&view.score&&!view.presentation?.overlay);
  const paperOpen=localPaper||view.presentation?.overlay?.kind==="score_sheet";
  usePaperLift(tableRef,paperOpen);
  const timer = useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const [animation,setAnimation] = useState<{kind:"deal"|"trick"|"widow"|"dealer"|"tear";game:string|null;count:number;from?:string}|null>(null);
  useLayoutEffect(()=>{
    if(suspended){previous.current=null;if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>setAnimation(null),0);return;}
    const before=previous.current;
    previous.current=view;
    const kind=before?.room_id===view.room_id&&before.status!=="closed"&&view.status==="closed"&&view.sheet_loser!==undefined?"tear":before?.room_id===view.room_id&&before?.status==="lobby"&&view.status==="lobby"&&before.lobby_setup&&view.lobby_setup&&before.lobby_setup.dealer!==view.lobby_setup.dealer?"dealer":before?.game_id===view.game_id&&before?.phase==="auction"&&view.phase==="discard"?"widow":animationBetween(before,view);
    if (kind && !(kind==="deal"&&view.redeal_gag) && document.visibilityState === "visible" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if(timer.current) clearTimeout(timer.current);
      setAnimation({kind,game:view.game_id,count:view.played_tricks??0,from:kind==="dealer"?seatPosition(view.my_seat,before?.lobby_setup?.dealer??-1)??undefined:undefined});
      timer.current=kind==="trick"&&view.is_passout?undefined:setTimeout(()=>setAnimation(null),kind==="deal"?DEAL_DURATION_MS:kind==="widow"?850:kind==="trick"?TRICK_DURATION_MS:kind==="tear"?SHEET_TEAR_MS:650);
    }
    if(before?.game_id===view.game_id&&before&&view.version>before.version&&tableRef.current&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches){
      const play=view.trick?.at(-1);
      if(play&&!(view.is_passout&&tableRef.current.dataset.holdingTrick==="true")&&view.my_seat!==before.controller&&play.owner!==view.my_seat&&(view.trick?.length??0)>(before.trick?.length??0))animateArrival(tableRef.current,play.owner);
    }
  },[view,suspended]);
  useEffect(()=>()=>{if(timer.current) clearTimeout(timer.current);},[]);
  const active=!suspended&&animation&&animation.game===view.game_id&&animation.count===(view.played_tricks??0)?animation.kind:null;
  const collecting=!between&&active==="trick" && (Boolean(view.is_passout)||(!(view.trick?.length)&&!pendingPlay));
  const dealing=(active==="deal"||discardScene.phase!==null)&&view.phase==="auction";
  const gagAt=view.redeal_gag?.at_ms;
  const animationSeat=view.last_trick_winner;
  const currentDealer=view.dealer;
  const dealOrder=dealing?(view.hand??[]).map(cardId).join(","):"";
  useLayoutEffect(()=>{
    const table=tableRef.current;
    if(!between||!table)return;
    const target=table.querySelector<HTMLElement>("[data-deck-collect-target]");
    const field=table.querySelector<HTMLElement>("[data-play-field]");
    if(!target||!field)return;
    const locate=()=>{const d=target.getBoundingClientRect(),f=field.getBoundingClientRect();if(f.width&&f.height)deckPoint.current={room:view.room_id,x:(d.left+d.width/2-f.left)/f.width,y:(d.top+d.height/2-f.top)/f.height};};
    locate();const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(locate):null;observer?.observe(table);
    const cleanup=window.matchMedia("(prefers-reduced-motion: reduce)").matches?undefined:animateGather(table);
    return()=>{observer?.disconnect();cleanup?.();};
  },[between,view.room_id,view.game_id]);
  useLayoutEffect(()=>{
    const table=tableRef.current;
    if(!table)return;
    if(dealing&&currentDealer!==undefined&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches){
      const elapsed=discardScene.phase&&gagAt!==undefined?Math.max(0,serverNow()-gagAt-(discardScene.phase==="deal"?GAG_FAKE_MS:0)):0;
      const field=table.querySelector<HTMLElement>("[data-play-field]")?.getBoundingClientRect(),point=deckPoint.current;
      const origin=field&&point?.room===view.room_id&&discardScene.phase!=="deal"?new DOMRect(field.left+field.width*point.x,field.top+field.height*point.y,0,0):undefined;
      return animateDeal(table,currentDealer,dealOrder.split(","),elapsed,origin,discardScene.phase==="fake");
    }
    if(collecting&&animationSeat!=null)return animateCollection(table,animationSeat,view.is_passout?()=>setAnimation(null):undefined);
  },[dealing,dealOrder,collecting,animationSeat,currentDealer,view.is_passout,view.game_id,view.played_tricks,discardScene.phase,gagAt,serverNow,view.room_id]);
  const widowRecipient=active==="widow"?view.declarer:null;
  useLayoutEffect(()=>{
    const table=tableRef.current;
    if(!table||widowRecipient==null)return;
    return animateWidow(table,widowRecipient);
  },[widowRecipient,view.game_id]);
  useLayoutEffect(()=>{
    const el=tableRef.current;if(!el)return;
    const fit=()=>{
      const viewport=window.visualViewport;
      let reserve=2;
      for(let parent=el.parentElement;parent&&parent!==el.closest("[data-activity-workspace]");parent=parent.parentElement){
        const css=getComputedStyle(parent);
        reserve+=(parseFloat(css.paddingBottom)||0)+(parseFloat(css.borderBottomWidth)||0)+(parseFloat(css.marginBottom)||0);
      }
      const scene=el.parentElement!;
      const top=scene.getBoundingClientRect().top+window.scrollY;
      const height=`${Math.max(1,Math.floor((viewport?.height??window.innerHeight)+(viewport?.offsetTop??0)-top-reserve))}px`;
      el.style.setProperty("--available-table-height",height);
      scene.style.setProperty("--available-table-height",height);
      scene.style.setProperty("--unscaled-table-width",`${scene.clientWidth}px`);
    };
    fit();window.addEventListener("resize",fit);window.visualViewport?.addEventListener("resize",fit);document.addEventListener("fullscreenchange",fit);
    const header=el.closest("[data-activity-workspace]")?.querySelector("[data-activity-space-header]");
    const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(fit):null;
    if(header&&observer)observer.observe(header);
    if(el.parentElement&&observer)observer.observe(el.parentElement);
    const gameHeader=el.closest("[data-activity-workspace]")?.querySelector("[data-preferans-game-header]");
    if(gameHeader&&observer)observer.observe(gameHeader);
    return()=>{observer?.disconnect();window.removeEventListener("resize",fit);window.visualViewport?.removeEventListener("resize",fit);document.removeEventListener("fullscreenchange",fit);};
  },[inLobby,tableZoom]);
  return <div className={styles.tableScene} data-table-zoomed={tableZoom!==100?"true":undefined} style={{"--table-zoom":tableZoom/100} as CSSProperties}><section ref={tableRef} data-gag-fake={discardScene.phase==="fake"?"true":undefined} data-gag-active={discardScene.phase?"true":undefined} data-hide-flight={discardScene.hide?"true":undefined} data-furniture={objects?"true":undefined} data-round-table={roundTable?"true":undefined} data-table-surface={tableSurface} data-claim-pending={view.claim?.status==="pending"||view.phase==="misere_offer"?"true":undefined} data-theme={theme==="glass"?"felt":theme} data-room-color={roomColor&&/^#[0-9a-f]{6}$/i.test(roomColor)?"true":undefined} style={{"--surface-opacity":surfaceOpacity,"--table-opacity":tableOpacity,"--room-color":roomColor??undefined} as CSSProperties} data-holding-trick={collecting?"true":undefined} data-playing={inLobby?undefined:"true"} data-between-deals={view.status==="between"?"true":undefined} data-dealing={dealing?"true":undefined} data-deck-from={active==="dealer"?animation?.from:undefined} data-local-dealer={seatPosition(view.my_seat,view.dealer??-1)??undefined} className={styles.table} aria-label="Игровой стол" data-table-view="true" data-lobby={inLobby?"true":undefined} data-paper-open={paperOpen?"true":undefined} data-center-choice={centerChoice?"true":undefined}>
    <div className={styles.tableTop}>
      <SeatAtTable serverNow={serverNow} sortMode={sortMode} onReplay={replay} busy={busy} view={view} seat={seats.left} onCounter={onCounter} onCounterCancel={onCounterCancel} onSwap={onSwap} localConnected={localConnected} profiles={profiles} presence={presence} renderOpenCard={renderOpenCard} media={mediaForSeat?.(seats.left)} deck={!readyLobby&&!between&&dealerFor(view)===seats.left?deck:undefined} onSeatDrop={onSeatDrop}/>
      <CenterCards statusLine={centerChoice?<div className={styles.settlementChoice} data-table-actions="true">{statusLine}{actions}</div>:statusLine} announcement={announcement} pendingPlay={pendingPlay} key={`${view.room_id}:${view.game_id}`} deck={between?deck:undefined} view={view} collecting={collecting} onField={onField} onTableDrop={onTableDrop} award={active==="widow"?seatPosition(view.my_seat,view.declarer??-1)??undefined:undefined}/>
      <SeatAtTable serverNow={serverNow} sortMode={sortMode} onReplay={replay} busy={busy} view={view} seat={seats.right} onCounter={onCounter} onCounterCancel={onCounterCancel} onSwap={onSwap} localConnected={localConnected} profiles={profiles} presence={presence} renderOpenCard={renderOpenCard} media={mediaForSeat?.(seats.right)} deck={!readyLobby&&!between&&dealerFor(view)===seats.right?deck:undefined} onSeatDrop={onSeatDrop}/>
    </div>
    {view.score&&<button type="button" className={styles.tablePaper} data-paper-miniature="true" data-scene-anchor="score.sheet" data-sheet-discarded={view.status==="closed"&&view.sheet_loser!==undefined?"true":undefined} aria-label="Открыть пульку" title="Пулька" disabled={busy||view.status==="closed"&&view.sheet_loser!==undefined} onClick={()=>onScore?onScore():setScoreOpen(true)}>
      <Notebook view={view} profiles={profiles} miniature/>
    </button>}
    {localPaper&&<section data-paper-lift="true" className={`${styles.localDrawer} ${styles.scoreDrawer} ${styles.tableScoreDrawer}`} role="dialog" aria-label="Пулька"><Notebook view={view} profiles={profiles} reviewAction={finalReviewAction} scoreAdjustment={scoreAdjustment} title={view.final_review?"Проверка итоговых расчётов":view.final_settlement?"Закончили!":`${profiles?.[sharedOverlay?.seat??view.my_seat??-1]?.name||fallbackName(sharedOverlay?.seat??view.my_seat??0)} смотрит листик`} sheetExit={sheetExit} onClose={closeScore}/></section>}
    {paperOpen&&view.hidden_discard&&!discardScene.phase&&!discardScene.hide&&<div className={styles.paperHiddenCards} aria-label="Две закрытые карты под листиком">{[0,1].map(i=><span key={i}><CardArtwork decorative/></span>)}</div>}
    {inLobby&&objects}
    {sharedPanel}
    {claimPanel}
    {paperOpen&&counterPanel&&<div className={styles.paperCounter}>{counterPanel}</div>}
    {active==="tear"&&view.sheet_loser!==undefined&&view.score&&<SheetTearScene view={view} profiles={profiles}/>}
    {(discardScene.hide||discardScene.phase==="fake")&&<HiddenDiscardScene key={`${view.game_id}:${discardScene.phase??"hide"}`} view={view} {...discardScene} serverNow={serverNow} name={seat=>profiles?.[seat]?.name||fallbackName(seat)}/>}
    {(sharedOverlay?.kind==="last_trick"||!onReplay&&localReplay===replayId)&&view.last_trick?.length===3&&<section className={styles.localReplay} role="dialog" aria-label="Последняя взятка"><strong>{profiles?.[sharedOverlay?.seat??view.my_seat??-1]?.name||fallbackName(sharedOverlay?.seat??view.my_seat??0)} смотрит последнюю взятку</strong><div className={styles.localReplayCards}>{view.last_trick.map(p=><div key={p.owner}><span>{profiles?.[p.owner]?.name||fallbackName(p.owner)}</span><CardArtwork card={p.card}/></div>)}</div><button type="button" disabled={!!sharedOverlay&&!onOverlayClose} onClick={()=>sharedOverlay?onOverlayClose?.():setLocalReplay(null)}>Закрыть</button></section>}
    <div className={styles.bottomArea} style={{"--hand-count":handCount,"--hand-breaks":handBreaks} as CSSProperties}>
      <SeatAtTable serverNow={serverNow} sortMode={sortMode} onReplay={replay} busy={busy} view={view} seat={seats.bottom} onCounterCancel={onCounterCancel} localConnected={localConnected} profiles={profiles} presence={presence} renderOpenCard={renderOpenCard} media={mediaForSeat?.(seats.bottom)} deck={!readyLobby&&!between&&dealerFor(view)===seats.bottom?deck:undefined} onSeatDrop={onSeatDrop} localControls={localControls}/>
      {!inLobby&&<div className={styles.handColumn}>
        {view.my_seat!==null&&showFirstHand(view,view.my_seat)&&<span className={styles.firstHand}>{view.turn===view.my_seat?"Ход за тобой":`Первым ходит ${profiles?.[view.my_seat]?.name||fallbackName(view.my_seat)}`}</span>}
        {view.my_seat!==null&&<TrickStack key={`${view.game_id}:${view.played_tricks??0}:${seats.bottom}`} view={view} seat={seats.bottom} busy={busy} onReplay={replay}/>}
        {!centerChoice&&<div className={styles.decision} data-table-actions="true">{actions}</div>}
        {claimButton&&<div className={styles.claimButton}>{claimButton}</div>}
        {view.my_seat!==null&&<div className={styles.ownHand} data-own-hand="true" data-scene-anchor="seat.self.hand" inert={Boolean(discardScene.phase)} data-claim-hidden={(view.claim?.status==="pending"&&view.claim.seat===view.my_seat||view.phase==="misere_offer"&&view.declarer===view.my_seat)?"true":undefined}>{hand}</div>}
      </div>}
      {!inLobby&&objects&&<div className={styles.bottomFurniture} data-radio-dock="true">{objects}</div>}
      {inLobby && <p className={styles.lobbyHint}>Занято мест: {view.occupied.filter(Boolean).length} из 3</p>}
    </div>
  </section></div>;
}

export function PreviousTrick({view}: {view: RoomView}) {
  if (!view.last_trick?.length) return <p>Последняя взятка ещё не сыграна.</p>;
  return <div className={styles.previous} aria-label="Последняя взятка">
    {view.last_trick.map((play,i)=><div key={`${i}-${cardLabel(play.card)}`}><span>{fallbackName(play.owner)}</span><span className={styles.tableCard}><CardArtwork card={play.card}/></span></div>)}
    <small>Личный просмотр. Общий показ и пауза будут добавлены в PR13.</small>
  </div>;
}
