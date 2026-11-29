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
 function select(game:string,level:SkillLevel){setSaved(false);setSkills(old=>{const next={...old};if(next[game]===level)delete next[game];else next[game]=level;return next;});}
 return <form className={styles.form} onSubmit={e=>{e.preventDefault();void save();}}><h3>{t("questionnaire.games")}</h3><p>{t("skill.privacy")}</p>{games.map(game=><fieldset key={game} className={styles.skillChoices}><legend>{t(`skill.game_${game}`)}</legend>{(["learn","amateur","professional"] as const).map(level=><button type="button" disabled={!ready||busy} key={level} aria-pressed={skills[game]===level} onClick={()=>select(game,level)}>{t(`skill.${level}`)}</button>)}</fieldset>)}<button disabled={busy||!ready}>{t("room.save")}</button>{saved&&<p role="status">{t("skill.saved")}</p>}{error&&<p role="alert">{error}</p>}</form>;
}
