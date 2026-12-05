#!/usr/bin/env node
// Actual Canvas capture and rotation smoke; deterministic model double, no network.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const requireHost=createRequire(new URL("../../../frontend/package.json",import.meta.url));
const {chromium}=requireHost("@playwright/test");
const root=new URL("../../../frontend/public/sameplace-effects/",import.meta.url);
const read=name=>readFileSync(new URL(name,root),"utf8");
const data=s=>"data:text/javascript;base64,"+Buffer.from(s).toString("base64");
const mock="export const FilesetResolver={forVisionTasks:async()=>({})};export const ImageSegmenter={createFromOptions:async()=>({getLabels:()=>[\"person\"],segmentForVideo(video,time,callback){const values=new Float32Array(81);for(let y=2;y<7;y++)for(let x=2;x<7;x++)values[y*9+x]=1;callback({confidenceMasks:[{width:9,height:9,getAsFloat32Array:()=>values}]});},close(){}})};";
const runtime=read("runtime.mjs").replace('"./vendor/vision_bundle.mjs"',JSON.stringify(data(mock))).replace('"./foreground.mjs"',JSON.stringify(data(read("foreground.mjs")))).replace('"./frame-processing.mjs"',JSON.stringify(data(read("frame-processing.mjs"))));
const browser=await chromium.launch({headless:true,args:["--autoplay-policy=no-user-gesture-required"]});
try{
 const page=await browser.newPage();
 await page.setContent("<html><body></body></html>");
 await page.evaluate(async url=>{await import(url);},data(runtime));
 const result=await page.evaluate(async()=>{
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const canvas=document.createElement('canvas');canvas.width=270;canvas.height=360;document.body.append(canvas);
  const ctx=canvas.getContext('2d');function draw(){ctx.fillStyle='#b9b5ad';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#a45b3b';ctx.beginPath();ctx.arc(canvas.width/2,canvas.height/2,40,0,Math.PI*2);ctx.fill();}draw();const source=canvas.captureStream(15);const interval=setInterval(draw,66);
  const track=source.getVideoTracks()[0];let failures=0;
  const output=await window.sameplaceEffectsV1.create(track,'remove',undefined,()=>failures++);
  const video=document.createElement('video');video.muted=true;video.playsInline=true;document.body.append(video);video.srcObject=new MediaStream([output.track]);await video.play();
  async function measure(w,h){for(let i=0;i<50;i++){if(video.videoWidth===w&&video.videoHeight===h)break;await wait(100);}const c=document.createElement('canvas');c.width=video.videoWidth;c.height=video.videoHeight;const x=c.getContext('2d');x.drawImage(video,0,0);const data=x.getImageData(0,0,c.width,c.height).data;let minX=c.width,minY=c.height,maxX=0,maxY=0;for(let y=0;y<c.height;y++)for(let a=0;a<c.width;a++){const i=(y*c.width+a)*4;if(data[i]>120&&data[i+1]<130&&data[i]-data[i+1]>35){minX=Math.min(minX,a);maxX=Math.max(maxX,a);minY=Math.min(minY,y);maxY=Math.max(maxY,y)}}return {width:c.width,height:c.height,circle:[maxX-minX+1,maxY-minY+1],corner:Array.from(data.slice(0,3)),diagnostics:output.diagnostics()};}
  const portrait=await measure(270,360);canvas.width=640;canvas.height=360;draw();const landscape=await measure(640,360);output.dispose();clearInterval(interval);track.stop();return {portrait,landscape,failures,ended:output.track.readyState};
 });
 assert.deepEqual([result.portrait.width,result.portrait.height],[270,360]);
 assert.deepEqual([result.landscape.width,result.landscape.height],[640,360]);
 for(const item of [result.portrait,result.landscape]){
  assert.ok(item.circle[0]>=77&&item.circle[0]<=83&&Math.abs(item.circle[0]-item.circle[1])<=3);
  assert.ok(item.corner[1]>200&&item.corner[0]<30&&item.corner[2]<30);
 }
 assert.equal(result.failures,0);assert.equal(result.ended,"ended");
 console.log("Canvas orientation smoke: PASS",JSON.stringify(result));
}finally{await browser.close();}
