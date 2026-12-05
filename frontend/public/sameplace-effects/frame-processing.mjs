// Pure geometry, mask stabilization and rate control shared by all sender modes.
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
export function frameSize(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 2 || height < 2) throw new Error("Invalid camera dimensions");
  const scale = Math.min(1, 640 / Math.max(width, height), Math.sqrt(230400 / (width * height)));
  const even = x => Math.max(2, Math.floor(x / 2) * 2);
  return {width: even(width * scale), height: even(height * scale)};
}

// Reuse bounded native-mask buffers; never retain MediaPipe-owned arrays.
export function createMaskStabilizer() {
  let w = 0, h = 0, previous, filtered, initialized = false;
  return {
    reset() { initialized = false; },
    apply(values, width, height) {
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height !== values.length || values.length > 1920 * 1080) throw new Error("Invalid mask dimensions");
      if (w !== width || h !== height || !previous || !filtered) {
        w = width; h = height; previous = new Float32Array(values.length); filtered = new Float32Array(values.length); initialized = false;
      }
      for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i]) || values[i] < 0 || values[i] > 1) throw new Error("Invalid segmentation probability");
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, v = values[i];
        const left = values[x ? i - 1 : i], right = values[x + 1 < w ? i + 1 : i];
        const up = values[y ? i - w : i], down = values[y + 1 < h ? i + w : i];
        const neighbor = (left + right + up + down) * .25;
        // Suppress isolated specks, not connected thin features; only soften uncertain edges.
        const isolated = v > .55 && Math.max(left, right, up, down) < .16;
        const spatial = isolated ? 0 : v > .12 && v < .88 ? v * .78 + neighbor * .22 : v;
        const delta = Math.abs(spatial - previous[i]);
        // Confident background clears immediately; large changes respond quickly to motion.
        const weight = delta > .35 ? .88 : delta > .15 ? .65 : .32;
        filtered[i] = !initialized || spatial <= .12 ? spatial : previous[i] + weight * (spatial - previous[i]);
      }
      previous.set(filtered); initialized = true;
      return filtered;
    },
  };
}

export function createRateController() {
  const intervals = [1000 / 12, 125, 1000 / 6];
  let level = 0, average = 0, count = 0, slow = 0, fast = 0, last = null, fps = 0;
  return {
    interval() { return intervals[level]; },
    record(ms, time) {
      average = count ? .8 * average + .2 * ms : ms;
      if (last !== null && time > last) { const instant = 1000 / (time - last); fps = fps ? .8 * fps + .2 * instant : instant; }
      last = time; count++;
      slow = average > intervals[level] * .72 ? slow + 1 : 0;
      fast = level > 0 && average < intervals[level - 1] * .45 ? fast + 1 : 0;
      if (slow >= 5 && level < intervals.length - 1) { level++; slow = fast = 0; }
      else if (fast >= 24 && level > 0) { level--; slow = fast = 0; }
    },
    diagnostics() { return {processingMs: Math.round(average * 10) / 10, effectFps: Math.round(clamp(fps, 0, 12) * 10) / 10, targetFps: [12, 8, 6][level]}; },
  };
}
