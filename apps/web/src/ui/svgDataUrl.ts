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
