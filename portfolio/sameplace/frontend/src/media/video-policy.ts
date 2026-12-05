export type RoomVideoPreference={mode:"inherit"|"remove"|"blur"|"original";fallback:"ask"|"original"|"off"};
export type RoomVideoPolicy=RoomVideoPreference&{gazebo:boolean};
export const defaultVideoPreference:RoomVideoPreference={mode:"inherit",fallback:"ask"};
export function captureEffect(policy:RoomVideoPolicy,scope:string):"none"|"blur"|"remove" {
 if(policy.mode==="remove")return "remove";
 if(policy.mode==="blur")return "blur";
 return policy.mode==="inherit"&&policy.gazebo&&(scope==="lounge"||!scope)?"remove":"none";
}
export type VideoFormat="normal"|"chroma"|"fallback";
// Track format is a presentation-only hint. Never infer it from clothing colors.
const formats=new WeakMap<MediaStream,VideoFormat>();
const listeners=new WeakMap<MediaStream,Set<()=>void>>();
export function videoFormat(stream:MediaStream):VideoFormat{return formats.get(stream)??"normal";}
export function markVideoFormat(stream:MediaStream,format:VideoFormat){if(videoFormat(stream)===format)return;formats.set(stream,format);listeners.get(stream)?.forEach(fn=>fn());}
export function subscribeVideoFormat(stream:MediaStream,fn:()=>void){let set=listeners.get(stream);if(!set){set=new Set();listeners.set(stream,set);}set.add(fn);return()=>{set.delete(fn);};}
// Bound both dimensions and pixel count, including portrait video from other clients.
export function chromaFrameSize(width:number,height:number):{width:number;height:number}{
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<2||height<2)throw new Error("Invalid video dimensions");
  const scale=Math.min(1,640/Math.max(width,height),Math.sqrt(230400/(width*height)));
  const even=(value:number)=>Math.max(2,Math.floor(value/2)*2);
  return {width:even(width*scale),height:even(height*scale)};
}
// Brightness-aware soft key and despill, applied only to explicitly keyed streams.
// Real green clothing remains a limitation of this transport.
export function removeGreen(pixels:Uint8ClampedArray){
  for(let i=0;i<pixels.length;i+=4){
    const r=pixels[i],g=pixels[i+1],b=pixels[i+2],base=Math.max(r,b),excess=g-base;
    const low=12+.08*g,high=48+.15*g;
    if(excess>low){
      const t=Math.max(0,Math.min(1,(excess-low)/(high-low)));
      pixels[i+3]=Math.round(pixels[i+3]*(1-t*t*(3-2*t)));
      if(pixels[i+3]>0)pixels[i+1]=Math.min(g,base+Math.max(6,low*(1-t)));
    }
  }
}
