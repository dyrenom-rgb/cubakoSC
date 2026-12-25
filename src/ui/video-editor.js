import { ask, attempt, choices, clock, fitStage, h, icon, iconButton, dialog, mediaUrl, notify, on, openMenu, selectFrame, toggle, wordButton } from './dom.js';
import { pickMedia } from './clip-picker.js';
import { drawClip, drawLayer, drawPaint, drawStills, drawText, shapeTouches, textRect } from './compose.js';
import { colorPick } from './color.js';
import { CropBox } from './crop-box.js';
import { meter } from './meter.js';
import { exported, saveTo } from './save-to.js';
import { arrange, cutAt, cutsOf, has as holds, lift, ripple, runOf, runs, tidy, tinted, tintLayers, trimPart, trimRipple } from '../shared/timeline.js';
import { actionFor, comboOf, keyOf } from '../shared/shortcuts.js';
import { fontPick, lookPanel } from './text-panel.js';
import { shapePick } from './shape-pick.js';
import { even } from '../shared/shape.js';
import { lookOf, PLAIN } from '../shared/text-look.js';
import { dockable, resizable, rowEdge, rowHeight, rowsResized } from './panels.js';
import { Player } from './player.js';
import { CLEAN, isCleaned, isSilent, carryOver, frameOnSource, gridLines, safeZone, snapTo, spanOf, clipGain, clipLength, cropForRatio, FULL, layerRect, locate, MIN_CLIP, newClip, newEdit, outputLayout, RATIOS, SOUND, splitAt, stack, startOf, totalLength, upgradeEdit } from '../shared/geometry.js';

let onProgress = () => {};
on('export-progress', (p) => onProgress(p));
/** What was copied or cut. It is kept here, so it can be pasted in another video or project too. */
let shelf = null;

const plain = (name) => name.replace(/\.[^.]+$/, '');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** How far point p is from the line between a and b. */
function apart([x, y], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, along = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(x - ax - along * dx, y - ay - along * dy);
}

/** `name` is a video in the library, or a project file. */
export async function openVideoEditor(host, name, { back, open, settings, set, controls }) {
  const infos = new Map();
  const learn = async (n) => {
    if (infos.has(n)) return;
    const i = await ask('info', n);
    if (!i.width || !i.duration) throw new Error('This file has no readable video.');
    infos.set(n, i);
  };
  const learnSound = async (n) => {
    const i = infos.get(n) ?? await ask('info', n);
    if (!i.tracks.length || !i.duration) throw new Error('This file has no readable sound.');
    infos.set(n, i);
  };
  let ids = 0;
  const whole = (n) => newClip(++ids, n, infos.get(n).duration);
  const stored = await ask('loadEdit', name);
  const isProject = /\.(cubakosc|screenit)$/i.test(name);
  if (!isProject) await learn(name);
  else if (!stored?.clips?.length) throw new Error('The project could not be read.');

  let edit;
  if (stored) {
    // Clips whose file has since been deleted drop out of the timeline.
    const present = async (list, get = learn) => {
      const kept = [];
      for (const c of list) try { if (c.gap) { kept.push({ ...c, id: ++ids }); continue; } await get(c.name); kept.push({ ...c, id: ++ids, end: Math.min(c.end, infos.get(c.name).duration) }); } catch { /* gone */ }
      return kept;
    };
    const old = upgradeEdit(stored), clips = await present(old.clips), layers = await present(old.layers), audios = await present(old.audios, learnSound);
    // A gap keeps the name of the video it was cut from, for its frame. Any other will do when that one is gone.
    const real = clips.find((c) => !c.gap);
    for (const c of clips) if (c.gap && !clips.some((x) => !x.gap && x.name === c.name)) { try { await learn(c.name); } catch { if (real) c.name = real.name; } }
    if (real) edit = { ...old, clips, layers, audios, texts: old.texts.map((t) => ({ ...t, id: ++ids })), paints: old.paints.map((p) => ({ ...p, id: ++ids })), markers: old.markers.map((m) => ({ ...m, id: ++ids })) };
    else if (isProject) throw new Error('Its videos are no longer in the library.');
    if (clips.length + layers.length + audios.length < old.clips.length + old.layers.length + old.audios.length) notify('Some clips in this timeline no longer exist and were left out.');
  }
  const sources = isProject ? [...new Set(edit.clips.map((c) => c.name))] : [name];
  edit ??= newEdit(sources.map(whole));
  /** Every piece on the timeline that has no colour yet gets one. */
  function tint() {
    edit.clips = tinted(edit.clips);
    const used = edit.clips.filter((c) => !c.gap).map((c) => c.tint);
    for (const list of [edit.layers, edit.audios, edit.texts, edit.paints]) { tintLayers(list, used); used.push(...list.map((x) => x.tint)); }
  }
  tint();

  let undo = [], redo = [], saved = structuredClone(edit);
  // `picked` is what the panels act on: { kind: 'clip' | 'pc' | 'mic' | 'layer' | 'audio' | 'text' | 'paint' | 'marker', id }.
  let way = 1, speed = 1, resting = null; // playing backwards is -1; `resting` is where the playhead stays while an edge that is dragged shows its own moment
  let t = 0, playing = false, picked = null, zoom = 1, scale = null, touched = false, exporting = false, closed = false, tab = 'frame';
  let output = { format: 'mp4', shortSide: 0 };
  const total = () => totalLength(edit.clips);
  // ---- what is selected: `picked`, and with it the others in `also`, which holds only as long as `picked` stays the same ----
  const PART = { clip: 'video', pc: 'pc', mic: 'mic' }, listOf = { layer: 'layers', audio: 'audios', text: 'texts', paint: 'paints', marker: 'markers' };
  let also = { of: null, list: [] };
  const tracksOf = (n) => infos.get(n).tracks;
  /** The clips a piece on the main row is made of. */
  const runFor = ({ kind, id }) => { const r = PART[kind] && runOf(edit.clips, PART[kind], id); return r ? edit.clips.slice(r.from, r.to + 1) : null; };
  const lookUp = (p) => (PART[p.kind] ? runFor(p)?.[0] : edit[listOf[p.kind]].find((x) => x.id === p.id)) ?? null;
  const same = (a, b) => a?.kind === b?.kind && (a?.id ?? '') === (b?.id ?? '');
  /** Everything selected, each piece by the id it is drawn with. */
  const selection = () => (picked ? [picked, ...(also.of === picked ? also.list : [])].filter(lookUp).map((p) => (PART[p.kind] && lookUp(p).id !== p.id ? { ...p, id: lookUp(p).id } : p)) : []);
  const isPicked = (p) => selection().some((x) => same(x, p));
  const find = (kind) => (picked?.kind === kind ? lookUp(picked) : null);
  /** What the timeline's rules need to know. A gap at the end stays while something else still plays there. */
  const rules = (list = edit) => ({ tracksOf, newId: () => ++ids, until: Math.max(0, ...[...list.layers, ...list.audios, ...list.texts].map((x) => { const r = range(x); return r.at + r.len; })) });
  /** When something on top of the video shows, in timeline seconds. */
  const range = (x) => ({ at: x.at, len: x.end === undefined ? x.len : clipLength(x) });

  // ---- picture: the Frame tab shows the source with its crop, every other tab the finished frame ----
  const result = h('canvas.result', { 'aria-label': 'Finished picture' }), outline = h('div.outline', { hidden: true }, h('i.grip.se'));
  const guideLines = h('canvas.guides'), ring = h('div.ring', { hidden: true }, h('span')), glass = h('div.glass', {}, guideLines, outline, ring);
  const stage = h('div.stage.video'), area = h('div.area', {}, stage);
  // Cleaned copies are made in the background, once per file and setting. Until one is ready the sound plays as it is.
  const cleaning = new Map(); // address -> 'working' | 'ready' | 'failed'
  function cleaned(clip, track, index) {
    const sound = clip.audio[track] ?? clip.audio;
    if (!isCleaned(sound)) return null;
    const { clean = 'off', enhance = false } = sound, url = mediaUrl(`clean-${index}-${clean}-${enhance ? 1 : 0}`, clip.name);
    if (!cleaning.has(url)) {
      cleaning.set(url, 'working');
      ask('cleanSound', { name: clip.name, index, clean, enhance }).then(() => cleaning.set(url, 'ready'), (e) => { cleaning.set(url, 'failed'); notify(`This sound could not be cleaned. ${e.message}`); }).finally(() => { if (!closed) syncPanels(); });
    }
    return cleaning.get(url) === 'ready' ? url : null;
  }
  // Some files do not play on every PC, by their format or the graphics card. Those get a converted copy, for the preview only.
  const copies = new Map(); // name -> 'working' | 'ready' | 'failed'
  const copyNote = h('p.copy-note', { role: 'status', hidden: true });
  area.append(copyNote);
  function makeCopy(name) {
    const was = copies.get(name);
    if (was === 'working' || was === 'failed') return;
    const say = () => {
      const working = [...copies].find(([, s]) => s === 'working'), failed = [...copies].find(([, s]) => s === 'failed');
      copyNote.hidden = !working && !failed;
      copyNote.textContent = working ? `This PC cannot play "${plain(working[0])}" as it is. Making a copy for the preview. The original is not changed.`
        : failed ? `"${plain(failed[0])}" does not play on this PC. Try Settings, Playback: turn off the graphics card for playing videos.` : '';
    };
    if (was === 'ready') { copies.set(name, 'failed'); return say(); } // the copy does not play either
    copies.set(name, 'working');
    say();
    ask('playable', name).then(() => { copies.set(name, 'ready'); if (!closed) player.reload(name); }, (e) => { console.error(e); copies.set(name, 'failed'); }).finally(say);
  }
  let framed = null, onClip = null, ticked = 0;
  const player = new Player(stage, infos, cleaned, (name) => copies.get(name) === 'ready');
  const currentIndex = () => locate(edit.clips, t).index;
  const current = () => edit.clips[currentIndex()];
  const source = () => infos.get(current().name);
  const layout = () => {
    const c = edit.clips[0], i = infos.get(c.name);
    return outputLayout({ srcW: i.width, srcH: i.height, crop: edit.crops[c.name], ratio: RATIOS[edit.ratio], fit: edit.fit, shortSide: output.shortSide || null });
  };
  const finished = () => tab !== 'frame';
  const fit = fitStage(area, stage, () => { if (finished()) { const o = layout(); return { w: o.width, h: o.height }; } return { w: source().width, h: source().height }; });
  const crop = new CropBox(stage, { onInput: (r) => { edit.crops[current().name] = r; settle(true); dimensions(); }, onCommit: () => commit() });
  const above = h('canvas.above'); // texts, layers and paint over the uncut source, in the Frame tab
  crop.root.before(above);
  stage.append(result, glass);
  const preview = h('canvas.preview', { 'aria-label': 'Preview of the exported frame' }), previewBox = h('div.preview-box', {}, preview);
  const span = () => spanOf(edit, total());
  function dimensions() {
    const o = layout(), s = span();
    dims.textContent = `${o.width} × ${o.height}, ${clock(s ? s.end - s.start : total(), true)}${s ? ' (in to out)' : ''}`;
  }
  /** Draws the frame at the playhead. False while a video is still finding its place, and then nothing is drawn. */
  function drawFrame(canvas, w, hh) {
    const clip = current(), { deck } = player;
    const dark = !holds(clip, 'video'); // the picture was deleted here
    if (!dark && !deck.ready) return false;
    if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; }
    const c = canvas.getContext('2d');
    if (dark) { c.fillStyle = '#000'; c.fillRect(0, 0, w, hh); } else drawClip(c, w, hh, deck.video, edit.crops[clip.name]);
    drawOnTop(c, w, hh);
    return true;
  }
  /** Layers, texts and paint at the playhead. */
  function drawOnTop(c, w, hh) {
    for (const l of edit.layers) {
      const d = player.layers.get(l.id);
      if (d?.ready && visible(l)) drawLayer(c, w, hh, l, d.video, infos.get(l.name));
    }
    for (const x of edit.texts) if (visible(x)) drawText(c, x, w, hh);
    for (const p of edit.paints) if (visible(p)) drawPaint(c, p.strokes, w, hh);
  }
  /** The same things over the uncut source, where the frame lies on it. With bars the frame, and so this canvas, reaches past the picture. */
  function drawAbove() {
    const { width: W, height: H } = source(), o = layout(), f = frameOnSource({ srcW: W, srcH: H, crop: edit.crops[current().name], ratio: o.width / o.height, fit: true });
    const x = Math.min(0, f.x), y = Math.min(0, f.y), w = Math.max(W, f.x + f.w) - x, hh = Math.max(H, f.y + f.h) - y;
    const k = Math.min((stage.clientWidth * devicePixelRatio) / W, 1600 / w), cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(hh * k));
    if (above.width !== cw || above.height !== ch) { above.width = cw; above.height = ch; }
    Object.assign(above.style, { left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, width: `${(w / W) * 100}%`, height: `${(hh / H) * 100}%` });
    const c = above.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, cw, ch);
    c.translate((f.x - x) * k, (f.y - y) * k);
    drawOnTop(c, Math.max(1, Math.round(f.w * k)), Math.max(1, Math.round(f.h * k)));
  }
  function paint() {
    const o = layout(), canvas = finished() ? result : preview;
    const k = finished() ? Math.min(1, (stage.clientWidth * devicePixelRatio) / o.width, 1600 / o.width) : Math.min(previewBox.clientWidth / o.width, previewBox.clientHeight / o.height);
    const w = Math.max(2, Math.round(o.width * k)), hh = Math.max(2, Math.round(o.height * k));
    const drawn = drawFrame(canvas, w, hh);
    if (drawn && finished()) showOutline(canvas.getContext('2d'), w, hh);
    if (finished()) drawGuides(); else drawAbove();
  }
  function rectOf(kind, x, c, w, hh) { return kind === 'text' ? textRect(c, x, w, hh) : layerRect(x, infos.get(x.name), w, hh); }
  const visible = (x) => { const { at, len } = range(x); return t >= at && t < at + len; };
  function showOutline(c, w, hh) {
    const kind = picked?.kind, x = (kind === 'text' || kind === 'layer') && find(kind);
    outline.hidden = !x || !visible(x) || playing || tab === 'paint';
    if (outline.hidden) return;
    const r = rectOf(kind, x, c, w, hh);
    Object.assign(outline.style, { left: `${(r.x / w) * 100}%`, top: `${(r.y / hh) * 100}%`, width: `${(r.w / w) * 100}%`, height: `${(r.h / hh) * 100}%` });
  }

  /**
   * Texts, layers and paint are kept as fractions of the frame, so a frame of another shape would stretch them. This moves them from the
   * frame as it was at the last change to the frame as it is now, so they keep their shape and stay where they are on the picture.
   */
  function settle(always = false) {
    const frameOf = (e) => { const { name: n } = e.clips[0], i = infos.get(n); return { n, ...frameOnSource({ srcW: i.width, srcH: i.height, crop: e.crops[n], ratio: RATIOS[e.ratio], fit: e.fit }) }; };
    let a = frameOf(saved);
    const b = frameOf(edit);
    if (a.n !== b.n) { // another video sets the frame now: keep the old frame's shape, as large as fits in the new one
      const s = Math.min(b.w / a.w, b.h / a.h), w = a.w * s, hh = a.h * s;
      a = { x: b.x + (b.w - w) / 2, y: b.y + (b.h - hh) / 2, w, h: hh };
    }
    if (!always && ['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) < 0.01)) return;
    Object.assign(edit, structuredClone(carryOver(saved, a, b)));
  }

  // ---- guides: only on screen, never in the export ----
  let held = {}, guidesDrawn = '';
  /** The lines things snap to: always the middle and the edges, and the grid and safe zone while they show. In pixels of a w x hh frame. */
  function lines(w, hh) {
    const { grid, safe } = settings().guides, z = safeZone(w, hh), cell = Math.min(w, hh) / 10;
    const gridX = grid ? gridLines(w, cell) : [], gridY = grid ? gridLines(hh, cell) : [];
    return { z, gridX, gridY, x: [0, w / 2, w, ...(safe ? [z.left * w, (1 - z.right) * w] : []), ...gridX], y: [0, hh / 2, hh, ...(safe ? [z.top * hh, (1 - z.bottom) * hh] : []), ...gridY] };
  }
  function drawGuides() {
    const { grid, safe, centre } = settings().guides, k = devicePixelRatio;
    const w = Math.min(4000, Math.round(stage.clientWidth * k)), hh = Math.min(4000, Math.round(stage.clientHeight * k)), key = JSON.stringify([w, hh, grid, safe, centre, held]);
    if (key === guidesDrawn) return;
    guidesDrawn = key;
    guideLines.width = w;
    guideLines.height = hh;
    const c = guideLines.getContext('2d'), l = lines(w, hh);
    // Each line is light beside dark, so it shows on any picture.
    const line = (x1, y1, x2, y2, light, dark = '#0008') => {
      for (const [color, off] of [[dark, k], [light, 0]]) { c.strokeStyle = color; c.lineWidth = k; c.beginPath(); c.moveTo(x1 + (x1 === x2 ? off : 0), y1 + (y1 === y2 ? off : 0)); c.lineTo(x2 + (x1 === x2 ? off : 0), y2 + (y1 === y2 ? off : 0)); c.stroke(); }
    };
    if (grid) { for (const x of l.gridX) line(x, 0, x, hh, '#ffffff50', '#0004'); for (const y of l.gridY) line(0, y, w, y, '#ffffff50', '#0004'); }
    if (centre) { line(w / 2, 0, w / 2, hh, '#ffffffc0'); line(0, hh / 2, w, hh / 2, '#ffffffc0'); }
    if (safe) {
      const x1 = l.z.left * w, x2 = (1 - l.z.right) * w, y1 = l.z.top * hh, y2 = (1 - l.z.bottom) * hh;
      c.fillStyle = '#0e0e0e59';
      c.fillRect(0, 0, w, y1); c.fillRect(0, y2, w, hh - y2); c.fillRect(0, y1, x1, y2 - y1); c.fillRect(x2, y1, w - x2, y2 - y1);
      line(x1, y1, x2, y1, '#fff'); line(x1, y2, x2, y2, '#fff'); line(x1, y1, x1, y2, '#fff'); line(x2, y1, x2, y2, '#fff');
    }
    if (held.x !== undefined) line(held.x * w, 0, held.x * w, hh, '#ff5a3c');
    if (held.y !== undefined) line(0, held.y * hh, w, held.y * hh, '#ff5a3c');
  }
  const flip = (k) => set('guides', { ...settings().guides, [k]: !settings().guides[k] });

  // ---- working directly on the finished picture ----
  const point = (e) => { const b = glass.getBoundingClientRect(); return [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height]; };
  function drag(el, e, move, done) {
    el.setPointerCapture(e.pointerId);
    el.onpointermove = move;
    el.onpointerup = el.onpointercancel = (u) => { el.onpointermove = el.onpointerup = el.onpointercancel = null; done(u); };
  }
  glass.onpointerdown = (e) => {
    if (e.button === 2 && tab === 'paint') { // drag sideways with the right button to size the brush
      const from = brush.size, x0 = e.clientX;
      return drag(glass, e, (m) => setBrush(from + (m.clientX - x0) * 0.0003), () => {});
    }
    if (e.button !== 0) return;
    const [px, py] = point(e);
    if (tab === 'paint') { e.preventDefault(); return stroke(e, px, py); }
    const c = result.getContext('2d'), w = result.width, hh = result.height;
    const under = (kind, list) => list.findLast((x) => { if (!visible(x)) return false; const r = rectOf(kind, x, c, w, hh); return px * w >= r.x && px * w <= r.x + r.w && py * hh >= r.y && py * hh <= r.y + r.h; });
    const resizing = e.target.closest('.grip');
    let kind = resizing ? picked.kind : 'text', x = resizing ? find(kind) : under('text', edit.texts);
    if (!x) { kind = 'layer'; x = under('layer', edit.layers); }
    if (!x) return pick(null);
    e.preventDefault();
    document.activeElement?.blur();
    if (playing) setPlaying(false);
    pick({ kind, id: x.id });
    const from = { ...x }, copying = e.altKey && !resizing;
    let moved = false;
    drag(glass, e, (m) => {
      const [mx, my] = point(m);
      if (!moved && copying) {
        if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 4) return;
        const [twin] = twins([picked]);
        pick(twin);
        x = lookUp(twin);
      }
      moved = true;
      if (resizing && kind === 'layer') x.w = clamp(from.w + mx - px, 0.05, 2);
      else if (resizing) { const r = Math.abs(my - from.y) / Math.max(0.01, Math.abs(py - from.y)); x.size = clamp(from.size * r, 0.02, 0.6); }
      else {
        x.x = from.x + mx - px;
        x.y = from.y + my - py;
        held = {};
        if (settings().guides.snap && !m.ctrlKey) {
          const r = rectOf(kind, x, c, w, hh), l = lines(w, hh), near = (8 * w) / glass.clientWidth;
          const sx = snapTo(l.x, r.x, r.w, near), sy = snapTo(l.y, r.y, r.h, near);
          if (sx) { x.x += sx.by / w; held.x = sx.line / w; }
          if (sy) { x.y += sy.by / hh; held.y = sy.line / hh; }
        }
      }
      syncPanels();
    }, () => { held = {}; if (moved) commit({ quiet: !copying }); });
  };

  // Shapes start with a thinner line than the brush, and each keeps its own.
  const thick = { brush: 0.012, shape: 0.006 };
  const brush = { tool: 'brush', color: '#ff5a3c', shape: 'rect', fill: false, get size() { return thick[this.tool === 'shape' ? 'shape' : 'brush']; }, set size(v) { thick[this.tool === 'shape' ? 'shape' : 'brush'] = v; } };
  /** How wide the tool in use paints or erases, as a fraction of the frame's height. */
  const reach = () => (brush.tool === 'eraser' ? Math.max(brush.size, 0.024) : brush.size);
  // A ring shows the size on the picture: under the pointer, or in the middle while the size changes from elsewhere.
  let over = null, ringTimer;
  function showRing(sizing = false) {
    const at = over ?? (sizing ? [0.5, 0.5] : null);
    ring.hidden = tab !== 'paint' || !at;
    if (ring.hidden) return;
    const px = Math.max(3, reach() * glass.clientHeight);
    Object.assign(ring.style, { left: `${at[0] * 100}%`, top: `${at[1] * 100}%`, width: `${px}px`, height: `${px}px`, borderColor: brush.tool === 'eraser' ? '#fff' : brush.color });
    if (!sizing) return;
    ring.firstChild.textContent = String(Math.round(brush.size * 250));
    ring.classList.add('sizing');
    clearTimeout(ringTimer);
    ringTimer = setTimeout(() => { ring.classList.remove('sizing'); showRing(); }, 900);
  }
  function setBrush(size) {
    brush.size = clamp(Math.round(size * 500) / 500, 0.004, 0.08);
    paintSize.sync();
    showRing(true);
  }
  glass.addEventListener('pointermove', (e) => { over = point(e); showRing(ring.classList.contains('sizing')); });
  glass.addEventListener('pointerleave', () => { over = null; showRing(); });
  glass.addEventListener('wheel', (e) => {
    if (tab !== 'paint' || !e.shiftKey) return; // the wheel alone zooms
    e.preventDefault();
    e.stopPropagation();
    setBrush(brush.size + ((e.deltaY || e.deltaX) < 0 ? 0.004 : -0.004));
  }, { passive: false });
  area.oncontextmenu = (e) => {
    if (e.target.matches('input, textarea')) return;
    e.preventDefault();
    if (tab === 'paint') return;
    openMenu(e, [act('play', playing ? 'Pause' : 'Play'), act('exportFrame', 'Save this frame as a picture'), null, act('addText', 'Add text'), act('addVideo', 'Add a video layer'), null,
      act('grid', 'Grid'), act('safe', 'Safe zones'), act('centre', 'Centre lines'), act('snap', 'Snapping')]);
  };
  /** The annotations that are drawn on: the selected ones, or else the topmost that show now. */
  const sheetHere = () => { const x = find('paint'); return x && visible(x) ? x : edit.paints.findLast(visible); };
  const dropEmpty = () => { edit.paints = edit.paints.filter((p) => p.strokes.length); };
  function stroke(e, px, py) {
    if (playing) setPlaying(false);
    if (brush.tool === 'eraser') {
      const erase = (x, y) => {
        const o = layout(), ratio = o.width / o.height;
        const near = (s) => (s.tool === 'shape' ? shapeTouches(s, x, y, reach() * 500, ratio * 1000, 1000) : s.points.some((p, i) => { const q = s.points[i + 1] ?? p; return apart([x * ratio, y], [p[0] * ratio, p[1]], [q[0] * ratio, q[1]]) < s.size / 2 + reach() / 2; }));
        for (const p of edit.paints) if (visible(p)) p.strokes = p.strokes.filter((s) => !near(s));
      };
      const count = () => edit.paints.reduce((n, p) => n + p.strokes.length, 0), before = count();
      erase(px, py);
      return drag(glass, e, (m) => erase(...point(m)), () => {
        if (count() === before) return;
        dropEmpty();
        commit();
      });
    }
    let sheet = sheetHere();
    if (!sheet) { // the first annotations cover the whole video; later ones, where there are none yet, start here
      const at = edit.paints.length ? startHere() : 0;
      edit.paints.push(sheet = { id: ++ids, at, len: edit.paints.length ? Math.min(3, total() - at) : total(), strokes: [] });
    }
    const line = { tool: 'brush', color: brush.color, size: reach(), points: [[px, py]] };
    sheet.strokes.push(line);
    if (brush.tool === 'shape') {
      const o = layout(), ratio = o.width / o.height, isLine = brush.shape === 'line';
      Object.assign(line, { tool: 'shape', shape: brush.shape, fill: brush.fill && !isLine, points: [[px, py], [px, py]] });
      return drag(glass, e, (m) => {
        const [x, y] = point(m), [ex, ey] = m.shiftKey ? even(px * ratio, py, x * ratio, y, isLine) : [x * ratio, y];
        line.points[1] = [ex / ratio, ey];
      }, () => {
        const [a, b] = line.points;
        if (Math.hypot((a[0] - b[0]) * ratio, a[1] - b[1]) < 0.01) { // a click, not a shape
          sheet.strokes.pop();
          dropEmpty();
          return notify('Drag on the picture to draw a shape.');
        }
        picked = { kind: 'paint', id: sheet.id };
        commit();
      });
    }
    drag(glass, e, (m) => {
      for (const c of m.getCoalescedEvents?.() ?? [m]) {
        const p = point(c), last = line.points.at(-1);
        if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.002) line.points.push(p);
      }
    }, () => { picked = { kind: 'paint', id: sheet.id }; commit(); });
  }

  // ---- playback ----
  function seek(to, { exact } = {}) {
    t = clamp(to, 0, total());
    const at = locate(edit.clips, t), clip = edit.clips[at.index];
    onClip = clip.id;
    // Stay just inside the clip so its last frame shows rather than the one after it.
    if (clip.gap) player.pause(); else player.show(clip, exact ?? Math.min(at.time, Math.max(clip.start, clip.end - 0.02)));
    if (framed !== clip.name) reframe();
    cue(at.index);
    head();
  }
  function reframe() {
    framed = current().name;
    fit();
    crop.set({ rect: edit.crops[current().name], w: source().width, h: source().height });
  }
  /** Readies the clip after `index`. */
  function cue(index) {
    const next = edit.clips.slice(index + 1).find((c) => !c.gap);
    if (next) player.next.load(next, next.start);
  }
  /** `to` is 1 to play forwards, or -1 to run the picture backwards, without sound. */
  function setPlaying(on, to = 1) {
    if (on && playing) player.pause();
    if (on && to > 0 && t >= total() - 0.05) seek(0);
    if (on && to < 0 && t <= 0.05) seek(total());
    playing = on;
    way = to;
    setSpeed(1);
    if (on && to < 0) { player.pause(); ticked = performance.now(); } else if (on) { ticked = performance.now(); player.audio.resume(); if (!current().gap) player.deck.play(speed); } else { player.pause(); seek(t); }
    playButton.replaceChildren(icon(on ? 'pause' : 'play'));
    playButton.ariaLabel = on ? 'Pause' : 'Play';
    playTip();
  }
  const speedSign = h('output.speed', { hidden: true });
  area.append(speedSign);
  function setSpeed(v) {
    speed = v;
    speedSign.textContent = `${way < 0 ? '\u2212' : ''}${v}\u00d7`;
    speedSign.hidden = !playing || (v === 1 && way > 0);
  }
  /** Plays that way. Pressed again while it does, it goes faster: 1, 2 and 3 times the normal speed. */
  const shuttle = (to) => (playing && way === to ? setSpeed(Math.min(3, speed + 1)) : setPlaying(true, to));
  function advance() {
    const { video } = player.deck, now = performance.now(), passed = Math.min(0.25, (now - ticked) / 1000) * speed;
    if (way < 0) { // browsers cannot play backwards, so each picture is looked up as soon as the last one is there
      ticked = now;
      t = Math.max(0, t - passed);
      if (t === 0) return setPlaying(false);
      if (!video.seeking) seek(t);
      return;
    }
    const index = Math.max(0, edit.clips.findIndex((c) => c.id === onClip)), clip = edit.clips[index], start = startOf(edit.clips, index);
    const next = edit.clips[index + 1];
    ticked = now;
    if (clip.gap) { // nothing plays that could tell the time
      t = Math.max(t, start) + passed;
      if (t < start + clipLength(clip)) return;
    } else if (video.currentTime < clip.end - 0.005 && !video.ended) {
      if (video.seeking) return;
      t = start + Math.max(0, video.currentTime - clip.start);
      player.deck.play(speed);
      return;
    }
    t = start + clipLength(clip);
    if (!next) { t = total(); return setPlaying(false); }
    onClip = next.id;
    if (next.gap) player.deck.pause();
    else if (!clip.gap && next.name === clip.name && Math.abs(next.start - clip.end) < 0.01) player.deck.clip = next; // an untouched split plays straight through
    else {
      player.deck.pause();
      player.swap();
      player.deck.load(next, Math.abs(player.deck.video.currentTime - next.start) > 0.05 || player.deck.name !== next.name ? next.start : undefined);
      player.mark();
      player.deck.play(speed);
    }
    if (framed !== next.name) reframe();
    cue(index + 1);
  }
  function loudness() {
    const { index } = locate(edit.clips, t), clip = edit.clips[index], at = t - startOf(edit.clips, index);
    player.deck.loudness(Object.fromEntries(['pc', 'mic'].map((k) => [k, edit.sound[k] && holds(clip, k) ? edit.volume[k] * clipGain(clip.audio[k], at, clipLength(clip)) : 0])));
    for (const l of [...edit.layers, ...edit.audios]) { const g = clipGain(l.audio, t - l.at, clipLength(l)); player.layers.get(l.id)?.loudness({ pc: l.only === 'mic' ? 0 : g, mic: l.only === 'pc' ? 0 : g }); }
  }
  function frame() {
    if (closed) return;
    requestAnimationFrame(frame);
    if (playing) { advance(); head(); }
    const heard = playing && way > 0;
    player.follow([...edit.layers, ...edit.audios], t, heard, speed);
    for (const name of player.stuck(heard)) makeCopy(name);
    loudness();
    loud.update(heard ? player.peaks() : [0, 0]);
    stage.classList.toggle('dark', !holds(current(), 'video'));
    paint();
  }

  // ---- timeline: names at the left, one row per layer, topmost first ----
  const rows = h('div.rows'), ruler = h('div.ruler'), headLine = h('div.head'), marker = h('div.marker', { hidden: true });
  const shades = [h('div.outside'), h('div.outside')], ends = ['in', 'out'].map((k) => h(`i.inout.${k}`, { 'data-inout': k, title: k === 'in' ? 'In point. Drag to move.' : 'Out point. Drag to move.' }));
  const lane = h('div.lane', {}, ruler, rows, shades, ends, marker, headLine), scroller = h('div.scroller', {}, lane), gutter = h('div.gutter'), tracks = h('div.tracks', {}, gutter, scroller);
  const timeText = h('output.time'), loud = meter();
  const addButton = h('button.add', { title: 'Add a video, audio, text or annotations', 'aria-haspopup': 'menu', onclick: () => openMenu(addButton, [
    { label: 'Video', run: () => attempt(addLayer()) }, { label: 'Audio', run: () => attempt(addAudio()) }, { label: 'Text', hint: 'T', run: addText }, { label: 'Annotate', run: () => { setTab('paint'); const x = sheetHere(); pick(x ? { kind: 'paint', id: x.id } : null); } }]) }, '+ Add layer');
  const rowSwitch = (k, label) => toggle(label, edit.sound[k], (v) => { edit.sound[k] = v; commit({ quiet: true }); });
  const switches = { pc: rowSwitch('pc', 'Desktop'), mic: rowSwitch('mic', 'Microphone') };
  const pps = () => scale ?? ((scroller.clientWidth - 40) / Math.max(1, total())) * zoom;
  function head() {
    headLine.style.transform = `translateX(${(resting ?? t) * pps()}px)`;
    timeText.textContent = `${clock(t, true)} / ${clock(total(), true)}`;
    if (playing) {
      const x = t * pps() + 20;
      if (x < scroller.scrollLeft || x > scroller.scrollLeft + scroller.clientWidth - 20) scroller.scrollLeft = way > 0 ? x - 60 : x - scroller.clientWidth + 80;
    }
  }
  const ROW_NAMES = { marker: 'the marker row', text: 'text rows', paint: 'the Annotate row', layer: 'video layers', video: 'the video row', pc: 'the Desktop row', mic: 'the microphone row', audio: 'audio layers' };
  const trims = () => [h('i.trim.start', { 'data-side': 'start' }), h('i.trim.end', { 'data-side': 'end' })];
  /** Rows have the height the user gave them. A taller timeline shares its extra room: pictures first, then sound. */
  function rowHeights() {
    const all = [...gutter.querySelectorAll('.name')].map((el) => ({ key: el.dataset.row, set: rowHeight(el.dataset.row) }));
    const sounds = all.filter(({ key, set }) => !set && ['pc', 'mic', 'audio'].includes(key)).length;
    const own = { video: 67, pc: 29, mic: 29, audio: 29 };
    const spare = tracks.style.height ? Math.max(0, tracks.clientHeight - 24 - 18 - all.reduce((n, { key, set }) => n + (set ?? own[key] ?? 27), 0)) : 0;
    const more = rowHeight('video') ? 0 : Math.min(82, spare * (sounds ? 0.6 : 1));
    const auto = { video: 67 + more, sound: 29 + (sounds ? Math.min(66, (spare - more) / sounds) : 0) };
    for (const el of tracks.querySelectorAll('[data-row]')) {
      const { row: key } = el.dataset;
      el.style.setProperty('--row', `${Math.floor(rowHeight(key) ?? auto[key] ?? (own[key] ? auto.sound : 27))}px`);
    }
    tracks.classList.toggle('grown', rowsResized());
  }
  function drawTimeline() {
    const k = pps(), all = total();
    lane.style.width = `${Math.max(all * k, 10)}px`;
    const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800].find((s) => s * k > 70) ?? 3600;
    ruler.replaceChildren(...Array.from({ length: Math.floor(all / step) + 1 }, (_, i) => {
      const m = h('span', {}, clock(i * step, step < 1));
      m.style.left = `${i * step * k}px`;
      return m;
    }));
    const piece = (cls, kind, x, label, at, len, ...inside) => {
      const el = h(`div.piece.${cls}`, { 'data-kind': kind, 'data-id': x.id ?? '', 'data-tint': x.tint, tabIndex: 0, role: 'button', 'aria-label': label }, inside);
      Object.assign(el.style, { left: `${at * k}px`, width: `${Math.max(2, len * k)}px` });
      el.onfocus = () => { if (!isPicked({ kind, id: x.id })) pick({ kind, id: x.id }); };
      return el;
    };
    const made = [];
    const s = span(), [from, to] = s ? [s.start * k, s.end * k] : [0, all * k];
    for (const el of [...shades, ...ends]) el.hidden = !s;
    Object.assign(shades[0].style, { left: '0', width: `${from}px` });
    Object.assign(shades[1].style, { left: `${to}px`, width: `${all * k - to}px` });
    ends[0].style.left = `${from}px`;
    ends[1].style.left = `${to}px`;
    const row = (cls, label, pieces, key = cls) => {
      const name = h(`div.name.${cls}`, { 'data-row': key }, label);
      name.append(rowEdge(name, key, ROW_NAMES[key], rowHeights));
      made.push([name, h(`div.row-lane.${cls}`, { 'data-row': key }, pieces)]);
    };
    const onTop = (kind, list, label, title) => {
      const at = stack(list, range);
      for (let r = Math.max(-1, ...at); r >= 0; r--) {
        row(kind, label, list.filter((_, i) => at[i] === r).map((x) => piece(`over.${kind}`, kind, x, title(x), x.at, range(x).len, h('span', {}, title(x)), trims())));
      }
    };
    const marks = edit.markers.filter((m) => m.at <= all).sort((a, b) => a.at - b.at);
    if (marks.length) row('marks', 'Markers', marks.map((m, i) => {
      const el = piece('mark', 'marker', m, `Marker at ${clock(m.at, true)}${m.text ? `, ${m.text}` : ''}. Press Enter to write a comment.`, m.at, 0, h('span', {}, m.text));
      el.style.width = `${Math.max(9, Math.min(m.text ? 220 : 9, ((marks[i + 1]?.at ?? all + 220 / k) - m.at) * k - 2))}px`;
      el.title = m.text || 'Click to write a comment';
      el.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); comment(m.id); } };
      return el;
    }), 'marker');
    onTop('paint', edit.paints, 'Annotate', () => 'Annotations');
    onTop('text', edit.texts, 'Text', (x) => x.text.replaceAll('\n', ' ') || 'Text');
    onTop('layer', edit.layers, 'Video layer', (x) => `${plain(x.name)}${x.audio.muted ? ' (muted)' : ''}`);
    /** Where a piece of the main row starts and how long it is. */
    const reach = ({ from, to }) => [startOf(edit.clips, from), startOf(edit.clips, to + 1) - startOf(edit.clips, from)];
    row('video', 'Video', runs(edit.clips, 'video').map((r, i) => {
      const c = edit.clips[r.from], [at, len] = reach(r);
      if (c.gap) return Object.assign(piece('gap', 'clip', c, `Gap, ${clock(len, true)}`, at, len), { title: 'Gap. Press Delete to close it.' });
      const { duration } = infos.get(c.name), el = piece('clip', 'clip', c, `Clip ${i + 1}, ${c.name}, ${clock(len, true)}`, at, len, h('span', {}, plain(c.name)), trims());
      Object.assign(el.style, { backgroundImage: `url("${mediaUrl('strip', c.name)}")`, backgroundSize: `${duration * k}px calc(var(--row) - 19px)`, backgroundPosition: `${-c.start * k}px 18px` });
      return el;
    }));
    for (const [track, label] of [['pc', 'Desktop'], ['mic', 'Microphone']]) {
      if (!edit.clips.some((c) => !c.gap && tracksOf(c.name).includes(track))) continue;
      row('sound', switches[track], runs(edit.clips, track).filter((r) => tracksOf(edit.clips[r.from].name).includes(track)).map((r, i) => {
        const c = edit.clips[r.from], [at, len] = reach(r), { duration } = infos.get(c.name);
        const el = piece(`wave${isSilent(c.audio[track]) ? '.silent' : ''}`, track, c, `${label} of clip ${i + 1}`, at, len, trims());
        Object.assign(el.style, { backgroundImage: `url("${mediaUrl(`wave-${track}`, c.name)}")`, backgroundSize: `${duration * k}px calc((var(--row) - 5px) * var(--loud, 1))`, backgroundPosition: `${-c.start * k}px 50%` });
        return el;
      }), track);
    }
    const deck = stack(edit.audios, range);
    for (let r = 0; r <= Math.max(-1, ...deck); r++) {
      const own = edit.audios.filter((_, i) => deck[i] === r);
      row('sound', toggle('Audio', own.some((a) => !a.audio.muted), (v) => setMuted(own.map((a) => a.audio), !v)), edit.audios.filter((_, i) => deck[i] === r).map((a) => {
        const { duration, tracks } = infos.get(a.name), track = a.only ?? tracks[0];
        const el = piece(`wave.tune${isSilent(a.audio) ? '.silent' : ''}`, 'audio', a, `Audio, ${plain(a.name)}`, a.at, clipLength(a), h('span', {}, `${plain(a.name)}${a.audio.muted ? ' (muted)' : ''}`), trims());
        Object.assign(el.style, { backgroundImage: `url("${mediaUrl(`wave-${track}`, a.name)}")`, backgroundSize: `${duration * k}px calc((var(--row) - 5px) * var(--loud, 1))`, backgroundPosition: `${-a.start * k}px 50%` });
        return el;
      }), 'audio');
    }
    gutter.replaceChildren(addButton, ...made.map(([n]) => n));
    rows.replaceChildren(...made.map(([, r]) => r));
    rowHeights();
    head();
    mark();
  }
  /** The waves stand as high as their sound is loud, also while a volume is being changed. */
  function waves() {
    for (const el of rows.querySelectorAll('.wave')) {
      const { kind, id } = el.dataset, x = lookUp({ kind, id: Number(id) }), sound = kind === 'audio' ? x?.audio : x?.audio[kind];
      if (!sound) continue;
      const level = sound.volume * (kind === 'audio' ? 1 : edit.volume[kind]);
      el.style.setProperty('--loud', level.toFixed(3));
      el.classList.toggle('silent', isSilent(sound) || !level);
    }
  }
  function mark() {
    waves();
    const chosen = new Set(selection().map((p) => `${p.kind} ${p.id ?? ''}`));
    for (const el of rows.querySelectorAll('.piece')) el.setAttribute('aria-pressed', String(chosen.has(`${el.dataset.kind} ${el.dataset.id}`)));
    for (const k of ['pc', 'mic']) {
      switches[k].firstChild.checked = edit.sound[k];
      for (const el of rows.querySelectorAll(`[data-kind=${k}]`)) el.classList.toggle('off', !edit.sound[k]);
    }
    syncPanels();
    removeButton.disabled = rippleButton.disabled = !picked;
    arrangeButton.disabled = !selection().some((p) => p.kind === 'layer' || p.kind === 'text');
    rippleSwitch.firstChild.checked = rippling;
    magnetSwitch.firstChild.checked = settings().magnet;
    clearButton.hidden = !span();
    undoButton.disabled = !undo.length;
    redoButton.disabled = !redo.length;
  }
  function pick(next, others = []) {
    picked = next;
    also = { of: next, list: others };
    const home = { text: ['text'], paint: ['paint'], pc: ['sound'], mic: ['sound'], audio: ['sound'], layer: ['sound', 'frame'], clip: ['sound', 'frame'] }[next?.kind];
    if (home && !home.includes(tab)) setTab(home[0]);
    mark();
  }

  /** Selects exactly these, and keeps the panels on the first one that was already there. */
  const pickThese = (list) => { const first = list.find((p) => same(p, picked)) ?? list[0] ?? null; pick(first, list.filter((p) => p !== first)); };
  const pickedFrom = (el) => ({ kind: el.dataset.kind, id: Number(el.dataset.id) });
  const everyPiece = () => [...rows.querySelectorAll('.piece')];

  const timeAt = (e) => (e.clientX - lane.getBoundingClientRect().left) / pps();
  const nearest = (at, places) => {
    const best = settings().magnet ? places.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a)) : Infinity;
    return Math.abs(best - at) * pps() < 7 ? best : at;
  };
  /** With the magnet on, pulls a time onto the playhead or a cut when it is within a few pixels of one. */
  const snap = (at) => nearest(at, [0, resting ?? t, total(), ...edit.markers.map((m) => m.at), ...cutsOf(edit.clips)]);
  /** The same for the playhead itself, which also catches on the ends of layers and on the in and out points. */
  const snapHead = (at) => { const s = span(); return nearest(at, [0, total(), ...(s ? [s.start, s.end] : []), ...edit.markers.map((m) => m.at), ...cutsOf(edit.clips), ...[...edit.layers, ...edit.audios, ...edit.texts].flatMap((x) => { const g = range(x); return [g.at, g.at + g.len]; })]); };
  /** Puts the playhead back where it was before an edge was dragged. */
  const rest = () => { if (resting !== null) { t = clamp(resting, 0, total()); resting = null; } };
  const act = (id, label) => ({ label, hint: keyOf(id, settings().shortcuts), run: DO[id] });
  /** A right click selects what is under it, unless that is part of the selection already. */
  scroller.oncontextmenu = (e) => {
    e.preventDefault();
    const el = e.target.closest('.piece');
    if (!el) return openMenu(e, [act('addClips', 'Add clips'), act('addVideo', 'Add a video layer'), act('addAudio', 'Add an audio layer'), act('addText', 'Add text'), act('marker', 'Add a marker at the playhead'), null,
      act('setIn', 'Set the in point'), act('setOut', 'Set the out point'), ...(span() ? [act('clearInOut', 'Clear in and out')] : []), null,
      ...(undo.length ? [act('undo', 'Undo')] : []), ...(redo.length ? [act('redo', 'Redo')] : []), ...(shelf ? [act('paste', 'Paste')] : []), act('selectAll', 'Select everything')]);
    if (playing) setPlaying(false);
    if (!isPicked(pickedFrom(el))) pick(pickedFrom(el));
    const list = selection(), sound = heard(), onTop = list.some((p) => p.kind === 'layer' || p.kind === 'text');
    openMenu(e, [...(list.length > 1 ? [`${list.length} selected`] : []),
      ...(list.some((p) => p.kind !== 'marker') ? [act('split', 'Split at the playhead'), act('splitAll', 'Split every track')] : []),
      ...(sound ? [act('mute', sound.sounds.every((s) => s.muted) ? 'Unmute' : 'Mute')] : []),
      ...(onTop ? [null, act('toFront', 'Bring to front'), act('forward', 'Bring forward'), act('backward', 'Send backward'), act('toBack', 'Send to back')] : []), null,
      act('copyPicked', 'Copy'), act('cutPicked', 'Cut'), ...(shelf ? [act('paste', 'Paste')] : []), null, act('remove', 'Delete'), act('rippleRemove', 'Ripple delete')]);
  };
  scroller.onpointerdown = (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    const el = e.target.closest('.piece'), { inout } = e.target.dataset;
    e.preventDefault();
    if (playing) setPlaying(false);
    if (inout) {
      const s = span();
      resting = t;
      return drag(scroller, e, (m) => {
        const at = snap(timeAt(m));
        edit.span = inout === 'in' ? { in: clamp(at, 0, s.end - MIN_CLIP), out: s.end } : { in: s.start, out: clamp(at, s.start + MIN_CLIP, total()) };
        drawTimeline();
        seek(edit.span[inout]);
        dimensions();
      }, () => { rest(); commit(); });
    }
    const adding = e.ctrlKey || e.metaKey || e.shiftKey;
    if (!el && e.target.closest('.ruler')) {
      document.activeElement?.blur();
      seek(snapHead(timeAt(e)));
      return drag(scroller, e, (m) => seek(snapHead(timeAt(m))), () => {});
    }
    if (!el) { // from an empty place a frame selects everything it touches
      document.activeElement?.blur();
      const before = selection(), base = adding ? before : [];
      return selectFrame(scroller, e, everyPiece(), (hit) => pickThese(hit ? [...base, ...hit.map(pickedFrom).filter((p) => !base.some((x) => same(x, p)))] : before),
        () => { if (!adding) pick(null); });
    }
    const me = pickedFrom(el), { kind } = me, x0 = e.clientX, side = e.target.dataset?.side;
    if (adding && !side) { // one more, or one less
      const list = selection();
      return pickThese(isPicked(me) ? list.filter((p) => !same(p, me)) : [...list, me]);
    }
    if (isPicked(me)) pick(me, selection().filter((p) => !same(p, me))); else pick(me);
    el.focus({ preventScroll: true });
    const alone = () => pick(me); // a plain click ends with only this one. The playhead stays where it is
    if (e.altKey && !side && kind !== 'clip') return moveTwins(e, selection().filter((p) => p.kind !== 'clip'), me, x0, alone);
    if (PART[kind]) return side ? trimMain(e, me, side, x0) : kind === 'clip' && !el.matches('.gap') ? moveMain(e, el, me, x0, alone) : drag(scroller, e, () => {}, alone);
    if (selection().length > 1 && !side) return moveOver(e, selection().filter((p) => !PART[p.kind]), kind, null, x0, alone);
    if (kind === 'marker') return moveOver(e, [me], kind, null, x0, () => comment(me.id));
    moveOver(e, [me], kind, side, x0, alone);
  };
  /**
   * An edge on the main row. With Ripple on, the edge of a picture trims the whole clip and what follows closes up. Otherwise, and always
   * for a sound, only this piece changes, with any others that are selected and end at the same place, and nothing else moves.
   */
  function trimMain(e, me, side, x0) {
    const base = structuredClone(edit), run = runOf(base.clips, PART[me.kind], me.id), whole = rippling && me.kind === 'clip';
    const edgeOf = (r) => startOf(base.clips, side === 'end' ? r.to + 1 : r.from), edge = edgeOf(run), others = selection().filter((p) => !same(p, me));
    const along = [me, ...(whole ? [] : others.filter((p) => { const r = PART[p.kind] && runOf(base.clips, PART[p.kind], p.id); return r && Math.abs(edgeOf(r) - edge) < 0.01; }))];
    const o = { ...rules(base), duration: infos.get(base.clips[run.from].name).duration };
    let moved = false;
    scale = pps(); // hold the zoom still while an edge moves
    resting = t;
    drag(scroller, e, (m) => {
      if (!moved && Math.abs(m.clientX - x0) < 3) return;
      moved = true;
      const want = edge + (m.clientX - x0) / scale, by = (whole ? want : snap(want)) - edge, next = structuredClone(base), now = [];
      if (whole) {
        const r = trimRipple(next.clips, me.id, side, by, onTopOf(next), o);
        next.clips = r.clips;
        now.push({ kind: 'clip', id: r.id });
      } else {
        for (const p of along) { const r = trimPart(next.clips, PART[p.kind], p.id, side, by, o); next.clips = r.clips; now.push({ kind: p.kind, id: r.id }); }
        next.clips = tidy(next.clips, o);
      }
      Object.assign(edit, next);
      picked = now[0];
      also = { of: picked, list: now.slice(1) };
      drawTimeline();
      const r = runOf(edit.clips, PART[picked.kind], picked.id);
      if (r) seek(startOf(edit.clips, side === 'end' ? r.to + 1 : r.from) - (side === 'end' ? 0.02 : 0));
    }, () => { scale = null; rest(); if (moved) commit(); else drawTimeline(); });
  }
  /** What moves along when the main row gets shorter or longer. */
  const onTopOf = (x) => [...x.layers, ...x.audios, ...x.texts, ...x.markers, ...x.paints];
  /** Dragging with Alt leaves everything where it is and moves copies. */
  function moveTwins(e, who, me, x0, click) {
    drag(scroller, e, (m) => {
      if (Math.abs(m.clientX - x0) < 4) return;
      const made = twins(who), lead = made[who.findIndex((p) => same(p, me))];
      pick(lead, made.filter((p) => p !== lead));
      moveOver(e, made, lead.kind, null, x0, () => commit());
      scroller.onpointermove(m);
    }, click);
  }
  /** Puts a clip, with all of its parts, in another place between the others. With Alt a copy of it goes there. */
  function moveMain(e, el, me, x0, click) {
    const { from, to } = runOf(edit.clips, 'video', me.id), count = to - from + 1, copying = e.altKey;
    const slots = [...edit.clips.keys(), edit.clips.length].filter((i) => { const at = startOf(edit.clips, i); return cutsOf(edit.clips).some((x) => Math.abs(x - at) < 1e-6); });
    let slot = null;
    drag(scroller, e, (m) => {
      if (slot === null && Math.abs(m.clientX - x0) < 6) return;
      el.classList.add('dragging');
      const off = (i) => Math.abs(startOf(edit.clips, i) - timeAt(m));
      slot = slots.reduce((a, b) => (off(b) < off(a) ? b : a));
      marker.hidden = !copying && slot >= from && slot <= to + 1;
      marker.style.transform = `translateX(${startOf(edit.clips, slot) * pps()}px)`;
    }, (u) => {
      marker.hidden = true;
      el.classList.remove('dragging');
      if (slot === null) return click(u);
      if (copying) { picked = { kind: 'clip', id: insert(edit.clips.slice(from, to + 1), slot).id }; return commit(); }
      if (slot >= from && slot <= to + 1) return;
      place(from, count, slot);
      commit();
    });
  }
  /** Takes `count` clips from place `from` to before the clip that is at `slot`. */
  function place(from, count, slot) {
    const rest = edit.clips.toSpliced(from, count);
    rest.splice(slot > from ? slot - count : slot, 0, ...edit.clips.slice(from, from + count));
    edit.clips = tidy(rest, rules());
  }
  /** Moves or trims something that sits on top of the video. */
  function moveOver(e, who, kind, side, x0, click) {
    const all = who.map(lookUp), x = find(kind), filed = kind === 'layer' || kind === 'audio'; // plays a file, so it cannot be longer than that
    const from = { ...x, ...(kind === 'marker' ? { at: x.at, len: 0 } : range(x)) }, end = from.at + from.len, starts = all.map((o) => o.at);
    let moved = false;
    drag(scroller, e, (m) => {
      const by = (m.clientX - x0) / pps();
      if (!moved && Math.abs(m.clientX - x0) < 4) return;
      moved = true;
      if (kind === 'marker') x.at = -1; // so that it does not snap to itself
      if (side === 'start') {
        const least = filed ? Math.max(0, from.at - from.start) : 0; // no more video before its first frame
        x.at = clamp(snap(from.at + by), least, end - MIN_CLIP);
        if (filed) x.start = from.start + x.at - from.at; else x.len = end - x.at;
      } else if (side) {
        const to = clamp(snap(end + by), from.at + MIN_CLIP, Math.max(total(), from.at + MIN_CLIP));
        if (filed) x.end = Math.min(infos.get(x.name).duration, from.start + to - from.at); else x.len = to - from.at;
      } else {
        const near = snap(from.at + by), at = near === from.at + by ? snap(end + by) - from.len : near;
        const far = Math.max(0, total() - MIN_CLIP), step = clamp(at - from.at, -Math.min(...starts), Math.max(0, far - Math.max(...starts))); // everything keeps its distance
        all.forEach((o, i) => { o.at = starts[i] + step; });
      }
      drawTimeline();
    }, (u) => { if (moved) commit(); else click(u); });
  }
  scroller.addEventListener('wheel', (e) => {
    if (e.shiftKey || (!e.ctrlKey && tracks.scrollHeight <= tracks.clientHeight)) { scroller.scrollLeft += e.deltaY || e.deltaX; return; }
    if (!e.ctrlKey) return;
    e.preventDefault();
    setZoom(zoom * (e.deltaY < 0 ? 1.25 : 0.8));
  }, { passive: false });
  /** Zooms around the playhead when it is in sight, otherwise around the middle. */
  function setZoom(z) {
    const wide = scroller.clientWidth, at = t * pps() - scroller.scrollLeft, still = at >= 0 && at <= wide ? at : wide / 2, moment = (scroller.scrollLeft + still) / pps();
    zoom = clamp(z, 1, 40);
    zoomSlider.value = Math.log2(zoom);
    drawTimeline();
    scroller.scrollLeft = moment * pps() - still;
  }
  let lastWidth = 0;
  new ResizeObserver(() => {
    if (closed || scroller.clientWidth === lastWidth) return; // height alone changes nothing here, and redrawing would drop an edge being dragged
    lastWidth = scroller.clientWidth;
    drawTimeline();
  }).observe(scroller);

  // ---- changes ----
  let timer;
  const status = h('output.saved', { title: isProject ? 'Changes are kept in this project file as you work' : 'Changes are kept as you work. The video itself is never changed.' }, 'Saved');
  /** Writes the edit to its own small file. The videos it is made of are never touched. */
  async function store() {
    clearTimeout(timer);
    if (!touched) return true;
    touched = false;
    try { await ask('saveEdit', { name, edit }); } catch (e) { touched = true; status.textContent = 'Not saved'; notify(`Your changes could not be saved. ${e.message}`); return false; }
    if (!touched) status.textContent = 'Saved';
    return true;
  }
  /** Finishes what is being typed, then saves. */
  async function saveNow() {
    if (document.activeElement?.matches('input, textarea')) document.activeElement.blur();
    return store();
  }
  function saveProject() {
    const input = h('input', { type: 'text', value: `${plain(name)} project`, 'aria-label': 'Project name' });
    const run = async (e) => {
      e.preventDefault();
      const made = await attempt(ask('saveProject', { base: input.value, edit }));
      if (!made) return;
      d.close();
      notify(`Saved the project ${plain(made)}. You are still in ${plain(name)}.`, { label: 'Open the project', run: () => open(made) });
    };
    const d = dialog('Save a copy as a project', h('form', { onsubmit: run }, input), [h('button', { onclick: () => d.close() }, 'Cancel'), h('button.primary', { onclick: run }, 'Save')]);
    input.select();
  }
  // Every few minutes, when something changed, a copy is kept that can be gone back to.
  let kept = saved, keptAt = Date.now();
  async function keepCopy() {
    const now = saved;
    await ask('keepVersion', { name, edit: now });
    kept = now;
    keptAt = Date.now();
  }
  const copyTimer = setInterval(() => {
    const every = settings().autosave;
    if (!every || saved === kept || Date.now() - keptAt < every * 60000) return;
    keptAt = Date.now(); // when it fails, the next try is a whole turn later
    keepCopy().catch((e) => notify(`A copy of this edit could not be kept. ${e.message}`));
  }, 5000);
  const versionsButton = h('button', { title: 'Go back to an earlier copy of this edit', 'aria-haspopup': 'menu', onclick: async () => {
    const list = await attempt(ask('versions', name)), every = settings().autosave;
    if (!list) return;
    const said = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    openMenu(versionsButton, [{ label: 'Keep a copy now', run: () => attempt(saveNow().then(keepCopy).then(() => notify('Copy kept'))) }, null,
      list.length ? 'Go back to' : 'No copies yet', ...list.slice(0, 15).map((v) => ({ label: said(v.modified), run: () => attempt(goBack(v)) })), null,
      { label: every ? `Copies are kept every ${every} minutes` : 'Timed copies are off', hint: 'Change', run: controls }]);
  } }, 'Versions');
  async function goBack({ id, modified }) {
    if (exporting) throw new Error('Wait for the export to finish first.');
    if (!await saveNow()) return;
    await ask('restoreVersion', { name, id });
    await open(name);
    notify(`This is the copy of ${new Date(modified).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. How it was before is kept under Versions too.`);
  }
  const later = () => { touched = true; status.textContent = 'Saving'; clearTimeout(timer); timer = setTimeout(store, 500); };
  function refresh() {
    if (picked && !find(picked.kind)) picked = null;
    if (playing) setPlaying(false);
    crop.set({ rect: edit.crops[current().name], ratio: edit.fit ? null : RATIOS[edit.ratio], w: source().width, h: source().height });
    [ratioPick, fitPick].forEach((p) => p.sync());
    fitPick.hidden = edit.ratio === 'free';
    drawTimeline();
    dimensions();
    if (finished()) fit();
    seek(t);
  }
  /** `quiet` changes (loudness, looks) keep playing; anything else redraws the timeline. */
  function commit({ quiet = false } = {}) {
    settle();
    tint();
    undo.push(saved);
    redo = [];
    saved = structuredClone(edit);
    later();
    if (quiet) mark(); else refresh();
  }
  function travel(from, to) {
    if (!from.length) return;
    to.push(saved);
    edit = from.pop();
    saved = structuredClone(edit);
    later();
    refresh();
  }
  /** Mutes or unmutes sounds. Playback goes on, so the difference is heard at once. */
  function setMuted(sounds, muted) {
    for (const s of sounds) s.muted = muted;
    commit({ quiet: true });
    drawTimeline();
  }
  function muteSelected() {
    const piece = heard();
    if (!piece) return notify('Select a clip, a layer or a piece of sound first.');
    setMuted(piece.sounds, piece.sounds.some((s) => !s.muted));
  }
  /** Cuts at the playhead. Only what is selected is cut: layers, texts and annotations, or the picture or a sound of the main row. With nothing selected, the clip there is cut with all of its parts, and with `every` all that is on top of it too. */
  function split(every = false) {
    let layersCut = 0;
    const inside = (x) => t - x.at >= MIN_CLIP && x.at + range(x).len - t >= MIN_CLIP, onTop = (p) => listOf[p.kind] && p.kind !== 'marker';
    const all = every || !selection().some((p) => onTop(p) || PART[p.kind]);
    const over = every ? ['layer', 'audio', 'text', 'paint'].flatMap((kind) => edit[listOf[kind]].map(({ id }) => ({ kind, id }))) : all ? [] : selection().filter(onTop);
    if (over.length) {
      const now = [];
      for (const p of over) {
        const list = edit[listOf[p.kind]], x = lookUp(p);
        if (!inside(x)) continue;
        const rest = { ...structuredClone(x), id: ++ids, at: t, tint: undefined }, first = t - x.at;
        if (x.end === undefined) { rest.len = x.len - first; x.len = first; } else {
          rest.start = x.end = x.start + first;
          rest.audio.fadeIn = x.audio.fadeOut = 0;
        }
        list.splice(list.indexOf(x) + 1, 0, rest);
        now.push({ kind: p.kind, id: rest.id });
      }
      if (!every && !now.length) return notify('Move the playhead into the middle of the layer to split it.');
      if (!every) {
        picked = now[0];
        also = { of: picked, list: now.slice(1) };
        return commit();
      }
      layersCut = now.length;
    }
    const chosen = [...new Set(selection().map((p) => p.kind))].filter((k) => PART[k]);
    const made = cutAt(edit.clips, t, all ? Object.values(PART) : chosen.map((k) => PART[k]), () => ++ids);
    if (!made && layersCut) return commit();
    if (!made) return notify(all ? 'Move the playhead into the middle of a clip to split it.' : 'Move the playhead into the middle of what is selected to split it.');
    edit.clips = tidy(structuredClone(made.clips), rules());
    const now = all ? [] : chosen.filter((k) => made.parts.includes(PART[k])).map((kind) => ({ kind, id: made.id })); // the piece after the cut, so the next cut goes on in it
    picked = now[0] ?? null;
    also = { of: picked, list: now.slice(1) };
    commit();
  }
  /** Takes out what sits on top. */
  function removeOnTop(list) {
    for (const p of list) if (listOf[p.kind]) edit[listOf[p.kind]] = edit[listOf[p.kind]].filter((x) => x.id !== p.id);
  }
  /** Puts the new main row in place, unless nothing would be left of it. */
  function finish(clips) {
    if (!clips.some((c) => !c.gap)) { edit = structuredClone(saved); return notify('The timeline needs at least one clip.'); }
    edit.clips = clips;
    picked = null;
    commit();
  }
  /** Deletes only what is selected. The other parts of a clip stay, and so does the time it took. A gap closes. */
  function remove(whole = false) {
    const list = selection();
    if (!list.length) return notify('Select something in the timeline first.');
    const wanted = new Map(), gaps = new Set();
    for (const p of list) for (const c of runFor(p) ?? []) if (c.gap) gaps.add(c.id); else wanted.set(c.id, [...(wanted.get(c.id) ?? []), ...(whole && p.kind === 'clip' ? Object.values(PART) : [PART[p.kind]])]);
    removeOnTop(list);
    const clips = gaps.size ? ripple(edit.clips, gaps, onTopOf(edit), rules()) : edit.clips;
    finish(lift(clips, wanted, rules()));
  }
  // ---- copying: with the clipboard of the editor, or by dragging with Alt ----
  /** One sound of the main row as an audio layer: the same stretch of the same file, as loud as it is there. */
  function soundLayer({ kind, id }) {
    const r = runOf(edit.clips, PART[kind], id), a = edit.clips[r.from], b = edit.clips[r.to], s = a.audio[kind];
    return { name: a.name, only: kind, start: a.start, end: b.end, at: startOf(edit.clips, r.from), audio: { ...SOUND, ...structuredClone(s), volume: Math.min(2, s.volume * edit.volume[kind]), fadeOut: b.audio[kind].fadeOut } };
  }
  const freed = (x) => ({ ...structuredClone(x), id: ++ids, tint: undefined });
  const addOnTop = (kind, x) => { const made = freed(x); edit[listOf[kind]].push(made); return { kind, id: made.id }; };
  /** Copies of these pieces, in the same places. */
  const twins = (who) => { const made = who.map((p) => (PART[p.kind] ? addOnTop('audio', soundLayer(p)) : addOnTop(p.kind, lookUp(p)))); tint(); return made; };
  /** Puts copies of clips before place `i` of the main row. What is on top of the rest moves along with it. */
  function insert(clips, i) {
    const at = startOf(edit.clips, i), made = clips.map((c, k) => ({ ...freed(c), soft: k ? c.soft : false })), long = totalLength(made);
    for (const x of onTopOf(edit)) if (x.at > at - 0.01) x.at += long;
    edit.clips = tidy(edit.clips.toSpliced(i, 0, ...made), rules());
    return { id: made[0].id, at };
  }
  function copyPicked() {
    const list = selection(), stretches = list.filter((p) => p.kind === 'clip').map(runFor).filter((c) => c && !c[0].gap), inside = new Set(stretches.flat().map((c) => c.id)), where = (id) => startOf(edit.clips, edit.clips.findIndex((c) => c.id === id));
    const things = [
      ...stretches.map((clips) => ({ kind: 'clip', at: where(clips[0].id), clips })).sort((a, b) => a.at - b.at),
      // The sound under a copied picture comes along with it.
      ...list.filter((p) => p.kind === 'pc' || p.kind === 'mic').filter((p) => !runFor(p).some((c) => inside.has(c.id))).map((p) => ({ kind: 'audio', x: soundLayer(p) })),
      ...list.filter((p) => listOf[p.kind]).map((p) => ({ kind: p.kind, x: lookUp(p) })),
    ];
    if (!things.length) { notify('Select something in the timeline first.'); return false; }
    shelf = structuredClone({ things, from: Math.min(...things.map((o) => o.at ?? o.x.at)), crops: edit.crops, ratio: edit.ratio, fit: edit.fit });
    return true;
  }
  /** Copies, and then takes away. A clip leaves with its sound, as that was copied too. */
  const cutPicked = () => { if (copyPicked()) remove(true); };
  async function paste() {
    if (!shelf) return notify('Copy something first.');
    const { things, from, crops, ratio, fit } = structuredClone(shelf);
    if (playing) setPlaying(false);
    for (const n of new Set(things.flatMap((o) => o.clips?.filter((c) => !c.gap).map((c) => c.name) ?? (o.kind === 'layer' ? [o.x.name] : [])))) await learn(n);
    for (const o of things) if (o.kind === 'audio') await learnSound(o.x.name);
    const clips = things.flatMap((o) => o.clips ?? []), now = [];
    let base = t;
    if (clips.length) {
      for (const { name: n } of clips) { const i = infos.get(n); edit.crops[n] ??= ratio === edit.ratio && fit === edit.fit ? crops[n] : edit.fit ? { ...FULL } : cropForRatio(RATIOS[edit.ratio], i.width, i.height); }
      edit.clips = cutAt(edit.clips, t, Object.values(PART), () => ++ids)?.clips ?? edit.clips;
      const off = (i) => Math.abs(startOf(edit.clips, i) - t), put = insert(clips, [...edit.clips.keys(), edit.clips.length].reduce((a, b) => (off(b) < off(a) ? b : a)));
      base = put.at;
      now.push({ kind: holds(clips[0], 'video') ? 'clip' : 'pc', id: put.id });
    }
    for (const { kind, x } of things.filter((o) => o.x)) {
      x.at = clamp(base + x.at - from, 0, Math.max(0, total() - MIN_CLIP));
      // Right on top of the same thing nobody would see that there are two.
      if (x.x !== undefined && edit[listOf[kind]].some((o) => o.x === x.x && o.y === x.y && o.at < x.at + range(x).len && x.at < o.at + range(o).len)) { x.x += 0.03; x.y += 0.03; }
      now.push(addOnTop(kind, x));
    }
    pick(now[0], now.slice(1));
    commit();
  }
  /** Deletes the selected stretches of the main row from every track, and closes up. */
  function rippleRemove() {
    const list = selection();
    if (!list.length) return notify('Select something in the timeline first.');
    const gone = new Set(list.flatMap((p) => runFor(p) ?? []).map((c) => c.id));
    removeOnTop(list);
    finish(ripple(edit.clips, gone, onTopOf(edit), rules()));
  }
  /** Brings the selected layers and texts in front of others, or sends them behind. */
  function order(way) {
    const list = selection();
    let changed = false;
    for (const kind of ['layer', 'text']) {
      const chosen = new Set(list.filter((p) => p.kind === kind).map((p) => p.id)), key = listOf[kind];
      if (!chosen.size) continue;
      const next = arrange(edit[key], chosen, way, range);
      changed ||= next.some((x, i) => x !== edit[key][i]);
      edit[key] = next;
    }
    if (changed) return commit();
    notify(!list.some((p) => p.kind === 'layer' || p.kind === 'text') ? 'Select a video layer or a text first.' : way === 'front' || way === 'forward' ? 'It is already in front.' : 'It is already at the back.');
  }
  /** Moves what is selected in time: by a frame, or for a clip past its neighbour. */
  function shiftPicked(way) {
    const free = selection().filter((p) => !PART[p.kind]).map(lookUp);
    if (free.length) {
      const by = clamp(way / 30, -Math.min(...free.map((x) => x.at)), Math.max(0, total() - MIN_CLIP - Math.max(...free.map((x) => x.at))));
      if (Math.abs(by) < 1e-6) return;
      for (const x of free) x.at += by;
      return commit();
    }
    const r = picked && find(picked.kind) && runOf(edit.clips, 'video', picked.id);
    if (!r || edit.clips[r.from].gap) return notify('Select a clip or a layer first.');
    const k = way < 0 ? r.from - 1 : r.to + 1;
    if (!edit.clips[k]) return;
    const n = edit.clips[k].gap ? { from: k, to: k } : runOf(edit.clips, 'video', edit.clips[k].id) ?? { from: k, to: k };
    place(r.from, r.to - r.from + 1, way < 0 ? n.from : n.to + 1);
    commit();
  }
  const pickEverything = () => pickThese(everyPiece().map(pickedFrom));
  // ---- in and out points, markers ----
  function setEnd(which) {
    const s = span() ?? { start: 0, end: total() };
    if (which === 'in' ? t > total() - MIN_CLIP : t < MIN_CLIP) return notify(which === 'in' ? 'The in point has to be before the end.' : 'The out point has to be after the start.');
    // A point set beyond the other one starts a new range from there.
    edit.span = which === 'in' ? { in: t, out: s.end > t + MIN_CLIP ? s.end : total() } : { in: s.start < t - MIN_CLIP ? s.start : 0, out: t };
    commit();
  }
  function clearEnds() { if (edit.span) { edit.span = null; commit(); } }
  function addMarker() {
    const old = edit.markers.find((m) => Math.abs(m.at - t) < 0.02);
    if (old) return comment(old.id);
    const was = playing;
    edit.markers.push({ id: ++ids, at: t, text: '' });
    picked = { kind: 'marker', id: ids };
    commit({ quiet: was }); // keeps playing, so moments can be marked while watching
    if (was) drawTimeline(); else comment(ids);
  }
  function comment(id) {
    const m = edit.markers.find((x) => x.id === id), words = h('textarea', { rows: 3, 'aria-label': 'Comment', placeholder: 'Comment' });
    words.value = m.text;
    const keep = () => { d.close(); if (words.value.trim() !== m.text) { m.text = words.value.trim(); commit(); } };
    words.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); keep(); } };
    const d = dialog(`Marker at ${clock(m.at, true)}`, words, [h('button', { onclick: () => { d.close(); edit.markers = edit.markers.filter((x) => x !== m); picked = null; commit(); } }, 'Delete marker'), h('button.primary', { onclick: keep }, 'Done')]);
    words.focus();
  }
  /** Moves to the nearest of `times` before (-1) or after (1) the playhead. */
  function jump(times, way) {
    const next = times.filter((x) => (x - t) * way > 0.01).sort((a, b) => (a - b) * way)[0];
    if (next === undefined) return;
    if (playing) setPlaying(false);
    seek(next);
  }
  const cuts = () => cutsOf(edit.clips);

  function shape() {
    const r = RATIOS[edit.ratio];
    for (const n of Object.keys(edit.crops)) {
      const i = infos.get(n);
      if (r && !edit.fit && i) edit.crops[n] = cropForRatio(r, i.width, i.height, edit.crops[n]);
    }
    commit();
  }
  async function addClips() {
    const names = await pickMedia('Add clips', 'Add to timeline');
    if (names) await putClips(names);
  }
  async function putClips(names) {
    for (const n of names) {
      await learn(n);
      const i = infos.get(n);
      edit.crops[n] ??= edit.fit ? { ...FULL } : cropForRatio(RATIOS[edit.ratio], i.width, i.height);
    }
    const at = picked?.kind === 'clip' ? runOf(edit.clips, 'video', picked.id)?.to ?? -1 : -1;
    edit.clips = edit.clips.toSpliced(at < 0 ? edit.clips.length : at + 1, 0, ...names.map(whole));
    commit();
  }
  /** New things start at the playhead, or a little before the end when it is already there. */
  const startHere = () => clamp(t, 0, Math.max(0, total() - 1));
  async function addLayer() {
    const names = await pickMedia('Add a video layer', 'Add layer', { single: true });
    if (!names) return;
    const [n] = names;
    await learn(n);
    const i = infos.get(n), o = layout(), at = startHere();
    // A corner picture at first: a third of the frame, whichever way round it is.
    const w = 0.34 * Math.min(1, (o.height * i.width) / (o.width * i.height)), tall = (w * o.width * i.height) / i.width / o.height;
    edit.layers.push({ id: ++ids, name: n, start: 0, end: Math.min(i.duration, total() - at), at, x: 0.97 - w, y: 0.97 - tall, w, audio: { ...SOUND } });
    setTab('sound');
    picked = { kind: 'layer', id: ids };
    commit();
  }
  async function addAudio() {
    const names = await pickMedia('Add an audio layer', 'Add layer', { single: true, kinds: ['audio', 'video'] });
    if (!names) return;
    await putAudio(names[0]);
  }
  async function putAudio(n) {
    await learnSound(n);
    const at = startHere();
    edit.audios.push({ id: ++ids, name: n, start: 0, end: Math.min(infos.get(n).duration, total() - at), at, audio: { ...SOUND } });
    setTab('sound');
    picked = { kind: 'audio', id: ids };
    commit();
  }
  function addText() {
    const at = startHere();
    edit.texts.push({ id: ++ids, text: 'Text', at, len: Math.min(3, total() - at), x: 0.5, y: 0.8, size: 0.1, font: settings().font ?? 'Arial', bold: true, color: '#ffffff', look: { ...PLAIN, shadow: 0.5 } });
    setTab('text');
    picked = { kind: 'text', id: ids };
    commit();
    words.focus();
    words.select();
  }

  // ---- export ----
  const bar = h('progress', { max: 1, value: 0 }), exportButton = h('button.primary', { onclick: runExport }, 'Export');
  const frameButton = h('button', { title: 'Save the picture at the playhead as a PNG', onclick: async () => { frameButton.disabled = true; await attempt(exportFrame()); frameButton.disabled = false; } }, 'Export frame');
  const exportButtons = h('div.pair', {}, exportButton, frameButton);
  const progress = h('div.exporting', { hidden: true }, bar, h('button', { onclick: () => ask('cancelExport') }, 'Cancel'));
  async function runExport() {
    if (exporting) return;
    exporting = true;
    if (playing) setPlaying(false);
    exportButtons.hidden = true;
    progress.hidden = false;
    bar.value = 0;
    onProgress = (p) => { bar.value = p; };
    const o = layout();
    const made = await attempt(drawStills(edit, o.width, o.height, total()).then((stills) => ask('exportVideo', { edit, output, stills })));
    exporting = false;
    exportButtons.hidden = false;
    progress.hidden = true;
    if (made) exported('Exported as', made);
    else if (made === null) notify('Export cancelled');
  }

  /** Saves the picture at the playhead, at the size of the export, with everything that is on it. */
  async function exportFrame() {
    if (playing) setPlaying(false);
    const { width, height } = layout(), canvas = document.createElement('canvas');
    // Every video has to have reached this moment first, or an old picture would be saved.
    const settled = () => [...(holds(current(), 'video') ? [player.deck] : []), ...edit.layers.filter(visible).map((l) => player.layers.get(l.id))].every((d) => d?.ready && !d.video.seeking);
    for (const end = Date.now() + 5000; !(settled() && drawFrame(canvas, width, height));) {
      if (Date.now() > end) throw new Error('The picture at this moment could not be read.');
      await new Promise((r) => setTimeout(r, 30));
    }
    const png = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    const made = await ask('saveImage', { bytes: await png.arrayBuffer(), ext: 'png', frame: true });
    if (made) exported('Saved as', made);
  }

  // ---- panels ----
  const tips = [];
  /** Shows what a control does and the key for it, also after the key is changed in Settings. */
  function tip(id, words, el) {
    const show = () => { const key = keyOf(id, settings().shortcuts), said = typeof words === 'function' ? words() : words; el.title = key ? `${said} (${key})` : said; };
    tips.push(show);
    show();
    return el;
  }
  const playButton = iconButton('play', 'Play', () => setPlaying(!playing));
  tip('play', () => playButton.ariaLabel, playButton);
  const playTip = tips.at(-1);
  const undoButton = tip('undo', 'Undo', wordButton('Undo', 'Undo', () => travel(undo, redo))), redoButton = tip('redo', 'Redo', wordButton('Redo', 'Redo', () => travel(redo, undo)));
  const removeButton = tip('remove', 'Delete only what is selected. Everything else stays where it is', h('button', { onclick: () => remove() }, 'Delete'));
  const rippleButton = tip('rippleRemove', 'Delete this stretch from every track and close the gap', h('button', { onclick: rippleRemove }, 'Ripple delete'));
  const arrangeButton = h('button', { title: 'Put the selected layer or text in front of others, or behind them', 'aria-haspopup': 'menu', onclick: () => openMenu(arrangeButton,
    [['toFront', 'Bring to front'], ['forward', 'Bring forward'], ['backward', 'Send backward'], ['toBack', 'Send to back']].map(([id, label]) => ({ label, hint: keyOf(id, settings().shortcuts), run: DO[id] }))) }, 'Arrange');
  let rippling = settings().ripple;
  const setRipple = (on) => { rippling = on; mark(); set('ripple', on); };
  const magnetSwitch = tip('magnet', 'When on, the playhead and what you drag catch on cuts, markers and ends', toggle('Magnet', settings().magnet, (v) => set('magnet', v)));
  const rippleSwitch = tip('ripple', 'When on, trimming the picture trims the whole clip and closes up. When off, it leaves a gap and the sound plays on', toggle('Ripple', rippling, setRipple));
  const muteButton = tip('mute', 'Mute or unmute the selected sound', h('button', { onclick: muteSelected }, 'Mute'));
  const clearButton = tip('clearInOut', 'Export the whole timeline again', h('button', { onclick: clearEnds }, 'Clear'));
  const saveToPick = saveTo({ settings, set });
  const zoomSlider = h('input', { type: 'range', min: 0, max: 5.3, step: 0.1, value: 0, 'aria-label': 'Timeline zoom', oninput: () => setZoom(2 ** Number(zoomSlider.value)) });
  const ratioPick = choices('Ratio', Object.keys(RATIOS).map((r) => [r, r === 'free' ? 'Free' : r]), () => edit.ratio, (v) => { edit.ratio = v; shape(); });
  const fitPick = choices('How to reach the ratio', [[false, 'Crop to fill'], [true, 'Fit with bars']], () => edit.fit, (v) => { edit.fit = v; if (v) for (const n of Object.keys(edit.crops)) edit.crops[n] = { ...FULL }; shape(); });
  const percent = (v) => `${Math.round(v * 100)}%`, seconds = (v) => (v ? `${v.toFixed(1)} s` : 'Off');
  /** A labelled slider that is seen or heard while it moves and becomes one undo step when let go. */
  function slider(label, { min = 0, max, step, get, set, show = percent, quiet = true, plainStep = false }) {
    const value = h('output.time');
    const input = h('input', { type: 'range', min, max, step, 'aria-label': label, oninput: () => { set(Number(input.value)); value.textContent = show(get()); }, onchange: () => { if (!plainStep) commit({ quiet }); } });
    const el = h('div.slider', {}, h('span', {}, label), input, value);
    el.sync = () => { input.value = get(); value.textContent = show(get()); };
    return el;
  }
  const hint = (text) => h('p.quiet', {}, text);

  // Sound: whole tracks, then the selected piece. A selected clip changes both of its tracks together.
  const trackSliders = { pc: 'Desktop', mic: 'Microphone' };
  for (const k of ['pc', 'mic']) trackSliders[k] = slider(`${trackSliders[k]} volume`, { max: 2, step: 0.01, get: () => edit.volume[k], set: (v) => { edit.volume[k] = v; waves(); } });
  const silent = hint('These clips have no sound.');
  /** The sounds of what is selected, each as the stretches it plays in: [{ audio, len }, ...]. */
  const soundsOf = (p) => {
    if (p.kind === 'layer' || p.kind === 'audio') { const x = lookUp(p); return [[{ audio: x.audio, len: clipLength(x) }]]; }
    // The sound under a picture may play on past it. It is one piece, so it changes as one.
    return (p.kind === 'clip' ? ['pc', 'mic'] : [p.kind]).flatMap((k) => {
      const found = new Map((runFor(p) ?? []).map((c) => runOf(edit.clips, k, c.id)).filter(Boolean).map((r) => [r.from, r]));
      return [...found.values()].map((r) => edit.clips.slice(r.from, r.to + 1).map((c) => ({ audio: c.audio[k], len: clipLength(c) })));
    });
  };
  const NAMES = { clip: 'Selected clip', pc: 'Selected desktop sound', mic: 'Selected microphone', layer: 'Selected layer', audio: 'Selected audio' };
  const heard = () => {
    const who = selection().filter((p) => soundsOf(p).length), plays = who.flatMap(soundsOf);
    if (!plays.length) return null;
    return { who, plays, sounds: [...new Set(plays.flat().map((s) => s.audio))], title: who.length > 1 ? `${who.length} selected pieces` : NAMES[who[0].kind] };
  };
  const pieceSlider = (label, key, options) => slider(label, { ...options, 
    get: () => { const play = heard()?.plays[0]; return play?.at(key === 'fadeOut' ? -1 : 0).audio[key] ?? 0; },
    set: (v) => { // a fade belongs to the end of a sound, also where that plays through more than one clip
      const { plays, sounds } = heard();
      if (key === 'volume') { for (const s of sounds) s.volume = v; waves(); }
      else for (const play of plays) { const { audio, len } = play.at(key === 'fadeOut' ? -1 : 0); audio[key] = Math.min(v, len); }
    } });
  const pieceSliders = [pieceSlider('Volume', 'volume', { max: 2, step: 0.01 }), pieceSlider('Fade in', 'fadeIn', { max: 5, step: 0.1, show: seconds }), pieceSlider('Fade out', 'fadeOut', { max: 5, step: 0.1, show: seconds })];
  // Taking out noise and making a voice clearer. For a clip this goes for both of its tracks.
  const sound = () => heard()?.sounds[0];
  const setSound = (key) => (v) => { for (const s of heard().sounds) s[key] = v; commit({ quiet: true }); };
  const cleanPick = choices('Remove background noise', Object.entries(CLEAN), () => sound()?.clean ?? 'off', setSound('clean'));
  const enhanceToggle = toggle('Enhance voice: clearer and evenly loud', false, setSound('enhance'));
  const cleanNote = hint('');
  const everyClip = h('button', { title: 'Gives the same tracks of every clip this noise removal and voice setting', onclick: () => {
    const { clean = 'off', enhance = false } = sound(), one = heard().who[0].kind, keys = one === 'clip' ? ['pc', 'mic'] : [one];
    for (const c of edit.clips) for (const k of keys) Object.assign(c.audio[k], { clean, enhance });
    commit({ quiet: true });
    notify('Every clip now has the same noise removal and voice setting');
  } }, 'Use on every clip');
  const cleanBox = h('div.group', {}, h('h3', {}, 'Clean'), h('span', {}, 'Remove background noise'), cleanPick, enhanceToggle, cleanNote, everyClip);
  /** How far the cleaned copies of what is selected are: 'working', 'failed' or 'ready'. Asking for one starts it. */
  function cleanState() {
    const states = heard().who.flatMap((p) => (runFor(p) ?? [lookUp(p)]).flatMap((piece) => tracksOf(piece.name).flatMap((track, i) =>
      ((p.kind === 'pc' || p.kind === 'mic') && track !== p.kind) || !isCleaned(piece.audio[track] ?? piece.audio) ? [] : [cleaned(piece, track, i) ? 'ready' : 'working'])));
    return states.includes('working') ? ([...cleaning.values()].includes('working') ? 'working' : 'failed') : 'ready';
  }
  function syncClean() {
    const s = sound();
    cleanBox.hidden = !s;
    if (!s) return;
    enhanceToggle.firstChild.checked = !!s.enhance;
    cleanPick.sync();
    cleanNote.textContent = isCleaned(s) ? { working: 'Working on the sound. You hear the original until it is ready.', ready: 'Ready. Play to hear it. The original file is not changed.', failed: 'This sound could not be cleaned. It plays as it is.' }[cleanState()] : 'Light to Strong learn a steady noise, such as a fan or hiss, from a quiet moment. Voice only also turns down keys and clicks, but music and game sound with them.';
    everyClip.hidden = edit.clips.length < 2 || !PART[heard().who[0].kind];
  }
  const pieceTitle = h('h3'), pieceBox = h('div.group', {}, pieceSliders), pieceHint = hint('Select a clip, or one piece of sound, to change its volume, fade it, mute it, take out background noise or make a voice clearer.');

  const layerSize = slider('Layer size', { min: 0.05, max: 1.5, step: 0.01, get: () => find('layer')?.w ?? 0, set: (v) => { find('layer').w = v; } });

  // Text
  const text = () => find('text');
  const setText = (key, options = {}) => (v) => { text()[key] = v; commit({ quiet: true, ...options }); };
  const words = h('textarea', { rows: 2, 'aria-label': 'Words', oninput: () => { text().text = words.value; }, onchange: () => commit() });
  const fonts = fontPick(() => text()?.font, (v) => { setText('font')(v); set('font', v); });
  const textLook = lookPanel(() => text() && { color: text().color, look: lookOf(text()) }, (look, done) => { text().look = look; if (done) commit({ quiet: true }); }, { settings, set });
  const textBold = toggle('Bold', false, setText('bold'));
  const textSize = slider('Text size', { min: 0.02, max: 0.5, step: 0.01, get: () => text()?.size ?? 0.1, set: (v) => { text().size = v; } });
  const textColor = colorPick(() => text()?.color, (c, done) => { if (!text()) return; text().color = c; if (done) commit({ quiet: true }); }, { settings, set });
  const textBox = h('div.group', {}, words, fonts, textSize, textColor, textLook, textBold);
  const textHint = hint('Titles, captions and labels. Drag them on the picture to place them.');

  // Annotate
  const paintTool = choices('Annotate tool', [['brush', 'Brush'], ['shape', 'Shapes'], ['eraser', 'Eraser']], () => brush.tool, (v) => useTool(v));
  const paintShape = shapePick(() => brush, (v) => { Object.assign(brush, v); });
  const paintColor = colorPick(() => brush.color, (v) => { brush.color = v; showRing(); }, { settings, set });
  const paintSize = slider('Thickness', { min: 0.004, max: 0.08, step: 0.002, plainStep: true, get: () => brush.size, set: (v) => { brush.size = v; showRing(true); }, show: (v) => String(Math.round(v * 250)) });
  const paintClear = h('button', { onclick: () => { edit.paints = []; commit(); } }, 'Clear all annotations');

  const formatPick = choices('Format', [['mp4', 'MP4 video'], ['gif', 'GIF']], () => output.format, (v) => {
    output.format = v;
    if (v === 'gif' && !output.shortSide) { output.shortSide = 480; sizePick.value = 480; }
    dimensions();
  });
  const sizePick = h('select', { 'aria-label': 'Size', onchange: () => { output.shortSide = Number(sizePick.value); dimensions(); } },
    [[0, 'Original size'], [1440, '1440p'], [1080, '1080p'], [720, '720p'], [480, '480p']].map(([v, l]) => h('option', { value: v }, l)));
  const dims = h('output.dims');

  function syncPanels() {
    const has = (k) => edit.clips.some((c) => !c.gap && infos.get(c.name).tracks.includes(k));
    for (const k of ['pc', 'mic']) { trackSliders[k].hidden = !has(k); trackSliders[k].sync(); }
    silent.hidden = has('pc') || has('mic');
    const piece = heard();
    pieceTitle.textContent = piece?.title ?? 'Selected piece';
    pieceBox.hidden = !piece;
    pieceHint.hidden = !!piece;
    pieceSliders.forEach((s) => s.sync());
    syncClean();
    muteButton.disabled = !piece;
    muteButton.textContent = piece?.sounds.every((s) => s.muted) ? 'Unmute' : 'Mute';

    layerSize.hidden = !find('layer');
    layerSize.sync();

    const x = text();
    textBox.hidden = !x;
    textHint.hidden = !!x;
    if (x) {
      if (words.value !== x.text) words.value = x.text;
      textBold.firstChild.checked = x.bold;
      [fonts, textLook, textSize, textColor].forEach((s) => s.sync());
    }
    paintSize.sync();
    paintShape.hidden = brush.tool !== 'shape';
    paintColor.hidden = brush.tool === 'eraser';
    paintClear.disabled = !edit.paints.length;
  }

  const panels = {
    frame: h('div.options', {}, layerSize, ratioPick, fitPick, previewBox),
    text: h('div.options', {}, textHint, textBox, tip('addText', 'Add text', h('button', { onclick: addText }, 'Add text'))),
    paint: h('div.options', {}, paintTool, paintShape, paintColor, paintSize, paintClear, hint('Draw on the picture. Hold Shift for circles, squares and straight lines. Annotations are one layer above everything else. Its bar in the timeline sets when it shows.'), hint('The ring shows the brush size. Change it on the picture: hold Shift and turn the wheel, or drag sideways with the right mouse button.')),
    sound: h('div.options.sound', {}, trackSliders.pc, trackSliders.mic, silent, pieceTitle, pieceBox, cleanBox, pieceHint),
  };
  const tabs = choices('Panel', [['frame', 'Frame'], ['text', 'Text'], ['paint', 'Annotate'], ['sound', 'Sound']], () => tab, (v) => setTab(v));
  function setTab(next) {
    const was = finished();
    tab = next;
    for (const [k, el] of Object.entries(panels)) el.hidden = k !== next;
    stage.classList.toggle('finished', finished());
    glass.dataset.mode = next;
    showRing();
    tabs.sync();
    if (was !== finished()) fit();
  }

  const guidesButton = h('button', { 'aria-haspopup': 'menu', onclick: () => openMenu(guidesButton, [['grid', 'grid'], ['safe', 'safe zones'], ['centre', 'centre lines']].map(([k, label]) => ({
    label: `${settings().guides[k] ? 'Hide' : 'Show'} ${label}`, hint: keyOf(k, settings().shortcuts), run: () => showGuide(k) })).concat([null, { label: `Turn snapping ${settings().guides.snap ? 'off' : 'on'}`, title: 'Text and layers catch on the middle, the edges and the guides. Hold Alt to move freely.', hint: keyOf('snap', settings().shortcuts), run: () => showGuide('snap') }])) }, 'Guides');
  async function showGuide(k) {
    await flip(k);
    if (k === 'snap') notify(`Snapping is ${settings().guides.snap ? 'on' : 'off'}`);
    else if (settings().guides[k] && !finished()) setTab('text'); // the Frame tab shows the uncut source, which has no guides
  }
  const aside = h('aside', {}, h('div.tabs', {}, tabs), Object.values(panels),
    h('div.export', {}, h('div.row', {}, h('h3', {}, 'Export'), dims), formatPick, sizePick, h('label.row', {}, h('span', {}, 'Save to'), saveToPick), exportButtons, progress));
  const timelineEdge = resizable(tracks, 'timeline', rowHeights);
  host.append(
    h('div.editor-bar', {}, iconButton('back', 'Back to library', back), h('h1', {}, plain(name)), h('span.grow'),
      status, versionsButton, tip('saveProject', 'Save a copy as a project', wordButton('Save as project', '', saveProject)), guidesButton, undoButton, redoButton),
    dockable('video', area, aside),
    h('div.timeline', {}, timelineEdge, h('div.transport', {}, playButton, timeText,
      tip('split', 'Split what is selected at the playhead. With nothing selected, every track is split', h('button', { onclick: () => split() }, 'Split')), removeButton, rippleButton, muteButton, arrangeButton, rippleSwitch, magnetSwitch,
      h('span.gap'), tip('setIn', 'Start the export here', h('button', { onclick: () => setEnd('in') }, 'In')), tip('setOut', 'End the export here', h('button', { onclick: () => setEnd('out') }, 'Out')), clearButton,
      tip('marker', 'Mark this moment', h('button', { onclick: addMarker }, 'Marker')), h('span.gap'),
      h('button', { onclick: () => attempt(addClips()) }, 'Add clips'), h('span.grow'), h('label.zoom', { title: 'Zoom the timeline' }, zoomSlider), tip('controls', 'Editing settings and shortcuts', iconButton('settings', 'Editing settings and shortcuts', controls))), h('div.deck', {}, tracks, loud.el)));

  const step = (by) => { if (playing) setPlaying(false); seek(t + by); };
  const nudge = (by) => { if (tab === 'paint') setBrush(brush.size + by); };
  const useTool = (v) => { brush.tool = v; glass.dataset.tool = v; setTab('paint'); paintTool.sync(); syncPanels(); showRing(); };
  const mute = (k) => { edit.sound[k] = !edit.sound[k]; commit({ quiet: true }); };
  const DO = {
    undo: () => travel(undo, redo), redo: () => travel(redo, undo), remove: () => remove(), rippleRemove, copyPicked, cutPicked, paste: () => attempt(paste()), selectAll: pickEverything, ripple: () => setRipple(!rippling),
    toFront: () => order('front'), forward: () => order('forward'), backward: () => order('backward'), toBack: () => order('back'), earlier: () => shiftPicked(-1), later: () => shiftPicked(1),
    play: () => setPlaying(!playing), playOn: () => shuttle(1), playBack: () => shuttle(-1), frameBack: () => step(-1 / 30), frameOn: () => step(1 / 30), secondBack: () => step(-1), secondOn: () => step(1),
    start: () => step(-t), end: () => step(total() - t), cutBack: () => jump(cuts(), -1), cutOn: () => jump(cuts(), 1), zoomIn: () => setZoom(zoom * 1.25), zoomOut: () => setZoom(zoom * 0.8), zoomAll: () => setZoom(1), magnet: () => set('magnet', !settings().magnet), controls,
    split: () => split(), splitAll: () => split(true), setIn: () => setEnd('in'), setOut: () => setEnd('out'), clearInOut: clearEnds, marker: addMarker,
    markerBack: () => jump(edit.markers.map((m) => m.at), -1), markerOn: () => jump(edit.markers.map((m) => m.at), 1),
    addClips: () => attempt(addClips()), addVideo: () => attempt(addLayer()), addAudio: () => attempt(addAudio()), addText, mute: muteSelected, mutePc: () => mute('pc'), muteMic: () => mute('mic'),
    tabFrame: () => setTab('frame'), tabText: () => setTab('text'), tabPaint: () => setTab('paint'), tabSound: () => setTab('sound'),
    brush: () => useTool('brush'), shape: () => useTool('shape'), eraser: () => useTool('eraser'), thinner: () => nudge(-0.004), thicker: () => nudge(0.004),
    grid: () => showGuide('grid'), safe: () => showGuide('safe'), centre: () => showGuide('centre'), snap: () => showGuide('snap'),
    save: async () => { if (await saveNow()) notify('Saved'); }, saveProject, export: runExport, exportFrame: () => frameButton.click(),
  };
  const AGAIN = new Set(['undo', 'redo', 'frameBack', 'frameOn', 'secondBack', 'secondOn', 'cutBack', 'cutOn', 'markerBack', 'markerOn', 'zoomIn', 'zoomOut', 'earlier', 'later', 'thinner', 'thicker']);
  const keys = (e) => {
    if (document.querySelector('dialog[open]') || e.target.closest('.menu')) return;
    const combo = comboOf(e), id = actionFor(combo, 'video', settings().shortcuts)?.id ?? (combo === 'Backspace' ? 'remove' : combo === 'Ctrl+Shift+Z' ? 'redo' : null);
    if (!id) return;
    const typing = e.target.matches('input:not([type=checkbox], [type=range]), textarea, select');
    if (typing && !(e.ctrlKey && ['save', 'saveProject', 'export', 'exportFrame'].includes(id))) return;
    if (/^(Space|Enter)$/.test(combo) && e.target.matches('button, input:not([type=range])')) return; // these press the button
    if (e.target.matches('[type=range]') && /^(Shift\+)?(Left|Right|Up|Down|Home|End)$/.test(combo)) return;
    e.preventDefault();
    if (e.repeat && !AGAIN.has(id)) return; // held down, a key must not delete or switch over and over
    DO[id]();
  };
  addEventListener('keydown', keys);
  // A button that was clicked lets go of the keyboard, so that the next Space is the shortcut and not another press of the button.
  host.addEventListener('click', (e) => { const el = document.activeElement; if (e.detail && host.contains(el) && el.matches('button, input[type=checkbox], input[type=range]')) el.blur(); });
  tracks.classList.toggle('tinted', settings().pieceColors);
  setTab('frame');
  refresh();
  fit();
  requestAnimationFrame(frame);
  return {
    save: saveNow,
    /** Settings changed: keys, guides or where exports go. */
    settings() {
      tips.forEach((f) => f());
      saveToPick.sync();
      rippling = settings().ripple;
      tracks.classList.toggle('tinted', settings().pieceColors);
      mark();
    },
    /** Puts files that were just imported on the timeline: videos after the others, sounds as layers. Returns those it has no place for. */
    async take(names) {
      const videos = names.filter((n) => /\.(mp4|mov|webm)$/i.test(n)), sounds = names.filter((n) => /\.(mp3|wav|m4a|ogg|opus|flac)$/i.test(n));
      if (videos.length) await putClips(videos);
      for (const n of sounds) await putAudio(n);
      return names.filter((n) => !videos.includes(n) && !sounds.includes(n));
    },
    async close() {
      closed = true;
      clearInterval(copyTimer);
      removeEventListener('keydown', keys);
      if (exporting) await ask('cancelExport');
      player.destroy();
      await saveNow();
    },
  };
}
