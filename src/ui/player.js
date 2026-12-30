import { mediaUrl } from './dom.js';

/** One video with its sound. Going through gain nodes allows more than 100% and smooth fades. */
export class Deck {
  constructor({ audio, out, cleaned, copied }, host, infos) {
    this.copied = copied;
    this.host = host;
    this.infos = infos;
    this.cleaned = cleaned;
    this.video = document.createElement('video');
    this.video.preload = 'auto';
    this.video.playsInline = true;
    this.img = document.createElement('img');
    this.img.className = 'still-media';
    this.img.alt = '';
    host?.prepend(this.video, this.img); // below the picture and its handles
    const gainOf = (el) => { const g = audio.createGain(); audio.createMediaElementSource(el).connect(g).connect(out); return g; };
    this.gain = gainOf(this.video);
    // Sound that does not come from the video element itself plays alongside it.
    this.sides = ['pc', 'mic'].map((track) => { const el = new Audio(); return { track, el, gain: gainOf(el), url: null }; });
    this.name = this.clip = null;
    this.isStill = false;
  }
  load(clip, time) {
    const still = !!this.infos.get(clip.name)?.still;
    if (still) {
      if (!this.isStill) { this.pause(); this.video.removeAttribute('src'); this.video.load(); }
      this.isStill = true;
      if (this.name !== clip.name) {
        this.name = clip.name;
        this.tracks = [];
        this.first = 'pc';
        this.img.src = mediaUrl('media', clip.name);
        this.img.decode().catch(() => {});
      }
      this.clip = clip;
      this.route();
      return;
    }
    if (this.isStill) { this.isStill = false; this.img.removeAttribute('src'); }
    if (this.name !== clip.name) {
      this.name = clip.name;
      this.video.src = mediaUrl(this.copied(clip.name) ? 'play' : 'media', clip.name);
      this.still = this.last = this.mute = 0;
      this.tracks = this.infos.get(clip.name).tracks;
      this.first = this.tracks[0] ?? 'pc';
    }
    this.clip = clip;
    if (time !== undefined && Math.abs(this.video.currentTime - time) > 0.001) this.video.currentTime = time;
    this.route();
    if (time !== undefined) for (const s of this.sides) if (s.url) s.el.currentTime = time;
  }
  /** Decides where each track is heard from: its cleaned copy, or the file. Browsers play only a file's first sound track, so a second one, the mic, plays apart. */
  route() {
    for (const s of this.sides) {
      const at = this.isStill ? -1 : this.tracks.indexOf(s.track), url = at < 0 ? null : this.cleaned(this.clip, s.track, at) ?? (at > 0 && s.track === 'mic' ? mediaUrl('mic', this.name) : null);
      if (url === s.url) continue;
      s.url = url;
      s.el.pause();
      if (url) { s.el.src = url; s.el.currentTime = this.video.currentTime; } else s.el.removeAttribute('src');
    }
  }
  /** Starts again from the file's playable copy, at the same moment. */
  reload() { if (this.isStill) return; this.name = null; this.load(this.clip, this.video.currentTime); }
  /** True when this PC does not play the file: an error, no picture, no sound, or no movement for 3 seconds. */
  stuck(playing, passed) {
    const { video } = this;
    if (!this.clip || this.isStill || !this.infos.get(this.name)?.width) return false;
    if (video.error || (this.host && video.readyState >= 1 && !video.videoWidth)) return true;
    const trying = playing && !video.ended && (!video.paused || video.seeking) && video.currentTime === this.last;
    this.still = trying ? this.still + passed : 0;
    // A sound track of which nothing is read in a second of playing. A copy is not asked again, as its sound may just start late.
    if (playing && video.currentTime > this.last && this.tracks.length && !video.webkitAudioDecodedByteCount && !this.copied(this.name)) this.mute += passed;
    this.last = video.currentTime;
    return this.still > 3000 || this.mute > 1000;
  }
  get media() { return this.isStill ? this.img : this.video; }
  get ready() { return this.clip && (this.isStill ? this.img.complete && this.img.naturalWidth > 0 : this.video.readyState >= 2); }
  get seeking() { return !this.isStill && this.video.seeking; }
  loudness(level) {
    if (!this.clip) return;
    if (this.isStill) { this.gain.gain.value = 0; for (const s of this.sides) s.gain.gain.value = 0; return; }
    this.route();
    this.gain.gain.value = this.sides.some((s) => s.track === this.first && s.url) ? 0 : level[this.first];
    for (const s of this.sides) s.gain.gain.value = s.url ? level[s.track] : 0;
  }
  /** `speed` is how many times as fast as normal. Voices keep their pitch. */
  play(speed = 1) {
    if (this.isStill) return;
    for (const m of [this.video, ...this.sides.map((s) => s.el)]) if (m.playbackRate !== speed) m.playbackRate = speed;
    if (this.video.paused) this.video.play().catch(() => {});
    for (const { el, url } of this.sides) {
      if (!url) continue;
      if (el.paused) el.play().catch(() => {});
      if (Math.abs(el.currentTime - this.video.currentTime) > 0.08 * speed) el.currentTime = this.video.currentTime;
    }
  }
  pause() { this.video.pause(); for (const s of this.sides) s.el.pause(); }
  free() {
    this.pause();
    for (const m of [this.video, ...this.sides.map((s) => s.el)]) { m.removeAttribute('src'); m.load(); }
    for (const g of [this.gain, ...this.sides.map((s) => s.gain)]) g.disconnect();
    this.img.removeAttribute('src');
    this.video.remove();
    this.img.remove();
  }
}

/** Two decks take turns, so the next clip is loaded when a cut arrives. */
export class Player {
  /** `cleaned(clip, track, index)` gives the address of a track's cleaned copy, or null to play it as it is.
   * `copied(name)` tells whether to play a file's converted copy. */
  constructor(stage, infos, cleaned, copied) {
    this.cleaned = cleaned;
    this.copied = copied;
    this.looked = 0;
    this.audio = new AudioContext();
    // Everything heard goes through here in stereo, so it can be measured.
    this.out = new GainNode(this.audio, { channelCount: 2, channelCountMode: 'explicit' });
    this.out.connect(this.audio.destination);
    const split = this.audio.createChannelSplitter(2);
    this.out.connect(split);
    this.ears = [0, 1].map((side) => { const a = new AnalyserNode(this.audio, { fftSize: 2048 }); split.connect(a, side); return a; });
    this.samples = new Float32Array(2048);
    this.stage = stage;
    this.infos = infos;
    this.decks = [0, 1].map(() => new Deck(this, stage, infos));
    this.layers = new Map();
  }
  get deck() { return this.decks[0]; }
  get next() { return this.decks[1]; }
  show(clip, time) {
    if (this.deck.name !== clip.name && this.next.name === clip.name) { this.pause(); this.swap(); }
    this.deck.load(clip, time);
    this.mark();
  }
  swap() { this.decks.reverse(); }
  mark() {
    this.decks.forEach((d, i) => {
      d.video.classList.toggle('front', i === 0 && !d.isStill);
      d.img.classList.toggle('front', i === 0 && d.isStill);
    });
  }
  pause() { for (const d of [...this.decks, ...this.layers.values()]) d.pause(); }
  /** Keeps every video and audio layer at the moment `t`, loading each a little before it is needed. */
  follow(layers, t, playing, speed = 1) {
    for (const [id, d] of this.layers) if (!layers.some((l) => l.id === id)) { d.free(); this.layers.delete(id); }
    for (const l of layers) {
      const at = t - l.at, active = at >= 0 && at < l.end - l.start;
      let d = this.layers.get(l.id);
      if (!d) {
        if (at < -1.5 || at > l.end - l.start) continue;
        this.layers.set(l.id, d = new Deck(this, l.w === undefined ? null : this.stage, this.infos)); // audio has no picture to show
      }
      if (this.infos.get(l.name)?.still) {
        if (d.clip?.id !== l.id) d.load(l);
        d.clip = l;
        continue;
      }
      const want = l.start + Math.min(Math.max(0, at), l.end - l.start - 0.02);
      const off = Math.abs(d.video.currentTime - want);
      if (d.clip?.id !== l.id || (!d.video.seeking && off > (active && playing ? 0.12 * speed : 0.02))) d.load(l, want);
      d.clip = l;
      if (active && playing) d.play(speed); else d.pause();
    }
  }
  /** The names of the files that turn out not to play here. */
  stuck(playing) {
    const now = performance.now(), passed = Math.min(100, now - this.looked); // a hidden window does not count as waiting
    this.looked = now;
    return new Set([...this.decks, ...this.layers.values()].filter((d) => d.stuck(playing, passed)).map((d) => d.name));
  }
  reload(name) { for (const d of [...this.decks, ...this.layers.values()]) if (d.name === name) d.reload(); }
  /** The highest sample of the left and right side in the last 40 ms or so. */
  peaks() {
    return this.ears.map((ear) => {
      ear.getFloatTimeDomainData(this.samples);
      return this.samples.reduce((top, v) => Math.max(top, Math.abs(v)), 0);
    });
  }
  destroy() { for (const d of [...this.decks, ...this.layers.values()]) d.free(); this.audio.close(); }
}
