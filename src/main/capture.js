import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { FFMPEG, captureArgs } from './ffmpeg.js';

const RATE = 48; // samples per ms
const FRAME = 16; // 4 channels of float32
const DRIFT = 150 * RATE; // corrected at once
const OFFSET = 40 * RATE; // corrected when it lasts for about a second
const SETTLE = 48; // buffers in that second

/**
 * Keeps sound locked to the wall clock the video uses. Gaps are filled with silence and excess is
 * dropped, so a stalled or slightly fast sound device cannot slide out of sync over hours.
 */
export class AudioFeed {
  constructor(write, now = () => performance.now()) {
    this.write = write;
    this.now = now;
    this.t0 = null;
    this.sent = 0;
    this.skip = 0;
    this.sum = this.count = 0;
  }
  start() { this.t0 = this.now(); }
  due() { return Math.round((this.now() - this.t0) * RATE); }
  silence(frames) {
    this.write(Buffer.alloc(frames * FRAME));
    this.sent += frames;
  }
  push(buf) {
    if (this.t0 === null) return;
    const frames = Math.floor(buf.length / FRAME);
    const gap = this.due() - (this.sent + frames);
    if (gap < -DRIFT) return;
    if (gap > DRIFT) this.silence(gap);
    const cut = Math.min(this.skip, frames);
    this.skip -= cut;
    if (cut < frames) this.write(cut ? buf.subarray(cut * FRAME) : buf);
    this.sent += frames - cut;
    this.sum += this.due() - this.sent;
    if (++this.count < SETTLE) return;
    const offset = Math.round(this.sum / this.count);
    this.sum = this.count = 0;
    if (offset > OFFSET) this.silence(offset);
    else if (offset < -OFFSET) this.skip = -offset;
  }
  /** Called on a timer so the encoder never waits on a silent source. */
  tick() {
    if (this.t0 === null) return;
    const gap = this.due() - this.sent;
    if (gap > 2 * DRIFT) this.silence(gap - DRIFT);
  }
}

/** One running screen capture. Emits 'data' with MPEG-TS bytes and a single 'end' ({ error }). */
export class Capture extends EventEmitter {
  constructor(options) {
    super();
    this.tracks = options.tracks;
    this.stopping = false;
    this.done = new Promise((resolve) => { this.once('end', resolve); });
    const p = this.proc = spawn(FFMPEG, ['-hide_banner', '-nostats', ...captureArgs(options),
      '-flush_packets', '1', '-muxdelay', '0', '-muxpreload', '0', '-f', 'mpegts', 'pipe:1'], { windowsHide: true });
    p.stdin.on('error', () => {});
    this.feed = new AudioFeed((b) => { if (p.stdin.writable && p.stdin.writableLength < 8e6) p.stdin.write(b); });
    const timer = setInterval(() => this.feed.tick(), 100);
    let log = '', ended = false;
    p.stderr.on('data', (d) => {
      log = (log + d).slice(-4000);
      // The screen input is open and its clock is running: sound starts counting from here.
      if (this.feed.t0 === null && log.includes('Input #0')) this.feed.start();
    });
    p.stdout.on('data', (d) => {
      this.size ??= /Stream #0:0.* (\d+)x(\d+)/.exec(log)?.slice(1).map(Number);
      this.emit('data', d);
    });
    const end = (error) => {
      if (ended) return;
      ended = true;
      clearInterval(timer);
      this.emit('end', { error: this.stopping ? null : error });
    };
    p.on('error', (e) => end(e.message));
    p.on('close', () => end(log.trim().split('\n').at(-1) || 'Screen capture stopped'));
  }
  /** MPEG-TS has no trailer, so ending the process loses nothing already emitted. */
  stop() {
    this.stopping = true;
    this.proc.kill();
    return this.done;
  }
}

const PACKET = 188, VIDEO_PID = 0x100, PAT_PID = 0, PMT_PID = 0x1000;

/** In-memory rolling buffer of MPEG-TS, cut only at keyframes so a saved replay starts cleanly. */
export class ReplayBuffer {
  constructor(seconds, now = () => performance.now()) {
    this.ms = seconds * 1000;
    this.now = now;
    this.groups = []; // { at, part, chunks }
    this.part = 0;
    this.rest = Buffer.alloc(0);
    this.pat = this.pmt = null;
  }
  /** A new capture is about to feed this buffer; its footage is kept as a separate part. */
  nextPart() {
    this.part++;
    this.rest = Buffer.alloc(0);
  }
  push(data) {
    const buf = this.rest.length ? Buffer.concat([this.rest, data]) : data;
    const end = buf.length - (buf.length % PACKET);
    let from = 0;
    for (let i = 0; i < end; i += PACKET) {
      const pid = ((buf[i + 1] & 0x1f) << 8) | buf[i + 2];
      if (pid === PAT_PID) this.pat = Buffer.from(buf.subarray(i, i + PACKET));
      else if (pid === PMT_PID) this.pmt = Buffer.from(buf.subarray(i, i + PACKET));
      else if (pid === VIDEO_PID && (buf[i + 1] & 0x40) && (buf[i + 3] & 0x20) && buf[i + 4] > 0 && (buf[i + 5] & 0x40)) {
        this.append(buf.subarray(from, i));
        from = i;
        this.groups.push({ at: this.now(), part: this.part, chunks: [] });
      }
    }
    this.append(buf.subarray(from, end));
    this.rest = Buffer.from(buf.subarray(end));
    const oldest = this.now() - this.ms;
    while (this.groups.length > 1 && this.groups[1].at <= oldest) this.groups.shift();
  }
  append(bytes) {
    if (bytes.length && this.groups.at(-1)?.part === this.part) this.groups.at(-1).chunks.push(bytes);
  }
  get seconds() { return this.groups.length ? (this.now() - this.groups[0].at) / 1000 : 0; }
  /** One list of Buffers per part, or null when there is nothing yet. */
  snapshot() {
    if (!this.groups.length || !this.pat || !this.pmt) return null;
    return [...Map.groupBy(this.groups, (g) => g.part).values()].map((groups) => [this.pat, this.pmt, ...groups.flatMap((g) => g.chunks)]);
  }
}
