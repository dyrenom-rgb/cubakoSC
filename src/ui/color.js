import { COLORS, h } from './dom.js';
import { readHex, toHex, toHsv } from '../shared/color.js';

const OWN = 12; // how many swatches of their own people can keep
const swatch = (c, label, onclick) => { const b = h('button.swatch', { title: label, 'aria-label': label, onclick }); b.style.background = c; return b; };

/**
 * The usual colours in one row, and a last tile for any other colour: it opens the wheel, a hex field and the user's own swatches.
 * `small` leaves only that tile, showing the colour in use, for places where a row would be too much.
 * `set(color, done)` is called with done = false while a colour is still being chosen.
 */
export function colorPick(get, set, { settings, set: keep }, { label = 'Colour', small = false } = {}) {
  const now = h('button.now', { 'aria-haspopup': 'dialog', onclick: () => openPanel() });
  const quick = small ? null : h('div.swatches', { role: 'group', 'aria-label': 'Colour' }, COLORS.map(([c, label]) => swatch(c, label, () => { set(c, true); el.sync(); })));
  const el = h(small ? 'div.color.small' : 'div.color', {}, quick, now);
  el.sync = () => {
    const c = get();
    if (!c) return;
    const other = small || !COLORS.some(([k]) => k === c); // the last tile shows a colour of its own, or a plus
    now.style.background = other ? c : '';
    now.classList.toggle('plus', !other);
    now.setAttribute('aria-pressed', String(!small && other));
    now.title = other ? `${label} ${c.toUpperCase()}. Click to change it.` : 'Any other colour';
    now.setAttribute('aria-label', now.title);
    [...(quick?.children ?? [])].forEach((b, i) => b.setAttribute('aria-pressed', String(COLORS[i][0] === c)));
  };

  function openPanel() {
    let hsv = toHsv(get());
    const dot = h('i'), shade = h('div.shade'), wheel = h('div.wheel', { tabIndex: 0, role: 'application', 'aria-label': 'Colour wheel. Left and Right change the hue, Up and Down how strong it is.' }, shade, dot);
    const light = h('input', { type: 'range', min: 0, max: 100, step: 1, 'aria-label': 'Brightness', oninput: () => { hsv.v = light.value / 100; use(false); }, onchange: () => use(true) });
    const hex = h('input.hex', { type: 'text', maxLength: 7, spellcheck: false, 'aria-label': 'Hex colour' });
    const own = h('div.swatches.own', { role: 'group', 'aria-label': 'Swatches' }), add = h('button', {});
    const panel = h('div.color-panel', { popover: 'auto', role: 'dialog', 'aria-label': label }, own, wheel, light, h('div.row', {}, hex, add));
    const show = () => {
      const c = get(), r = (hsv.h * Math.PI) / 180;
      dot.style.left = `${50 + Math.sin(r) * hsv.s * 50}%`;
      dot.style.top = `${50 - Math.cos(r) * hsv.s * 50}%`;
      shade.style.opacity = 1 - hsv.v;
      light.value = Math.round(hsv.v * 100);
      if (document.activeElement !== hex) hex.value = c.toUpperCase();
      const mine = settings().swatches, has = mine.includes(c);
      add.textContent = has ? 'Remove' : 'Keep';
      add.title = has ? 'Take this colour out of the swatches' : 'Keep this colour as a swatch';
      add.disabled = !has && (mine.length >= OWN || COLORS.some(([k]) => k === c));
      own.replaceChildren(...[...COLORS.map(([k]) => k), ...mine].map((m) => { const b = swatch(m, m.toUpperCase(), () => pick(m)); b.setAttribute('aria-pressed', String(m === c)); return b; }));
      el.sync();
    };
    /** Uses what the wheel and the slider say. */
    const use = (done) => { set(toHex(hsv), done); show(); };
    const pick = (c) => { const next = toHsv(c); hsv = next.s && next.v ? next : { ...next, h: hsv.h }; set(c, true); show(); };
    wheel.onpointerdown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      wheel.focus();
      if (!hsv.v) hsv.v = 1; // on black every place of the wheel would stay black
      const to = (m) => {
        const b = wheel.getBoundingClientRect(), x = (m.clientX - b.left) / b.width - 0.5, y = (m.clientY - b.top) / b.height - 0.5;
        hsv.h = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
        hsv.s = Math.min(1, Math.hypot(x, y) * 2);
        use(false);
      };
      wheel.setPointerCapture(e.pointerId);
      to(e);
      wheel.onpointermove = to;
      wheel.onpointerup = wheel.onpointercancel = () => { wheel.onpointermove = wheel.onpointerup = wheel.onpointercancel = null; use(true); };
    };
    wheel.onkeydown = (e) => {
      const d = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 0.05], ArrowDown: [0, -0.05] }[e.key];
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      hsv.h = (hsv.h + d[0] + 360) % 360;
      hsv.s = Math.min(1, Math.max(0, hsv.s + d[1]));
      use(true);
    };
    hex.onchange = () => { const c = readHex(hex.value); if (c) pick(c); else hex.value = get().toUpperCase(); };
    hex.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); hex.blur(); hex.value = get().toUpperCase(); } };
    add.onclick = async () => {
      const c = get(), mine = settings().swatches;
      await keep('swatches', mine.includes(c) ? mine.filter((m) => m !== c) : [...mine, c]);
      show();
    };
    panel.ontoggle = (e) => { if (e.newState === 'closed') panel.remove(); };
    document.body.append(panel);
    show();
    panel.showPopover();
    const b = now.getBoundingClientRect();
    const left = b.left - panel.offsetWidth - 12; // beside the tile, on whichever side has room
    panel.style.left = `${Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, left < 8 ? b.right + 12 : left))}px`;
    panel.style.top = `${Math.max(8, Math.min(innerHeight - panel.offsetHeight - 8, b.top - 20))}px`;
    wheel.focus();
  }
  el.sync();
  return el;
}
