"use client";
import {useEffect,useState} from "react";
import {roomRequest} from "../rooms/client";
import {t,command,failure} from "./helpers";
import type {SkillLevel} from "./types";
import styles from "./social.module.css";
const games=["preferans","domino","chess","checkers","backgammon","poker"] as const;
export function Skills(){
 const [skills,setSkills]=useState<Record<string,SkillLevel>>({}),[error,setError]=useState(""),[busy,setBusy]=useState(false),[ready,setReady]=useState(false),[saved,setSaved]=useState(false);
 useEffect(()=>{const abort=new AbortController();void roomRequest<{skills:Record<string,SkillLevel>}>("social/skills",undefined,abort.signal).then(data=>{if(!abort.signal.aborted){setSkills(data.skills);setReady(true);}}).catch(cause=>{if(!abort.signal.aborted)setError(failure(cause));});return()=>abort.abort();},[]);
 async function save(){if(busy||!ready)return;setBusy(true);setError("");setSaved(false);try{await roomRequest("social/skills",{...command(),skills});setSaved(true);}catch(cause){setError(failure(cause));}finally{setBusy(false);}}
 return <form className={styles.form} onSubmit={e=>{e.preventDefault();void save();}}><h3>{t("skill.title")}</h3><p>{t("skill.privacy")}</p>{games.map(game=><label key={game}>{t(`skill.game_${game}`)}<select disabled={!ready||busy} value={skills[game]??""} onChange={e=>{const value=e.target.value as SkillLevel|"";setSaved(false);setSkills(old=>{const next={...old};if(value)next[game]=value;else delete next[game];return next;});}}><option value="">{t("skill.unset")}</option>{(["learn","amateur","professional"] as const).map(level=><option key={level} value={level}>{t(`skill.${level}`)}</option>)}</select></label>)}<button disabled={busy||!ready}>{t("room.save")}</button>{saved&&<p role="status">{t("skill.saved")}</p>}{error&&<p role="alert">{error}</p>}</form>;
}
