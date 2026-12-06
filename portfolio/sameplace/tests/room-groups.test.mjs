import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {resolve,join} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const src=resolve(root,"portfolio/sameplace/frontend/src"),requireHost=createRequire(resolve(root,"frontend/package.json"));
const out=mkdtempSync(join(tmpdir(),"sameplace-room-groups-"));
let groups,model,transport;
try{
 execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","commonjs","--lib","ES2020,DOM","--rootDir",src,"--outDir",out,join(src,"rooms/catalogue/groups.ts"),join(src,"rooms/catalogue/selectors.ts"),join(src,"room-transport.ts")],{stdio:"pipe"});
 const load=createRequire(join(out,"loader.cjs"));groups=load("./rooms/catalogue/groups.js");model=load("./rooms/catalogue/selectors.js");transport=load("./room-transport.js");
}finally{rmSync(out,{recursive:true,force:true});}
const snapshot={revision:2,groups:[{id:"a",name:"Family",room_ids:["1","2","hidden"]},{id:"b",name:"Games",room_ids:["1"]}]};
const rooms=[{id:"1",name:"One",status:"active",is_owner:true,capacity:4,place_name:"London"},{id:"2",name:"Two",status:"archived",is_owner:true,capacity:4},{id:"3",name:"Three",status:"active",is_owner:false,capacity:6,place_name:"Reading"}];
const options={filter:"all",query:"",sort:"name",favourites:[],recent:[],interiorLabel:()=>"",searchLabel:r=>`${r.place_name??""} ${groups.groupNames(snapshot,r.id)}`};
test("group membership never adds hidden or archived rooms to the authorized catalogue",()=>{
 const ids=groups.groupRoomIds(snapshot,"a");assert.deepEqual(model.selectRooms(rooms.filter(r=>ids.has(r.id)),options).map(r=>r.id),["1"]);assert.equal(groups.groupRoomIds(snapshot,"missing").size,0);
});
test("search authorized group and place names, many-to-many",()=>{
 for(const query of ["family","games","London"])assert.deepEqual(model.selectRooms(rooms,{...options,query}).map(r=>r.id),["1"]);assert.deepEqual(model.selectRooms(rooms,{...options,query:"Reading"}).map(r=>r.id),["3"]);
});
test("snapshot revisions cannot regress",()=>{assert.equal(groups.acceptGroupSnapshot(snapshot,{revision:1,groups:[]}),snapshot);assert.deepEqual(groups.acceptGroupSnapshot(snapshot,{revision:3,groups:[]}),{revision:3,groups:[]});});
test("stale group references are intersected with current active catalogue",()=>{const next=groups.projectGroupSnapshot(snapshot,rooms);assert.deepEqual(next.groups.map(g=>g.room_ids),[["1"],["1"]]);assert.equal(next.revision,2);});
test("group command is POST only and not caller scoped",()=>{assert.equal(transport.roomOperation("POST",["social","room_groups"]),"social/room_groups");assert.equal(transport.roomOperation("GET",["social","room_groups"]),null);assert.equal(transport.roomOperation("POST",["social","room_groups","another-user"]),null);});
test("no polling or media side effects in group and inspector controls",()=>{for(const file of ["GroupControls.tsx","RoomInspector.tsx","groups.ts"]){const source=readFileSync(join(src,"rooms/catalogue",file),"utf8");assert.doesNotMatch(source,/setInterval\s*\(|new WebSocket\s*\(|getUserMedia\s*\(/);}const source=readFileSync(join(src,"rooms/catalogue/RoomInspector.tsx"),"utf8");assert.match(source,/showModal\(\)/);assert.match(source,/roomRequest<Room>/);assert.match(source,/current\.can_invite/);assert.match(source,/current\.can_moderate/);});
