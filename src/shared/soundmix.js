// Puts captured desktop and microphone sound side by side. Every chunk says when it was captured, so sound that comes late still
// lands in its own place, and silence stands only where something was truly never captured.
const RATE = 48000, BLOCK = 1024, JUMP = 240; // 5 ms: less is only an unsteady clock

/** Changes the sample rate of a stream of stereo pairs, chunk after chunk, with a windowed sinc filter. */
export function resampler(from, to = RATE) {
  if (from === to) return (x) => x;
  const cut = Math.min(1, to / from), half = Math.ceil(16 / cut), step = from / to, PHASES = 256;
  const table = Array.from({ length: PHASES + 1 }, (_, p) => {
    const taps = Float32Array.from({ length: half * 2 }, (_, i) => {
      const x = i - half + 1 - p / PHASES, a = Math.PI * x * cut;
      return (x === 0 ? 1 : Math.sin(a) / a) * cut * (0.5 + 0.5 * Math.cos((Math.PI * x) / (half + 1)));
    });
    const sum = taps.reduce((n, v) => n + v, 0);
    return taps.map((v) => v / sum);
  });
  let kept = new Float32Array((half - 1) * 2), at = half - 1; // `at` is where the next sample is taken, in frames of `kept`
  return (chunk) => {
    const all = new Float32Array(kept.length + chunk.length), out = [];
    all.set(kept);
    all.set(chunk, kept.length);
    const frames = all.length / 2;
    for (; Math.floor(at) + half < frames; at += step) {
      const i = Math.floor(at), taps = table[Math.round((at - i) * PHASES)];
      let l = 0, r = 0;
      for (let k = 0, s = (i - half + 1) * 2; k < taps.length; k++, s += 2) { l += all[s] * taps[k]; r += all[s + 1] * taps[k]; }
      out.push(l, r);
    }
    const drop = Math.min(frames, Math.max(0, Math.floor(at) - half + 1));
    kept = all.slice(drop * 2);
    at -= drop;
    return Float32Array.from(out);
  };
}

/** Any number of channels as stereo pairs. Surround keeps its centre and its sides. */
export function toStereo(channels) {
  const n = channels[0].length, out = new Float32Array(n * 2), [l, r = l, c, , ...rest] = channels;
  for (let i = 0; i < n; i++) {
    let a = l[i], b = r[i];
    if (channels.length >= 6) {
      a += 0.707 * c[i]; b += 0.707 * c[i];
      rest.forEach((x, k) => { if (k % 2) b += 0.707 * x[i]; else a += 0.707 * x[i]; });
      a *= 0.5; b *= 0.5;
    }
    out[i * 2] = a;
    out[i * 2 + 1] = b;
  }
  return out;
}

/** `chunk` one frame longer or shorter, by drawing a line between samples. */
function nudge(chunk, by) {
  const n = chunk.length / 2, m = n + by, out = new Float32Array(m * 2);
  for (let i = 0; i < m; i++) {
    const at = (i * (n - 1)) / (m - 1), a = Math.floor(at), b = Math.min(n - 1, a + 1);
    for (const c of [0, 1]) out[i * 2 + c] = chunk[a * 2 + c] + (chunk[b * 2 + c] - chunk[a * 2 + c]) * (at - a);
  }
  return out;
}

export class SoundMix {
  /** `emit` gets blocks of 4 interleaved channels: desktop left and right, microphone left and right. */
  constructor(emit) {
    this.emit = emit;
    this.lanes = [0, 1].map((base) => ({ base, live: false, parts: [], from: 0, end: 0, held: null, usual: 0, quiet: 0 }));
    this.at = null; // the first frame not sent yet
  }
  /** `time` is when the chunk was captured, in microseconds; `chunk` is stereo at 48 kHz. */
  push(which, time, chunk) {
    const lane = this.lanes[which], next = { place: Math.round((time * RATE) / 1e6), chunk };
    lane.quiet = 0;
    if (!chunk.length) return;
    this.at ??= next.place;
    if (!lane.live) {
      lane.live = true;
      lane.held = null;
      lane.parts = [];
      lane.from = lane.end = this.at;
      if (next.place > lane.end) this.add(lane, new Float32Array((next.place - lane.end) * 2));
      lane.usual = next.place - lane.end;
    }
    // One chunk is held back: a time that is off only once is the clock's fault, two in a row mean that sound is missing.
    if (lane.held) this.settle(lane, lane.held, next.place - lane.held.chunk.length / 2);
    lane.held = next;
    this.send();
  }
  settle(lane, { place, chunk }, nextPlace) {
    const off = place - lane.end, later = nextPlace - lane.end;
    const jump = Math.abs(off - lane.usual) < Math.abs(later - lane.usual) ? off - lane.usual : later - lane.usual;
    if (jump > JUMP && off - lane.usual > JUMP) this.add(lane, new Float32Array(Math.round(jump) * 2)); // this much was never captured
    else if (jump < -JUMP && off - lane.usual < -JUMP) chunk = chunk.subarray(Math.min(chunk.length, Math.round(-jump) * 2)); // silence already stands here
    else {
      lane.usual += (off - lane.usual) * 0.05;
      // A device's clock is never quite right. One frame in a chunk makes up for it, too little to hear.
      const by = Math.abs(lane.usual) > RATE / 100 && chunk.length > 200 ? Math.sign(lane.usual) : 0;
      if (by) { chunk = nudge(chunk, by); lane.usual -= by; }
    }
    this.add(lane, chunk);
  }
  add(lane, chunk) {
    if (!chunk.length) return;
    lane.parts.push(chunk);
    lane.end += chunk.length / 2;
  }
  /** Called now and then: a device that has stopped giving sound must not hold up the other. */
  tick() {
    for (const lane of this.lanes) if (lane.live && ++lane.quiet > 3) this.stop(this.lanes.indexOf(lane));
    this.send();
  }
  stop(which) {
    const lane = this.lanes[which];
    if (lane.held) this.add(lane, lane.held.chunk);
    lane.held = null;
    lane.live = false;
    this.send();
  }
  send() {
    for (;;) {
      const live = this.lanes.filter((l) => l.live);
      if (!live.length || Math.min(...live.map((l) => l.end)) < this.at + BLOCK) return;
      const out = new Float32Array(BLOCK * 4);
      for (const lane of this.lanes) {
        for (let n = 0; n < BLOCK && lane.parts.length;) {
          const [part] = lane.parts, take = Math.min(BLOCK - n, part.length / 2);
          for (let i = 0; i < take; i++) { out[(n + i) * 4 + lane.base * 2] = part[i * 2]; out[(n + i) * 4 + lane.base * 2 + 1] = part[i * 2 + 1]; }
          if (take * 2 === part.length) lane.parts.shift(); else lane.parts[0] = part.subarray(take * 2);
          n += take;
        }
      }
      this.at += BLOCK;
      this.emit(out);
    }
  }
}
