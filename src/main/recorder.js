import { app, BrowserWindow, session } from 'electron';
import { EventEmitter } from 'node:events';
import { createWriteStream, mkdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Capture, ReplayBuffer } from './capture.js';
import { pickCaptureEncoder, remux } from './ffmpeg.js';
import { windowExists } from './screenshot.js';
import { listScreens } from './screens.js';

const layout = (screens) => screens.map((s) => [s.x, s.y, s.w, s.h].join()).join(' ');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Owns the two independent captures: the rolling replay buffer and a manual recording.
 * They can run together. Emits 'change', and 'problem' with a message for the user.
 */
export class Recorder extends EventEmitter {
  constructor({ settings, library, preload }) {
    super();
    this.settings = settings;
    this.library = library;
    this.preload = preload;
    this.replay = null; // a session, see open()
    this.recording = null; // likewise
    this.busy = false;
    this.audio = null;
    this.syncing = Promise.resolve();
    this.temp = path.join(app.getPath('userData'), 'unfinished');
    mkdirSync(this.temp, { recursive: true });
    // Only the sound is wanted. Handing over the hidden page itself as the "video" avoids using up
    // one of the four screen-capture connections Windows allows across all programs.
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => callback({ video: request.frame, audio: 'loopback' }));
  }

  get tracks() {
    return [this.settings.pcAudio && 'pc', this.settings.mic && 'mic'].filter(Boolean);
  }
  get status() {
    return {
      replay: { on: this.settings.replayOn, running: !!this.replay && !this.replay.waiting },
      recording: this.recording && { startedAt: this.recording.startedAt, waiting: this.recording.waiting },
    };
  }

  // ---- sound: a hidden page captures PC audio and the mic, and streams samples here ----

  async startAudio(tracks) {
    if (this.audio || !tracks.length) return;
    const win = new BrowserWindow({ show: false, webPreferences: { preload: this.preload, spellcheck: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
    this.audio = win;
    await win.loadURL('cubakosc://app/ui/audio.html');
    // The second argument grants the user gesture that screen-audio capture requires.
    const failed = await Promise.race([
      win.webContents.executeJavaScript(`startAudio(${JSON.stringify(tracks)})`, true).catch((e) => [String(e)]),
      wait(4000).then(() => ['timed out']),
    ]);
    if (failed.length) this.emit('problem', `Some sound could not be captured (${failed.join(', ')}).`);
  }
  stopAudioIfIdle() {
    if (this.replay || this.recording || this.busy) return;
    this.audio?.destroy();
    this.audio = null;
  }
  onSamples(sender, data) {
    if (sender !== this.audio?.webContents) return;
    const buf = Buffer.from(data);
    this.replay?.capture?.feed.push(buf);
    this.recording?.capture?.feed.push(buf);
  }

  // ---- keeping a capture alive ----

  /**
   * Windows ends a screen capture on display changes, lock screens, admin prompts and some
   * fullscreen switches. A session reconnects and keeps feeding the same stream until stopped.
   */
  async open(session) {
    // Reconnected pieces must use the same codec for lossless concatenation.
    const encoder = session.encoder ??= await pickCaptureEncoder(session.compact);
    await this.startAudio(session.tracks);
    if (session.stopped) return;
    session.onStart();
    const capture = session.capture = new Capture({ encoder, fps: session.fps, window: session.window, screens: session.screens, tracks: session.tracks });
    let flowing = false;
    capture.on('data', (d) => {
      if (session.stopped && !capture.stopping) return;
      if (!flowing) {
        flowing = true;
        session.hasData = true;
        session.waiting = false;
        session.delay = 250;
        session.tries = 0;
        if (session.window && capture.size) session.window.size ??= { w: capture.size[0], h: capture.size[1] };
        this.emit('change');
      }
      session.onData(d);
    });
    capture.on('end', ({ error }) => {
      if (session.stopped) return;
      // A particular window or monitor may be outside the HEVC encoder's limits.
      if (!session.hasData && encoder === 'hevc_nvenc') session.encoder = 'h264_nvenc';
      if (session.window && !windowExists(session.window.hwnd)) return; // the watcher in startRecording files it
      if (session.window && ++session.tries > 4) return this.emit('interrupted', 'Windows stopped sharing that window');
      console.warn('Screen capture ended, reconnecting:', error);
      session.waiting = true;
      this.emit('change');
      session.timer = setTimeout(() => {
        if (!session.window) {
          const now = session.choose();
          if (layout(now) !== layout(session.screens)) session.onResized();
          session.screens = now;
        }
        if (!session.stopped) this.open(session).catch((e) => this.emit('problem', e.message));
      }, session.delay);
      session.delay = Math.min(session.delay * 2, 3000);
    });
  }
  /** `choose` picks the screens to capture; it is asked again after a reconnect, when they may have changed. */
  session(options) {
    const choose = options.choose ?? (() => listScreens().filter((s) => s.main));
    return { choose, screens: choose(), tracks: this.tracks, fps: this.settings.fps, compact: this.settings.compactCapture,
      window: null, tries: 0, delay: 250, waiting: true, stopped: false, ...options };
  }
  async close(session) {
    session.stopped = true;
    clearTimeout(session.timer);
    clearInterval(session.watcher);
    await session.capture?.stop();
  }

  // ---- instant replay ----

  /** Brings the replay buffer in line with the settings. Calls queue, so fast toggling is safe. */
  syncReplay({ restart = false } = {}) {
    this.syncing = this.syncing.then(async () => {
      if (this.replay && (restart || !this.settings.replayOn)) {
        const old = this.replay;
        this.replay = null;
        await this.close(old);
      }
      if (this.settings.replayOn && !this.replay) {
        const mine = this.replay = this.session({
          fps: this.settings.replayLimit30 ? 30 : this.settings.fps,
          onStart: () => mine.buffer.nextPart(),
          onData: (d) => mine.buffer.push(d),
          // Footage of two sizes cannot share a file, so start over at the new size.
          onResized: () => { mine.buffer = new ReplayBuffer(this.settings.replaySeconds); },
        });
        mine.buffer = new ReplayBuffer(this.settings.replaySeconds);
        await this.open(mine);
      } else if (this.replay) {
        this.replay.buffer.ms = this.settings.replaySeconds * 1000;
      }
      this.stopAudioIfIdle();
      this.emit('change');
    }).catch((e) => this.emit('problem', `Instant replay could not start: ${e.message}`));
    return this.syncing;
  }

  async saveReplay() {
    if (!this.settings.replayOn) throw new Error('Instant replay is off. Turn it on first.');
    const data = this.replay?.buffer.snapshot();
    if (!data) throw new Error('Instant replay has only just started. Try again in a second.');
    const { tracks } = this.replay;
    return this.saving(() => this.library().create(this.library().newFile('Replay', '.mp4'), (tmp) => remux(data, tmp, tracks)));
  }

  // ---- manual recording ----

  /** The screens a full recording covers: one, all of them, or the main one if the chosen one is unplugged. */
  chosenScreens() {
    const all = listScreens(), want = this.settings.recordTarget;
    if (want === 'all') return all;
    const one = all.filter((s) => s.id === want);
    return one.length ? one : all.filter((s) => s.main);
  }

  /** Records the chosen screens, or one window when given its handle. */
  async startRecording(hwnd = null) {
    if (this.recording || this.busy) return;
    this.busy = true;
    try {
      if (hwnd && !windowExists(hwnd)) throw new Error('That window has been closed.');
      const { tracks } = this;
      const stamp = Date.now();
      const mine = this.session({
        window: hwnd && { hwnd, size: null }, choose: () => this.chosenScreens(), tracks, files: [], out: null,
        onStart: () => {
          mine.out?.end();
          const file = path.join(this.temp, `${stamp}.${tracks.join('-') || 'silent'}.${String(mine.files.length).padStart(4, '0')}.ts`);
          mine.files.push(file);
          mine.out = createWriteStream(file);
          mine.out.on('error', (e) => {
            if (mine.stopped) return;
            console.error(e);
            this.emit('interrupted', 'The disk could not keep up or is full');
          });
        },
        onData: (d) => mine.out.write(d),
        onResized: () => this.emit('interrupted', 'The screens changed'),
      });
      await this.open(mine);
      mine.startedAt = Date.now();
      this.recording = mine;
      // A program that crashes leaves its capture running on a frozen picture, so look for the window itself.
      if (hwnd) mine.watcher = setInterval(() => {
        if (windowExists(hwnd)) return;
        clearInterval(mine.watcher);
        this.emit('interrupted', 'The window was closed');
      }, 400);
    } finally {
      this.busy = false;
      this.stopAudioIfIdle();
    }
    this.emit('change');
  }

  /** Stops and files the recording. Returns the library name. */
  /** Runs a save that quitting must wait for. */
  saving(work) {
    this.saves ??= new Set();
    const done = work().finally(() => this.saves.delete(done));
    this.saves.add(done);
    return done;
  }

  stopRecording() { return this.saving(() => this.stopAndFile()); }
  async stopAndFile() {
    const rec = this.recording;
    if (!rec) return null;
    this.recording = null;
    this.emit('change');
    await this.close(rec);
    await new Promise((r) => { if (!rec.out || rec.out.destroyed) r(); else rec.out.end(r); });
    this.stopAudioIfIdle();
    const name = await this.finish(rec.files, rec.tracks, 'Recording');
    if (!name) throw new Error('Nothing was recorded, because Windows did not allow that capture.');
    return name;
  }

  /** Turns raw pieces into one library file. The pieces are deleted only once that has worked. */
  async finish(files, tracks, label) {
    const used = [];
    for (const f of files) if ((await fs.stat(f)).size) used.push(f);
    const lib = this.library();
    const name = used.length ? await lib.create(lib.newFile(label, '.mp4'), (tmp) => remux(used, tmp, tracks)) : null;
    for (const f of files) await fs.rm(f, { force: true });
    return name;
  }

  /** Recordings cut short by a crash or power loss are still playable: file them on the next start. */
  async recover() {
    const names = [];
    const pieces = (await fs.readdir(this.temp)).filter((f) => /^\d+\.[a-z-]+\.\d{4}\.ts$/.test(f)).sort();
    for (const [key, files] of Map.groupBy(pieces, (f) => f.slice(0, -8))) {
      const sound = key.split('.')[1];
      try {
        const name = await this.finish(files.map((f) => path.join(this.temp, f)), sound === 'silent' ? [] : sound.split('-'), 'Recovered recording');
        if (name) names.push(name);
      } catch (e) { console.error('Could not recover', key, e.message); }
    }
    return names;
  }

  async shutdown() {
    await Promise.allSettled(this.saves ?? []);
    if (this.replay) await this.close(this.replay);
    await this.stopRecording();
  }
}
