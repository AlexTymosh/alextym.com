export type EffectMode="none"|"blur"|"image"|"remove";
export type EffectDiagnostics={processingMs:number;effectFps:number;targetFps:number;width:number;height:number};
export type ProcessedVideo={track:MediaStreamTrack;dispose:()=>void;diagnostics?:()=>EffectDiagnostics};
type Runtime={create:(raw:MediaStreamTrack,mode:Exclude<EffectMode,"none">,file:File|undefined,onFailure:()=>void)=>Promise<ProcessedVideo>};
type Host=Window&{sameplaceEffectsV1?:Runtime};
let loading:Promise<Runtime>|undefined;
function runtime():Promise<Runtime>{
 const host=window as Host;if(host.sameplaceEffectsV1)return Promise.resolve(host.sameplaceEffectsV1);
 if(!loading){loading=new Promise<Runtime>((resolve,reject)=>{
  const script=document.createElement("script");script.type="module";script.src="/sameplace-effects/runtime.mjs";
  const timer=setTimeout(()=>{script.remove();reject(new Error("Effect runtime timeout"));},20000);
  script.onload=()=>{clearTimeout(timer);if(host.sameplaceEffectsV1)resolve(host.sameplaceEffectsV1);else reject(new Error("Effect runtime missing"));};
  script.onerror=()=>{clearTimeout(timer);script.remove();reject(new Error("Effect runtime unavailable"));};document.head.appendChild(script);
 }).catch(error=>{loading=undefined;throw error;});}return loading;
}
export async function processBackground(raw:MediaStreamTrack,mode:Exclude<EffectMode,"none">,file:File|undefined,onFailure:()=>void){
 if(mode==="image"&&(!file||!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>8*1024*1024))throw new Error("Invalid background");
 const engine=await runtime();return engine.create(raw,mode,file,onFailure);
}
