// Shapes on a picture: { type, x1, y1, x2, y2, color, size, scale, angle }. The points say where a shape was drawn;
// scale and angle (degrees) then apply around its middle. `b` is the box around those points: { x, y, w, h }.

export const SIZE = [0.5, 12], SCALE = [0.1, 5];
const rad = (d) => (d * Math.PI) / 180;
/** Where the shape really is: its middle, its scaled size and its angle in radians. */
export const place = (item, b) => ({ cx: b.x + b.w / 2, cy: b.y + b.h / 2, w: b.w * (item.scale ?? 1), h: b.h * (item.scale ?? 1), a: rad(item.angle ?? 0) });
/** A point of the picture as seen from the middle of a shape, along its own axes. */
export function toLocal({ cx, cy, a }, x, y) {
  const dx = x - cx, dy = y - cy, c = Math.cos(a), s = Math.sin(a);
  return [dx * c + dy * s, dy * c - dx * s];
}
/** The upright box around a placed shape. */
export function reachOf({ cx, cy, w, h, a }) {
  const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), rw = w * c + h * s, rh = w * s + h * c;
  return { x: cx - rw / 2, y: cy - rh / 2, w: rw, h: rh };
}
/** New end points after the side `side` (n, s, e, w) is dragged to x, y. The opposite side stays where it is. */
export function dragSide(item, b, side, x, y, min) {
  const p = place(item, b), [lx, ly] = toLocal(p, x, y), scale = item.scale ?? 1;
  let { w, h } = p, mx = 0, my = 0;
  if (side === 'e') { w = Math.max(min, lx + p.w / 2); mx = (w - p.w) / 2; }
  if (side === 'w') { w = Math.max(min, p.w / 2 - lx); mx = (p.w - w) / 2; }
  if (side === 's') { h = Math.max(min, ly + p.h / 2); my = (h - p.h) / 2; }
  if (side === 'n') { h = Math.max(min, p.h / 2 - ly); my = (p.h - h) / 2; }
  const cx = p.cx + mx * Math.cos(p.a) - my * Math.sin(p.a), cy = p.cy + mx * Math.sin(p.a) + my * Math.cos(p.a);
  return { x1: cx - w / scale / 2, y1: cy - h / scale / 2, x2: cx + w / scale / 2, y2: cy + h / scale / 2 };
}
/** An angle in whole degrees from -180 to 180. */
export const turn = (d) => { const n = ((Math.round(d) % 360) + 360) % 360; return n > 180 ? n - 360 : n; };

/** The shapes on offer in both editors. 'line' runs from corner to corner; the others fill the box they are drawn in. */
export const SHAPES = [['rect', 'Rectangle'], ['round', 'Rounded rectangle'], ['oval', 'Oval, or circle with Shift'], ['line', 'Line'], ['triangle', 'Triangle'], ['corner', 'Right triangle'],
  ['diamond', 'Diamond'], ['pentagon', 'Pentagon'], ['hexagon', 'Hexagon'], ['star', 'Star'], ['heart', 'Heart'], ['bubble', 'Speech bubble']];
const ring = (n, inner = 1) => Array.from({ length: inner < 1 ? n * 2 : n }, (_, i, a = (i * Math.PI * 2) / (inner < 1 ? n * 2 : n) - Math.PI / 2, r = i % 2 ? inner : 1) => [Math.cos(a) * r, Math.sin(a) * r]);
/** Stretched so that they touch all four sides of the box. */
const spread = (pts) => {
  const [xs, ys] = [0, 1].map((k) => pts.map((p) => p[k])), [l, t] = [Math.min(...xs), Math.min(...ys)], [w, h] = [Math.max(...xs) - l, Math.max(...ys) - t];
  return pts.map(([x, y]) => [(x - l) / w - 0.5, (y - t) / h - 0.5]);
};
const CORNERS = {
  rect: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]], triangle: [[0, -0.5], [0.5, 0.5], [-0.5, 0.5]], corner: [[-0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]],
  diamond: [[0, -0.5], [0.5, 0], [0, 0.5], [-0.5, 0]], pentagon: spread(ring(5)), hexagon: [[-0.25, -0.5], [0.25, -0.5], [0.5, 0], [0.25, 0.5], [-0.25, 0.5], [-0.5, 0]], star: spread(ring(5, 0.4)),
};
/** Draws the outline of a shape around 0, 0 into anything with moveTo, lineTo, bezierCurveTo and closePath. */
export function trace(p, shape, w, h) {
  const x = w / 2, y = h / 2, K = 0.5523;
  if (shape === 'oval') {
    p.moveTo(0, -y);
    for (const [ax, ay, bx, by, ex, ey] of [[x * K, -y, x, -y * K, x, 0], [x, y * K, x * K, y, 0, y], [-x * K, y, -x, y * K, -x, 0], [-x, -y * K, -x * K, -y, 0, -y]]) p.bezierCurveTo(ax, ay, bx, by, ex, ey);
  } else if (shape === 'round' || shape === 'bubble') {
    const b = shape === 'bubble' ? y - h * 0.22 : y, r = Math.min(w, h) * 0.18, c = r * (1 - K); // a bubble keeps room for its tail
    p.moveTo(-x + r, -y); p.lineTo(x - r, -y); p.bezierCurveTo(x - c, -y, x, -y + c, x, -y + r);
    p.lineTo(x, b - r); p.bezierCurveTo(x, b - c, x - c, b, x - r, b);
    if (shape === 'bubble') { p.lineTo(-w * 0.05, b); p.lineTo(-w * 0.25, y); p.lineTo(-w * 0.22, b); }
    p.lineTo(-x + r, b); p.bezierCurveTo(-x + c, b, -x, b - c, -x, b - r);
    p.lineTo(-x, -y + r); p.bezierCurveTo(-x, -y + c, -x + c, -y, -x + r, -y);
  } else if (shape === 'heart') {
    p.moveTo(0, y);
    p.bezierCurveTo(-x * 0.5, y * 0.45, -x, y * 0.1, -x, -y * 0.4); p.bezierCurveTo(-x, -y * 1.15, -x * 0.2, -y * 1.25, 0, -y * 0.5);
    p.bezierCurveTo(x * 0.2, -y * 1.25, x, -y * 1.15, x, -y * 0.4); p.bezierCurveTo(x, y * 0.1, x * 0.5, y * 0.45, 0, y);
  } else (CORNERS[shape] ?? CORNERS.rect).forEach(([a, b], i) => p[i ? 'lineTo' : 'moveTo'](a * w, b * h));
  p.closePath();
}
/** A smooth line through points in pixels, as drawn with a brush. */
export function curve(p, pts) {
  p.moveTo(...pts[0]);
  if (pts.length === 1) p.lineTo(pts[0][0] + 0.01, pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) p.quadraticCurveTo(...pts[i], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
  if (pts.length > 1) p.lineTo(...pts.at(-1));
}
/** Where a drag from x1, y1 ends with Shift held: even sides, or for lines the nearest eighth of a turn. */
export function even(x1, y1, x2, y2, line) {
  const dx = x2 - x1, dy = y2 - y1;
  if (!line) { const d = Math.max(Math.abs(dx), Math.abs(dy)); return [x1 + (dx < 0 ? -d : d), y1 + (dy < 0 ? -d : d)]; }
  const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), d = Math.hypot(dx, dy);
  return [x1 + Math.cos(a) * d, y1 + Math.sin(a) * d];
}
