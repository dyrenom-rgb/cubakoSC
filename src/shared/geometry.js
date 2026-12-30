// Pure crop / ratio / timeline maths shared by the UI, the exporter and the tests.
// Crops are normalised to their source: { x, y, w, h } in 0..1.

/** Puts pictures of several monitors together the way the monitors stand. Corners no monitor covers stay black. */
export function joinScreens(grabs) {
  const x = Math.min(...grabs.map((g) => g.x)), y = Math.min(...grabs.map((g) => g.y));
  const width = Math.max(...grabs.map((g) => g.x + g.width)) - x, height = Math.max(...grabs.map((g) => g.y + g.height)) - y;
  const bits = new Uint8Array(width * height * 4);
  for (const g of grabs) for (let row = 0; row < g.height; row++) {
    bits.set(g.bits.subarray(row * g.width * 4, (row + 1) * g.width * 4), ((g.y - y + row) * width + g.x - x) * 4);
  }
  return { x, y, width, height, bits };
}

export const RATIOS = { free: null, '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5, '4:3': 4 / 3 };
export const FULL = Object.freeze({ x: 0, y: 0, w: 1, h: 1 });

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/** Largest rect of `ratio` that fits the source, kept as close as possible to the centre of `around`. */
export function cropForRatio(ratio, srcW, srcH, around = FULL) {
  if (!ratio) return { ...around };
  const n = (ratio * srcH) / srcW; // ratio expressed in normalised units
  const w = n >= 1 ? 1 : n;
  const h = n >= 1 ? 1 / n : 1;
  return {
    x: clamp(around.x + around.w / 2 - w / 2, 0, 1 - w),
    y: clamp(around.y + around.h / 2 - h / 2, 0, 1 - h),
    w, h,
  };
}

export function moveRect(r, dx, dy) {
  return { ...r, x: clamp(r.x + dx, 0, 1 - r.w), y: clamp(r.y + dy, 0, 1 - r.h) };
}

/** Drag `handle` (n, s, e, w, ne, nw, se, sw) to px,py. `n` is a normalised aspect or null. */
export function resizeRect(r, handle, px, py, n = null, min = 0.02) {
  px = clamp(px, 0, 1);
  py = clamp(py, 0, 1);
  const west = handle.includes('w'), east = handle.includes('e');
  const north = handle.includes('n'), south = handle.includes('s');
  const right = r.x + r.w, bottom = r.y + r.h;
  let w = east ? px - r.x : west ? right - px : r.w;
  let h = south ? py - r.y : north ? bottom - py : r.h;
  w = Math.max(min, w);
  h = Math.max(min, h);
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  if (n) {
    if ((east || west) && (north || south)) w = Math.max(w, h * n);
    else if (north || south) w = h * n;
    // Edge drags grow symmetrically on the other axis; corner drags pivot on the opposite corner.
    const maxW = east ? 1 - r.x : west ? right : 2 * Math.min(cx, 1 - cx);
    const maxH = south ? 1 - r.y : north ? bottom : 2 * Math.min(cy, 1 - cy);
    w = Math.min(w, maxW, maxH * n);
    h = w / n;
  }
  return {
    x: east ? r.x : west ? right - w : n ? cx - w / 2 : r.x,
    y: south ? r.y : north ? bottom - h : n ? cy - h / 2 : r.y,
    w, h,
  };
}

/**
 * Turns a crop into output pixels.
 * fit=false: the crop fills the frame. fit=true: the whole crop is kept and bars make up the ratio.
 * shortSide: null keeps source pixels, otherwise the output's shorter side is exactly this.
 */
export function outputLayout({ srcW, srcH, crop, ratio = null, fit = false, shortSide = null }) {
  const cw = Math.max(1, crop.w * srcW), ch = Math.max(1, crop.h * srcH);
  let w = cw, h = ch;
  if (ratio && fit) {
    if (cw / ch > ratio) h = cw / ratio; else w = ch * ratio;
  } else if (ratio) {
    h = cw / ratio;
  }
  const s = shortSide ? shortSide / Math.min(w, h) : 1;
  return { width: even(w * s), height: even(h * s), ...cropPixels({ srcW, srcH, crop }) };
}

export function cropPixels({ srcW, srcH, crop }) {
  const cw = Math.min(srcW, even(crop.w * srcW)), ch = Math.min(srcH, even(crop.h * srcH));
  return {
    cw, ch,
    cx: clamp(Math.round(crop.x * srcW), 0, srcW - cw),
    cy: clamp(Math.round(crop.y * srcH), 0, srcH - ch),
  };
}

/** Where a cw x ch picture lands inside a frame: scaled to fit, centred. Near-exact matches fill it. */
export function contain(cw, ch, width, height) {
  const s = Math.min(width / cw, height / ch);
  let w = Math.min(width, even(cw * s)), h = Math.min(height, even(ch * s));
  if (width - w <= 4) w = width;
  if (height - h <= 4) h = height;
  return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

/** The output frame as a rectangle on its source, in source pixels. With bars it reaches beyond the picture. */
export function frameOnSource({ srcW, srcH, crop, ratio = null, fit = false }) {
  const w = crop.w * srcW, h = crop.h * srcH, x = crop.x * srcW, y = crop.y * srcH;
  if (!ratio) return { x, y, w, h };
  const wide = fit === w / h > ratio; // which side of the crop the frame keeps
  const fw = wide ? w : h * ratio, fh = wide ? w / ratio : h;
  return { x: x + (w - fw) / 2, y: y + (h - fh) / 2, w: fw, h: fh };
}

/**
 * Moves what lies on the frame (texts, layers, paint) from frame `a` to frame `b`, so it keeps its shape, its size and its place on the
 * picture. Positions are fractions of the frame; text and brush sizes are fractions of its height, layer widths of its width.
 * What was on the frame stays reachable: when its place is cut off, it waits at the nearest edge.
 */
export function carryOver({ texts, layers, paints = [], blurs = [] }, a, b) {
  const within = (was, now, lo, hi) => (was >= lo && was <= hi ? clamp(now, lo, hi) : now);
  const x = (v) => (a.x + v * a.w - b.x) / b.w, y = (v) => (a.y + v * a.h - b.y) / b.h, tall = a.h / b.h;
  return {
    texts: texts.map((t) => ({ ...t, x: within(t.x, x(t.x), 0.03, 0.97), y: within(t.y, y(t.y), 0.03, 0.97), size: t.size * tall })),
    layers: layers.map((l) => {
      const w = (l.w * a.w) / b.w;
      return { ...l, w, x: within(l.x + l.w / 2, x(l.x) + w / 2, 0.03, 0.97) - w / 2, y: within(l.y, y(l.y), 0, 0.9) };
    }),
    paints: paints.map((p) => ({ ...p, strokes: p.strokes.map((s) => ({ ...s, size: s.size * tall, points: s.points.map(([px, py]) => [x(px), y(py)]) })) })),
    blurs: blurs.map((u) => ({ ...u, x: x(u.x), y: y(u.y), w: (u.w * a.w) / b.w, h: (u.h * a.h) / b.h })),
  };
}

/** Pixel box and downscaled cell count for a video blur `{ x, y, w, h, size, scale, angle }`, shared by preview and export. */
export function blurBox(b, width, height) {
  const s = b.scale ?? 1, w = b.w * width * s, h = b.h * height * s;
  const cx = (b.x + b.w / 2) * width, cy = (b.y + b.h / 2) * height;
  const unit = Math.max(width, height) / 320;
  const cell = Math.max(unit * 4, (b.size ?? 2) * unit * 3);
  return {
    cx, cy, w, h, a: ((b.angle ?? 0) * Math.PI) / 180, angle: b.angle ?? 0,
    sw: Math.max(1, Math.round(w / cell)), sh: Math.max(1, Math.round(h / cell)),
  };
}

/** The part between the in and out points, within the timeline, or null when it is all of it. */
export function spanOf({ span }, total) {
  if (!span) return null;
  const start = clamp(span.in ?? 0, 0, total), end = clamp(span.out ?? total, 0, total);
  return end - start >= MIN_CLIP && (start > 0 || end < total) ? { start, end } : null;
}

/** Shifts `box` by the smallest step that puts one of its edges or its middle on a line. Works on one axis; null when none is near. */
export function snapTo(lines, from, size, near) {
  let best = null;
  for (const line of lines) for (const part of [0, 0.5, 1]) {
    const by = line - (from + size * part);
    if (Math.abs(by) < near && (!best || Math.abs(by) < Math.abs(best.by) - 1e-9)) best = { by, line };
  }
  return best;
}
/** Grid lines across `length`, spread from the middle so both halves match. */
export function gridLines(length, cell) {
  const out = [];
  for (let v = (length / 2) % cell; v < length; v += cell) if (v > 0.5) out.push(v);
  return out;
}
/** What must stay clear at each side: 5% for screens; for tall video, what phone apps cover with their own buttons and text. */
export const safeZone = (width, height) => (height > width * 1.3 ? { left: 0.06, right: 0.06, top: 0.14, bottom: 0.35 } : { left: 0.05, right: 0.05, top: 0.05, bottom: 0.05 });

// ---- timeline ----
// clips play one after another: { id, name, start, end, audio: { pc, mic } }.
// layers (video), texts and paint sit on top at their own time: `at`, in timeline seconds.

export const MIN_CLIP = 0.1;
export const SOUND = Object.freeze({ volume: 1, fadeIn: 0, fadeOut: 0 });
/** Ways to take out background noise. */
export const CLEAN = { off: 'Off', light: 'Light', medium: 'Medium', strong: 'Strong', voice: 'Voice only' };
export const isCleaned = (sound) => (!!sound.clean && sound.clean !== 'off') || !!sound.enhance;
export const isSilent = (sound) => !!sound.muted || !sound.volume;
export const clipLength = (c) => c.end - c.start;

export const newClip = (id, name, duration) => ({ id, name, start: 0, end: duration, audio: { pc: { ...SOUND }, mic: { ...SOUND } }, });
export const newEdit = (clips) => ({
  clips, crops: Object.fromEntries(clips.map((c) => [c.name, { ...FULL }])), ratio: 'free', fit: false,
  sound: { pc: true, mic: true }, volume: { pc: 1, mic: 1 }, layers: [], audios: [], texts: [], paints: [], blurs: [], markers: [], span: null,
});
/** Brings timelines saved by earlier versions up to date: one volume per clip became one per track, and effects and transitions are gone. */
export function upgradeEdit(edit) {
  const clips = edit.clips.map(({ volume = 1, fadeIn = 0, fadeOut = 0, effects, transition, ...c }) => ({
    ...c, audio: c.audio ?? { pc: { volume, fadeIn, fadeOut }, mic: { volume, fadeIn, fadeOut } },
  }));
  const { paint, ...rest } = edit; // annotations were one layer once
  return { ...newEdit([]), ...rest, clips, paints: edit.paints ?? (paint ? [paint] : []), layers: (edit.layers ?? []).map(({ effects, ...l }) => l) };
}

export const startOf = (clips, index) => clips.slice(0, index).reduce((at, c) => at + clipLength(c), 0);
export const totalLength = (clips) => startOf(clips, clips.length);

/** Loudness `at` seconds into a stretch of sound, from its volume and fades. The export's fades use the same straight line. */
export function clipGain({ volume, fadeIn, fadeOut, muted }, at, length) {
  if (muted) return 0;
  const rise = fadeIn ? clamp(at / fadeIn, 0, 1) : 1, fall = fadeOut ? clamp((length - at) / fadeOut, 0, 1) : 1;
  return volume * rise * fall;
}

/** Timeline time -> { index, time in source, offset }. */
export function locate(clips, t) {
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i], offset = startOf(clips, i);
    if (t < offset + clipLength(c) || i === clips.length - 1) return { index: i, time: clamp(c.start + t - offset, c.start, c.end), offset };
  }
  return null;
}

export function splitAt(clips, t, newId) {
  const hit = locate(clips, t);
  if (!hit) return clips;
  const c = clips[hit.index];
  if (hit.time - c.start < MIN_CLIP || c.end - hit.time < MIN_CLIP) return clips;
  // Fades stay at the outer ends, so the cut itself changes nothing you see or hear.
  const part = (change) => Object.fromEntries(Object.entries(c.audio).map(([k, v]) => [k, { ...v, ...change }]));
  return clips.toSpliced(hit.index, 1, { ...c, end: hit.time, audio: part({ fadeOut: 0 }) },
    { ...c, id: newId, start: hit.time, audio: part({ fadeIn: 0 }) });
}

export function reorder(clips, from, to) {
  const next = clips.toSpliced(from, 1);
  next.splice(to, 0, clips[from]);
  return next;
}

/** Rows for things on top of the video: each goes just above everything earlier in the list that it overlaps in time. */
export function stack(items, range) {
  const rows = [];
  items.forEach((item, i) => {
    const { at, len } = range(item);
    let row = 0;
    for (let j = 0; j < i; j++) { const o = range(items[j]); if (at < o.at + o.len - 0.001 && o.at < at + len - 0.001) row = Math.max(row, rows[j] + 1); }
    rows.push(row);
  });
  return rows;
}

/** Pixels a video layer covers. x, y and w are fractions of the frame; the height follows the layer's own shape. */
export function layerRect(layer, info, width, height) {
  const w = layer.w * width;
  return { x: layer.x * width, y: layer.y * height, w, h: (w * info.height) / info.width };
}

// ---- on-screen indicators: a place is { show, x, y }, 0..1 across the room left on the screen ----

export const BADGE = { record: { w: 106, h: 28 }, replay: { w: 86, h: 28 } };
export const NOTICE = { w: 340, h: 68 };
const EDGE = 12, GAP = 6;
export const spotFor = (place, area, size) => ({
  x: Math.round(area.x + EDGE + place.x * (area.width - size.w - 2 * EDGE)), y: Math.round(area.y + EDGE + place.y * (area.height - size.h - 2 * EDGE)), width: size.w, height: size.h,
});
/** Moves a box towards the middle of the screen until it clears the others. */
function clear(box, others, down) {
  for (const o of [...others].sort((a, b) => (down ? a.y - b.y : b.y - a.y))) {
    if (box.x < o.x + o.width && o.x < box.x + box.width && box.y < o.y + o.height + GAP && o.y < box.y + box.height + GAP) box = { ...box, y: down ? o.y + o.height + GAP : o.y - box.height - GAP };
  }
  return box;
}
/** Where the visible indicators and the replay notice go. Two put in the same place sit one below the other. */
export function indicatorSpots({ replay, record, replayPlace }, area) {
  const spots = {};
  if (replay) spots.replay = spotFor(replay, area, BADGE.replay);
  if (record) spots.record = clear(spotFor(record, area, BADGE.record), replay ? [spots.replay] : [], record.y < 0.5);
  spots.notice = clear(spotFor(replayPlace, area, NOTICE), Object.values(spots), replayPlace.y < 0.5);
  return spots;
}
