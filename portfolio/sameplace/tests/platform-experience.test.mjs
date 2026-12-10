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
 assert.match(core,/if\(!studioMode\)return <form/);assert.match(core,/initial\?emptySelection\(\):defaultSelection\(\)/);
 assert.match(read("rooms/RoomTiles.tsx"),/workshop\?<RoomCover interior=\{interior\} published=\{room\.catalogue_cover\} capacity=\{room\.capacity\}\/>:<TemplatePreview/);
});
test("platform page improvements do not introduce polling, room media or new request endpoints",()=>{
 for(const path of ["activities/GamesCatalogue.tsx","activities/PlatformCatalogueAdmin.tsx","social/Calendar.tsx","rooms/catalogue/RoomLibrary.tsx"]){assert.doesNotMatch(read(path),/setInterval\s*\(|getUserMedia\s*\(|new WebSocket\s*\(/,path);}
 const admin=read("activities/PlatformCatalogueAdmin.tsx");assert.match(admin,/revision:data\.revision/);assert.match(admin,/admin\/activity_catalogue/);assert.match(admin,/admin\/activity_licence/);
 const cal=read("social/Calendar.tsx");assert.match(cal,/if\(external\)return/);assert.match(cal,/calendar\/create/);assert.match(cal,/calendar\/answer/);assert.match(cal,/calendar\/cancel/);assert.match(cal,/rooms\.some\(r=>r\.status==="active"&&r\.slug===selectedEvent\.room\?\.slug\)/);
});

test("custom catalogue copy uses existing revisioned policy command and plain text",()=>{
 const admin=read("activities/PlatformCatalogueAdmin.tsx"),games=read("activities/GamesCatalogue.tsx");
 assert.match(admin,/description===undefined\?\{\}:\{description_text:description\}/);
 assert.match(admin,/PlatformTextarea maxLength=\{500\}/);
 assert.match(games,/game\.description_text\?\?t\(game\.description_key/);
 assert.doesNotMatch(games,/dangerouslySetInnerHTML/);
});
test("published lounge artwork stays a static allowlisted cover, with no per-card network request",()=>{
 const cover=read("rooms/catalogue/RoomCover.tsx");
 assert.match(cover,/Object\.prototype\.hasOwnProperty\.call\(covers,published\.asset\)/);
 assert.match(cover,/Number\.isSafeInteger\(published\.revision\)/);
 assert.match(cover,/loading="lazy"/);
 assert.doesNotMatch(cover,/roomRequest|fetch\(|getUserMedia|LocalBackdrop|<video|setInterval/);
 for(const path of ["rooms/catalogue/RoomLibrary.tsx","rooms/catalogue/RoomInspector.tsx","rooms/RoomTiles.tsx"]){assert.match(read(path),/published=\{\w+\.catalogue_cover\}/);}
});
