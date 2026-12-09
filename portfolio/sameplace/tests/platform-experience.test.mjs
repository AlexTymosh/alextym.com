import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
const read=path=>readFileSync(new URL(`../frontend/src/${path}`,import.meta.url),"utf8");
test("room entry uses one native navigation link; favourite and inspector stay separate",()=>{
 const source=read("rooms/catalogue/RoomLibrary.tsx"),card=source.slice(source.indexOf("function RoomCard"),source.indexOf("export function RoomLibrary"));
 assert.match(card,/data-room-entry/);assert.match(card,/className=\{`\$\{styles\.primary\} \$\{styles\.enterRoom\}`\}/);
 assert.equal((card.match(/<Link\b/g)??[]).length,1);assert.match(card,/href=\{link\} prefetch=\{false\}/);
 assert.match(card,/onClick=\{onFavourite\}/);assert.match(card,/onInspect\(\)/);
 assert.doesNotMatch(card,/onClick=\{.*(?:router\.push|location\.href)/);
 const css=read("design-system/hub.module.css");assert.match(css,/\.enterRoom::after\s*\{[^}]*position: absolute[^}]*inset: 0/);assert.match(css,/\.cardTools\s*\{[^}]*z-index: 2/);
});
test("chess is hidden only in the catalogue view and descriptions remain registry driven",()=>{
 const games=read("activities/GamesCatalogue.tsx");assert.match(games,/item\.id!=="chess"/);assert.match(games,/game\.description_key/);assert.match(games,/catalogueReason\(game\)/);assert.doesNotMatch(games,/roomRequest\(/);
});
test("platform workshop uses explicit creation steps, native validity and one selected live preview",()=>{
 const core=read("rooms/RoomCore.tsx");assert.match(core,/RoomForm studio busy=/);assert.match(core,/noValidate/);assert.match(core,/input\.willValidate&&!input\.validity\.valid/);
 for(let i=0;i<4;i++)assert.match(core,new RegExp(`data-studio-step="${i}"`));
 assert.match(core,/if\(!studioMode\)return <form/);assert.match(core,/invite_groups:\[\],invite_targets:\[\]/);
 assert.match(read("rooms/RoomTiles.tsx"),/workshop\?<RoomCover interior=\{interior\}\/>:<TemplatePreview/);
});
test("platform page improvements do not introduce polling, room media or new request endpoints",()=>{
 for(const path of ["activities/GamesCatalogue.tsx","activities/PlatformCatalogueAdmin.tsx","social/Calendar.tsx","rooms/catalogue/RoomLibrary.tsx"]){assert.doesNotMatch(read(path),/setInterval\s*\(|getUserMedia\s*\(|new WebSocket\s*\(/,path);}
 const admin=read("activities/PlatformCatalogueAdmin.tsx");assert.match(admin,/revision:data\.revision/);assert.match(admin,/admin\/activity_catalogue/);assert.match(admin,/admin\/activity_licence/);
 const cal=read("social/Calendar.tsx");assert.match(cal,/if\(external\)return/);assert.match(cal,/calendar\/create/);assert.match(cal,/calendar\/answer/);assert.match(cal,/calendar\/cancel/);assert.match(cal,/rooms\.some\(r=>r\.status==="active"&&r\.slug===selectedEvent\.room\?\.slug\)/);
});
