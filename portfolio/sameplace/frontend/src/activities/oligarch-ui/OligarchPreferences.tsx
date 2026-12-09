"use client";

import {createContext,useCallback,useContext,useState,useSyncExternalStore} from "react";
import {DEFAULT_PREFERENCES,encodePreferences,preferenceKey,readPreferences,type Preferences,type OligarchLocale} from "./presentation-preferences";
import {formatMoney,formatCompact,translator} from "./localization";

const LOCAL_EVENT="sameplace:oligarch:presentation-change";
const EMPTY=encodePreferences(DEFAULT_PREFERENCES);
const serverSnapshot=()=>EMPTY;
export const OligarchLocaleContext=createContext<OligarchLocale>("ru");

export function useOligarchI18n(){
  const locale=useContext(OligarchLocaleContext);
  return {locale,tr:translator(locale),money:(n:number,currency:string)=>formatMoney(locale,n,currency),short:(n:number)=>formatCompact(locale,n)};
}

/** The owning component is keyed by identity. Storage is optional, not authorization. */
export function usePresentationPreferences(publicId:string|undefined){
  const key=preferenceKey(publicId);
  const [fallback,setFallback]=useState<string|null>(null);
  const subscribe=useCallback((listener:()=>void)=>{
    const onStorage=(event:StorageEvent)=>{if(event.key===key||event.key===null)listener();};
    window.addEventListener("storage",onStorage);
    window.addEventListener(LOCAL_EVENT,listener);
    return ()=>{window.removeEventListener("storage",onStorage);window.removeEventListener(LOCAL_EVENT,listener);};
  },[key]);
  const getSnapshot=useCallback(()=>{
    if(fallback!==null)return fallback;
    if(!key)return EMPTY;
    try{return window.localStorage.getItem(key)??EMPTY;}catch{return EMPTY;}
  },[key,fallback]);
  const raw=useSyncExternalStore(subscribe,getSnapshot,serverSnapshot);
  const value=readPreferences(raw);
  function update(patch:Partial<Omit<Preferences,"version">>){
    const next=encodePreferences({...readPreferences(getSnapshot()),...patch,version:1});
    if(key){try{window.localStorage.setItem(key,next);setFallback(null);window.dispatchEvent(new Event(LOCAL_EVENT));return;}catch{/* optional storage */}}
    setFallback(next);
  }
  return {value,update};
}
