import { app, BrowserWindow, clipboard, ClipboardItem, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, protocol, screen, session, shell, Tray } from 'electron';
import { existsSync, mkdirSync, watch } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import koffi from 'koffi';
import { exportArgs, pickEncoder, run } from './ffmpeg.js';
import { AUDIO_EXTENSIONS, IMAGE_EXTENSIONS, isMedia, Library, VIDEO_EXTENSIONS, eachOf } from './library.js';
import { Recorder } from './recorder.js';
import { activeWindow, grabScreen } from './screenshot.js';
import { listScreens } from './screens.js';
import { createHandler } from './serve.js';
import { bringOver, checkSetting, defaultFolder, loadSettings, PORTABLE_DATA, saveSettings } from './settings.js';
import { has } from '../shared/timeline.js';
import { CLEAN, isCleaned, isSilent, indicatorSpots, joinScreens, NOTICE, spanOf, totalLength } from '../shared/geometry.js';

const dataFolder = process.env.CUBAKOSC_DATA ?? PORTABLE_DATA;
if (dataFolder) app.setPath('userData', dataFolder); else bringOver();
app.setAppUserModelId(`app.${app.name.toLowerCase()}`); // the same as appId in the build, or Windows shows it twice
if (!loadSettings().gpuVideo) app.commandLine.appendSwitch('disable-accelerated-video-decode'); // can only be chosen before the app starts
protocol.registerSchemesAsPrivileged([{ scheme: 'cubakosc', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const PRELOAD = path.join(import.meta.dirname, '../preload.cjs');
const ICON = path.join(import.meta.dirname, '../ui/icon.png');
const trayIcon = (file) => nativeImage.createFromPath(path.join(import.meta.dirname, '../ui', file)).resize({ width: 16, height: 16 });
const TRAY = trayIcon('icon.png'), TRAY_LIVE = trayIcon('icon-live.png');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const watchers = [];
let settings, library, recorder, tray, mainWin, overlayWin, arrangeWin, toastWin, toastTimer;
const badges = {}; // the indicator windows on screen now, by kind
let shot = null; // while the snip overlay is open: the frozen monitors, and the one it is on
let exporting = null; // AbortController
let lastExport = null; // the full path of the newest export, which may be outside the library

/** Where an export goes: the library, one folder, or wherever the user says now. Null when they cancel. */
async function exportFile(label, ext, dir, used = []) {
  const { exportTo } = settings;
  if (exportTo === 'library') return library.newFile(label, ext, dir);
  const own = path.basename(library.newFile(label, ext, dir));
  if (exportTo !== 'ask') {
    if (!existsSync(exportTo)) throw new Error('The folder chosen for exports is not available. Choose another under Save to.');
    return library.unique(own.slice(0, -ext.length), ext, exportTo);
  }
  const r = await dialog.showSaveDialog(mainWin, { defaultPath: path.join(lastExport ? path.dirname(lastExport) : dir, own), filters: [{ name: ext.slice(1).toUpperCase(), extensions: [ext.slice(1)] }] });
  if (r.canceled || !r.filePath) return null;
  const file = r.filePath.toLowerCase().endsWith(ext) ? r.filePath : r.filePath + ext;
  // Writing over a video that this timeline is made of would destroy the original.
  if (used.some((n) => path.resolve(library.file(n)).toLowerCase() === path.resolve(file).toLowerCase())) throw new Error('That file is part of this work. Choose another name, so the original is kept.');
  return file;
}
/** Brings in files and folders dropped on the window. A folder gives what is directly in it. What is from the library already stays as it is. */
async function takeIn(paths) {
  const files = [], names = [], failed = [], own = [...library.dirs, DRAGGED].map((d) => path.resolve(d).toLowerCase());
  const mine = (f) => { const dir = path.dirname(path.resolve(f)).toLowerCase(); return own.includes(dir) || dir.startsWith(own.at(-1) + path.sep); };
  for (const p of paths) {
    if (typeof p !== 'string' || !path.isAbsolute(p) || mine(p)) continue;
    const s = await fs.stat(p).catch(() => null);
    if (s?.isDirectory()) files.push(...(await fs.readdir(p, { withFileTypes: true })).filter((e) => e.isFile() && isMedia(e.name)).map((e) => path.join(p, e.name)));
    else if (s?.isFile() && isMedia(p)) files.push(p);
    else failed.push(path.basename(p));
  }
  for (const f of files) try { names.push(await library.import(f)); } catch (e) { console.error('Import failed:', e.message); failed.push(path.basename(f)); }
  return { names, failed };
}
let keyErrors = [];
let quitting = false;
let flushed = null;
/** Lets the open editor write its last change before the app goes. */
const flush = () => (mainWin && !mainWin.isDestroyed() ? Promise.race([new Promise((r) => { flushed = r; mainWin.webContents.send('flush'); }), wait(3000)]) : null);

/** Hands library files to Windows as a drag, so they can be dropped in any program. Others get a copy, unless the user chose to move. */
function dragOut(sender, names, picture) {
  const files = names.map((n) => library.file(n)).filter((f) => existsSync(f));
  if (!files.length) return;
  if (settings.dragMove) return moveOut(files);
  const icon = nativeImage.createFromDataURL(picture);
  sender.startDrag({ files, icon: icon.isEmpty() ? nativeImage.createFromPath(ICON) : icon });
}

/** An edited picture, written down so Windows can drag it as a file. The receiver may read it late, so it stays until the next start. */
const DRAGGED = path.join(app.getPath('userData'), 'dragged');
let held = null;
async function holdImage({ bytes, ext, from }) {
  const unused = held;
  held = null;
  if (unused) await fs.rm(path.dirname(unused), { recursive: true, force: true });
  await fs.mkdir(DRAGGED, { recursive: true });
  const file = path.join(await fs.mkdtemp(path.join(DRAGGED, 'x')), `${path.parse(library.file(from)).name} edited${ext === 'jpg' ? '.jpg' : '.png'}`);
  await fs.writeFile(file, Buffer.from(bytes));
  held = file;
}
function dragHeld(picture) {
  if (!held) return;
  const file = held;
  held = null;
  mainWin.webContents.startDrag({ file, icon: nativeImage.createFromDataURL(picture) });
  // The release happened in another program. Without word of it the button stays pressed.
  mainWin.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', x: 0, y: 0, clickCount: 1 });
}

const GetCurrentThreadId = koffi.load('kernel32.dll').func('uint32_t __stdcall GetCurrentThreadId()');
let moving = null;
function moveOut(files) {
  if (moving) return;
  moving = new Worker(new URL('./move-drag.js', import.meta.url), { workerData: { files, thread: GetCurrentThreadId() } });
  moving.on('message', (m) => complain(new Error(m)));
  moving.on('error', complain);
  moving.on('exit', () => { moving = null; });
}

// ---- windows ----

function page(file, options, host = 'app') {
  const win = new BrowserWindow({ show: false, icon: ICON, title: app.name, ...options, webPreferences: { preload: PRELOAD, spellcheck: false, additionalArguments: [`--app-name=${app.name}`] } });
  win.on('page-title-updated', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadURL(`cubakosc://${host}/ui/${file}`);
  return win;
}
/** Small always-on-top helpers. Content protection keeps them out of every recording. */
function floating(file, bounds, { clickThrough = false, ...options } = {}) {
  const win = page(file, { ...bounds, frame: false, thickFrame: false, transparent: true, resizable: false, movable: false, skipTaskbar: true, focusable: false, hasShadow: false, ...options });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setContentProtection(true);
  win.once('ready-to-show', () => {
    win.showInactive();
    // Only once shown: letting clicks through any earlier cancels the protection.
    if (clickThrough) win.setIgnoreMouseEvents(true, { forward: true });
  });
  return win;
}

/** The window frame's colours, matching --face, --body and --ink in style.css. */
const frame = () => (nativeTheme.shouldUseDarkColors
  ? { backgroundColor: '#1a1a1a', titleBarOverlay: { color: '#262626', symbolColor: '#ececea', height: 55 } }
  : { backgroundColor: '#e4e4e2', titleBarOverlay: { color: '#f3f3f1', symbolColor: '#161616', height: 55 } });
nativeTheme.on('updated', () => {
  mainWin?.setBackgroundColor(frame().backgroundColor);
  fitMain();
});

/** The interface needs 1200 x 680. On a smaller or strongly scaled screen it shrinks, so that every button stays in reach. */
const NEEDS = { w: 1200, h: 680 };
function fitMain() {
  if (!mainWin || mainWin.isDestroyed()) return;
  const { workArea: a } = screen.getDisplayMatching(mainWin.getBounds()), zoom = Math.min(1, a.width / NEEDS.w, a.height / NEEDS.h);
  const w = Math.floor(NEEDS.w * zoom), h = Math.floor(NEEDS.h * zoom), b = mainWin.getBounds();
  mainWin.setMinimumSize(w, h);
  if (!mainWin.isMaximized() && (b.width > a.width || b.height > a.height)) mainWin.setBounds({ x: a.x, y: a.y, width: Math.min(b.width, a.width), height: Math.min(b.height, a.height) });
  mainWin.webContents.setZoomFactor(zoom);
  mainWin.setTitleBarOverlay({ ...frame().titleBarOverlay, height: Math.round(frame().titleBarOverlay.height * zoom) });
}

function openMain(view) {
  if (!mainWin) {
    mainWin = page('index.html', {
      width: 1280, height: 820, titleBarStyle: 'hidden', ...frame(),
    }, 'main'); // zoom goes by address, so the helpers under "app" keep their size
    fitMain();
    mainWin.webContents.on('did-finish-load', fitMain);
    mainWin.on('moved', fitMain);
    mainWin.on('close', (e) => { if (!quitting) { e.preventDefault(); mainWin.hide(); } });
    mainWin.once('ready-to-show', () => mainWin.show());
    if (view) mainWin.webContents.once('did-finish-load', () => mainWin.webContents.send('open', view));
    return;
  }
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
  if (view) mainWin.webContents.send('open', view);
}

function toast(message, name = null, { detail = null, busy = false, at = null } = {}) {
  const { workArea: a } = screen.getPrimaryDisplay();
  const bounds = at ?? { x: a.x + a.width - NOTICE.w - 12, y: a.y + a.height - NOTICE.h - 12, width: NOTICE.w, height: NOTICE.h };
  let win = toastWin;
  if (win) win.setBounds(bounds); else {
    win = toastWin = floating('toast.html', bounds);
    win.webContents.once('did-finish-load', () => { win.ready = true; win.webContents.send('toast', win.content); });
    win.on('closed', () => { if (toastWin === win) toastWin = null; });
  }
  win.content = { message, name, detail, busy };
  if (win.ready) win.webContents.send('toast', win.content);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, busy ? 60000 : 5000);
}
const complain = (e) => { console.error(e); toast(e.message ?? String(e)); };

// ---- state shared with the UI ----

const state = () => ({ ...recorder.status, version: app.getVersion(), settings, shotFolder: library.shots, projectFolder: library.projects, keyErrors, screens: listScreens().map(({ id, label, main, w, h }) => ({ id, label, main, w, h })) });
function broadcast() {
  if (quitting) return; // the windows are closing
  mainWin?.webContents.send('state', state());
  const { recording } = recorder.status;
  tray?.setToolTip(recording ? `${app.name}: recording` : settings.replayOn ? `${app.name}: instant replay on` : app.name);
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: `Open ${app.name}`, click: () => openMain() },
    { type: 'separator' },
    { label: 'Snip an area', click: () => openOverlay() },
    { label: 'Screenshot this screen', click: () => setTimeout(instantScreenshot, 250) },
    { label: recording ? 'Stop recording' : 'Start recording', click: () => toggleRecording() },
    { label: 'Save replay', enabled: settings.replayOn, click: saveReplay },
    { label: 'Instant replay', type: 'checkbox', checked: settings.replayOn, click: () => setSetting('replayOn', !settings.replayOn).catch(complain) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
  tray?.setImage(recording ? TRAY_LIVE : TRAY);
  syncBadges();
}

// ---- on-screen indicators ----

/** The indicators to show now, and where they and the replay notice go on the main monitor. */
function indicators() {
  const { recording } = recorder.status, { recordBadge, replayBadge } = settings;
  const shown = { replay: settings.replayOn && replayBadge.show && replayBadge, record: recording && recordBadge.show && recordBadge };
  return { shown, spots: indicatorSpots({ ...shown, replayPlace: replayBadge }, screen.getPrimaryDisplay().workArea) };
}
function syncBadges() {
  if (quitting) return;
  const { recording, replay } = recorder.status, { shown, spots } = indicators();
  const info = { record: recording, replay: { waiting: !replay.running } };
  for (const kind of ['replay', 'record']) {
    if (!shown[kind] || arrangeWin) { badges[kind]?.destroy(); delete badges[kind]; continue; }
    // Windows allows no window smaller than about 136 x 39, so the sign sits in a clear one, against the side nearest its edge.
    const s = spots[kind], right = shown[kind].x >= 0.5, low = shown[kind].y >= 0.5;
    const bounds = { x: right ? s.x + s.width - 140 : s.x, y: low ? s.y + s.height - 40 : s.y, width: 140, height: 40 };
    let win = badges[kind];
    if (win) { win.setBounds(bounds); if (win.ready) win.webContents.send('hud', { ...info[kind], right, low }); } else {
      win = badges[kind] = floating(`hud.html?${kind}`, bounds, { clickThrough: true });
      win.webContents.once('did-finish-load', () => { win.ready = true; syncBadges(); });
      win.on('closed', () => { if (badges[kind] === win) delete badges[kind]; }); // Windows can close it too, not only the app
    }
  }
}
/** Lets the user drag the indicators about on the real screen. Settles when they are done. */
function arrange() {
  if (arrangeWin) return arrangeWin.focus();
  return new Promise((resolve) => {
    arrangeWin = page('arrange.html', { ...screen.getPrimaryDisplay().workArea, frame: false, thickFrame: false, transparent: true, resizable: false, movable: false, skipTaskbar: true, hasShadow: false });
    arrangeWin.setAlwaysOnTop(true, 'screen-saver');
    arrangeWin.once('ready-to-show', () => { arrangeWin.show(); arrangeWin.focus(); syncBadges(); });
    arrangeWin.on('closed', () => { arrangeWin = null; syncBadges(); resolve(); });
  });
}

function useFolder(dir, shots = settings.shotFolder, projects = settings.projectFolder) {
  // These two may be on a drive that is not plugged in; that must not take the videos with them.
  const usable = (d) => { try { if (d) mkdirSync(d, { recursive: true }); return d ?? undefined; } catch (e) { console.error('Folder not available:', e.message); return undefined; } };
  library = new Library(dir, usable(shots), usable(projects));
  watchers.splice(0).forEach((w) => w.close());
  let timer;
  for (const d of library.dirs) {
    const watcher = watch(d, () => {
      clearTimeout(timer);
      timer = setTimeout(() => mainWin?.webContents.send('library'), 150);
    });
    watcher.on('error', (e) => console.error('Folder watch stopped:', e.message));
    watchers.push(watcher);
  }
}

const ACTIONS = { snip: () => openOverlay(), screen: () => instantScreenshot(), record: () => toggleRecording(), replay: () => saveReplay() };
function registerKeys() {
  globalShortcut.unregisterAll();
  keyErrors = Object.keys(ACTIONS).filter((k) => {
    try { return !globalShortcut.register(settings.keys[k], ACTIONS[k]); } catch { return true; }
  });
}

async function setSetting(key, value) {
  checkSetting(key, value);
  const sound = key === 'pcAudio' || key === 'mic';
  if (recorder.recording && (sound || key === 'folder')) throw new Error('Stop the recording before changing this.');
  if (key === 'keys' && new Set(Object.values(value)).size < Object.keys(value).length) throw new Error('Each shortcut needs its own keys.');
  if (key === 'folder') useFolder(value);
  if (key === 'shotFolder') useFolder(library.dir, value);
  if (key === 'projectFolder') useFolder(library.dir, undefined, value);
  settings[key] = value;
  saveSettings(settings);
  if (key === 'keys') registerKeys();
  if (key === 'theme') nativeTheme.themeSource = value;
  if (key === 'startWithWindows') app.setLoginItemSettings({ openAtLogin: value, path: process.env.PORTABLE_EXECUTABLE_FILE ?? process.execPath, args: ['--hidden'] });
  if (sound && recorder.audio) { recorder.audio.destroy(); recorder.audio = null; }
  if (sound || key === 'compactCapture' || key === 'replayLimit30' || (key === 'fps' && !settings.replayLimit30)) await recorder.syncReplay({ restart: true });
  if (key === 'replayOn' || key === 'replaySeconds') await recorder.syncReplay();
  if (key === 'replayOn') toast(value ? 'Instant replay is on' : 'Instant replay is off', null, { detail: value ? `Keeping the last ${settings.replaySeconds} seconds` : null, at: indicators().spots.notice });
  broadcast();
}

// ---- capture actions ----

/** The snip window, loaded ahead of time and hidden between snips. */
function warmOverlay() {
  if (overlayWin) return overlayWin;
  const win = overlayWin = page('overlay.html', { ...screen.getPrimaryDisplay().bounds, frame: false, thickFrame: false, resizable: false, skipTaskbar: true, backgroundColor: '#000000' });
  win.loaded = new Promise((resolve) => { win.webContents.once('did-finish-load', resolve); });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.on('closed', () => { overlayWin = null; shot = null; });
  win.webContents.on('render-process-gone', () => win.destroy());
  return win;
}

/** The monitor the mouse is on. */
const screenInUse = () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint());

/** Present but clear while it draws; overlayReady reveals it. */
async function showOverlay(display, grab, rehearsal = false) {
  const win = warmOverlay();
  await win.loaded;
  if (rehearsal && shot) return;
  win.setOpacity(0);
  win.setIgnoreMouseEvents(rehearsal);
  win.setBounds(display.bounds);
  win.setBounds(display.bounds); // Windows resizes a window that lands on a monitor with another scale, so say it again
  win.showInactive();
  win.webContents.send('snip', { id: rehearsal ? 0 : display.id, screens: screen.getAllDisplays().length, ...grab });
}

/** Opens the frozen picture of one monitor. */
async function snipOn(display) {
  const s = shot, grab = await s.grabs[display.id];
  if (shot !== s) return;
  const drawing = s.drawing = {};
  s.here = display;
  // Never leave a broken overlay blocking the next snip.
  setTimeout(() => { if (shot === s && s.drawing === drawing) { overlayWin?.destroy(); toast('The snip screen did not open. Try again.'); } }, 5000);
  await showOverlay(display, grab);
}

async function openOverlay({ fromApp = false } = {}) {
  if (shot) return;
  shot = { grabs: {} };
  try {
    if (fromApp && mainWin?.isVisible()) {
      // Turning clear skips Windows' closing animation, so the window is out of the picture at once.
      const win = mainWin;
      win.setOpacity(0);
      await wait(60);
      win.hide();
      setTimeout(() => { if (!win.isDestroyed()) win.setOpacity(1); }, 300);
    }
    const here = screenInUse(), { grabs } = shot;
    grabs[here.id] = grabScreen(here);
    await snipOn(here);
    // The others are frozen while this one is being drawn, so they cost no waiting.
    for (const d of screen.getAllDisplays()) if (!grabs[d.id]) (grabs[d.id] = grabScreen(d)).catch(() => {});
  } catch (e) {
    shot = null;
    overlayWin?.hide();
    complain(e);
  }
}
function revealOverlay(id) {
  if (!shot) overlayWin?.hide(); // the rehearsal is over
  if (!shot?.here || id !== shot.here.id || !overlayWin) return;
  shot.drawing = null;
  overlayWin.setOpacity(1);
  overlayWin.focus();
  followMouse().catch(complain);
}
/** Takes the open snip along when the mouse goes to another monitor. */
async function followMouse() {
  if (!shot?.here || shot.drawing) return;
  const display = screenInUse();
  if (display.id !== shot.here.id && shot.grabs[display.id]) await snipOn(display);
}

const copyPng = (png) => clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);

/** Saves first, so trouble with the clipboard can never cost a screenshot. With saving switched off, a file is only kept if copying fails.
 * FFmpeg encodes, to keep recordings smooth. */
async function keepScreenshot(grab, px) {
  const x = px ?? { x: 0, y: 0, w: grab.width, h: grab.height };
  const encode = (tmp) => run(['-y', '-f', 'rawvideo', '-pixel_format', 'bgra', '-video_size', `${grab.width}x${grab.height}`, '-i', 'pipe:0',
    '-vf', `format=rgb24,crop=${x.w}:${x.h}:${x.x}:${x.y}:exact=1`, '-frames:v', '1', '-c:v', 'png', '-f', 'image2', '-update', '1', tmp], { input: [grab.bits] });
  const save = (dir) => library.create(library.newFile('Screenshot', '.png', dir), encode);
  if (!settings.saveShots) {
    const dir = await fs.mkdtemp(path.join(app.getPath('temp'), 'cubakosc-')), file = path.join(dir, 'shot.png');
    try {
      await encode(file);
      await copyPng(await fs.readFile(file));
      return toast('Screenshot copied', null, { detail: 'Not saved as a file' });
    } catch (e) {
      console.error('Copy failed:', e); // then it is saved after all, rather than lost
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }
  let name, where = '';
  try {
    await fs.mkdir(library.shots, { recursive: true });
    name = await save(library.shots);
  } catch (e) {
    console.error('Screenshots folder:', e.message);
    name = await save(library.dir);
    where = ' with your videos, because the screenshots folder is not available';
  }
  try {
    await copyPng(await fs.readFile(library.file(name)));
    toast(`Screenshot copied and saved${where}`, name);
  } catch (e) {
    console.error('Copy failed:', e);
    toast(`Screenshot saved${where}, but not copied`, name);
  }
}

async function instantScreenshot() {
  try { await keepScreenshot(await grabScreen(screenInUse())); } catch (e) { complain(e); }
}

/** `crop` is a part of the monitor the snip is on, 'all' for every monitor in one picture, or null to cancel. */
async function finishOverlay(crop) {
  if (!overlayWin || !shot?.here) return;
  const { grabs, here } = shot;
  shot = null;
  overlayWin.setOpacity(0);
  overlayWin.hide();
  if (!crop) return;
  if (crop === 'all') return keepScreenshot(joinScreens(await Promise.all(Object.values(grabs))));
  const grab = await grabs[here.id], { width, height } = grab;
  const x = Math.min(width - 1, Math.round(crop.x * width)), y = Math.min(height - 1, Math.round(crop.y * height));
  await keepScreenshot(grab, { x, y, w: Math.max(1, Math.min(width - x, Math.round(crop.w * width))), h: Math.max(1, Math.min(height - y, Math.round(crop.h * height))) });
}

/** Ordinary open windows, with small pictures to choose from. */
async function listWindows() {
  const own = BrowserWindow.getAllWindows().map((w) => w.getMediaSourceId().split(':')[1]);
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 320, height: 180 } });
  return sources.map((s) => ({ hwnd: s.id.split(':')[1], title: s.name, picture: s.thumbnail.toDataURL() })).filter((s) => s.title && !own.includes(s.hwnd));
}

/** Shortcut and tray: in window mode this records the window in use, or asks when that is this app itself. */
async function toggleRecording({ fromApp = false } = {}) {
  try {
    if (!recorder.recording && settings.recordTarget === 'window') {
      const hwnd = activeWindow();
      const own = BrowserWindow.getAllWindows().some((w) => w.getMediaSourceId().split(':')[1] === hwnd);
      if (fromApp || own || hwnd === '0') return openMain({ pick: true });
      return await recorder.startRecording(hwnd);
    }
    if (!recorder.recording) return await recorder.startRecording();
    const name = await recorder.stopRecording();
    if (name) toast('Recording saved', name);
  } catch (e) { complain(e); }
}
async function saveReplay() {
  const at = indicators().spots.notice, started = Date.now();
  if (settings.replayOn) toast('Saving replay', null, { busy: true, at });
  try {
    const name = await recorder.saveReplay();
    await wait(700 - (Date.now() - started)); // long enough to be read
    toast('Replay saved', name, { at });
  } catch (e) { complain(e); }
}

/** Numbers from the page, kept in range before they reach FFmpeg. */
const within = (v, lo, hi, normal) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : normal);
const cleanSound = (a, len) => ({ volume: within(a?.volume, 0, 2, 1), fadeIn: within(a?.fadeIn, 0, len, 0), fadeOut: within(a?.fadeOut, 0, len, 0), muted: !!a?.muted, clean: Object.hasOwn(CLEAN, a?.clean) ? a.clean : 'off', enhance: !!a?.enhance });
/** The cleaned copies of the tracks that will be heard, by track number. Made now if the editor has not yet. */
async function cleanedTracks(name, tracks, soundOf) {
  const made = {};
  for (const [k, t] of tracks.entries()) { const s = soundOf(t); if (s && !isSilent(s) && isCleaned(s)) made[k] = await library.cleaned(name, k, s); }
  return made;
}
async function cleanClip(c) {
  const info = await library.info(c.name);
  const start = info.still ? 0 : Math.max(0, Number(c.start));
  const end = info.still ? Math.min(3600, Math.max(0.05, Number(c.end) - Number(c.start))) : Math.min(info.duration, Number(c.end));
  if (!(end > start)) throw new Error(`"${c.name}" has an empty section.`);
  return { file: library.file(c.name), info, start, end };
}

/** `stills` are the texts and the paint, already drawn as transparent PNGs of the whole frame. */
async function exportVideo({ edit, output, stills = [] }) {
  if (exporting) throw new Error('Another export is still running.');
  if (!Array.isArray(edit?.clips) || !edit.clips.length) throw new Error('Add a clip to the timeline first.');
  const abort = exporting = new AbortController();
  let folder;
  try {
    const clips = [], layers = [], audios = [], drawn = [];
    for (const c of edit.clips) {
      const crop = edit.crops[c.name];
      if (![crop.x, crop.y, crop.w, crop.h].every(Number.isFinite)) throw new Error('The crop is not valid.');
      const clip = c.gap ? { file: library.file(c.name), info: await library.info(c.name), start: 0, end: within(c.end, 0.001, 1e6, 1) } : await cleanClip(c), len = clip.end - clip.start;
      // A part that was deleted from the timeline is black or silent.
      const part = (t) => ({ ...cleanSound(c.audio?.[t], len), ...(has(c, t) ? {} : { muted: true }) });
      clips.push({ ...clip, crop, hidden: !has(c, 'video'), audio: { pc: part('pc'), mic: part('mic') } });
    }
    for (const l of edit.layers ?? []) {
      const clip = await cleanClip(l);
      layers.push({ ...clip, at: within(l.at, 0, 1e6, 0), x: within(l.x, -4, 4, 0), y: within(l.y, -4, 4, 0), w: within(l.w, 0.02, 4, 0.3), audio: cleanSound(l.audio, clip.end - clip.start) });
    }
    for (const a of edit.audios ?? []) {
      const clip = await cleanClip(a);
      audios.push({ ...clip, only: ['pc', 'mic'].includes(a.only) ? a.only : null, at: within(a.at, 0, 1e6, 0), audio: cleanSound(a.audio, clip.end - clip.start) });
    }
    if (stills.length) folder = await fs.mkdtemp(path.join(app.getPath('temp'), 'cubakosc-'));
    for (const [i, s] of stills.entries()) {
      const file = path.join(folder, `${i}.png`);
      await fs.writeFile(file, s.bytes);
      drawn.push({ file, at: within(s.at, 0, 1e6, 0), len: within(s.len, 0.1, 1e6, 1) });
    }
    edit.volume = Object.fromEntries(['pc', 'mic'].map((t) => [t, within(edit.volume?.[t], 0, 2, 1)]));
    const gif = output.format === 'gif', ext = gif ? '.gif' : '.mp4';
    const file = await exportFile('Edit', ext, library.dir, [...clips, ...layers, ...audios].map((c) => path.basename(c.file)));
    if (!file) return null;
    if (!gif) {
      for (const [i, c] of clips.entries()) c.cleaned = await cleanedTracks(edit.clips[i].name, c.info.tracks, (t) => edit.sound?.[t] && c.audio[t]);
      for (const [list, from] of [[layers, edit.layers], [audios, edit.audios]]) for (const [i, l] of list.entries()) l.cleaned = await cleanedTracks(from[i].name, l.info.tracks, (t) => (!l.only || l.only === t) && l.audio);
      abort.signal.throwIfAborted();
    }
    const blurs = (edit.blurs ?? []).map((b) => ({
      at: within(b.at, 0, 1e6, 0), len: within(b.len, 0.1, 1e6, 1),
      x: within(b.x, -4, 4, 0), y: within(b.y, -4, 4, 0), w: within(b.w, 0.005, 4, 0.2), h: within(b.h, 0.005, 4, 0.2),
      size: within(b.size, 0.5, 12, 2), scale: within(b.scale, 0.1, 5, 1), angle: within(b.angle, -180, 180, 0),
    }));
    const span = spanOf(edit, totalLength(clips)), total = span ? span.end - span.start : totalLength(clips);
    const options = { span, clips, layers, audios, blurs, stills: drawn, edit, output: { format: gif ? 'gif' : 'mp4', shortSide: Number(output.shortSide) || null, fps: gif ? 15 : settings.fps }, encoder: await pickEncoder() };
    const made = await library.create(file, (tmp) => run(exportArgs({ ...options, out: tmp }), {
      signal: abort.signal,
      onProgress: (t) => mainWin?.webContents.send('export-progress', Math.min(1, t / total)),
    }));
    lastExport = file;
    return made;
  } catch (e) {
    if (abort.signal.aborted) return null;
    throw e;
  } finally {
    exporting = null;
    if (folder) await fs.rm(folder, { recursive: true, force: true });
  }
}

// ---- UI requests. Errors travel back as { error } so the page can show the plain message. ----

const requests = {
  state,
  set: ([key, value]) => setSetting(key, value),
  // While new keys are being chosen, the current ones must reach the settings window instead of acting.
  pauseKeys: (paused) => { if (paused) globalShortcut.unregisterAll(); else registerKeys(); },
  pickFolder: async (key) => {
    if (!['folder', 'shotFolder', 'projectFolder'].includes(key)) throw new Error('Not allowed');
    const r = await dialog.showOpenDialog(mainWin, { properties: ['openDirectory', 'createDirectory'], defaultPath: { folder: settings.folder, shotFolder: library.shots, projectFolder: library.projects }[key] });
    if (!r.canceled) await setSetting(key, r.filePaths[0]);
  },
  snip: () => { openOverlay({ fromApp: true }); },
  record: () => toggleRecording({ fromApp: true }),
  badgeHover: (over) => { badges.record?.setIgnoreMouseEvents(!over, { forward: true }); },
  arrange,
  arrangeInfo: () => ({ record: { ...settings.recordBadge }, replay: { ...settings.replayBadge } }),
  arrangeDone: async (places) => {
    if (places) for (const kind of ['record', 'replay']) await setSetting(`${kind}Badge`, places[kind]);
    arrangeWin?.close();
  },
  listWindows,
  recordWindow: (hwnd) => {
    if (typeof hwnd !== 'string' || !/^\d+$/.test(hwnd)) throw new Error('That window is not valid.');
    return recorder.startRecording(hwnd);
  },
  saveReplay,
  overlay: (crop) => finishOverlay(crop).catch(complain),
  overlayReady: (id) => revealOverlay(id),
  overlayLeft: () => followMouse().catch(complain),
  openItem: (name) => { toastWin?.destroy(); library.file(name); openMain({ name }); },
  list: () => library.list(),
  info: (name) => library.info(name),
  rename: ({ name, base }) => library.rename(name, base),
  trash: (name) => library.trash(name),
  trashAll: (names) => eachOf(names, (n) => library.trash(n)),
  renameAll: ({ names, base }) => library.renameAll(names, base),
  usedIn: (names) => library.usedIn(names),
  moveAll: async (names) => {
    const r = await dialog.showOpenDialog(mainWin, { title: 'Move to', buttonLabel: 'Move here', properties: ['openDirectory', 'createDirectory'], defaultPath: library.dir });
    return r.canceled ? null : { ...await eachOf(names, (n) => library.move(n, r.filePaths[0])), folder: path.basename(r.filePaths[0]) || r.filePaths[0] };
  },
  revealExport: () => { if (lastExport) shell.showItemInFolder(lastExport); },
  pickExportFolder: async () => {
    const r = await dialog.showOpenDialog(mainWin, { properties: ['openDirectory', 'createDirectory'], defaultPath: path.isAbsolute(settings.exportTo) ? settings.exportTo : library.dir });
    if (!r.canceled) await setSetting('exportTo', r.filePaths[0]);
    return !r.canceled;
  },
  saveProject: ({ base, edit }) => library.saveProject(base, edit),
  playable: async (name) => { await library.playable(name); },
  cleanSound: async ({ name, index, clean, enhance }) => {
    if (!Object.hasOwn(CLEAN, clean) || !Number.isInteger(index)) throw new Error('That sound setting is not valid.');
    await library.cleaned(name, index, { clean, enhance: !!enhance });
  },
  openLicences: () => shell.openPath(path.join(app.isPackaged ? process.resourcesPath : path.join(import.meta.dirname, '../..'), 'THIRD-PARTY-NOTICES.txt')),
  flushed: () => { flushed?.(); },
  reveal: (name) => shell.showItemInFolder(library.file(name)),
  importClips: async (kind) => {
    const filters = kind === 'video' ? [{ name: 'Videos', extensions: VIDEO_EXTENSIONS }]
      : kind === 'image' ? [{ name: 'Images', extensions: IMAGE_EXTENSIONS }]
      : kind === 'media' ? [{ name: 'Videos and images', extensions: [...VIDEO_EXTENSIONS, ...IMAGE_EXTENSIONS] }]
      : kind === 'audio' ? [{ name: 'Audio, or a video for its sound', extensions: [...AUDIO_EXTENSIONS, ...VIDEO_EXTENSIONS] }]
      : [{ name: 'Videos, images and audio', extensions: [...VIDEO_EXTENSIONS, ...IMAGE_EXTENSIONS, ...AUDIO_EXTENSIONS] }];
    const r = await dialog.showOpenDialog(mainWin, { properties: ['openFile', 'multiSelections'], filters });
    const names = [];
    for (const f of r.filePaths) names.push(await library.import(f));
    return names;
  },
  openFolder: async (which) => { const problem = await shell.openPath(which === 'projects' ? library.projects : library.dir); if (problem) throw new Error(problem); },
  newProject: (names) => library.newProject(names),
  openProject: async () => {
    const r = await dialog.showOpenDialog(mainWin, { properties: ['openFile'], defaultPath: library.projects, filters: [{ name: `${app.name} projects`, extensions: ['cubakosc', 'screenit'] }] });
    if (r.canceled) return null;
    const [file] = r.filePaths;
    // A project from elsewhere joins the library, where its clips are looked up.
    return library.dirs.some((d) => d.toLowerCase() === path.dirname(file).toLowerCase()) ? path.basename(file) : library.import(file);
  },
  recentEdits: async () => (await library.edits()).slice(0, 8).map(({ name, modified }) => ({ name, modified })),
  loadEdit: (name) => library.loadEdit(name),
  saveEdit: ({ name, edit, look }) => library.saveEdit(name, edit, look),
  versions: (name) => library.versions(name),
  keepVersion: ({ name, edit }) => library.keepVersion(name, edit),
  restoreVersion: ({ name, id }) => library.restoreVersion(name, id),
  exportVideo,
  cancelExport: () => exporting?.abort(),
  saveImage: async ({ bytes, ext, frame, from }) => {
    const file = await exportFile(frame ? 'Frame' : 'Edit', ext === 'jpg' ? '.jpg' : '.png', library.shots, from ? [from] : []);
    if (!file) return null;
    const made = await library.create(file, (tmp) => fs.writeFile(tmp, Buffer.from(bytes)));
    lastExport = file;
    return made;
  },
  copyImage: (bytes) => copyPng(Buffer.from(bytes)),
  holdImage,
  dragHeld,
};

// ---- start ----

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => openMain());
  app.on('window-all-closed', () => {}); // lives in the tray
  app.on('before-quit', async (e) => {
    if (quitting) return;
    e.preventDefault();
    quitting = true;
    exporting?.abort();
    globalShortcut.unregisterAll();
    await flush();
    await recorder?.shutdown().catch((err) => console.error(err));
    app.quit();
  });
  app.whenReady().then(start);
}

function start() {
  Menu.setApplicationMenu(null);
  settings = loadSettings();
  fs.rm(DRAGGED, { recursive: true, force: true }).catch(complain);
  nativeTheme.themeSource = settings.theme;
  try { useFolder(settings.folder); } catch (e) {
    // For example a library on a drive that is not plugged in.
    console.error(e);
    useFolder(defaultFolder());
    app.whenReady().then(() => toast('Your library folder is not available', null, { detail: 'Showing the standard folder until it is back' }));
  }
  // The app never needs the internet, so nothing in it can reach it.
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_details, done) => done({ cancel: true }));
  protocol.handle('cubakosc', createHandler({ library: () => library }));
  const own = (wc) => /^cubakosc:\/\/(app|main)\//.test(wc?.getURL());
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(own(wc) && ['media', 'display-capture', 'local-fonts'].includes(permission)));

  recorder = new Recorder({ settings, library: () => library, preload: PRELOAD });
  recorder.on('change', broadcast);
  recorder.on('problem', (m) => toast(m));
  recorder.on('interrupted', async (why) => {
    try { toast(`${why}. The recording was saved`, await recorder.stopRecording()); } catch (e) { complain(e); }
  });

  ipcMain.handle('request', async (e, name, arg) => {
    if (!own(e.sender) || !Object.hasOwn(requests, name)) return { error: 'Not allowed' };
    try { return { value: await requests[name](arg) }; } catch (err) {
      console.error(name, err);
      return { error: err.message };
    }
  });
  ipcMain.handle('dropped', async (e, paths) => {
    if (!own(e.sender) || !Array.isArray(paths)) return { error: 'Not allowed' };
    try { return { value: await takeIn(paths) }; } catch (err) { console.error('dropped', err); return { error: err.message }; }
  });
  ipcMain.on('drag', (e, names, picture) => { if (own(e.sender)) try { dragOut(e.sender, names, picture); } catch (err) { complain(err); } });
  ipcMain.on('samples', (e, data) => recorder.onSamples(e.sender, data));

  registerKeys();
  tray = new Tray(TRAY);
  tray.on('click', () => openMain());
  broadcast();
  if (!process.argv.includes('--hidden')) openMain();
  for (const change of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(change, () => { fitMain(); broadcast(); });
  pickEncoder(); // found now, so the first recording starts without a wait
  setTimeout(() => showOverlay(screen.getPrimaryDisplay(), { bits: Buffer.alloc(4), width: 1, height: 1 }, true), 1000); // the first showing is slow, so do it now, unseen
  if (settings.replayOn) recorder.syncReplay();
  library.pruneCache().catch(() => {});
  recorder.recover().then((names) => { if (names.length) toast('Recovered an unfinished recording', names[0]); }).catch(complain);
}
