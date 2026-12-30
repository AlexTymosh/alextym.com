"use client";
import {useEffect,useRef,useState,type ReactNode} from "react";
import type {ActivityManifest,LobbyConfiguration} from "./wire.generated";
import {RulesEditor} from "./RulesEditor";
import {activityName,adapterFor,RulesReview,preloadActivitySurface} from "./client-adapters";
import {preparationState,type PreparationGuest,type PreparationBlock} from "./preparation-model";
import styles from "./preparation.module.css";
import {ActivityTransitionDialog} from "../design-system/RoomDialog";

export type ConditionChange={path:string[];before_present:boolean;after_present:boolean;before:unknown;after:unknown};
export type DeputyControls={deputy_id?:string|null;deputy_offer_id?:string|null;deputy_candidates?:string[];can_accept_deputy?:boolean;can_claim_organizer?:boolean};
type Lobby=DeputyControls&{pending_rule_changes?:ConditionChange[];revision:number;configuration:LobbyConfiguration|null;people:PreparationGuest[];my_intent?:PreparationGuest["intent"];promoting:boolean;launch_protocol?:boolean;conditions_revision?:number};
type Props={slug:string;connection:string;manifest?:ActivityManifest;capacity:number;lobby:Lobby;canOrganize:boolean;self?:string;fresh:boolean;busy:boolean;slotOccupied:boolean;seating?:ReactNode;seatVote?:boolean;onLeave?:()=>void;onAction:(action:string,fields?:object)=>Promise<boolean>};
const conditionNames:Record<string,string>={player_count:"Количество игроков",spectator_mode:"Режим просмотра",game_master:"Ведущий",pool_target:"Размер пульки",team_size:"Размер команды",team_assignments:"Распределение команд",score_limit:"Лимит очков",target_score:"Лимит очков",module:"Версия игры"};
function conditionName(path:string[]){const key=path[path.length-1];return conditionNames[key]??path.filter(x=>x!=="config"&&x!=="parameters").join(" / ");}
function conditionValue(value:unknown,present:boolean){return present?JSON.stringify(value):"Не задано";}
const intentLabel={play:"Готов играть",watch:"Зритель",company:"Останется в компании",undecided:"Ожидаем решения"} as const;
const explanations:Record<PreparationBlock,string>={configure:"Сначала настрой и примени правила партии.",editing:"Примени изменения или закрой редактор без сохранения.",syncing:"Ожидаем подтверждённое состояние от сервера.",busy:"Сохраняем изменения…",slot:"В комнате уже есть активная партия.",master:"Ведущий должен подтвердить участие кнопкой «Буду играть».",organizer:"Организатор должен быть выбран игроком или ведущим.",not_enough:"Недостаточно участников, подтвердивших желание играть.",selection:"Организатору нужно выбрать необходимое количество игроков.",technical:"Ожидаем загрузку игрового интерфейса у выбранных игроков.",ready:"Состав выбран. После подготовки каждый игрок подтвердит готовность перед началом."};

export function ActivityPreparation({slug,connection,manifest,capacity,lobby,canOrganize,self,fresh,busy,slotOccupied,seating,seatVote=false,onLeave,onAction}:Props){
  const cfg=lobby.configuration;
  const [editing,setEditing]=useState(false);
  const [deputyTarget,setDeputyTarget]=useState("");
  const [applying,setApplying]=useState(false);
  const [loadFailed,setLoadFailed]=useState(false),[retry,setRetry]=useState(0);
  const attempted=useRef("");
  const modern=!!lobby.launch_protocol;
  const ready=lobby.people.find(p=>p.id===self)?.technical_ready===true;
  const actionRef=useRef(onAction);
  useEffect(()=>{actionRef.current=onAction;},[onAction]);
  const ref=cfg?.module;
  const moduleKey=ref?JSON.stringify(ref):"";
  const condition=lobby.conditions_revision;
  useEffect(()=>{
    if(!modern||condition===undefined||!moduleKey||!connection||!self||!fresh||busy||ready)return;
    const attempt=JSON.stringify([moduleKey,connection,lobby.revision,condition,retry]);
    if(attempted.current===attempt)return;
    let active=true;
    const target=JSON.parse(moduleKey) as LobbyConfiguration["module"];
    void preloadActivitySurface(target).then(ok=>{if(!active)return;attempted.current=attempt;setLoadFailed(!ok);if(ok)void actionRef.current("technical_ready",{launch_revision:condition}).then(saved=>{if(!saved&&active)setLoadFailed(true);});});
    return()=>{active=false;};
  },[modern,moduleKey,connection,self,fresh,busy,ready,lobby.revision,condition,retry]);
  const editingNow=canOrganize&&(!cfg||editing);
  const blocked=!fresh||busy||applying||lobby.promoting;
  const state=preparationState(cfg,lobby.people,{editing:editingNow,fresh,busy:busy||applying||lobby.promoting,slotOccupied,organizerId:self,organizerMustPlay:canOrganize&&!!(manifest&&adapterFor(manifest)?.organizerMustPlay),requireTechnical:modern});
  const currentIntent=lobby.my_intent??lobby.people.find(p=>p.id===self)?.intent;
  const changes=modern&&currentIntent!=="play"?lobby.pending_rule_changes??[]:[];
  async function apply(configuration:LobbyConfiguration){
    if(blocked||!canOrganize)return;
    setApplying(true);
    try{if(await onAction("configure",{configuration}))setEditing(false);}finally{setApplying(false);}
  }
  function select(id:string,checked:boolean){
    if(blocked||editingNow||!canOrganize||!cfg)return;
    const next=checked?[...state.selected,id]:state.selected.filter(x=>x!==id);
    void onAction("select",{selected:next});
  }
  const reason=modern&&state.reason==="ready"?"Состав и интерфейсы готовы к запуску.":state.reason==="not_enough"?`${explanations.not_enough} Не хватает: ${state.missing}. Измени количество игроков или дождись участников.`:explanations[state.reason];
  const QuickReview=cfg?adapterFor(cfg.module)?.QuickReview:undefined;
  if(modern)return <ActivityTransitionDialog embedded title="Подготовка партии" className={styles.preparation}>
    <header className={styles.intro}><div><h1>{activityName(cfg?.module.module_id??manifest?.module_id??"") || "Подготовка партии"}</h1><small>Подготовка · {state.willing} хотят играть · {state.selected.length}/{state.target} мест</small></div><button type="button" disabled={busy} onClick={onLeave}>В гостиную</button></header>
    {cfg&&<><div className={styles.summary}><strong>Стартовые настройки</strong><p>{cfg.player_count} игроков</p>{QuickReview&&<QuickReview config={cfg.config}/>}<details><summary>Полные правила</summary><RulesReview moduleId={cfg.module.module_id} config={cfg.config} expanded/></details></div>
      {canOrganize&&!editingNow&&<button type="button" disabled={blocked||!manifest||seatVote} onClick={()=>setEditing(true)}>Изменить настройки</button>}</>}
    {editingNow&&manifest&&<div className={styles.summary}><RulesEditor key={JSON.stringify([manifest.module_id,cfg])} slug={slug} connection={connection} modules={[manifest]} people={lobby.people} capacity={capacity} initialPlayerLimit={lobby.people.length} configuration={cfg} compact launchCompact disabled={blocked||seatVote} onConfigure={configuration=>void apply(configuration)} submitLabel="Сохранить изменения"/>{cfg&&<button type="button" disabled={blocked} onClick={()=>setEditing(false)}>Отмена</button>}</div>}
    {!cfg&&!editingNow&&<p role="status">Ожидаем настройки организатора.</p>}
    {cfg&&<>{changes.length>0&&<section aria-label="Изменения согласованных условий" role="status"><p>Организатор изменил условия. Подтверди только изменения:</p><ul>{changes.map((change,i)=><li key={`${i}:${change.path.join("/")}`}><strong>{conditionName(change.path)}</strong>: <del>{conditionValue(change.before,change.before_present)}</del>{" → "}<span>{conditionValue(change.after,change.after_present)}</span></li>)}</ul></section>}
      <div className={styles.choices}>{currentIntent!=="play"&&<button type="button" disabled={blocked} onClick={()=>void onAction("intent",{intent:"play"})}>{changes.length?"Согласен с изменениями, буду играть":"Буду играть"}</button>}{currentIntent!=="watch"&&["public_summary","public_board"].includes(cfg.spectator_mode??"")&&<button type="button" disabled={blocked} onClick={()=>void onAction("intent",{intent:"watch"})}>Пойду зрителем</button>}{currentIntent==="play"&&<span role="status">Ты участвуешь в партии</span>}</div></>}
    <details open><summary>Участники ({lobby.people.length})</summary><ul className={styles.roster}>{lobby.people.map(p=>{const master=p.id===cfg?.game_master;return <li key={p.id}><label>{canOrganize&&cfg&&!master&&<input type="checkbox" checked={state.selected.includes(p.id)} disabled={blocked||editingNow||seatVote||p.intent!=="play"||(!state.selected.includes(p.id)&&state.selected.length>=state.target)} onChange={e=>select(p.id,e.target.checked)}/>}<span className={styles.person}>{p.name}{p.id===self?" · Ты":""}{master?" · Ведущий":""}</span></label><small className={styles.intent} data-ready={p.intent==="play"}>{intentLabel[p.intent]}{p.intent==="play"&&!p.technical_ready?" · Загрузка":""}</small></li>;})}</ul></details>
    {seating&&<details open={seatVote||undefined}><summary>Места за столом</summary>{seating}</details>}
    {(canOrganize||lobby.can_accept_deputy||lobby.can_claim_organizer||lobby.deputy_id||lobby.deputy_offer_id)&&<details open={lobby.can_accept_deputy||lobby.can_claim_organizer||undefined}><summary>Полномочия организатора</summary>{lobby.deputy_id&&<p>Заместитель: {lobby.people.find(p=>p.id===lobby.deputy_id)?.name??"Вне комнаты"}</p>}{lobby.deputy_offer_id&&<p>Ожидается согласие: {lobby.people.find(p=>p.id===lobby.deputy_offer_id)?.name??"Вне комнаты"}</p>}{canOrganize&&<><select aria-label="Выбрать заместителя" value={deputyTarget} onChange={e=>setDeputyTarget(e.target.value)}><option value="">Выбрать участника</option>{lobby.people.filter(p=>lobby.deputy_candidates?.includes(p.id)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><button type="button" disabled={blocked||!lobby.deputy_candidates?.includes(deputyTarget)} onClick={()=>void onAction("deputy_propose",{target:deputyTarget})}>Предложить стать заместителем</button>{(lobby.deputy_id||lobby.deputy_offer_id)&&<button type="button" disabled={blocked} onClick={()=>void onAction("deputy_clear")}>Отменить назначение</button>}</>}{lobby.can_accept_deputy&&<button type="button" disabled={blocked} onClick={()=>void onAction("deputy_accept")}>Согласен стать заместителем</button>}{lobby.can_claim_organizer&&<button type="button" disabled={blocked} onClick={()=>void onAction("organizer_claim")}>Принять полномочия организатора</button>}{canOrganize&&<button type="button" disabled={blocked} onClick={()=>void onAction("cancel_preparation")}>Отменить подготовку, остаться в комнате</button>}</details>}
    <footer className={styles.action}><p role="status">{seatVote?"Ожидаем решения об обмене местами.":reason}</p>{loadFailed&&<p role="alert">Не удалось загрузить игру. <button type="button" onClick={()=>setRetry(n=>n+1)}>Повторить</button></p>}{canOrganize&&<button className={styles.primary} type="button" disabled={!state.canPromote||seatVote} onClick={()=>void onAction("promote")}>Начать игру</button>}</footer>
  </ActivityTransitionDialog>;

  return <section className={styles.preparation} aria-label="Подготовка партии">
    <header className={styles.intro}><div><p className={styles.eyebrow}>Игровая комната</p><h1>{activityName(cfg?.module.module_id??manifest?.module_id??"") || "Подготовка партии"}</h1><p>Настройте правила, выберите игроков и подтвердите готовность.</p></div><span className={styles.step}>{modern?"Подготовка":"1 / 2 · Подготовка"}</span></header>
    <div className={styles.columns}>
      <section className={styles.card} aria-label="Правила партии"><div className={styles.cardHeading}><div><span className={styles.eyebrow}>01 · Настройки</span><h2>Правила партии</h2></div>{canOrganize&&cfg&&!editingNow&&<button type="button" disabled={blocked||!manifest} onClick={()=>setEditing(true)}>Изменить правила</button>}{canOrganize&&cfg&&editingNow&&<button type="button" disabled={blocked} onClick={()=>setEditing(false)}>Отменить изменения</button>}</div>
        {editingNow&&manifest?<><p className={styles.note}>Согласия сбрасываются только при существенных изменениях правил. Рассадка и выбор первого раздающего не требуют повторного согласия. Можно настроить партию для текущей компании или дождаться других игроков.</p><RulesEditor key={JSON.stringify([manifest.module_id,cfg])} slug={slug} connection={connection} modules={[manifest]} people={lobby.people} capacity={capacity} initialPlayerLimit={lobby.people.length} configuration={cfg} compact disabled={blocked} onConfigure={configuration=>void apply(configuration)} submitLabel="Применить правила"/></>:cfg?<><div className={styles.summary}><RulesReview moduleId={cfg.module.module_id} config={cfg.config}/></div><p className={styles.note}>Применено для {cfg.player_count} игроков{cfg.game_master?" и ведущего":""}.</p></>:<p role="status">Организатор ещё не применил правила.</p>}
      </section>
      <section className={styles.card} aria-label="Участники партии"><div className={styles.cardHeading}><div><span className={styles.eyebrow}>02 · Состав</span><h2>Участники</h2></div></div>
        <div className={styles.stats}><div><strong>{lobby.people.length}</strong><small>В комнате</small></div><div><strong>{state.willing}</strong><small>Хотят играть</small></div><div><strong>{cfg?`${state.selected.length} / ${state.target}`:"—"}</strong><small>Выбрано мест</small></div></div>
        {cfg&&<><h3>Твоё участие</h3>{changes.length>0&&<section aria-label="Изменения согласованных условий" role="status"><p>Условия изменились. Подтверди только следующие изменения:</p><ul>{changes.map((change,i)=><li key={`${i}:${change.path.join("/")}`}><strong>{conditionName(change.path)}</strong>: <del>{conditionValue(change.before,change.before_present)}</del>{" → "}<span>{conditionValue(change.after,change.after_present)}</span></li>)}</ul></section>}<div className={styles.choices}><button type="button" disabled={blocked} aria-pressed={currentIntent==="play"} onClick={()=>void onAction("intent",{intent:"play"})}>{changes.length?"Согласен с изменениями, буду играть":"Буду играть"}</button>{["public_summary","public_board"].includes(cfg.spectator_mode??"")&&<button type="button" disabled={blocked} aria-pressed={currentIntent==="watch"} onClick={()=>void onAction("intent",{intent:"watch"})}>Зритель</button>}<button type="button" disabled={blocked} aria-pressed={currentIntent==="company"} onClick={()=>void onAction("intent",{intent:"company"})}>В компании</button></div></>}
        <h3>{canOrganize?"Выбор игровых мест":"Состав партии"}</h3><ul className={styles.roster}>{lobby.people.map(p=>{const master=p.id===cfg?.game_master;return <li key={p.id}><label>{canOrganize&&cfg&&!master&&<input type="checkbox" checked={state.selected.includes(p.id)} disabled={blocked||editingNow||p.intent!=="play"||(!state.selected.includes(p.id)&&state.selected.length>=state.target)} onChange={e=>select(p.id,e.target.checked)}/>}<span className={styles.person}>{p.name}{p.id===self&&<small> · Ты</small>}{master&&<small> · Ведущий</small>}</span></label><small className={styles.intent} data-ready={p.intent==="play"}>{intentLabel[p.intent]}{modern&&p.intent==="play"?p.technical_ready?" · Интерфейс готов":" · Загрузка интерфейса":""}</small></li>;})}</ul>
        {modern&&<section aria-label="Полномочия организатора"><h3>Заместитель организатора</h3>{lobby.deputy_id&&<p>Назначен: {lobby.people.find(p=>p.id===lobby.deputy_id)?.name??"Вне комнаты"}</p>}{lobby.deputy_offer_id&&<p>Ожидается согласие: {lobby.people.find(p=>p.id===lobby.deputy_offer_id)?.name??"Вне комнаты"}</p>}{canOrganize&&<><select aria-label="Выбрать заместителя" value={deputyTarget} onChange={e=>setDeputyTarget(e.target.value)}><option value="">Выбрать участника</option>{lobby.people.filter(p=>lobby.deputy_candidates?.includes(p.id)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><button type="button" disabled={blocked||!lobby.deputy_candidates?.includes(deputyTarget)} onClick={()=>void onAction("deputy_propose",{target:deputyTarget})}>Предложить стать заместителем</button>{(lobby.deputy_id||lobby.deputy_offer_id)&&<button type="button" disabled={blocked} onClick={()=>void onAction("deputy_clear")}>Отменить назначение</button>}</>}{lobby.can_accept_deputy&&<button type="button" disabled={blocked} onClick={()=>void onAction("deputy_accept")}>Согласен стать заместителем</button>}{lobby.can_claim_organizer&&<button type="button" disabled={blocked} onClick={()=>void onAction("organizer_claim")}>Принять полномочия организатора</button>}</section>}
        <div className={styles.action}><h3>03 · Подготовка партии</h3><p role="status" data-ready={state.canPromote}>{reason}</p>{canOrganize&&<button className={styles.primary} type="button" disabled={!state.canPromote} onClick={()=>void onAction("promote")}>{modern?"Начать игру":"Подготовить партию"}</button>}{modern?<><small>Техническая готовность проверяется автоматически. Камера и микрофон не обязательны.</small>{loadFailed&&<p role="alert">Не удалось загрузить игру. <button type="button" onClick={()=>setRetry(n=>n+1)}>Повторить</button></p>}{canOrganize&&<button type="button" disabled={blocked} onClick={()=>void onAction("cancel_preparation")}>Отменить подготовку, остаться в комнате</button>}</>:<small>На следующем шаге каждый выбранный участник подтвердит готовность, затем организатор начнёт игру.</small>}</div>
      </section>
    </div>
  </section>;
}
