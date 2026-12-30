// Opt-in isolated browser proof for M01; not the production MeshProvider.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {setupMusicSpike} from './music-spike-page.mjs';
import {waitForEvidence, stereoProgress, pauseProgress, sourceSignal} from './music-spike-sampling.mjs';

const requireHost = createRequire(fileURLToPath(new URL('../../../../frontend/package.json', import.meta.url)));
const {chromium} = requireHost('@playwright/test');
const browser = await chromium.launch({headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio']});
const contexts = [];
const origin = 'http://127.0.0.1:8765/';
try {
  for (const publisher of [true, false]) {
    const context = await browser.newContext();
    contexts.push(context);
    await context.route('**/*', route => route.request().url() === origin ? route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Music spike</title>'}) : route.abort());
    const page = await context.newPage();
    await page.goto(origin);
    await page.evaluate(setupMusicSpike, {publisher});
  }
  const [sender, receiver] = contexts.map(c => c.pages()[0]);
  console.log('Checking local synthetic source and analyzer...');
  const local = await waitForEvidence('Local source calibration',
    () => sender.evaluate(() => window.musicSpike.localSample()),
    (_before, after) => sourceSignal(after), {timeoutMs: 5000});
  console.log('PASS local source calibration');
  const offer = await sender.evaluate(() => window.musicSpike.offer());
  const answer = await receiver.evaluate(offer => window.musicSpike.answer(offer), offer);
  await sender.evaluate(answer => window.musicSpike.accept(answer), answer);
  await receiver.waitForFunction(() => window.musicSpike.connection() === 'connected', null, {timeout: 15000});
  const mapping = await receiver.evaluate(() => window.musicSpike.mapping());
  assert.deepEqual(mapping.map(x => x.role), ['voice', 'camera', 'music']);
  assert.equal(new Set(mapping.map(x => x.mid)).size, 3);
  assert.deepEqual(await sender.evaluate(() => window.musicSpike.mapping()), mapping);
  const read = () => receiver.evaluate(() => window.musicSpike.sample());
  console.log('Checking initial stereo and voice RTP...');
  const initial = await waitForEvidence('Initial stereo', read, stereoProgress);
  console.log('PASS initial stereo and voice RTP');
  await sender.evaluate(() => window.musicSpike.publish(false));
  await new Promise(resolve => setTimeout(resolve, 1200));
  console.log('Checking music RTP stops while voice continues...');
  const paused = await waitForEvidence('Music detached, voice continuous', read, pauseProgress);
  console.log('PASS music detached, voice continuous');
  await sender.evaluate(() => window.musicSpike.publish(true));
  console.log('Checking resumed stereo on same negotiated roles...');
  // The RTP object may be new after replaceTrack(null) / replaceTrack(track).
  // Establish a fresh baseline, then require growth AND decoded stereo twice.
  const resumed = await waitForEvidence('Music resumes in stereo', read, stereoProgress);
  console.log('PASS resumed stereo and voice RTP');
  assert.deepEqual(await receiver.evaluate(() => window.musicSpike.mapping()), mapping);
  console.log(JSON.stringify({browser: browser.version(), mapping, local, initial, paused, resumed, status: 'passed'}, null, 2));
} finally {
  await Promise.allSettled(contexts.flatMap(c => c.pages().map(p => p.evaluate(() => window.musicSpike?.close()))));
  await browser.close();
}
