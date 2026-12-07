"use client";
import {memo,useLayoutEffect,useRef} from "react";
import type {RealtimeBoardProps} from "../RealtimeParty.ru";
import {mountCaptainsBoard} from "./board-view";

/** Candidate presentation. No API call, socket, simulation or publication gate. */
export const CaptainsBoard=memo(function CaptainsBoard({activityId,channel}:RealtimeBoardProps){
  const root=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    if(!root.current)return;
    const renderer=mountCaptainsBoard(root.current,activityId,channel);
    const unsubscribe=channel.subscribe(renderer.update);
    return()=>{unsubscribe();renderer.dispose();};
  },[activityId,channel]);
  return <div data-captains-board="true" ref={root} style={{width:"100%",minWidth:0}}/>;
});
