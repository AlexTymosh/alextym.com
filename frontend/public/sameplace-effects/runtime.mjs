// Local-only segmentation. No camera frames or background files are uploaded.
import { FilesetResolver, ImageSegmenter } from "./vendor/vision_bundle.mjs";
import {foregroundMask,fillForegroundAlpha} from "./foreground.mjs";
const ROOT="/sameplace-effects/vendor/";
let files;
async function create(raw,mode,file,onFailure){
 let segmenter,bitmap,timer,output,disposed=false;
 const video=document.createElement("video");video.muted=true;video.playsInline=true;
 const dispose=()=>{if(disposed)return;disposed=true;clearTimeout(timer);output?.getTracks().forEach(t=>t.stop());video.pause();video.srcObject=null;segmenter?.close();bitmap?.close();};
 const canvas=document.createElement("canvas"),subject=document.createElement("canvas"),mask=document.createElement("canvas");
 canvas.width=subject.width=640;canvas.height=subject.height=360;
 const ctx=canvas.getContext("2d"),fg=subject.getContext("2d"),mc=mask.getContext("2d");
 try{
  if(!ctx||!fg||!mc||!canvas.captureStream)throw new Error("Unsupported browser");
  if(mode==="image"){bitmap=await createImageBitmap(file);if(bitmap.width*bitmap.height>16000000)throw new Error("Image too large");}
  video.srcObject=new MediaStream([raw]);await video.play();if(raw.readyState!=="live")throw new Error("Camera closed");
  files??=FilesetResolver.forVisionTasks(ROOT+"wasm");
  segmenter=await ImageSegmenter.createFromOptions(await files,{baseOptions:{modelAssetPath:ROOT+"selfie_segmenter_landscape.tflite",delegate:"CPU"},runningMode:"VIDEO",outputCategoryMask:false,outputConfidenceMasks:true});
  function render(){
   if(raw.readyState!=="live"||!video.videoWidth)throw new Error("Camera unavailable");
   segmenter.segmentForVideo(video,performance.now(),result=>{
    const person=foregroundMask(result.confidenceMasks,segmenter.getLabels());
    const values=person.getAsFloat32Array();
    if(mask.width!==person.width||mask.height!==person.height){mask.width=person.width;mask.height=person.height;}
    const pixels=mc.createImageData(person.width,person.height);
    fillForegroundAlpha(values,pixels.data);mc.putImageData(pixels,0,0);
    fg.globalCompositeOperation="source-over";fg.clearRect(0,0,640,360);fg.drawImage(video,0,0,640,360);fg.globalCompositeOperation="destination-in";fg.drawImage(mask,0,0,640,360);fg.globalCompositeOperation="source-over";
    if(mode==="remove"){ctx.fillStyle="#00ff00";ctx.fillRect(0,0,640,360);}else if(mode==="blur"){ctx.filter="blur(18px)";ctx.drawImage(video,-24,-24,688,408);ctx.filter="none";}else{const scale=Math.max(640/bitmap.width,360/bitmap.height);ctx.drawImage(bitmap,(640-bitmap.width*scale)/2,(360-bitmap.height*scale)/2,bitmap.width*scale,bitmap.height*scale);}
    ctx.drawImage(subject,0,0);
   });
  }
  render();output=canvas.captureStream(12);const track=output.getVideoTracks()[0];if(!track)throw new Error("No output track");
  function tick(){if(disposed)return;try{render();timer=setTimeout(tick,84);}catch{dispose();onFailure();}}timer=setTimeout(tick,84);
  return {track,dispose};
 }catch(error){dispose();throw error;}
}
window.sameplaceEffectsV1={create};
