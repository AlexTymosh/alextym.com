import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const src=resolve(root,"portfolio/sameplace/frontend/src/social");
const host=createRequire(resolve(root,"frontend/package.json"));
const out=mkdtempSync(join(tmpdir(),"sameplace-book-r02-"));
let model;
try{
 execFileSync(process.execPath,[process.env.SAMEPLACE_TEST_TSC||host.resolve("typescript/bin/tsc"),"--strict","--target","ES5","--module","commonjs","--lib","ES2020,DOM","--outDir",out,join(src,"notebook/contact-order.ts")]);
 model=createRequire(join(out,"entry.cjs"))("./contact-order.js");
}finally{rmSync(out,{recursive:true,force:true});}
const row=(id,name,status="accepted")=>({public_id:id,display_name:name,nickname:"",status});
test("alphabetic rank uses all 24 mutual contacts independently of search, presence and input order",()=>{
 const contacts=Array.from({length:24},(_,i)=>row(String(i),`Friend ${i+1}`)).reverse();
 const sorted=model.orderedContacts([...contacts,row("outside","AAA","incoming"),contacts[0]]);
 assert.equal(sorted.length,24);assert.equal(model.contactRank(sorted,"23"),24);assert.equal(model.contactRank(sorted,"outside"),null);
 assert.equal(model.contactRank(sorted,"0"),1);assert.deepEqual(model.orderedContacts(contacts.slice().reverse()),sorted);
});
test("Cyrillic names, aliases and tied names have stable ordering",()=>{
 const rows=[row("z","\u042f\u043d"),row("c","\u0410\u043d\u043d\u0430"),row("b","\u0410\u043d\u043d\u0430"),{...row("x",""),nickname:"\u0411\u043e\u0440\u0438\u0441"}];
 assert.deepEqual(model.orderedContacts(rows).map(p=>p.public_id),["b","c","x","z"]);
});
test("material theme variants and page-edge are valid bounded WebP assets",()=>{
 let size=0;for(const name of ["book-social-light.webp","book-social-dark.webp","book-vor-dark.webp","page-edge.webp"]){const data=readFileSync(join(src,"notebook/assets",name));assert.equal(data.toString("ascii",0,4),"RIFF");assert.equal(data.toString("ascii",8,12),"WEBP");size+=data.length;}assert.ok(size<650*1024);
});
test("tabs and rank are local, no polling or additional directory reads",()=>{
 const tabs=readFileSync(join(src,"notebook/NotebookTabsRail.tsx"),"utf8"),css=readFileSync(join(src,"company.module.css"),"utf8");
 assert.doesNotMatch(tabs,/roomRequest|fetch\(|setInterval|Math\.random|Date\.now/);assert.match(tabs,/scrollBy/);assert.match(tabs,/aria-pressed/);
 assert.match(css,/page-edge\.webp/);assert.match(css,/data-hub-scheme=vor/);assert.match(css,/grid-template-rows:minmax\(0,1fr\) auto/);assert.match(css,/margin-top:-6px/);
});
