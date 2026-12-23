// Draws a finished frame: a clip, layers, text and annotations (called paint in the code).
// The preview shows this, and the export uses the same drawText and drawPaint, so both look alike.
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
const dark = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return r * 0.3 + g * 0.6 + b * 0.1 < 128; };
export function drawText(c, t, width, height) {
  const px = t.size * height, r = textRect(c, t, width, height), against = dark(t.color) ? '#ffffff' : '#000000';
  c.save();
  if (t.style === 'box') { c.fillStyle = against; c.fillRect(r.x, r.y, r.w, r.h); }
  c.font = font(t, height);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  t.text.split('\n').forEach((line, i) => {
    const x = t.x * width, y = r.y + px * 0.1 + (i + 0.5) * px * LINE;
    if (t.style === 'outline') { c.strokeStyle = against; c.lineWidth = px * 0.14; c.lineJoin = 'round'; c.strokeText(line, x, y); }
    if (t.style === 'shadow') { c.shadowColor = `${against}cc`; c.shadowBlur = px * 0.12; c.shadowOffsetX = c.shadowOffsetY = px * 0.06; }
    c.fillStyle = t.color;
    c.fillText(line, x, y);
  });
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

/** Brush strokes. 'marker' was a see-through pen in earlier versions. { tool: 'brush' | 'marker', color, size, points: [[x, y]] }, all as fractions of the frame. */
export function drawPaint(c, strokes, width, height) {
  for (const s of strokes) {
    c.save();
    c.lineCap = c.lineJoin = 'round';
    c.globalAlpha = s.tool === 'marker' ? 0.4 : 1;
    c.strokeStyle = s.color;
    c.lineWidth = s.size * height;
    c.beginPath();
    const p = s.points.map(([x, y]) => [x * width, y * height]);
    c.moveTo(...p[0]);
    if (p.length === 1) c.lineTo(p[0][0] + 0.01, p[0][1]);
    for (let i = 1; i < p.length - 1; i++) c.quadraticCurveTo(...p[i], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
    if (p.length > 1) c.lineTo(...p.at(-1));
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
