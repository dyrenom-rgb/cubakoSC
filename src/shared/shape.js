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
