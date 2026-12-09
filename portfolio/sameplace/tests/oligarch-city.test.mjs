import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const source=resolve(root,"portfolio/sameplace/frontend/src/activities/oligarch-ui/city-model.ts");
const out=mkdtempSync(join(tmpdir(),"sameplace-oligarch-city-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const requireHost=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES2020","--module","commonjs","--outDir",out,source],{stdio:"inherit"});
const local=createRequire(join(out,"entry.cjs"));
const {readBoard}=local("./board-model.js"),{readCity,cellLabel}=local("./city-model.js");
const raw=JSON.parse(readFileSync(new URL("./oligarch-city.fixture.json",import.meta.url),"utf8"));
const generic=JSON.parse(readFileSync(new URL("./oligarch-board.fixture.json",import.meta.url),"utf8"));

test("real city view resolves exact local labels without extra network I/O",()=>{
  const board=readBoard(raw);assert.ok(board);
  const city=readCity(board,raw);assert.ok(city);
  assert.equal(city.status,"draft");
  assert.equal(cellLabel(city,20,"ru"),"\u0425\u043e\u0440\u0442\u0438\u0446\u0430");
  assert.equal(cellLabel(city,37,"uk"),"\u041c\u043e\u0442\u043e\u0440 \u0421\u0456\u0447");
  assert.equal(cellLabel(city,39,"en"),"Zaporizhstal");
  assert.equal(board.cells[37].asset.cell,"motor_sich");
  assert.equal(board.cells[37].asset.owner,"bob");
  assert.equal(cellLabel(city,40),null);
  assert.equal(cellLabel(city,-1),null);
});
test("unknown revisions and editions must not inherit Zaporizhzhia names",()=>{
  for(const projection of generic){const board=readBoard(projection);assert.ok(board);assert.equal(readCity(board,projection),null);}
  for(const modify of [v=>v.edition.id="other",v=>v.edition.version=2,v=>v.edition.digest="0".repeat(64),v=>v.assets.find(a=>a.cell==="motor_sich").cell="other_factory"]){
    const changed=structuredClone(raw);modify(changed);const board=readBoard(changed);assert.ok(board);assert.equal(readCity(board,changed),null);
  }
  assert.equal(cellLabel(null,39),null);
});
