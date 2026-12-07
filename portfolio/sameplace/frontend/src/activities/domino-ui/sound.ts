/** Optional local audio, generated in memory; no downloads, timers or room audio routing. */
export type DominoSound="tile"|"shuffle"|"fish";
export function playDominoSound(context:AudioContext,kind:DominoSound){
  if(context.state!=="running")return;
  const start=context.currentTime;
  const knocks=kind==="shuffle"?[0,.055,.13,.19,.27]:kind==="fish"?[0,.13,.27]:[0];
  for(let i=0;i<knocks.length;i++){const delay=knocks[i];
    const time=start+delay,osc=context.createOscillator(),gain=context.createGain();
    osc.type="triangle";osc.frequency.setValueAtTime(kind==="fish"?220-i*38:720-i*48,time);osc.frequency.exponentialRampToValueAtTime(90,time+.065);
    gain.gain.setValueAtTime(.0001,time);gain.gain.exponentialRampToValueAtTime(.07,time+.005);gain.gain.exponentialRampToValueAtTime(.0001,time+.095);
    osc.connect(gain).connect(context.destination);osc.start(time);osc.stop(time+.1);osc.onended=()=>{osc.disconnect();gain.disconnect();};
  }
}
