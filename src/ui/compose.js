// Draws a finished frame: a clip, layers, text and annotations (called paint in the code).
// The preview shows this, and the export uses the same drawText and drawPaint, so both look alike.
import { curve, trace } from '../shared/shape.js';
import { against, drawWords, lookOf } from '../shared/text-look.js';
import { contain, layerRect, motionLength, RISE } from '../shared/geometry.js';

/** One clip in the frame, with black around it. */
export function drawClip(c, width, height, video, crop) {
  const { videoWidth: vw, videoHeight: vh } = video;
  const b = contain(crop.w * vw, crop.h * vh, width, height);
  // contain() rounds to even pixels of the real output; close enough at any preview size.
  c.fillStyle = '#000';
  c.fillRect(0, 0, width, height);
  c.drawImage(video, crop.x * vw, crop.y * vh, crop.w * vw, crop.h * vh, b.x, b.y, b.w, b.h);
}

export function drawLayer(c, width, height, layer, video, info) {
  const r = layerRect(layer, info, width, height);
  c.drawImage(video, r.x, r.y, r.w, r.h);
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
/** Text at `at` seconds into its own time, fading or rising in and fading out. */
export function drawMovingText(c, t, width, height, at) {
  if (t.motion === 'none') return drawText(c, t, width, height);
  const m = motionLength(t.len);
  if (at >= m && t.len - at >= m) return drawText(c, t, width, height);
  c.save();
  c.globalAlpha = Math.max(0, Math.min(1, at / m, (t.len - at) / m));
  if (t.motion === 'rise') c.translate(0, height * RISE * (1 - Math.min(1, at / m)));
  // Outline and letters must fade as one, so the text is drawn apart and laid on whole.
  const whole = new OffscreenCanvas(width, height);
  drawText(whole.getContext('2d'), t, width, height);
  c.drawImage(whole, 0, 0);
  c.restore();
}

/** A shape between two corners. Lines run from one to the other. */
function drawShape(c, s, [[x1, y1], [x2, y2]]) {
  if (s.shape === 'line') { c.moveTo(x1, y1); c.lineTo(x2, y2); return c.stroke(); }
  if (!['round', 'oval', 'heart', 'bubble'].includes(s.shape)) c.lineJoin = 'miter';
  c.translate((x1 + x2) / 2, (y1 + y2) / 2);
  trace(c, s.shape, Math.abs(x2 - x1), Math.abs(y2 - y1));
  if (s.fill) { c.fillStyle = s.color; c.fill(); }
  c.stroke();
}
const probe = new OffscreenCanvas(1, 1).getContext('2d');
/** Whether a drawn shape is within `pad` pixels of a point, in a frame of width x height. */
export function shapeTouches(s, x, y, pad, width, height) {
  const [[x1, y1], [x2, y2]] = s.points.map(([px, py]) => [px * width, py * height]), path = new Path2D(), line = s.shape === 'line';
  if (line) { path.moveTo(x1, y1); path.lineTo(x2, y2); } else trace(path, s.shape, Math.abs(x2 - x1), Math.abs(y2 - y1));
  const px = x * width - (line ? 0 : (x1 + x2) / 2), py = y * height - (line ? 0 : (y1 + y2) / 2);
  probe.lineWidth = s.size * height + pad * 2;
  return probe.isPointInStroke(path, px, py) || (!!s.fill && !line && probe.isPointInPath(path, px, py));
}
/**
 * Annotations, all as fractions of the frame: { tool: 'brush' | 'marker', color, size, points: [[x, y], ...] }, or
 * { tool: 'shape', shape, fill, color, size, points: [corner, corner] }. 'marker' was a see-through pen in earlier versions.
 */
export function drawPaint(c, strokes, width, height) {
  for (const s of strokes) {
    c.save();
    c.lineCap = c.lineJoin = 'round';
    c.globalAlpha = s.tool === 'marker' ? 0.4 : 1;
    c.strokeStyle = s.color;
    c.lineWidth = s.size * height;
    c.beginPath();
    const p = s.points.map(([x, y]) => [x * width, y * height]);
    if (s.tool === 'shape') { drawShape(c, s, p); c.restore(); continue; }
    curve(c, p);
    c.stroke();
    c.restore();
  }
}

/** The texts and the paint as transparent PNGs of the whole output frame. */
export async function drawStills(edit, width, height, total) {
  const still = async (draw, { at, len, motion }) => {
    const canvas = new OffscreenCanvas(width, height);
    draw(canvas.getContext('2d'));
    return { at, len, motion, bytes: new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()) };
  };
  const list = edit.texts.filter((t) => t.text.trim() && t.at < total).map((t) => still((c) => drawText(c, t, width, height), t));
  if (edit.paint?.strokes.length && edit.paint.at < total) list.push(still((c) => drawPaint(c, edit.paint.strokes, width, height), { ...edit.paint, motion: 'none' }));
  return Promise.all(list);
}
