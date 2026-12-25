import { h, toggle } from './dom.js';
import { colorPick } from './color.js';
import { against, MOST } from '../shared/text-look.js';

const FONTS = ['Arial', 'Arial Black', 'Bahnschrift', 'Calibri', 'Cambria', 'Comic Sans MS', 'Consolas', 'Courier New', 'Franklin Gothic Medium', 'Georgia', 'Impact', 'Ink Free', 'Segoe Print', 'Segoe Script', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];

let families = null; // every font of this PC, once Windows handed over the list
async function allFonts() {
  try { const names = [...new Set((await queryLocalFonts()).map((f) => f.family))].sort((a, b) => a.localeCompare(b)); if (names.length > 5) families = names; } catch { /* the usual ones will do */ }
}
/** The fonts on this PC, each shown in itself. Click the field for the list, and type to search it. */
export function fontPick(get, put) {
  const list = h('div.fonts', { popover: 'manual', role: 'listbox', 'aria-label': 'Fonts', id: `fonts-${Math.random().toString(36).slice(2)}` });
  const input = h('input', { type: 'text', role: 'combobox', 'aria-label': 'Font', 'aria-expanded': 'false', 'aria-controls': list.id, 'aria-autocomplete': 'list', spellcheck: false, autocomplete: 'off', title: 'Click for all fonts, type to search' });
  const el = h('div.font-pick', {}, input, list);
  const open = () => list.matches(':popover-open'), options = () => [...list.querySelectorAll('[role=option]')];
  let at = null; // the option that Enter takes
  const mark = (o) => { at?.removeAttribute('data-at'); at = o ?? null; at?.setAttribute('data-at', ''); at?.scrollIntoView({ block: 'nearest' }); };
  function show(search) {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean), found = (families ?? FONTS).filter((f) => words.every((w) => f.toLowerCase().includes(w)));
    list.replaceChildren(...found.map((f) => { const o = h('div', { role: 'option', 'aria-selected': String(f === get()), onclick: () => take(f) }, f); o.style.fontFamily = `"${f}"`; return o; }), ...(found.length ? [] : [h('p.quiet', {}, 'No font has that name.')]));
    const b = input.getBoundingClientRect(), below = innerHeight - b.bottom, up = below < 220 && b.top > below;
    Object.assign(list.style, { left: `${b.left}px`, width: `${b.width}px`, maxHeight: `${Math.min(340, (up ? b.top : below) - 8)}px`, top: up ? 'auto' : `${b.bottom}px`, bottom: up ? `${innerHeight - b.top}px` : 'auto' });
    if (!open()) list.showPopover();
    input.ariaExpanded = 'true';
    mark(search ? options()[0] : options().find((o) => o.textContent === get()) ?? options()[0]);
  }
  const close = () => { if (open()) list.hidePopover(); input.ariaExpanded = 'false'; at = null; el.sync(); };
  function take(f) { close(); input.blur(); if (f !== get()) put(f); el.sync(); }
  input.onfocus = async () => { input.select(); show(''); if (!families) { await allFonts(); if (families && open()) show(input.value === (get() ?? '') ? '' : input.value); } };
  input.oninput = () => show(input.value);
  input.onblur = close;
  input.onkeydown = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) { const all = options(); if (all.length) mark(all[(all.indexOf(at) + step + all.length) % all.length]); }
    else if (e.key === 'Enter') { if (at) take(at.textContent); }
    else if (e.key === 'Escape') input.blur();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  list.onpointerdown = (e) => e.preventDefault(); // the field keeps the keyboard, or the list would close before the click
  el.sync = () => { if (document.activeElement === input) return; input.value = get() ?? ''; input.style.fontFamily = `"${input.value}"`; };
  el.sync();
  return el;
}

/**
 * Outline, shadow and background of a text, each with its colour and how much of it.
 * get() gives { color, look } or nothing; put(look, done) takes the new look, with done = false while something is still being dragged.
 */
export function lookPanel(get, put, keep) {
  const rows = [['line', 'Outline', 0.1], ['shadow', 'Shadow', 0.5], ['back', 'Background', 1]].map(([key, label, start]) => {
    let last = start; // what the switch brings back
    const value = h('output.time'), of = () => get()?.look[key] ?? 0;
    const use = (change, done) => { if (get()) { put({ ...get().look, ...change }, done); el.sync(); } };
    const input = h('input', { type: 'range', min: 0, max: MOST[key], step: MOST[key] / 20, 'aria-label': label, oninput: () => use({ [key]: Number(input.value) }, false), onchange: () => use({ [key]: Number(input.value) }, true) });
    // Choosing a colour for something that is off also switches it on.
    const color = colorPick(() => get() && (get().look[`${key}Color`] ?? against(get().color)), (c, done) => use({ [`${key}Color`]: c, [key]: of() || start }, done), keep, { label: `${label} colour`, small: true });
    const onOff = toggle(label, false, (on) => use({ [key]: on ? last : 0 }, true));
    const row = h('div.slider.dressed', {}, onOff, color, input, value);
    row.sync = () => { onOff.firstChild.checked = of() > 0; if (of()) last = of(); row.classList.toggle('off', !of()); input.value = of(); value.textContent = of() ? `${Math.round((of() / MOST[key]) * 100)}%` : 'Off'; color.sync(); };
    return row;
  });
  const el = h('div.look', { role: 'group', 'aria-label': 'Text style' }, rows);
  el.sync = () => rows.forEach((r) => r.sync());
  el.sync();
  return el;
}
