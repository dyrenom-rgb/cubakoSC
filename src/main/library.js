import { cleanArgs } from './sound.js';
import { app, shell } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { newClip, newEdit } from '../shared/geometry.js';
import { probe, run } from './ffmpeg.js';

const KINDS = { '.mp4': 'video', '.mov': 'video', '.webm': 'video', '.gif': 'image', '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.cubakosc': 'project', '.screenit': 'project',
  '.mp3': 'audio', '.wav': 'audio', '.m4a': 'audio', '.ogg': 'audio', '.opus': 'audio', '.flac': 'audio' };
const kindOf = (name) => KINDS[path.extname(name).toLowerCase()];
/** Everything in a timeline that plays a file. */
const pieces = (edit) => [...edit.clips, ...(edit.layers ?? []), ...(edit.audios ?? [])];
export const VIDEO_EXTENSIONS = ['mp4', 'mov', 'webm'], IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg'], AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'ogg', 'opus', 'flac'];
export const STILL_DURATION = 5;
/** Everything the library can hold. */
export const isMedia = (file) => !!kindOf(file);
const EDIT_FILE = (name) => path.join(app.getPath('userData'), 'edits', `${name}.json`);
const SOURCES = () => path.join(app.getPath('userData'), 'imported.json');
const VERSION = /^\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d( \(\d+\))?\.cubakosc$/, KEPT = 30;
/** A small picture of how an edited picture looks now, for its thumbnail. */
const LOOK_FILE = (name) => path.join(app.getPath('userData'), 'edits', `${name}.look.jpg`);

/** Does `work` for each name in turn. One that fails does not stop the rest. */
export async function eachOf(names, work) {
  const failed = [];
  for (const name of names) try { await work(name); } catch (e) { failed.push(`${name}: ${e.message}`); }
  return { done: names.length - failed.length, failed };
}

export class Library {
  /** `shots` is where screenshots go, `projects` where projects go. All show as one library, so a name is used only once across them. */
  constructor(dir, shots = path.join(dir, 'Screenshots'), projects = path.join(dir, 'Projects')) {
    this.dir = dir;
    this.shots = shots;
    this.projects = projects;
    this.imports = path.join(dir, 'Imported'); // what came from elsewhere, apart from what was captured here
    this.dirs = [...new Set([dir, shots, projects, this.imports].map((d) => path.resolve(d)))];
    this.cache = path.join(app.getPath('userData'), 'cache');
    this.pending = new Map();
    this.infos = new Map();
    this.slots = 3;
    this.queue = [];
    mkdirSync(dir, { recursive: true });
    mkdirSync(shots, { recursive: true });
    mkdirSync(projects, { recursive: true });
    mkdirSync(this.imports, { recursive: true });
    mkdirSync(this.cache, { recursive: true });
    mkdirSync(path.dirname(EDIT_FILE('x')), { recursive: true });
  }

  /** The only way a name from the UI becomes a path: plain file names of known types, inside the library. */
  file(name) {
    if (typeof name !== 'string' || path.basename(name) !== name || !kindOf(name) || /[<>:"/\\|?*\x00-\x1f]/.test(name)) {
      throw new Error('That is not a valid file name.');
    }
    return this.dirs.map((d) => path.join(d, name)).find((f) => existsSync(f)) ?? path.join(this.dir, name);
  }

  /** Where a timeline is kept: a project is its own file, a video's timeline sits in the app's data. */
  editFile(name) {
    const file = this.file(name);
    return kindOf(name) === 'project' ? file : EDIT_FILE(name);
  }

  newFile(label, ext, dir = this.dir) {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    const base = `${label} ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
    return this.unique(base, ext, dir);
  }
  unique(base, ext, dir = this.dir) {
    for (let i = 1; ; i++) {
      const name = `${base}${i > 1 ? ` (${i})` : ''}${ext}`;
      if (![...this.dirs, dir].some((d) => existsSync(path.join(d, name)))) return path.join(dir, name);
    }
  }

  /** Writes through a temporary name, so the library never shows a half-written file. */
  async create(file, write) {
    const tmp = `${file}.part`;
    try {
      await write(tmp);
      await fs.rename(tmp, file);
    } catch (e) {
      await fs.rm(tmp, { force: true });
      throw e;
    }
    return path.basename(file);
  }

  async list() {
    const sources = await this.sources();
    const names = new Set((await Promise.all(this.dirs.map((d) => fs.readdir(d).catch((e) => { if (d === this.dirs[0]) throw e; return []; })))).flat());
    const items = await Promise.all([...names].map(async (name) => {
      const kind = kindOf(name);
      const s = kind && await fs.stat(this.file(name)).catch(() => null);
      const look = kind === 'image' ? (await fs.stat(LOOK_FILE(name)).catch(() => null))?.mtimeMs : undefined;
      if (!s?.isFile()) return null;
      const imported = path.dirname(this.file(name)) === path.resolve(this.imports) || (kind === 'project' && Object.hasOwn(sources, name));
      return { name, kind, size: s.size, modified: s.mtimeMs, look, imported, source: imported ? sources[name] ?? null : undefined };
    }));
    return items.filter(Boolean).sort((a, b) => b.modified - a.modified);
  }

  async info(name) {
    const file = this.file(name);
    const key = `${name}|${(await fs.stat(file)).mtimeMs}`;
    if (!this.infos.has(key)) {
      const i = await probe(file);
      this.infos.set(key, kindOf(name) === 'image' ? { ...i, still: true, duration: i.duration || STILL_DURATION, tracks: [], mono: [] } : i);
    }
    return this.infos.get(key);
  }

  async rename(name, base) {
    const from = this.file(name);
    const next = `${String(base).trim().replace(/\.+$/, '')}${path.extname(name)}`;
    if (next === path.extname(name)) throw new Error('Type a name first.');
    if (next === name) return name;
    const to = path.join(path.dirname(from), path.basename(this.file(next)));
    if (existsSync(this.file(next)) && next.toLowerCase() !== name.toLowerCase()) throw new Error('Another file already has that name.');
    for (let tries = 0; ; tries++) {
      try { await fs.rename(from, to); break; } catch (e) { // a new file may be held for a moment while its preview is made
        if (!['EBUSY', 'EPERM'].includes(e.code) || tries > 19) throw e;
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    // Saved timelines refer to clips by name; keep them pointing at the renamed file.
    for (const { file, edit } of [...await this.edits(), ...await this.allVersions()]) {
      if (!pieces(edit).some((c) => c.name === name) && !edit.crops[name]) continue;
      for (const c of pieces(edit)) if (c.name === name) c.name = next;
      if (edit.crops[name]) { edit.crops[next] = edit.crops[name]; delete edit.crops[name]; }
      await fs.writeFile(file, JSON.stringify(edit));
    }
    for (const kept of [EDIT_FILE, LOOK_FILE, (n) => this.versionFolder(n)]) if (existsSync(kept(name))) await fs.rename(kept(name), kept(next));
    if (Object.hasOwn(await this.sources(), name)) await this.noteSource((all) => { all[next] = all[name]; delete all[name]; });
    return next;
  }

  async trash(name) {
    await shell.trashItem(this.file(name));
    for (const kept of [EDIT_FILE, LOOK_FILE]) await fs.rm(kept(name), { force: true });
    if (existsSync(this.versionFolder(name))) await shell.trashItem(this.versionFolder(name));
    if (Object.hasOwn(await this.sources(), name)) await this.noteSource((all) => { delete all[name]; });
  }
  /** Every kept copy of every edit. */
  async allVersions() {
    const root = path.join(this.projects, 'Autosaves'), files = (await fs.readdir(root, { recursive: true }).catch(() => [])).filter((f) => VERSION.test(path.basename(f)));
    const read = await Promise.all(files.map(async (f) => { const file = path.join(root, f); try { return { file, edit: JSON.parse(await fs.readFile(file, 'utf8')) }; } catch { return null; } }));
    return read.filter((e) => Array.isArray(e?.edit?.clips) && e.edit.crops);
  }

  /** One name for several files, numbered from the oldest. Numbers that are in use are skipped. */
  async renameAll(names, base) {
    const stem = String(base).trim();
    if (!stem) throw new Error('Type a name first.');
    const aged = (await Promise.all(names.map(async (name) => ({ name, at: (await fs.stat(this.file(name))).mtimeMs })))).sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
    let n = 0;
    return eachOf(aged.map((a) => a.name), (name) => {
      const taken = () => {
        const next = `${stem} ${n}${path.extname(name)}`;
        return next.toLowerCase() !== name.toLowerCase() && existsSync(this.file(next));
      };
      do n++; while (taken());
      return this.rename(name, `${stem} ${n}`);
    });
  }

  /** Moves a file to any folder. Nothing there is ever replaced, and the original goes only once the copy is complete. */
  async move(name, folder) {
    const from = this.file(name), { name: base, ext } = path.parse(name);
    if (path.dirname(path.resolve(from)).toLowerCase() === path.resolve(folder).toLowerCase()) return;
    let to = path.join(folder, name);
    for (let i = 2; existsSync(to); i++) to = path.join(folder, `${base} (${i})${ext}`);
    try { await fs.rename(from, to); } catch (e) {
      if (e.code !== 'EXDEV') throw e;
      await this.create(to, (tmp) => fs.copyFile(from, tmp)); // another drive
      await fs.rm(from);
    }
  }

  /** The timelines, other than those of `names` themselves, that play any of these files. */
  async usedIn(names) {
    return (await this.edits()).filter((e) => !names.includes(e.name) && pieces(e.edit).some((c) => !c.gap && names.includes(c.name))).map((e) => e.name);
  }

  /** Every saved timeline whose video or project still exists, newest first. */
  async edits() {
    const dir = path.dirname(EDIT_FILE('x'));
    const names = [...(await fs.readdir(dir)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)), ...new Set((await Promise.all(this.dirs.map((d) => fs.readdir(d).catch(() => [])))).flat().filter((f) => /\.(cubakosc|screenit)$/i.test(f)))];
    const found = await Promise.all(names.map(async (name) => {
      try {
        if (!existsSync(this.file(name))) return null;
        const file = this.editFile(name);
        return { name, file, modified: (await fs.stat(file)).mtimeMs, edit: JSON.parse(await fs.readFile(file, 'utf8')) };
      } catch { return null; }
    }));
    return found.filter((e) => Array.isArray(e?.edit?.clips)).sort((a, b) => b.modified - a.modified);
  }
  async loadEdit(name) {
    try { return JSON.parse(await fs.readFile(this.editFile(name), 'utf8')); } catch { return null; }
  }
  /** `look` is a JPEG of an edited picture, or null when it looks like the original again. */
  async saveEdit(name, edit, look) {
    const file = this.editFile(name);
    const write = async (to, data) => { await fs.writeFile(`${to}.part`, data); await fs.rename(`${to}.part`, to); };
    await write(file, JSON.stringify(edit));
    if (look) await write(LOOK_FILE(name), Buffer.from(look));
    else if (look === null) await fs.rm(LOOK_FILE(name), { force: true });
  }
  /** Keeps a timeline as a project file of its own, which later changes to the first one do not touch. */
  async saveProject(base, edit) {
    const name = String(base).trim().replace(/\.+$/, '');
    if (!name) throw new Error('Type a name first.');
    this.file(`${name}.cubakosc`); // refuses names that are not plain file names
    return this.create(this.unique(name, '.cubakosc', this.projects), (tmp) => fs.writeFile(tmp, JSON.stringify(edit)));
  }
  async newProject(names) {
    const clips = [];
    for (const name of names) clips.push(newClip(clips.length + 1, name, (await this.info(name)).duration));
    if (!clips.length) throw new Error('Choose at least one video or image.');
    return this.create(this.newFile('Project', '.cubakosc', this.projects), (tmp) => fs.writeFile(tmp, JSON.stringify(newEdit(clips))));
  }

  async import(source) {
    const { name, ext, dir } = path.parse(source);
    const made = await this.create(this.unique(name, ext.toLowerCase(), kindOf(source) === 'project' ? this.projects : this.imports), (tmp) => fs.copyFile(source, tmp));
    await this.noteSource((all) => { all[made] = dir; });
    return made;
  }
  /** The folder each imported file came from, by its name in the library. */
  async sources() {
    try { const all = JSON.parse(await fs.readFile(SOURCES(), 'utf8')); return all && typeof all === 'object' ? all : {}; } catch { return {}; }
  }
  /** One change at a time, so none is lost when several files come in together. */
  noteSource(change) {
    this.noting = (this.noting ?? Promise.resolve()).then(async () => {
      const all = await this.sources();
      change(all);
      await fs.writeFile(`${SOURCES()}.part`, JSON.stringify(all));
      await fs.rename(`${SOURCES()}.part`, SOURCES());
    }).catch((e) => console.error('Could not note where a file came from:', e.message));
    return this.noting;
  }

  // ---- copies of an edit, kept every few minutes ----

  versionFolder(name) { this.file(name); return path.join(this.projects, 'Autosaves', name); }
  async versions(name) {
    const dir = this.versionFolder(name), files = (await fs.readdir(dir).catch(() => [])).filter((f) => VERSION.test(f));
    return (await Promise.all(files.map(async (id) => ({ id, modified: (await fs.stat(path.join(dir, id))).mtimeMs })))).sort((a, b) => b.modified - a.modified || b.id.localeCompare(a.id));
  }
  /** Keeps the edit as it is now beside the earlier ones. The oldest go when there are more than KEPT. */
  async keepVersion(name, edit) {
    if (!Array.isArray(edit?.clips) || !edit.clips.length) throw new Error('There is nothing to keep yet.');
    const dir = this.versionFolder(name);
    await fs.mkdir(dir, { recursive: true });
    const d = new Date(), p = (n) => String(n).padStart(2, '0'), stem = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
    let file = path.join(dir, `${stem}.cubakosc`);
    for (let i = 2; existsSync(file); i++) file = path.join(dir, `${stem} (${i}).cubakosc`);
    await this.create(file, (tmp) => fs.writeFile(tmp, JSON.stringify(edit)));
    for (const old of (await this.versions(name)).slice(KEPT)) await fs.rm(path.join(dir, old.id), { force: true });
  }
  /** Puts an earlier copy back. How the edit is now is kept as a copy first. */
  async restoreVersion(name, id) {
    if (typeof id !== 'string' || !VERSION.test(id)) throw new Error('That copy is not valid.');
    const edit = JSON.parse(await fs.readFile(path.join(this.versionFolder(name), id), 'utf8')), now = await this.loadEdit(name);
    if (!Array.isArray(edit?.clips)) throw new Error('That copy could not be read.');
    if (now?.clips?.length) await this.keepVersion(name, now);
    await this.saveEdit(name, edit);
  }

  /** Small derived files (thumbnails, filmstrips, mic tracks), rebuilt whenever the original changes. */
  async derived(name, what, ext, args) {
    const file = this.file(name);
    const s = await fs.stat(file);
    const out = path.join(this.cache, `${createHash('sha1').update(`${file}|${s.mtimeMs}|${s.size}|${what}`).digest('hex')}${ext}`);
    if (existsSync(out)) return out;
    if (!this.pending.has(out)) {
      this.pending.set(out, (async () => {
        if (this.slots > 0) this.slots--; else await new Promise((r) => this.queue.push(r));
        try {
          const tmp = `${out}.tmp${ext}`;
          await run(['-y', ...await args(file), tmp]);
          await fs.rename(tmp, out);
          return out;
        } finally {
          const next = this.queue.shift();
          if (next) next(); else this.slots++;
          this.pending.delete(out);
        }
      })());
    }
    return this.pending.get(out);
  }
  async thumb(name) {
    if (/\.(cubakosc|screenit)$/i.test(name)) {
      const edit = await this.loadEdit(name), first = edit.clips.find((c) => !c.gap) ?? edit.clips[0];
      return this.thumb(first.name);
    }
    if (kindOf(name) === 'image' && existsSync(this.file(name)) && existsSync(LOOK_FILE(name))) return LOOK_FILE(name);
    if (kindOf(name) === 'audio') {
      return this.derived(name, 'thumb', '.jpg', (f) => ['-i', f, '-filter_complex', '[0:a:0]aformat=channel_layouts=mono,showwavespic=s=480x110:colors=0xe9efec:scale=sqrt[w];color=c=0x2b2b2b:s=480x270[b];[b][w]overlay=0:80,scale=out_range=full,format=yuvj420p', '-frames:v', '1', '-q:v', '4']);
    }
    return this.derived(name, 'thumb', '.jpg', (f) => ['-i', f, '-frames:v', '1', '-vf', "scale='min(480,iw)':-2:out_range=full,format=yuvj420p", '-q:v', '4']);
  }
  strip(name) {
    if (kindOf(name) === 'image') {
      return this.derived(name, 'strip', '.jpg', (f) => ['-i', f, '-frames:v', '1', '-vf', 'scale=120:68:force_original_aspect_ratio=increase,crop=120:68,scale=out_range=full,format=yuvj420p', '-q:v', '5']);
    }
    return this.derived(name, 'strip', '.jpg', async (f) => {
      const { duration } = await this.info(name);
      return ['-skip_frame', 'nokey', '-i', f, '-vf', `tpad=stop_mode=clone:stop_duration=${Math.ceil(duration) + 1},fps=${(20 / Math.max(0.5, duration)).toFixed(5)}:start_time=0,scale=120:68:force_original_aspect_ratio=increase,crop=120:68,tile=20x1,scale=out_range=full,format=yuvj420p`, '-frames:v', '1', '-q:v', '5'];
    });
  }
  /** A picture of one track's loudness, 'pc' or 'mic'. */
  wave(name, track) {
    return this.derived(name, `wave ${track}`, '.png', async (f) => {
      const index = (await this.info(name)).tracks.indexOf(track);
      if (index < 0) throw new Error('No such sound');
      return ['-i', f, '-filter_complex', `[0:a:${index}]aformat=channel_layouts=mono,showwavespic=s=2000x60:colors=0xe9efec:scale=sqrt`, '-frames:v', '1'];
    });
  }
  micTrack(name) {
    return this.derived(name, 'mic', '.m4a', async (f) => {
      const { tracks } = await this.info(name);
      return ['-i', f, '-map', `0:a:${tracks.indexOf('mic')}`, '-c', 'copy'];
    });
  }

  /** Sound track `index` without background noise and / or with a clearer voice. The original stays as it is. */
  cleaned(name, index, { clean, enhance }) {
    return this.derived(name, `clean 1 ${index} ${clean} ${enhance}`, '.flac', async (f) => {
      const { tracks, mono } = await this.info(name);
      if (!tracks[index]) throw new Error('No such sound');
      return cleanArgs(f, index, { clean, enhance, mono: mono[index] });
    });
  }

  /** A copy in the format that every PC plays, for files the preview cannot show. Made by the processor, so no graphics card can spoil it. */
  playable(name) {
    return this.derived(name, 'play 1', '.mp4', (f) => ['-i', f, '-map', '0:v:0', '-map', '0:a:0?', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p', '-c:v', 'libx264', '-preset', 'superfast', '-crf', '18', '-g', '30',
      '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart']);
  }

  async pruneCache() {
    const old = Date.now() - 30 * 864e5;
    for (const f of await fs.readdir(this.cache)) {
      const p = path.join(this.cache, f);
      const s = await fs.stat(p).catch(() => null);
      if (s && s.mtimeMs < old) await fs.rm(p, { force: true });
    }
  }
}
