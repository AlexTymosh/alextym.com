"use client";
import {useRef,useState} from "react";
import type {MessageKey} from "../i18n/messages";
import {roomRequest} from "../rooms/client";
import {command,failure,t} from "../social/helpers";
import type {ActivityManifest,JsonValue,LobbyConfiguration,ModuleRef,TemplateDraft} from "./wire.generated";
import styles from "../social/social.module.css";
import preparationStyles from "./preparation.module.css";
import {adapterFor,preferredPlayerCount} from "./client-adapters";
import {EditionWorkshop} from "./oligarch-ui/EditionWorkshop.ru";
import {OLIGARCH_AUTHORING_ENABLED} from "../room-transport";

type Guest = {id:string;name:string};
type SavedTemplate = {template_id:string;revision:number;name:string;module:ModuleRef;player_count:number;config:Record<string,JsonValue>};
export function moduleReference(manifest:ActivityManifest):ModuleRef {
  const {module_id,module_version,contract_version,state_schema_version,rules_schema_version}=manifest;
  return {module_id,module_version,contract_version,state_schema_version,rules_schema_version};
}

/** Generic, bounded rule editor. Real modules may replace the JSON field with reviewed form controls. */
export function RulesEditor({slug,connection,modules,people,capacity,configuration,disabled,onConfigure,submitLabel,initialPlayerLimit,compact=false,launchCompact=false}:{slug:string;connection:string;modules:ActivityManifest[];people:Guest[];capacity:number;configuration:LobbyConfiguration|null;disabled:boolean;onConfigure:(configuration:LobbyConfiguration)=>void;submitLabel?:string;initialPlayerLimit?:number;compact?:boolean;launchCompact?:boolean}) {
  const [moduleId,setModuleId]=useState(configuration?.module.module_id??modules[0]?.module_id??"");
  const selectedManifest=modules.find(item=>item.module_id===moduleId);
  const editor=selectedManifest?adapterFor(selectedManifest):undefined;
  const RuleForm=editor?.Rules;
  const [count,setCount]=useState(configuration?.player_count??preferredPlayerCount(selectedManifest,Math.min(capacity,initialPlayerLimit??capacity)));
  const [raw,setRaw]=useState(JSON.stringify(configuration?.config??{},null,2));
  const [spectators,setSpectators]=useState<LobbyConfiguration["spectator_mode"]>(configuration?.spectator_mode??(selectedManifest?.spectator_modes.includes("public_board")?"public_board":selectedManifest?.spectator_modes[0])??null);
  const [master,setMaster]=useState(configuration?.game_master??"");
  const [name,setName]=useState(""),[templates,setTemplates]=useState<SavedTemplate[]>([]),[template,setTemplate]=useState<SavedTemplate|null>(null);
  const [error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [portable,setPortable]=useState(""),[confirmed,setConfirmed]=useState<string|null>(null);
  const confirmationKey=JSON.stringify([moduleId,selectedManifest?.module_version,count,master,spectators,raw]);
  const running=useRef(false);
  const counts=selectedManifest?.players.allowed.filter(n=>n+(master?1:0)<=capacity)??[];
  const valid=!!selectedManifest&&(!!editor||selectedManifest.ui_entrypoint_key==="generic_2d")&&counts.includes(count)&&(!master||people.some(p=>p.id===master))&&
    (selectedManifest.roles.game_master!=="required"||!!master)&&(selectedManifest.roles.game_master!=="none"||!master);
  function selectModule(id:string){
    const next=modules.find(item=>item.module_id===id);
    setModuleId(id);setCount(preferredPlayerCount(next,Math.min(capacity,initialPlayerLimit??capacity)));setRaw("{}");setSpectators(next?.spectator_modes[0]??null);setMaster("");setTemplate(null);setConfirmed(null);setPortable("");setError("");
  }
  function value():LobbyConfiguration|null {
    try {
      if(!selectedManifest||!valid||new TextEncoder().encode(raw).length>8192)throw new Error("INVALID_CONFIG");
      const config:unknown=JSON.parse(raw);
      if(!config||typeof config!=="object"||Array.isArray(config))throw new Error("INVALID_CONFIG");
      const problem=editor?.validateRules?.(config as Record<string,JsonValue>,count);if(problem){setError(problem);return null;}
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
  function exportTemplate(){
    const cfg=value();if(!cfg||!editor?.readTemplate||!name.trim())return;
    const snapshot={name:name.trim(),module:cfg.module,player_count:cfg.player_count,config:cfg.config};
    setPortable(JSON.stringify(snapshot,null,2));setError("");
  }
  function importTemplate(){
    if(!selectedManifest||!editor?.readTemplate)return;
    const copy=editor.readTemplate(portable,moduleReference(selectedManifest),capacity-(master?1:0));
    if(!copy){setError(t("activity.invalid_config"));return;}
    setRaw(JSON.stringify(copy.config,null,2));setCount(copy.player_count);setName(copy.name);setTemplate(null);setConfirmed(null);setError("");
  }
  if(!modules.length)return null;
  return <section className={compact?preparationStyles.editor:styles.panel}>
    {!compact&&<h4>{t("activity.rules")}</h4>}
    <fieldset disabled={disabled||busy}>
      <div className={compact?preparationStyles.editorFields:undefined}>
{!launchCompact&&<label>{t("activity.game")} <select value={moduleId} onChange={e=>selectModule(e.target.value)}>{modules.map(item=><option key={item.module_id} value={item.module_id}>{t(item.display_name_key as MessageKey)}</option>)}</select></label>}
      <label>{t("activity.player_count")} <select value={count} onChange={e=>{const n=Number(e.target.value);setCount(n);const resize=editor?.resizeRules;if(resize)setRaw(old=>resize(old,n));setConfirmed(null);}}>{counts.map(n=><option key={n} value={n}>{n}</option>)}</select></label>
      {selectedManifest&&selectedManifest.roles.game_master!=="none"&&<label>{t("activity.master")} <select value={master} onChange={e=>setMaster(e.target.value)}><option value="">{t("activity.no_master")}</option>{people.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      {!!selectedManifest?.spectator_modes.length&&<label>{t("activity.spectators")} <select value={spectators??""} onChange={e=>setSpectators((e.target.value||null) as LobbyConfiguration["spectator_mode"])}><option value="">{t("activity.mode_social_only")}</option>{selectedManifest.spectator_modes.map(item=><option key={item} value={item}>{t(`activity.mode_${item}`)}</option>)}</select></label>}
      </div>
      {RuleForm?<RuleForm raw={raw} onChange={setRaw} count={count} launchCompact={launchCompact}/>:<label>{t("activity.configuration_json")}<textarea rows={6} maxLength={8192} value={raw} onChange={e=>setRaw(e.target.value)}/></label>}
      {OLIGARCH_AUTHORING_ENABLED&&moduleId==="oligarch"&&<EditionWorkshop key={`${slug}:${connection}`} slug={slug}/>}
      <div className={compact?preparationStyles.editorConfirm:undefined}>
      {!launchCompact&&editor?.confirmConfig&&<label><input type="checkbox" checked={confirmed===confirmationKey} onChange={e=>setConfirmed(e.target.checked?confirmationKey:null)}/>{"\u041f\u043e\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0430\u044e \u0441\u043f\u043e\u0441\u043e\u0431 \u0437\u0430\u0432\u0435\u0440\u0448\u0435\u043d\u0438\u044f \u0438 \u043f\u0440\u0430\u0432\u0438\u043b\u0430 \u0434\u043b\u044f \u044d\u0442\u043e\u0439 \u043f\u0430\u0440\u0442\u0438\u0438"}</label>}
      <button type="button" disabled={!valid||!launchCompact&&editor?.confirmConfig&&confirmed!==confirmationKey} onClick={()=>{const config=value();if(config)onConfigure(config);}}>{submitLabel??t("activity.configure")}</button>
      </div>
      <details open={!compact&&!launchCompact||undefined} className={compact?preparationStyles.editorTemplates:undefined}><summary>{"\u0428\u0430\u0431\u043b\u043e\u043d\u044b \u043f\u0440\u0430\u0432\u0438\u043b"}</summary><div>
      <button type="button" onClick={()=>void loadTemplates()}>{t("activity.load_templates")}</button>
      {!!templates.length&&<ul>{templates.map(item=><li key={item.template_id}><button type="button" onClick={()=>applyTemplate(item)}>{item.name} — {t("activity.revision",{count:item.revision})}</button></li>)}</ul>}
      <label>{t("activity.template_name")} <input value={name} maxLength={80} onChange={e=>setName(e.target.value)}/></label>
      <button type="button" disabled={!valid||!name.trim()} onClick={()=>void saveTemplate(false)}>{t("activity.save_template")}</button>
      {template&&<button type="button" disabled={!valid||!name.trim()||template.module.module_id!==moduleId} onClick={()=>void saveTemplate(true)}>{t("activity.revise_template")}</button>}
      {editor?.readTemplate&&<details><summary>{"\u041e\u0431\u043c\u0435\u043d \u0448\u0430\u0431\u043b\u043e\u043d\u0430\u043c\u0438 \u0414\u043e\u043c\u0438\u043d\u043e"}</summary><p>{"\u0421\u043a\u043e\u043f\u0438\u0440\u0443\u0439 \u0442\u0435\u043a\u0441\u0442 \u0438 \u043f\u0435\u0440\u0435\u0434\u0430\u0439 \u0434\u0440\u0443\u0433\u043e\u043c\u0443 \u0438\u0433\u0440\u043e\u043a\u0443. \u0418\u043c\u043f\u043e\u0440\u0442 \u0441\u043e\u0437\u0434\u0430\u0451\u0442 \u0447\u0435\u0440\u043d\u043e\u0432\u0438\u043a; \u0434\u043b\u044f \u0437\u0430\u043f\u0438\u0441\u0438 \u0432 \u043b\u0438\u0447\u043d\u0443\u044e \u0431\u0438\u0431\u043b\u0438\u043e\u0442\u0435\u043a\u0443 \u043d\u0430\u0436\u043c\u0438 «\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c \u0448\u0430\u0431\u043b\u043e\u043d»."}</p><button type="button" disabled={!valid||!name.trim()} onClick={exportTemplate}>{"\u041f\u043e\u0434\u0433\u043e\u0442\u043e\u0432\u0438\u0442\u044c \u044d\u043a\u0441\u043f\u043e\u0440\u0442"}</button><textarea aria-label={"\u0422\u0435\u043a\u0441\u0442 \u043f\u0435\u0440\u0435\u043d\u043e\u0441\u0438\u043c\u043e\u0433\u043e \u0448\u0430\u0431\u043b\u043e\u043d\u0430"} rows={8} maxLength={16384} value={portable} onChange={e=>setPortable(e.target.value)}/><button type="button" disabled={!portable.trim()} onClick={importTemplate}>{"\u0418\u043c\u043f\u043e\u0440\u0442\u0438\u0440\u043e\u0432\u0430\u0442\u044c \u043a\u043e\u043f\u0438\u044e"}</button></details>}
      </div></details>
    </fieldset>
    {error&&<p role="alert">{error}</p>}
  </section>;
}
