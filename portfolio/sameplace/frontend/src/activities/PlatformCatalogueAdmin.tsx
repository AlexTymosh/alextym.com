"use client";
import {useState} from "react";
import {roomRequest} from "../rooms/client";
import {command,failure,t} from "../social/helpers";
import {useCatalogue,type Item,type Policy} from "./Catalogue";
import {PlatformBadge,PlatformButton,PlatformDialog,PlatformField,PlatformInput,PlatformSelect,PlatformState,PlatformTable,PlatformTextarea} from "../design-system/PlatformPrimitives";
import platformStyles from "../design-system/platform.module.css";
import {RadioAdmin} from "../music/RadioAdmin.ru";
import {CaptainsMatchAdmin} from "./CaptainsMatchAdmin";
export function CatalogueAdmin(){
  const {data,error,reload}=useCatalogue();
  const [busy,setBusy]=useState(false),[status,setStatus]=useState(""),[failed,setFailed]=useState(false),[slug,setSlug]=useState(""),[scope,setScope]=useState<"room"|"user">("room"),[activity,setActivity]=useState("preferans");
  const [query,setQuery]=useState(""),[publication,setPublication]=useState<"all"|Policy["publication"]>("all"),[editing,setEditing]=useState<string|null>(null);
  const items=data?.items??[],selected=items.find(item=>item.id===editing),licensable=items.filter(item=>item.implemented),licenceActivity=licensable.find(item=>item.id===activity)?.id??licensable[0]?.id??"";
  const normalized=query.trim().toLocaleLowerCase("ru");
  const visible=items.filter(item=>(publication==="all"||publication===item.publication)&&(!normalized||`${t(item.label)} ${item.id}`.toLocaleLowerCase("ru").includes(normalized)));
  function clearStatus(){setStatus("");setFailed(false);}
  async function save(item:Item,policy:Policy,description:string|null|undefined){if(busy||!data)return;setBusy(true);clearStatus();try{await roomRequest("admin/activity_catalogue",{...command(),revision:data.revision,activity:item.id,policy,...(description===undefined?{}:{description_text:description})});setStatus(t("catalogue.saved"));setEditing(null);}catch(e){setFailed(true);setStatus(failure(e));}finally{setBusy(false);reload();}}
  async function licence(granted:boolean){if(busy||!slug.trim()||!licenceActivity)return;setBusy(true);clearStatus();try{await roomRequest("admin/activity_licence",{...command(),...(scope==="room"?{slug:slug.trim()}:{uid:slug.trim()}),activity:licenceActivity,granted});setStatus(t("catalogue.saved"));}catch(e){setFailed(true);setStatus(failure(e));}finally{setBusy(false);}}
  return <div className={platformStyles.experienceList}>
    <section className={platformStyles.experiencePanel}>
      <div className={platformStyles.calendarToolbar}><h3>{t("catalogue.title")}</h3><PlatformButton onClick={reload} disabled={busy}>{t("room.refresh")}</PlatformButton></div>
      <div className={platformStyles.experienceFilters}><PlatformField label={t("platform.activity_search")}><PlatformInput type="search" maxLength={120} value={query} onChange={e=>setQuery(e.target.value)}/></PlatformField><PlatformField label={t("catalogue.publication")}><PlatformSelect value={publication} onChange={e=>setPublication(e.target.value as typeof publication)}><option value="all">{t("platform.all_statuses")}</option>{(["published","coming_soon","disabled"] as const).map(value=><option key={value} value={value}>{t(`catalogue.${value}`)}</option>)}</PlatformSelect></PlatformField></div>
      {error&&<PlatformState kind="error" action={<PlatformButton onClick={reload}>{t("room.refresh")}</PlatformButton>}>{error}</PlatformState>}
      {!data&&!error&&<PlatformState kind="loading">{t("room.loading")}</PlatformState>}
      {data&&(visible.length?<PlatformTable label={t("catalogue.title")} columns={[t("activity.game"),t("catalogue.publication"),t("catalogue.availability"),t("catalogue.licensing"),t("platform.actions")]} rows={visible.map(item=>({id:item.id,cells:[<strong key="title">{t(item.label)}</strong>,<PlatformBadge key="publication" tone={item.publication==="published"?"success":item.publication==="disabled"?"danger":"neutral"}>{t(`catalogue.${item.publication}`)}</PlatformBadge>,t(`catalogue.${item.availability}`),t(`catalogue.${item.licensing}`),<PlatformButton key="edit" disabled={busy} onClick={()=>{clearStatus();setEditing(item.id);}} aria-label={`${t("platform.edit_policy")}: ${t(item.label)}`}>{t("platform.edit_policy")}</PlatformButton>]}))}/>:<PlatformState kind="empty">{t("hub.no_results")}</PlatformState>)}
    </section>
    <section className={platformStyles.experiencePanel}><h3>{t("platform.licences")}</h3><div className={platformStyles.experienceFilters}>
      <PlatformField label={t("catalogue.licence_scope")}><PlatformSelect value={scope} onChange={e=>{setScope(e.target.value==="user"?"user":"room");setSlug("");}} disabled={busy}><option value="room">{t("catalogue.room_scope")}</option><option value="user">{t("catalogue.user_scope")}</option></PlatformSelect></PlatformField>
      <PlatformField label={t(scope==="room"?"room.slug":"admin.uid")}><PlatformInput value={slug} onChange={e=>setSlug(e.target.value)} maxLength={scope==="room"?48:128} disabled={busy}/></PlatformField>
      <PlatformField label={t("activity.game")}><PlatformSelect value={licenceActivity} onChange={e=>setActivity(e.target.value)} disabled={busy||!licensable.length}>{licensable.map(item=><option key={item.id} value={item.id}>{t(item.label)}</option>)}</PlatformSelect></PlatformField>
      </div><div className={platformStyles.experienceActions}><PlatformButton variant="primary" disabled={busy||!slug.trim()||!licenceActivity} onClick={()=>void licence(true)}>{t("catalogue.grant")}</PlatformButton><PlatformButton disabled={busy||!slug.trim()||!licenceActivity} onClick={()=>{if(window.confirm(t("platform.confirm_revoke")))void licence(false);}}>{t("catalogue.revoke")}</PlatformButton></div>
    </section>
    <CaptainsMatchAdmin/>
    <RadioAdmin/>
    {status&&<PlatformState kind={failed?"error":"success"}>{status}</PlatformState>}
    {selected&&data&&<PlatformDialog title={t(selected.label)} drawer onDismiss={()=>{if(!busy)setEditing(null);}}><PolicyEditor key={`${data.revision}:${selected.id}`} item={selected} disabled={busy} save={(policy,description)=>void save(selected,policy,description)}/>{status&&<PlatformState kind={failed?"error":"success"}>{status}</PlatformState>}<PlatformButton disabled={busy} onClick={()=>setEditing(null)}>{t("company.close")}</PlatformButton></PlatformDialog>}
  </div>;
}
function PolicyEditor({item,disabled,save}:{item:Item;disabled:boolean;save:(p:Policy,description:string|null|undefined)=>void}){
  const [policy,setPolicy]=useState<Policy>({availability:item.availability,licensing:item.licensing,publication:item.publication});
  const [description,setDescription]=useState(item.description_text??"");
  return <form className={platformStyles.experienceForm} onSubmit={e=>{e.preventDefault();const next=description.trim()||null;save(policy,next===(item.description_text??null)?undefined:next);}}><fieldset disabled={disabled}>
    <PlatformField label={t("catalogue.availability")}><PlatformSelect value={policy.availability} onChange={e=>setPolicy({...policy,availability:e.target.value as Policy["availability"]})}><option value="global">{t("catalogue.global")}</option><option value="room_opt_in">{t("catalogue.room_opt_in")}</option></PlatformSelect></PlatformField>
    <PlatformField label={t("catalogue.licensing")}><PlatformSelect value={policy.licensing} onChange={e=>setPolicy({...policy,licensing:e.target.value as Policy["licensing"]})}><option value="free">{t("catalogue.free")}</option><option value="paid">{t("catalogue.paid")}</option></PlatformSelect></PlatformField>
    <PlatformField label={t("catalogue.publication")}><PlatformSelect value={policy.publication} onChange={e=>setPolicy({...policy,publication:e.target.value as Policy["publication"]})}>{item.implemented&&<option value="published">{t("catalogue.published")}</option>}<option value="coming_soon">{t("catalogue.coming_soon")}</option><option value="disabled">{t("catalogue.disabled")}</option></PlatformSelect></PlatformField>
    <PlatformField label={t("platform.activity_description")}><PlatformTextarea maxLength={500} rows={5} value={description} onChange={e=>setDescription(e.target.value)}/></PlatformField>
    <small>{t("platform.activity_description_hint")}</small>
    <PlatformButton type="button" onClick={()=>setDescription("")} disabled={!description}>{t("platform.activity_description_reset")}</PlatformButton>
    <PlatformButton variant="primary" type="submit">{t("room.save")}</PlatformButton>
  </fieldset></form>;
}
