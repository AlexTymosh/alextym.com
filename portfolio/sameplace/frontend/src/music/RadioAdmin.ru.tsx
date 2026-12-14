"use client";
import {useEffect,useState} from "react";
import {roomRequest} from "../rooms/client";
import {PlatformButton,PlatformField,PlatformInput,PlatformState} from "../design-system/PlatformPrimitives";
import {newLibraryId} from "./library-files";
import styles from "../design-system/platform.module.css";

type Station={id:string;name:string;url:string;enabled:boolean};
type Directory={revision:number;stations:Station[]};
const recommended:readonly Station[]=[
 {id:"radio_roks",name:"Radio ROKS",url:"https://online.radioroks.ua/RadioROKS",enabled:false},
 {id:"melodia_disco",name:"Melodia FM Disco",url:"https://online.melodiafm.ua/MelodiaFM_Disco_Live",enabled:false},
 {id:"retro_radio",name:"Retro-Radio (80s / 90s)",url:"https://stream.laut.fm/retro-radio",enabled:false},
 {id:"radio_6974616c6f646973636f303030303031",name:"Italo-Disco (laut.fm)",url:"https://stream.laut.fm/italo-disco",enabled:false},
 {id:"radio_9c0dc6b590147f867bfd1267dbeafd71",name:"Hit FM",url:"https://online.hitfm.ua/HitFM_HD",enabled:false},
 {id:"radio_b95f30b30db4de25d0ba4db67825e59a",name:"Kiss FM Ukrainian",url:"https://online.kissfm.ua/KissFM_Ukr",enabled:false},
 {id:"radio_2a006f5214066188898f0ff99721c639",name:"Radio ROKS Classic Rock",url:"https://online.radioroks.ua/RadioROKS_ClassicRock",enabled:false},
];
export function RadioAdmin(){
 const [data,setData]=useState<Directory|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState(false),[reload,setReload]=useState(0);
 useEffect(()=>{const abort=new AbortController();void roomRequest<Directory>("admin/radio_stations",undefined,abort.signal).then(value=>{if(!abort.signal.aborted)setData(value);}).catch(()=>{if(!abort.signal.aborted){setNotice("Не удалось получить радиостанции.");setError(true);}});return()=>abort.abort();},[reload]);
 const change=(id:string,patch:Partial<Station>)=>setData(old=>old?{...old,stations:old.stations.map(s=>s.id===id?{...s,...patch}:s)}:old);
 const move=(i:number,d:number)=>setData(old=>{if(!old||i+d<0||i+d>=old.stations.length)return old;const stations=old.stations.slice();[stations[i],stations[i+d]]=[stations[i+d],stations[i]];return {...old,stations};});
 async function save(){if(!data||busy)return;setBusy(true);setNotice("");try{const value=await roomRequest<Directory>("admin/radio_stations",data);setData(value);setNotice("Список радиостанций сохранён.");setError(false);}catch{setNotice("Не удалось сохранить. Проверь HTTPS-адреса или обнови список.");setError(true);}finally{setBusy(false);}}
 return <section className={styles.experiencePanel}><h3>Радиостанции</h3><small>Станции загружаются непосредственно в браузерах участников. Включай только потоки, которые можно использовать в проекте.</small>
  {data&&<><div className={styles.experienceActions}><PlatformButton disabled={busy||data.stations.length>=10||recommended.every(s=>data.stations.some(t=>t.id===s.id||t.url===s.url))} onClick={()=>{setData(old=>old?{...old,stations:[...old.stations,...recommended.filter(s=>!old.stations.some(t=>t.id===s.id||t.url===s.url))].slice(0,10)}:old);setNotice("Предложения добавлены выключенными. Проверь адрес, право использования и включи нужные станции перед сохранением.");setError(false);}}>Добавить рекомендуемые станции</PlatformButton></div><div className={styles.experienceForm}>{data.stations.map((s,i)=><fieldset key={s.id} disabled={busy}><PlatformField label="Название"><PlatformInput value={s.name} maxLength={80} onChange={e=>change(s.id,{name:e.target.value})}/></PlatformField><PlatformField label="HTTPS-поток"><PlatformInput type="url" value={s.url} maxLength={1000} onChange={e=>change(s.id,{url:e.target.value})}/></PlatformField><label><input type="checkbox" checked={s.enabled} onChange={e=>change(s.id,{enabled:e.target.checked})}/> Включена</label><div className={styles.experienceActions}><PlatformButton disabled={i===0} onClick={()=>move(i,-1)}>↑</PlatformButton><PlatformButton disabled={i===data.stations.length-1} onClick={()=>move(i,1)}>↓</PlatformButton><PlatformButton onClick={()=>setData(old=>old?{...old,stations:old.stations.filter(item=>item.id!==s.id)}:old)}>Удалить</PlatformButton></div></fieldset>)}</div><div className={styles.experienceActions}><PlatformButton disabled={busy||data.stations.length>=10} onClick={()=>setData(old=>old?{...old,stations:[...old.stations,{id:`radio_${newLibraryId()}`,name:"",url:"",enabled:false}]}:old)}>Добавить станцию</PlatformButton><PlatformButton variant="primary" disabled={busy||data.stations.some(s=>!s.name.trim()||!s.url.trim())} onClick={()=>void save()}>Сохранить</PlatformButton></div></>}
  <PlatformButton disabled={busy} onClick={()=>setReload(v=>v+1)}>Обновить</PlatformButton>{notice&&<PlatformState kind={error?"error":"success"}>{notice}</PlatformState>}
 </section>;
}
