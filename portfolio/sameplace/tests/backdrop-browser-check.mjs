// Optional real-browser smoke test; uses the host's existing Playwright installation.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(new URL("../../../frontend/package.json",import.meta.url));
const ts=require("typescript");
const {chromium}=require("@playwright/test");
const media=ts.transpileModule(readFileSync(new URL("../frontend/src/experience/backdrop-media.ts",import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES5,module:ts.ModuleKind.ESNext}}).outputText;
// Original synthetic 64x48, one-second solid-color clips; no external content.
const fixtures={"/demo.webm":Buffer.from("GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAK0EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggKe7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNEiYhAj0AAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WImGq6U8RUTXScgQAitZyDdW5kiIEAhoVWX1ZQOYOBASPjg4QF9eEA4JCwgUC6gTCagQJVsIRVuYEBElTDZ0B/c3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2MS43LjEwM3Nz2mPAi2PFiJhqulPEVE10Z8ilRaOHRU5DT0RFUkSHmExhdmM2MS4xOS4xMDEgbGlidnB4LXZwOWfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDEuMDAwMDAwMDAwAB9DtnVA8OeBAKOugQAAgIJJg0IAA/AC9gA4JBwYSgAAMGAAABO///v9OAAR////+rHWf////kGIAKOTgQBkAIYAQJKcAFAAAAMgAABUcKOTgQDIAIYAQJKcAE7gAAMgAABUcKOTgQEsAIYAQJKcAFAAAAMgAABUcKOTgQGQAIYAQJKcAE1AAAMgAABUcKOTgQH0AIYAQJKcAFAAAAMgAABUcKOTgQJYAIYAQJKcAE7gAAMgAABUcKOTgQK8AIYAQJKcAFAAAAMgAABUcKOTgQMgAIYAQJKcAEogAAMgAABUcKOTgQOEAIYAQJKcAFAAAAMgAABUcBxTu2uRu4+zgQC3iveBAfGCAajwgQM=","base64"),"/demo.mp4":Buffer.from("AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAOxbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAtx0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAAAwAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAIAAABAAAAAAJUbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAKABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAAB/21pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAb9zdGJsAAAAv3N0c2QAAAAAAAAAAQAAAK9hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAMABIAAAASAAAAAAAAAABFUxhdmM2MS4xOS4xMDEgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANWF2Y0MBZAAK/+EAGGdkAAqs2UR7ARAAAAMAEAAAAwFA8SJZYAEABmjr48siwP34+AAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAAa0AAAAAAAAAAYc3R0cwAAAAAAAAABAAAACgAABAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAAGBjdHRzAAAAAAAAAAoAAAABAAAIAAAAAAEAABQAAAAAAQAACAAAAAABAAAAAAAAAAEAAAQAAAAAAQAAFAAAAAABAAAIAAAAAAEAAAAAAAAAAQAABAAAAAABAAAIAAAAABxzdHNjAAAAAAAAAAEAAAABAAAACgAAAAEAAAA8c3RzegAAAAAAAAAAAAAACgAAAtoAAAAOAAAADAAAAAwAAAAMAAAAFAAAAA4AAAAMAAAADAAAABQAAAAUc3RjbwAAAAAAAAABAAAD4QAAAGF1ZHRhAAAAWW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALGlsc3QAAAAkqXRvbwAAABxkYXRhAAAAAQAAAABMYXZmNjEuNy4xMDMAAAAIZnJlZQAAA2JtZGF0AAACrgYF//+q3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NCByMzEwOCAzMWUxOWY5IC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyMyAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MzoweDExMyBtZT1oZXggc3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MSBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0zIGJfcHlyYW1pZD0yIGJfYWRhcHQ9MSBiX2JpYXM9MCBkaXJlY3Q9MSB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWlnaHRwPTIga2V5aW50PTI1MCBrZXlpbnRfbWluPTEwIHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9NDAgcmM9Y3JmIG1idHJlZT0xIGNyZj0yMy4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTE6MS4wMACAAAAAJGWIhAAR//7n4/wKbXzEcTp2GPr31tdyoujXHtijNqS8fduE+QAAAApBmiRsQQ/+qnKwAAAACEGeQniHfwr5AAAACAGeYXRDfw3oAAAACAGeY2pDfw3pAAAAEEGaaEmoQWiZTAh3//6p06EAAAAKQZ6GRREsO/8K+QAAAAgBnqV0Q38N6QAAAAgBnqdqQ38N6AAAABBBmqlJqEFsmUwIb//+p+5A","base64")};
const server=createServer((req,res)=>{
  const path=req.url;
  if(path==="/"){res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});res.end("<!doctype html><title>Local backdrop smoke</title>");}
  else if(path==="/backdrop-media.js"){res.writeHead(200,{"Content-Type":"text/javascript; charset=utf-8"});res.end(media);}
  else if(Object.prototype.hasOwnProperty.call(fixtures,path)){res.writeHead(200,{"Content-Type":path.endsWith(".mp4")?"video/mp4":"video/webm"});res.end(fixtures[path]);}
  else{res.writeHead(404);res.end();}
});
await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
let browser;const timer=setTimeout(()=>{console.error("Backdrop browser smoke timed out");process.exit(1);},60000);
try{
  browser=await chromium.launch({headless:true});const page=await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const result=await page.evaluate(async()=>{
    const {prepareBackdrop,checkMedia,mediaObjectUrl,readStoredAsset}=await import("/backdrop-media.js");
    const out=[];
    for(const ext of ["webm","mp4"]){
      const type="video/"+ext,bytes=await (await fetch("/demo."+ext)).arrayBuffer();
      const asset=await prepareBackdrop("uid:room:id",new File([bytes],"demo."+ext,{type}),70);
      const source=mediaObjectUrl(await checkMedia(asset.blob,true));
      const video=document.createElement("video");
      try{
        await new Promise((resolve,reject)=>{video.onloadedmetadata=resolve;video.onerror=()=>reject(new Error("Playback metadata failed"));video.src=source.url;});
        out.push({type:asset.blob.type,duration:video.duration,width:video.videoWidth,height:video.videoHeight,origin:new URL(source.url).origin});
      }finally{video.removeAttribute("src");video.load();source.release();}
      let revoked=false;try{await fetch(source.url);}catch{revoked=true;}if(!revoked)throw new Error("URL still available after release");
    }
    const canvas=document.createElement("canvas");canvas.width=1600;canvas.height=900;canvas.getContext("2d").fillRect(0,0,1600,900);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    const image=await prepareBackdrop("uid:room:image",new File([blob],"demo.png",{type:"image/png"}),50);
    const stored=await readStoredAsset(image,image.key),source=mediaObjectUrl(await checkMedia(stored.blob,true));
    try{const img=new Image();img.src=source.url;await img.decode();out.push({type:image.blob.type,width:img.naturalWidth,height:img.naturalHeight});}finally{source.release();}
    let rejected=false;try{await prepareBackdrop("uid:room:id",new File(["<!doctype html>"],"fake.mp4",{type:"video/mp4"}),70);}catch{rejected=true;}
    out.push({spoofRejected:rejected});return out;
  });
  for(const [i,type] of ["video/webm","video/mp4"].entries()){
    assert.equal(result[i].type,type);assert.equal(result[i].width,64);assert.equal(result[i].height,48);assert.ok(result[i].duration>0&&result[i].duration<=10);assert.equal(result[i].origin,`http://127.0.0.1:${server.address().port}`);
  }
  assert.match(result[2].type,/^image\/(webp|png)$/);assert.equal(result[2].width,1280);assert.equal(result[2].height,720);assert.equal(result[3].spoofRejected,true);
  console.log("SamePlace backdrop browser smoke: PASS",result);
}finally{clearTimeout(timer);try{await browser?.close();}finally{await new Promise(resolve=>server.close(resolve));}}
