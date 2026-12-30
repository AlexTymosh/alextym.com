import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const requireHost=createRequire(new URL('../../../frontend/package.json',import.meta.url));
const tsc=process.env.SAMEPLACE_TEST_TSC||requireHost.resolve('typescript/bin/tsc');
const out=mkdtempSync(join(tmpdir(),'sameplace-launch02-'));
after(()=>rmSync(out,{recursive:true,force:true}));
const source=name=>fileURLToPath(new URL(`../frontend/src/activities/${name}`,import.meta.url));
execFileSync(process.execPath,[tsc,'--strict','--target','ES2020','--module','commonjs','--lib','ES2020,DOM','--outDir',out,source('launch-defaults.ts'),source('predeal-model.ts')],{stdio:'inherit'});
const requireCompiled=createRequire(join(out,'entry.cjs'));
const {initialLaunchConfiguration,spectatorNextWish,recoverableProjection,awaitingReceiptProjection}=requireCompiled('./launch-defaults.js');
const {validLaunchSeating,validPredeal}=requireCompiled('./predeal-model.js');
const manifest={module_id:'domino',module_version:'0.1.0',contract_version:1,state_schema_version:1,rules_schema_version:1,players:{allowed:[2,3,4,5,6]},roles:{game_master:'none'},spectator_modes:['public_summary','public_board']};
test('default counts follow invited people and capacity without inventing players',()=>{
 for(let n=2;n<=6;n++){const c=initialLaunchConfiguration(manifest,{target:125},10,n);assert.equal(c.player_count,n);assert.equal(c.config.target,125);assert.equal(c.spectator_mode,'public_board');assert.equal(c.game_master,null);}
 assert.equal(initialLaunchConfiguration(manifest,{},4,8).player_count,4);
 assert.equal(initialLaunchConfiguration({...manifest,players:{allowed:[3]}},{},6,2).player_count,3);
 assert.equal(initialLaunchConfiguration(manifest,{},1,1),null);
 assert.equal(initialLaunchConfiguration({...manifest,roles:{game_master:'required'}},{},6,4),null);
});
test('next-party invitation is spectator-only',()=>{
 assert.equal(spectatorNextWish('spectator',false,false),true);
 assert.equal(spectatorNextWish(undefined,true,false),true);
 assert.equal(spectatorNextWish('spectator',true,true),false);
 assert.equal(spectatorNextWish('player',false,true),false);
 assert.equal(spectatorNextWish(undefined,false,false),false);
});
test('recovery is fail closed and receipt requires matching projection',()=>{
 for(const c of ['RETRY_REALTIME','STALE_VERSION','CONTROLLER_STALE',undefined])assert.equal(recoverableProjection(c),true);
 for(const c of ['ACCESS_DENIED','ROOM_NOT_FOUND','NOT_SUPPORTED'])assert.equal(recoverableProjection(c),false);
 assert.equal(awaitingReceiptProjection(12,11),true);
 assert.equal(awaitingReceiptProjection(12,12),false);
 assert.equal(awaitingReceiptProjection(12,13),false);
 assert.equal(awaitingReceiptProjection(null,11),false);
});
test('variable seat projection rejects foreign members and invalid votes',()=>{
 const order=['a','b','c','d'].map(x=>x.repeat(32));
 const good={revision:1,order,dealer:0,proposal:{actor:order[0],target:order[1],approved:[order[0]]}};
 assert.equal(validLaunchSeating(good,order),true);
 assert.equal(validPredeal(good,order),false);
 assert.equal(validLaunchSeating({...good,order:[order[0],order[0]]},order),false);
 assert.equal(validLaunchSeating({...good,dealer:9},order),false);
 assert.equal(validLaunchSeating({...good,proposal:{...good.proposal,approved:[...order]}},order),false);
 assert.equal(validLaunchSeating(good,order.slice(1)),false);
});
