import { h } from './dom.js';
import { colorPick } from './color.js';
import { against, MOST } from '../shared/text-look.js';

const FONTS = ['Arial', 'Arial Black', 'Bahnschrift', 'Calibri', 'Cambria', 'Comic Sans MS', 'Consolas', 'Courier New', 'Franklin Gothic Medium', 'Georgia', 'Impact', 'Ink Free', 'Segoe Print', 'Segoe Script', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];

/** A list of the fonts on this PC, each shown in itself. */
export function fontPick(get, put) {
  const el = h('select', { 'aria-label': 'Font', onchange: () => put(el.value) });
  const list = (names) => { el.replaceChildren(...names.map((f) => { const o = h('option', { value: f }, f); o.style.fontFamily = `"${f}"`; return o; })); el.sync(); };
  el.sync = () => {
    const f = get();
    if (!f) return;
    if (![...el.options].some((o) => o.value === f)) el.append(h('option', { value: f }, f));
    el.value = f;
  };
  list(FONTS);
  // Every font, once Windows hands over the list.
  window.queryLocalFonts?.().then((all) => { const names = [...new Set(all.map((f) => f.family))].sort((a, b) => a.localeCompare(b)); if (names.length > 5) list(names); }, () => {});
  return el;
}

/**
 * Outline, shadow and background of a text, each with its colour and how much of it.
 * get() gives { color, look } or nothing; put(look, done) takes the new look, with done = false while something is still being dragged.
 */
export function lookPanel(get, put, keep) {
  const rows = [['line', 'Outline', 0.1], ['shadow', 'Shadow', 0.5], ['back', 'Background', 1]].map(([key, label, start]) => {
    const value = h('output.time'), of = () => get()?.look[key] ?? 0;
    const use = (change, done) => { if (get()) { put({ ...get().look, ...change }, done); el.sync(); } };
    const input = h('input', { type: 'range', min: 0, max: MOST[key], step: MOST[key] / 20, 'aria-label': label, oninput: () => use({ [key]: Number(input.value) }, false), onchange: () => use({ [key]: Number(input.value) }, true) });
    // Choosing a colour for something that is off also switches it on.
    const color = colorPick(() => get() && (get().look[`${key}Color`] ?? against(get().color)), (c, done) => use({ [`${key}Color`]: c, [key]: of() || start }, done), keep, { label: `${label} colour`, small: true });
    const row = h('div.slider.dressed', {}, h('span', {}, label), color, input, value);
    row.sync = () => { input.value = of(); value.textContent = of() ? `${Math.round((of() / MOST[key]) * 100)}%` : 'Off'; color.sync(); };
    return row;
  });
  const el = h('div.look', { role: 'group', 'aria-label': 'Text style' }, rows);
  el.sync = () => rows.forEach((r) => r.sync());
  el.sync();
  return el;
}
