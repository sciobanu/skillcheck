const TYPES = ["image/png", "image/jpeg", "image/webp"];
/** The server's limit; a larger body would only get its generic "too large" answer. */
const MAX_BYTES = 200 * 1024;
const NOT_AN_IMAGE = "Choose a PNG, JPEG or WebP image.";

/** Checks a chosen logo file and reads it for upload; refuses the wrong kind or size before anything is sent. */
export async function readLogo(file: File): Promise<{ dataUrl: string; width: number; height: number }> {
  if (!TYPES.includes(file.type)) throw new Error(NOT_AN_IMAGE);
  if (file.size > MAX_BYTES) throw new Error("The logo can be at most 200 KB.");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(NOT_AN_IMAGE);
  }
  const { width, height } = bitmap;
  bitmap.close();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("The file could not be read. Try again."));
    reader.readAsDataURL(file);
  });
  return { dataUrl, width, height };
}
