// WCAG 2 contrast ratio of two #rrggbb colours (1 to 21).
const luminance = (hex: string): number => {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const toHex = (n: number): string => Math.round(n).toString(16).padStart(2, "0");

/** `hex` moved `amount` (0 to 1) of the way towards `to` (#rrggbb). */
export function mix(hex: string, to: string, amount: number): string {
  const a = parseInt(hex.slice(1), 16);
  const b = parseInt(to.slice(1), 16);
  const ch = (shift: number) => ((a >> shift) & 255) * (1 - amount) + ((b >> shift) & 255) * amount;
  return `#${toHex(ch(16))}${toHex(ch(8))}${toHex(ch(0))}`;
}

/** `fg` nudged towards black (or white) in small steps until it reaches `min`:1 on `bg`; unchanged if it already does. */
export function readableOn(fg: string, bg: string, towards: "#000000" | "#ffffff", min = 4.5): string {
  let out = fg;
  for (let i = 1; contrast(out, bg) < min && i <= 20; i++) out = mix(fg, towards, i * 0.05);
  return out;
}
