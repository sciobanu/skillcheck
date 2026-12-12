/** A drawing's SVG as an image data URL, with the SVG namespace added when the file left it out. */
export function svgDataUrl(svg: string): string {
  const s = svg.trim();
  const withNs = /^<svg[^>]*\sxmlns=/.test(s) ? s : s.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withNs)}`;
}

/** Width and height from the SVG's viewBox, or null when it has none that can be read. */
export function viewBoxSize(svg: string): { width: number; height: number } | null {
  const m = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/.exec(svg);
  const width = Number(m?.[1]);
  const height = Number(m?.[2]);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** A drawing as a PNG picture and its size in pixels. */
export type Drawing = { dataUrl: string; width: number; height: number };

/**
 * Draws an SVG on a white canvas 1200 px wide (sharp in print) and returns it as a PNG, or null when the browser
 * can't draw it. Used for the PDF report and to check the drawings of an uploaded file.
 */
export async function drawSvg(svg: string, timeoutMs = 3000): Promise<Drawing | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const img = new Image();
    img.src = svgDataUrl(svg);
    // A drawing the browser can't load in time counts as one it can't draw.
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("timeout")), timeoutMs)));
    await Promise.race([img.decode(), late]);
    const size = viewBoxSize(svg) ?? { width: img.naturalWidth, height: img.naturalHeight };
    if (!size.width || !size.height) return null;
    // 1200 px wide, at most 3600 px high (a very tall drawing is narrower), never 0: a browser can't draw a canvas
    // beyond its limits and returns an empty picture, which would stop the whole report.
    let width = 1200;
    let height = Math.round((width * size.height) / size.width);
    if (height > 3600) {
      width = Math.round((3600 * size.width) / size.height);
      height = 3600;
    }
    width = Math.max(1, width);
    height = Math.max(1, height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/png");
    return dataUrl.startsWith("data:image/png;base64,") && dataUrl.length > 100 ? { dataUrl, width, height } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
