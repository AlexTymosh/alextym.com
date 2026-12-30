"use client";

import {lazy,Suspense,useState,type ComponentType} from "react";
import type {MessageKey} from "../i18n/messages";
import {t} from "../social/helpers";
import type {WorkspaceMedia} from "./PreferansSurface.ru";
import type {RealtimeBoardProps} from "./RealtimeParty.ru";
import PreferansLobby from "./PreferansLobby.ru";
import {publicPreferansProjection} from "./live-projection";
import {retainAuthorizedPresentation} from "./entry-policy";
import {PreferansRules,PreferansRulesReview} from "./PreferansRules";
import {DominoQuickReview,PreferansQuickReview,OligarchQuickReview} from "./LaunchQuickReview.ru";
import {defaultRules as defaultDominoRules} from "./domino-ui/rules-model";
import {defaultConfig as defaultOligarchConfig} from "./oligarch-ui/rules-model";
import {captainsPresentation} from "./battle-of-captains-ui/candidate-adapter";
import {DominoRules,DominoRulesReview,forPlayerCount} from "./domino-ui/DominoRules.ru";
import {DominoConsent} from "./domino-ui/DominoConsent.ru";
import {readTemplate,validateRules} from "./domino-ui/rules-model";
import {OligarchRules,OligarchRulesReview,validateOligarchRules} from "./oligarch-ui/OligarchRules.ru";
import {oligarchActiveSeats} from "./oligarch-ui/lifecycle-model";
import type {ActivityManifest,AuthorizedView,JsonValue,ModuleRef,PresentationDescriptor,PresentationEvent,SessionSummary} from "./wire.generated";

type WaitingProps={slug:string;connection:string;session:SessionSummary;workspace:WorkspaceMedia;message:string};
type SurfaceProps={view:AuthorizedView;session:SessionSummary;fresh:boolean;slug:string;connection:string;onRefresh:()=>void;workspace?:WorkspaceMedia;streamed:boolean;events?:PresentationEvent[]};
type RuleProps={raw:string;onChange:(value:string)=>void;count:number;launchCompact?:boolean};
type Config=Record<string,JsonValue>;
type RuleReviewProps={config:Config;expanded?:boolean};
type ConsentProps={slug:string;connection:string;activityId:string};
export type ClientAdapter={
  moduleVersion:string;loaderKey:string;label:MessageKey;description:MessageKey;art:readonly string[];
  Surface:ComponentType<SurfaceProps>;Waiting?:ComponentType<WaitingProps>;requiresWorkspace?:boolean;
  RealtimeBoard?:ComponentType<RealtimeBoardProps>;
  Result?:ComponentType<{result:Record<string,JsonValue>;eligibility:string}>;
  Rules:ComponentType<RuleProps>;Review?:ComponentType<RuleReviewProps>;Consent?:ComponentType<ConsentProps>;
  defaultConfig?:()=>Config;QuickReview?:ComponentType<{config:Config}>;preparationKind?:"domino";
  preferredCount?:number;confirmConfig?:boolean;organizerMustPlay?:boolean;ownsGameChrome?:boolean;
  activeSeats?:(view:AuthorizedView,session:SessionSummary)=>readonly string[]|undefined;
  resizeRules?:(raw:string,count:number)=>string;
  validateRules?:(config:Config,count:number)=>string|null;
  readTemplate?:typeof readTemplate;
};

let loadedPreferans:typeof import("./PreferansSurface.ru")|undefined;
let loadingPreferans:Promise<typeof import("./PreferansSurface.ru")>|undefined;
const loadPreferans=()=>loadingPreferans??=(import("./PreferansSurface.ru").then(value=>{loadedPreferans=value;return value;},error=>{loadingPreferans=undefined;throw error;}));
const LazyPreferans=lazy(loadPreferans);
const loadDomino=()=>import("./domino-ui/DominoSurface.ru");
const loadOligarch=()=>import("./oligarch-ui/OligarchSurface.ru");
const loadCaptains=()=>import("./battle-of-captains-ui/CaptainsBoard");
const LazyDomino=lazy(loadDomino);
const LazyOligarch=lazy(loadOligarch);
export function preloadPreferansSurface(){return loadPreferans().then(()=>true,()=>false);}
/** Readiness means the trusted compatible client code loaded, not camera permission. */
export function preloadActivitySurface(ref:ModuleRef):Promise<boolean>{
  const adapter=adapterFor(ref);
  if(!adapter)return Promise.resolve(false);
  const loader=adapter.loaderKey==="preferans_classic"?loadPreferans:adapter.loaderKey==="domino_classic"?loadDomino:adapter.loaderKey==="oligarch_classic"?loadOligarch:adapter.loaderKey==="captains_classic"?loadCaptains:null;
  return loader?loader().then(()=>true,()=>false):Promise.resolve(false);
}

function PreferansWaiting({slug,connection,session,workspace,message}:WaitingProps){
  return <>{workspace.headerFallback}<PreferansLobby slug={slug} tableColor={workspace.tableColor} connected={!!connection&&!workspace.recovering} spaceId={session.activity_id} people={workspace.people} profiles={workspace.profiles} media={workspace.media} seats={session.seats.map(s=>s.participant_id).filter((id):id is string=>typeof id==="string")} controls={workspace.recovering?null:workspace.controls} showFps={workspace.showFps} moderateMic={workspace.recovering?undefined:workspace.moderateMic} scale={workspace.scale} waiting statusMessage={message}>{null}</PreferansLobby></>;
}
function PreferansAdapter({view,session,fresh,slug,connection,onRefresh,workspace,streamed,events}:SurfaceProps){
  const [Surface]=useState(()=>loadedPreferans?.default??LazyPreferans);
  if(!workspace)return null;
  const retainAuthorized=retainAuthorizedPresentation(fresh,streamed,!!workspace.recovering);
  const render=retainAuthorized?{view,session}:publicPreferansProjection(view,session);
  const renderWorkspace=retainAuthorized?workspace:{...workspace,recovering:true,hints:undefined,hintSend:undefined,menu:null,nextWish:null,recover:undefined,review:undefined,moderateMic:undefined,controls:null,leave:undefined};
  return <Suspense fallback={<PreferansWaiting slug={slug} connection={connection} session={session} workspace={workspace} message={t("space.syncing")}/>}><Surface key={`${slug}:${session.activity_id}`} view={render.view} session={render.session} fresh={fresh} slug={slug} connection={connection} onRefresh={onRefresh} workspace={renderWorkspace} events={fresh?events:[]} retainScene={streamed}/></Suspense>;
}
function DominoAdapter({view,session,fresh,slug,connection,onRefresh,workspace,streamed,events}:SurfaceProps){
  return <Suspense fallback={<>{workspace?.headerFallback}<p role="status">{t("activity.loading_view")}</p></>}><LazyDomino key={`${slug}:${connection}:${session.activity_id}:${view.role}:${view.viewer_seat_id??""}:${view.controller_generation??""}`} view={view} session={session} fresh={fresh} slug={slug} connection={connection} onRefresh={onRefresh} workspace={workspace} streamed={streamed} events={fresh?events:[]}/></Suspense>;
}

function OligarchAdapter({view,session,fresh,slug,connection,onRefresh,workspace,events}:SurfaceProps){
  return <Suspense fallback={<>{workspace?.headerFallback}<p role="status">{t("activity.loading_view")}</p></>}><LazyOligarch view={view} session={session} fresh={fresh} slug={slug} connection={connection} onRefresh={onRefresh} workspace={workspace} events={events}/></Suspense>;
}

// Static local code only. Never import a URL or execute a loader name supplied by the API.
export const CLIENT_ADAPTERS:Readonly<Record<string,ClientAdapter>>=Object.freeze({
  preferans:{moduleVersion:"0.2.0",loaderKey:"preferans_classic",label:"skill.game_preferans",description:"games.preferans_description",art:["\u2660","\u2665","\u2663"],Surface:PreferansAdapter,Waiting:PreferansWaiting,requiresWorkspace:true,Rules:PreferansRules,Review:PreferansRulesReview,QuickReview:PreferansQuickReview,defaultConfig:()=>({dealer:2,parameters:{pool_target:20}})},
  domino:{moduleVersion:"0.1.0",loaderKey:"domino_classic",label:"skill.game_domino",description:"games.domino_description",art:["\u2683","\u2685"],Surface:DominoAdapter,Rules:DominoRules,Review:DominoRulesReview,QuickReview:DominoQuickReview,defaultConfig:defaultDominoRules,preparationKind:"domino",Consent:DominoConsent,preferredCount:4,confirmConfig:true,organizerMustPlay:true,ownsGameChrome:true,resizeRules:forPlayerCount,validateRules,readTemplate},
  oligarch:{moduleVersion:"0.1.0",loaderKey:"oligarch_classic",label:"activities.oligarch.name",description:"games.oligarch_description",art:["\u265c","\u25a3"],Surface:OligarchAdapter,Rules:OligarchRules,Review:OligarchRulesReview,QuickReview:OligarchQuickReview,defaultConfig:()=>({...defaultOligarchConfig()}),preferredCount:4,confirmConfig:true,organizerMustPlay:true,requiresWorkspace:true,validateRules:validateOligarchRules,activeSeats:oligarchActiveSeats},
  battle_of_captains:{moduleVersion:"0.1.0",loaderKey:"captains_classic",...captainsPresentation},
});
export function adapterForId(id:string):ClientAdapter|undefined{
  return Object.prototype.hasOwnProperty.call(CLIENT_ADAPTERS,id)?CLIENT_ADAPTERS[id]:undefined;
}
export function adapterFor(ref:ModuleRef):ClientAdapter|undefined{
  const adapter=adapterForId(ref.module_id);
  return ref.contract_version===1&&adapter?.moduleVersion===ref.module_version?adapter:undefined;
}
export function supportsManifest(manifest:ActivityManifest):boolean{
  const adapter=adapterFor(manifest);
  return !!adapter&&adapter.loaderKey===manifest.ui_entrypoint_key;
}
export function supportsPresentation(ref:ModuleRef,descriptors:PresentationDescriptor[]):boolean{
  const adapter=adapterFor(ref);
  return !!adapter&&descriptors.some(d=>d.loader_key===adapter.loaderKey&&d.host_contract_version===ref.contract_version);
}
export function activityName(id:string):string{
  const adapter=adapterForId(id);
  return adapter?t(adapter.label):id;
}
export function preferredPlayerCount(manifest:ActivityManifest|undefined,capacity:number):number{
  if(!manifest)return 1;
  const allowed=manifest.players.allowed.filter(n=>n<=capacity);
  const preferred=adapterFor(manifest)?.preferredCount;
  if(preferred!==undefined){const lower=allowed.filter(n=>n<=preferred);if(lower.length)return lower[lower.length-1];}
  return allowed[0]??manifest.players.allowed[0]??1;
}
export function RulesReview({moduleId,config,expanded=false}:{moduleId:string;config:Config;expanded?:boolean}){
  const Review=adapterForId(moduleId)?.Review;
  return Review?<Review config={config} expanded={expanded}/>:<details open={expanded||undefined}><summary>{t("activity.rules")}</summary><pre>{JSON.stringify(config,null,2)}</pre></details>;
}
