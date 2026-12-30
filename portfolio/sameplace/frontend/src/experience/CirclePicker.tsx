"use client";
import {t,label} from "../social/helpers";
import type {AccountSource} from "../rooms/catalogue/SocialActivity";
import {circles,emptySelection,groupSelected,selected,selectedCount,toggleGroup,togglePerson,type Selection} from "./invite-selection";
import styles from "./experience.module.css";
export type {Circle,Selection} from "./invite-selection";
export function CirclePicker({value,onChange,account}:{value:Selection;onChange:(value:Selection)=>void;account?:AccountSource}){
  const contacts=account?.data?.friends.filter(f=>f.status==="accepted")??[];
  const ready=!!account?.data;
  return <fieldset className={styles.selection}><legend>{t("experience.invite_circle")}</legend><p>{t("experience.invite_note")}</p>
    <p role="status">{ready?t("experience.invite_selected",{count:selectedCount(value,contacts)}):account?.error||t("room.loading")}</p>
    {!ready&&account?.error&&<button type="button" onClick={account.refresh}>{t("room.refresh")}</button>}
    <button type="button" onClick={()=>onChange(emptySelection())}>{t("experience.invite_none")}</button>
    {(["all",...circles] as const).map(group=><label key={group}><input type="checkbox" disabled={!ready} checked={groupSelected(value,group,contacts)} onChange={e=>onChange(toggleGroup(value,group,e.target.checked,contacts))}/>{t(`experience.circle_${group}`)}</label>)}
    {contacts.map(person=><label key={person.public_id}><input type="checkbox" checked={selected(value,person)} onChange={e=>onChange(togglePerson(value,person,e.target.checked))}/>{label(person.public_id,person.nickname)} · {t(`experience.circle_${person.contact?.circle??"friend"}`)}</label>)}
  </fieldset>;
}
