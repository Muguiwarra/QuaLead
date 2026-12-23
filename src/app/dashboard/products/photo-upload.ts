import { fmt } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries/en";
import { uploadProductImage } from "./actions";

const MAX_SIDE = 1600;

/** Resizes to max 1600px and re-encodes as JPEG (WhatsApp accepts JPEG/PNG up to 5MB). */
export async function compressImage(file: File, t: Dictionary): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(fmt(t.photos.unsupported, { file: file.name }));
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff"; // transparent PNGs get a white background
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error(fmt(t.photos.processFailed, { file: file.name }));
  return blob;
}

/** Compresses and uploads photos one by one. Returns the error messages (empty = all good). */
export async function uploadPhotos(
  productId: string,
  files: File[],
  t: Dictionary,
  onProgress?: (done: number, total: number) => void,
): Promise<string[]> {
  const errors: string[] = [];
  for (const [i, file] of files.entries()) {
    onProgress?.(i, files.length);
    try {
      const blob = await compressImage(file, t);
      const fd = new FormData();
      fd.append("file", blob, file.name.replace(/\.\w+$/, "") + ".jpg");
      const res = await uploadProductImage(productId, fd);
      if (res.error) errors.push(`${file.name}: ${res.error}`);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  onProgress?.(files.length, files.length);
  return errors;
}
