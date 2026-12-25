// Cutting up the main row. A clip is a picture with its desktop and microphone sound. Each of those parts can be taken out
// by itself: `off: { video, pc, mic }`. Where nothing is left stands a gap: { id, name, start: 0, end, gap: true }, which keeps its place.
// `soft` on a clip means nobody cut before it: it had to be split only because one part ends there. The other parts play on as one piece.
// After a cut through only some of the parts it is a list of the others, those that play on.
import { clipLength, locate, MIN_CLIP, SOUND, startOf, totalLength } from './geometry.js';

const PARTS = ['video', 'pc', 'mic'], TINY = 1e-4, NEAR = 0.034; // no closer together than about a frame

export const has = (clip, part) => !clip.gap && !clip.off?.[part];
/** What is left of a clip. `tracks` are the sound tracks its file has. */
export const partsOf = (clip, tracks) => ['video', ...tracks].filter((p) => has(clip, p));

const turn = (clip, parts, off) => ({ ...clip, off: { ...clip.off, ...Object.fromEntries(parts.map((p) => [p, off])) } });
const sounds = (clip, change) => ({ ...clip, audio: Object.fromEntries(Object.entries(clip.audio).map(([k, s]) => [k, { ...s, ...change(k, s) }])) });
const follows = (a, b) => !a.gap && !b.gap && a.name === b.name && Math.abs(a.end - b.start) < TINY;
/** Whether `p` plays on from clip a into clip b without a cut. */
const joins = (a, b, p) => (b.soft === true || !!b.soft?.includes?.(p)) && follows(a, b);
/** The same for everything in them. A cut in a part that one of the two does not have is no cut. */
const flows = (a, b) => b.soft === true ? follows(a, b) : Array.isArray(b.soft) && follows(a, b) && PARTS.every((p) => b.soft.includes(p) || !has(a, p) || !has(b, p));
const alike = (a, b) => ['pc', 'mic'].every((k) => ['volume', 'muted', 'clean', 'enhance'].every((x) => (a.audio[k][x] || 0) === (b.audio[k][x] || 0)));

/** The clips that together are one piece of `part`: { from, to }, or null when clip `id` has none. A gap counts as a picture. */
export function runOf(clips, part, id) {
  let from = clips.findIndex((c) => c.id === id), to = from;
  if (from < 0) return null;
  if (clips[from].gap) return part === 'video' ? { from, to } : null;
  if (!has(clips[from], part)) return null;
  while (from > 0 && joins(clips[from - 1], clips[from], part) && has(clips[from - 1], part)) from--;
  while (to < clips.length - 1 && joins(clips[to], clips[to + 1], part) && has(clips[to + 1], part)) to++;
  return { from, to };
}
/** Every piece of `part`, in order. */
export function runs(clips, part) {
  const out = [];
  for (let i = 0; i < clips.length; i++) { const r = runOf(clips, part, clips[i].id); if (r) { out.push(r); i = r.to; } }
  return out;
}
/** Where the user's own cuts are, with the start and the end. */
export const cutsOf = (clips) => [...clips.flatMap((c, i) => (i && flows(clips[i - 1], c) ? [] : [startOf(clips, i)])), totalLength(clips)];

/**
 * Clips with nothing left become gaps, gaps side by side become one, and clips that were split for no reason that is left are whole again.
 * A gap at the end goes, except as far as `until`: the end of what else is in the timeline.
 */
export function tidy(clips, { tracksOf, until = 0 }) {
  const out = [];
  for (const c of clips) {
    const parts = partsOf(c, tracksOf(c.name)), before = out.at(-1);
    if (!parts.length) {
      if (before?.gap) out[out.length - 1] = { ...before, end: before.end + clipLength(c) };
      else out.push({ id: c.id, name: c.name, start: 0, end: clipLength(c), gap: true, audio: { pc: { ...SOUND }, mic: { ...SOUND } } });
    } else if (before && flows(before, c) && alike(before, c) && parts.join() === partsOf(before, tracksOf(c.name)).join()) {
      out[out.length - 1] = sounds({ ...before, end: c.end }, (k) => ({ fadeOut: c.audio[k].fadeOut }));
    } else out.push(before?.gap && c.soft ? { ...c, soft: false } : c);
  }
  while (out.at(-1)?.gap) {
    const last = out.pop(), left = Math.min(clipLength(last), until - totalLength(out));
    if (left > NEAR && out.length) { out.push({ ...last, end: left }); break; }
  }
  return out.filter((c) => !c.gap || clipLength(c) > TINY);
}

/** Takes parts out and leaves everything else where it is. `wanted` maps a clip's id to its parts. */
export const lift = (clips, wanted, o) => tidy(clips.map((c) => (wanted.has(c.id) && !c.gap ? turn(c, wanted.get(c.id), true) : c)), o);

/** Splits the clips at `at` without a cut to see or hear. */
function part(clips, at, newId) {
  const i = clips.findIndex((c, k) => at > startOf(clips, k) + NEAR && at < startOf(clips, k + 1) - NEAR);
  if (i < 0) return clips;
  const c = clips[i], cut = c.start + at - startOf(clips, i);
  return clips.toSpliced(i, 1, sounds({ ...c, end: cut }, () => ({ fadeOut: 0 })), sounds({ ...c, id: newId(), start: cut, soft: !c.gap }, () => ({ fadeIn: 0 })));
}
/**
 * Cuts `parts` at `at`; what is not in it plays on. Returns { clips, id } with the clip after the cut, or null when none of them
 * can be cut there. Follow it with `tidy`.
 */
export function cutAt(clips, at, parts, newId) {
  const here = clips[locate(clips, at)?.index], cut = parts.filter((p) => {
    const r = here && !here.gap && runOf(clips, p, here.id);
    return r && at - startOf(clips, r.from) >= MIN_CLIP - TINY && startOf(clips, r.to + 1) - at >= MIN_CLIP - TINY;
  });
  if (!cut.length) return null;
  const near = settle(clips, at), next = part(clips, near, newId), i = next.findIndex((_, k) => Math.abs(startOf(next, k) - near) < TINY), c = next[i];
  if (i < 1) return null;
  const on = PARTS.filter((p) => !cut.includes(p) && (c.soft === true || c.soft?.includes?.(p)));
  return { id: c.id, parts: cut, clips: next.with(i, { ...c, tint: undefined, soft: on.some((p) => has(c, p)) && on }) };
}
/** The cut nearest to `at`, when it is less than a frame away. */
const settle = (clips, at) => [...clips.map((_, i) => startOf(clips, i)), totalLength(clips)].find((x) => Math.abs(x - at) <= NEAR) ?? at;
const clipAt = (clips, at) => clips.find((_, i) => at < startOf(clips, i + 1)) ?? clips.at(-1);

const fadesOf = (clips, p, run) => ({ fadeIn: clips[run.from].audio[p].fadeIn, fadeOut: clips[run.to].audio[p].fadeOut });
/** Puts a sound's fades back at its two ends. */
function fade(clips, p, id, { fadeIn, fadeOut }) {
  const run = runOf(clips, p, id);
  return run ? clips.map((c, i) => (i < run.from || i > run.to ? c : sounds(c, (k) => (k === p
    ? { fadeIn: i === run.from ? Math.min(fadeIn, clipLength(c)) : 0, fadeOut: i === run.to ? Math.min(fadeOut, clipLength(c)) : 0 } : {})))) : clips;
}

/**
 * Moves the `side` edge of one part of clip `id` by `by` seconds, and nothing else. Getting shorter leaves a gap, getting longer
 * only fills one. The other parts of the clip play on as before. Follow it with `tidy`. Returns { clips, id }, as another clip may be first now.
 */
export function trimPart(clips, p, id, side, by, { duration, newId }) {
  const run = runOf(clips, p, id), atEnd = side === 'end';
  if (!run || clips[run.from].gap) return { clips, id };
  const from = startOf(clips, run.from), to = startOf(clips, run.to + 1), fades = p !== 'video' && fadesOf(clips, p, run);
  let next = clips, edge = atEnd ? to : from, left = atEnd ? by : -by;
  if (left < 0) {
    const less = Math.min(-left, to - from - MIN_CLIP);
    if (less < TINY) return { clips, id };
    const at = settle(clips, atEnd ? to - less : from + less);
    next = part(clips, at, newId);
    next = next.map((c, i) => { const mid = (startOf(next, i) + startOf(next, i + 1)) / 2; return mid > Math.min(at, edge) && mid < Math.max(at, edge) ? turn(c, [p], true) : c; });
    edge = at;
  } else for (let i = atEnd ? run.to : run.from; left > TINY;) {
    const c = next[i], k = atEnd ? i + 1 : i - 1, n = next[k];
    if (n && !n.gap) { // the same video goes on here with this part taken out: put it back
      if (!(atEnd ? follows(c, n) : follows(n, c)) || has(n, p)) break;
      const start = startOf(next, k), len = clipLength(n), more = Math.min(left, len);
      next = part(next, atEnd ? start + more : start + len - more, newId);
      if (!atEnd) i = next.indexOf(c);
      const at = atEnd ? i + 1 : i - 1, right = atEnd ? at : i;
      next = next.with(at, turn(next[at], [p], false));
      if (alike(next[right - 1], next[right])) next = next.with(right, { ...next[right], soft: Array.isArray(next[right].soft) ? [...new Set([...next[right].soft, p])] : true });
      left -= clipLength(next[at]);
      edge += atEnd ? clipLength(next[at]) : -clipLength(next[at]);
      i = at;
    } else {
      const more = Math.min(left, atEnd ? duration - c.end : c.start, n ? clipLength(n) : atEnd ? Infinity : 0);
      if (more < TINY) break;
      const extra = turn(turn({ ...c, id: newId(), start: atEnd ? c.end : c.start - more, end: atEnd ? c.end + more : c.start, soft: atEnd }, PARTS, true), [p], false);
      const rest = n && clipLength(n) - more > TINY ? [{ ...n, end: clipLength(n) - more }] : [], own = atEnd ? c : { ...c, soft: true };
      next = next.toSpliced(atEnd ? i : n ? k : i, n ? 2 : 1, ...(atEnd ? [own, extra, ...rest] : [...rest, extra, own]));
      i = next.indexOf(extra);
      left -= more;
      edge += atEnd ? more : -more;
    }
  }
  const kept = runOf(next, p, clipAt(next, atEnd ? edge - TINY * 2 : edge + TINY * 2).id), first = next[kept?.from ?? 0].id;
  return { clips: fades ? fade(next, p, first, fades) : next, id: first };
}

/** Everything on top moves along when `by` seconds are put in (or, below zero, taken out) at `at`. */
export function shift(items, at, by) {
  for (const x of items) {
    if (by > 0 ? x.at >= at - TINY : x.at >= at - by - TINY) x.at += by;
    else if (by < 0 && x.at > at) x.at = at;
  }
}

/** Moves the `side` edge of a whole clip with all of its parts. What comes after closes up or makes room, and `items` on top move along. */
export function trimRipple(clips, id, side, by, items, o) {
  const run = runOf(clips, 'video', id), atEnd = side === 'end';
  if (!run || clips[run.from].gap) return { clips, id };
  const from = startOf(clips, run.from), to = startOf(clips, run.to + 1), i = atEnd ? run.to : run.from, c = clips[i], longer = atEnd ? by : -by;
  if (longer >= 0) {
    const more = Math.min(longer, atEnd ? o.duration - c.end : c.start);
    shift(items, atEnd ? to : from, more);
    return { clips: clips.with(i, { ...c, [side]: atEnd ? c.end + more : c.start - more }), id };
  }
  const less = Math.min(-longer, to - from - MIN_CLIP);
  if (less < TINY) return { clips, id };
  const at = settle(clips, atEnd ? to - less : from + less), [a, b] = [Math.min(at, atEnd ? to : from), Math.max(at, atEnd ? to : from)];
  const fades = ['pc', 'mic'].filter((p) => has(c, p)).map((p) => [p, c.audio[p][atEnd ? 'fadeOut' : 'fadeIn']]);
  const cut = part(clips, at, o.newId), first = clipAt(cut, atEnd ? from + TINY : at + TINY).id, last = clipAt(cut, atEnd ? at - TINY : to - TINY).id;
  shift(items, a, a - b);
  const next = cut.filter((_, k) => { const mid = (startOf(cut, k) + startOf(cut, k + 1)) / 2; return mid < a || mid > b; });
  const mine = atEnd ? last : first; // the clip that is at the trimmed edge now
  return { id: first, clips: tidy(next.map((x) => (x.id === mine ? sounds(x, (k) => { const f = fades.find(([p]) => p === k); return f ? { [atEnd ? 'fadeOut' : 'fadeIn']: Math.min(f[1], clipLength(x)) } : {}; }) : x)), o) };
}

/** Takes whole clips out and closes up. `items` on top move along. */
export function ripple(clips, ids, items, o) {
  for (let i = clips.length - 1; i >= 0; i--) if (ids.has(clips[i].id)) shift(items, startOf(clips, i), -clipLength(clips[i]));
  return tidy(clips.filter((c) => !ids.has(c.id)), o);
}

/**
 * Changes what covers what: later in the list is in front. 'front' and 'back' go all the way; 'forward' and 'backward'
 * go past the nearest thing that is there at the same time, as anything less would change nothing to see.
 */
export function arrange(list, chosen, way, range) {
  const inside = list.filter((x) => chosen.has(x.id)), others = list.filter((x) => !chosen.has(x.id));
  if (way === 'front') return [...others, ...inside];
  if (way === 'back') return [...inside, ...others];
  const meets = (a, b) => { const p = range(a), q = range(b); return p.at < q.at + q.len - 0.001 && q.at < p.at + p.len - 0.001; };
  const next = [...list], up = way === 'forward';
  for (const x of up ? inside.toReversed() : inside) {
    const from = next.indexOf(x);
    const to = up ? next.findIndex((y, i) => i > from && !chosen.has(y.id) && meets(x, y)) : next.findLastIndex((y, i) => i < from && !chosen.has(y.id) && meets(x, y));
    if (to >= 0) next.splice(to, 0, ...next.splice(from, 1));
  }
  return next;
}

/** How many colours pieces are told apart by. They are in style.css. */
export const TINTS = 8;
/** The colour used least, and none of `not` as long as there is another. */
const freshTint = (used, not = []) => {
  const count = (k) => used.filter((x) => x === k).length + (not.includes(k) ? 1e6 : 0);
  return Array.from({ length: TINTS }, (_, k) => k).reduce((a, b) => (count(b) < count(a) ? b : a));
};
/** Gives every piece of the main row that has none a colour (`tint`). It stays with the piece wherever that goes. A clip nobody cut has one colour. */
export function tinted(clips) {
  const out = [...clips];
  for (let i = 0; i < out.length; i++) {
    const c = out[i], before = out[i - 1];
    if (c.gap) continue;
    const tint = before && flows(before, c) ? before.tint : c.tint ?? freshTint(out.map((x) => x.tint), [before?.tint, out[i + 1]?.tint]);
    if (tint !== c.tint) out[i] = { ...c, tint };
  }
  return out;
}
/** The same for a list of layers, which `used` are the colours of everything else for. */
export function tintLayers(list, used = []) {
  for (const x of list) x.tint ??= freshTint([...used, ...list.map((y) => y.tint)]);
}
