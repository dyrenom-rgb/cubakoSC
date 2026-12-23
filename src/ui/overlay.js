// One hidden window stays loaded, so a snip only has to draw the frozen screen and appear.
import { ask, h, on } from './dom.js';
import { CropBox } from './crop-box.js';
import { FULL } from '../shared/geometry.js';

let size = { w: 1, h: 1 };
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
const one = h('button', { onclick: () => ask('overlay', FULL) }), all = h('button', { onclick: () => ask('overlay', 'all') });
document.body.append(h('div.snip-top', {}, h('span.hint', {}, 'Drag over an area, or take'), one, all,
  h('button', { onclick: () => ask('overlay', null) }, 'Cancel')));
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') ask('overlay', null);
  if (e.key === 'Enter' && !e.target.closest('button')) ask('overlay', FULL);
});

// The snip goes along when the mouse moves to another monitor, except halfway through a drag.
document.documentElement.addEventListener('mouseleave', (e) => { if (!e.buttons) ask('overlayLeft'); });

on('snip', ({ id, screens, bits, width, height }) => {
  size = { w: width, h: height };
  one.textContent = screens > 1 ? 'One screen' : 'Whole screen';
  all.textContent = screens === 2 ? 'Both screens' : 'All screens';
  all.hidden = screens < 2;
  crop.set({ rect: null, ...size });
  shade(nothing);
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  const frame = new VideoFrame(bits, { format: 'BGRX', codedWidth: width, codedHeight: height, timestamp: 0 });
  canvas.getContext('2d', { alpha: false }).drawImage(frame, 0, 0);
  frame.close();
  // Appear once this picture is on screen, never the previous one.
  requestAnimationFrame(() => requestAnimationFrame(() => ask('overlayReady', id)));
});
