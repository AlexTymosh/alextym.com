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
// Soft chroma key, bounded to the green-dominant range; the sender already masks the real background.
export function removeGreen(pixels:Uint8ClampedArray){for(let i=0;i<pixels.length;i+=4){const r=pixels[i],g=pixels[i+1],b=pixels[i+2],excess=g-Math.max(r,b);if(g>60&&excess>35){const alpha=Math.max(0,Math.min(1,1-(excess-35)/95));pixels[i+3]=Math.round(alpha*255);if(alpha>0)pixels[i+1]=Math.min(g,Math.max(r,b)+35);}}}
