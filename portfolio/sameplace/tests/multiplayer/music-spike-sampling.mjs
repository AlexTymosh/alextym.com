// Test-only RTP observation. Compare counters within one stats object lifetime.
import {setTimeout as delay} from 'node:timers/promises';

const key = s => `${s.id}:${s.ssrc}`;
const records = role => new Map((role?.streams ?? []).map(s => [key(s), s.bytes]));
export function receivedGrowth(before, after) {
  const old = records(before);
  return (after?.streams ?? []).some(s => old.has(key(s)) && s.bytes > old.get(key(s)));
}
export function musicQuiet(before, after) {
  const old = records(before);
  // Disappearing stats are allowed; a newly observed positive counter is not
  // quiet until a subsequent interval confirms that it is stationary.
  return (after?.streams ?? []).every(s => s.bytes <= (old.get(key(s)) ?? 0));
}
export function stereoTones(sample) {
  const [ll, lr, rl, rr] = sample.music?.tones ?? [];
  return [ll, lr, rl, rr].every(v => Number.isFinite(v)) &&
    ll > -65 && rr > -65 && ll - lr > 12 && rr - rl > 12;
}
export const sourceSignal = sample => sample.contextState === 'running' &&
  Number.isFinite(sample.voice?.tone) && sample.voice.tone > -65 && stereoTones(sample);
export const voiceProgress = (before, after) => receivedGrowth(before.voice, after.voice) && Number.isFinite(after.voice?.tone) && after.voice.tone > -65;
export const stereoProgress = (before, after) => voiceProgress(before, after) &&
  receivedGrowth(before.music, after.music) && stereoTones(after);
export const pauseProgress = (before, after) => voiceProgress(before, after) && musicQuiet(before.music, after.music);

// The exact awaited sample that satisfies the predicate is returned. Never
// compare a fresh post-wait sample or rely on truthiness of an async predicate.
export async function waitForEvidence(label, read, predicate, {timeoutMs = 15000, intervalMs = 500, consecutive = 2} = {}) {
  const deadline = performance.now() + timeoutMs;
  let previous = await read(), current = previous, streak = 0;
  while (performance.now() < deadline) {
    await delay(intervalMs);
    current = await read();
    if (performance.now() > deadline) break;
    streak = predicate(previous, current) ? streak + 1 : 0;
    if (streak >= consecutive) return {before: previous, after: current, consecutive: streak};
    previous = current;
  }
  throw Error(`${label}: no verified evidence within ${timeoutMs} ms; last samples: ${JSON.stringify({previous, current, streak})}`);
}
