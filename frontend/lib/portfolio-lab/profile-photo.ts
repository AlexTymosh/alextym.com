// Only the 320px crop leaves the browser. Bound the original and the editable
// copy separately, so phone photos do not have to fit the API upload limit.
export const MAX_PHOTO_MB = 20;
export const MAX_PHOTO_MP = 64;
const WORKING_PIXELS = 4_000_000;
const WORKING_EDGE = 4096;

export class PhotoError extends Error {}

// File.type can be absent or generic. Check the signature and let the image
// decoder validate the content before exposing any pixels to the editor.
function photoType(header: Uint8Array) {
  const matches = (offset: number, bytes: number[]) =>
    bytes.every((byte, index) => header[offset + index] === byte);
  if (matches(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (matches(0, [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])) return "image/png";
  if (matches(0, [0x52, 0x49, 0x46, 0x46]) && matches(8, [0x57, 0x45, 0x42, 0x50])) return "image/webp";
  throw new PhotoError("Choose a PNG, JPEG or WebP photo. Check the file format.");
}

export async function prepareProfilePhoto(file: File, signal: AbortSignal): Promise<HTMLCanvasElement> {
  if (file.size > MAX_PHOTO_MB * 1_000_000) {
    throw new PhotoError(`This photo exceeds ${MAX_PHOTO_MB} MB. Choose a smaller copy.`);
  }
  const type = photoType(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  signal.throwIfAborted();
  const image = new Image();
  image.decoding = "async";
  const url = URL.createObjectURL(file.slice(0, file.size, type));
  let rejectLoad: (reason: unknown) => void;
  const cancel = () => {
    image.removeAttribute("src");
    rejectLoad(signal.reason);
  };
  try {
    await new Promise<void>((resolve, reject) => {
      rejectLoad = reject;
      signal.addEventListener("abort", cancel, { once: true });
      image.onload = () => resolve();
      image.onerror = () => reject(new PhotoError("This photo could not be opened. Try another copy."));
      image.src = url;
    });
    signal.throwIfAborted();
    // Both the intrinsic dimensions and drawImage use the browser's EXIF
    // orientation. Do not rotate the image a second time.
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height) throw new PhotoError("This photo could not be opened. Try another copy.");
    if (width * height > MAX_PHOTO_MP * 1_000_000) {
      throw new PhotoError(`This photo is ${width} × ${height}. Choose a photo up to ${MAX_PHOTO_MP} megapixels.`);
    }
    const scale = Math.min(1, WORKING_EDGE / Math.max(width, height), Math.sqrt(WORKING_PIXELS / (width * height)));
    const copy = document.createElement("canvas");
    copy.width = Math.max(1, Math.floor(width * scale));
    copy.height = Math.max(1, Math.floor(height * scale));
    const context = copy.getContext("2d");
    if (!context) throw new PhotoError("The photo editor is unavailable. Reload the page and try again.");
    await image.decode();
    signal.throwIfAborted();
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, copy.width, copy.height);
    return copy;
  } finally {
    signal.removeEventListener("abort", cancel);
    image.onload = image.onerror = null;
    image.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
}
