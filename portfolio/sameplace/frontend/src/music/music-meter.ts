/** Read-only signal tap. It never owns, stops, mutes or replaces a music track. */
export type MeterInput={context:AudioContext;track:MediaStreamTrack};
export type StereoLevel=readonly [number,number];
export function signalLevel(samples:Float32Array):number{
 if(!samples.length)return 0;let power=0;
 for(let i=0;i<samples.length;i++){const sample=samples[i];if(!Number.isFinite(sample))return 0;power+=sample*sample;}
 const rms=Math.sqrt(power/samples.length);return rms>0?Math.round(Math.min(1,Math.max(0,(20*Math.log10(rms)+60)/60))*100):0;
}
/** Log-frequency bins derived from actual analyser dB values, never random values. */
export function spectrumBands(left:Float32Array,right:Float32Array,sampleRate:number,fftSize:number):number[]{
 const upper=Math.min(16000,sampleRate/2),low=40,bands=18;
 if(upper<=low||fftSize<=0)return Array.from({length:bands},()=>0);
 return Array.from({length:bands},(_,i)=>{const start=low*Math.pow(upper/low,i/bands),end=low*Math.pow(upper/low,(i+1)/bands),first=Math.max(1,Math.floor(start*fftSize/sampleRate)),last=Math.min(left.length,right.length,Math.max(first+1,Math.ceil(end*fftSize/sampleRate)));let peak=-100;for(let n=first;n<last;n++){const l=left[n],r=right[n];if(Number.isFinite(l))peak=Math.max(peak,l);if(Number.isFinite(r))peak=Math.max(peak,r);}return Math.round(Math.max(0,Math.min(100,(peak+80)/60*100)));});
}
export class MusicMeter {
 private frequencies:Float32Array<ArrayBuffer>[]=[];
 private input:MeterInput|null=null;private source:MediaStreamAudioSourceNode|null=null;private split:ChannelSplitterNode|null=null;private sink:GainNode|null=null;private analysers:AnalyserNode[]=[];private buffers:Float32Array<ArrayBuffer>[]=[];
 private detach(){this.source?.disconnect();this.split?.disconnect();for(const a of this.analysers)a.disconnect();this.sink?.disconnect();this.input=null;this.source=null;this.split=null;this.sink=null;this.analysers=[];this.buffers=[];this.frequencies=[];}
 sample(input:MeterInput|null):StereoLevel|null{
  if(!input||input.context.state!=="running"||input.track.kind!=="audio"||input.track.readyState!=="live"||!input.track.enabled){this.detach();return null;}
  try{
   if(this.input?.context!==input.context||this.input?.track!==input.track){this.detach();const context=input.context;
    this.source=context.createMediaStreamSource(new MediaStream([input.track]));this.split=context.createChannelSplitter(2);this.sink=context.createGain();this.sink.gain.value=0;
    this.source.connect(this.split);for(let channel=0;channel<2;channel++){const analyser=context.createAnalyser();analyser.fftSize=1024;this.analysers.push(analyser);this.buffers.push(new Float32Array(analyser.fftSize));this.frequencies.push(new Float32Array(analyser.frequencyBinCount));this.split.connect(analyser,channel,0);analyser.connect(this.sink);}this.sink.connect(context.destination);this.input=input;
   }
   if(input.track.muted)return [0,0];
   const read=(i:number)=>{this.analysers[i].getFloatTimeDomainData(this.buffers[i]);return signalLevel(this.buffers[i]);};return [read(0),read(1)];
  }catch{this.detach();return null;}
 }
 spectrum(input:MeterInput|null):number[]|null{
  if(!input||!this.sample(input))return null;
  if(input.track.muted)return Array.from({length:18},()=>0);
  try{for(let i=0;i<2;i++)this.analysers[i].getFloatFrequencyData(this.frequencies[i]);return spectrumBands(this.frequencies[0],this.frequencies[1],input.context.sampleRate,this.analysers[0].fftSize);}catch{return null;}
 }
 close(){this.detach();}
}
