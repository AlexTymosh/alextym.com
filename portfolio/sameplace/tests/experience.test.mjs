import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {test} from "node:test";
const require=createRequire(import.meta.url);
const ts=require(process.env.SAMEPLACE_TEST_TSC||"../../../frontend/node_modules/typescript");
const source=readFileSync(new URL("../frontend/src/experience/quality.ts",import.meta.url),"utf8");
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES5,module:ts.ModuleKind.ESNext}}).outputText;
const {nextQuality,initialQuality}=await import("data:text/javascript;base64,"+Buffer.from(compiled).toString("base64"));
const good={ui:60,rtt:100,tx:15,rx:15,lossDelta:0,connected:true};
const bad={...good,ui:15};
test("three consecutive bad samples trigger degraded state",()=>{let s=initialQuality;for(let i=0;i<2;i++){s=nextQuality(s,bad);assert.equal(s.mode,"normal");}assert.equal(nextQuality(s,bad).mode,"degraded");});
test("intermittent lag does not trigger resource saving",()=>{let s=initialQuality;for(let i=0;i<8;i++)s=nextQuality(nextQuality(s,bad),good);assert.equal(s.mode,"normal");});
test("five consecutive good samples clear the warning",()=>{let s={mode:"degraded",bad:3,good:0};for(let i=0;i<4;i++){s=nextQuality(s,good);assert.equal(s.mode,"degraded");}assert.equal(nextQuality(s,good).mode,"normal");});
test("missing and 15 FPS capped camera stats are not bad quality",()=>{assert.equal(nextQuality(initialQuality,good).bad,0);assert.equal(nextQuality(initialQuality,{...good,tx:null,rx:null,rtt:null}).bad,0);assert.equal(nextQuality({mode:"normal",bad:2,good:0},{...good,ui:null}).bad,0);});
test("network metrics are independent of UI FPS",()=>{assert.equal(nextQuality(initialQuality,{...good,rtt:600}).bad,1);assert.equal(nextQuality(initialQuality,{...good,rx:5}).bad,1);assert.equal(nextQuality(initialQuality,{...good,connected:false,rx:0,rtt:600}).bad,0);});

// Exercise the production trust boundary with the same ES5 target as the host.
const mediaSource=readFileSync(new URL("../frontend/src/experience/backdrop-media.ts",import.meta.url),"utf8");
const mediaCompiled=ts.transpileModule(mediaSource,{compilerOptions:{target:ts.ScriptTarget.ES5,module:ts.ModuleKind.ESNext}}).outputText;
const {checkMedia,readStoredAsset,validVideoMetadata,mediaObjectUrl,prepareBackdrop}=await import("data:text/javascript;base64,"+Buffer.from(mediaCompiled).toString("base64"));
const webm=()=>new Blob([Uint8Array.from([0x1a,0x45,0xdf,0xa3,0,0,0,0])],{type:"video/webm"});
const webp=()=>new Blob([Uint8Array.from([82,73,70,70,12,0,0,0,87,69,66,80,86,80,56,32,0,0,0,0])],{type:"image/webp"});
const mp4=()=>new Blob([Uint8Array.from([0,0,0,16,102,116,121,112,105,115,111,109,0,0,0,0])],{type:"video/mp4"});
const png=()=>new Blob([Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82])],{type:"image/png"});
const jpeg=()=>new Blob([Uint8Array.from([255,216,255,224])],{type:"image/jpeg"});

test("approved binary signatures match exact media MIME and normalize the Blob",async()=>{
  for(const blob of [webm(),mp4(),webp(),png(),jpeg()]){
    const result=await checkMedia(blob);
    assert.equal(result.blob.type,blob.type);assert.equal(result.blob.size,blob.size);
    assert.equal(result.kind,blob.type.startsWith("image/")?"image":"video");
    assert.notEqual(result.blob,blob);
  }
});
test("active documents, spoofed media MIME and mislabeled formats fail closed",async()=>{
  const html="<!doctype html><html><script>throw new Error('should never execute')</script></html>";
  const svg='<svg xmlns="http://www.w3.org/2000/svg"/>';
  for(const blob of [new Blob([html],{type:"text/html"}),new Blob([html],{type:"video/mp4"}),new Blob([svg],{type:"image/png"}),new Blob([webp()],{type:"video/webm"}),new Blob([mp4()],{type:"application/octet-stream"}),new Blob([],{type:"video/mp4"}),null,"https://example.com/a.mp4"]){
    await assert.rejects(checkMedia(blob));
  }
});
test("input and stored size limits and MP4 header bounds are enforced",async()=>{
  for(const blob of [new Blob([webm(),new Uint8Array(3*1024*1024)],{type:"video/webm"}),new Blob([png(),new Uint8Array(8*1024*1024)],{type:"image/png"}),new Blob([Uint8Array.from([0,0,1,0,102,116,121,112,0,0,0,0,0,0,0,0])],{type:"video/mp4"})]) await assert.rejects(checkMedia(blob));
  const larger=new Blob([webp(),new Uint8Array(1024*1024)],{type:"image/webp"});
  await checkMedia(larger);await assert.rejects(checkMedia(larger,true));
});
test("stored records revalidate identity key, type, bytes, kind and opacity",async()=>{
  const record={key:"uid:room:id",blob:webp(),kind:"image",opacity:70};
  const validated=await readStoredAsset(record,record.key);
  assert.equal(validated.opacity,70);assert.equal(validated.blob.type,"image/webp");
  for(const bad of [{...record,key:"other"},{...record,kind:"video"},{...record,opacity:-1},{...record,opacity:101},{...record,opacity:NaN},{...record,opacity:"50"},{...record,blob:new Blob(["<html>"],{type:"image/webp"})},{...record,blob:"blob:https://example.com/abc"},null]) await assert.rejects(readStoredAsset(bad,record.key));
});
test("video metadata has finite bounded duration and integer dimensions",()=>{
  assert.equal(validVideoMetadata(10,1280,720),true);
  for(const args of [[0,1,1],[Infinity,1,1],[NaN,1,1],[10.001,1,1],[1,1281,720],[1,1280,721],[1,0,720],[1,0.5,1]]) assert.equal(validVideoMetadata(...args),false);
});
test("only checked media can mint canonical same-origin URLs; rejection revokes the handle",async()=>{
  const origin="https://example.test", uuid="01234567-89ab-cdef-0123-456789abcdef", canonical=`blob:${origin}/${uuid}`;
  const realCreate=URL.createObjectURL,realRevoke=URL.revokeObjectURL,oldWindow=globalThis.window;
  const revoked=[];let minted=canonical,created=0;
  globalThis.window={location:{origin}};
  URL.createObjectURL=()=>{created++;return minted;};URL.revokeObjectURL=value=>revoked.push(value);
  try{
    assert.throws(()=>mediaObjectUrl({blob:webp(),kind:"image"}));assert.equal(created,0);
    const checked=await checkMedia(webp());const handle=mediaObjectUrl(checked);
    assert.equal(handle.url,canonical);handle.release();handle.release();assert.deepEqual(revoked,[canonical]);
    for(const invalid of ["javascript:alert(1)",`blob:https://other.test/${uuid}`,`${canonical}?x=1`,`${canonical}#fragment`,`${canonical}\"`,`${canonical}<`,"blob:null/"+uuid]){
      minted=invalid;assert.throws(()=>mediaObjectUrl(checked));assert.equal(revoked.at(-1),invalid);
    }
  }finally{URL.createObjectURL=realCreate;URL.revokeObjectURL=realRevoke;if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;}
});
test("invalid uploaded video is rejected before any DOM probing or URL allocation",async()=>{
  await assert.rejects(prepareBackdrop("room",new Blob(["<!doctype html>"],{type:"video/mp4"}),70),/signature/);
  await assert.rejects(prepareBackdrop("room",mp4(),Infinity),/opacity/);
});
test("video probe releases temporary object URLs on metadata success and decoder failure",async()=>{
  const origin="https://example.test", url=`blob:${origin}/01234567-89ab-cdef-0123-456789abcdef`;
  const original={window:globalThis.window,document:globalThis.document,create:URL.createObjectURL,revoke:URL.revokeObjectURL};
  let outcome="success",created=0,removed=0,reset=0;const revoked=[];
  globalThis.window={location:{origin}};
  URL.createObjectURL=()=>{created++;return url;};URL.revokeObjectURL=value=>revoked.push(value);
  globalThis.document={createElement(tag){
    assert.equal(tag,"video");
    return {duration:1,videoWidth:64,videoHeight:48,onloadedmetadata:null,onerror:null,
      removeAttribute(name){assert.equal(name,"src");removed++;},load(){reset++;},
      set src(value){assert.equal(value,url);queueMicrotask(()=>outcome==="success"?this.onloadedmetadata?.():this.onerror?.());}
    };
  }};
  try{
    const result=await prepareBackdrop("room",mp4(),60);assert.equal(result.kind,"video");
    outcome="failure";await assert.rejects(prepareBackdrop("room",mp4(),60),/video metadata/);
    assert.equal(created,2);assert.equal(removed,2);assert.equal(reset,2);assert.deepEqual(revoked,[url,url]);
  }finally{
    URL.createObjectURL=original.create;URL.revokeObjectURL=original.revoke;
    if(original.window===undefined)delete globalThis.window;else globalThis.window=original.window;
    if(original.document===undefined)delete globalThis.document;else globalThis.document=original.document;
  }
});

import "./foreground.test.mjs";
import "./video-effects-r03.test.mjs";
