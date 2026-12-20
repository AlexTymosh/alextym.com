import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
const read=p=>readFileSync(new URL("../frontend/src/"+p,import.meta.url),"utf8");
test("room SDK owns labels, one game menu and distinct tools icon",()=>{
 const nav=read("design-system/NavigationChrome.ru.tsx"),css=read("design-system/navigation-chrome.module.css"),game=read("activities/GameChrome.ru.tsx");
 assert.match(nav,/kind="tools"[^>]*icon="tools"/);assert.match(nav,/id="activities.open"[^>]*icon="games"/);assert.match(game,/data-game-label="true">\{item.shortLabel\?\?item.label\}/);
 assert.match(css,/grid-column:1\/-1;grid-row:2;width:100%/);assert.match(css,/\[data-compact-group=context\]>\.compactTrigger\{display:none\}/);
});
test("same transition frame, no authorization or transport in shared component",()=>{
 const dialog=read("design-system/RoomDialog.tsx"),spaces=read("activities/ActivitySpaces.tsx"),prep=read("activities/ActivityPreparation.ru.tsx");
 assert.match(dialog,/export function ActivityTransitionDialog/);assert.match(dialog,/return <RoomDialog \{\.\.\.props\} activityTransition/);assert.doesNotMatch(dialog,/roomRequest|fetch\(|new WebSocket/);
 assert.match(spaces,/<ActivityTransitionDialog modal=\{!organizerPending\}/);assert.match(spaces,/space.invitation_statuses.map/);assert.match(prep,/<ActivityTransitionDialog embedded/);
 for(const p of ["design-system/room-dialog.module.css","activities/activity-space.module.css","activities/launch-overlay.module.css","activities/preparation.module.css"]){const css=read(p);assert.ok(css.includes("data-activity-transition-dialog"),p);assert.ok(css.includes("--room-glass-opacity"),p);assert.ok(css.includes("--room-glass-blur"),p);assert.ok(css.includes("prefers-reduced-transparency"),p);}
});
test("table scale is separate from game zoom and uses measured available space",()=>{
 const scene=read("activities/domino-ui/DominoSurface.ru.tsx"),css=read("activities/domino-ui/domino.module.css");
 assert.match(scene,/"--domino-table-scale":activityTableScale\(zoom\)/);assert.match(scene,/activityBoardHeightLimit\(available,overhead\)/);assert.match(scene,/expandedBoardMetrics\(boardSize\.width\|\|640,boardSize\.height\|\|360,tableZoom,boardBasis,extent,snaps\.length>0\)/);assert.match(scene,/const fitTable=\(\)=>setTableZoom\(100\)/);assert.match(scene,/onClick=\{fitTable\}/);assert.match(scene,/viewBox=\{metrics\.frame\.join\(" "\)\}/);assert.match(scene,/activityBoardReferenceWidth\(width,table.offsetWidth,zoom,fraction\)/);assert.match(css,/var\(--domino-board-limit,100dvh\)/);
});

test("local invitation photograph has both transparent and opaque pixels",async()=>{
 const host=createRequire(new URL("../../../frontend/package.json",import.meta.url)),sharp=host("sharp");
 const asset=fileURLToPath(new URL("../../../frontend/public/sameplace-assets/activities/domino-invitation.webp",import.meta.url));
 const meta=await sharp(asset).metadata();assert.equal(meta.width,380);assert.equal(meta.height,80);assert.equal(meta.hasAlpha,true);
 const {data,info}=await sharp(asset).raw().toBuffer({resolveWithObject:true});assert.equal(info.channels,4);
 let opaque=0,transparent=0;for(let i=3;i<data.length;i+=4){if(data[i]===255)opaque++;if(data[i]===0)transparent++;}
 assert.ok(opaque>5000&&transparent>2500,{opaque,transparent});assert.match(read("activities/ActivitySpaces.tsx"),/src="\/sameplace-assets\/activities\/domino-invitation.webp"/);
});
