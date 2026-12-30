import {localChatScope,localChatProof,type LocalChatScope} from "../social/local-chat";
import {targetPosition} from "./audio";
import type {MusicState,Source} from "./types";

export type RadioScope=LocalChatScope&{radioRevision:number};
export type RadioPage={membership_id:string;state:MusicState;sources:Record<string,Source>;can_dj:boolean;server_now_ms:number};
const integer=(x:unknown):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0;
const identifiers=["test_disco","test_retro","melodia_disco","radio_roks","retro_radio"];
const radioId=(v:string)=>identifiers.includes(v)||/^radio_[a-f0-9]{32}$/.test(v);
export function radioScope(snapshot:(Parameters<typeof localChatScope>[0]&{local_radio_revision?:unknown})|null):RadioScope|null{
  const scope=localChatScope(snapshot);
  return scope&&integer(snapshot?.local_radio_revision)?{...scope,radioRevision:snapshot.local_radio_revision}:null;
}
export const radioProof=localChatProof;
export function radioPage(raw:unknown,scope:RadioScope):RadioPage|null{
  if(!raw||typeof raw!=="object")return null;
  const p=raw as RadioPage,s=p.state;
  if(p.membership_id!==scope.membershipId||typeof p.can_dj!=="boolean"||!integer(p.server_now_ms)||!s||!integer(s.revision)||s.revision<scope.radioRevision||!radioId(s.source_id)||!["playing","paused","stopped"].includes(s.playback)||!integer(s.position_ms)||!integer(s.started_at_ms)||!p.sources||typeof p.sources!=="object"||Array.isArray(p.sources))return null;
  const entries=Object.entries(p.sources);
  if(entries.length>15||!Object.prototype.hasOwnProperty.call(p.sources,s.source_id))return null;
  if(!entries.every(([id,v])=>{
    if(!radioId(id)||!v||v.id!==id||typeof v.available!=="boolean")return false;
    if(id.startsWith("test_"))return v.mode==="recorded"&&integer(v.duration_ms)&&v.duration_ms>0&&v.url===undefined;
    if(v.mode!=="live_radio"||v.duration_ms!==null)return false;
    if(!v.available)return v.url===undefined;
    try{const u=new URL(v.url??"");return u.protocol==="https:"&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}
  }))return null;
  return p;
}

/** Exactly one output node per meeting. All source changes are scoped;
 * stale play promises can never update the new source's permission/error state. */
export class RadioOutput {
  private key="";
  private page:RadioPage|null=null;
  private url:string|undefined;
  private epoch=0;
  private playing=false;
  private allowed=false;
  private offset=0;
  private parked:{sourceKey:string;until:number}|null=null;
  constructor(private node:HTMLAudioElement,private recorded:(id:string)=>string,private release:(url:string)=>void,private blocked:()=>void,private now=()=>Date.now(),private streamError?:(code:number)=>void){}
  set(scopeKey:string|null,page:RadioPage|null,awaiting=false){
    const source=page?.sources[page.state.source_id];
    const key=scopeKey&&source?.available?JSON.stringify([scopeKey,source.id,source.mode,source.url]):"";
    if(this.parked){
      const parked=this.parked;
      if(scopeKey&&!page&&awaiting&&this.now()<parked.until)return;
      const sourceKey=source&&JSON.stringify([source.id,source.mode,source.url]);
      if(key&&page?.state.playback==="playing"&&sourceKey===parked.sourceKey&&this.now()<parked.until&&!this.node.error){
        this.parked=null;this.key=key;
      }else this.detach();
    }
    if(this.key!==key){this.detach();this.key=key;if(key&&source){this.url=source.mode==="recorded"?this.recorded(source.id):source.url;this.node.loop=source.mode==="recorded";if(this.url)this.node.src=this.url;}}
    if(page!==this.page&&page)this.offset=page.server_now_ms-this.now();
    this.page=page;
    this.sync(true);
  }
  /** A live public station may keep its paused decoder during a scoped UI
   * remount. No page, playback key or active play promise survives parking.
   * Only a freshly validated destination page can resume the exact station. */
  park(){
    const p=this.page,source=p?.sources[p.state.source_id];
    if(!this.key||!this.allowed||p?.state.playback!=="playing"||source?.mode!=="live_radio"||!source.available||!this.url||this.node.error){this.dispose();return;}
    this.pause();this.page=null;this.key="";
    this.parked={sourceKey:JSON.stringify([source.id,source.mode,source.url]),until:this.now()+15000};
  }
  enable(){this.allowed=true;if(this.key&&this.node.error)this.node.load();this.sync(true);}
  gain(value:number){this.node.volume=value;this.node.muted=value===0;}
  private pause(){this.epoch++;this.playing=false;this.node.pause();}
  private detach(){this.parked=null;this.pause();this.node.removeAttribute("src");this.node.load();if(this.url?.startsWith("blob:"))this.release(this.url);this.url=undefined;this.key="";}
  sync(force=false){
    if(this.parked){if(this.now()>=this.parked.until||this.node.error)this.detach();else if(!this.node.paused)this.pause();return;}
    const p=this.page,source=p?.sources[p.state.source_id];
    if(!this.key||!p||!source?.available||!this.allowed||p.state.playback!=="playing"){
      if(this.playing||!this.node.paused)this.pause();
      if(p?.state.playback==="stopped"&&source?.mode==="recorded"&&this.node.readyState>0)this.node.currentTime=0;
      return;
    }
    if(source.mode==="recorded"&&this.node.readyState>0){const desired=targetPosition(p.state,source,this.now()+this.offset);if(force||Math.abs(desired-this.node.currentTime)>0.45)this.node.currentTime=desired;}
    if(this.node.paused&&!this.playing){
      const epoch=this.epoch;this.playing=true;
      void this.node.play().then(()=>{if(epoch===this.epoch)this.playing=false;},(error:unknown)=>{if(epoch===this.epoch){this.playing=false;this.allowed=false;const code=this.node.error?.code??(error instanceof DOMException&&error.name==="NotSupportedError"?4:0);if(code&&this.streamError)this.streamError(code);else this.blocked();}});
    }
  }
  failed(){if(this.parked){this.detach();return;}if(this.key&&this.node.error){const code=this.node.error.code;this.pause();this.allowed=false;if(this.streamError)this.streamError(code);else this.blocked();}}
  dispose(){this.page=null;this.detach();}
}
