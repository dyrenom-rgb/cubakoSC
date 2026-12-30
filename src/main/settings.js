import { app } from 'electron';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ACTIONS } from '../shared/shortcuts.js';

const APP_DIR = path.dirname(process.execPath);
/** The portable zip ships a "data" folder beside the program; everything then stays in that folder. */
export const PORTABLE_DATA = app.isPackaged && existsSync(path.join(APP_DIR, 'data')) ? path.join(APP_DIR, 'data') : null;
export const defaultFolder = () => (PORTABLE_DATA ? path.join(APP_DIR, 'Captures') : path.join(app.getPath('videos'), app.name));

const FILE = () => path.join(app.getPath('userData'), 'settings.json');
const DEFAULT_KEYS = { snip: 'Alt+Shift+S', screen: 'Alt+Shift+A', record: 'Alt+Shift+R', replay: 'Alt+Shift+X' };

const place = (v) => v && typeof v.show === 'boolean' && [v.x, v.y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1);
const ROWS = ['marker', 'text', 'paint', 'layer', 'video', 'pc', 'mic', 'audio'];
const EDITORS = ['image', 'video'];
const size = (v) => v === null || (Number.isFinite(v) && v > 0 && v < 2000);
const VALID = {
  replayOn: (v) => typeof v === 'boolean',
  replaySeconds: (v) => Number.isInteger(v) && v >= 5 && v <= 120,
  pcAudio: (v) => typeof v === 'boolean',
  mic: (v) => typeof v === 'boolean',
  fps: (v) => v === 30 || v === 60,
  replayLimit30: (v) => typeof v === 'boolean',
  compactCapture: (v) => typeof v === 'boolean',
  recordBadge: place,
  replayBadge: place,
  recordTarget: (v) => typeof v === 'string' && v.length > 0 && v.length < 64,
  theme: (v) => ['light', 'dark', 'system'].includes(v),
  startWithWindows: (v) => typeof v === 'boolean',
  exportTo: (v) => v === 'library' || v === 'ask' || (typeof v === 'string' && path.isAbsolute(v)),
  imageType: (v) => v === 'png' || v === 'jpg',
  guides: (v) => v && ['grid', 'safe', 'centre', 'snap'].every((k) => typeof v[k] === 'boolean'),
  gpuVideo: (v) => typeof v === 'boolean',
  ripple: (v) => typeof v === 'boolean',
  font: (v) => v === null || (typeof v === 'string' && /^[^"\\\p{Cc}]{1,100}$/u.test(v)),
  magnet: (v) => typeof v === 'boolean',
  pieceColors: (v) => typeof v === 'boolean',
  autosave: (v) => [0, 5, 10, 15, 30, 60].includes(v),
  saveShots: (v) => typeof v === 'boolean',
  dragMove: (v) => typeof v === 'boolean',
  swatches: (v) => Array.isArray(v) && v.length <= 12 && v.every((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/.test(c)),
  shortcuts: (v) => v && typeof v === 'object' && Object.entries(v).every(([k, c]) => Object.hasOwn(ACTIONS, k) && typeof c === 'string' && c.length < 40),
  shotFolder: (v) => v === null || (typeof v === 'string' && path.isAbsolute(v)),
  projectFolder: (v) => v === null || (typeof v === 'string' && path.isAbsolute(v)),
  layout: (v) => v && ['side', 'timeline', 'flat'].every((k) => size(v[k] ?? null))
    && Object.entries(v.dock ?? {}).every(([k, d]) => EDITORS.includes(k) && ['left', 'right', 'top', 'bottom', 'float'].includes(d))
    && Object.entries(v.float ?? {}).every(([k, f]) => EDITORS.includes(k) && f && ['x', 'y', 'w', 'h'].every((n) => Number.isFinite(f[n]) && Math.abs(f[n]) < 10000))
    && Object.entries(v.rows ?? {}).every(([k, n]) => ROWS.includes(k) && size(n)),
  folder: (v) => typeof v === 'string' && path.isAbsolute(v),
  keys: (v) => v && Object.keys(DEFAULT_KEYS).every((k) => typeof v[k] === 'string' && v[k]),
};

/**
 * Until 0.1.0 the app was called Screenit. On the first start under the new name, copy the settings and edits of that
 * time. The recordings stay where they are: the settings say in which folder. The old files are left alone.
 */
export function bringOver(old = path.join(app.getPath('appData'), 'Screenit'), videos = path.join(app.getPath('videos'), 'Screenit')) {
  if (existsSync(FILE()) || !existsSync(path.join(old, 'edits'))) return;
  try {
    cpSync(path.join(old, 'edits'), path.join(app.getPath('userData'), 'edits'), { recursive: true });
    const saved = existsSync(path.join(old, 'settings.json')) ? JSON.parse(readFileSync(path.join(old, 'settings.json'), 'utf8')) : {};
    // Windows still starts the old copy, not this one. Written last, because this file says that it is done.
    saveSettings({ folder: videos, ...saved, startWithWindows: false });
  } catch (e) { console.error('Could not bring over the old settings', e.message); }
}

export function loadSettings() {
  const settings = {
    replayOn: false,
    replaySeconds: 120,
    pcAudio: true,
    mic: false,
    fps: 60,
    replayLimit30: false,
    compactCapture: true,
    // Where each on-screen indicator sits: 0..1 across the main monitor.
    recordBadge: { show: true, x: 1, y: 0 },
    replayBadge: { show: true, x: 1, y: 0 },
    recordTarget: 'main', // 'main', 'all', 'window' or a screen id
    theme: 'light',
    startWithWindows: false,
    folder: defaultFolder(),
    shotFolder: null, // null: "Screenshots" inside the folder above
    projectFolder: null, // null: "Projects" inside it
    exportTo: 'library', // or 'ask', or a folder
    imageType: 'png', // what edited pictures are saved and dragged out as
    guides: { grid: false, safe: false, centre: false, snap: true },
    ripple: true, // trimming a picture closes the gap it leaves
    font: null, // the font picked last, for the next text
    magnet: true, // the playhead and what is dragged on the timeline catch on cuts
    pieceColors: true, // every cut piece has its own colour on the timeline
    autosave: 10, // minutes between the copies kept of an edit, 0 for none
    gpuVideo: true, // off: the processor plays videos, from the next start
    dragMove: false, // on: files dragged into a folder leave the library
    saveShots: true, // off: screenshots are only copied
    swatches: [], // the user's own colours
    shortcuts: {}, // only the keys that were changed
    layout: { side: null, flat: null, timeline: null, rows: {}, dock: {}, float: {} }, // sizes of the editors' panels and timeline rows, null for automatic, and where the tools panels are
    keys: { ...DEFAULT_KEYS },
  };
  try {
    const saved = JSON.parse(readFileSync(FILE(), 'utf8'));
    if (saved.pill === false) saved.recordBadge ??= { ...settings.recordBadge, show: false }; // before 0.8 there was only a timer
    // Keys of tools that no longer exist must not cost the user the others.
    if (saved.shortcuts) saved.shortcuts = Object.fromEntries(Object.entries(saved.shortcuts).filter(([k]) => Object.hasOwn(ACTIONS, k)));
    if (saved.keys) saved.keys = { ...DEFAULT_KEYS, ...saved.keys };
    if (PORTABLE_DATA) for (const k of ['folder', 'shotFolder', 'projectFolder']) if (typeof saved[k] === 'string') saved[k] = path.resolve(APP_DIR, saved[k]);
    for (const k of Object.keys(settings)) if (k in saved && VALID[k](saved[k])) settings[k] = saved[k];
  } catch { /* first run, or an unreadable file: defaults */ }
  return settings;
}

export function checkSetting(key, value) {
  if (!Object.hasOwn(VALID, key) || !VALID[key](value)) throw new Error('That setting is not valid.');
}

export function saveSettings(settings) {
  mkdirSync(path.dirname(FILE()), { recursive: true });
  // A folder inside the portable app is stored relative to it, so a new drive letter does not matter.
  if (PORTABLE_DATA) {
    for (const k of ['folder', 'shotFolder', 'projectFolder']) {
      const inside = settings[k] && path.relative(APP_DIR, settings[k]);
      if (inside && !inside.startsWith('..') && !path.isAbsolute(inside)) settings = { ...settings, [k]: inside };
    }
  }
  writeFileSync(`${FILE()}.tmp`, JSON.stringify(settings, null, 2));
  renameSync(`${FILE()}.tmp`, FILE());
}
