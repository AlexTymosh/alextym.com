"use client";
import {useEffect,useState} from "react";
import {defaultHubAppearance,normalizeHubAppearance,type HubAppearance} from "./hub-theme";
const key="sameplace:hub-appearance:v1";
/** The catalogue preference never overwrites the existing room palette key. */
export function useHubAppearance(){
  const [appearance,setAppearance]=useState<HubAppearance>(defaultHubAppearance);
  useEffect(()=>{let live=true;queueMicrotask(()=>{if(!live)return;try{setAppearance(normalizeHubAppearance(JSON.parse(localStorage.getItem(key)??"null")));}catch{/* Storage is optional. */}});return()=>{live=false;};},[]);
  function chooseAppearance(value:HubAppearance){setAppearance(value);try{localStorage.setItem(key,JSON.stringify(value));}catch{/* Storage is optional. */}}
  return {appearance,chooseAppearance};
}
