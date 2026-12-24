import { choices, h } from './dom.js';
import { SHAPES, trace } from '../shared/shape.js';

/** The outline of a shape as an icon. */
function picture(shape) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
  let d = shape === 'line' ? 'M-8 7L8 -7' : '';
  const put = (c) => (...n) => { d += c + n.map((v) => v.toFixed(2)).join(' '); };
  if (!d) trace({ moveTo: put('M'), lineTo: put('L'), bezierCurveTo: put('C'), closePath: put('Z') }, shape, 18, ['rect', 'round', 'oval'].includes(shape) ? 13 : 17);
  svg.setAttribute('viewBox', '-12 -12 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}
/** Which shape, and whether it is an outline or filled. `get` gives { shape, fill }; `put` takes what changed. */
export function shapePick(get, put) {
  const list = h('div.shape-list', { role: 'group', 'aria-label': 'Shape' }, SHAPES.map(([id, label]) => h('button', { 'data-shape': id, title: label, 'aria-label': label, onclick: () => { put({ shape: id }); el.sync(); } }, picture(id))));
  const fill = choices('Outline or filled', [[false, 'Outline'], [true, 'Filled']], () => !!get().fill, (v) => put({ fill: v }));
  const el = h('div.shapes', {}, list, fill);
  el.sync = () => {
    const now = get();
    for (const b of list.children) b.setAttribute('aria-pressed', String(b.dataset.shape === now.shape));
    fill.hidden = now.shape === 'line';
    fill.sync();
  };
  el.sync();
  return el;
}
