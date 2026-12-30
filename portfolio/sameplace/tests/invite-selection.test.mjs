import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const host=createRequire(new URL("../../../frontend/package.json",import.meta.url));
const ts=host(process.env.SAMEPLACE_TEST_TSC||"typescript");
const src=new URL("../frontend/src/",import.meta.url);
const read=p=>readFileSync(new URL(p,src),"utf8");
const compiled=ts.transpileModule(read("experience/invite-selection.ts"),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.ESNext},reportDiagnostics:true});
assert.ok(!compiled.diagnostics?.some(d=>d.category===ts.DiagnosticCategory.Error));
const m=await import("data:text/javascript;base64,"+Buffer.from(compiled.outputText).toString("base64"));
const contacts=[{public_id:"a"},{public_id:"b",contact:{circle:"colleague"}},{public_id:"c",contact:{circle:"acquaintance"}},{public_id:"d",contact:{circle:"colleague"}}];
const chosen=value=>contacts.filter(p=>m.selected(value,p)).map(p=>p.public_id);
test("default selects all contacts, individual exclusions preserve implicit group consent",()=>{
 let value=m.defaultSelection();assert.deepEqual(chosen(value),["a","b","c","d"]);
 value=m.togglePerson(value,contacts[1],false);assert.deepEqual(chosen(value),["a","c","d"]);assert.equal(m.groupSelected(value,"all",contacts),false);
 assert.deepEqual(m.invitationPayload(value),{invite_groups:["all"],invite_targets:[],invite_excluded_targets:["b"]});
 value=m.togglePerson(value,contacts[1],true);assert.deepEqual(chosen(value),["a","b","c","d"]);assert.deepEqual(m.invitationPayload(value),{invite_groups:["all"],invite_targets:[]});
});
test("circle and individual selections do not duplicate recipients",()=>{
 let value=m.toggleGroup(m.defaultSelection(),"colleague",false,contacts);assert.deepEqual(chosen(value),["a","c"]);
 value=m.togglePerson(value,contacts[1],true);assert.deepEqual(chosen(value),["a","b","c"]);assert.deepEqual(value.invite_targets,["b"]);
 value=m.toggleGroup(value,"colleague",true,contacts);assert.deepEqual(chosen(value),["a","b","c","d"]);assert.deepEqual(value.invite_targets,[]);
 value=m.toggleGroup(value,"all",false,contacts);assert.equal(m.hasInvitations(value),false);assert.equal(m.selectedCount(value,contacts),0);
 value=m.togglePerson(value,contacts[3],true);assert.deepEqual(chosen(value),["d"]);assert.deepEqual(value.invite_targets,["d"]);
});
test("invitation form consumes shared account and guards submission when unavailable",()=>{
 const core=read("rooms/RoomCore.tsx"),picker=read("experience/CirclePicker.tsx");
 assert.match(core,/initial\?emptySelection\(\):defaultSelection\(\)/);assert.match(core,/inviteAccount=\{hubAccount\}/);assert.match(core,/if\(!invitesReady\)/);assert.match(core,/\.\.\.invitationPayload\(selection\)/);
 assert.match(picker,/account\?\.data\?\.friends\.filter/);assert.match(picker,/onChange\(emptySelection\(\)\)/);assert.doesNotMatch(picker,/roomRequest|fetch\(|setInterval/);
});
test("static ordinary-room photos have isolated styles and layered renderers stay opted out",()=>{
 const component=read("social/ParticipantLayout.tsx"),css=read("social/social.module.css");
 assert.match(component,/const ordinaryPortrait=layout!=="memory_wall_v11"&&layout!=="gazebo_v19"/);assert.match(component,/data-ordinary-portrait=\{ordinaryPortrait\|\|undefined\}/);
 assert.match(css,/\.avatarFrame\[data-ordinary-portrait\] \.avatarPhoto \{ object-fit:contain/);assert.match(css,/\.avatarFrame\[data-ordinary-portrait\]:after \{[^}]*animation:none/);
 assert.match(css,/\.avatarFrame\[data-ordinary-portrait\] \.staticPortraitBackdrop \{[^}]*object-fit:cover/);
 assert.doesNotMatch(read("activities/ui/PlayerAvatarMedia.tsx"),/staticPortraitBackdrop|data-ordinary-portrait/);
});
if(process.env.SAMEPLACE_SOCIAL_BROWSER==="1")test("Chromium: uncropped stationary photos and isolated legacy styles",async()=>{
 const {chromium}=host("@playwright/test"),browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:800,height:600},reducedMotion:"no-preference"});
  for(const [w,h] of [[320,180],[480,270],[180,320]])for(const [pw,ph] of [[120,240],[240,120],[180,180]]){
   const photo="data:image/svg+xml,"+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}"><rect width="100%" height="100%" fill="#c67f48"/><circle cx="50%" cy="50%" r="20" fill="#234c6b"/></svg>`);
   await page.setContent(`<style>${read("social/social.module.css")}</style><div class="mediaVisual" style="width:${w}px;height:${h}px"><div class="avatarFrame" data-ordinary-portrait><span class="avatar">AB</span><img class="staticPortraitBackdrop" src="${photo}"><img class="avatarPhoto" src="${photo}"></div></div><div class="avatarFrame" id="legacy" style="width:120px;height:60px"><span class="avatar">AB</span></div>`);
   const frame=page.locator("[data-ordinary-portrait]");await frame.locator(".avatarPhoto").evaluate(img=>img.decode());
   const result=await frame.evaluate(node=>{const photo=node.querySelector(".avatarPhoto"),back=node.querySelector(".staticPortraitBackdrop"),box=photo.getBoundingClientRect();return {fit:getComputedStyle(photo).objectFit,animation:getComputedStyle(photo).animationName,overlay:getComputedStyle(node,"::after").animationName,backgroundFit:getComputedStyle(back).objectFit,pointer:getComputedStyle(back).pointerEvents,width:box.width,height:box.height,originalWidth:photo.naturalWidth,originalHeight:photo.naturalHeight};});
   assert.deepEqual(result,{fit:"contain",animation:"none",overlay:"none",backgroundFit:"cover",pointer:"none",width:w,height:h,originalWidth:pw,originalHeight:ph});
   assert.equal(await page.locator("#legacy").evaluate(node=>getComputedStyle(node,"::after").animationName),"scan");
   await frame.locator("img").evaluateAll(nodes=>nodes.forEach(node=>node.hidden=true));assert.equal(await frame.locator(".avatarPhoto").evaluate(node=>getComputedStyle(node).display),"none");
  }
 }finally{await browser.close();}
});
