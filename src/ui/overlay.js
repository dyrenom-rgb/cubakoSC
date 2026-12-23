// One hidden window stays loaded, so a snip only has to draw the frozen screen and appear.
import { ask, choices, h, on } from './dom.js';
import { CropBox } from './crop-box.js';
import { FULL, RATIOS } from '../shared/geometry.js';

let ratio = 'free', size = { w: 1, h: 1 };
const canvas = h('canvas.shot');
// Four sheets around the selection. They only move and stretch, which the graphics card does without repainting.
const sheets = [0, 1, 2, 3].map(() => h('i.sheet'));
document.body.append(canvas, ...sheets);
function shade({ x, y, w, h: hh }) {
  const place = (sheet, left, top, width, height) => { sheet.style.transform = `translate(${left * 100}%, ${top * 100}%) scale(${width}, ${height})`; };
  place(sheets[0], 0, 0, 1, y);
  place(sheets[1], 0, y + hh, 1, 1 - y - hh);
  place(sheets[2], 0, y, x, hh);
  place(sheets[3], x + w, y, 1 - x - w, hh);
}
const nothing = { x: 0, y: 0, w: 0, h: 0 };

// The screenshot is taken the moment the drag ends.
const crop = new CropBox(document.body, { create: true, onInput: shade, onCommit: (r) => {
  if (r.w * size.w >= 4 && r.h * size.h >= 4) return ask('overlay', r);
  crop.set({ rect: null });
  shade(nothing);
} });
const shape = choices('Shape', Object.keys(RATIOS).map((r) => [r, r === 'free' ? 'Free' : r]), () => ratio, (r) => { ratio = r; crop.set({ ratio: RATIOS[r] }); });
document.body.append(h('div.snip-top', {}, h('span.hint', {}, 'Drag and release'), shape,
  h('button', { onclick: () => ask('overlay', FULL) }, 'Whole screen'),
  h('button', { onclick: () => ask('overlay', null) }, 'Cancel')));
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') ask('overlay', null);
  if (e.key === 'Enter' && !e.target.closest('button')) ask('overlay', FULL);
});

on('snip', ({ bits, width, height }) => {
  size = { w: width, h: height };
  ratio = 'free';
  shape.sync();
  crop.set({ rect: null, ratio: null, ...size });
  shade(nothing);
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  const frame = new VideoFrame(bits, { format: 'BGRX', codedWidth: width, codedHeight: height, timestamp: 0 });
  canvas.getContext('2d', { alpha: false }).drawImage(frame, 0, 0);
  frame.close();
  // Appear once this picture is on screen, never the previous one.
  requestAnimationFrame(() => requestAnimationFrame(() => ask('overlayReady', width)));
});
