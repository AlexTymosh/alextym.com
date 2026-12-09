import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const source=resolve(root,"portfolio/sameplace/frontend/src/activities/oligarch-ui");
const out=mkdtempSync(join(tmpdir(),"sameplace-oligarch-camera-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const host=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES2020","--lib","ES2020,DOM","--module","commonjs","--rootDir",source,"--outDir",out,resolve(source,"camera-model.ts"),resolve(source,"board-model.ts"),resolve(source,"scene-model.ts")],{stdio:"inherit"});
const local=createRequire(join(out,"entry.cjs"));
const {boardCamera,projectPoint,ISO_MATRIX,CAMERA_MODES,ZOOM_LEVELS,lotFaces,depthOrder,buildingUnits}=local("./camera-model.js");
const {perimeter,readBoard}=local("./board-model.js");
const {routeKeyframes}=local("./scene-model.js");
const fixture=JSON.parse(readFileSync(new URL("./oligarch-finance.fixture.json",import.meta.url),"utf8"));
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);

test("orthographic camera preserves equal axis scale and an invertible ground mapping",()=>{
  const [a,b,c,d]=ISO_MATRIX;
  close(a*a+b*b, c*c+d*d);close(a*c+b*d,1/3);assert.ok(a*d-b*c>0);
  const p={x:23,y:71},q=projectPoint(p,"isometric"),det=a*d-b*c;
  close(q.x,a*p.x+c*p.y);close(q.y,b*p.x+d*p.y);
  close((d*q.x-c*q.y)/det,p.x);close((-b*q.x+a*q.y)/det,p.y);
  assert.deepEqual(projectPoint(p,"top"),p);
});
test("all 584 board-size, mode and zoom combinations fit the projected plane",()=>{
  for(let count=8;count<=80;count++)for(const mode of CAMERA_MODES)for(const zoom of ZOOM_LEVELS){
    const c=boardCamera(count,mode,zoom);assert.ok(c);assert.equal(c.widthPercent,zoom);
    const side=c.minWidth*c.planePercent/100, height=c.minWidth/c.aspectRatio;
    assert.ok(side>=Math.max(720,count*23)*zoom/100-1e-9);
    for(const x of [-side/2,side/2])for(const y of [-side/2,side/2]){
      const p=projectPoint({x,y},mode);
      assert.ok(Math.abs(p.x)<=c.minWidth/2+1e-9);assert.ok(Math.abs(p.y)<=height/2+1e-9);
    }
  }
  for(const args of [[7,"top",100],[81,"top",100],[40,"unknown",100],[40,"top",0],[40,"top",NaN],[40.2,"top",100]])assert.equal(boardCamera(...args),null);
});
test("logical cell and confirmed travel anchor remain identical in both cameras",()=>{
  for(let count=8;count<=80;count++){
    const rects=perimeter(count),route=[count-2,count-1,0,1],frames=routeKeyframes(count,route);
    assert.equal(frames.length,route.length);
    for(const mode of CAMERA_MODES)for(let i=0;i<route.length;i++){
      const r=rects[route[i]],center=projectPoint({x:r.x+r.width/2,y:r.y+r.height/2},mode);
      const marker=projectPoint({x:parseFloat(frames[i].left),y:parseFloat(frames[i].top)},mode);
      close(center.x,marker.x);close(center.y,marker.y);
    }
  }
});
test("vertical extrusions project upwards; depth order does not mutate artwork",()=>{
  const near={id:"near",x:10,y:65,width:7,depth:8,height:4,kind:"house"},far={...near,id:"far",x:65,y:10};
  const lots=[near,far];assert.deepEqual(depthOrder(lots).map(x=>x.id),["far","near"]);assert.deepEqual(lots,[near,far]);
  const faces=lotFaces(near,"isometric");assert.equal(faces.roof.length,4);assert.equal(faces.west.length,4);assert.equal(faces.south.length,4);
  for(let i=0;i<4;i++){const g=projectPoint(faces.ground[i],"isometric"),r=projectPoint(faces.roof[i],"isometric");close(g.x,r.x);assert.ok(r.y<g.y);}
  const top=lotFaces(near,"top");assert.deepEqual(top.ground,top.roof);
});
test("visual development levels match authoritative 0-5 values and final stock is distinct",()=>{
  for(let i=0;i<=5;i++)assert.deepEqual(buildingUnits(i),{ordinary:i===5?0:i,final:i===5});
  for(const i of [-1,6,1.5,NaN,"5"])assert.equal(buildingUnits(i),null);
  const b=readBoard(fixture.views.alice);assert.ok(b);const original=JSON.stringify(b);
  for(const c of b.cells){if(c.asset)assert.ok(buildingUnits(c.asset.level));}
  for(const mode of CAMERA_MODES)boardCamera(b.cells.length,mode,100);
  assert.equal(JSON.stringify(b),original);
});
