export const { ask, on, name: NAME } = window.cubakosc;

/** h('button.primary', { onclick }, 'Save') */
export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name);
  el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined) continue;
    if (k.startsWith('on')) el[k] = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

// For the main actions, and where a picture is clearer than a word.
const ICONS = {
  snip: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M12 9v6M9 12h6', settings: 'M4 7h9M19 7h1M13 4h5v6h-5zM4 17h1M11 17h9M6 14h5v6H6z',
  replay: 'M5 4v5h5M5.5 9a8 8 0 1 1-1 6M12 8v5l3 2',
  back: 'M20 12H5M11 6l-6 6 6 6', play: 'M8 5v14l11-7z', pause: 'M8 5v14M16 5v14',
  grip: 'M9 5v.01M15 5v.01M9 12v.01M15 12v.01M9 19v.01M15 19v.01', crop: 'M7 3v14h14M3 7h14v14', move: 'M6 4l12 8-6 1-3 6z', arrow: 'M5 19L19 5M10 5h9v9',
  box: 'M3 3h11v11H3zM21 15a6 6 0 1 1-12 0a6 6 0 1 1 12 0', paint: 'M4 20c0-4 2-6 5-5s2 5-5 5zM10 14L20 4', panel: 'M3 4h18v16H3zM14 4v16', text: 'M6 6h12M12 6v13', blur: 'M5 5h4v4H5zM15 5h4v4h-4zM10 10h4v4h-4zM5 15h4v4H5zM15 15h4v4h-4z', sound: 'M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12',
};
export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[name]);
  svg.append(p);
  return svg;
}
export const iconButton = (name, label, onclick) => h('button.icon', { title: label, 'aria-label': label, onclick }, icon(name));

/** A button whose fuller name (often with its shortcut) shows on hover. */
export const wordButton = (word, label, onclick) => h('button', { title: label, 'aria-label': label, onclick }, word);

export const mediaUrl = (kind, name) => `/${kind}/${encodeURIComponent(name)}`;

export function clock(s, tenths = false) {
  s = Math.max(0, s);
  const whole = tenths ? Math.floor(s * 10) / 10 : Math.round(s);
  const hrs = Math.floor(whole / 3600), m = Math.floor(whole / 60) % 60;
  const sec = (whole % 60).toFixed(tenths ? 1 : 0).padStart(tenths ? 4 : 2, '0');
  return `${hrs ? `${hrs}:${String(m).padStart(2, '0')}` : m}:${sec}`;
}

/** A row of mutually exclusive buttons. */
export function choices(label, options, get, set) {
  const el = h('div.choices', { role: 'group', 'aria-label': label });
  el.sync = () => [...el.children].forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === get())));
  el.append(...options.map(([value, text]) => h('button', { onclick: () => { set(value); el.sync(); } }, text)));
  el.sync();
  return el;
}

export const COLORS = [['#ff5a3c', 'Red'], ['#f2c14e', 'Yellow'], ['#4fc08d', 'Green'], ['#4aa3ff', 'Blue'], ['#ffffff', 'White'], ['#14181a', 'Black']];

/** Opens a list of actions under a button, or at the mouse for a right click: { label, run, hint, icon }, a heading as a string, or null for a line. */
export function openMenu(from, items) {
  const el = h('div.menu', { popover: 'auto', role: 'menu' }, items.map((i) => (i === null ? h('hr') : typeof i === 'string' ? h('h3', {}, i)
    : h('button', { role: 'menuitem', title: i.title, onclick: () => { el.hidePopover(); i.run(); } }, i.icon && icon(i.icon), h('span.grow', {}, i.label), i.hint && h('small', {}, i.hint)))));
  document.body.append(el);
  el.ontoggle = (e) => { if (e.newState === 'closed') el.remove(); };
  el.onkeydown = (e) => {
    const all = [...el.querySelectorAll('button')], step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    all[(all.indexOf(document.activeElement) + step + all.length) % all.length].focus();
  };
  el.showPopover();
  const b = from.getBoundingClientRect?.() ?? { left: from.clientX, top: from.clientY, bottom: from.clientY }, up = b.bottom + el.offsetHeight > innerHeight;
  el.style.left = `${Math.max(0, Math.min(b.left, innerWidth - el.offsetWidth))}px`;
  el.style.top = `${up ? Math.max(0, b.top - el.offsetHeight) : b.bottom}px`;
  el.querySelector('button')?.focus();
}

export function toggle(label, checked, onchange) {
  const input = h('input', { type: 'checkbox', role: 'switch', checked, onchange: () => onchange(input.checked) });
  return h('label.toggle', {}, input, h('span', {}, label));
}

let hide;
export function notify(message, action) {
  document.querySelector('.notice')?.remove();
  clearTimeout(hide);
  const el = h('div.notice', { role: 'status' }, h('span', {}, message), action && h('button', { onclick: () => { el.remove(); action.run(); } }, action.label));
  // An open dialog sits above the page, so its messages have to live inside it.
  (document.querySelector('dialog[open]') ?? document.body).append(el);
  hide = setTimeout(() => el.remove(), 7000);
}
/** Runs a request and shows its error in plain words. Resolves to undefined on failure. */
export const attempt = (promise) => promise.catch((e) => { notify(e.message); });

/**
 * Drags a frame over `host`, which scrolls and is positioned. `found` gets every one of `elements` it touches, each time that changes;
 * it is called with null when Esc gives up. Without a drag, `click` runs instead.
 */
export function selectFrame(host, e, elements, found, click) {
  const at = (x, y) => { const b = host.getBoundingClientRect(); return [x - b.left + host.scrollLeft, y - b.top + host.scrollTop]; };
  const [x0, y0] = at(e.clientX, e.clientY), room = [host.scrollWidth, host.scrollHeight], box = h('div.select-frame');
  const places = elements.map((el) => { const b = el.getBoundingClientRect(), [x, y] = at(b.left, b.top); return [el, x, y, x + b.width, y + b.height]; });
  let last = null, before = '', timer;
  const show = () => {
    const b = host.getBoundingClientRect(), speed = (v, lo, hi) => (v < lo + 16 ? Math.max(-24, (v - lo - 16) / 3) : v > hi - 16 ? Math.min(24, (v - hi + 16) / 3) : 0);
    host.scrollLeft += speed(last.clientX, b.left, b.right);
    host.scrollTop += speed(last.clientY, b.top, b.bottom);
    const [mx, my] = at(last.clientX, last.clientY), x = Math.max(0, Math.min(room[0], mx)), y = Math.max(0, Math.min(room[1], my));
    const l = Math.min(x, x0), r = Math.max(x, x0), t = Math.min(y, y0), d = Math.max(y, y0);
    if (!box.isConnected) host.append(box);
    Object.assign(box.style, { left: `${l}px`, top: `${t}px`, width: `${r - l}px`, height: `${d - t}px` });
    const inside = places.flatMap(([el, a, c, f, g], i) => (a < r && f > l && c < d && g > t ? [i] : [])), now = inside.join();
    if (now !== before) { before = now; found(inside.map((i) => places[i][0])); }
  };
  const over = () => {
    host.onpointermove = host.onpointerup = host.onpointercancel = null;
    removeEventListener('keydown', esc, true);
    clearInterval(timer);
    box.remove();
  };
  const esc = (k) => { if (k.key !== 'Escape' || !last) return; k.preventDefault(); k.stopPropagation(); over(); found(null); };
  addEventListener('keydown', esc, true);
  host.setPointerCapture(e.pointerId);
  host.onpointermove = (m) => {
    if (!last && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 5) return;
    if (!last) { found([]); timer = setInterval(show, 30); } // the timer scrolls on while the pointer rests at an edge
    last = m;
    show();
  };
  host.onpointerup = host.onpointercancel = () => { const moved = !!last; over(); if (!moved) click(); };
}

export function dialog(title, body, buttons) {
  const d = h('dialog', {}, h('h2', {}, title), body, h('div.actions', {}, buttons));
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}

/**
 * Keeps `stage` at the media's shape, as large as `area` allows, and lets the user zoom in:
 * wheel towards the pointer, drag outside the crop (or with the middle button) to move around.
 */
export function fitStage(area, stage, size) {
  let zoom = 1, x = 0, y = 0;
  const label = h('output.time');
  const fit = () => {
    const { w, h: hh } = size();
    const s = Math.min((area.clientWidth - 32) / w, (area.clientHeight - 32) / hh) * zoom;
    const width = Math.max(1, w * s), height = Math.max(1, hh * s);
    const roomX = Math.abs(width - area.clientWidth) / 2 + 24, roomY = Math.abs(height - area.clientHeight) / 2 + 24;
    x = zoom === 1 ? 0 : Math.min(roomX, Math.max(-roomX, x));
    y = zoom === 1 ? 0 : Math.min(roomY, Math.max(-roomY, y));
    Object.assign(stage.style, { width: `${width}px`, height: `${height}px`, transform: `translate(${x}px, ${y}px)` });
    label.textContent = zoom === 1 ? 'Fit' : `${Math.round(zoom * 100)}%`;
    area.classList.toggle('zoomed', zoom > 1);
  };
  /** px, py: the point to keep still, measured from the middle of the area. */
  const zoomTo = (next, px = 0, py = 0) => {
    next = Math.min(16, Math.max(1, next));
    if (next < 1.02) next = 1;
    x = px - (px - x) * (next / zoom);
    y = py - (py - y) * (next / zoom);
    zoom = next;
    fit();
  };
  area.addEventListener('wheel', (e) => {
    e.preventDefault();
    const b = area.getBoundingClientRect();
    zoomTo(zoom * (e.deltaY < 0 ? 1.25 : 0.8), e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2);
  }, { passive: false });
  area.addEventListener('pointerdown', (e) => {
    // Drawing and cropping claim their own drags; the middle button always moves the picture.
    if (zoom === 1 || e.target.closest('.zoom-bar') || (e.button !== 1 && (e.button !== 0 || e.defaultPrevented))) return;
    e.preventDefault();
    e.stopPropagation();
    const from = [x - e.clientX, y - e.clientY];
    area.setPointerCapture(e.pointerId);
    area.onpointermove = (m) => { x = from[0] + m.clientX; y = from[1] + m.clientY; fit(); };
    area.onpointerup = area.onpointercancel = () => { area.onpointermove = area.onpointerup = area.onpointercancel = null; };
  });
  const keys = (e) => {
    if (!area.isConnected) return removeEventListener('keydown', keys);
    const step = { '=': 1.25, '+': 1.25, '-': 0.8, 0: 0 }[e.key];
    if (!e.ctrlKey || step === undefined || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    zoomTo(step ? zoom * step : 1);
  };
  addEventListener('keydown', keys);
  area.append(h('div.zoom-bar', { role: 'group', 'aria-label': 'Preview zoom' },
    h('button', { title: 'Zoom out (Ctrl + -)', 'aria-label': 'Zoom out', onclick: () => zoomTo(zoom * 0.8) }, '−'), label,
    h('button', { title: 'Zoom in (Ctrl + +)', 'aria-label': 'Zoom in', onclick: () => zoomTo(zoom * 1.25) }, '+'),
    h('button.reset', { title: 'Show everything (Ctrl + 0)', onclick: () => zoomTo(1) }, 'Fit')));
  new ResizeObserver(fit).observe(area);
  return fit;
}

/** What follows the pointer: the picture, and how many files when there are several. */
export function dragPicture(img, count = 1) {
  const canvas = h('canvas', { width: 128, height: 72 }), c = canvas.getContext('2d');
  const iw = img.naturalWidth ?? img.width, ih = img.naturalHeight ?? img.height, k = Math.min(128 / iw, 72 / ih), w = iw * k, t = ih * k;
  c.fillStyle = '#242424';
  c.fillRect(0, 0, 128, 72);
  if (iw) c.drawImage(img, (128 - w) / 2, (72 - t) / 2, w, t);
  if (count > 1) {
    c.font = '700 15px Arial';
    const wide = c.measureText(count).width + 14;
    c.fillStyle = '#161616';
    c.fillRect(0, 0, wide, 24);
    c.fillStyle = '#ececea';
    c.fillText(count, 7, 17);
  }
  return canvas.toDataURL();
}
