import assert from "node:assert/strict";
import test from "node:test";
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
 assert.match(space,/<details key=\{filter\} open=\{filter==="unfinished"\?true:undefined\}/);
 assert.match(space,/unfinishedRows.map\(directoryRow\)/);
 assert.match(space,/send\("space",\{action:"join",space_id:row.id\}\)/);
 assert.match(space,/disabled=\{busy\|\|!fresh\|\|!row.can_enter\}/);
});
