import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {frameSize,createMaskStabilizer,createRateController} from "../../../frontend/public/sameplace-effects/frame-processing.mjs";
import {fillForegroundAlpha} from "../../../frontend/public/sameplace-effects/foreground.mjs";
const req=createRequire(import.meta.url);
const ts=req(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
const dataUrl=s=>"data:text/javascript;base64,"+Buffer.from(s).toString("base64");
const policy=await import(dataUrl(ts.transpileModule(readFileSync(new URL("../frontend/src/media/video-policy.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2020}}).outputText));

test("portrait, landscape and square frames preserve proportions within the original pixel budget",()=>{
 for(const [w,h] of [[640,360],[360,640],[480,640],[640,480],[1920,1080],[1080,1920],[720,720],[270,360],[351,263]]){
  const a=frameSize(w,h),b=policy.chromaFrameSize(w,h);
  for(const s of [a,b]){assert.ok(s.width<=w&&s.height<=h);assert.ok(s.width<=640&&s.height<=640&&s.width*s.height<=230400);assert.ok(Math.abs(s.width/s.height-w/h)<.02,JSON.stringify({w,h,s}));}
 }
 assert.deepEqual(frameSize(640,360),{width:640,height:360});assert.deepEqual(frameSize(360,640),{width:360,height:640});assert.throws(()=>frameSize(0,640));
});
test("stable uncertain edge has less temporal variation; solid background clears immediately",()=>{
 const filter=createMaskStabilizer();let raw=0,smooth=0,previousRaw,previousSmooth;
 for(const value of [.46,.54,.46,.54,.46,.54,.46,.54]){const values=new Float32Array(9).fill(value),v=filter.apply(values,3,3)[4];if(previousRaw!==undefined){raw+=Math.abs(value-previousRaw);smooth+=Math.abs(v-previousSmooth);}previousRaw=value;previousSmooth=v;}
 assert.ok(smooth<raw*.5);assert.equal(filter.apply(new Float32Array(9),3,3)[4],0);
});
test("isolated foreground noise is rejected, connected thin features survive",()=>{
 const filter=createMaskStabilizer();const noise=new Float32Array(25);noise[12]=.95;assert.equal(filter.apply(noise,5,5)[12],0);
 filter.reset();noise[7]=.95;const result=filter.apply(noise,5,5);assert.ok(result[12]>.9&&result[7]>.9);assert.equal(result[0],0);
 const rgba=new Uint8ClampedArray(100);fillForegroundAlpha(result,rgba);assert.equal(rgba[51],255);
});
test("history resets on orientation change even when mask dimensions stay constant",()=>{
 const filter=createMaskStabilizer();filter.apply(new Float32Array(9).fill(.9),3,3);filter.reset();assert.ok(Math.abs(filter.apply(new Float32Array(9).fill(.3),3,3)[4]-.3)<.0001);
 assert.equal(filter.apply(new Float32Array(6).fill(.1),2,3).length,6);assert.throws(()=>filter.apply([NaN],1,1));
});
test("quality rate adapts under sustained load and recovers with hysteresis",()=>{
 const rate=createRateController();let time=0;for(let i=0;i<20;i++)rate.record(120,time+=160);assert.equal(rate.diagnostics().targetFps,6);
 for(let i=0;i<100;i++)rate.record(8,time+=100);assert.equal(rate.diagnostics().targetFps,12);assert.ok(rate.diagnostics().processingMs<10);
});
test("chroma decoding rejects compressed green and suppresses edge spill without altering skin",()=>{
 const pixels=new Uint8ClampedArray([0,255,0,255, 20,140,30,255, 200,145,110,255, 20,100,50,255, 10,45,11,255]);policy.removeGreen(pixels);
 assert.equal(pixels[3],0);assert.equal(pixels[7],0);assert.deepEqual(Array.from(pixels.slice(8,12)),[200,145,110,255]);assert.ok(pixels[15]>0&&pixels[15]<255);assert.ok(pixels[13]<100);assert.ok(pixels[19]<255);
});

// Exercise the actual sender runtime with deterministic camera/model/DOM doubles.
// This is not a claim of MediaPipe accuracy or physical device performance.
test("runtime preserves source aspect, resets on rotation, skips duplicate frames and fails closed",async()=>{
 const original={window:globalThis.window,document:globalThis.document,MediaStream:globalThis.MediaStream};
 const canvases=[],timers=new Map();let callback,serial=0,stopped=false,closed=false,segments=0,failure=0;
 const track={readyState:"live",stop(){stopped=true;this.readyState="ended";}};
 const raw={readyState:"live"};
 const video={videoWidth:270,videoHeight:360,readyState:4,currentTime:1,play:async()=>{},pause(){},requestVideoFrameCallback(fn){callback=fn;return ++serial;},cancelVideoFrameCallback(){callback=undefined;}};
 class Canvas {constructor(){this.width=300;this.height=150;this.draws=[];canvases.push(this);}getContext(){return {clearRect(){},fillRect(){},putImageData(){},createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),drawImage:(...args)=>this.draws.push(args)};}captureStream(){return {getTracks:()=>[track],getVideoTracks:()=>[track]};}}
 const vendor=dataUrl('export const FilesetResolver={forVisionTasks:async()=>({})};export const ImageSegmenter={createFromOptions:async()=>globalThis.__spR03Segmenter};');
 globalThis.__spR03Segmenter={getLabels:()=>["person"],segmentForVideo(_video,_time,fn){segments++;fn({confidenceMasks:[{width:3,height:3,getAsFloat32Array:()=>new Float32Array(9).fill(.9)}]});},close(){closed=true;}};
 const originalSet=globalThis.setTimeout,originalClear=globalThis.clearTimeout;
 try{
  globalThis.window={};globalThis.document={createElement:name=>name==="video"?video:new Canvas()};globalThis.MediaStream=class{};
  globalThis.setTimeout=fn=>{timers.set(++serial,fn);return serial;};globalThis.clearTimeout=id=>timers.delete(id);
  const location=new URL("../../../frontend/public/sameplace-effects/runtime.mjs",import.meta.url);
  const source=readFileSync(location,"utf8").replace('"./vendor/vision_bundle.mjs"',JSON.stringify(vendor)).replace('"./foreground.mjs"',JSON.stringify(new URL("foreground.mjs",location).href)).replace('"./frame-processing.mjs"',JSON.stringify(new URL("frame-processing.mjs",location).href));
  await import(dataUrl(source));const result=await window.sameplaceEffectsV1.create(raw,"remove",undefined,()=>failure++);
  assert.deepEqual([canvases[0].width,canvases[0].height],[270,360]);assert.deepEqual(canvases[1].draws[0].slice(1),[0,0,270,360]);
  callback();assert.equal(segments,1);video.videoWidth=640;video.videoHeight=360;video.currentTime=2;callback();assert.equal(segments,2);assert.deepEqual([canvases[0].width,canvases[0].height],[640,360]);assert.equal(result.diagnostics().width,640);
  raw.readyState="ended";callback();assert.equal(failure,1);assert.ok(stopped&&closed);assert.equal(timers.size,0);assert.equal(callback,undefined);result.dispose();
 }finally{globalThis.setTimeout=originalSet;globalThis.clearTimeout=originalClear;globalThis.window=original.window;globalThis.document=original.document;globalThis.MediaStream=original.MediaStream;delete globalThis.__spR03Segmenter;}
});
