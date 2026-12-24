import { ask, h, iconButton, openMenu } from './dom.js';

// Where the tools panels are and the sizes the user has dragged things to, in pixels: a side panel's width, its height at the top or bottom, the timeline's height, and the height of each
// kind of timeline row. null or missing means the size it has by itself.
const layout = { ...(await ask('state')).settings.layout };
layout.rows = { ...layout.rows };
layout.dock = { ...layout.dock };
layout.float = { ...layout.float };
const LIMITS = { side: [260, 640], flat: [150, 520], timeline: [90, 900], row: [22, 240], video: [40, 240] };
const save = () => ask('set', ['layout', { ...layout, rows: { ...layout.rows }, dock: { ...layout.dock }, float: { ...layout.float } }]).catch(() => {});

/** A line to drag, with the keyboard too. `grows` is the direction that makes things larger. Double-click resets. */
function edge(cls, label, { across, grows, now, set, done }) {
  const el = h(`div.edge.${cls}`, { role: 'separator', tabIndex: 0, 'aria-orientation': across ? 'vertical' : 'horizontal', 'aria-label': label, title: 'Drag to resize. Double-click to reset.' });
  const where = (e) => (across ? e.clientX : e.clientY);
  el.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const from = now(), at = where(e);
    let moved = false;
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (m) => { moved = true; set(from + (where(m) - at) * grows); };
    el.onpointerup = el.onpointercancel = () => { el.onpointermove = el.onpointerup = el.onpointercancel = null; if (moved) done(); };
  };
  el.ondblclick = () => { set(null); done(); };
  el.onkeydown = (e) => {
    const d = (across ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 })[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    set(now() + d * grows * 16);
    done();
  };
  return el;
}
const limit = (v, [min, max]) => (v === null ? null : Math.round(Math.min(max, Math.max(min, v))));

/** Gives `panel` an edge to drag, for its width ('side') or its height ('flat', 'timeline'). */
export function resizable(panel, key, onSize = () => {}, grows = -1) {
  const across = key === 'side', css = across ? 'width' : 'height';
  const now = () => Math.round(panel.getBoundingClientRect()[css]);
  const apply = () => { panel.style[css] = layout[key] ? `${layout[key]}px` : ''; onSize(); };
  apply();
  return edge(key, key === 'timeline' ? 'Height of the timeline' : `${across ? 'Width' : 'Height'} of the tools panel`, {
    across, grows, now,
    set: (v) => { layout[key] = limit(v, LIMITS[key]); apply(); },
    done: () => { if (layout[key]) layout[key] = limit(now(), LIMITS[key]); save(); }, // the window may leave less room than asked for
  });
}

const PLACES = [['left', 'Move to the left'], ['right', 'Move to the right'], ['top', 'Move to the top'], ['bottom', 'Move to the bottom'], ['float', 'Detach']];
/**
 * The picture and its tools panel, which can sit on any side or float over the picture. `key` is the editor, as each keeps its own place.
 * Dragging the panel's bar shows the four sides; let go anywhere else and it floats there.
 */
export function dockable(key, area, panel) {
  const menu = iconButton('panel', 'Move this panel', () => openMenu(menu, PLACES.filter(([id]) => id !== where()).map(([id, label]) => ({ label, run: () => { put(id); save(); } }))));
  const bar = h('div.panel-bar', { title: 'Drag to move this panel. Double-click to put it back.' }, h('span', {}, 'Tools'), menu);
  const drops = h('div.drops', { hidden: true }, PLACES.slice(0, 4).map(([id]) => h('i', { 'data-side': id })));
  const body = h('div.editor-body', {}, area, panel, drops), where = () => layout.dock[key] ?? 'right';
  let line = null;
  panel.prepend(bar);
  /** Keeps a floating panel within reach. */
  function settle() {
    const f = layout.float[key];
    if (where() !== 'float' || !f || !body.clientWidth) return;
    f.x = Math.round(Math.max(0, Math.min(body.clientWidth - panel.offsetWidth, f.x)));
    f.y = Math.round(Math.max(0, Math.min(body.clientHeight - panel.offsetHeight, f.y)));
    Object.assign(panel.style, { left: `${f.x}px`, top: `${f.y}px` });
  }
  function put(side) {
    layout.dock[key] = side;
    line?.remove();
    line = null;
    panel.removeAttribute('style');
    body.dataset.dock = side;
    if (['left', 'top'].includes(side)) body.prepend(panel); else area.after(panel);
    if (side === 'float') {
      const f = layout.float[key] ??= { x: Math.max(16, body.clientWidth - 340), y: 16, w: 300, h: 460 };
      Object.assign(panel.style, { width: `${f.w}px`, height: `${f.h}px`, left: `${f.x}px`, top: `${f.y}px` });
      settle();
    } else panel.append(line = resizable(panel, ['left', 'right'].includes(side) ? 'side' : 'flat', undefined, ['left', 'top'].includes(side) ? 1 : -1));
  }
  bar.ondblclick = (e) => { if (!e.target.closest('button')) { put('right'); save(); } };
  bar.onpointerdown = (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY, r = panel.getBoundingClientRect(), dx = Math.min(x0 - r.left, 260), dy = y0 - r.top;
    let moving = false, side = null;
    bar.setPointerCapture(e.pointerId);
    bar.onpointermove = (m) => {
      if (!moving && Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return;
      const b = body.getBoundingClientRect(), x = m.clientX - b.left, y = m.clientY - b.top;
      if (!moving) { moving = true; drops.hidden = false; panel.classList.add('moving'); }
      const near = [['left', x], ['right', b.width - x], ['top', y], ['bottom', b.height - y]].sort((p, q) => p[1] - q[1])[0];
      side = near[1] < 56 ? near[0] : null;
      for (const i of drops.children) i.classList.toggle('on', i.dataset.side === side);
      panel.style.translate = `${m.clientX - x0}px ${m.clientY - y0}px`;
    };
    bar.onpointerup = bar.onpointercancel = (m) => {
      bar.onpointermove = bar.onpointerup = bar.onpointercancel = null;
      drops.hidden = true;
      panel.classList.remove('moving');
      panel.style.translate = '';
      if (!moving || m.type === 'pointercancel') return;
      if (!side) {
        const b = body.getBoundingClientRect(), f = layout.float[key];
        layout.float[key] = { w: f?.w ?? 300, h: f?.h ?? 460, x: m.clientX - b.left - dx, y: m.clientY - b.top - dy };
      }
      put(side ?? 'float');
      save();
    };
  };
  // A floating panel is sized by its corner.
  panel.addEventListener('pointerup', () => {
    const f = layout.float[key];
    if (where() !== 'float' || !f || (f.w === panel.offsetWidth && f.h === panel.offsetHeight)) return;
    Object.assign(f, { w: panel.offsetWidth, h: panel.offsetHeight });
    save();
  });
  new ResizeObserver(settle).observe(body);
  put(where());
  return body;
}

/** The height chosen for one kind of timeline row, or null. */
export const rowHeight = (key) => layout.rows[key] ?? null;
export const rowsResized = () => Object.values(layout.rows).some(Boolean);
/** The lower edge of a timeline row's name. Rows of the same kind share one height. */
export function rowEdge(row, key, label, onSize) {
  return edge('row', `Height of ${label}`, {
    across: false, grows: 1, now: () => row.getBoundingClientRect().height,
    set: (v) => { layout.rows[key] = limit(v, LIMITS[key] ?? LIMITS.row); onSize(); }, done: save,
  });
}
