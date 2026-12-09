/** Local, optional game feedback. No transport, media tracks or prediction. */
import type {BoardFrame} from "./board-model";
import {busGain,type AudioPreferences} from "../../media/preferences";

export type Cue="ready"|"gain"|"cut"|"loss"|"return"|"boost";
export function continuous(old:BoardFrame|null,next:BoardFrame|null):boolean {
  return !!old&&!!next&&old.phase==="running"&&next.phase==="running"&&old.epoch===next.epoch&&old.seat!==null&&old.seat===next.seat&&old.generation===next.generation&&old.projection.kind==="board"&&next.projection.kind==="board"&&!old.projection.board.finished&&!next.projection.board.finished&&old.projection.board.width===next.projection.board.width&&old.projection.board.height===next.projection.board.height&&old.projection.board.boats.length===next.projection.board.boats.length&&old.tick<=next.tick&&next.tick-old.tick<=6;
}
export function cueBetween(old:BoardFrame|null,next:BoardFrame|null):Cue|null {
  if(!continuous(old,next)||!old||!next||old.tick===next.tick||next.seat===null||old.projection.kind!=="board"||next.projection.kind!=="board")return null;
  const a=old.projection.board.boats[next.seat],b=next.projection.board.boats[next.seat];
  if(!a||!b||a.bot!==null||b.bot!==null)return null;
  if(a.status==="alive"&&b.deaths>a.deaths&&b.status!=="dnf")return "loss";
  if(a.status==="respawning"&&b.status==="alive"&&a.deaths===b.deaths)return "return";
  if(a.status!=="alive"||b.status!=="alive"||a.deaths!==b.deaths)return null;
  if(b.kills>a.kills)return "cut";
  if(b.area>a.area)return "gain";
  if(a.boost_ticks===0&&b.boost_ticks>0)return "boost";
  return null;
}
const tones:Record<Cue,readonly [number,number,number]>={ready:[440,660,.12],gain:[520,780,.20],cut:[760,340,.15],loss:[250,90,.26],return:[300,600,.22],boost:[180,380,.14]};
/** Original deterministic short sound cues. PCM, no recording or external asset. */
export function cueWave(cue:Cue):Blob {
  const [from,to,duration]=tones[cue],rate=16000,count=Math.round(rate*duration),buffer=new ArrayBuffer(44+count*2),v=new DataView(buffer);
  const str=(offset:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(offset+i,s.charCodeAt(i));};
  str(0,"RIFF");v.setUint32(4,36+count*2,true);str(8,"WAVE");str(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,"data");v.setUint32(40,count*2,true);
  for(let i=0;i<count;i++){const time=i/rate,t=i/count,phase=2*Math.PI*(from*time+(to-from)*time*time/(2*duration));const envelope=Math.min(1,t*18)*Math.pow(1-t,2);const sample=(Math.sin(phase)*.62+Math.sin(phase*2)*.16)*envelope;v.setInt16(44+i*2,Math.round(sample*32767),true);}
  return new Blob([buffer],{type:"audio/wav"});
}

type OutputNode=HTMLAudioElement&{setSinkId?:(id:string)=>Promise<void>};
/** One short cue at a time; no queue, no autoplay or old promise replay. */
export class CuePlayer {
  private enabled=false;private disposed=false;private ready=true;private gain=0;private sink="";private sinkVersion=0;private chain=Promise.resolve();private epoch=0;private url:string|null=null;private last=-Infinity;
  constructor(private node:OutputNode,private blocked:()=>void,private outputFailed:(failed:boolean)=>void,private create=(cue:Cue)=>URL.createObjectURL(cueWave(cue)),private release=(url:string)=>URL.revokeObjectURL(url),private now=()=>performance.now()){}
  configure(prefs:AudioPreferences|undefined){
    if(this.disposed)return;
    this.gain=prefs?Math.max(0,Math.min(.25,busGain(prefs,"game")*.25)):0;
    this.node.volume=this.gain;this.node.muted=this.gain===0;
    if(!this.gain)this.stop();
    const sink=prefs?.output??"";if(sink===this.sink)return;
    this.sink=sink;this.stop();this.ready=false;const version=++this.sinkVersion;
    // Serialize device changes: a stale setSinkId must not win over the latest one.
    this.chain=this.chain.then(async()=>{if(this.disposed||version!==this.sinkVersion)return;try{if(this.node.setSinkId)await this.node.setSinkId(sink);else if(sink)throw Error("Unsupported output");if(!this.disposed&&version===this.sinkVersion){this.ready=true;this.outputFailed(false);}}catch{if(!this.disposed&&version===this.sinkVersion){this.ready=false;this.outputFailed(true);}}});
  }
  setEnabled(value:boolean){this.enabled=value;if(!value)this.stop();}
  play(cue:Cue){
    if(this.disposed||!this.enabled||!this.ready||!this.gain||this.now()-this.last<180)return;
    this.stop();this.last=this.now();const epoch=this.epoch;
    try{this.url=this.create(cue);this.node.src=this.url;void this.node.play().catch(()=>{if(!this.disposed&&epoch===this.epoch){this.enabled=false;this.stop();this.blocked();}});}catch{this.enabled=false;this.stop();this.blocked();}
  }
  stop(){this.epoch++;this.node.pause();if(this.url){this.node.removeAttribute("src");this.node.load();this.release(this.url);this.url=null;}}
  dispose(){this.disposed=true;this.sinkVersion++;this.stop();}
}
export class GameFeedback {
  private previous:BoardFrame|null=null;
  constructor(private output:Pick<CuePlayer,"play"|"stop">){}
  observe(frame:BoardFrame|null,allowed:boolean){
    if(!allowed){this.clear();return;}
    if(!continuous(this.previous,frame)){this.output.stop();this.previous=frame;return;}
    const cue=cueBetween(this.previous,frame);this.previous=frame;if(cue)this.output.play(cue);
  }
  clear(){this.previous=null;this.output.stop();}
}
