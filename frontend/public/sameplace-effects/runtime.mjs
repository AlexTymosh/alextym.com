// Local-only segmentation. No camera frames or background files are uploaded.
import { FilesetResolver, ImageSegmenter } from "./vendor/vision_bundle.mjs";
import {foregroundMask,fillForegroundAlpha} from "./foreground.mjs";
import {frameSize,createMaskStabilizer,createRateController} from "./frame-processing.mjs";
const ROOT="/sameplace-effects/vendor/";
let files;
async function create(raw,mode,file,onFailure){
 let segmenter,bitmap,timer,frameRequest,output,disposed=false,pixels;
 let sourceWidth=0,sourceHeight=0,lastMediaTime=-1,lastStart=-Infinity;
 const stabilizer=createMaskStabilizer(),rate=createRateController();
 const video=document.createElement("video");video.muted=true;video.playsInline=true;
 const cancel=()=>{clearTimeout(timer);if(frameRequest!==undefined){video.cancelVideoFrameCallback?.(frameRequest);frameRequest=undefined;}};
 const dispose=()=>{if(disposed)return;disposed=true;cancel();output?.getTracks().forEach(t=>t.stop());video.pause();video.srcObject=null;segmenter?.close();bitmap?.close();};
 const canvas=document.createElement("canvas"),subject=document.createElement("canvas"),mask=document.createElement("canvas");
 const ctx=canvas.getContext("2d"),fg=subject.getContext("2d"),mc=mask.getContext("2d");
 try{
  if(!ctx||!fg||!mc||!canvas.captureStream)throw new Error("Unsupported browser");
  if(mode==="image"){bitmap=await createImageBitmap(file);if(bitmap.width*bitmap.height>16000000)throw new Error("Image too large");}
  video.srcObject=new MediaStream([raw]);await video.play();if(raw.readyState!=="live")throw new Error("Camera closed");
  files??=FilesetResolver.forVisionTasks(ROOT+"wasm");
  segmenter=await ImageSegmenter.createFromOptions(await files,{baseOptions:{modelAssetPath:ROOT+"selfie_segmenter_landscape.tflite",delegate:"CPU"},runningMode:"VIDEO",outputCategoryMask:false,outputConfidenceMasks:true});
  function render(now){
   if(raw.readyState!=="live")throw new Error("Camera unavailable");
   const sw=video.videoWidth,sh=video.videoHeight;
   if(!sw||!sh||video.readyState<2)return false;
   const resized=sw!==sourceWidth||sh!==sourceHeight;
   if(!resized&&(video.currentTime===lastMediaTime||now-lastStart<rate.interval()-1))return false;
   if(resized){
    const size=frameSize(sw,sh);canvas.width=subject.width=size.width;canvas.height=subject.height=size.height;
    sourceWidth=sw;sourceHeight=sh;stabilizer.reset();
   }
   const w=canvas.width,h=canvas.height,start=performance.now();lastStart=now;lastMediaTime=video.currentTime;
   segmenter.segmentForVideo(video,start,result=>{
    const person=foregroundMask(result.confidenceMasks,segmenter.getLabels());
    const values=stabilizer.apply(person.getAsFloat32Array(),person.width,person.height);
    if(!pixels||mask.width!==person.width||mask.height!==person.height){mask.width=person.width;mask.height=person.height;pixels=mc.createImageData(person.width,person.height);}
    fillForegroundAlpha(values,pixels.data);mc.putImageData(pixels,0,0);
    fg.globalCompositeOperation="source-over";fg.clearRect(0,0,w,h);fg.drawImage(video,0,0,w,h);fg.globalCompositeOperation="destination-in";fg.imageSmoothingEnabled=true;fg.drawImage(mask,0,0,w,h);fg.globalCompositeOperation="source-over";
    if(mode==="remove"){ctx.fillStyle="#00ff00";ctx.fillRect(0,0,w,h);}else if(mode==="blur"){
     // Expand uniformly around center; avoid distorted background at portrait aspect ratios.
     const blur=Math.max(6,Math.min(w,h)*.05),scale=1+blur*3/Math.min(w,h);ctx.filter=`blur(${blur}px)`;ctx.drawImage(video,(w-w*scale)/2,(h-h*scale)/2,w*scale,h*scale);ctx.filter="none";
    }else{const scale=Math.max(w/bitmap.width,h/bitmap.height);ctx.drawImage(bitmap,(w-bitmap.width*scale)/2,(h-bitmap.height*scale)/2,bitmap.width*scale,bitmap.height*scale);}
    ctx.drawImage(subject,0,0);
   });
   rate.record(performance.now()-start,start);return true;
  }
  // Never publish a raw frame while the effect initializes or fails.
  if(!render(performance.now()))throw new Error("Camera frame unavailable");
  output=canvas.captureStream(12);const track=output.getVideoTracks()[0];if(!track)throw new Error("No output track");
  function schedule(){
   if(disposed)return;
   // A watchdog also handles throttled video callbacks and older browsers.
   if(typeof video.requestVideoFrameCallback==="function")frameRequest=video.requestVideoFrameCallback(tick);
   timer=setTimeout(tick,Math.max(40,rate.interval()-(performance.now()-lastStart)));
  }
  function tick(){if(disposed)return;cancel();try{render(performance.now());schedule();}catch{dispose();onFailure();}}
  schedule();
  return {track,dispose,diagnostics:()=>({...rate.diagnostics(),width:canvas.width,height:canvas.height})};
 }catch(error){dispose();throw error;}
}
window.sameplaceEffectsV1={create};
