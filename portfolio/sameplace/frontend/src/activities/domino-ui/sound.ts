/** Local procedural foley: bounded resonances and filtered noise, no network audio. */
export type DominoSound="tile"|"double"|"closed"|"shuffle"|"fish";
export function playDominoSound(context:AudioContext,kind:DominoSound,delaySeconds=0){
  if(context.state!=="running")return;
  const start=context.currentTime+Math.max(0,Math.min(1,delaySeconds));
  const knocks=kind==="shuffle"?Array.from({length:21},(_,i)=>i*.091+Math.sin(i*1.9)*.026):kind==="closed"?[0,.067]:kind==="double"?[0,.039]:kind==="fish"?[0,.13,.27]:[0];
  // One short noise buffer per event, reused by the impacts.
  const sampleRate=context.sampleRate,noise=context.createBuffer(1,Math.ceil(sampleRate*.095),sampleRate),samples=noise.getChannelData(0);
  let seed=1723;for(let i=0;i<samples.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;samples[i]=(seed/4294967296*2-1)*Math.exp(-i/(sampleRate*.012));}
  knocks.forEach((delay,i)=>{
    const time=start+Math.max(0,delay),osc=context.createOscillator(),gain=context.createGain(),source=context.createBufferSource(),filter=context.createBiquadFilter(),noiseGain=context.createGain();
    const pitch=kind==="fish"?220-i*38:kind==="closed"?330:kind==="double"?510:kind==="shuffle"?490+(i*137)%490:620;
    osc.type="sine";osc.frequency.setValueAtTime(pitch,time);osc.frequency.exponentialRampToValueAtTime(Math.max(75,pitch*.43),time+.065);
    const volume=kind==="shuffle"?.026:kind==="closed"?.10:.065;
    gain.gain.setValueAtTime(.0001,time);gain.gain.exponentialRampToValueAtTime(volume,time+.004);gain.gain.exponentialRampToValueAtTime(.0001,time+.09);
    source.buffer=noise;filter.type="bandpass";filter.frequency.value=kind==="closed"?1150:2200+(i*211)%800;filter.Q.value=.7;noiseGain.gain.value=volume*.95;
    osc.connect(gain).connect(context.destination);source.connect(filter).connect(noiseGain).connect(context.destination);
    osc.start(time);osc.stop(time+.10);source.start(time);source.stop(time+.095);
    osc.onended=()=>{osc.disconnect();gain.disconnect();};source.onended=()=>{source.disconnect();filter.disconnect();noiseGain.disconnect();};
  });
}
