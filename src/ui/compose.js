// Draws a finished frame: a clip, layers, blur, text and annotations (called paint in the code).
// The preview shows this, and the export uses the same drawText, drawPaint and blurBox, so both look alike.
import { curve, place, reachOf, toLocal, trace } from '../shared/shape.js';
import { against, drawWords, lookOf } from '../shared/text-look.js';
import { blurBox, contain, layerRect } from '../shared/geometry.js';

/** One clip (video or still image) in the frame, with black around it. */
export function drawClip(c, width, height, media, crop) {
  const vw = media.videoWidth || media.naturalWidth, vh = media.videoHeight || media.naturalHeight;
  if (!vw || !vh) return;
  const b = contain(crop.w * vw, crop.h * vh, width, height);
  // contain() rounds to even pixels of the real output; close enough at any preview size.
  c.fillStyle = '#000';
  c.fillRect(0, 0, width, height);
  c.drawImage(media, crop.x * vw, crop.y * vh, crop.w * vw, crop.h * vh, b.x, b.y, b.w, b.h);
}

export function drawLayer(c, width, height, layer, media, info) {
  const r = layerRect(layer, info, width, height);
  c.drawImage(media, r.x, r.y, r.w, r.h);
}

/** Blurs a region of `source` (the frame with clips and layers already drawn) onto `c`. */
export function drawBlur(c, b, width, height, source = c.canvas) {
  if (!source?.width || !source?.height) return;
  const p = blurBox(b, width, height);
  if (p.w < 1 || p.h < 1) return;
  const sx = source.width / width, sy = source.height / height;
  const small = new OffscreenCanvas(p.sw, p.sh), q = small.getContext('2d');
  q.imageSmoothingQuality = 'high';
  // First fill from the surrounding clamped region so overhangs never leave see-through edges.
  const r = reachOf(p), x = Math.max(0, r.x), y = Math.max(0, r.y), w = Math.min(width, r.x + r.w) - x, hh = Math.min(height, r.y + r.h) - y;
  if (w > 0 && hh > 0) q.drawImage(source, x * sx, y * sy, w * sx, hh * sy, 0, 0, small.width, small.height);
  q.scale(small.width / p.w, small.height / p.h);
  q.translate(p.w / 2, p.h / 2);
  q.rotate(-p.a);
  q.drawImage(source, 0, 0, source.width, source.height, -p.cx, -p.cy, width, height);
  c.save();
  c.translate(p.cx, p.cy);
  c.rotate(p.a);
  c.imageSmoothingEnabled = true;
  c.drawImage(small, -p.w / 2, -p.h / 2, p.w, p.h);
  c.restore();
}

export function blurTouches(b, x, y, pad, width, height) {
  const p = blurBox(b, width, height), [lx, ly] = toLocal(p, x * width, y * height);
  return Math.abs(lx) <= p.w / 2 + pad && Math.abs(ly) <= p.h / 2 + pad;
}

const font = (t, height) => `${t.bold ? 700 : 400} ${t.size * height}px "${t.font}", Arial, sans-serif`;
const LINE = 1.2;
/** The area a text covers, in pixels. x and y are its middle, as fractions of the frame. */
export function textRect(c, t, width, height) {
  c.save();
  c.font = font(t, height);
  const px = t.size * height, lines = t.text.split('\n');
  const w = Math.max(px * 0.5, ...lines.map((l) => c.measureText(l).width)) + px * 0.5, h = lines.length * px * LINE + px * 0.2;
  c.restore();
  return { x: t.x * width - w / 2, y: t.y * height - h / 2, w, h };
}
export function drawText(c, t, width, height) {
  const px = t.size * height, r = textRect(c, t, width, height), look = lookOf(t);
  c.save();
  if (look.back) { c.globalAlpha *= look.back; c.fillStyle = look.backColor ?? against(t.color); c.fillRect(r.x, r.y, r.w, r.h); c.globalAlpha /= look.back; }
  c.font = font(t, height);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  drawWords(c, t.text.split('\n'), (i) => [t.x * width, r.y + px * 0.1 + (i + 0.5) * px * LINE], { color: t.color, look, px });
  c.restore();
}

/** Upright bounding box of a stroke's raw points, in pixels of a width x height frame. */
export function strokeBounds(s, width, height) {
  const xs = s.points.map(([x]) => x * width), ys = s.points.map(([, y]) => y * height);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
export const strokePlace = (s, width, height) => place(s, strokeBounds(s, width, height));

/** The local (centred, unrotated) path of a stroke, line, shape or arrow shaft. */
function strokePath(s, p, width, height) {
  const path = new Path2D(), sc = s.scale ?? 1;
  if (s.tool === 'shape' && s.shape !== 'line') {
    trace(path, s.shape ?? 'rect', p.w, p.h);
  } else if (s.tool === 'shape' || s.tool === 'arrow') {
    const [[x1, y1], [x2, y2]] = s.points.map(([x, y]) => [(x * width - p.cx) * sc, (y * height - p.cy) * sc]);
    path.moveTo(x1, y1);
    path.lineTo(x2, y2);
  } else {
    curve(path, s.points.map(([x, y]) => [(x * width - p.cx) * sc, (y * height - p.cy) * sc]));
  }
  return path;
}

const probe = new OffscreenCanvas(1, 1).getContext('2d');
/** Whether a drawn stroke, shape or arrow is within `pad` pixels of a point, in a frame of width x height. */
export function strokeTouches(s, x, y, pad, width, height) {
  const p = strokePlace(s, width, height), path = strokePath(s, p, width, height);
  const [lx, ly] = toLocal(p, x * width, y * height);
  probe.lineCap = probe.lineJoin = 'round';
  probe.lineWidth = s.size * height + pad * 2;
  return probe.isPointInStroke(path, lx, ly) || (s.tool === 'shape' && !!s.fill && s.shape !== 'line' && probe.isPointInPath(path, lx, ly));
}
export const shapeTouches = strokeTouches;

/**
 * Annotations, all as fractions of the frame:
 * { tool: 'brush' | 'marker', color, size, points: [[x, y], ...], scale?, angle? },
 * { tool: 'shape', shape, fill, color, size, points: [corner, corner], scale?, angle? }, or
 * { tool: 'arrow', color, size, points: [tail, point], scale?, angle? }.
 */
export function drawPaint(c, strokes, width, height) {
  for (const s of strokes) {
    if (!s.points?.length) continue;
    const p = strokePlace(s, width, height), lw = s.size * height, sc = s.scale ?? 1;
    c.save();
    c.translate(p.cx, p.cy);
    c.rotate(p.a);
    c.lineCap = c.lineJoin = 'round';
    c.globalAlpha = s.tool === 'marker' ? 0.4 : 1;
    c.strokeStyle = c.fillStyle = s.color;
    c.lineWidth = lw;
    if (s.tool === 'arrow') {
      const [[x1, y1], [x2, y2]] = s.points.map(([x, y]) => [(x * width - p.cx) * sc, (y * height - p.cy) * sc]);
      const a = Math.atan2(y2 - y1, x2 - x1), head = Math.min(lw * 5, Math.hypot(x2 - x1, y2 - y1));
      const tip = (d) => [x2 - head * Math.cos(a + d), y2 - head * Math.sin(a + d)];
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2 - head * 0.6 * Math.cos(a), y2 - head * 0.6 * Math.sin(a)); c.stroke();
      c.beginPath(); c.moveTo(x2, y2); c.lineTo(...tip(0.45)); c.lineTo(...tip(-0.45)); c.closePath(); c.fill();
    } else {
      const path = strokePath(s, p, width, height);
      if (s.tool === 'shape' && !['line', 'round', 'oval', 'heart', 'bubble'].includes(s.shape)) c.lineJoin = 'miter';
      if (s.tool === 'shape' && s.fill && s.shape !== 'line') c.fill(path);
      c.stroke(path);
    }
    c.restore();
  }
}

/** The texts and the paint as transparent PNGs of the whole output frame. */
export async function drawStills(edit, width, height, total) {
  const still = async (draw, { at, len }) => {
    const canvas = new OffscreenCanvas(width, height);
    draw(canvas.getContext('2d'));
    return { at, len, bytes: new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()) };
  };
  const list = edit.texts.filter((t) => t.text.trim() && t.at < total).map((t) => still((c) => drawText(c, t, width, height), t));
  for (const p of edit.paints) if (p.strokes.length && p.at < total) list.push(still((c) => drawPaint(c, p.strokes, width, height), p));
  return Promise.all(list);
}
