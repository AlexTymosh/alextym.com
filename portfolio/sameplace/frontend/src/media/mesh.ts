import {acceptsMediaState,captureScope,MEDIA_SCOPE_PROTOCOL,prunePeers,readScopeFence,type ScopeFence} from "./scope-fence";
import { emptyView, mediaJoinFrame, peerLayout, layoutRoles, roleKind, descriptionMids, bindTrackRoles, musicStereoDescription, type MusicGrant, type MusicScope, type MediaTrackRole, type TrackLayout, type MediaProvider, type MediaView, type MediaFrame, type MediaState, type Peer, type Send, type Signal, type TrackKind } from "./types";

import { MusicQualitySampler,type MusicQuality,type QualityEndpoint } from "./music-quality";
import { processBackground,type EffectMode,type ProcessedVideo } from "./effects";
import {captureEffect,defaultVideoPreference,markVideoFormat,type RoomVideoPolicy,type VideoFormat} from "./video-policy";
type Background={mode:EffectMode;file?:File;fallback?:boolean};

type Link = { spec: Peer; pc: RTCPeerConnection; remote: MediaStream; music: MediaStream; layout: TrackLayout; roles: Map<RTCRtpTransceiver,MediaTrackRole>; mids: string[]|null; remoteReady: boolean; earlyTracks: RTCTrackEvent[]; queue: Promise<void>; candidates: RTCIceCandidateInit[]; negotiated: boolean; closed: boolean; bytes: number; timestamp: number; loss: number };

/** Fixed negotiated semantic transceivers avoid renegotiation when users toggle tracks.
 * A single server-assigned offerer per pair avoids glare. ICE can precede SDP.
 * No media stream, SDP or device metadata is sent to Firestore or analytics. */
export class MeshProvider implements MediaProvider {
  private send: Send | null = null;
  private devices:Partial<Record<TrackKind,string>>={};
  private background:Background={mode:"none"};
  private roomVideoPolicy:RoomVideoPolicy={...defaultVideoPreference,gazebo:false};
  configureRoomVideo(policy:RoomVideoPolicy,apply=false){this.roomVideoPolicy=policy;if(apply&&this.tracks.has("video")){const mode=captureEffect(policy,this.mediaScope);if(mode!=="none"||policy.mode==="original")void this.setBackground(mode);}}
  async useOriginalOnce(deviceId?:string){if(!this.view.allowOriginalFallback)return;await this.toggle("video",deviceId,{mode:"none",fallback:true});}
  private mediaScope="";
  private resumeTimer:ReturnType<typeof setTimeout>|undefined;
  private resumePlan:{meeting:string;scope:string;until:number;audio:boolean;video:boolean;devices:Partial<Record<TrackKind,string>>;background:Background}|null=null;
  private resumeJoin=false;
  private resumeRunning=false;
  private scopeFence:ScopeFence|null=null;
  private musicScopeToken:MusicScope|null=null;
  // Existing grants only: a room snapshot and its matching media.state arrive separately.
  private musicScopeGap:{timer:ReturnType<typeof setTimeout>;until:number}|null=null;
  private musicGrant:MusicGrant|null=null;
  private musicPair:string|null=null;
  private musicTrack:MediaStreamTrack|null=null;
  private musicSource:MediaStreamTrack|null=null;
  private musicEnded:(()=>void)|null=null;

  private readonly musicQuality = new MusicQualitySampler();
  /** Local diagnostic snapshot; caller chooses when to sample. No raw RTCStats escape. */
  async sampleMusicQuality():Promise<MusicQuality|null>{
    const grant=this.musicGrant;
    if(!grant||grant.scope!==this.musicScope()){this.musicQuality.reset();return null;}
    const endpoints:QualityEndpoint[]=[];
    const valid=()=>this.musicGrant===grant&&grant.scope===this.musicScope();
    for(const link of Array.from(this.links.values())){
      const active=()=>valid()&&!link.closed&&link.layout===2&&link.negotiated&&link.remoteReady&&this.links.get(link.spec.id)===link&&!!this.scopeFence?.peers.has(link.spec.id)&&link.pc.connectionState==="connected";
      if(!active())continue;
      const t=Array.from(link.roles.entries()).find(([,role])=>role==="music")?.[0];
      if(!t)continue;
      if(grant.publisher==="self"){
        const sender=t.sender,track=this.musicTrack;
        const current=()=>active()&&!!track&&track===this.musicTrack&&track.readyState==="live"&&sender.track===track;
        if(current())endpoints.push({direction:"outbound",identity:sender,read:()=>sender.getStats(),current});
      }else if(grant.publisher===link.spec.id&&this.musicPair===link.spec.pair){
        const receiver=t.receiver,track=receiver.track;
        const current=()=>active()&&this.musicPair===link.spec.pair&&receiver.track===track&&track.readyState==="live"&&track.enabled&&this.view.selectedMusic?.stream===link.music&&link.music.getTracks().includes(track);
        if(current())endpoints.push({direction:"inbound",identity:receiver,read:()=>receiver.getStats(),current});
      }
    }
    return this.musicQuality.sample(grant,endpoints,valid);
  }

  /** A controller must obtain this only after current authoritative selection.
   * The token is stable through same-location snapshot updates, never reconnects. */
  musicScope():MusicScope|null {
    const state=this.view.state,fence=this.scopeFence;
    if(this.ended||!state?.joined||state.occupied||state.track_layout_max!==2||!fence)return null;
    if(!acceptsMediaState(fence,state)){
      // No new token, grant or track may be created during this bounded gap.
      const gap=this.musicScopeGap,token=this.musicScopeToken;
      return gap&&performance.now()<gap.until&&token&&this.musicGrant?.scope===token&&token.meetingId===fence.meetingId&&token.locationId===fence.locationId?token:null;
    }
    if(!this.musicScopeToken)this.musicScopeToken=Object.freeze({meetingId:fence.meetingId,locationId:fence.locationId});
    return this.musicScopeToken;
  }
  private clearMusicScopeGap(){if(this.musicScopeGap)clearTimeout(this.musicScopeGap.timer);this.musicScopeGap=null;}
  private beginMusicScopeGap(){
    if(this.musicScopeGap)return; // Repeated snapshots cannot extend the deadline.
    const until=performance.now()+1000;
    const timer=setTimeout(()=>{this.revokeMusicScope();this.emit();},1000);
    this.musicScopeGap={timer,until};
  }
  /** One selected source. "self" is a local publisher, otherwise a peer ID.
   * M04 supplies the server-authorized source/epoch; there is no auto-selection. */
  selectMusic(scope:MusicScope,publisher:string|null):MusicGrant|null {
    if(!scope||!this.view.state||!acceptsMediaState(this.scopeFence,this.view.state)||scope!==this.musicScope())return null;
    if(publisher===null){this.clearMusic();this.emit();return null;}
    const link=publisher==="self"?null:this.links.get(publisher);
    this.clearMusic();
    if(publisher!=="self"&&(!link||link.closed||link.layout!==2||!this.scopeFence?.peers.has(publisher)||["failed","disconnected","closed"].includes(link.pc.connectionState))){this.emit();return null;}
    this.musicPair=link?.spec.pair??null;
    this.musicGrant=Object.freeze({scope,publisher});
    this.refreshMusicOutput();this.emit();return this.musicGrant;
  }
  /** Borrow the caller's source; own a clone so revocation is synchronous.
   * True means accepted locally, not that RTP or remote playback is confirmed. */
  publishMusic(grant:MusicGrant,track:MediaStreamTrack):boolean {
    if(grant!==this.musicGrant||grant.publisher!=="self"||grant.scope!==this.musicScope()||track.kind!=="audio"||track.readyState!=="live"||Array.from(this.tracks.values()).includes(track))return false;
    // A grant accepts only one source; a new song requires a fresh selection.
    if(this.musicSource)return this.musicSource===track&&this.musicTrack?.readyState==="live";
    if(!this.view.state||!acceptsMediaState(this.scopeFence,this.view.state))return false;
    let clone:MediaStreamTrack;try{clone=track.clone();}catch{return false;}
    this.clearMusicTrack();
    this.musicSource=track;this.musicTrack=clone;
    this.musicEnded=()=>{if(this.musicSource===track&&this.musicGrant===grant)this.stopMusic(grant);};
    track.addEventListener("ended",this.musicEnded);
    this.queueMusic();return true;
  }
  stopMusic(grant:MusicGrant){if(grant===this.musicGrant){this.clearMusic();this.emit();}}
  private clearMusicTrack(){
    if(this.musicSource&&this.musicEnded)this.musicSource.removeEventListener("ended",this.musicEnded);
    this.musicEnded=null;this.musicSource=null;
    // A delayed replaceTrack cannot send an old live clone into another scope.
    this.musicTrack?.stop();this.musicTrack=null;
  }
  private clearMusic(){
    this.clearMusicScopeGap();
    this.musicQuality.reset();
    this.musicGrant=null;this.musicPair=null;this.clearMusicTrack();
    this.refreshMusicOutput();this.queueMusic();
  }
  private revokeMusicScope(){this.musicScopeToken=null;this.clearMusic();}
  private refreshMusicOutput(){
    this.view.selectedMusic=undefined;
    for(const link of Array.from(this.links.values())){
      const selected=!link.closed&&link.layout===2&&this.musicGrant?.publisher===link.spec.id&&this.musicGrant.scope===this.musicScopeToken&&this.musicPair===link.spec.pair&&!!this.scopeFence?.peers.has(link.spec.id)&&!["failed","disconnected","closed"].includes(link.pc.connectionState);
      for(const track of link.music.getTracks())track.enabled=selected;
      if(selected&&link.music.getTracks().length)this.view.selectedMusic={peerId:link.spec.id,pair:link.spec.pair,stream:link.music};
    }
  }
  private reconcileMusic(){
    const grant=this.musicGrant;
    if(grant&&grant.publisher!=="self"){
      const link=this.links.get(grant.publisher);
      if(!link||link.closed||link.spec.pair!==this.musicPair||link.layout!==2){this.clearMusic();return;}
    }
    this.refreshMusicOutput();
  }
  private queueMusic(){for(const link of Array.from(this.links.values()))if(link.layout===2&&!link.closed)this.enqueue(link,()=>this.attachMusic(link));}
  private async attachMusic(link:Link){
    if(link.closed||link.layout!==2||this.links.get(link.spec.id)!==link)return;
    const sender=Array.from(link.roles.entries()).find(([,role])=>role==="music")?.[0].sender;
    if(!sender)return; // answerer has not yet received a validated offer
    const track=this.musicGrant?.publisher==="self"&&this.musicGrant.scope===this.musicScopeToken&&this.view.state?.joined&&this.view.state.track_layout_max===2&&this.scopeFence?.peers.has(link.spec.id)&&!["failed","disconnected","closed"].includes(link.pc.connectionState)&&this.musicTrack?.readyState==="live"?this.musicTrack:null;
    // Retain an attached track only; do not attach to a new sender until the matching state.
    if(track&&this.musicScopeGap&&sender.track!==track)return;
    try{if(sender.track!==track)await sender.replaceTrack(track);}
    catch(error){if(track&&track===this.musicTrack){this.clearMusic();this.emit();}throw error;}
    if(link.closed||!track||track!==this.musicTrack)return;
    const params=sender.getParameters();
    if(params.encodings.length&&params.encodings[0].maxBitrate!==96000){params.encodings[0].maxBitrate=96000;await sender.setParameters(params).catch(()=>undefined);}
  }
  /** Called synchronously for every authoritative room snapshot, before UI.
   * Missing/malformed authorization means no allowed remote peers. */
  applyRoomScope(value:unknown,meetingId:string,revision:number){
    const next=readScopeFence(value,meetingId,revision);
    if(this.scopeFence?.meetingId===meetingId&&revision<this.scopeFence.revision)return;
    const previous=this.scopeFence,state=this.view.state;
    const changed=!next||previous?.meetingId!==next.meetingId||previous?.locationId!==next.locationId;
    const samePeers=!!next&&!!previous&&next.peers.size===previous.peers.size&&Array.from(next.peers).every(id=>previous.peers.has(id));
    const existing=!!this.musicScopeToken&&this.musicGrant?.scope===this.musicScopeToken;
    const canBridge=!changed&&samePeers&&existing&&!!state&&state.joined&&!state.occupied&&state.track_layout_max===2&&
      (acceptsMediaState(previous,state)||!!this.musicScopeGap&&performance.now()<this.musicScopeGap.until);
    this.scopeFence=next;
    if(changed||!samePeers)this.revokeMusicScope();
    else if(state&&!acceptsMediaState(next,state)&&existing){
      if(canBridge)this.beginMusicScopeGap();else this.revokeMusicScope();
    }
    const scope=captureScope(next),allowed=next?.peers??new Set<string>();
    if(this.resumeRunning&&this.resumePlan&&this.resumePlan.scope!==scope){
      this.generation++;this.pending.clear();this.stop("audio");this.stop("video");this.clearResume();
    }
    const enteringLounge=this.mediaScope!==scope&&scope==="lounge";
    this.mediaScope=scope;
    prunePeers(this.links,allowed,(id,link)=>{this.close(link);delete this.view.remote[id];if(this.view.remoteMusic)delete this.view.remoteMusic[id];delete this.view.connections[id];});
    if(this.view.state)this.view.state={...this.view.state,peers:this.view.state.peers.filter(p=>allowed.has(p.id))};
    this.reconcileMusic();
    if(enteringLounge&&this.tracks.has("video")){const effect=captureEffect(this.roomVideoPolicy,scope);if(effect!=="none"&&this.view.effect!==effect)void this.setBackground(effect);}
    // Wait for the media.state matching this exact room revision before joining
    // or restoring capture. Normal intra-root moves keep local tracks intact.
    this.emit();
  }
  private clearResume(){if(this.resumeTimer)clearTimeout(this.resumeTimer);this.resumeTimer=undefined;this.resumePlan=null;this.resumeJoin=false;this.resumeRunning=false;this.view.restoring=false;}
  private maybeResume(){
    const plan=this.resumePlan,state=this.view.state;
    if(!plan||!state||!acceptsMediaState(this.scopeFence,state))return;
    if(plan.meeting!==state.meeting_id||Date.now()>plan.until||state.occupied){this.clearResume();return;}
    this.view.restoring=true;
    if(plan.scope!==this.mediaScope)return;
    if(state.joined){void this.restoreMedia();return;}
    if(!this.resumeJoin){this.resumeJoin=true;if(!this.transmit(mediaJoinFrame(state,MEDIA_SCOPE_PROTOCOL))){this.clearResume();this.error("MEDIA_UNAVAILABLE");}}
  }
  private async restoreMedia(){
    const plan=this.resumePlan;
    if(!plan||this.resumeRunning||!this.view.state?.joined||plan.scope!==this.mediaScope)return;
    this.resumeRunning=true;const generation=this.generation;
    try{
      if(plan.audio&&!this.view.state.muted&&!this.tracks.has("audio"))await this.toggle("audio",plan.devices.audio,undefined,plan.scope);
      if(generation!==this.generation||this.resumePlan!==plan||plan.scope!==this.mediaScope)return;
      if(plan.video&&!this.tracks.has("video"))await this.toggle("video",plan.devices.video,plan.background,plan.scope);
    }finally{if(generation===this.generation&&this.resumePlan===plan){this.clearResume();this.emit();}}
  }
  private view = emptyView();
  private links = new Map<string,Link>();
  private tracks = new Map<TrackKind,MediaStreamTrack>();
  private effect:ProcessedVideo|null=null;
  private effectEpoch=0;
  private audioEpoch=0;
  private lastMuteRequest:string|null=null;
  private pending = new Set<TrackKind>();
  private generation=0;
  private ended=false;
  private timer: ReturnType<typeof setInterval> | null=null;
  private sampling=false;
  constructor(private publish:(view:MediaView)=>void) {}
  private emit() {if(!this.ended)this.publish({...this.view,remote:{...this.view.remote},remoteMusic:{...this.view.remoteMusic},connections:{...this.view.connections}});}
  private error(code:string) {this.view.status=code;this.emit();}
  transport(send:Send|null){
    if(this.send===send)return;
    const state=this.view.state;
    if(!send&&state?.joined&&!this.resumePlan){
      this.resumePlan={meeting:state.meeting_id,scope:this.mediaScope,until:Date.now()+300000,audio:this.tracks.has("audio"),video:this.tracks.has("video"),devices:{...this.devices},background:{...this.background}};
      this.resumeTimer=setTimeout(()=>{this.clearResume();this.emit();},300000);
    }
    this.send=null;this.resumeJoin=false;this.resumeRunning=false;this.scopeFence=null;this.mediaScope="";
    this.reset();this.send=send;if(send)this.emit();
  }
  private transmit(frame:object):boolean {return !!this.send?.(frame);}
  join(){if(!this.view.state||!acceptsMediaState(this.scopeFence,this.view.state)||this.view.state.occupied)return;this.clearResume();this.view.status="";if(!this.transmit(mediaJoinFrame(this.view.state,MEDIA_SCOPE_PROTOCOL)))this.error("MEDIA_UNAVAILABLE");}
  leave(){this.clearResume();this.transmit({type:"media.leave"});const state=this.view.state;this.reset();if(state){this.view.state={...state,joined:false,peers:[]};this.emit();}}
  mode(mode:MediaState["mode"]){this.transmit({type:"media.mode",mode});}
  moderate(target:string,muted:boolean){if(muted)this.transmit({type:"media.mute",target,muted:true});}
  private reset(){this.revokeMusicScope();this.lastMuteRequest=null;this.audioEpoch++;this.background={mode:"none"};this.devices={};this.clearEffect();this.generation++;this.pending.clear();for(const track of Array.from(this.tracks.values()))track.stop();this.tracks.clear();for(const link of Array.from(this.links.values()))this.close(link);this.links.clear();if(this.timer)clearInterval(this.timer);this.timer=null;this.view=emptyView();this.emit();}
  dispose(){this.clearResume();this.ended=true;this.send=null;this.reset();}
  private close(link:Link){if(link.closed)return;link.closed=true;link.pc.ontrack=null;link.pc.onicecandidate=null;link.pc.onconnectionstatechange=null;const tracks=new Set([...link.remote.getTracks(),...link.music.getTracks(),...link.earlyTracks.map(event=>event.track),...link.pc.getTransceivers().map(t=>t.receiver.track)]);link.earlyTracks=[];link.pc.close();tracks.forEach(track=>track.stop());}
  private stop(kind:TrackKind){if(this.resumePlan){if(kind==="audio")this.resumePlan.audio=false;else this.resumePlan.video=false;}delete this.devices[kind];if(kind==="video"){this.background={mode:"none"};this.clearEffect();}const track=this.tracks.get(kind);if(track){this.tracks.delete(kind);track.stop();}this.refreshLocal();for(const link of Array.from(this.links.values()))this.enqueue(link,()=>this.attach(link));}
  private refreshLocal(){const safe=Array.from(this.tracks.entries()).flatMap(([kind,track])=>kind!=="video"?[track]:this.effect?[this.effect.track]:this.view.effectStatus==="loading"?[]:[track]);this.view.local=safe.length?new MediaStream(safe):null;this.view.microphone=this.tracks.has("audio");this.view.camera=safe.some(track=>track.kind==="video");const format:VideoFormat=this.view.camera?(this.view.effect==="remove"&&this.effect?"chroma":this.background.fallback?"fallback":"normal"):"normal";if(this.view.local)markVideoFormat(this.view.local,format);this.transmit({type:"media.tracks",microphone:this.view.microphone,camera:this.view.camera,...(format!=="normal"?{video_format:format}:{})});this.emit();}
  private clearEffect(){this.effectEpoch++;this.effect?.dispose();this.effect=null;this.view.effect="none";this.view.effectStatus=undefined;this.view.allowOriginalFallback=false;}
  async setBackground(mode:EffectMode,file?:File){
    const raw=this.tracks.get("video");if(!raw||this.ended||this.view.effectStatus==="loading")return;
    this.background={mode,file};this.view.allowOriginalFallback=false;
    if(mode==="none"){this.clearEffect();this.refreshLocal();for(const link of Array.from(this.links.values()))this.enqueue(link,()=>this.attach(link));return;}
    const epoch=++this.effectEpoch;this.view.effectStatus="loading";this.refreshLocal();for(const link of Array.from(this.links.values()))this.enqueue(link,()=>this.attach(link));
    let candidate:ProcessedVideo|undefined;const failed=()=>{if((epoch!==this.effectEpoch&&(!candidate||this.effect!==candidate))||this.ended)return;if(mode==="remove"&&this.roomVideoPolicy.fallback==="original"&&this.tracks.get("video")===raw){this.clearEffect();this.background={mode:"none",fallback:true};this.refreshLocal();for(const link of Array.from(this.links.values()))this.enqueue(link,()=>this.attach(link));this.error("MEDIA_EFFECT_FAILED");return;}this.stop("video");this.view.effectStatus="error";this.view.allowOriginalFallback=mode==="remove"&&this.roomVideoPolicy.fallback==="ask";this.error("MEDIA_EFFECT_FAILED");};
    try{
      const next=await processBackground(raw,mode,file,failed);candidate=next;
      if(epoch!==this.effectEpoch||this.ended||this.tracks.get("video")!==raw){next.dispose();return;}
      this.effect?.dispose();this.effect=next;this.view.effect=mode;this.view.effectStatus="active";this.view.status="";this.refreshLocal();for(const link of Array.from(this.links.values()))this.enqueue(link,()=>this.attach(link));
    }catch{failed();}
  }
  async toggle(kind:TrackKind,deviceId?:string,restoreBackground?:Background,restoreScope?:string){
    if(!this.view.state?.joined||this.pending.has(kind)||(kind==="audio"&&this.view.state.muted))return;
    if(this.tracks.has(kind)){this.stop(kind);return;}
    const generation=this.generation,audioEpoch=this.audioEpoch;this.pending.add(kind);
    try{
      if(!navigator.mediaDevices?.getUserMedia||typeof RTCPeerConnection==="undefined")throw new Error("unsupported");
      const selected=deviceId?{deviceId:{exact:deviceId}}:{};
      const stream=await navigator.mediaDevices.getUserMedia(kind==="audio"?{audio:{...selected,echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false}:{audio:false,video:{...selected,width:{ideal:640,max:640},height:{ideal:360,max:360},frameRate:{ideal:15,max:15}}});
      if(this.ended||generation!==this.generation||(kind==="audio"&&audioEpoch!==this.audioEpoch)||!this.view.state?.joined||(restoreScope!==undefined&&restoreScope!==this.mediaScope)||(kind==="audio"&&this.view.state.muted)){stream.getTracks().forEach(track=>track.stop());return;}
      const track=stream.getTracks().find(t=>t.kind===kind);if(!track){stream.getTracks().forEach(t=>t.stop());throw new Error("missing track");}
      stream.getTracks().filter(t=>t!==track).forEach(t=>t.stop());
      this.tracks.set(kind,track);this.devices[kind]=deviceId??"";track.onended=()=>{if(this.tracks.get(kind)===track)this.stop(kind);};this.view.status="";
      // No local preview or outbound raw camera frame before the saved effect is ready.
      const desired:Background=restoreBackground??{mode:captureEffect(this.roomVideoPolicy,this.mediaScope)};
      if(kind==="video"&&desired.mode!=="none")await this.setBackground(desired.mode,desired.file);
      else{if(kind==="video"){this.background=desired;this.view.allowOriginalFallback=false;}this.refreshLocal();for(const link of Array.from(this.links.values()))this.enqueue(link,()=>this.attach(link));}
    }catch{if(generation===this.generation&&!this.ended)this.error("MEDIA_DEVICE_UNAVAILABLE");}
    finally{if(generation===this.generation)this.pending.delete(kind);}
  }
  receive(frame:MediaFrame){if(this.ended||!this.send)return;if(frame.type==="media.disabled"){this.clearResume();this.reset();return;}if(frame.type==="media.error"){if(this.resumePlan&&!this.view.state?.joined)this.clearResume();this.error(frame.code);return;}if(frame.type==="media.state"){
      if(!acceptsMediaState(this.scopeFence,frame))return;
      const hadMusicGap=!!this.musicScopeGap;
      if(this.musicScopeGap&&performance.now()>=this.musicScopeGap.until)this.revokeMusicScope();else this.clearMusicScopeGap();
      if(this.view.state&&this.view.state.meeting_id!==frame.meeting_id){this.clearResume();this.reset();}
      if(this.resumePlan&&(this.resumePlan.meeting!==frame.meeting_id||Date.now()>this.resumePlan.until||frame.occupied))this.clearResume();
      if(!frame.joined&&this.view.state?.joined){this.clearResume();this.reset();}this.view.state=frame;
      if(!frame.joined||frame.occupied||frame.track_layout_max!==2)this.revokeMusicScope();
      if(this.resumePlan)this.view.restoring=true;
      if(frame.joined&&frame.mute_request){
        if(this.lastMuteRequest!==frame.mute_request){
          this.lastMuteRequest=frame.mute_request;
          // Cancel even a pending device acquisition or automatic restoration.
          this.audioEpoch++;
          this.stop("audio");
        }
        this.transmit({type:"media.mute_ack",request_id:frame.mute_request});
      }else if(frame.muted&&this.tracks.has("audio"))this.stop("audio");
      const allowed=new Map(frame.peers.map(p=>[p.id,p]));
      for(const [id,link] of Array.from(this.links.entries())){const spec=allowed.get(id);if(!frame.joined||!spec||spec.pair!==link.spec.pair){if(spec&&spec.pair!==link.spec.pair&&link.layout===2&&this.musicGrant?.publisher==="self")this.clearMusic();this.close(link);this.links.delete(id);delete this.view.remote[id];if(this.view.remoteMusic)delete this.view.remoteMusic[id];delete this.view.connections[id];}else if(peerLayout(spec)!==link.layout){this.failLayout(link);}else if(!link.closed){link.spec=spec;markVideoFormat(link.remote,spec.video_format??"normal");}}
      if(frame.joined){for(const spec of frame.peers)if(!this.links.has(spec.id)){try{this.add(spec,frame.ice_servers);}catch{this.error("MEDIA_UNAVAILABLE");}}if(!this.timer)this.timer=setInterval(()=>void this.sample(),1500);}
      else if(this.timer){clearInterval(this.timer);this.timer=null;}
      this.reconcileMusic();if(hadMusicGap&&this.musicGrant)this.queueMusic();this.maybeResume();this.emit();return;
    }
    const link=this.links.get(frame.from);if(!this.scopeFence?.peers.has(frame.from)||!link||link.spec.pair!==frame.pair)return;this.enqueue(link,()=>this.signal(link,frame.signal));
  }
  private enqueue(link:Link,work:()=>Promise<void>){link.queue=link.queue.then(async()=>{if(!link.closed)await work();}).catch(()=>{if(!link.closed)this.error("MEDIA_CONNECTION_FAILED");});}
  private relay(link:Link,signal:Signal){if(!link.closed&&!this.transmit({type:"media.signal",target:link.spec.id,pair:link.spec.pair,signal}))this.error("MEDIA_UNAVAILABLE");}
  private add(spec:Peer,iceServers:RTCIceServer[]){
    const pc=new RTCPeerConnection({iceServers,iceTransportPolicy:"all"});
    const link:Link={spec,pc,remote:new MediaStream(),music:new MediaStream(),layout:peerLayout(spec),roles:new Map(),mids:null,remoteReady:false,earlyTracks:[],queue:Promise.resolve(),candidates:[],negotiated:false,closed:false,bytes:0,timestamp:0,loss:0};
    markVideoFormat(link.remote,spec.video_format??"normal");
    this.links.set(spec.id,link);this.view.connections[spec.id]="connecting";
    pc.onicecandidate=event=>{const c=event.candidate;if(c?.candidate)this.relay(link,{kind:"ice",candidate:c.candidate,sdpMid:c.sdpMid,sdpMLineIndex:c.sdpMLineIndex});};
    pc.onconnectionstatechange=()=>{if(link.closed)return;this.view.connections[spec.id]=pc.connectionState;if(pc.connectionState==="failed")this.view.status="MEDIA_CONNECTION_FAILED";if(link.layout===2&&["disconnected","failed","closed"].includes(pc.connectionState)&&(this.musicGrant?.publisher==="self"||this.musicGrant?.publisher===link.spec.id))this.clearMusic();this.emit();};
    pc.ontrack=event=>{if(link.closed)return;if(!link.remoteReady){if(link.earlyTracks.length>=3){this.failLayout(link);return;}link.earlyTracks.push(event);return;}this.routeTrack(link,event);};
    if(spec.offerer){for(const role of layoutRoles(link.layout))pc.addTransceiver(roleKind(role),{direction:"sendrecv"});this.enqueue(link,async()=>{
      try{link.roles=bindTrackRoles(pc.getTransceivers(),link.layout);}catch{this.failLayout(link);return;}
      await this.attach(link);if(link.closed)return;const offer=await pc.createOffer();if(link.closed)return;try{await pc.setLocalDescription(musicStereoDescription(offer,link.layout));}catch{this.failLayout(link);return;}if(link.closed)return;
      try{link.mids=descriptionMids(pc.localDescription?.sdp??"",link.layout);link.roles=bindTrackRoles(pc.getTransceivers(),link.layout,link.mids);}catch{this.failLayout(link);return;}
      if(pc.localDescription?.sdp)this.relay(link,{kind:"offer",sdp:pc.localDescription.sdp});
    });}
  }
  private failLayout(link:Link){
    if(link.closed)return;this.close(link);delete this.view.remote[link.spec.id];if(this.view.remoteMusic)delete this.view.remoteMusic[link.spec.id];this.view.connections[link.spec.id]="failed";this.reconcileMusic();this.error("MEDIA_CONNECTION_FAILED");
  }
  private routeTrack(link:Link,event:RTCTrackEvent){
    const role=link.roles.get(event.transceiver);
    if(!role||event.track!==event.transceiver.receiver.track||event.track.kind!==roleKind(role)){this.failLayout(link);return;}
    const stream=role==="music"?link.music:link.remote;
    if(!stream.getTracks().includes(event.track))stream.addTrack(event.track);
    if(role==="music"){if(!this.view.remoteMusic)this.view.remoteMusic={};this.view.remoteMusic[link.spec.id]=stream;this.refreshMusicOutput();}
    else this.view.remote[link.spec.id]=stream;
    this.emit();
  }
  private async attach(link:Link){for(const transceiver of link.pc.getTransceivers()){
    const role=link.roles.get(transceiver);if(!role){if(link.pc.getTransceivers().length)this.failLayout(link);return;}if(link.closed)return;
    if(role==="music"){await this.attachMusic(link);continue;}
    const kind=roleKind(role);const track=kind==="video"?(this.effect?.track??(this.view.effectStatus==="loading"?null:this.tracks.get(kind)??null)):(this.tracks.get(kind)??null);
    if(kind==="audio"||kind==="video"){try{await transceiver.sender.replaceTrack(track);}catch(error){if(!link.closed&&kind==="video"&&(this.effect||this.view.effectStatus==="loading")){this.stop("video");this.view.effectStatus="error";this.error("MEDIA_EFFECT_FAILED");}throw error;}}
    if(kind==="video"&&track){const params=transceiver.sender.getParameters();if(params.encodings.length){params.encodings[0].maxBitrate=300000;params.encodings[0].maxFramerate=15;await transceiver.sender.setParameters(params).catch(()=>undefined);}}
  }}
  private async signal(link:Link,signal:Signal){const pc=link.pc;
    if(signal.kind==="ice"){const candidate={candidate:signal.candidate,sdpMid:signal.sdpMid,sdpMLineIndex:signal.sdpMLineIndex};if(!pc.remoteDescription){if(link.candidates.length<96)link.candidates.push(candidate);return;}await pc.addIceCandidate(candidate);return;}
    if(link.negotiated||signal.kind==="offer"&&link.spec.offerer||signal.kind==="answer"&&!link.spec.offerer)return;
    let mids:string[];
    try{mids=descriptionMids(signal.sdp,link.layout);if(link.mids&&link.mids.join("|")!==mids.join("|"))throw Error("Changed media MID");}catch{this.failLayout(link);return;}
    try{await pc.setRemoteDescription({type:signal.kind,sdp:signal.sdp});}catch{this.failLayout(link);return;}if(link.closed)return;
    try{link.roles=bindTrackRoles(pc.getTransceivers(),link.layout,mids);link.mids=mids;}catch{this.failLayout(link);return;}
    link.remoteReady=true;for(const event of link.earlyTracks.splice(0)){if(link.closed)return;this.routeTrack(link,event);}if(link.closed)return;
    for(const candidate of link.candidates.splice(0)){if(link.closed)return;await pc.addIceCandidate(candidate);}
    if(signal.kind==="offer"){for(const transceiver of pc.getTransceivers())transceiver.direction="sendrecv";await this.attach(link);if(link.closed)return;const answer=await pc.createAnswer();if(link.closed)return;try{await pc.setLocalDescription(musicStereoDescription(answer,link.layout));}catch{this.failLayout(link);return;}if(link.closed)return;try{if(descriptionMids(pc.localDescription?.sdp??"",link.layout).join("|")!==mids.join("|"))throw Error("Changed answer MID");}catch{this.failLayout(link);return;}if(pc.localDescription?.sdp)this.relay(link,{kind:"answer",sdp:pc.localDescription.sdp});}link.negotiated=true;await this.attachMusic(link);
  }
  private async sample(){if(this.sampling||!this.view.state?.joined)return;this.sampling=true;const generation=this.generation;let speaking=false,rtt:number|null=null,loss=0,kbps=0;const tx:number[]=[],rx:number[]=[];let resolution:string|null=null;
    try{for(const link of Array.from(this.links.values())){if(link.closed)continue;const report: RTCStatsReport=await link.pc.getStats();if(link.closed)continue;let bytes=0,stamp=0,packets=0;report.forEach(stat=>{if((stat.kind==="video"||stat.mediaType==="video")&&["inbound-rtp","outbound-rtp"].includes(stat.type)){if(Number.isFinite(stat.framesPerSecond))(stat.type==="inbound-rtp"?rx:tx).push(Number(stat.framesPerSecond));if(stat.type==="inbound-rtp"&&Number.isFinite(stat.frameWidth)&&Number.isFinite(stat.frameHeight))resolution=`${stat.frameWidth}x${stat.frameHeight}`;}if(stat.type==="inbound-rtp"){bytes+=Number(stat.bytesReceived)||0;stamp=Math.max(stamp,Number(stat.timestamp)||0);packets+=Math.max(0,Number(stat.packetsLost)||0);if(link.layout===1&&!link.spec.muted&&stat.kind==="audio"&&Number(stat.audioLevel)>0.025)speaking=true;}if(link.layout===1&&stat.type==="media-source"&&stat.kind==="audio"&&Number(stat.audioLevel)>0.025)speaking=true;if(stat.type==="candidate-pair"&&stat.state==="succeeded"&&stat.nominated&&Number.isFinite(stat.currentRoundTripTime))rtt=Math.round(1000*stat.currentRoundTripTime);});if(link.layout===2&&link.remoteReady){const voice=Array.from(link.roles.entries()).find(([,role])=>role==="voice")?.[0];if(voice){const incoming=await voice.receiver.getStats(),outgoing=await voice.sender.getStats();if(!link.closed){incoming.forEach(stat=>{if(!link.spec.muted&&stat.type==="inbound-rtp"&&Number(stat.audioLevel)>0.025)speaking=true;});outgoing.forEach(stat=>{if(voice.sender.track&&stat.type==="media-source"&&Number(stat.audioLevel)>0.025)speaking=true;});}}}if(link.closed)continue;if(link.timestamp&&stamp>link.timestamp)kbps+=Math.max(0,(bytes-link.bytes)*8/(stamp-link.timestamp));link.bytes=bytes;link.timestamp=stamp;link.loss=packets;loss+=packets;}if(generation===this.generation&&!this.ended){this.view.speaking=speaking;this.view.stats={rttMs:rtt,loss,inboundKbps:Math.round(kbps),txFps:tx.length?Math.round(tx.reduce((a,b)=>a+b,0)/tx.length):null,rxFps:rx.length?Math.round(rx.reduce((a,b)=>a+b,0)/rx.length):null,resolution,effect:this.effect?.diagnostics?.()};this.emit();}}catch{/* Diagnostics cannot break conversation. */}finally{this.sampling=false;}
  }
}
