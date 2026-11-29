"use client";
import {useState} from "react";
import type {SearchUser} from "./types";
import {questions} from "./questionnaire";
import {t} from "./helpers";
import styles from "./company.module.css";
export function QuestionnairePages({person}:{person:SearchUser}){const [page,setPage]=useState(0);const answers=questions.filter(key=>person.questionnaire?.[key]).map(key=>({name:t(`questionnaire.${key}`),value:person.questionnaire?.[key]??""}));const games=Object.entries(person.skills??{}).map(([game,level])=>`${t(`skill.game_${game}` as import("../i18n/messages").MessageKey)} (${t(`skill.${level}`)})`).join(", ");if(games)answers.push({name:t("questionnaire.games"),value:games});const count=Math.max(1,Math.ceil(answers.length/4));const index=Math.min(page,count-1);return <><div className={styles.answers}>{answers.slice(index*4,index*4+4).map(answer=><p key={answer.name}><strong>{answer.name}: </strong>{answer.value}</p>)}</div>{count>1&&<div className={styles.answerNav}><button type="button" disabled={index===0} onClick={()=>setPage(index-1)} aria-label={t("questionnaire.prev")}>‹</button><span>{index+1} / {count}</span><button type="button" disabled={index===count-1} onClick={()=>setPage(index+1)} aria-label={t("questionnaire.next")}>›</button></div>}</>;}
