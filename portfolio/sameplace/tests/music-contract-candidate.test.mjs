import assert from 'node:assert/strict';
import {test} from 'node:test';
import {negotiateLayout, roleMap, matchesPublisherProof, recoveryDecision, validTrack} from './music-contract-candidate.mjs';
import {receivedGrowth, musicQuiet, stereoProgress, pauseProgress, waitForEvidence, sourceSignal} from './multiplayer/music-spike-sampling.mjs';
const id = c => c.repeat(32);
const legacy = [{mid: '0', kind: 'audio'}, {mid: '1', kind: 'video'}];
const music = [...legacy, {mid: '2', kind: 'audio'}];
const proof = {meeting_id:id('a'), location_id:'lounge', connection_id:id('b'), membership_id:id('c'), publisher_generation:id('d'), playback_epoch:4};
test('only two explicit capable peers with feature enabled negotiate music', () => {
  for (const enabled of [true,false]) for (const a of [undefined,1,2]) for (const b of [undefined,1,2]) assert.equal(negotiateLayout(enabled,a,b), enabled && a===2 && b===2 ? 2 : 1);
  for (const bad of [null,0,3,'2',{},[]]) assert.equal(negotiateLayout(true,bad,2),null);
});
test('legacy and music map by negotiated MID and expected kind', () => {
  assert.deepEqual([...roleMap(1,legacy)], [['voice','0'],['camera','1']]);
  assert.deepEqual([...roleMap(2,music)], [['voice','0'],['camera','1'],['music','2']]);
  assert.equal(roleMap(1,music),null); assert.equal(roleMap(2,legacy),null);
});
test('reject bad MID, kind, order, extra and duplicate transceiver', () => {
  for (const bad of [[...legacy,{mid:'0',kind:'audio'}],[...legacy,{mid:null,kind:'audio'}],[...legacy,{mid:'2',kind:'video'}],[music[1],music[0],music[2]],[...music,music[2]],[...legacy,{mid:'2',kind:'audio',role:'voice'}]]) assert.equal(roleMap(2,bad),null);
  assert.equal(roleMap('2',music),null);
});
test('publisher readiness uses exact current server proof', () => {
  assert.ok(matchesPublisherProof(proof,{...proof}));
  for (const key of Object.keys(proof)) assert.equal(matchesPublisherProof(proof,{...proof,[key]:null}),false);
  assert.equal(matchesPublisherProof(proof,{...proof,playback_epoch:3}),false);
  assert.equal(matchesPublisherProof(proof,{...proof,location_id:'gossip'}),false);
  assert.equal(matchesPublisherProof(proof,{...proof,extra:true}),false);
  assert.equal(matchesPublisherProof({...proof,playback_epoch:-1},{...proof,playback_epoch:-1}),false);
});
test('recovery deadline wins and late ACK cannot resurrect a superseded source', () => {
  const v={now:100,deadline:30100,current:proof,returned:proof,authorized:true,explicitLeave:false,superseded:false};
  assert.equal(recoveryDecision(v),'resume'); assert.equal(recoveryDecision({...v,returned:null}),'wait');
  assert.equal(recoveryDecision({...v,now:30100}),'fallback');
  assert.equal(recoveryDecision({...v,superseded:true}),'cancel');
  for (const change of [{explicitLeave:true},{authorized:false}]) assert.equal(recoveryDecision({...v,...change}),'fallback');
});
test('track projection rejects unknown fields, paths, handles and unbounded text', () => {
  const track={track_id:id('a'),title:'Synthetic track',artist:null,duration_ms:1000};
  assert.ok(validTrack(track));
  for(const bad of [{...track,path:'C:/Music/file.mp3'},{...track,handle:{}},{...track,url:'blob:x'},{...track,title:'x'.repeat(257)},{...track,title:'\n'},{...track,duration_ms:-1},{...track,track_id:'file.mp3'}]) assert.equal(validTrack(bad),false);
});

const rtp = (id, bytes, ssrc = 1) => ({streams: [{id, ssrc, bytes}], bytes});
const sample = (v, m, tones = [-20, -80, -80, -20]) => ({voice: {...rtp('voice', v), tone: -25}, music: {...m, tones}});
test('RTP progress compares only the same stats object lifetime', () => {
  assert.ok(receivedGrowth(rtp('old', 500), rtp('old', 600)));
  assert.equal(receivedGrowth(rtp('old', 500), rtp('new', 900)), false);
  assert.equal(receivedGrowth(rtp('old', 500), rtp('old', 900, 2)), false);
  assert.equal(receivedGrowth(rtp('old', 500), rtp('old', 20)), false);
  assert.ok(receivedGrowth(rtp('new', 20), rtp('new', 40)));
});
test('stereo requires real growth and independent decoded tones', () => {
  const previous = sample(20, rtp('music', 100));
  assert.ok(stereoProgress(previous, sample(30, rtp('music', 120))));
  assert.equal(stereoProgress(previous, sample(30, rtp('music', 100))), false);
  assert.equal(stereoProgress(previous, sample(20, rtp('music', 120))), false);
  assert.equal(stereoProgress(previous, sample(30, rtp('music', 120), [-20, -20, -20, -20])), false);
});
test('detach accepts stationary or absent music stats but not new or growing RTP', () => {
  const previous = sample(20, rtp('music', 100));
  assert.ok(pauseProgress(previous, sample(30, rtp('music', 100))));
  assert.ok(pauseProgress(previous, sample(30, {streams: [], bytes: 0})));
  assert.equal(musicQuiet(previous.music, rtp('new', 5)), false);
  assert.equal(pauseProgress(previous, sample(30, rtp('music', 101))), false);
  assert.equal(pauseProgress(previous, sample(20, rtp('music', 100))), false);
});
test('poll waits for two exact successful samples after new RTP lifetime', async () => {
  const sequence = [sample(10, rtp('old', 1000)), sample(20, rtp('new', 20)), sample(30, rtp('new', 30)), sample(40, rtp('new', 40))];
  let reads = 0;
  const evidence = await waitForEvidence('resume', async () => sequence[reads++], stereoProgress, {timeoutMs: 1000, intervalMs: 1});
  assert.equal(reads, 4);
  assert.equal(evidence.after, sequence[3]);
  assert.equal(evidence.before, sequence[2]);
  assert.equal(evidence.consecutive, 2);
});
test('poll fails instead of accepting a truthy pending promise or stale RTP', async () => {
  const stale = sample(10, rtp('music', 100));
  await assert.rejects(waitForEvidence('stale', async () => stale, stereoProgress, {timeoutMs: 30, intervalMs: 1}), /no verified evidence/);
});

test('source calibration rejects silence, stopped contexts and nonfinite values', () => {
  const ready = {...sample(20, rtp('music', 100)), contextState: 'running'};
  assert.ok(sourceSignal(ready));
  assert.equal(sourceSignal({...ready, contextState: 'suspended'}), false);
  assert.equal(sourceSignal({...ready, voice: {tone: null}}), false);
  assert.equal(sourceSignal({...ready, voice: {tone: -160}}), false);
  for (const tones of [[-160,-160,-160,-160], [null,null,null,null], [Infinity,-80,-80,-20], [-20,-20,-20,-20]]) {
    assert.equal(sourceSignal({...ready, music: {tones}}), false);
  }
  assert.ok(sourceSignal({...ready, music: {tones: [-20,-160,-160,-20]}}));
});
test('remote RTP growth alone cannot pass decoded signal gate', () => {
  const before = sample(10, rtp('music', 100));
  const after = sample(20, rtp('music', 200), [-160,-160,-160,-160]);
  assert.equal(stereoProgress(before, after), false);
  assert.equal(stereoProgress(before, {...sample(20, rtp('music', 200)), voice: {...after.voice, tone: null}}), false);
});
