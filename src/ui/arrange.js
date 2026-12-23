// The real screen with the indicators on it, to be dragged into place.
import { badge } from './badge.js';
import { ask, h } from './dom.js';
import { BADGE, indicatorSpots, spotFor } from '../shared/geometry.js';

const places = await ask('arrangeInfo');
const area = () => ({ x: 0, y: 0, width: innerWidth, height: innerHeight });
const guides = { x: h('i.snapline.across', { hidden: true }), y: h('i.snapline.along', { hidden: true }) };
const notice = h('div.card.sample', {}, h('span', {}, h('b', {}, 'Saving replay'), h('small', {}, 'Appears here when you save')));
const signs = Object.fromEntries(['replay', 'record'].filter((k) => places[k].show).map((kind) => {
  const el = badge(kind, kind === 'record' && (() => {}));
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', `${kind === 'record' ? 'Recording' : 'Instant replay'} indicator. Drag it, or use the arrow keys.`);
  el.querySelector('button')?.setAttribute('tabindex', '-1');
  return [kind, el];
}));
document.body.append(guides.x, guides.y, notice, ...Object.values(signs),
  h('div.arrange-bar', {}, h('span', {}, 'Drag each indicator to where you want it.'),
    h('button', { onclick: () => ask('arrangeDone', null) }, 'Cancel'), h('button.primary', { onclick: () => ask('arrangeDone', places) }, 'Done')));

const put = (el, s) => { el.style.transform = `translate(${s.x}px, ${s.y}px)`; };
function draw(held) {
  const spots = indicatorSpots({ replay: signs.replay && places.replay, record: signs.record && places.record, replayPlace: places.replay }, area());
  if (held) spots[held] = spotFor(places[held], area(), BADGE[held]); // follows the pointer exactly while held
  for (const [k, el] of Object.entries(signs)) put(el, spots[k]);
  Object.assign(notice.style, { width: `${spots.notice.width}px`, height: `${spots.notice.height}px` });
  put(notice, spots.notice);
}
/** Room to move along one axis, in pixels. */
const room = (kind) => ({ x: innerWidth - BADGE[kind].w - 24, y: innerHeight - BADGE[kind].h - 24 });
const clamp = (v) => Math.min(1, Math.max(0, v));
for (const [kind, el] of Object.entries(signs)) {
  el.onpointerdown = (e) => {
    e.preventDefault();
    el.focus();
    el.setPointerCapture(e.pointerId);
    const at = el.getBoundingClientRect(), off = { x: e.clientX - at.x + 12, y: e.clientY - at.y + 12 }, r = room(kind);
    el.onpointermove = (m) => {
      for (const [axis, v] of [['x', m.clientX], ['y', m.clientY]]) {
        const want = clamp((v - off[axis]) / r[axis]);
        // Holds on to the edges and the middle.
        const near = [0, 0.5, 1].find((s) => Math.abs(s - want) * r[axis] < 14);
        places[kind][axis] = near ?? want;
        guides[axis].hidden = near !== 0.5;
      }
      draw(kind);
    };
    el.onpointerup = el.onpointercancel = () => { el.onpointermove = el.onpointerup = el.onpointercancel = null; guides.x.hidden = guides.y.hidden = true; draw(); };
  };
  el.onkeydown = (e) => {
    const d = { ArrowLeft: ['x', -1], ArrowRight: ['x', 1], ArrowUp: ['y', -1], ArrowDown: ['y', 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    places[kind][d[0]] = clamp(places[kind][d[0]] + (d[1] * (e.shiftKey ? 1 : 10)) / room(kind)[d[0]]);
    draw();
  };
}
addEventListener('keydown', (e) => { if (e.key === 'Escape') ask('arrangeDone', null); if (e.key === 'Enter' && !e.target.closest('button')) ask('arrangeDone', places); });
addEventListener('resize', () => draw());
draw();
