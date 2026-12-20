export interface OptimizeImageResult {
  file: File;
  originalBytes: number;
  finalBytes: number;
  compressed: boolean;
}

const MAX_DIMENSION_PX = 1200;
const WEBP_QUALITY = 0.82;
const SKIP_UNDER_BYTES = 75 * 1024;

function replaceExtension(name: string, nextExt: string): string {
  const base = name.replace(/\.[^.]+$/, "");
  return `${base || "image"}.${nextExt}`;
}

/**
 * Resizes oversized photos and compresses JPEG/PNG/WebP images to WebP
 * in the browser before uploading to Firebase Storage.
 * Returns the original file unchanged for SVGs, GIFs, small assets, or
 * if compression does not reduce file size.
 */
export async function optimizeImageForUpload(
  file: File,
  options?: { maxDimension?: number; quality?: number }
): Promise<OptimizeImageResult> {
  const originalBytes = file.size;
  const compressible =
    file.type === "image/jpeg" || file.type === "image/png" || file.type === "image/webp";

  if (!compressible || typeof document === "undefined" || file.size <= SKIP_UNDER_BYTES) {
    return { file, originalBytes, finalBytes: originalBytes, compressed: false };
  }

  const maxDim = options?.maxDimension ?? MAX_DIMENSION_PX;
  const quality = options?.quality ?? WEBP_QUALITY;

  let objectUrl = "";
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed"));
      el.src = objectUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) {
      return { file, originalBytes, finalBytes: originalBytes, compressed: false };
    }

    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { file, originalBytes, finalBytes: originalBytes, compressed: false };
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/webp", quality)
    );

    if (!blob || blob.size === 0 || blob.size >= originalBytes) {
      return { file, originalBytes, finalBytes: originalBytes, compressed: false };
    }

    const optimizedFile = new File([blob], replaceExtension(file.name, "webp"), {
      type: "image/webp",
      lastModified: Date.now(),
    });
    return {
      file: optimizedFile,
      originalBytes,
      finalBytes: optimizedFile.size,
      compressed: true,
    };
  } catch {
    return { file, originalBytes, finalBytes: originalBytes, compressed: false };
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
