"use client";
import {useState} from "react";
import type {ActivityManifest,LobbyConfiguration} from "./wire.generated";
import {RulesEditor} from "./RulesEditor";
import {activityName,adapterFor,RulesReview} from "./client-adapters";
import {preparationState,type PreparationGuest,type PreparationBlock} from "./preparation-model";
import styles from "./preparation.module.css";

type Lobby={revision:number;configuration:LobbyConfiguration|null;people:PreparationGuest[];my_intent?:PreparationGuest["intent"];promoting:boolean};
type Props={slug:string;connection:string;manifest?:ActivityManifest;capacity:number;lobby:Lobby;canOrganize:boolean;self?:string;fresh:boolean;busy:boolean;slotOccupied:boolean;onAction:(action:string,fields?:object)=>Promise<boolean>};
const intentLabel={play:"Готов играть",watch:"Зритель",company:"Останется в компании",undecided:"Ожидаем решения"} as const;
const explanations:Record<PreparationBlock,string>={configure:"Сначала настрой и примени правила партии.",editing:"Примени изменения или закрой редактор без сохранения.",syncing:"Ожидаем подтверждённое состояние от сервера.",busy:"Сохраняем изменения…",slot:"В комнате уже есть активная партия.",master:"Ведущий должен подтвердить участие кнопкой «Буду играть».",organizer:"Организатор должен быть выбран игроком или ведущим.",not_enough:"Недостаточно участников, подтвердивших желание играть.",selection:"Организатору нужно выбрать необходимое количество игроков.",ready:"Состав выбран. После подготовки каждый игрок подтвердит готовность перед началом."};

export function ActivityPreparation({slug,connection,manifest,capacity,lobby,canOrganize,self,fresh,busy,slotOccupied,onAction}:Props){
  const cfg=lobby.configuration;
  const [editing,setEditing]=useState(false);
  const [applying,setApplying]=useState(false);
  const editingNow=canOrganize&&(!cfg||editing);
  const blocked=!fresh||busy||applying||lobby.promoting;
  const state=preparationState(cfg,lobby.people,{editing:editingNow,fresh,busy:busy||applying||lobby.promoting,slotOccupied,organizerId:self,organizerMustPlay:canOrganize&&!!(manifest&&adapterFor(manifest)?.organizerMustPlay)});
  const currentIntent=lobby.my_intent??lobby.people.find(p=>p.id===self)?.intent;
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
  const reason=state.reason==="not_enough"?`${explanations.not_enough} Не хватает: ${state.missing}. Измени количество игроков или дождись участников.`:explanations[state.reason];
  return <section className={styles.preparation} aria-label="Подготовка партии">
    <header className={styles.intro}><div><p className={styles.eyebrow}>Игровая комната</p><h1>{activityName(cfg?.module.module_id??manifest?.module_id??"") || "Подготовка партии"}</h1><p>Настройте правила, выберите игроков и подтвердите готовность.</p></div><span className={styles.step}>1 / 2 · Подготовка</span></header>
    <div className={styles.columns}>
      <section className={styles.card} aria-label="Правила партии"><div className={styles.cardHeading}><div><span className={styles.eyebrow}>01 · Настройки</span><h2>Правила партии</h2></div>{canOrganize&&cfg&&!editingNow&&<button type="button" disabled={blocked||!manifest} onClick={()=>setEditing(true)}>Изменить правила</button>}{canOrganize&&cfg&&editingNow&&<button type="button" disabled={blocked} onClick={()=>setEditing(false)}>Отменить изменения</button>}</div>
        {editingNow&&manifest?<><p className={styles.note}>Если условия партии изменятся, участники должны снова подтвердить участие. Повторное применение тех же правил не сбрасывает согласия. Можно настроить партию для текущей компании или дождаться других игроков.</p><RulesEditor key={JSON.stringify([manifest.module_id,cfg])} slug={slug} connection={connection} modules={[manifest]} people={lobby.people} capacity={capacity} initialPlayerLimit={lobby.people.length} configuration={cfg} compact disabled={blocked} onConfigure={configuration=>void apply(configuration)} submitLabel="Применить правила"/></>:cfg?<><div className={styles.summary}><RulesReview moduleId={cfg.module.module_id} config={cfg.config}/></div><p className={styles.note}>Применено для {cfg.player_count} игроков{cfg.game_master?" и ведущего":""}.</p></>:<p role="status">Организатор ещё не применил правила.</p>}
      </section>
      <section className={styles.card} aria-label="Участники партии"><div className={styles.cardHeading}><div><span className={styles.eyebrow}>02 · Состав</span><h2>Участники</h2></div></div>
        <div className={styles.stats}><div><strong>{lobby.people.length}</strong><small>В комнате</small></div><div><strong>{state.willing}</strong><small>Хотят играть</small></div><div><strong>{cfg?`${state.selected.length} / ${state.target}`:"—"}</strong><small>Выбрано мест</small></div></div>
        {cfg&&<><h3>Твоё участие</h3><div className={styles.choices}><button type="button" disabled={blocked} aria-pressed={currentIntent==="play"} onClick={()=>void onAction("intent",{intent:"play"})}>Буду играть</button>{["public_summary","public_board"].includes(cfg.spectator_mode??"")&&<button type="button" disabled={blocked} aria-pressed={currentIntent==="watch"} onClick={()=>void onAction("intent",{intent:"watch"})}>Зритель</button>}<button type="button" disabled={blocked} aria-pressed={currentIntent==="company"} onClick={()=>void onAction("intent",{intent:"company"})}>В компании</button></div></>}
        <h3>{canOrganize?"Выбор игровых мест":"Состав партии"}</h3><ul className={styles.roster}>{lobby.people.map(p=>{const master=p.id===cfg?.game_master;return <li key={p.id}><label>{canOrganize&&cfg&&!master&&<input type="checkbox" checked={state.selected.includes(p.id)} disabled={blocked||editingNow||p.intent!=="play"||(!p.selected&&state.selected.length>=state.target)} onChange={e=>select(p.id,e.target.checked)}/>}<span className={styles.person}>{p.name}{p.id===self&&<small> · Ты</small>}{master&&<small> · Ведущий</small>}</span></label><small className={styles.intent} data-ready={p.intent==="play"}>{intentLabel[p.intent]}</small></li>;})}</ul>
        <div className={styles.action}><h3>03 · Подготовка партии</h3><p role="status" data-ready={state.canPromote}>{reason}</p>{canOrganize&&<button className={styles.primary} type="button" disabled={!state.canPromote} onClick={()=>void onAction("promote")}>Подготовить партию</button>}<small>На следующем шаге каждый выбранный участник подтвердит готовность, затем организатор начнёт игру.</small></div>
      </section>
    </div>
  </section>;
}
