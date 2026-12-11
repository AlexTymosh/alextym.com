export type TrackLayout = 1 | 2;
export type MediaTrackRole = "voice" | "camera" | "music";
export type Peer = { track_layout_version?: TrackLayout; id: string; pair: string; offerer: boolean; muted: boolean; microphone: boolean; camera: boolean; video_format?:import("./video-policy").VideoFormat };
export type MediaState = { track_layout_max?: number; type: "media.state"; meeting_id: string; scope_revision: number; mode: "room" | "location"; joined: boolean; occupied: boolean; muted: boolean; mute_request?: string; peers: Peer[]; ice_servers: RTCIceServer[] };
export type Signal = { kind: "offer" | "answer"; sdp: string } | { kind: "ice"; candidate: string; sdpMid: string | null; sdpMLineIndex: number | null };
export type MediaFrame = MediaState | { type: "media.signal"; from: string; pair: string; signal: Signal } | { type: "media.error"; code: string } | { type: "media.disabled" };
export type Send = (frame: object) => boolean;
export type TrackKind = "audio" | "video";
/** Identity objects are issued by the local provider; never serialize them. */
export type MusicScope = Readonly<{meetingId:string;locationId:string}>;
export type MusicGrant = Readonly<{scope:MusicScope;publisher:string}>;
export type SelectedMusic = {peerId:string;pair:string;stream:MediaStream};
export type MediaView = { selectedMusic?:SelectedMusic; allowOriginalFallback?:boolean; restoring?:boolean; effect?:import("./effects").EffectMode; effectStatus?:"loading"|"active"|"error"; state: MediaState | null; local: MediaStream | null; remote: Record<string, MediaStream>; remoteMusic?: Record<string, MediaStream>; microphone: boolean; camera: boolean; speaking: boolean; status: string; connections: Record<string, string>; stats: { rttMs: number | null; loss: number; inboundKbps: number; txFps?:number|null; rxFps?:number|null; resolution?:string|null; effect?:import("./effects").EffectDiagnostics } };
export interface MediaProvider {
  transport(send: Send | null): void;
  receive(frame: MediaFrame): void;
  join(): void;
  leave(): void;
  toggle(kind: TrackKind, deviceId?: string): Promise<void>;
  setBackground(mode:import("./effects").EffectMode,file?:File):Promise<void>;
  useOriginalOnce?(deviceId?:string):Promise<void>;
  mode(mode: MediaState["mode"]): void;
  moderate(target: string, muted: boolean): void;
  musicScope?():MusicScope|null;
  sampleMusicQuality?():Promise<import("./music-quality").MusicQuality|null>;
  selectMusic?(scope:MusicScope,publisher:string|null):MusicGrant|null;
  publishMusic?(grant:MusicGrant,track:MediaStreamTrack):boolean;
  stopMusic?(grant:MusicGrant):void;
  dispose(): void;
}
export const emptyView = (): MediaView => ({state:null,local:null,remote:{},remoteMusic:{},microphone:false,camera:false,speaking:false,status:"",connections:{},stats:{rttMs:null,loss:0,inboundKbps:0}});
const id = /^[a-f0-9]{32}$/;
export function parseMedia(value: unknown, meetingId: string): MediaFrame | null {
  if (!value || typeof value !== "object") return null;
  const v = value as MediaFrame;
  if (v.type === "media.disabled") return v;
  if (v.type === "media.error" && typeof v.code === "string" && /^MEDIA_[A-Z_]{2,40}$/.test(v.code)) return v;
  if (v.type === "media.state" && (v.track_layout_max===undefined || Number.isSafeInteger(v.track_layout_max)&&v.track_layout_max>=1) && v.meeting_id === meetingId && Number.isSafeInteger(v.scope_revision) && v.scope_revision>=0 && v.mode==="location" && typeof v.joined === "boolean" && typeof v.occupied === "boolean" && typeof v.muted === "boolean" && (v.mute_request === undefined || (v.joined && v.muted && typeof v.mute_request === "string" && id.test(v.mute_request))) && Array.isArray(v.peers) && v.peers.length <= 9 && v.peers.every(p=>p && (p.track_layout_version===undefined || p.track_layout_version===1 || p.track_layout_version===2&&v.track_layout_max===2) && id.test(p.id) && id.test(p.pair) && typeof p.offerer === "boolean" && typeof p.muted === "boolean" && typeof p.microphone === "boolean" && typeof p.camera === "boolean" && (p.video_format===undefined || (p.camera && ["normal","chroma","fallback"].includes(p.video_format)))) && new Set(v.peers.map(p=>p.id)).size===v.peers.length && Array.isArray(v.ice_servers) && v.ice_servers.length <= 1 && v.ice_servers.every(s=>s && typeof s.urls === "string" && /^stuns?:[a-zA-Z0-9.-]+(?::[0-9]{1,5})?$/.test(s.urls))) return v;
  if (v.type === "media.signal" && id.test(v.from) && id.test(v.pair) && v.signal && typeof v.signal === "object") {
    const s=v.signal;
    if ((s.kind==="offer"||s.kind==="answer") && typeof s.sdp==="string" && s.sdp.length>0 && s.sdp.length<=24000) return v;
    if(s.kind==="ice" && typeof s.candidate==="string" && s.candidate.length>0 && s.candidate.length<=2048 && (s.sdpMid===null||typeof s.sdpMid==="string"&&s.sdpMid.length<=64) && (s.sdpMLineIndex===null||Number.isInteger(s.sdpMLineIndex)&&s.sdpMLineIndex>=0&&s.sdpMLineIndex<=16)) return v;
  }
  return null;
}

/** Only the exact advertised capability permits the extended join. */
export function mediaJoinFrame(state:MediaState,scopeProtocol:number){
  return {type:"media.join",scope_protocol:scopeProtocol,...(state.track_layout_max===2?{track_layout_version:2}:{})};
}
export function peerLayout(peer:Peer):TrackLayout {
  if(peer.track_layout_version===undefined||peer.track_layout_version===1)return 1;
  if(peer.track_layout_version===2)return 2;
  throw Error("Unknown media track layout");
}
export function layoutRoles(layout:TrackLayout):readonly MediaTrackRole[]{
  return layout===2?["voice","camera","music"]:["voice","camera"];
}
export function roleKind(role:MediaTrackRole):TrackKind{return role==="camera"?"video":"audio";}
/** Validate the SDP sections before allowing WebRTC to create receiver tracks. */
export function descriptionMids(sdp:string,layout:TrackLayout):string[]{
  const sections=sdp.split(/(?=^m=)/m).filter(section=>section.startsWith("m="));
  const roles=layoutRoles(layout);
  if(sections.length!==roles.length)throw Error("Unexpected media section count");
  const mids=sections.map((section,index)=>{
    const lines=section.split(/\r?\n/),fields=lines[0].slice(2).split(/ +/);
    const values=lines.filter(line=>line.startsWith("a=mid:")).map(line=>line.slice(6));
    if(fields.length<4||fields[0]!==roleKind(roles[index])||!/^\d{1,5}$/.test(fields[1])||Number(fields[1])<1||Number(fields[1])>65535||fields[2]!=="UDP/TLS/RTP/SAVPF"||values.length!==1||!/^[A-Za-z0-9_.~-]{1,64}$/.test(values[0])||lines.includes("a=inactive"))throw Error("Invalid media section");
    return values[0];
  });
  if(new Set(mids).size!==mids.length)throw Error("Duplicate media MID");
  return mids;
}
/** Bind semantic roles to actual transceiver identity and negotiated MID. */
export function bindTrackRoles(transceivers:readonly RTCRtpTransceiver[],layout:TrackLayout,mids?:readonly string[]):Map<RTCRtpTransceiver,MediaTrackRole>{
  const roles=layoutRoles(layout);
  if(transceivers.length!==roles.length||mids&&mids.length!==roles.length)throw Error("Unexpected transceiver count");
  const result=new Map<RTCRtpTransceiver,MediaTrackRole>();
  for(let i=0;i<roles.length;i++){
    const t=transceivers[i];
    if(result.has(t)||t.receiver.track.kind!==roleKind(roles[i])||mids&&(t.mid!==mids[i]||!mids[i]||mids.indexOf(mids[i])!==i))throw Error("Invalid transceiver mapping");
    result.set(t,roles[i]);
  }
  return result;
}

/** Stereo is requested on the music m-line only, leaving voice/video SDP intact. */
export function musicStereoDescription(desc:RTCSessionDescriptionInit,layout:TrackLayout):RTCSessionDescriptionInit {
  if(layout===1)return desc;
  const sdp=desc.sdp??"";
  descriptionMids(sdp,layout);
  const sections=sdp.split(/(?=^m=)/m),index=sections.findIndex(s=>s.startsWith("m="))+2;
  const section=sections[index];
  const opus=section.match(/^a=rtpmap:(\d+) opus\/48000\/2\r?$/mi);
  if(!opus)throw Error("Missing stereo-capable music codec");
  const payload=opus[1],fmtp=new RegExp(`^a=fmtp:${payload} ([^\\r\\n]*)`,"m");
  if(!fmtp.test(section))throw Error("Missing music codec parameters");
  sections[index]=section.replace(fmtp,(_line,params:string)=>`a=fmtp:${payload} ${params.split(";").map(p=>p.trim()).filter(p=>p&&!/^(stereo|sprop-stereo|maxaveragebitrate)=/i.test(p)).concat(["stereo=1","sprop-stereo=1","maxaveragebitrate=96000"]).join(";")}`);
  return {...desc,sdp:sections.join("")};
}
