// Colours are '#rrggbb'. h is 0..360, s and v are 0..1.

export function toHsv(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255), v = Math.max(r, g, b), d = v - Math.min(r, g, b);
  const h = !d ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: v ? d / v : 0, v };
}
export function toHex({ h, s, v }) {
  const part = (n) => { const k = (n + h / 60) % 6; return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255).toString(16).padStart(2, '0'); };
  return `#${part(5)}${part(3)}${part(1)}`;
}
/** What someone typed as a colour, or null: ff5a3c, #FF5A3C or #f53. */
export function readHex(text) {
  const t = text.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{6}$/.test(t)) return `#${t}`;
  return /^[0-9a-f]{3}$/.test(t) ? `#${[...t].map((c) => c + c).join('')}` : null;
}
