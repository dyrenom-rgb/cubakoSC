import { ask, attempt, choices, dragPicture, fitStage, h, icon, iconButton, mediaUrl, notify, openMenu, wordButton } from './dom.js';
import { exported, saveTo } from './save-to.js';
import { actionFor, comboOf, keyOf } from '../shared/shortcuts.js';
import { colorPick } from './color.js';
import { shapePick } from './shape-pick.js';
import { curve, dragSide, even, place, reachOf, SCALE, SIZE, toLocal, trace, turn } from '../shared/shape.js';
import { CropBox } from './crop-box.js';
import { fontPick, lookPanel } from './text-panel.js';
import { against, drawWords, lookOf, PLAIN } from '../shared/text-look.js';
import { dockable } from './panels.js';
import { contain, cropForRatio, FULL, outputLayout, RATIOS } from '../shared/geometry.js';

const TOOLS = [['crop', 'Crop'], ['move', 'Select'], ['arrow', 'Arrow'], ['box', 'Shapes'], ['paint', 'Annotate'], ['text', 'Text'], ['blur', 'Blur']];

export async function openImageEditor(host, name, { back, settings, set }) {
  const img = new Image();
  img.src = mediaUrl('media', name);
  await img.decode();
  const W = img.naturalWidth, H = img.naturalHeight;
  const unit = Math.max(2, Math.round(Math.max(W, H) / 320)); // line width that suits the picture
  let doc = { items: [], crop: { ...FULL }, ratio: 'free', fit: false };
  let undo = [], redo = [], tool = 'crop', color = '#ff5a3c', selected = -1;
  // Each kind starts where it suits the picture: thin outlines, a somewhat wider brush, and a blur strong enough to hide what is under it.
  const sizes = { text: 2, blur: 2, paint: 1.5, shape: 1 };
  const sizeKey = (k = item()?.type ?? tool) => ({ stroke: 'paint' }[k] ?? (k in sizes ? k : 'shape'));
  const next = { shape: 'rect', fill: false }, brush = { tool: 'brush' };
  // Shapes, text and crop are kept beside the picture, which itself never changes.
  const before = await ask('loadEdit', name), kept = before?.picture;
  if (kept) doc = { ...doc, ...kept };

  const canvas = h('canvas', { width: W, height: H });
  const ctx = canvas.getContext('2d');
  const stage = h('div.stage', {}, canvas), area = h('div.area', {}, stage);
  const fit = fitStage(area, stage, () => ({ w: W, h: H }));
  const crop = new CropBox(stage, { onInput: (r) => { doc.crop = r; info(); }, onCommit: () => commit() });
  crop.set({ rect: doc.crop, ratio: doc.fit ? null : RATIOS[doc.ratio], w: W, h: H });

  // Undo keeps whole documents; they are small lists of shapes.
  function commit() { undo.push(saved); redo = []; saved = structuredClone(doc); later(); draw(); }
  let timer, touched = false;
  const status = h('output.saved', { title: 'Changes are kept as you work. The picture itself is never changed.' }, 'Saved');
  let writing = Promise.resolve(true); // whoever leaves waits for the last write, thumbnail included
  function store() {
    clearTimeout(timer);
    if (touched) { touched = false; writing = writing.then(write); }
    return writing;
  }
  async function write() {
    try { const look = await small(); await ask('saveEdit', { name, edit: { picture: doc, look: !!look }, look }); } catch (e) { touched = true; status.textContent = 'Not saved'; notify(`Your changes could not be saved. ${e.message}`); return false; }
    if (!touched) status.textContent = 'Saved';
    return true;
  }
  const later = () => { touched = true; status.textContent = 'Saving'; clearTimeout(timer); timer = setTimeout(store, 500); };
  function travel(from, to) {
    if (!from.length) return;
    to.push(saved);
    doc = from.pop();
    saved = structuredClone(doc);
    selected = -1;
    later();
    crop.set({ rect: doc.crop, ratio: doc.fit ? null : RATIOS[doc.ratio] });
    ratioPick.sync(); fitPick.sync(); draw();
  }

  // Text is drawn at one size and then scaled; its thickness is its weight, plus a line around the letters.
  const font = (i) => `${(i.size ?? 2) < 2 ? 400 : 600} ${unit * 10}px "${i.font ?? 'Segoe UI'}", "Segoe UI", sans-serif`;
  const bounds = (i) => {
    if (i.type !== 'text') return { x: Math.min(i.x1, i.x2), y: Math.min(i.y1, i.y2), w: Math.abs(i.x2 - i.x1), h: Math.abs(i.y2 - i.y1) };
    ctx.font = font(i);
    const lines = i.text.split('\n');
    return { x: i.x1, y: i.y1, w: Math.max(unit * 3, ...lines.map((l) => ctx.measureText(l).width)), h: unit * 12 * lines.length };
  };
  // Text saved by earlier versions had its size as thickness.
  for (const i of doc.items) {
    if (i.type !== 'text' || i.scale !== undefined) continue;
    const scale = i.size / 2, b = bounds(i);
    Object.assign(i, { size: 2, scale, angle: 0, x1: i.x1 + (b.w * (scale - 1)) / 2, y1: i.y1 + (b.h * (scale - 1)) / 2 });
  }
  let saved = structuredClone(doc);

  function paint(c, item) {
    const p = place(item, bounds(item)), lw = item.size * unit, s = item.scale ?? 1;
    c.save();
    c.translate(p.cx, p.cy);
    c.rotate(p.a);
    c.strokeStyle = c.fillStyle = item.color;
    c.lineWidth = lw;
    c.lineCap = c.lineJoin = 'round';
    if (item.type === 'blur' && p.w >= 1 && p.h >= 1) {
      // Shrinking to a few pixels throws the detail away for good, so it cannot be sharpened back.
      const cell = Math.max(12, lw * 3), small = new OffscreenCanvas(Math.max(1, Math.round(p.w / cell)), Math.max(1, Math.round(p.h / cell))), q = small.getContext('2d');
      q.imageSmoothingQuality = 'high';
      // First everything around it, stretched, so that no part is left see-through where the area passes the edge of the picture.
      const r = reachOf(p), x = Math.max(0, r.x), y = Math.max(0, r.y), w = Math.min(W, r.x + r.w) - x, hh = Math.min(H, r.y + r.h) - y;
      if (w > 0 && hh > 0) q.drawImage(img, x, y, w, hh, 0, 0, small.width, small.height);
      q.scale(small.width / p.w, small.height / p.h);
      q.translate(p.w / 2, p.h / 2);
      q.rotate(-p.a);
      q.drawImage(img, -p.cx, -p.cy);
      c.imageSmoothingEnabled = true;
      c.drawImage(small, -p.w / 2, -p.h / 2, p.w, p.h);
    } else if (['box', 'line', 'stroke'].includes(item.type)) {
      const path = pathOf(item, p);
      if (item.type === 'box' && !['round', 'oval', 'heart', 'bubble'].includes(item.shape)) c.lineJoin = 'miter';
      if (item.fill && item.type === 'box') c.fill(path);
      c.stroke(path);
    } else if (item.type === 'text') {
      c.scale(s, s);
      c.font = font(item);
      c.textBaseline = 'top';
      const x = -p.w / s / 2, y = -p.h / s / 2, look = lookOf(item), pad = unit * 2.5;
      if (look.back) { c.globalAlpha = look.back; c.fillStyle = look.backColor ?? against(item.color); c.fillRect(x - pad, y - pad / 2, p.w / s + pad * 2, p.h / s + pad); c.globalAlpha = 1; }
      drawWords(c, item.text.split('\n'), (i) => [x, y + i * unit * 12], { color: item.color, look, px: unit * 10, weight: Math.max(0, item.size - 2) * unit * 0.2, scale: s });
    } else if (item.type === 'arrow') {
      const [x1, y1, x2, y2] = [item.x1 - p.cx, item.y1 - p.cy, item.x2 - p.cx, item.y2 - p.cy].map((v) => v * s);
      const a = Math.atan2(y2 - y1, x2 - x1), head = Math.min(lw * 5, Math.hypot(x2 - x1, y2 - y1)), tip = (d) => [x2 - head * Math.cos(a + d), y2 - head * Math.sin(a + d)];
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2 - head * 0.6 * Math.cos(a), y2 - head * 0.6 * Math.sin(a)); c.stroke();
      c.beginPath(); c.moveTo(x2, y2); c.lineTo(...tip(0.45)); c.lineTo(...tip(-0.45)); c.closePath(); c.fill();
    }
    c.restore();
  }
  /** The line a shape, a line or a brush stroke follows, around its own middle. */
  function pathOf(i, p) {
    const path = new Path2D(), s = i.scale ?? 1;
    if (i.type === 'stroke') curve(path, i.points.map(([x, y]) => [(x - 0.5) * p.w, (y - 0.5) * p.h]));
    else if (i.type === 'box') trace(path, i.shape ?? 'rect', p.w, p.h);
    else { path.moveTo((i.x1 - p.cx) * s, (i.y1 - p.cy) * s); path.lineTo((i.x2 - p.cx) * s, (i.y2 - p.cy) * s); }
    return path;
  }
  /** Whether a drawing is within `pad` of a point. */
  function touches(i, x, y, pad) {
    const p = place(i, bounds(i)), path = pathOf(i, p);
    ctx.save();
    ctx.resetTransform();
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.lineWidth = i.size * unit + pad * 2;
    const [lx, ly] = toLocal(p, x, y), hit = ctx.isPointInStroke(path, lx, ly) || (!!i.fill && ctx.isPointInPath(path, lx, ly));
    ctx.restore();
    return hit;
  }
  function render(c) {
    c.drawImage(img, 0, 0);
    for (const i of doc.items.filter((x) => x.type === 'blur')) paint(c, i); // blur sits under the drawings
    for (const i of doc.items.filter((x) => x.type !== 'blur')) paint(c, i);
  }
  const layout = () => outputLayout({ srcW: W, srcH: H, crop: doc.crop, ratio: RATIOS[doc.ratio], fit: doc.fit });
  function info() { const o = layout(); dims.textContent = `${o.width} × ${o.height} px`; }
  function draw() {
    render(ctx);
    showHandles();
    const kind = item()?.type ?? tool;
    shapes.hidden = !['box', 'line'].includes(kind);
    shapes.sync();
    textBox.hidden = kind !== 'text';
    words.hidden = !written();
    if (written() && document.activeElement !== words) words.value = written().text;
    fonts.sync();
    dress.sync();
    paintPick.hidden = tool !== 'paint';
    paintPick.sync();
    colorChoice.hidden = kind === 'blur' || kind === 'crop' || (tool === 'paint' && brush.tool === 'eraser');
    sizeSlider.hidden = kind === 'crop';
    sizeSlider.sync(); scaleSlider.sync(); angleSlider.sync(); colorChoice.sync(); areaSize.sync();
    canvas.style.cursor = tool === 'move' ? 'default' : 'crosshair';
    crop.root.classList.toggle('passive', tool !== 'crop');
    undoButton.disabled = !undo.length; redoButton.disabled = !redo.length;
    info();
  }

  // ---- the selected shape: corners scale it, sides stretch boxes and blurs, the round handle turns it ----
  const item = () => doc.items[selected];
  const at = (m) => { const b = canvas.getBoundingClientRect(); return [((m.clientX - b.left) / b.width) * W, ((m.clientY - b.top) / b.height) * H]; };
  const handles = h('div.handles', { hidden: true }, h('i.turn', { 'data-grip': 'turn', title: 'Drag to rotate. Hold Shift for steps of 15°.' }),
    ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'].map((g) => h(`i.grip.${g}`, { 'data-grip': g })));
  stage.append(handles);
  function showHandles() {
    const i = item();
    handles.hidden = !i;
    if (!i) return;
    const p = place(i, bounds(i)), pad = i.type === 'blur' ? 0 : i.type === 'text' ? unit * 2 : (i.size * unit) / 2, w = p.w + pad * 2, hh = p.h + pad * 2;
    Object.assign(handles.style, { left: `${((p.cx - w / 2) / W) * 100}%`, top: `${((p.cy - hh / 2) / H) * 100}%`, width: `${(w / W) * 100}%`, height: `${(hh / H) * 100}%`, rotate: `${i.angle ?? 0}deg` });
    handles.classList.toggle('sides', i.type === 'box' || i.type === 'blur');
  }
  handles.onpointerdown = (e) => {
    const { grip } = e.target.dataset, i = item();
    if (e.button !== 0 || !grip) return;
    e.preventDefault();
    const from = structuredClone(i), b = bounds(from), p = place(from, b), [x0, y0] = at(e), far = Math.max(1, Math.hypot(x0 - p.cx, y0 - p.cy));
    let moved = false;
    handles.setPointerCapture(e.pointerId);
    handles.onpointermove = (m) => {
      const [x, y] = at(m);
      moved = true;
      if (grip === 'turn') { const d = (Math.atan2(y - p.cy, x - p.cx) * 180) / Math.PI + 90; i.angle = turn(m.shiftKey ? Math.round(d / 15) * 15 : d); }
      else if (grip.length === 2) i.scale = limit(((from.scale ?? 1) * Math.hypot(x - p.cx, y - p.cy)) / far, SCALE);
      else Object.assign(i, dragSide(from, b, grip, x, y, unit * 2));
      draw();
    };
    handles.onpointerup = handles.onpointercancel = () => { handles.onpointermove = handles.onpointerup = handles.onpointercancel = null; if (moved) commit(); };
  };
  const limit = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));

  /** The topmost shape at a point, or -1. */
  function under(x, y) {
    const pad = unit * 4;
    return doc.items.findLastIndex((i) => { const p = place(i, bounds(i)), [lx, ly] = toLocal(p, x, y); return i.type === 'stroke' ? touches(i, x, y, pad) : Math.abs(lx) <= p.w / 2 + pad && Math.abs(ly) <= p.h / 2 + pad; });
  }
  area.oncontextmenu = (e) => {
    if (e.target.matches('input')) return;
    e.preventDefault();
    const hit = under(...at(e)), key = (id) => keyOf(id, settings().shortcuts), act = (id, label) => ({ label, hint: key(id), run: DO[id] });
    if (hit < 0) return openMenu(e, [{ label: 'Copy picture', hint: key('copy'), run: copy }, act('savePng', 'Save as PNG'), act('saveJpg', 'Save as JPG'), null,
      ...(undo.length ? [act('undo', 'Undo')] : []), ...(redo.length ? [act('redo', 'Redo')] : []), ...TOOLS.map(([id, label]) => act(`tool${id[0].toUpperCase()}${id.slice(1)}`, label))]);
    pickTool('move');
    selected = hit;
    draw();
    const moveTo = (to) => () => { const [i] = doc.items.splice(selected, 1); selected = to === 'front' ? doc.items.push(i) - 1 : (doc.items.unshift(i), 0); commit(); };
    openMenu(e, [{ label: 'Duplicate', run: () => {
      const i = structuredClone(item()), by = unit * 8;
      for (const k of ['x1', 'y1', 'x2', 'y2']) if (i[k] !== undefined) i[k] += by;
      selected = doc.items.push(i) - 1;
      commit();
    } }, ...(doc.items.length > 1 ? [{ label: 'Bring to front', run: moveTo('front') }, { label: 'Send to back', run: moveTo('back') }] : []), null, act('remove', 'Delete')]);
  };
  /** Follows the pointer until it is let go. */
  function follow(e, move, end) {
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = move;
    canvas.onpointerup = canvas.onpointercancel = () => { canvas.onpointermove = canvas.onpointerup = canvas.onpointercancel = null; end(); };
  }
  function freehand(e, x, y) {
    const pts = [[x, y]], i = { type: 'stroke', color, size: sizes.paint, scale: 1, angle: 0 };
    // Points are kept as parts of the box around them, so a stroke moves, scales and turns like any shape.
    const settle = () => {
      const [xs, ys] = [0, 1].map((k) => pts.map((p) => p[k]));
      Object.assign(i, { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) });
      const w = i.x2 - i.x1, hh = i.y2 - i.y1;
      i.points = pts.map(([px, py]) => [w ? (px - i.x1) / w : 0.5, hh ? (py - i.y1) / hh : 0.5]);
    };
    settle();
    selected = -1;
    doc.items.push(i);
    draw();
    follow(e, (m) => {
      for (const one of m.getCoalescedEvents?.() ?? [m]) { const p = at(one), last = pts.at(-1); if (Math.hypot(p[0] - last[0], p[1] - last[1]) > unit / 3) pts.push(p); }
      settle();
      draw();
    }, commit);
  }
  /** Takes away what the eraser touches: strokes, arrows, lines and shapes. Text and blurs stay, so nothing hidden comes back by accident. */
  function erase(e, x, y) {
    const before = doc.items.length, rub = (px, py) => { doc.items = doc.items.filter((i) => ['text', 'blur'].includes(i.type) || !touches(i, px, py, (sizes.paint * unit) / 2 + unit)); };
    selected = -1;
    rub(x, y);
    draw();
    follow(e, (m) => { for (const one of m.getCoalescedEvents?.() ?? [m]) rub(...at(one)); draw(); }, () => { if (doc.items.length !== before) commit(); });
  }
  const ring = h('div.ring', { hidden: true });
  stage.append(ring);
  canvas.addEventListener('pointermove', (e) => {
    ring.hidden = tool !== 'paint';
    if (ring.hidden) return;
    const [x, y] = at(e), rubbing = brush.tool === 'eraser', px = Math.max(3, ((sizes.paint + (rubbing ? 2 : 0)) * unit * canvas.clientWidth) / W);
    Object.assign(ring.style, { left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, width: `${px}px`, height: `${px}px`, borderColor: rubbing ? '#fff' : color });
  });
  canvas.addEventListener('pointerleave', () => { ring.hidden = true; });

  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const [x, y] = at(e);
    if (tool === 'text') return typeText(x, y);
    if (tool === 'paint') return brush.tool === 'eraser' ? erase(e, x, y) : freehand(e, x, y);
    let item, step;
    if (tool === 'move') {
      selected = under(x, y);
      draw();
      item = doc.items[selected];
      if (!item) return;
      const o = { ...item };
      step = (mx, my) => { item.x1 = o.x1 + mx - x; item.y1 = o.y1 + my - y; if (o.x2 !== undefined) { item.x2 = o.x2 + mx - x; item.y2 = o.y2 + my - y; } };
    } else {
      const line = tool === 'arrow' || (tool === 'box' && next.shape === 'line');
      item = { type: tool === 'box' && line ? 'line' : tool, x1: x, y1: y, x2: x, y2: y, color, size: sizes[sizeKey(tool)], scale: 1, angle: 0, ...(tool === 'box' && !line ? next : {}) };
      doc.items.push(item);
      selected = -1;
      step = (mx, my, m) => { [item.x2, item.y2] = m.shiftKey ? even(x, y, mx, my, line) : [mx, my]; };
    }
    let moved = false;
    canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = (m) => { moved = true; step(...at(m), m); draw(); };
    canvas.onpointerup = canvas.onpointercancel = () => {
      canvas.onpointermove = canvas.onpointerup = canvas.onpointercancel = null;
      const tiny = tool !== 'move' && Math.hypot(item.x2 - item.x1, item.y2 - item.y1) < unit * 2;
      if (tiny) { doc.items.pop(); draw(); } else if (moved) { if (tool !== 'move') selected = doc.items.length - 1; commit(); } // what was just drawn can be adjusted at once
    };
  };
  /** Changes a text's words or font and keeps its top left corner where it is, also when it is scaled or turned. */
  function reword(i, change) {
    const p = place(i, bounds(i));
    Object.assign(i, change);
    const q = place(i, bounds(i)), dx = (q.w - p.w) / 2, dy = (q.h - p.h) / 2, c = Math.cos(p.a), s = Math.sin(p.a);
    i.x1 += p.cx + dx * c - dy * s - q.cx;
    i.y1 += p.cy + dx * s + dy * c - q.cy;
  }
  const type = { font: settings().font ?? 'Segoe UI', look: { ...PLAIN } }; // for the next text
  const written = () => (item()?.type === 'text' ? item() : null);
  function typeText(x, y) {
    const scale = canvas.getBoundingClientRect().width / W;
    let finished = false;
    const input = h('input.typing', { 'aria-label': 'Text to add', placeholder: 'Type, then Enter' });
    Object.assign(input.style, { left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, color, fontSize: `${unit * 10 * scale}px`, fontFamily: `"${type.font}"` });
    const done = (keep) => {
      if (finished) return;
      finished = true;
      const text = input.value.trim();
      input.remove();
      if (keep && text) { doc.items.push({ type: 'text', x1: x, y1: y, text, color, font: type.font, look: { ...type.look }, size: sizes.text, scale: 1, angle: 0 }); selected = doc.items.length - 1; commit(); }
    };
    input.onblur = () => done(true);
    input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
    stage.append(input);
    input.focus();
  }

  /** The picture as it looks now, in full size. */
  function finished(type) {
    const flat = new OffscreenCanvas(W, H);
    render(flat.getContext('2d'));
    const o = layout(), out = new OffscreenCanvas(o.width, o.height), c = out.getContext('2d');
    const b = contain(o.cw, o.ch, o.width, o.height);
    if (b.w < o.width || b.h < o.height || type === 'image/jpeg') { c.fillStyle = '#000'; c.fillRect(0, 0, o.width, o.height); }
    c.imageSmoothingQuality = 'high';
    c.drawImage(flat, o.cx, o.cy, o.cw, o.ch, b.x, b.y, b.w, b.h);
    return out;
  }
  const encode = async (canvas, type, quality) => (await canvas.convertToBlob({ type, quality })).arrayBuffer();
  const output = (type) => encode(finished(type), type, 0.93);
  /** For the thumbnail in the library; null when there is nothing to show but the original. */
  async function small() {
    if (!doc.items.length && doc.ratio === 'free' && Object.keys(FULL).every((k) => Math.abs(doc.crop[k] - FULL[k]) < 1e-6)) return null;
    const full = finished('image/jpeg'), k = Math.min(1, 480 / full.width);
    const out = new OffscreenCanvas(Math.round(full.width * k), Math.max(1, Math.round(full.height * k))), c = out.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(full, 0, 0, out.width, out.height);
    return encode(out, 'image/jpeg', 0.85);
  }
  const mime = (ext = settings().imageType) => (ext === 'jpg' ? 'image/jpeg' : 'image/png');
  const save = (ext = settings().imageType) => attempt((async () => {
    const made = await ask('saveImage', { bytes: await output(mime(ext)), ext, from: name });
    if (made) exported('Saved as', made);
  })());
  const copy = () => attempt((async () => { await ask('copyImage', await output('image/png')); notify('Copied. Paste it anywhere.'); })());

  // One button: a click copies, a drag takes the picture out as a file. Writing that file starts with the press, so it is ready when the drag is.
  let ready = null, pressed = false;
  const outButton = h('button', { draggable: true, title: 'Click to copy. Or drag it into a folder, a chat or a web page.', onclick: copy,
    onpointerdown: (e) => {
      if (e.button !== 0) return;
      pressed = true;
      addEventListener('pointerup', () => { pressed = false; }, { once: true });
      ready = (async () => {
        const type = mime(), canvas = finished(type);
        await ask('holdImage', { bytes: await encode(canvas, type, 0.93), ext: settings().imageType, from: name });
        return dragPicture(canvas);
      })();
      ready.catch(() => {}); // told when a drag needs it
    },
    ondragstart: (e) => {
      e.preventDefault(); // Windows takes over, with the real file
      attempt(ready.then((picture) => { if (pressed) return ask('dragHeld', picture); }));
    } }, icon('grip'), 'Copy or drag');
  const saveButton = h('button.primary', { onclick: () => save() });
  const typePick = h('select', { 'aria-label': 'Picture format', title: 'Picture format', onchange: async () => { await set('imageType', typePick.value); showType(); } },
    h('option', { value: 'png' }, 'PNG'), h('option', { value: 'jpg' }, 'JPG'));
  const showType = () => { typePick.value = settings().imageType; saveButton.textContent = `Save as ${settings().imageType.toUpperCase()}`; };
  showType();

  function reshape() {
    const r = RATIOS[doc.ratio];
    doc.crop = r && !doc.fit ? cropForRatio(r, W, H, doc.crop) : doc.crop;
    crop.set({ rect: doc.crop, ratio: doc.fit ? null : r });
    commit();
  }
  const toolPick = h('div.tool-list', { role: 'group', 'aria-label': 'Tools' }, TOOLS.map(([id, label]) =>
    h('button', { 'data-tool': id, onclick: () => pickTool(id) }, icon(id), label)));
  function pickTool(id) {
    tool = id;
    if (id !== 'move') selected = -1;
    ring.hidden = true;
    for (const b of toolPick.children) b.setAttribute('aria-pressed', String(b.dataset.tool === id));
    draw();
  }
  const shapes = shapePick(() => (item() ? { shape: item().type === 'line' ? 'line' : item().shape ?? 'rect', fill: item().fill } : next), (v) => {
    Object.assign(next, v);
    const i = item();
    if (!i) return;
    Object.assign(i, v); // a selected shape becomes the other one
    if (v.shape) { i.type = v.shape === 'line' ? 'line' : 'box'; if (v.shape === 'line') delete i.shape; }
    commit();
  });
  const paintPick = choices('Annotate tool', [['brush', 'Brush'], ['eraser', 'Eraser']], () => brush.tool, (v) => { brush.tool = v; draw(); });
  /** The exact size of the selected shape, in pixels of the picture. */
  const sides = ['Width', 'Height'].map((label, k) => h('input', { type: 'number', min: 1, max: 20000, 'aria-label': label, onchange: (e) => {
    const i = item(), v = Math.round(Number(e.target.value)), b = i && bounds(i);
    if (!i || !(v >= 1)) return areaSize.sync();
    const half = v / (i.scale ?? 1) / 2;
    if (k) Object.assign(i, { y1: b.y + b.h / 2 - half, y2: b.y + b.h / 2 + half }); else Object.assign(i, { x1: b.x + b.w / 2 - half, x2: b.x + b.w / 2 + half });
    commit();
  } }));
  const areaSize = h('div.area-size', {}, h('label', {}, 'Width', sides[0]), h('label', {}, 'Height', sides[1]));
  areaSize.sync = () => {
    const i = item();
    areaSize.hidden = !['box', 'blur'].includes(i?.type);
    if (areaSize.hidden) return;
    const p = place(i, bounds(i));
    sides[0].value = Math.round(p.w);
    sides[1].value = Math.round(p.h);
  };
  const words = h('textarea', { rows: 2, 'aria-label': 'Words', oninput: () => { if (written()) { reword(written(), { text: words.value }); draw(); } },
    onchange: () => { if (written() && !words.value.trim()) return DO.remove(); commit(); } });
  const fonts = fontPick(() => written()?.font ?? type.font, (font) => { type.font = font; set('font', font); if (written()) { reword(written(), { font }); commit(); } });
  const dress = lookPanel(() => ({ color: written()?.color ?? color, look: written() ? lookOf(written()) : type.look }), (look, done) => { type.look = look; if (written()) { written().look = look; if (done) commit(); else draw(); } }, { settings, set });
  const textBox = h('div.group', {}, words, fonts, dress);
  canvas.addEventListener('dblclick', () => { if (written()) { words.focus(); words.select(); } });
  const ratioPick = choices('Ratio', Object.keys(RATIOS).map((r) => [r, r === 'free' ? 'Free' : r]), () => doc.ratio, (v) => { doc.ratio = v; reshape(); });
  const fitPick = choices('How to reach the ratio', [[false, 'Crop to fill'], [true, 'Fit with bars']], () => doc.fit, (v) => { doc.fit = v; if (v) doc.crop = { ...FULL }; reshape(); });
  const colorChoice = colorPick(() => item()?.color ?? color, (c, done) => { color = c; if (!item()) return; item().color = c; if (done) commit(); else draw(); }, { settings, set });
  /** A slider that shows while it moves and becomes one undo step when let go. */
  function slider(label, [min, max], step, get, put, show) {
    const value = h('output.time'), words = h('span', {}, label), input = h('input', { type: 'range', min, max, step, 'aria-label': label, oninput: () => { put(Number(input.value)); draw(); }, onchange: () => { if (item()) commit(); } });
    const el = h('div.slider', {}, words, input, value);
    el.sync = () => { input.value = get(); value.textContent = show(get()); };
    return Object.assign(el, { input, words });
  }
  const sizeSlider = slider('Thickness', SIZE, 0.5, () => item()?.size ?? sizes[sizeKey()], (v) => { sizes[sizeKey()] = v; if (item()) item().size = v; }, (v) => (sizeKey() === 'text' ? String(v) : `${Math.max(1, Math.round(v * unit))} px`));
  const scaleSlider = slider('Scale', SCALE, 0.05, () => item()?.scale ?? 1, (v) => { item().scale = v; }, (v) => `${Math.round(v * 100)}%`);
  const angleSlider = slider('Rotation', [-180, 180], 1, () => item()?.angle ?? 0, (v) => { item().angle = v; }, (v) => `${v}°`);
  const shapeHint = h('p.quiet', {}, 'Draw something, or click it with Select, to scale and rotate it.');
  for (const [el, plain] of [[sizeSlider, sizeSlider.sync], [scaleSlider, scaleSlider.sync]]) el.sync = () => {
    plain();
    const blur = (item()?.type ?? tool) === 'blur';
    if (el === sizeSlider) { el.words.textContent = blur ? 'Strength' : 'Thickness'; el.input.setAttribute('aria-label', el.words.textContent); if (blur) el.lastChild.textContent = String(el.input.value); return; }
    scaleSlider.hidden = angleSlider.hidden = !item();
    shapeHint.hidden = !!item();
    shapeHint.textContent = { crop: 'Drag the frame on the picture to crop it.', box: 'Drag on the picture to draw. Hold Shift for a circle, a square or even sides.', arrow: 'Drag from the tail to the point. Hold Shift for straight angles.',
      paint: brush.tool === 'eraser' ? 'Drag over a stroke, a shape or an arrow to take it away.' : 'Draw freely on the picture.', text: 'Click where the text should go.', blur: 'Drag over what should be hidden.', move: 'Click something you drew to move, scale or rotate it.' }[tool];
  };
  const dims = h('output.dims');
  const undoButton = wordButton('Undo', '', () => travel(undo, redo)), redoButton = wordButton('Redo', '', () => travel(redo, undo));
  const saveToPick = saveTo({ settings, set });
  const showKeys = () => {
    for (const [el, id, words] of [[undoButton, 'undo', 'Undo'], [redoButton, 'redo', 'Redo'], ...TOOLS.map(([t, label], i) => [toolPick.children[i], `tool${t[0].toUpperCase()}${t.slice(1)}`, label])]) {
      const key = keyOf(id, settings().shortcuts);
      el.title = key ? `${words} (${key})` : words;
    }
  };
  showKeys();

  const aside = h('aside', {}, h('div.options', {},
      toolPick, shapes, paintPick, textBox, colorChoice, sizeSlider, areaSize, scaleSlider, angleSlider, shapeHint,
      h('h3', {}, 'Frame'), ratioPick, fitPick),
    h('div.export', {}, h('div.row', {}, h('h3', {}, 'Export'), dims), h('label.row', {}, h('span', {}, 'Save to'), saveToPick),
      h('div.out', {}, outButton, h('div.split', {}, saveButton, typePick))));
  host.append(h('div.editor-bar', {}, iconButton('back', 'Back to library', back), h('h1', {}, name.replace(/\.[^.]+$/, '')), h('span.grow'), status, undoButton, redoButton),
    dockable('image', area, aside));
  const thickness = (by) => { const k = sizeKey(); sizes[k] = limit((item()?.size ?? sizes[k]) + by, SIZE); if (item()) { item().size = sizes[k]; commit(); } else draw(); };
  const scaleBy = (k) => { if (item()) { item().scale = limit((item().scale ?? 1) * k, SCALE); commit(); } };
  const turnBy = (d) => { if (item()) { item().angle = turn((item().angle ?? 0) + d); commit(); } };
  const DO = {
    undo: () => travel(undo, redo), redo: () => travel(redo, undo), remove: () => { if (selected >= 0) { doc.items.splice(selected, 1); selected = -1; commit(); } },
    ...Object.fromEntries(TOOLS.map(([id]) => [`tool${id[0].toUpperCase()}${id.slice(1)}`, () => pickTool(id)])),
    toolPaint: () => { brush.tool = 'brush'; pickTool('paint'); }, toolErase: () => { brush.tool = 'eraser'; pickTool('paint'); },
    lineThinner: () => thickness(-0.5), lineThicker: () => thickness(0.5), smaller: () => scaleBy(1 / 1.1), larger: () => scaleBy(1.1), turnLeft: () => turnBy(-5), turnRight: () => turnBy(5), copy, savePng: () => save('png'), saveJpg: () => save('jpg'),
  };
  const keys = (e) => {
    if (e.target.matches('input:not([type=range]), select, textarea') || (e.target.matches('[type=range]') && /^(Arrow|Home|End|Page)/.test(e.key)) || document.querySelector('dialog[open]')) return;
    const combo = comboOf(e), id = actionFor(combo, 'image', settings().shortcuts)?.id ?? (combo === 'Backspace' ? 'remove' : combo === 'Ctrl+Shift+Z' ? 'redo' : null);
    if (!id || (/^(Space|Enter)$/.test(combo) && e.target.matches('button'))) return;
    e.preventDefault();
    DO[id]();
  };
  addEventListener('keydown', keys);
  requestAnimationFrame(fit);
  pickTool('crop');
  if (kept && before.look === undefined) later(); // edited by an earlier version, which made no thumbnail
  return { save: store, settings() { showKeys(); saveToPick.sync(); showType(); }, close: async () => { removeEventListener('keydown', keys); await store(); } };
}
