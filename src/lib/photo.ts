/** Longest side of a stored photo. Enough for a card at 2x; a phone photo shrinks ~20x. */
const MAX_SIDE = 1600;
/** Biggest original we'll try to decode; the server's limit applies to the re-encoded file. */
const MAX_INPUT_BYTES = 25 * 1024 * 1024;

/**
 * Re-encodes a chosen photo in the browser before upload: scaled down, and
 * drawn onto a fresh canvas so EXIF metadata (GPS location of the user's
 * home, camera serial) never leaves the device.
 */
export async function preparePhoto(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file (JPEG, PNG or WebP).");
  if (file.size > MAX_INPUT_BYTES) throw new Error("That image is too large. Choose one under 25 MB.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("That image can't be read. Try a JPEG, PNG or WebP.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const encode = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
  // Safari before 17 can't encode WebP and silently returns PNG; JPEG is the fallback.
  const webp = await encode("image/webp");
  const blob = webp?.type === "image/webp" ? webp : await encode("image/jpeg");
  if (!blob) throw new Error("That image can't be read. Try a JPEG, PNG or WebP.");
  return blob;
}

/** Uploads straight to Convex file storage and returns the file's id. */
export async function uploadPhoto(uploadUrl: string, blob: Blob) {
  const response = await fetch(uploadUrl, { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
  if (!response.ok) throw new Error("The photo didn't upload. Please try again.");
  const { storageId } = (await response.json()) as { storageId: string };
  return storageId;
}
