// MediaPipe selfie models may return one foreground probability mask or two class masks.
export function foregroundMask(masks, labels = []) {
  if (!Array.isArray(masks) || ![1, 2].includes(masks.length)) throw new Error("Unexpected segmentation classes");
  const person = labels.length === masks.length ? labels.findIndex(label => /^(person|selfie|foreground|human)$/i.test(label.trim())) : -1;
  const mask = masks[masks.length === 1 ? 0 : person >= 0 && person < masks.length ? person : 1];
  if (!mask || !Number.isInteger(mask.width) || !Number.isInteger(mask.height) || mask.width < 1 || mask.height < 1 || mask.width * mask.height > 1920 * 1080) throw new Error("Invalid segmentation dimensions");
  return mask;
}
export function fillForegroundAlpha(values, rgba) {
  if (!values.length || rgba.length !== values.length * 4) throw new Error("Invalid segmentation size");
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error("Invalid segmentation probability");
    const t = Math.max(0, Math.min(1, (value - 0.25) / 0.5));
    rgba[i * 4 + 3] = Math.round(255 * t * t * (3 - 2 * t));
  }
}
