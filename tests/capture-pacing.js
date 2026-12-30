// Run alone on Windows. Captures the desktop in memory, with synthetic audio only.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { Capture, ReplayBuffer } from '../src/main/capture.js';
import { pickCaptureEncoder } from '../src/main/ffmpeg.js';

const encoder = await pickCaptureEncoder(process.argv.includes('--compact'));
const capture = new Capture({ encoder, fps: 60, tracks: ['pc', 'mic'] });
const replay = new ReplayBuffer(10);
capture.on('data', (bytes) => replay.push(bytes));
const timer = setInterval(() => {
  const feed = capture.feed;
  if (feed.t0 === null) return;
  const elapsed = feed.due() / 48;
  // Hold samples for 300 ms, then deliver the whole backlog as a busy renderer would.
  if (elapsed > 1500 && elapsed % 1500 < 300) return;
  feed.push(Buffer.alloc(Math.max(0, feed.due() - feed.sent) * 16));
}, 20);
await wait(6000);
clearInterval(timer);
const { error } = await capture.stop();
assert.ifError(error);
const data = Buffer.concat(replay.snapshot().flat());
// Read the 90 kHz presentation timestamp at each video PES start (PID 0x100).
const times = [];
for (let i = 0; i < data.length; i += 188) {
  if ((data[i + 1] & 0x5f) !== 0x41 || data[i + 2] !== 0) continue;
  const p = i + 4 + (data[i + 3] & 32 ? 1 + data[i + 4] : 0) + 9;
  times.push(((data[p] & 14) * 2 ** 29 + data[p + 1] * 2 ** 22 + (data[p + 2] >> 1) * 32768
    + data[p + 3] * 128 + (data[p + 4] >> 1)) / 90);
}
// B-frames arrive in decode order. Check the order shown on screen.
times.sort((a, b) => a - b);
const gaps = times.slice(1).map((t, i) => t - times[i]);
const fps = 1000 * gaps.length / (times.at(-1) - times[0]);
console.log({ encoder, frames: times.length, fps, longestGapMs: Math.max(...gaps) });
assert.ok(times.at(-1) - times[0] > 4700, 'all three delays exercised');
assert.ok(Math.max(...gaps) < 100 && fps > 56, 'late audio stalled video');
