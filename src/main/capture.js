import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { FFMPEG, captureArgs, muxArgs } from './ffmpeg.js';

const RATE = 48; // samples per ms
const FRAME = 16; // 4 channels of float32
const OFFSET = 40 * RATE; // smaller differences are left alone
const LOST = 250 * RATE; // more than this is sound that never came, or came twice
const STALL = 1000 * RATE; // how long to wait for late sound before the encoder gets silence instead
const WINDOW = 1000; // ms over which the smallest delay is looked at
const BEND = 0.01; // how much faster or slower sound may run while it catches up, too little to hear

/** `frames` of sound stretched or squeezed to `want` frames, by drawing a line between samples. */
function bend(buf, frames, want) {
  const from = new Float32Array(frames * 4), to = new Float32Array(want * 4);
  Buffer.from(from.buffer).set(buf.subarray(0, frames * FRAME));
  for (let i = 0; i < want; i++) {
    const at = want > 1 ? (i * (frames - 1)) / (want - 1) : 0, a = Math.floor(at), b = Math.min(frames - 1, a + 1);
    for (let c = 0; c < 4; c++) to[i * 4 + c] = from[a * 4 + c] + (from[b * 4 + c] - from[a * 4 + c]) * (at - a);
  }
  return Buffer.from(to.buffer);
}

/**
 * Keeps sound locked to the wall clock the video uses, so a slightly fast or slow sound device cannot slide out of sync
 * over hours. On a busy PC sound arrives late and then all at once. Nothing is missing then, so nothing may be put in:
 * only the smallest delay of the last second counts. What is left is made up by playing a touch faster or slower.
 */
export class AudioFeed {
  constructor(write, now = () => performance.now()) {
    this.write = write;
    this.now = now;
    this.t0 = null;
    this.sent = 0;
    this.owed = 0; // frames still to add (or, below zero, to take out) by bending
    this.least = Infinity;
    this.since = 0;
  }
  start() { this.t0 = this.since = this.now(); }
  due() { return Math.round((this.now() - this.t0) * RATE); }
  silence(frames) {
    this.write(Buffer.alloc(frames * FRAME));
    this.sent += frames;
  }
  push(buf) {
    if (this.t0 === null) return;
    const frames = Math.floor(buf.length / FRAME), behind = () => this.due() - this.sent;
    if (!frames || behind() - frames < -LOST) return; // silence already stands in for this
    if (!this.sent && behind() > frames) this.silence(behind() - frames); // the first sound begins where the video is
    const most = Math.floor(frames * BEND), change = Math.max(-most, Math.min(most, this.owed));
    this.write(change ? bend(buf, frames, frames + change) : buf);
    this.sent += frames + change;
    this.owed -= change;
    this.least = Math.min(this.least, behind());
    if (this.now() - this.since < WINDOW) return;
    if (this.least > LOST) { this.silence(this.least); this.owed = 0; } else this.owed = Math.abs(this.least) > OFFSET ? this.least : 0;
    this.least = Infinity;
    this.since = this.now();
  }
  /** Called on a timer so the encoder never waits on a silent source. */
  tick() {
    if (this.t0 === null) return;
    const gap = this.due() - this.sent;
    if (gap > STALL) this.silence(gap - STALL / 2);
  }
}

/** One running screen capture. Emits 'data' with MPEG-TS bytes and a single 'end' ({ error }). */
export class Capture extends EventEmitter {
  constructor(options) {
    super();
    this.tracks = options.tracks;
    this.stopping = false;
    this.done = new Promise((resolve) => { this.once('end', resolve); });
    const launch = (args, stdio) => spawn(FFMPEG, ['-hide_banner', '-nostats', ...args,
      '-flush_packets', '1', '-muxdelay', '0', '-muxpreload', '0', '-f', 'mpegts', 'pipe:1'], { windowsHide: true, stdio });
    const p = this.proc = launch(captureArgs(options), ['ignore', 'pipe', 'pipe']);
    // A single FFmpeg scheduler stops grabbing frames while it waits for late PCM.
    // Queue compressed video between processes, never full-resolution GPU surfaces.
    const out = this.mux = this.tracks.length ? launch(muxArgs(this.tracks), ['pipe', 'pipe', 'pipe', 'pipe']) : p;
    if (out !== p) {
      out.stdin.on('error', () => {});
      out.stdio[3].on('error', () => {});
      p.stdout.pipe(new PassThrough({ highWaterMark: 4 * 1024 * 1024 })).pipe(out.stdio[3]);
    }
    this.feed = new AudioFeed((b) => { if (out.stdin?.writable && out.stdin.writableLength < 8e6) out.stdin.write(b); });
    const timer = setInterval(() => this.feed.tick(), 100);
    let log = '', ended = false, drainTimeout;
    p.stderr.on('data', (d) => {
      log = (log + d).slice(-4000);
      if (this.tracks.length && this.feed.t0 === null && log.includes('Input #0')) this.feed.start();
    });
    if (out !== p) out.stderr.on('data', (d) => { log = (log + d).slice(-4000); });
    out.stdout.on('data', (d) => {
      if (ended) return;
      this.size ??= /Stream #0:0.*Video:.* (\d+)x(\d+)/.exec(log)?.slice(1).map(Number);
      this.emit('data', d);
    });
    const end = (error) => {
      if (ended) return;
      ended = true;
      clearInterval(timer);
      clearTimeout(drainTimeout);
      if (out !== p) { p.kill(); out.kill(); }
      this.emit('end', { error: this.stopping ? null : error });
    };
    if (out !== p) {
      p.on('error', (e) => end(e.message));
      p.on('close', () => {
        if (ended) return;
        // Let the muxer finish queued pictures and its last AAC packet on stop or reconnect.
        clearInterval(timer);
        out.stdin.end();
        drainTimeout = setTimeout(() => out.kill(), 1000);
      });
    }
    out.on('error', (e) => end(e.message));
    out.on('close', () => end(log.trim().split('\n').at(-1) || 'Screen capture stopped'));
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
