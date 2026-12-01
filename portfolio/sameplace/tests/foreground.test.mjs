import assert from "node:assert/strict";
import {test} from "node:test";
import {foregroundMask,fillForegroundAlpha} from "../../../frontend/public/sameplace-effects/foreground.mjs";
const a={width:2,height:2},b={width:2,height:2};
test("single channel means foreground; two channels prefer explicit person label",()=>{
  assert.equal(foregroundMask([a]),a);
  assert.equal(foregroundMask([a,b]),b);
  assert.equal(foregroundMask([a,b],["person","background"]),a);
});
test("confidence mask preserves person and soft edge, removes background",()=>{
  const rgba=new Uint8ClampedArray(20);
  fillForegroundAlpha(new Float32Array([0,.25,.5,.75,1]),rgba);
  assert.deepEqual([rgba[3],rgba[7],rgba[11],rgba[15],rgba[19]],[0,0,128,255,255]);
});
test("invalid masks fail closed",()=>{
  assert.throws(()=>foregroundMask([]));assert.throws(()=>foregroundMask([{width:0,height:1}]));
  assert.throws(()=>fillForegroundAlpha([NaN],new Uint8ClampedArray(4)));
  assert.throws(()=>fillForegroundAlpha([1],new Uint8ClampedArray(8)));
});
