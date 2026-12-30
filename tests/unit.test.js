import test from 'node:test';
import { loudest, quietest } from '../src/main/sound.js';
import assert from 'node:assert/strict';
import * as g from '../src/shared/geometry.js';
import { ACTIONS, actionFor, comboOf, keyOf, TAKEN } from '../src/shared/shortcuts.js';
import { readHex, toHex, toHsv } from '../src/shared/color.js';
import { dragSide, place, toLocal, turn } from '../src/shared/shape.js';
import { AudioFeed, ReplayBuffer } from '../src/main/capture.js';
import { captureArgs, exportArgs, parseProbe } from '../src/main/ffmpeg.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('ratio crop fills the source and stays inside it', () => {
  for (const r of Object.values(g.RATIOS).filter(Boolean)) {
    const c = g.cropForRatio(r, 1920, 1080, { x: 0.9, y: 0.9, w: 0.1, h: 0.1 });
    near((c.w * 1920) / (c.h * 1080), r);
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 1 + 1e-9 && c.y + c.h <= 1 + 1e-9);
  }
});

test('monitors are joined the way they stand', () => {
  const shot = (x, y, width, height, v) => ({ x, y, width, height, bits: Buffer.alloc(width * height * 4, v) });
  const all = g.joinScreens([shot(0, 0, 2, 2, 1), shot(-1, 1, 1, 2, 2)]);
  assert.deepEqual([all.width, all.height], [3, 3]);
  assert.deepEqual([...all.bits].filter((_, i) => i % 4 === 0), [0, 1, 1, 2, 1, 1, 2, 0, 0]);
});

test('locked resize keeps ratio and bounds for every handle', () => {
  const n = 9 / 16 / (16 / 9);
  const r = { x: 0.3, y: 0.2, w: 0.5 * n, h: 0.5 };
  for (const h of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) for (const [x, y] of [[0, 0], [1, 1], [0.35, 0.4], [1, 0]]) {
    const o = g.resizeRect(r, h, x, y, n);
    near(o.w / o.h, n);
    assert.ok(o.x >= -1e-9 && o.y >= -1e-9 && o.x + o.w <= 1 + 1e-9 && o.y + o.h <= 1 + 1e-9, h);
  }
});

test('output sizes', () => {
  const base = { srcW: 1920, srcH: 1080 };
  const crop = g.cropForRatio(9 / 16, 1920, 1080);
  let o = g.outputLayout({ ...base, crop, ratio: 9 / 16, shortSide: 1080 });
  assert.deepEqual([o.width, o.height], [1080, 1920]);
  o = g.outputLayout({ ...base, crop: g.FULL, ratio: 1, fit: true });
  assert.deepEqual([o.width, o.height], [1920, 1920]);
  assert.deepEqual(g.contain(1920, 1080, 1920, 1920), { x: 0, y: 420, w: 1920, h: 1080 });
});

test('timeline split, locate, reorder', () => {
  const clips = [{ ...g.newClip(1, 'a', 6), start: 2 }, g.newClip(2, 'b', 3)];
  assert.equal(g.totalLength(clips), 7);
  assert.deepEqual(g.locate(clips, 5), { index: 1, time: 1, offset: 4 });
  const s = g.splitAt(clips, 1, 3);
  assert.deepEqual(s.map((c) => [c.id, c.start, c.end]), [[1, 2, 3], [3, 3, 6], [2, 0, 3]]);
  assert.equal(g.splitAt(clips, 0.01, 3), clips);
  assert.deepEqual(g.reorder(s, 0, 2).map((c) => c.id), [3, 2, 1]);
});

test('replay buffer starts at a keyframe and drops old footage', () => {
  let now = 0;
  const pkt = (pid, key, tag) => { const b = Buffer.alloc(188, tag); b[0] = 0x47; b[1] = (key ? 0x40 : 0) | (pid >> 8); b[2] = pid & 255; b[3] = key ? 0x30 : 0x10; b[4] = 7; b[5] = key ? 0x40 : 0; return b; };
  const r = new ReplayBuffer(10, () => now);
  assert.equal(r.snapshot(), null);
  const stream = [];
  for (let s = 0; s < 30; s++) { stream.push([s, Buffer.concat([pkt(0, false, 1), pkt(0x1000, false, 2), pkt(0x100, true, s), pkt(0x100, false, s)])]); }
  for (const [s, b] of stream) { now = s * 1000; r.push(b.subarray(0, 100)); r.push(b.subarray(100)); }
  const out = Buffer.concat(r.snapshot()[0]);
  assert.equal(out.length % 188, 0);
  assert.equal(out[188 * 2 + 100], 19); // 10 s back from t=29
  assert.ok(r.seconds >= 10 && r.seconds < 11);
  r.nextPart();
  r.push(pkt(0x100, false, 99)); // no keyframe yet, so not usable
  r.push(pkt(0x100, true, 42));
  assert.deepEqual(r.snapshot().map((p) => p.at(-1)[100]), [29, 42]);
});

test('audio feed fills gaps and drops excess', () => {
  let now = 0, bytes = 0;
  const f = new AudioFeed((b) => { bytes += b.length; }, () => now);
  f.push(Buffer.alloc(1600)); assert.equal(bytes, 0);
  f.start(); now = 1000; f.push(Buffer.alloc(480 * 16));
  assert.equal(bytes / 16, 48000);
  for (let i = 0; i < 100; i++) f.push(Buffer.alloc(480 * 16));
  assert.ok(bytes / 16 <= 48000 + 250 * 48);
  now = 5000; f.tick(); assert.ok(bytes / 16 >= 48 * 4500);
});

test('sound that only arrives late is kept whole', () => {
  // A tone, with the PC stalling for up to 0.7 s about once a second, after which everything arrives at once.
  let now = 0, sent = 0;
  const out = [], f = new AudioFeed((b) => { for (let i = 0; i < b.length; i += 16) out.push(b.readFloatLE(i)); }, () => now), waiting = [];
  f.start();
  for (let i = 0; i < 893; i++) {
    now += 1024 / 48;
    const b = Buffer.alloc(1024 * 16);
    for (let j = 0; j < 1024; j++, sent++) b.writeFloatLE(Math.cos(sent * 0.05), j * 16);
    waiting.push(b);
    f.tick();
    if (i % 47 < [8, 20, 33][i % 3]) continue;
    while (waiting.length) f.push(waiting.shift());
  }
  let quiet = 0, longest = 0;
  for (const v of out.slice(48000)) { quiet = Math.abs(v) < 0.01 ? quiet + 1 : 0; longest = Math.max(longest, quiet); }
  assert.ok(longest < 5, `${longest} silent samples in a row`);
  const jump = out.slice(48000).reduce((most, v, i, a) => (i ? Math.max(most, Math.abs(v - a[i - 1])) : 0), 0);
  assert.ok(jump < 0.06, `a click of ${jump}`);
  assert.ok(Math.abs(out.length / 48 - now) < 80);
});

test('audio feed settles a small lasting offset', () => {
  for (const start of [-110, 110]) {
    let now = 0, frames = 0;
    const f = new AudioFeed((b) => { frames += b.length / 16; }, () => now);
    f.start();
    now = 1000;
    f.push(Buffer.alloc((1000 + start) * 48 * 16));
    for (let i = 0; i < 900; i++) { now += 1024 / 48; f.push(Buffer.alloc(1024 * 16)); }
    assert.ok(Math.abs(frames / 48 - now) < 45, `${start}: ${frames / 48 - now} ms left`);
  }
});

test('probe and export arguments', () => {
  const info = parseProbe(`Duration: 00:01:02.50, start\n Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p, 1920x1080, 60 fps\n handler_name : VideoHandler\n Stream #0:1[0x2]: Audio: aac\n handler_name    : PC audio\n Stream #0:2[0x3]: Audio: aac\n handler_name    : Microphone`);
  assert.deepEqual(info, { duration: 62.5, width: 1920, height: 1080, matrix: 'bt709', tracks: ['pc', 'mic'], mono: [false, false] });
  const matrix = (tags) => parseProbe(`Duration: 00:00:01.00\n Stream #0:0: Video: h264, yuv420p${tags}, 1920x1080, 60 fps`).matrix;
  assert.deepEqual(['(tv, bt470bg/bt709/iec61966-2-1, progressive)', '(tv, bt470bg/unknown/unknown, progressive)', '(tv, bt709, progressive)', '(tv, smpte170m)', ''].map(matrix), ['bt601', 'bt709', 'bt709', 'bt601', 'bt709']);
  const clip = { file: 'a.mp4', start: 1, end: 3, crop: g.FULL, info, audio: { pc: { ...g.SOUND, fadeIn: 0.5 }, mic: g.SOUND } };
  const args = exportArgs({ clips: [clip, clip], edit: { ratio: 'free', fit: false, sound: { pc: true, mic: false }, volume: { pc: 0.5, mic: 1 } }, output: { format: 'mp4', shortSide: null, fps: 60 }, encoder: 'libx264', out: 'o' });
  const fc = args[args.indexOf('-filter_complex') + 1];
  assert.match(fc, /concat=n=2:v=1:a=0/);
  assert.match(fc, /volume=0\.5000/);
  assert.match(fc, /afade=t=in:st=0:d=0\.5000/);
  assert.ok(!fc.includes('[0:a:1]'));
  assert.ok(!fc.includes('xfade') && !fc.includes('overlay'));
});

test('a muted sound is silent in the preview and left out of the export, and mono keeps its level', () => {
  assert.equal(g.clipGain({ volume: 1, fadeIn: 0, fadeOut: 0, muted: true }, 1, 4), 0);
  const info = { duration: 10, width: 640, height: 360, tracks: ['pc', 'mic'], mono: [false, true] };
  const clip = { file: 'a.mp4', info, start: 0, end: 4, crop: { x: 0, y: 0, w: 1, h: 1 }, audio: { pc: { ...g.SOUND, muted: true }, mic: { ...g.SOUND } } };
  const graph = (c) => { const a = exportArgs({ clips: [c], edit: { ratio: 'free', fit: false, sound: { pc: true, mic: true }, volume: { pc: 1, mic: 1 } }, output: { format: 'mp4', fps: 30, shortSide: 0 }, encoder: 'libx264', out: 'o.mp4' }); return [a.join(' '), a[a.indexOf('-filter_complex') + 1]]; };
  const [, fc] = graph(clip);
  assert.ok(!fc.includes('[0:a:0]'));
  assert.match(fc, /\[0:a:1\]pan=stereo\|c0=c0\|c1=c0,volume/);
  const [args, cleaned] = graph({ ...clip, cleaned: { 1: 'clean.m4a' } });
  assert.match(args, /-i clean\.m4a/);
  assert.match(cleaned, /\[1:a:0\]volume/);
});

test('noise is learned from the quietest half second that is not plain silence', () => {
  const list = [...Array(20).fill(-120), ...Array(20).fill(-20), ...Array(12).fill(-55), ...Array(20).fill(-22)];
  assert.deepEqual(quietest(list), { at: 2, level: -55 });
  assert.equal(quietest(Array(40).fill(-120)), null);
  assert.equal(loudest(list), -20);
});

test('clip loudness follows volume and fades, and a split keeps them outside', () => {
  const sound = { volume: 0.5, fadeIn: 1, fadeOut: 2 };
  assert.deepEqual([0, 0.5, 1, 2, 3, 4].map((t) => g.clipGain(sound, t, 4)), [0, 0.25, 0.5, 0.5, 0.25, 0]);
  const c = { ...g.newClip(1, 'a', 9), start: 5, audio: { pc: sound, mic: sound } };
  assert.deepEqual(g.splitAt([c], 2, 2).map((x) => [x.audio.pc.fadeIn, x.audio.mic.fadeOut]), [[1, 0], [0, 2]]);
});

test('compact capture keeps GPU frames, one-second keyframes and the same bitrate ceiling', () => {
  for (const fps of [30, 60]) {
    const args = captureArgs({ encoder: 'hevc_nvenc', fps });
    const value = (flag) => args[args.indexOf(flag) + 1];
    assert.equal(value('-i'), `ddagrab=output_idx=0:framerate=${fps}`);
    assert.equal(value('-c:v'), 'hevc_nvenc');
    assert.equal(value('-g'), String(fps));
    assert.equal(value('-maxrate'), '24M');
    assert.equal(value('-bf'), '3');
    assert.equal(value('-cq'), '23');
  }
});

test('several screens become one picture in their Windows arrangement', () => {
  const at = (index, x, y, w, h) => ({ adapter: 0, index, x, y, w, h });
  const source = (screens) => { const a = captureArgs({ encoder: 'h264_nvenc', fps: 60, screens, tracks: [] }); return a[a.indexOf('-i') + 1]; };
  assert.equal(source([at(1, 1920, 0, 1920, 1080)]), 'ddagrab=output_idx=1:framerate=60');
  assert.match(source([at(0, 0, 0, 1920, 1080), at(1, -1920, 200, 1920, 1080)]), /layout=1920_0\|0_200,format=bgra$/);
  assert.match(source([at(0, 0, 0, 2560, 1440), at(1, 2560, 0, 2560, 1440)]), /scale=4096/);
});

test('clips follow each other, and old timelines still open without effects', () => {
  const clips = [g.newClip(1, 'a', 4), g.newClip(2, 'a', 4), g.newClip(3, 'a', 1)];
  assert.deepEqual([0, 1, 2].map((i) => g.startOf(clips, i)), [0, 4, 8]);
  assert.equal(g.totalLength(clips), 9);
  assert.equal(g.locate(clips, 4.5).index, 1);
  const old = g.upgradeEdit({ clips: [{ id: 1, name: 'a', start: 0, end: 2, effects: { blur: 1 }, transition: { type: 'fade', length: 1 }, volume: 0.4, fadeIn: 1, fadeOut: 0 }], crops: {}, ratio: '1:1' });
  assert.deepEqual(old.clips[0], { id: 1, name: 'a', start: 0, end: 2, audio: { pc: { volume: 0.4, fadeIn: 1, fadeOut: 0 }, mic: { volume: 0.4, fadeIn: 1, fadeOut: 0 } } });
  assert.deepEqual([old.ratio, old.layers, old.texts, old.paints], ['1:1', [], [], []]);
  const range = (x) => x;
  assert.deepEqual(g.stack([{ at: 0, len: 2 }, { at: 1, len: 2 }, { at: 3, len: 1 }, { at: 0, len: 9 }], range), [0, 1, 0, 2]);
});

test('a new frame keeps shapes, sizes and places on the picture', () => {
  const src = { srcW: 1920, srcH: 1080 }, a = g.frameOnSource({ ...src, crop: g.FULL }), b = g.frameOnSource({ ...src, crop: g.cropForRatio(1, 1920, 1080), ratio: 1 });
  const on = { texts: [{ x: 0.5, y: 0.8, size: 0.1 }], layers: [{ x: 0.3, y: 0.3, w: 0.2 }], paints: [{ at: 0, strokes: [{ size: 0.01, points: [[0.4, 0.4], [0.6, 0.6]] }] }] };
  const to = g.carryOver(on, a, b), back = g.carryOver(to, b, a);
  near((to.paints[0].strokes[0].points[1][0] - to.paints[0].strokes[0].points[0][0]) * b.w, 0.2 * 1920);
  near((to.paints[0].strokes[0].points[1][1] - to.paints[0].strokes[0].points[0][1]) * b.h, 0.2 * 1080);
  near(back.layers[0].x, 0.3);
  near(back.texts[0].y, 0.8);
  const bars = g.frameOnSource({ ...src, crop: g.FULL, ratio: 1, fit: true });
  near(bars.h, 1920);
  near(bars.y, -420);
  assert.ok(g.carryOver({ ...on, texts: [{ x: 0.02, y: 0.5, size: 0.1 }, { x: 0.05, y: 0.5, size: 0.1 }] }, a, b).texts[1].x >= 0, 'text cut off waits at the edge');
});

test('in and out points, snapping', () => {
  assert.equal(g.spanOf({ span: null }, 10), null);
  assert.equal(g.spanOf({ span: { in: 0, out: 10 } }, 10), null);
  assert.deepEqual(g.spanOf({ span: { in: 2, out: 50 } }, 10), { start: 2, end: 10 });
  assert.equal(g.spanOf({ span: { in: 12, out: 15 } }, 10), null);
  assert.equal(g.snapTo([0, 50, 100], 38, 20, 5).by, 2);
  assert.equal(g.snapTo([0, 50, 100], 20, 20, 5), null);
});

test('usual shortcuts do not clash', () => {
  for (const where of ['video', 'image']) {
    const used = Object.values(ACTIONS).filter((a) => a.key && (a.where === where || a.where === 'both')).map((a) => a.key);
    assert.equal(new Set(used).size, used.length);
    assert.ok(!used.some((k) => TAKEN[k]));
  }
  assert.equal(comboOf({ key: 'e', code: 'KeyE', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+E');
  assert.equal(comboOf({ key: '1', code: 'Numpad1' }), 'Num 1');
  assert.equal(actionFor('K', 'video', { split: 'K' }).id, 'split');
  assert.equal(actionFor('S', 'video', { split: 'K' }), null);
  assert.equal(keyOf('play', { split: 'W' }), ''); // a key of your own wins from a usual one
  assert.equal(keyOf('play', { gone: 'W' }), 'W');
});

test('colours survive the wheel', () => {
  for (const c of ['#ff5a3c', '#000000', '#ffffff', '#14181a', '#00ff80', '#4aa3ff', '#7f0033']) assert.equal(toHex(toHsv(c)), c);
  assert.equal(readHex(' FF5A3C'), '#ff5a3c');
  assert.equal(readHex('#f53'), '#ff5533');
  assert.equal(readHex('red'), null);
});

test('stretching a turned and scaled shape keeps its other side still', () => {
  const item = { x1: 100, y1: 100, x2: 200, y2: 140, scale: 2, angle: 30 }, box = (i) => ({ x: i.x1, y: i.y1, w: i.x2 - i.x1, h: i.y2 - i.y1 });
  const before = place(item, box(item)), side = (p, k) => [p.cx + Math.cos(p.a) * p.w / 2 * k, p.cy + Math.sin(p.a) * p.w / 2 * k];
  const [x, y] = [before.cx + 160 * Math.cos(before.a), before.cy + 160 * Math.sin(before.a)];
  near(toLocal(before, x, y)[0], 160);
  const after = place({ ...item, ...dragSide(item, box(item), 'e', x, y, 4) }, box(dragSide(item, box(item), 'e', x, y, 4)));
  near(after.w, 260);
  near(after.h, before.h);
  side(before, -1).forEach((v, i) => near(v, side(after, -1)[i]));
  assert.deepEqual([turn(190), turn(-181), turn(360)], [-170, 179, 0]);
});

const tl = await import('../src/shared/timeline.js');
const tracksOf = () => ['pc', 'mic'];
const row = (...ends) => ends.slice(1).map((end, i) => ({ ...g.newClip(i + 1, 'a', 10), start: ends[i], end }));
const shown = (clips) => clips.map((c) => (c.gap ? '-' : tl.partsOf(c, tracksOf()).map((p) => p[0]).join('')) + +g.clipLength(c).toFixed(3)).join(' ');

test('deleting one part leaves the others, and the time it took', () => {
  const clips = row(0, 2, 5, 9), o = { tracksOf };
  assert.equal(shown(tl.lift(clips, new Map([[2, ['video']]]), o)), 'vpm2 pm3 vpm4');
  assert.equal(shown(tl.lift(clips, new Map([[2, ['video', 'pc', 'mic']]]), o)), 'vpm2 -3 vpm4');
  assert.equal(shown(tl.lift(clips, new Map([[1, ['video', 'pc', 'mic']], [2, ['video', 'pc', 'mic']]]), o)), '-5 vpm4');
  assert.equal(shown(tl.lift(clips, new Map([[3, ['video', 'pc', 'mic']]]), o)), 'vpm2 vpm3', 'nothing trails at the end');
  assert.equal(shown(tl.lift(clips, new Map([[3, ['video', 'pc', 'mic']]]), { ...o, until: 7 })), 'vpm2 vpm3 -2', 'unless a layer still plays there');
  const items = [{ at: 1 }, { at: 3 }, { at: 6 }];
  assert.equal(shown(tl.ripple(clips, new Set([2]), items, o)), 'vpm2 vpm4');
  assert.deepEqual(items.map((x) => x.at), [1, 2, 3]);
});

test('trimming one part never moves anything else', () => {
  let ids = 50;
  const o = { tracksOf, duration: 10, newId: () => ++ids }, all = ['video', 'pc', 'mic'], clips = row(0, 4, 8);
  const trim = (list, id, side, by, parts) => tl.tidy(parts.reduce((l, p) => tl.trimPart(l, p, id, side, by, o).clips, list), o);
  const pieces = (list, p) => tl.runs(list, p).map((r) => +(g.startOf(list, r.to + 1) - g.startOf(list, r.from)).toFixed(3)).join(' ');
  const cut = trim(clips, 1, 'end', -1, ['video']);
  assert.equal(shown(cut), 'vpm3 pm1 vpm4');
  assert.deepEqual([pieces(cut, 'video'), pieces(cut, 'pc')], ['3 4', '4 4'], 'the sound is still one piece');
  assert.deepEqual(tl.cutsOf(cut), [0, 4, 8]);
  assert.equal(shown(trim(cut, 1, 'end', -1, ['video'])), 'vpm2 pm2 vpm4');
  assert.equal(shown(trim(cut, 1, 'end', 0.5, ['video'])), 'vpm3.5 pm0.5 vpm4');
  assert.equal(shown(trim(cut, 1, 'end', 3, ['video'])), 'vpm4 vpm4', 'back to where it was, and no further');
  assert.equal(shown(trim(cut, 1, 'end', -2, ['mic'])), 'vpm2 vp1 p1 vpm4', 'past where the picture ends');
  const front = trim(clips, 1, 'start', 1, ['video']);
  assert.equal(shown(front), 'pm1 vpm3 vpm4');
  assert.equal(shown(trim(front, tl.runs(front, 'video').map((r) => front[r.from].id)[0], 'start', -5, ['video'])), 'vpm4 vpm4');
  const gap = trim(clips, 2, 'start', 1.5, all), after = gap[2].id;
  assert.equal(shown(gap), 'vpm4 -1.5 vpm2.5');
  assert.equal(shown(trim(gap, after, 'start', -1, all)), 'vpm4 -0.5 vpm3.5');
  assert.equal(shown(trim(gap, after, 'start', -1, ['pc'])), 'vpm4 -0.5 p1 vpm2.5');
  assert.equal(shown(trim(gap, 1, 'end', 9, all)), 'vpm5.5 vpm2.5', 'fills the gap and stops');
  assert.equal(shown(trim(clips, 1, 'end', 1, all)), 'vpm4 vpm4', 'no room');
  assert.equal(shown(trim(clips, 2, 'end', 5, all)), 'vpm4 vpm6', 'as far as the file goes');
  assert.equal(shown(trim(clips, 2, 'end', -1, all)), 'vpm4 vpm3');
  assert.equal(shown(trim(clips, 1, 'end', -9, all)), 'vpm0.1 -3.9 vpm4');
  const faded = structuredClone(clips); faded[0].audio.pc.fadeOut = 1; faded[0].audio.mic.fadeOut = 1;
  const [a, b] = trim(faded, 1, 'end', -1, ['video', 'mic']);
  assert.deepEqual([a.audio.pc.fadeOut, a.audio.mic.fadeOut, b.audio.pc.fadeOut], [0, 1, 1], 'fades stay with the end of their own sound');
  for (const list of [cut, gap, front]) assert.ok(Math.abs(g.totalLength(list) - 8) < 1e-6);
});

test('ripple trimming closes up and takes what is on top along', () => {
  let ids = 50;
  const o = { tracksOf, duration: 10, newId: () => ++ids }, clips = row(0, 4, 8), at = () => [{ at: 1 }, { at: 3.5 }, { at: 6 }];
  clips[0].audio.pc.fadeOut = 0.5;
  const trim = (...a) => { const items = at(), r = tl.trimRipple(clips, ...a, items, o); return [shown(r.clips), items.map((x) => x.at).join(' '), r]; };
  assert.deepEqual(trim(1, 'end', -1).slice(0, 2), ['vpm3 vpm4', '1 3 5']);
  assert.equal(trim(1, 'end', -1)[2].clips[0].audio.pc.fadeOut, 0.5);
  assert.deepEqual(trim(1, 'start', 2).slice(0, 2), ['vpm2 vpm4', '0 1.5 4']);
  assert.equal(trim(1, 'start', 2)[2].clips[0].start, 2);
  assert.deepEqual(trim(2, 'end', 9).slice(0, 2), ['vpm4 vpm6', '1 3.5 6']);
  assert.deepEqual(trim(1, 'end', 2).slice(0, 2), ['vpm6 vpm4', '1 3.5 8']);
});

test('layers go in front of and behind each other', () => {
  const list = [{ id: 1, at: 0 }, { id: 2, at: 20 }, { id: 3, at: 1 }, { id: 4, at: 2 }], order = (way, ...ids) => tl.arrange(list, new Set(ids), way, (x) => ({ at: x.at, len: 5 })).map((x) => x.id).join('');
  assert.deepEqual([order('front', 1), order('back', 4), order('forward', 1), order('backward', 4), order('forward', 4), order('back', 3, 4), order('forward', 1, 3)], ['2341', '4123', '2314', '1243', '1234', '3412', '2413']);
});

test('the export leaves deleted pictures black and deleted sound out', () => {
  const info = { width: 1920, height: 1080, duration: 10, matrix: 'bt709', tracks: ['pc'], mono: [false] }, base = { file: 'a.mp4', info, crop: g.FULL, start: 0, end: 3, audio: { pc: g.SOUND, mic: g.SOUND } };
  const args = exportArgs({ clips: [base, { ...base, hidden: true }, { ...base, hidden: true, audio: { pc: { ...g.SOUND, muted: true }, mic: g.SOUND } }, base], edit: { ratio: 'free', fit: false, sound: { pc: true, mic: true }, volume: { pc: 1, mic: 1 } }, output: { format: 'mp4', fps: 60 }, encoder: 'libx264', out: 'o.mp4' });
  const fc = args[args.indexOf('-filter_complex') + 1];
  assert.equal(fc.match(/color=c=black/g).length, 2);
  assert.equal(args.filter((a) => a === '-i').length, 3, 'the gap opens no file');
  assert.match(fc, /amix=inputs=4/);
});

const sm = await import('../src/shared/soundmix.js');
/** Feeds two tones as chunks of 10 ms and returns what comes out, by channel. */
function mixed({ seconds = 4, lose = () => false, late = () => 0, clock = [1, 1] }) {
  const out = [[], [], [], []], mix = new sm.SoundMix((b) => { for (let i = 0; i < b.length; i++) out[i % 4].push(b[i]); }), all = [];
  for (const w of [0, 1]) for (let k = 0; k < seconds * 100; k++) {
    if (lose(w, k)) continue;
    const chunk = new Float32Array(960);
    for (let i = 0; i < 480; i++) chunk[i * 2] = chunk[i * 2 + 1] = 0.5 * Math.sin((k * 480 + i) * (w ? 0.05 : 0.03));
    all.push({ w, time: k * 10000 * clock[w] + ((k * 7) % 5) * 150, chunk, comes: k * 10 + late(w, k), k });
  }
  all.sort((a, b) => a.comes - b.comes || a.k - b.k);
  let ticked = 0;
  for (const c of all) { for (; ticked < c.comes; ticked += 100) mix.tick(); mix.push(c.w, c.time, c.chunk); }
  return out;
}
const silentRun = (a) => { let run = 0, most = 0; for (const v of a) { run = Math.abs(v) < 1e-6 ? run + 1 : 0; most = Math.max(most, run); } return most; };
const roughest = (a) => a.reduce((n, v, i) => (i ? Math.max(n, Math.abs(v - a[i - 1])) : 0), 0);

test('desktop and microphone sound stay whole and in step when they come late', () => {
  const [pc, , mic] = mixed({ late: (w, k) => (k % 90 > 60 ? (90 - (k % 90)) * 10 : 0) });
  assert.ok(pc.length > 48000 * 3.9);
  for (const [a, step] of [[pc, 0.03], [mic, 0.05]]) {
    assert.ok(silentRun(a) < 5 && roughest(a) < 0.03, `${silentRun(a)} silent, ${roughest(a)} apart`);
    assert.ok(Math.abs(a[100000] - 0.5 * Math.sin(100000 * step)) < 0.01, 'every sample in its place');
  }
});
test('only sound that was never captured becomes silence, in its own place', () => {
  const [pc, , mic] = mixed({ lose: (w, k) => w === 0 && k >= 100 && k < 107 });
  assert.ok(Math.abs(silentRun(pc) - 7 * 480) < 60, `${silentRun(pc)}`);
  assert.ok(silentRun(mic) < 5);
  assert.ok(Math.abs(pc[150000] - 0.5 * Math.sin(150000 * 0.03)) < 0.03, 'and after it the sound is where it belongs');
});
test('a microphone that stops does not hold up the desktop sound', () => {
  const [pc, , mic] = mixed({ lose: (w, k) => w === 1 && k >= 100 && k < 250 });
  assert.ok(silentRun(pc) < 5 && pc.length > 48000 * 3.9);
  assert.ok(Math.abs(silentRun(mic) - 150 * 480) < 1100, `${silentRun(mic)}`);
});
test('clocks that run apart are followed without a gap', () => {
  const [pc, , mic] = mixed({ seconds: 100, clock: [1.0005, 0.9995] });
  for (const a of [pc, mic]) assert.ok(silentRun(a.slice(0, -1000)) < 5 && roughest(a) < 0.04);
  assert.ok(Math.abs(pc.length / 48 - 100000) < 120, `${pc.length / 48}`);
});
test('other sample rates and surround become 48 kHz stereo', () => {
  for (const rate of [44100, 96000]) {
    const go = sm.resampler(rate), out = [];
    for (let k = 0; k < 100; k++) { const n = rate / 100, x = Float32Array.from({ length: n * 2 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 1000 * (k * n + (i >> 1))) / rate)); out.push(...go(x)); }
    const l = out.filter((_, i) => i % 2 === 0), w = 2 * Math.cos((2 * Math.PI * 1000) / 48000);
    assert.ok(Math.abs(l.length - 48000) < 60, `${l.length}`);
    for (let i = 100; i < l.length - 1; i++) assert.ok(Math.abs(w * l[i] - l[i - 1] - l[i + 1]) < 0.003, `${rate} at ${i}`);
  }
  assert.deepEqual([...sm.toStereo([Float32Array.of(0.5), Float32Array.of(0.25)])], [0.5, 0.25]);
  assert.deepEqual([...sm.toStereo([Float32Array.of(0.5)])], [0.5, 0.5]);
});

test('a cut can go through one part and leave the others whole', () => {
  let n = 10;
  const o = { tracksOf: () => ['pc', 'mic'], newId: () => ++n }, one = [g.newClip(1, 'a.mp4', 10)], pieces = (c) => ['video', 'pc', 'mic'].map((p) => tl.runs(c, p).length);
  const cut = (c, at, parts) => tl.tidy(tl.cutAt(c, at, parts, o.newId).clips, o);
  const v = cut(one, 4, ['video']);
  assert.deepEqual(pieces(v), [2, 1, 1]);
  assert.deepEqual(tl.cutsOf(v), [0, 4, 10]);
  assert.deepEqual(pieces(cut(v, 7, ['pc'])), [2, 2, 1]);
  assert.deepEqual(pieces(cut(v, 4, ['pc', 'mic'])), [2, 2, 2]); // the same place, now for the sound
  assert.deepEqual(pieces(cut(one, 4, ['video', 'pc', 'mic'])), [2, 2, 2]);
  assert.equal(tl.cutAt(v, 4, ['video'], o.newId), null); // it is cut there already
  assert.equal(tl.cutAt(one, 0.02, ['video'], o.newId), null);
  // Deleting the second picture leaves the sound in one piece, and the first picture can be pulled back over the hole.
  const second = v[tl.runs(v, 'video')[1].from].id, gone = tl.lift(v, new Map([[second, ['video']]]), o);
  assert.deepEqual(pieces(gone), [1, 1, 1]);
  const back = tl.tidy(tl.trimPart(gone, 'video', gone[0].id, 'end', 6, { duration: 10, ...o }).clips, o);
  assert.deepEqual([pieces(back), back.length], [[1, 1, 1], 1]);
  // The fades stay at the ends of the sound.
  const faded = structuredClone(one); Object.assign(faded[0].audio.pc, { fadeIn: 1, fadeOut: 2 });
  const f = cut(faded, 4, ['video']);
  assert.deepEqual([f[0].audio.pc.fadeIn, f[0].audio.pc.fadeOut, f[1].audio.pc.fadeIn, f[1].audio.pc.fadeOut], [1, 0, 0, 2]);
});

test('every cut piece has a colour of its own that it keeps', () => {
  let n = 10;
  const o = { tracksOf: () => ['pc'], newId: () => ++n }, cut = (c, at, parts) => tl.tinted(tl.tidy(tl.cutAt(c, at, parts, o.newId).clips, o)).map((x) => x);
  const one = tl.tinted([g.newClip(1, 'a.mp4', 10)]), two = cut(one, 4, ['video', 'pc']), three = cut(two, 7, ['video']);
  assert.equal(one[0].tint, two[0].tint);
  assert.equal(new Set(three.map((c) => c.tint)).size, 3);
  assert.deepEqual(tl.tinted(three.toReversed()).map((c) => c.tint), three.map((c) => c.tint).toReversed());
  const soft = tl.tinted(tl.trimPart(one, 'pc', 1, 'end', -3, { duration: 10, ...o }).clips);
  assert.deepEqual(soft.map((c) => c.tint), [0, 0]); // nobody cut here
  const list = [{}, {}, { tint: 1 }];
  tl.tintLayers(list, [0]);
  assert.equal(new Set(list.map((x) => x.tint)).size, 3);
});

test('still images and video blurs carry over and build valid FFmpeg export graphs', () => {
  const src = { srcW: 1920, srcH: 1080 }, a = g.frameOnSource({ ...src, crop: g.FULL }), b = g.frameOnSource({ ...src, crop: g.cropForRatio(1, 1920, 1080), ratio: 1 });
  const moved = g.carryOver({ texts: [], layers: [], paints: [], blurs: [{ id: 1, at: 0, len: 3, x: 0.4, y: 0.4, w: 0.2, h: 0.2, size: 2, scale: 1, angle: 0 }] }, a, b);
  near(moved.blurs[0].w * b.w, 0.2 * 1920);
  near(moved.blurs[0].h * b.h, 0.2 * 1080);

  const bSmall = g.blurBox({ x: 0.2, y: 0.2, w: 0.3, h: 0.3, size: 2, scale: 1, angle: 0 }, 640, 360);
  const bFull = g.blurBox({ x: 0.2, y: 0.2, w: 0.3, h: 0.3, size: 2, scale: 1, angle: 0 }, 1920, 1080);
  assert.deepEqual([bSmall.sw, bSmall.sh], [bFull.sw, bFull.sh], 'blur cell counts match across preview and export sizes');

  const vidInfo = { width: 1280, height: 720, duration: 5, matrix: 'bt709', tracks: [], mono: [] };
  const imgInfo = { width: 1600, height: 900, duration: 5, still: true, matrix: 'bt709', tracks: [], mono: [] };
  const args = exportArgs({
    clips: [
      { file: 'v.mp4', info: vidInfo, start: 0, end: 3, crop: g.FULL, audio: { pc: g.SOUND, mic: g.SOUND } },
      { file: 'pic.png', info: imgInfo, start: 0, end: 4, crop: g.FULL, audio: { pc: g.SOUND, mic: g.SOUND } },
    ],
    layers: [{ file: 'logo.png', info: imgInfo, start: 0, end: 2, at: 1, x: 0.1, y: 0.1, w: 0.2, audio: g.SOUND }],
    blurs: [
      { at: 0.5, len: 2, x: 0.2, y: 0.2, w: 0.3, h: 0.2, size: 3, scale: 1, angle: 0 },
      { at: 1, len: 2, x: 0.5, y: 0.5, w: 0.2, h: 0.2, size: 2, scale: 1, angle: 25 },
    ],
    edit: { ratio: 'free', fit: false, sound: { pc: true, mic: true }, volume: { pc: 1, mic: 1 } },
    output: { format: 'mp4', fps: 30 }, encoder: 'libx264', out: 'out.mp4',
  });
  const fc = args[args.indexOf('-filter_complex') + 1];
  assert.match(fc, /loop=loop=-1:size=1:start=0.*trim=duration=4\.0000/);
  assert.match(fc, /format=yuva420p,setsar=1,loop=loop=-1:size=1:start=0/);
  assert.match(fc, /enable='between\(t,0\.5000,2\.5000\)'/);
  assert.match(fc, /rotate=.*enable='between\(t,1\.0000,3\.0000\)'/);
});
