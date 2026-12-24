// How a text is dressed: { line, lineColor, shadow, shadowColor, back, backColor }. The amounts go from 0 (none) up;
// a colour of null is black or white, whichever stands out from the letters.

export const PLAIN = { line: 0, lineColor: null, shadow: 0, shadowColor: null, back: 0, backColor: null };
export const MOST = { line: 0.4, shadow: 1, back: 1 };
/** Texts from earlier versions have one `style` in place of a look. */
const STYLES = { outline: { line: 0.14 }, shadow: { shadow: 0.5 }, box: { back: 1 } };
export const lookOf = (t) => ({ ...PLAIN, ...(t.look ?? STYLES[t.style]) });
export function against(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.3 + g * 0.6 + b * 0.1 < 128 ? '#ffffff' : '#000000';
}
/**
 * Draws lines of text with their outline and shadow. The context already has its font and alignment; `at(i)` gives where line i goes.
 * px is the letter size in the context's own units, `scale` how many real pixels one of them is: a canvas does not scale shadows.
 */
export function drawWords(c, lines, at, { color, look, px, weight = 0, scale = 1 }) {
  const other = against(color), outer = look.line * px + weight;
  c.lineJoin = 'round';
  lines.forEach((line, i) => {
    const [x, y] = at(i);
    if (look.shadow) {
      c.shadowColor = `${look.shadowColor ?? other}cc`;
      c.shadowBlur = look.shadow * px * 0.24 * scale;
      c.shadowOffsetX = c.shadowOffsetY = look.shadow * px * 0.12 * scale;
    }
    // Only what is drawn first casts the shadow, so it never falls on the letters themselves.
    const stroke = (style, width) => { c.strokeStyle = style; c.lineWidth = width; c.strokeText(line, x, y); c.shadowColor = 'transparent'; };
    if (look.line) stroke(look.lineColor ?? other, outer);
    if (weight) stroke(color, weight);
    c.fillStyle = color;
    c.fillText(line, x, y);
    c.shadowColor = 'transparent';
  });
}
