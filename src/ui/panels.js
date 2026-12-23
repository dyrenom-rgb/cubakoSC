import { ask, h } from './dom.js';

// Sizes the user has dragged things to, in pixels: the right panel's width, the timeline's height, and the height of each
// kind of timeline row. null or missing means the size it has by itself.
const layout = { ...(await ask('state')).settings.layout };
layout.rows = { ...layout.rows };
const LIMITS = { side: [260, 640], timeline: [90, 900], row: [22, 240], video: [40, 240] };
const save = () => ask('set', ['layout', { ...layout, rows: { ...layout.rows } }]).catch(() => {});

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

/** Gives `panel` an edge to drag, for its width ('side') or its height ('timeline'). */
export function resizable(panel, key, onSize = () => {}) {
  const across = key === 'side', css = across ? 'width' : 'height';
  const now = () => Math.round(panel.getBoundingClientRect()[css]);
  const apply = () => { panel.style[css] = layout[key] ? `${layout[key]}px` : ''; onSize(); };
  apply();
  return edge(key, across ? 'Width of the right panel' : 'Height of the timeline', {
    across, grows: -1, now,
    set: (v) => { layout[key] = limit(v, LIMITS[key]); apply(); },
    done: () => { if (layout[key]) layout[key] = limit(now(), LIMITS[key]); save(); }, // the window may leave less room than asked for
  });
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
