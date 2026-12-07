"use client";
import {lazy,Suspense,useEffect,useLayoutEffect,useRef,useState} from "react";
import {ReliableCommandDispatcher,commandFence} from "./reliable-command";
import type {WorkspaceMedia} from "./PreferansSurface.ru";
import PreferansLobby from "./PreferansLobby.ru";
import {publicPreferansProjection} from "./live-projection";
import {retainAuthorizedPresentation} from "./entry-policy";
let loadedPreferans:typeof import("./PreferansSurface.ru")|undefined;
let loadingPreferans:Promise<typeof import("./PreferansSurface.ru")>|undefined;
const loadPreferans=()=>loadingPreferans??=(import("./PreferansSurface.ru").then(module=>{loadedPreferans=module;return module;},error=>{loadingPreferans=undefined;throw error;}));
const PreferansSurface=lazy(loadPreferans);
const DominoSurface=lazy(()=>import("./domino-ui/DominoSurface.ru"));
export function preloadPreferansSurface(){return loadPreferans().then(()=>true,()=>false);}
import {roomRequest} from "../rooms/client";
import {t,failure} from "../social/helpers";
import type {MessageKey} from "../i18n/messages";
import type {ActivityCommand,AuthorizedView,CommandReceipt,PresentationDescriptor,SessionSummary} from "./wire.generated";
import {PresentationController,type HostNavigation} from "./presentation";
import {roomLoaders} from "./renderers";
import styles from "../social/social.module.css";

import type {PresentationEvent} from "./wire.generated";

type SurfaceProps = {slug:string;connection:string;session:SessionSummary;revisionKey:string;authorized:boolean;onRefresh:()=>void;onNavigate:(action:HostNavigation)=>void;workspace?:WorkspaceMedia;streamed?:boolean;liveView?:AuthorizedView|null;livePresentations?:PresentationDescriptor[];events?:PresentationEvent[]};
type Projection = {key:string;view:AuthorizedView};

/** Fetch private projections only for this live connection; stale views are hidden immediately. */
export function ActivitySurface({slug,connection,session,revisionKey,authorized,onRefresh,onNavigate,workspace,streamed=false,liveView=null,livePresentations,events}:SurfaceProps) {
  const [Surface]=useState(()=>loadedPreferans?.default??PreferansSurface);
  const id=session.activity_id;
  const identity=`${slug}:${connection}:${id}`;
  const requestKey=`${identity}:${revisionKey}:${session.revision}`;
  const [projection,setProjection]=useState<Projection|null>(null);
  const [options,setOptions]=useState<{identity:string;values:PresentationDescriptor[]}|null>(null);
  const [error,setError]=useState("");
  const hasStreamDescriptors=streamed&&liveView?.activity_id===id&&livePresentations!==undefined;
  useEffect(()=>{
    if(hasStreamDescriptors||!connection||workspace?.recovering)return;
    const abort=new AbortController();
    void roomRequest<{activity_id:string;presentations:PresentationDescriptor[]}>(`rooms/${slug}/activity/presentations`,{connection_id:connection,activity_id:id},abort.signal)
      .then(value=>{if(!abort.signal.aborted&&value.activity_id===id)setOptions({identity,values:value.presentations});})
      .catch(cause=>{if(!abort.signal.aborted){setOptions(null);setError(failure(cause));}});
    return()=>abort.abort();
  },[slug,connection,id,identity,hasStreamDescriptors,workspace?.recovering]);
  useEffect(()=>{
    if(streamed)return;
    const abort=new AbortController();
    void roomRequest<AuthorizedView>(`rooms/${slug}/activity/view`,{connection_id:connection,activity_id:id},abort.signal)
      .then(view=>{if(!abort.signal.aborted&&view.activity_id===id){setProjection({key:requestKey,view});setError("");}})
      .catch(cause=>{if(!abort.signal.aborted){setProjection(null);setError(failure(cause));}});
    return()=>abort.abort();
  },[slug,connection,id,requestKey,streamed]);
  const view=streamed?(liveView?.activity_id===id?liveView:null):projection?.key.startsWith(`${identity}:`)?projection.view:null;
  const descriptors=hasStreamDescriptors?livePresentations??null:options?.identity===identity?options.values:null;
  const fresh=authorized&&!workspace?.recovering&&(streamed?!!view&&view.revision===session.revision:projection?.key===requestKey);
  if((!view||!descriptors)&&workspace&&session.module.module_id==="preferans")return <PreferansLobby slug={slug} tableColor={workspace.tableColor} connected={!!connection&&!workspace.recovering} spaceId={id} people={workspace.people} profiles={workspace.profiles} media={workspace.media} seats={session.seats.map(s=>s.participant_id).filter((id):id is string=>typeof id==="string")} controls={workspace.recovering?null:workspace.controls} showFps={workspace.showFps} moderateMic={workspace.recovering?undefined:workspace.moderateMic} scale={workspace.scale} waiting statusMessage={error||t("activity.loading_view")}>{null}</PreferansLobby>;
  if(!view||!descriptors)return <p role="status">{error||t("activity.loading_view")}</p>;
  if(workspace&&view.module.module_id==="preferans"&&descriptors.some(d=>d.loader_key==="preferans_classic")){
    // A lagging revision inside the already-verified connection/room/space fence
    // may remain visible; mutations still require fresh. Recovery crosses a fence.
    const retainAuthorized=retainAuthorizedPresentation(fresh,streamed,!!workspace.recovering);
    const render=retainAuthorized?{view,session}:publicPreferansProjection(view,session);
    const renderWorkspace=retainAuthorized?workspace:{...workspace,recovering:true,hints:undefined,hintSend:undefined,menu:null,review:undefined,moderateMic:undefined,controls:null,leave:undefined};
    return <Suspense fallback={<PreferansLobby slug={slug} tableColor={workspace.tableColor} connected={!!connection&&!workspace.recovering} spaceId={id} people={workspace.people} profiles={workspace.profiles} media={workspace.media} seats={session.seats.map(s=>s.participant_id).filter((id):id is string=>typeof id==="string")} controls={workspace.recovering?null:workspace.controls} showFps={workspace.showFps} moderateMic={workspace.recovering?undefined:workspace.moderateMic} scale={workspace.scale} waiting statusMessage={t("space.syncing")}>{null}</PreferansLobby>}><Surface key={`${slug}:${id}`} view={render.view} session={render.session} fresh={fresh} slug={slug} connection={connection} onRefresh={onRefresh} workspace={renderWorkspace} events={fresh?events:[]} retainScene={streamed}/></Suspense>;
  }
  if(view.module.module_id==="domino"&&descriptors.some(d=>d.loader_key==="domino_classic"))return <Suspense fallback={<p role="status">{t("activity.loading_view")}</p>}><DominoSurface key={`${identity}:${view.role}:${view.viewer_seat_id??""}:${view.controller_generation??""}`} view={view} session={session} fresh={fresh} slug={slug} connection={connection} onRefresh={onRefresh} workspace={workspace}/></Suspense>;
  return <div style={{zoom:(workspace?.scale??100)/100}}><RendererFrame key={identity} view={view} fresh={fresh} descriptors={descriptors} slug={slug} connection={connection} onRefresh={onRefresh} onNavigate={onNavigate}/></div>;
}

function RendererFrame({view,fresh,descriptors,slug,connection,onRefresh,onNavigate}:{view:AuthorizedView;fresh:boolean;descriptors:PresentationDescriptor[];slug:string;connection:string;onRefresh:()=>void;onNavigate:(action:HostNavigation)=>void}) {
  const container=useRef<HTMLDivElement>(null), controller=useRef<PresentationController|null>(null);
  const current=useRef(view), callbacks=useRef({onRefresh,onNavigate}), freshness=useRef(fresh);
  const dispatcher=useRef(new ReliableCommandDispatcher());
  const deliveryFence=useRef(commandFence(slug,connection,view,fresh));
  useLayoutEffect(()=>{
    freshness.current=fresh;
    const next=commandFence(slug,connection,view,fresh);
    deliveryFence.current=next;
    dispatcher.current.observe(next);
  },[slug,connection,view,fresh]);
  const [modes,setModes]=useState<PresentationDescriptor[]>([]),[mode,setMode]=useState<string|null>(null);
  const signature=JSON.stringify(descriptors);
  useEffect(()=>{callbacks.current={onRefresh,onNavigate};},[onRefresh,onNavigate]);
  useEffect(()=>{current.current=view;controller.current?.accept(view);},[view]);
  useEffect(()=>{
    const root=container.current;
    if(!root)return;
    const entries=JSON.parse(signature) as PresentationDescriptor[];
    const fallback=entries.find(item=>item.mode_id==="classic_2d");
    if(!fallback)return;
    let alive=true;
    const deliveryAbort=new AbortController();
    const instance=new PresentationController(entries,roomLoaders(root,t("error.UNAVAILABLE"),name=>t("activity.action",{name}),key=>t(key as MessageKey)),fallback.layout_profiles[0],fallback.scene_surfaces[0],
      async (command:ActivityCommand)=>{try{return await dispatcher.current.dispatch(command,()=>{
        const next=deliveryFence.current;
        return alive&&next?{...next,ready:next.ready&&document.visibilityState!=="hidden"}:null;
      },(exact,signal)=>roomRequest<CommandReceipt>(`rooms/${slug}/activity/command`,{connection_id:connection,command:exact},signal),deliveryAbort.signal);}finally{if(alive)callbacks.current.onRefresh();}},
      action=>callbacks.current.onNavigate(action),()=>crypto.randomUUID(),"ru",value=>queueMicrotask(()=>{if(alive)setMode(value);}));
    controller.current=instance;
    instance.bind(current.current);
    queueMicrotask(()=>{if(alive)setModes([...instance.available()]);});
    if(!freshness.current||document.visibilityState==="hidden")instance.suspend();
    void instance.select("classic_2d");
    const visibility=()=>{if(document.visibilityState==="hidden"||!freshness.current)instance.suspend();else instance.resume();};
    document.addEventListener("visibilitychange",visibility);
    return()=>{alive=false;deliveryAbort.abort();document.removeEventListener("visibilitychange",visibility);instance.dispose();if(controller.current===instance)controller.current=null;};
  },[signature,slug,connection]);
  useEffect(()=>{if(fresh&&document.visibilityState!=="hidden")controller.current?.resume();else controller.current?.suspend();},[fresh]);
  return <section className={styles.panel} aria-label={t("activity.presentation")}>
    {modes.map(item=><button type="button" key={item.presentation_id} aria-pressed={mode===item.mode_id} disabled={!fresh} onClick={()=>void controller.current?.select(item.mode_id)}>{item.mode_id==="classic_2d"?t("activity.mode_2d"):item.mode_id==="table_3d"?t("activity.mode_table_3d"):item.mode_id==="immersive_3d"?t("activity.mode_immersive"):item.mode_id}</button>)}
    {!mode&&<p role="status">{t("activity.renderer_unavailable")}</p>}
    <div hidden={!fresh} ref={container}/>
    {!fresh&&<p role="status">{t("activity.loading_view")}</p>}
  </section>;
}
