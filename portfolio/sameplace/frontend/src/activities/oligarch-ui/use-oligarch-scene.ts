"use client";

import {useLayoutEffect,useRef,type RefObject} from "react";
import {AnimationRuntime,SceneAnchors} from "../animation-runtime";
import type {Board} from "./board-model";
import {revisionEvents,type ScenePacket} from "./scene-model";
import {installSceneEffects,type SceneFrame} from "./scene-effects";

export function useOligarchScene(root:RefObject<HTMLDivElement|null>,enabled:boolean,activityId:string,revision:number,board:Board|null,events:readonly ScenePacket[],layoutKey="top:100"){
  const runtime=useRef<AnimationRuntime|null>(null),frame=useRef<SceneFrame|null>(null);
  useLayoutEffect(()=>{
    if(!enabled||!root.current)return;
    const anchors=new SceneAnchors(root.current),motion=window.matchMedia("(prefers-reduced-motion: reduce)");
    const instance=new AnimationRuntime(name=>anchors.find(name),()=>motion.matches||document.visibilityState==="hidden");
    installSceneEffects(instance,()=>frame.current);
    runtime.current=instance;
    const reset=()=>{
      const current=frame.current?.current;
      instance.reset(current?.activityId??null,current?.revision??-1);
      if(frame.current)frame.current={...frame.current,previous:null};
    };
    document.addEventListener("visibilitychange",reset);
    motion.addEventListener("change",reset);
    return()=>{
      document.removeEventListener("visibilitychange",reset);
      motion.removeEventListener("change",reset);
      instance.dispose();runtime.current=null;frame.current=null;
    };
  },[enabled,root,layoutKey]);
  useLayoutEffect(()=>{
    const instance=runtime.current;
    if(!instance||!enabled||!board)return;
    const previous=frame.current?.current??null;
    if(previous?.activityId===activityId&&previous.revision>=revision)return;
    frame.current={previous,current:{activityId,revision,board},events};
    if(document.visibilityState==="hidden"){
      instance.reset(activityId,revision);
      frame.current={...frame.current,previous:null};
    }else instance.accept(activityId,revision,revisionEvents(activityId,revision,events));
  },[enabled,activityId,revision,board,events,layoutKey]);
}
