"use client";
import {useRef,useState} from "react";
import type {MessageKey} from "../i18n/messages";
import {roomRequest} from "../rooms/client";
import {command,failure,t} from "../social/helpers";
import type {ActivityManifest,JsonValue,LobbyConfiguration,ModuleRef,TemplateDraft} from "./wire.generated";
import styles from "../social/social.module.css";
import {PreferansRules} from "./PreferansRules";
import {DominoRules,forPlayerCount} from "./domino-ui/DominoRules.ru";

type Guest = {id:string;name:string};
type SavedTemplate = {template_id:string;revision:number;name:string;module:ModuleRef;player_count:number;config:Record<string,JsonValue>};
export function moduleReference(manifest:ActivityManifest):ModuleRef {
  const {module_id,module_version,contract_version,state_schema_version,rules_schema_version}=manifest;
  return {module_id,module_version,contract_version,state_schema_version,rules_schema_version};
}

/** Generic, bounded rule editor. Real modules may replace the JSON field with reviewed form controls. */
export function RulesEditor({slug,connection,modules,people,capacity,configuration,disabled,onConfigure,submitLabel}:{slug:string;connection:string;modules:ActivityManifest[];people:Guest[];capacity:number;configuration:LobbyConfiguration|null;disabled:boolean;onConfigure:(configuration:LobbyConfiguration)=>void;submitLabel?:string}) {
  const [moduleId,setModuleId]=useState(configuration?.module.module_id??modules[0]?.module_id??"");
  const selectedManifest=modules.find(item=>item.module_id===moduleId);
  const [count,setCount]=useState(configuration?.player_count??(selectedManifest?.module_id==="domino"?Math.min(4,capacity):selectedManifest?.players.allowed[0]??1));
  const [raw,setRaw]=useState(JSON.stringify(configuration?.config??{},null,2));
  const [spectators,setSpectators]=useState<LobbyConfiguration["spectator_mode"]>(configuration?.spectator_mode??(selectedManifest?.spectator_modes.includes("public_board")?"public_board":selectedManifest?.spectator_modes[0])??null);
  const [master,setMaster]=useState(configuration?.game_master??"");
  const [name,setName]=useState(""),[templates,setTemplates]=useState<SavedTemplate[]>([]),[template,setTemplate]=useState<SavedTemplate|null>(null);
  const [error,setError]=useState(""),[busy,setBusy]=useState(false);
  const running=useRef(false);
  const counts=selectedManifest?.players.allowed.filter(n=>n+(master?1:0)<=capacity)??[];
  const valid=!!selectedManifest&&counts.includes(count)&&(!master||people.some(p=>p.id===master))&&
    (selectedManifest.roles.game_master!=="required"||!!master)&&(selectedManifest.roles.game_master!=="none"||!master);
  function selectModule(id:string){
    const next=modules.find(item=>item.module_id===id);
    setModuleId(id);setCount(id==="domino"?Math.min(4,capacity):next?.players.allowed[0]??1);setRaw("{}");setSpectators(next?.spectator_modes[0]??null);setMaster("");setTemplate(null);setError("");
  }
  function value():LobbyConfiguration|null {
    try {
      if(!selectedManifest||!valid||new TextEncoder().encode(raw).length>8192)throw new Error("INVALID_CONFIG");
      const config:unknown=JSON.parse(raw);
      if(!config||typeof config!=="object"||Array.isArray(config))throw new Error("INVALID_CONFIG");
      return {module:moduleReference(selectedManifest),config:config as Record<string,JsonValue>,player_count:count,spectator_mode:spectators??null,game_master:master||null};
    } catch {setError(t("activity.invalid_config"));return null;}
  }
  async function loadTemplates(){
    if(running.current)return;
    running.current=true;setBusy(true);setError("");
    try{const result=await roomRequest<{templates:SavedTemplate[]}>(`rooms/${slug}/activity/template_list`,{connection_id:connection});setTemplates(result.templates);}
    catch(cause){setError(failure(cause));}finally{running.current=false;setBusy(false);}
  }
  async function saveTemplate(revise:boolean){
    if(running.current||!name.trim())return;
    const config=value();if(!config)return;
    running.current=true;setBusy(true);setError("");
    const draft:TemplateDraft={...command(),name:name.trim(),module:config.module,player_count:config.player_count,config:config.config};
    try{
      const editing=revise&&template;
      const saved=await roomRequest<{template_id:string;revision:number}>(`rooms/${slug}/activity/${editing?"template_revise":"template_create"}`,{connection_id:connection,command:editing?{...draft,template_id:editing.template_id,expected_revision:editing.revision}:draft});
      const next:SavedTemplate={...saved,name:draft.name,module:draft.module,player_count:draft.player_count,config:draft.config};
      setTemplate(next);setTemplates(old=>[next,...old.filter(item=>item.template_id!==next.template_id)]);
    }catch(cause){setError(failure(cause));}finally{running.current=false;setBusy(false);}
  }
  function applyTemplate(saved:SavedTemplate){
    const next=modules.find(item=>item.module_id===saved.module.module_id&&item.module_version===saved.module.module_version&&item.rules_schema_version===saved.module.rules_schema_version&&item.state_schema_version===saved.module.state_schema_version&&item.contract_version===saved.module.contract_version);
    if(!next){setError(t("activity.invalid_config"));return;}
    selectModule(next.module_id);setCount(saved.player_count);setRaw(JSON.stringify(saved.config,null,2));setName(saved.name);setTemplate(saved);
  }
  if(!modules.length)return null;
  return <section className={styles.panel}>
    <h4>{t("activity.rules")}</h4>
    <fieldset disabled={disabled||busy}>
      <label>{t("activity.game")} <select value={moduleId} onChange={e=>selectModule(e.target.value)}>{modules.map(item=><option key={item.module_id} value={item.module_id}>{t(item.display_name_key as MessageKey)}</option>)}</select></label>
      <label>{t("activity.player_count")} <select value={count} onChange={e=>{const n=Number(e.target.value);setCount(n);if(moduleId==="domino")setRaw(old=>forPlayerCount(old,n));}}>{counts.map(n=><option key={n} value={n}>{n}</option>)}</select></label>
      {selectedManifest&&selectedManifest.roles.game_master!=="none"&&<label>{t("activity.master")} <select value={master} onChange={e=>setMaster(e.target.value)}><option value="">{t("activity.no_master")}</option>{people.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      {!!selectedManifest?.spectator_modes.length&&<label>{t("activity.spectators")} <select value={spectators??""} onChange={e=>setSpectators((e.target.value||null) as LobbyConfiguration["spectator_mode"])}><option value="">{t("activity.mode_social_only")}</option>{selectedManifest.spectator_modes.map(item=><option key={item} value={item}>{t(`activity.mode_${item}`)}</option>)}</select></label>}
      {moduleId==="preferans"?<PreferansRules raw={raw} onChange={setRaw}/>:moduleId==="domino"?<DominoRules raw={raw} onChange={setRaw} count={count}/>:<label>{t("activity.configuration_json")}<textarea rows={6} maxLength={8192} value={raw} onChange={e=>setRaw(e.target.value)}/></label>}
      <button type="button" disabled={!valid} onClick={()=>{const config=value();if(config)onConfigure(config);}}>{submitLabel??t("activity.configure")}</button>
      <hr/>
      <button type="button" onClick={()=>void loadTemplates()}>{t("activity.load_templates")}</button>
      {!!templates.length&&<ul>{templates.map(item=><li key={item.template_id}><button type="button" onClick={()=>applyTemplate(item)}>{item.name} — {t("activity.revision",{count:item.revision})}</button></li>)}</ul>}
      <label>{t("activity.template_name")} <input value={name} maxLength={80} onChange={e=>setName(e.target.value)}/></label>
      <button type="button" disabled={!valid||!name.trim()} onClick={()=>void saveTemplate(false)}>{t("activity.save_template")}</button>
      {template&&<button type="button" disabled={!valid||!name.trim()||template.module.module_id!==moduleId} onClick={()=>void saveTemplate(true)}>{t("activity.revise_template")}</button>}
    </fieldset>
    {error&&<p role="alert">{error}</p>}
  </section>;
}
