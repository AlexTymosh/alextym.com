/** Read-only signal tap. It never owns, stops, mutes or replaces a music track. */
export type MeterInput={context:AudioContext;track:MediaStreamTrack};
export type StereoLevel=readonly [number,number];
export function signalLevel(samples:Float32Array):number{
 if(!samples.length)return 0;let power=0;
 for(let i=0;i<samples.length;i++){const sample=samples[i];if(!Number.isFinite(sample))return 0;power+=sample*sample;}
 const rms=Math.sqrt(power/samples.length);return rms>0?Math.round(Math.min(1,Math.max(0,(20*Math.log10(rms)+60)/60))*100):0;
}
export class MusicMeter {
 private input:MeterInput|null=null;private source:MediaStreamAudioSourceNode|null=null;private split:ChannelSplitterNode|null=null;private sink:GainNode|null=null;private analysers:AnalyserNode[]=[];private buffers:Float32Array<ArrayBuffer>[]=[];
 private detach(){this.source?.disconnect();this.split?.disconnect();for(const a of this.analysers)a.disconnect();this.sink?.disconnect();this.input=null;this.source=null;this.split=null;this.sink=null;this.analysers=[];this.buffers=[];}
 sample(input:MeterInput|null):StereoLevel|null{
  if(!input||input.context.state!=="running"||input.track.kind!=="audio"||input.track.readyState!=="live"||!input.track.enabled){this.detach();return null;}
  try{
   if(this.input?.context!==input.context||this.input?.track!==input.track){this.detach();const context=input.context;
    this.source=context.createMediaStreamSource(new MediaStream([input.track]));this.split=context.createChannelSplitter(2);this.sink=context.createGain();this.sink.gain.value=0;
    this.source.connect(this.split);for(let channel=0;channel<2;channel++){const analyser=context.createAnalyser();analyser.fftSize=1024;this.analysers.push(analyser);this.buffers.push(new Float32Array(analyser.fftSize));this.split.connect(analyser,channel,0);analyser.connect(this.sink);}this.sink.connect(context.destination);this.input=input;
   }
   if(input.track.muted)return [0,0];
   const read=(i:number)=>{this.analysers[i].getFloatTimeDomainData(this.buffers[i]);return signalLevel(this.buffers[i]);};return [read(0),read(1)];
  }catch{this.detach();return null;}
 }
 close(){this.detach();}
}
