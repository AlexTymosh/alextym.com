"use client";
import {useEffect,useState} from "react";
import {roomRequest} from "../rooms/client";
import {t,failure,label} from "../social/helpers";
import type {Social} from "../social/types";
import styles from "./experience.module.css";
export type Circle="friend"|"colleague"|"acquaintance";
export type Selection={invite_groups:(Circle|"all")[];invite_targets:string[]};
export function CirclePicker({value,onChange}:{value:Selection;onChange:(value:Selection)=>void}){
  const [contacts,setContacts]=useState<Social["friends"]>([]),[error,setError]=useState("");
  useEffect(()=>{const abort=new AbortController();void roomRequest<Social>("social/me",undefined,abort.signal).then(data=>{if(!abort.signal.aborted)setContacts(data.friends.filter(f=>f.status==="accepted"));}).catch(cause=>{if(!abort.signal.aborted)setError(failure(cause));});return()=>abort.abort();},[]);
  return <fieldset className={styles.selection}><legend>{t("experience.invite_circle")}</legend><p>{t("experience.invite_note")}</p>{(["all","friend","colleague","acquaintance"] as const).map(group=><label key={group}><input type="checkbox" checked={value.invite_groups.includes(group)} onChange={e=>onChange({...value,invite_groups:e.target.checked?[...value.invite_groups,group]:value.invite_groups.filter(g=>g!==group)})}/>{t(`experience.circle_${group}`)}</label>)}{contacts.map(person=><label key={person.public_id}><input type="checkbox" checked={value.invite_targets.includes(person.public_id)} onChange={e=>onChange({...value,invite_targets:e.target.checked?[...value.invite_targets,person.public_id]:value.invite_targets.filter(id=>id!==person.public_id)})}/>{label(person.public_id,person.nickname)} · {t(`experience.circle_${person.contact?.circle??"friend"}`)}</label>)}{error&&<p role="alert">{error}</p>}</fieldset>;
}
