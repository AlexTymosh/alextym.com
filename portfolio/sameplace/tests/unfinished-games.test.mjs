import assert from "node:assert/strict";
import test,{after} from "node:test";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
const read=path=>readFileSync(new URL(`../frontend/src/${path}`,import.meta.url),"utf8");
test("unfinished directory mounts only on its explicit page and uses read-only transport",()=>{
 const page=read("activities/UnfinishedGames.tsx"),core=read("rooms/RoomCore.tsx"),shell=read("rooms/catalogue/SocialHubShell.tsx");
 assert.match(core,/page==="unfinished"\?<UnfinishedGames key=\{identity.uid\}/);
 assert.match(shell,/canOrganize&&<section/);
 assert.match(page,/roomRequest<Page>\("activity\/unfinished",\{offset\},abort.signal\)/);
 assert.match(page,/return \(\)=>abort.abort\(\)/);
 assert.match(page,/loaded\?\.key===key\?loaded:null/);
 assert.match(page,/prefetch=\{false\}/);
 assert.doesNotMatch(page,/setInterval|localStorage|activity\/intent|activity\/space|early_discard|abandon_propose/);
});
test("room directory groups unfinished entries and retains guarded live join",()=>{
 const space=read("activities/ActivitySpaces.tsx");
 assert.match(space,/!switchFrom&&<details><summary><RoomIcon name="locations"\/> \{t\("space.directory"\)\}/);
 assert.match(space,/unfinishedRows.length&&<details><summary>\{t\("retro.unfinished"\)\}/);
 assert.match(space,/unfinishedRows.map\(row=>/);
 assert.match(space,/send\("space",\{action:"join",space_id:row.id\}\)/);
 assert.match(space,/disabled=\{busy\|\|!fresh\|\|!row.can_enter\}/);
});

test("exact unfinished target and bulk retirement remain inside guarded room admission",()=>{
 const page=read("activities/UnfinishedGames.tsx"),space=read("activities/ActivitySpaces.tsx"),meeting=read("social/MeetingPanel.tsx");
 assert.match(page,/unfinishedHash\(game.space_id,game.activity_id\)/);
 assert.match(meeting,/localChatScope\(snapshot\)\?\.locationId==="lounge"/);
 assert.match(meeting,/!space&&!invitedSpace&&!reconnectPending/);
 assert.match(space,/matchesUnfinishedTarget\(target,item\)/);
 assert.match(space,/existing_only:true,target_binding:target.binding/);
 assert.match(space,/window.confirm\(t\("unfinished.retire_confirm"/);
 assert.match(space,/action:"retire_drafts",draft_ids:ids/);
 assert.doesNotMatch(page,/retire_drafts|action:"join"/);
});

// Compile the pure target policy with the same TypeScript version as the host.
const targetOut=mkdtempSync(join(tmpdir(),"sameplace-unfinished-target-"));
after(()=>rmSync(targetOut,{recursive:true,force:true}));
const hostRequire=createRequire(new URL("../../../frontend/package.json",import.meta.url));
execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||hostRequire.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--lib","ES2020,DOM","--module","commonjs","--skipLibCheck","--outDir",targetOut,fileURLToPath(new URL("../frontend/src/activities/unfinished-target.ts",import.meta.url))],{stdio:"inherit"});
const targetPolicy=createRequire(join(targetOut,"entry.cjs"))("./unfinished-target.js");
test("unfinished target is exact, rejects malformed fragments and never matches a replaced game",()=>{
 const a="a".repeat(32),b="b".repeat(32),c="c".repeat(32);
 const bound=targetPolicy.parseUnfinishedHash(targetPolicy.unfinishedHash(a,b));
 const draft=targetPolicy.parseUnfinishedHash(targetPolicy.unfinishedHash(a,null));
 assert.deepEqual(bound,{spaceId:a,binding:b});
 assert.deepEqual(draft,{spaceId:a,binding:"unbound"});
 assert.equal(targetPolicy.matchesUnfinishedTarget(bound,{id:a,activity_id:b}),true);
 for(const row of [{id:c,activity_id:b},{id:a,activity_id:c},{id:a,activity_id:null}])assert.equal(targetPolicy.matchesUnfinishedTarget(bound,row),false);
 assert.equal(targetPolicy.matchesUnfinishedTarget(draft,{id:a,activity_id:b}),false);
 assert.equal(targetPolicy.matchesUnfinishedTarget(draft,{id:a,activity_id:null}),true);
 for(const hash of ["", "#unfinished="+a, "#unfinished="+a+":unbound&x=1", "#unfinished="+a+":"+b+"/other", "#unfinished=../:unbound"])assert.equal(targetPolicy.parseUnfinishedHash(hash),null);
 assert.equal(targetPolicy.unfinishedHash(a,"javascript:bad"),null);
 for(const phase of ["configuring","ready","running","paused","final_review"])assert.ok(targetPolicy.canUseUnfinishedTarget({phase,can_enter:true}));
 for(const phase of ["completed","abandoned","unknown"])assert.equal(targetPolicy.canUseUnfinishedTarget({phase,can_enter:true}),false);
 assert.equal(targetPolicy.canUseUnfinishedTarget({phase:"paused",can_enter:false}),false);
});
