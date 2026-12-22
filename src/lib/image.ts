/** Downscale user-picked images to small JPEG data URLs for chat transport. */

export const MAX_IMAGE_DIM = 960;
export const JPEG_QUALITY = 0.72;
/** Cap on the base64 data URL length sent over the VDO data channel. */
export const MAX_IMAGE_DATAURL_LENGTH = 262_144;

export function computeTargetSize(
  width: number,
  height: number,
  maxDim: number,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 1, height: 1 };
  const scale = Math.min(1, maxDim / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

const ATTEMPTS: Array<{ maxDim: number; quality: number }> = [
  { maxDim: MAX_IMAGE_DIM, quality: JPEG_QUALITY },
  { maxDim: 800, quality: 0.62 },
  { maxDim: 640, quality: 0.52 },
  { maxDim: 480, quality: 0.42 },
];

async function loadBitmap(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(file);
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasToDataUrl(
  source: ImageBitmap | HTMLImageElement,
  width: number,
  height: number,
  quality: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      reject(new Error("Canvas unavailable"));
      return;
    }
    ctx.drawImage(source, 0, 0, width, height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Image encoding failed"));
          return;
        }
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Image encoding failed"));
        reader.readAsDataURL(blob);
      },
      "image/jpeg",
      quality,
    );
  });
}

async function encodeBounded(
  source: ImageBitmap | HTMLImageElement,
): Promise<string> {
  const srcW = source.width;
  const srcH = source.height;
  let last = "";
  for (const attempt of ATTEMPTS) {
    const { width, height } = computeTargetSize(srcW, srcH, attempt.maxDim);
    last = await canvasToDataUrl(source, width, height, attempt.quality);
    if (last.length <= MAX_IMAGE_DATAURL_LENGTH) return last;
  }
  throw new Error(
    `Image still too large (${Math.round(last.length / 1024)} KB) — try a smaller image.`,
  );
}

/**
 * Resize/encode an image file to a bounded JPEG data URL.
 * Tries progressively smaller encodings until under the size cap.
 */
export async function fileToChatImage(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("That file is not an image.");
  }
  return encodeBounded(await loadBitmap(file));
}

/**
 * Same bounded encode for an already-decoded data URL (e.g. a screen
 * capture from Electron's desktopCapturer). The input is re-encoded to
 * JPEG at chat size, so capture resolution never hits the wire as-is.
 */
export async function dataUrlToChatImage(dataUrl: string): Promise<string> {
  if (!dataUrl.startsWith("data:image/")) {
    throw new Error("Captured image is not an image.");
  }
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  return encodeBounded(img);
}
