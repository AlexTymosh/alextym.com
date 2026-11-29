"use client";
import {useEffect,useState} from "react";
import {t} from "../social/helpers";
import styles from "./experience.module.css";
import {checkMedia, mediaObjectUrl, prepareBackdrop, readStoredAsset, validVideoMetadata, type LocalAsset} from "./backdrop-media";
const DB="sameplace-local-backdrops-v1", STORE="assets", CHANGE="sameplace-backdrop-change";
function connect():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{const req=indexedDB.open(DB,1);req.onupgradeneeded=()=>req.result.createObjectStore(STORE,{keyPath:"key"});req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
async function load(key:string):Promise<LocalAsset|undefined>{
  const db=await connect();
  let value:unknown;
  try{value=await new Promise<unknown>((resolve,reject)=>{const req=db.transaction(STORE,"readonly").objectStore(STORE).get(key);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
  finally{db.close();}
  return value===undefined?undefined:readStoredAsset(value,key);
}
async function put(key:string,asset:LocalAsset|null){
  const db=await connect();
  try{
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction(STORE,"readwrite"),store=tx.objectStore(STORE);
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(new Error("storage or quota"));tx.onerror=()=>reject(new Error("storage"));
      if(!asset){store.delete(key);return;}
      const req=store.getAll(undefined,13);
      req.onsuccess=()=>{
        const rows:unknown[]=req.result;
        if(rows.length>12){tx.abort();return;}
        let count=0,bytes=0;
        for(const value of rows){
          if(!value||typeof value!=="object"){tx.abort();return;}
          const row=value as Partial<LocalAsset>;
          if(row.key===key)continue;
          if(typeof row.key!=="string"||!(row.blob instanceof Blob)){tx.abort();return;}
          count++;bytes+=row.blob.size;
        }
        if(count>=12||bytes+asset.blob.size>24*1024*1024){tx.abort();return;}
        store.put({key,blob:asset.blob,kind:asset.kind,opacity:asset.opacity});
      };
    });
  }finally{db.close();}
  window.dispatchEvent(new Event(CHANGE));
}
export const templateBackdrop=(uid:string,interior:string)=>`${uid}:template:${interior}`;
export const roomBackdrop=(uid:string,id:string)=>`${uid}:room:${id}`;
export function LocalBackdrop({assetKey,fallbackKey,eco=false}:{assetKey:string;fallbackKey?:string;eco?:boolean}){
  const [media,setMedia]=useState<{assetKey:string;fallbackKey?:string;url:string;release:()=>void;kind:LocalAsset["kind"];opacity:number}|null>(null);
  useEffect(()=>{
    if(eco)return;
    let active=true,generation=0,release:(()=>void)|undefined;
    const clear=()=>{release?.();release=undefined;};
    const update=()=>{
      const current=++generation;
      void (async()=>{
        const asset=await load(assetKey)??(fallbackKey?await load(fallbackKey):undefined);
        if(!active||current!==generation)return;
        const checked=asset?await checkMedia(asset.blob,true):null;
        if(!active||current!==generation)return;
        clear();
        if(asset&&checked){
          const source=mediaObjectUrl(checked);release=source.release;
          setMedia({assetKey,fallbackKey,url:source.url,release:source.release,kind:checked.kind,opacity:asset.opacity});
        }else setMedia(null);
      })().catch(()=>{if(active&&current===generation){clear();setMedia(null);}});
    };
    update();window.addEventListener(CHANGE,update);
    return()=>{active=false;clear();window.removeEventListener(CHANGE,update);};
  },[assetKey,fallbackKey,eco]);
  // Never show a previous account or room's backdrop while its replacement loads.
  if(!media||eco||media.assetKey!==assetKey||media.fallbackKey!==fallbackKey)return null;
  const displayed=media;
  function rejectMedia(){displayed.release();setMedia(current=>current?.url===displayed.url?null:current);}
  if(media.kind==="video")return <video className={styles.localBackdrop} style={{opacity:media.opacity/100}} src={media.url} autoPlay loop muted playsInline aria-hidden="true" onError={rejectMedia} onLoadedMetadata={event=>{const video=event.currentTarget;if(!validVideoMetadata(video.duration,video.videoWidth,video.videoHeight)){video.pause();rejectMedia();}}}/>;
  // Local blob URLs cannot be optimized remotely; use the native inert image decoder.
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={styles.localBackdrop} style={{opacity:media.opacity/100}} src={media.url} alt="" aria-hidden="true" onError={rejectMedia}/>;
}
export function BackdropPicker({assetKey}:{assetKey:string}){
  const [file,setFile]=useState<File|null>(null),[opacity,setOpacity]=useState(70),[busy,setBusy]=useState(false),[status,setStatus]=useState("");
  async function apply(){if(busy)return;setBusy(true);setStatus("");try{const existing=file?await prepareBackdrop(assetKey,file,opacity):await load(assetKey);if(!existing)throw new Error("missing");await put(assetKey,{...existing,opacity});setStatus(t("experience.background_saved"));setFile(null);}catch{setStatus(t("experience.background_error"));}finally{setBusy(false);}}
  async function clear(){if(busy)return;setBusy(true);try{await put(assetKey,null);setStatus(t("experience.background_removed"));}catch{setStatus(t("experience.background_error"));}finally{setBusy(false);}}
  return <section className={styles.panel}><h3>{t("experience.background")}</h3><p>{t("experience.background_local")}</p><input type="file" aria-label={t("experience.background")} accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" disabled={busy} onChange={e=>setFile(e.target.files?.[0]??null)}/><label>{t("experience.opacity")}<input type="range" min={0} max={100} value={opacity} onChange={e=>setOpacity(Number(e.target.value))}/></label><button type="button" disabled={busy} onClick={()=>void apply()}>{t("room.save")}</button><button type="button" disabled={busy} onClick={()=>void clear()}>{t("experience.background_remove")}</button>{status&&<p role="status">{status}</p>}<div className={styles.backgroundPreview}><LocalBackdrop assetKey={assetKey}/></div></section>;
}
