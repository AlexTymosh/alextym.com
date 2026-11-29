/** Trust boundary for browser-local decorative media. No storage, React or network. */
const MIB = 1024 * 1024;
const VIDEO_MAX = 3 * MIB;
const IMAGE_INPUT_MAX = 8 * MIB;
const IMAGE_STORED_MAX = MIB;
const MAX_WIDTH = 1280;
const MAX_HEIGHT = 720;
const MAX_PIXELS = 24_000_000;
export type MediaKind = "image" | "video";
type MediaType = "image/jpeg" | "image/png" | "image/webp" | "video/mp4" | "video/webm";
export type LocalAsset = { key: string; blob: Blob; kind: MediaKind; opacity: number };
// Only the validator below may construct a checked media value.
const checked = Symbol("checked backdrop media");
type CheckedMedia = { readonly [checked]: true; readonly blob: Blob; readonly kind: MediaKind };

function matches(bytes: Uint8Array, offset: number, signature: readonly number[]): boolean {
  return bytes.length >= offset + signature.length && signature.every((byte, i) => bytes[offset + i] === byte);
}

function detectType(bytes: Uint8Array, total: number): MediaType | null {
  if (matches(bytes, 0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (matches(bytes, 0, [137, 80, 78, 71, 13, 10, 26, 10]) && matches(bytes, 12, [73, 72, 68, 82])) return "image/png";
  if (matches(bytes, 0, [82, 73, 70, 70]) && matches(bytes, 8, [87, 69, 66, 80]) &&
      (matches(bytes, 12, [86, 80, 56, 32]) || matches(bytes, 12, [86, 80, 56, 76]) || matches(bytes, 12, [86, 80, 56, 88]))) return "image/webp";
  // MP4: require a conventional leading file-type box, bounded by the file size.
  if (bytes.length >= 16 && matches(bytes, 4, [102, 116, 121, 112])) {
    const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
    if (size >= 16 && size <= total && size % 4 === 0) return "video/mp4";
  }
  // EBML header is a preliminary container check, not codec or DocType validation.
  if (matches(bytes, 0, [0x1a, 0x45, 0xdf, 0xa3])) return "video/webm";
  return null;
}

/** Check size, exact MIME and initial bytes; the browser decoder checks actual media. */
export async function checkMedia(blob: unknown, stored = false): Promise<CheckedMedia> {
  if (!(blob instanceof Blob) || blob.size === 0) throw new Error("invalid media");
  const type = blob.type;
  const kind = type === "video/mp4" || type === "video/webm" ? "video" :
    type === "image/jpeg" || type === "image/png" || type === "image/webp" ? "image" : null;
  if (!kind || blob.size > (kind === "video" ? VIDEO_MAX : stored ? IMAGE_STORED_MAX : IMAGE_INPUT_MAX)) {
    throw new Error("media type or size");
  }
  const bytes = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
  const detected = detectType(bytes, blob.size);
  if (detected !== type) throw new Error("media signature");
  // Drop filename and untrusted metadata. Force the MIME to the matched allowlisted value.
  return { [checked]: true, blob: new Blob([blob], { type: detected }), kind };
}

export function validOpacity(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100;
}

/** IndexedDB records are data, not trusted capabilities. Reject unexpected shape and kind. */
export async function readStoredAsset(value: unknown, key: string): Promise<LocalAsset> {
  if (!value || typeof value !== "object") throw new Error("invalid asset");
  const record = value as Partial<LocalAsset>;
  if (record.key !== key || !validOpacity(record.opacity) || (record.kind !== "video" && record.kind !== "image")) {
    throw new Error("invalid asset fields");
  }
  const media = await checkMedia(record.blob, true);
  if (media.kind !== record.kind) throw new Error("invalid asset kind");
  return { key, kind: media.kind, blob: media.blob, opacity: record.opacity };
}

/** Browser-minted, same-origin blob URL only. Never accept a caller-supplied URL. */
export function mediaObjectUrl(media: CheckedMedia): { url: string; release: () => void } {
  if (media[checked] !== true) throw new Error("unchecked media");
  const raw = URL.createObjectURL(media.blob);
  let released = false;
  const release = () => { if (!released) { released = true; URL.revokeObjectURL(raw); } };
  try {
    const parsed = new URL(raw);
    const prefix = `blob:${window.location.origin}/`;
    // Object URL format is an origin plus an opaque UUID. Reject noncanonical or opaque origins.
    if (window.location.origin === "null" || parsed.protocol !== "blob:" || parsed.origin !== window.location.origin ||
        !raw.startsWith(prefix) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw.slice(prefix.length))) {
      throw new Error("invalid object URL");
    }
    // Context-specific URL encoding, not HTML sanitization. Canonical browser URLs must be unchanged.
    const url = encodeURI(raw);
    if (url !== raw) throw new Error("noncanonical object URL");
    return { url, release };
  } catch (error) {
    release();
    throw error;
  }
}

export function validVideoMetadata(duration: number, width: number, height: number): boolean {
  return Number.isFinite(duration) && duration > 0 && duration <= 10 &&
    Number.isInteger(width) && width > 0 && width <= MAX_WIDTH &&
    Number.isInteger(height) && height > 0 && height <= MAX_HEIGHT;
}

/** Only the inert native video decoder sees the URL; never create HTML from file data. */
function probeVideo(media: CheckedMedia): Promise<void> {
  return new Promise((resolve, reject) => {
    const video: HTMLVideoElement = document.createElement("video");
    const source = mediaObjectUrl(media);
    let finished = false;
    const timer = setTimeout(() => finish(false), 5000);
    function finish(ok: boolean) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      try { video.removeAttribute("src"); video.load(); }
      catch { ok = false; }
      finally { source.release(); }
      if (ok) resolve(); else reject(new Error("invalid video metadata"));
    }
    video.preload = "metadata";
    video.muted = true;
    video.onloadedmetadata = () => finish(validVideoMetadata(video.duration, video.videoWidth, video.videoHeight));
    video.onerror = () => finish(false);
    try { video.src = source.url; }
    catch { finish(false); }
  });
}

export async function prepareBackdrop(key: string, file: File, opacity: number): Promise<LocalAsset> {
  if (!validOpacity(opacity)) throw new Error("opacity");
  const media = await checkMedia(file);
  if (media.kind === "video") {
    await probeVideo(media);
    return { key, blob: media.blob, kind: "video", opacity };
  }
  const bitmap = await createImageBitmap(media.blob);
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > MAX_PIXELS) throw new Error("image dimensions");
    const scale = Math.min(1, MAX_WIDTH / bitmap.width, MAX_HEIGHT / bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const encoded = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", .75));
    const output = await checkMedia(encoded, true);
    if (output.kind !== "image") throw new Error("image encoder");
    return { key, blob: output.blob, kind: "image", opacity };
  } finally { bitmap.close(); }
}
