import test from 'node:test';
import { loudest, quietest } from '../src/main/sound.js';
import assert from 'node:assert/strict';
import * as g from '../src/shared/geometry.js';
import { ACTIONS, actionFor, comboOf, TAKEN } from '../src/shared/shortcuts.js';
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
  assert.ok(bytes / 16 <= 48000 + 150 * 48);
  now = 5000; f.tick(); assert.ok(bytes / 16 >= 48 * 4850);
});

test('audio feed settles a small lasting offset', () => {
  for (const start of [-110, 110]) {
    let now = 0, frames = 0;
    const f = new AudioFeed((b) => { frames += b.length / 16; }, () => now);
    f.start();
    now = 1000;
    f.push(Buffer.alloc((1000 + start) * 48 * 16));
    for (let i = 0; i < 300; i++) { now += 1024 / 48; f.push(Buffer.alloc(1024 * 16)); }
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
  assert.deepEqual([old.ratio, old.layers, old.texts, old.paint], ['1:1', [], [], null]);
  const range = (x) => x;
  assert.deepEqual(g.stack([{ at: 0, len: 2 }, { at: 1, len: 2 }, { at: 3, len: 1 }, { at: 0, len: 9 }], range), [0, 1, 0, 2]);
});

test('a new frame keeps shapes, sizes and places on the picture', () => {
  const src = { srcW: 1920, srcH: 1080 }, a = g.frameOnSource({ ...src, crop: g.FULL }), b = g.frameOnSource({ ...src, crop: g.cropForRatio(1, 1920, 1080), ratio: 1 });
  const on = { texts: [{ x: 0.5, y: 0.8, size: 0.1 }], layers: [{ x: 0.3, y: 0.3, w: 0.2 }], paint: { at: 0, strokes: [{ size: 0.01, points: [[0.4, 0.4], [0.6, 0.6]] }] } };
  const to = g.carryOver(on, a, b), back = g.carryOver(to, b, a);
  near((to.paint.strokes[0].points[1][0] - to.paint.strokes[0].points[0][0]) * b.w, 0.2 * 1920);
  near((to.paint.strokes[0].points[1][1] - to.paint.strokes[0].points[0][1]) * b.h, 0.2 * 1080);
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
