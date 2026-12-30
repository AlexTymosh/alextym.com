import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const host=createRequire(new URL('../../../frontend/package.json',import.meta.url));
const tsc=process.env.SAMEPLACE_TEST_TSC||host.resolve('typescript/bin/tsc');
const out=mkdtempSync(join(tmpdir(),'domino-experience-'));
after(()=>rmSync(out,{recursive:true,force:true}));
const ui=new URL('../frontend/src/activities/domino-ui/',import.meta.url);
execFileSync(process.execPath,[tsc,'--strict','--target','ES5','--module','commonjs','--lib','ES2020,DOM','--outDir',out,fileURLToPath(new URL('scene-layout.ts',ui))],{stdio:'inherit'});
const {requiresCommandReconciliation,pickPayload}=createRequire(join(out,'entry.cjs'))('./scene-layout.js');
test('uncertain command stays fenced on its original or older revision',()=>{
 for(const revision of [0,4,5])assert.equal(requiresCommandReconciliation(5,revision),true);
 for(const revision of [6,7,100])assert.equal(requiresCommandReconciliation(5,revision),false);
 assert.equal(requiresCommandReconciliation(null,5),false);
});
test('stock draw after reconciliation must use the new opaque slot set',()=>{
 assert.equal(pickPayload('draw',['0'],['1','2'],7),null);
 assert.deepEqual(pickPayload('draw',['1'],['1','2'],7),{slot:'1'});
 assert.equal(pickPayload('draw',['1','2'],['1','2'],7),null);
});
test('renderer fences uncertain command and preserves actual command authority',()=>{
 const s=readFileSync(new URL('DominoSurface.ru.tsx',ui),'utf8');
 assert.match(s,/requiresCommandReconciliation\(recoveryRevision,view.revision\)/);
 assert.match(s,/!!connection&&!awaitingProjection&&!recoveryError/);
 assert.match(s,/setRecoveryRevision\(command.expected_revision\)/);
 assert.match(s,/abort.current===controller&&!controller.signal.aborted/);
 assert.match(s,/dispatcher.current.dispatch\(command/);
 assert.match(s,/setWaitingRevision\(receipt.revision\)/);
});
