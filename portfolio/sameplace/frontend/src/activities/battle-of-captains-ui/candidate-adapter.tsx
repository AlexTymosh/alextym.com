"use client";
import {lazy,Suspense} from "react";
import type {ClientAdapter} from "../client-adapters";
import type {RealtimeBoardProps} from "../RealtimeParty.ru";
import {t} from "../../social/helpers";
import {CaptainsRules,CaptainsRulesReview} from "./CaptainsRules.ru";
import {defaults,resizeRules,validateRules} from "./rules-model";
const Board=lazy(()=>import("./CaptainsBoard").then(value=>({default:value.CaptainsBoard})));
const ResultView=lazy(()=>import("./CaptainsResult.ru").then(value=>({default:value.CaptainsResult})));
function Result(props:{result:unknown}){return <Suspense fallback={<p role="status">{t("activity.loading_view")}</p>}><ResultView {...props}/></Suspense>;}
function RealtimeBoard(props:RealtimeBoardProps){return <Suspense fallback={<p role="status">{t("activity.loading_view")}</p>}><Board {...props}/></Suspense>;}
function UnsupportedTabletop(){return <p role="alert">{t("activity.renderer_unavailable")}</p>;}
/** Static presentation; only the shared registry and server policy allow entry. */
export const captainsPresentation:Omit<ClientAdapter,"moduleVersion"|"loaderKey">={label:"skill.game_battle_of_captains",description:"games.battle_of_captains_description",art:["\u2693","\u223c"],Surface:UnsupportedTabletop,RealtimeBoard,Result,Rules:CaptainsRules,Review:CaptainsRulesReview,defaultConfig:()=>({...defaults()}),resizeRules,validateRules,preferredCount:2,requiresWorkspace:true};
