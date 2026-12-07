"use client";
import {lazy,Suspense} from "react";
import type {ClientAdapter} from "../client-adapters";
import type {RealtimeBoardProps} from "../RealtimeParty.ru";
import {t} from "../../social/helpers";
import {CaptainsRules} from "./CaptainsRules.ru";
import {resizeRules,validateRules} from "./rules-model";
const Board=lazy(()=>import("./CaptainsBoard").then(value=>({default:value.CaptainsBoard})));
function RealtimeBoard(props:RealtimeBoardProps){return <Suspense fallback={<p role="status">{t("activity.loading_view")}</p>}><Board {...props}/></Suspense>;}
function UnsupportedTabletop(){return <p role="alert">{t("activity.renderer_unavailable")}</p>;}
/** Candidate entry for the single static client registry. NOT installed or published. */
export const captainsCandidateAdapter:ClientAdapter={moduleVersion:"0.1.0",loaderKey:"captains_classic",label:"skill.game_battle_of_captains",description:"games.battle_of_captains_description",art:["\u2693","\u223c"],Surface:UnsupportedTabletop,RealtimeBoard,Rules:CaptainsRules,resizeRules,validateRules,preferredCount:2,requiresWorkspace:true};
