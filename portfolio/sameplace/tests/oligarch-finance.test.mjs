import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {after,test} from "node:test";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const source=resolve(root,"portfolio/sameplace/frontend/src/activities/oligarch-ui/finance-model.ts");
const out=mkdtempSync(join(tmpdir(),"sameplace-oligarch-finance-"));
after(()=>rmSync(out,{recursive:true,force:true}));
const requireHost=createRequire(resolve(root,"frontend/package.json"));
const tsc=process.env.SAMEPLACE_TEST_TSC||requireHost.resolve("typescript/bin/tsc");
execFileSync(process.execPath,[tsc,"--strict","--target","ES5","--lib","ESNext,DOM","--module","commonjs","--outDir",out,source],{stdio:"inherit"});
const local=createRequire(join(out,"entry.cjs"));
const {readBoard}=local("./board-model.js"),{readOffers,emptyDraft,counterDraft,quote,tradePayload,tradeable,pledgeFee,readPage}=local("./finance-model.js");
const fixture=JSON.parse(readFileSync(new URL("./oligarch-finance.fixture.json",import.meta.url),"utf8"));
const raw=fixture.views.alice,board=readBoard(raw),offers=readOffers(raw,board,"alice"),offer=offers[0];
const draft={recipient:offer.recipient,give:offer.give,receive:offer.receive,counter_id:null};

test("real server offers resolve by raw index and reproduce exact engine payload",()=>{
  assert.deepEqual(tradePayload(draft),fixture.payload);
  assert.equal(offer.give.assets[0].cell,"motor_sich");
  assert.deepEqual(readOffers(fixture.views.bob,readBoard(fixture.views.bob),"bob"),offers);
  assert.deepEqual(readOffers(fixture.views.cara,readBoard(fixture.views.cara),"cara"),[]);
  assert.equal(readOffers(raw,board,"cara"),null);
  const shuffled=structuredClone(raw);shuffled.assets.reverse();shuffled.board_layout.cells.forEach(r=>{if(r[1]>=0)r[1]=shuffled.assets.length-1-r[1];});
  for(const o of shuffled.offers)for(const b of [o.give,o.receive])for(const item of b.assets)item[0]=shuffled.assets.length-1-item[0];
  assert.deepEqual(readOffers(shuffled,readBoard(shuffled),"alice"),offers);
});
test("counter swaps exact bundles and retains the incoming offer id",()=>{
  const counter=counterDraft(offer,"bob");assert.equal(counter.counter_id,1);assert.equal(counter.recipient,"alice");assert.deepEqual(counter.give,offer.receive);assert.deepEqual(counter.receive,offer.give);
  counter.receive.assets[0].redeem=false;assert.equal(offer.give.assets[0].redeem,true);
  assert.equal(counterDraft(offer,"alice"),null);
});
test("fee and balances match actual accepted server settlement",()=>{
  const result=quote(board,"alice",draft,raw.held);
  assert.equal(result.feeOther,fixture.page.rows.at(-1).trade.fee_recipient);
  assert.equal(result.feeMine,fixture.page.rows.at(-1).trade.fee_sender);
  assert.equal(result.cashMine,fixture.final.players.find(p=>p.seat==="alice").cash);
  assert.equal(result.cashOther,fixture.final.players.find(p=>p.seat==="bob").cash);
  const cell=board.cells.find(c=>c.asset?.cell==="motor_sich");assert.equal(pledgeFee(cell,false),1750);assert.equal(pledgeFee(cell,true),19250);
});
test("stale, excessive or invalid proposals fail closed without hiding original terms",()=>{
  for(const modify of [d=>d.give.cash=Number.MAX_SAFE_INTEGER,d=>d.give.cash=-1,d=>d.give.cards=["missing"],d=>d.receive.cards=["missing"],d=>d.give.assets[0].mortgaged=false,d=>d.give.assets.push(d.give.assets[0]),d=>d.recipient="alice"]){const x=structuredClone(draft);modify(x);assert.equal(quote(board,"alice",x,raw.held),null);}
  assert.equal(quote(board,"alice",emptyDraft("bob"),[]),null);
  const stale=structuredClone(raw);stale.assets.find(a=>a.cell==="motor_sich").owner="cara";
  const staleBoard=readBoard(stale);const [old]=readOffers(stale,staleBoard,"alice");assert.equal(old.give.assets[0].cell,"motor_sich");assert.equal(quote(staleBoard,"alice",draft,[]),null);
  const developed=structuredClone(board);developed.cells.find(c=>c.asset?.cell==="motor_sich").asset.level=1;
  assert.ok(!tradeable(developed,"alice").some(c=>c.asset.cell==="motor_sich"));
  const debt={...board,phase:"debt_resolution"};assert.equal(quote(debt,"alice",draft,[],"bob"),null);assert.ok(quote(debt,"alice",draft,[],"alice"));
});
test("malformed and non-party offer data is rejected",()=>{
  for(const modify of [v=>v.offer_assets_format="other",v=>v.offers[0].give.assets[0][0]=999,v=>v.offers[0].give.assets[0][1]=false,v=>v.offers[0].sender="cara",v=>v.offers.push(v.offers[0]),v=>v.offers[0].expires_turn=0]){const x=structuredClone(raw);modify(x);assert.equal(readOffers(x,board,"alice"),null);}
});
test("real notebook page and shortened pages keep exact cursor and entry identities",()=>{
  const p=fixture.page;assert.deepEqual(readPage(p,0),{offset:0,total:p.total,next_offset:p.next_offset,rows:p.rows});
  const short={...p,rows:p.rows.slice(0,2),next_offset:2};assert.equal(readPage(short,0).next_offset,2);
  for(const modify of [v=>v.rows[0].id=2,v=>v.next_offset=1,v=>v.total=0,v=>v.rows=[],v=>v.exact=false,v=>v.rows[0].postings[0].after=-1]){const x=structuredClone(p);modify(x);assert.equal(readPage(x,0),null);}
  assert.equal(readPage(p,1),null);
  assert.deepEqual(readPage({exact:true,offset:0,total:0,next_offset:null,rows:[]},0),{offset:0,total:0,next_offset:null,rows:[]});
});

test("selected asset controls intersect server permissions and local stock/group constraints",()=>{
  const {assetActions,buildBidTarget}=local("./finance-model.js");
  const asset=board.cells.find(c=>c.asset?.cell==="motor_sich");
  const all=["build","sell_building","mortgage","redeem","liquidate_group"];
  assert.deepEqual(assetActions(board,asset,"alice",raw.stock,all),["redeem"]);
  assert.deepEqual(assetActions(board,asset,"bob",raw.stock,all),[]);
  assert.deepEqual(assetActions(board,asset,"alice",raw.stock,[]),[]);
  assert.equal(buildBidTarget(board,asset,"alice",raw.stock,"ordinary",50000),false);
  const full=structuredClone(board),c=full.cells.find(c=>c.asset?.cell==="motor_sich");
  for(const member of full.cells.filter(a=>a.group===c.group)){member.asset.owner="alice";member.asset.mortgaged=false;}
  assert.ok(assetActions(full,c,"alice",[32,12],all).includes("build"));
  assert.equal(buildBidTarget(full,c,"alice",[1,12],"ordinary",c.build),true);
  assert.equal(buildBidTarget(full,c,"alice",[1,12],"final",c.build),false);
  assert.equal(buildBidTarget(full,c,"alice",[0,12],"ordinary",c.build),false);
  assert.equal(buildBidTarget(full,c,"alice",[1,12],"ordinary",c.build-1),false);
});
