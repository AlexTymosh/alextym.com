import type {Graph} from "./shared-playback";
/** A file is decoded by the browser, not read into a network payload. Local
 * volume is downstream of the outgoing stereo stream. No direct speaker path. */
export class LocalAudio implements Graph {
 private node:HTMLAudioElement;private monitor:HTMLAudioElement;private source:MediaElementAudioSourceNode;private gate:GainNode;private destination:MediaStreamAudioDestinationNode;private url:string|null=null;private closed=false;private serial=0;private output="";
 readonly track:MediaStreamTrack;
 constructor(context:AudioContext,ended:()=>void,failed:()=>void){
  this.node=document.createElement("audio");this.node.preload="auto";this.monitor=document.createElement("audio");this.monitor.preload="none";this.monitor.muted=true;
  this.source=context.createMediaElementSource(this.node);this.gate=context.createGain();this.gate.gain.value=0;this.destination=context.createMediaStreamDestination();this.destination.channelCount=2;this.source.connect(this.gate).connect(this.destination);this.track=this.destination.stream.getAudioTracks()[0];this.monitor.srcObject=this.destination.stream;
  this.node.onended=()=>{if(!this.closed)ended();};this.node.onerror=()=>{if(!this.closed)failed();};
 }
 async prepare(file:File,positionMs:number,signal:AbortSignal){
  if(this.closed||signal.aborted)throw Error("MUSIC_AUDIO_CLOSED");this.url=URL.createObjectURL(file);
  await new Promise<void>((resolve,reject)=>{const cleanup=()=>{this.node.removeEventListener("loadedmetadata",ok);this.node.removeEventListener("error",bad);signal.removeEventListener("abort",bad);};const ok=()=>{cleanup();resolve();};const bad=()=>{cleanup();reject(Error("MUSIC_FILE_UNAVAILABLE"));};this.node.addEventListener("loadedmetadata",ok,{once:true});this.node.addEventListener("error",bad,{once:true});signal.addEventListener("abort",bad,{once:true});this.node.src=this.url!;this.node.load();});
  if(this.closed||signal.aborted||!Number.isFinite(this.node.duration)||this.node.duration<=0||positionMs>=this.node.duration*1000)throw Error("MUSIC_FILE_UNAVAILABLE");
  this.node.currentTime=positionMs/1000;await this.node.play();if(this.closed||signal.aborted){this.node.pause();throw Error("MUSIC_AUDIO_CLOSED");}this.node.pause();this.node.currentTime=positionMs/1000;
 }
 async play(positionMs:number){if(this.closed)throw Error("MUSIC_AUDIO_CLOSED");const serial=++this.serial;this.node.currentTime=Math.min(Math.max(0,this.node.duration-0.01),positionMs/1000);this.gate.gain.value=0;await this.node.play();if(this.closed||serial!==this.serial){this.node.pause();return;}this.gate.gain.value=1;void this.monitor.play().catch(()=>undefined);}
 gain(value:number,output:string){if(this.closed)return;this.monitor.volume=Math.max(0,Math.min(1,value));this.monitor.muted=value===0;if(this.output!==output){this.output=output;const node=this.monitor as HTMLAudioElement&{setSinkId?:(id:string)=>Promise<void>};if(node.setSinkId)void node.setSinkId(output).catch(()=>undefined);}}
 silence(){this.serial++;this.gate.gain.value=0;this.node.pause();this.monitor.pause();}
 close(){if(this.closed)return;this.closed=true;this.silence();this.node.onended=null;this.node.onerror=null;this.node.removeAttribute("src");this.node.load();this.monitor.srcObject=null;this.track.stop();this.source.disconnect();this.gate.disconnect();if(this.url)URL.revokeObjectURL(this.url);this.url=null;}
}
