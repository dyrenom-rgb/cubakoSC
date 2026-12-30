// Drives the real app against a throwaway library.  node tests/e2e.js [capture|signs|panels|audio|mic|editor|layers|image|tools|sound|playback|library]
// With no argument every part runs at once; they share nothing but the screen.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import electronPath from 'electron';
import koffi from 'koffi';
import { _electron, chromium } from 'playwright-core';
import { FFMPEG, probe, run } from '../src/main/ffmpeg.js';

const exec = promisify(execFile);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const part = process.argv[2];
const root = process.env.E2E_DIR ?? path.join(os.tmpdir(), 'cubakosc-e2e');

if (!part) {
  const runPart = (p) => new Promise((resolve) => {
    let out = '';
    const c = spawn(process.execPath, [import.meta.filename, p], { env: process.env });
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => { console.log(`--- ${p}: ${code ? 'FAILED' : 'passed'}\n${out.trim()}`); resolve(code); });
  });
  const results = await Promise.all(['panels', 'editor', 'timeline', 'layers', 'image', 'design', 'tools', 'playback', 'cuts'].map(runPart));
  // Windows limits simultaneous captures. Keep audio devices and screen sessions isolated.
  for (const name of ['capture', 'signs', 'audio', 'mic', 'sound']) results.push(await runPart(name));
  results.push(await runPart('library')); // moves the real mouse, so it runs alone
  process.exit(results.some(Boolean) ? 1 : 0);
}

const dir = path.join(root, part), lib = path.join(dir, 'library'), data = path.join(dir, 'data'), shots = path.join(root, 'shots');
await fs.rm(dir, { recursive: true, force: true });
for (const d of [lib, data, shots]) await fs.mkdir(d, { recursive: true });
const keys = { cuts: ['7', '8', '9'], design: ['5', '6', '7'], timeline: ['A', 'B', 'D'], capture: ['F13', 'F14', 'F15'], mic: ['F16', 'F17', 'F18'], editor: ['F19', 'F20', 'F21'], image: ['F22', 'F23', 'F24'], layers: ['8', '9', '0'], signs: ['1', '2', '3'], panels: ['4', '5', '6'], audio: ['F13', 'F14', 'F15'], tools: ['F16', 'F17', 'F18'], sound: ['F19', 'F20', 'F21'], playback: ['F22', 'F23', 'F24'], library: ['7', '8', '9'] }[part];
await fs.writeFile(path.join(data, 'settings.json'), JSON.stringify({ folder: lib, replaySeconds: 15, mic: part === 'mic', keys: { snip: `Ctrl+Alt+${keys[0]}`, screen: `Ctrl+Shift+${keys[0]}`, record: `Ctrl+Alt+${keys[1]}`, replay: `Ctrl+Alt+${keys[2]}` } }));

const step = (m) => console.log(`${(performance.now() / 1000).toFixed(1).padStart(5)}s  ${m}`);
const problems = [];
let app, page, flash;
async function launch() {
  app = await _electron.launch({ colorScheme: null, args: ['.', ...(part === 'mic' ? ['--use-fake-device-for-media-stream'] : [])], env: { ...process.env, CUBAKOSC_DATA: data } });
  app.process().stderr.on('data', (d) => { if (/reconnecting/.test(d)) step(String(d).trim()); else if (/Error|error:/.test(d) && !/devtools|gpu|cache/i.test(d)) problems.push(String(d).trim()); });
  app.on('window', (w) => w.on('pageerror', (e) => problems.push(`${w.url()} ${e.message}`)));
  // Copying is tested on the real clipboard, so keep what the user had there.
  if (['capture', 'image', 'panels', 'sound'].includes(part)) await app.evaluate(async ({ clipboard }) => {
    globalThis.kept = [];
    for (const item of await clipboard.read()) {
      const data = {};
      for (const t of item.types) try { data[t] = await item.getType(t); } catch { /* not readable */ }
      if (Object.keys(data).length) globalThis.kept.push(data);
    }
  });
  page = await app.waitForEvent('window', { predicate: (w) => w.url().endsWith('index.html') }).catch(() => null) ?? app.windows()[0];
  await page.waitForSelector('.library');
}
const restoreClipboard = () => app.evaluate(async ({ clipboard, ClipboardItem }) => {
  clipboard.clear();
  if (globalThis.kept.length) await clipboard.write(globalThis.kept.map((d) => new ClipboardItem(d)));
});
/** What another Windows program would paste. */
const pasted = async () => (await exec('powershell', ['-NoProfile', '-STA', '-Command', 'Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $i = [System.Windows.Forms.Clipboard]::GetImage(); if ($i) { "$($i.Width)x$($i.Height)" }'])).stdout.trim();
const files = async (re, dir = lib) => (await fs.readdir(dir).catch(() => [])).filter((f) => re.test(f));
const shotFiles = (re = /^Screenshot.*png$/) => files(re, path.join(lib, 'Screenshots'));
async function until(what, fn, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v && (!Array.isArray(v) || v.length)) return v;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await wait(100);
  }
}
const ask = (name, arg) => page.evaluate(([n, a]) => window.cubakosc.ask(n, a), [name, arg]);
const snap = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
const VK = (k) => /^\d$/.test(k) ? k.charCodeAt(0) : k.startsWith('Num') ? 0x60 + Number(k.slice(3)) : 0x7c + Number(k.slice(1)) - 13;
const press = (k, mod = 18) => exec('powershell', ['-NoProfile', '-Command', `Add-Type -Name K -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, System.UIntPtr e);'; foreach ($c in 17,${mod},${VK(k)}) { [W.K]::keybd_event($c,0,0,[UIntPtr]::Zero) }; foreach ($c in ${VK(k)},${mod},17) { [W.K]::keybd_event($c,0,2,[UIntPtr]::Zero) }`]);

const parts = {
  async capture() {
    await launch();
    const state = await ask('state');
    assert.deepEqual(state.keyErrors, []);
    step('app open, shortcuts registered');

    // Another program's window on the main monitor, see flash.cjs.
    flash = spawn(electronPath, [path.join(import.meta.dirname, 'flash.cjs'), path.join(dir, 'flash')], { stdio: 'ignore' });
    await until('test window', async () => (await ask('listWindows')).some((w) => w.title === 'Flash test'));

    await ask('set', ['replayOn', true]);
    step('replay on');
    await app.evaluate(() => 0);
    // Record that one window, while replay keeps running on the whole monitor.
    const windows = await ask('listWindows');
    const target = windows.find((w) => w.title === 'Flash test');
    assert.ok(target, 'window is listed');
    const own = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getMediaSourceId().split(':')[1]));
    assert.ok(!windows.some((w) => own.includes(w.hwnd)), 'own windows are not');
    await ask('recordWindow', target.hwnd);
    await until('recording', async () => { const { recording } = await ask('state'); return recording && !recording.waiting; });
    const started = Date.now();
    step('window recording started');
    await wait(4000);
    // Cut both captures off, the way a display change does. They must carry on in the same file.
    const pid = await app.evaluate(() => process.pid);
    const { stdout } = await exec('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe' AND ParentProcessId=${pid}" | Where-Object { $_.CommandLine -match 'ddagrab|gfxcapture' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $_.ProcessId }`]);
    assert.equal(stdout.trim().split(/\s+/).length, 2);
    await wait(4500);
    await press(keys[2]);
    const [replay] = await until('replay file', () => files(/^Replay.*mp4$/));
    step('replay saved by shortcut during the recording');
    await press(keys[1]);
    const stopped = Date.now();
    const [rec] = await until('recording file', () => files(/^Recording.*mp4$/));
    assert.equal((await ask('state')).recording, null);
    // Windows can end a capture at any time; the replay must then come back by itself.
    await until('replay running', async () => (await ask('state')).replay.running, 5000);

    const ri = await probe(path.join(lib, rec)), pi = await probe(path.join(lib, replay));
    step(`recording ${JSON.stringify(ri)}  replay ${JSON.stringify(pi)}`);
    assert.deepEqual([ri.width, ri.height, ri.tracks], [400, 400, ['pc']]);
    const took = (stopped - started) / 1000;
    assert.ok(ri.duration > took - 3 && ri.duration < took + 0.5, `recording length, after ${took}s`);
    assert.deepEqual([pi.width, pi.height], [1920, 1080]);
    assert.ok(pi.duration > 6 && pi.duration < 17, 'replay length');

    // Compare when the picture turns white with when the beep starts.
    for (const [file, vf] of [[rec, ''], [replay, 'crop=300:300:250:250,']]) {
      const log = await run(['-i', path.join(lib, file), '-filter_complex', `[0:v]${vf}negate,blackdetect=d=0.05:pic_th=0.9[v];[0:a]highpass=f=800,lowpass=f=1200,silencedetect=n=-45dB:d=0.3[a]`, '-map', '[v]', '-map', '[a]', '-f', 'null', '-']);
      const see = [...log.matchAll(/black_start:([\d.]+)/g)].map((m) => +m[1]), hear = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((m) => +m[1]);
      const gaps = see.filter((s) => s > 0.5).map((s) => hear.reduce((b, x) => (Math.abs(x - s) < Math.abs(b) ? x - s : b), 9)).filter((d) => Math.abs(d) < 0.5);
      step(`${file.split(' ')[0]} sound minus picture (ms): ${gaps.map((x) => Math.round(x * 1000)).join(', ')}`);
      assert.ok(gaps.length >= 3, 'flashes and beeps found');
      const mid = gaps.sort((a, b) => a - b)[gaps.length >> 1];
      assert.ok(Math.abs(mid) < 0.1, `sound is ${Math.round(mid * 1000)} ms off`);
    }

    // Screenshots through the overlay. The mouse is pretended, so the user's own never decides which monitor this is.
    const point = (n) => app.evaluate(({ screen }, i) => { const d = screen.getAllDisplays().sort((a, b) => (b.id === screen.getPrimaryDisplay().id) - (a.id === screen.getPrimaryDisplay().id))[i]; screen.getCursorScreenPoint = () => ({ x: d.bounds.x + 50, y: d.bounds.y + 50 }); return { ...d.bounds, scale: d.scaleFactor }; }, n);
    const monitors = await app.evaluate(({ screen }) => screen.getAllDisplays().length);
    await point(0);
    const snipShown = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().includes('overlay') && w.isVisible() && w.getOpacity() === 1));
    const overlay = app.windows().find((w) => w.url().includes('overlay'));
    await press(keys[0]);
    await until('snip opens', snipShown, 3000);
    const drag = async (x0, y0, x1, y1) => { await overlay.mouse.move(x0, y0); await overlay.mouse.down(); await overlay.mouse.move((x0 + x1) / 2, (y0 + y1) / 2); await overlay.mouse.move(x1, y1); await overlay.mouse.up(); };
    await overlay.waitForSelector('.snip-top');
    await wait(300);
    assert.match(await overlay.evaluate(() => getComputedStyle(document.querySelector('.crop-layer')).cursor), /snip-cursor\.svg.* 16 16/, 'a pointer that shows on any picture');
    const cover = await overlay.evaluate(() => [innerWidth * devicePixelRatio, innerHeight * devicePixelRatio]);
    assert.deepEqual(cover, await app.evaluate(({ screen }) => { const d = screen.getPrimaryDisplay(); return [d.size.width * d.scaleFactor, d.size.height * d.scaleFactor]; }), 'overlay covers the monitor');
    await overlay.screenshot({ path: path.join(shots, 'overlay.png') });
    await drag(300, 300, 700, 550).catch(() => {}); // releasing takes the shot and closes the overlay
    const [png] = await until('screenshot', () => shotFiles());
    const size = await probe(path.join(lib, 'Screenshots', png));
    assert.deepEqual([size.width, size.height], [400, 250]);
    await until('400x250 on the clipboard', async () => await pasted() === '400x250');
    step('screenshot saved and copied on release');
    // One press, whole monitor, while replay is running.
    await press(keys[0], 16);
    await until('instant screenshot', async () => (await shotFiles()).length === 2);
    await until('1920x1080 on the clipboard', async () => await pasted() === '1920x1080');
    step('whole monitor captured with one shortcut');
    if (monitors > 1) {
      const at = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('overlay')).getBounds());
      const sizeOf = async (n) => { await until(`screenshot ${n}`, async () => (await shotFiles()).length === n && !(await snipShown())); const made = await Promise.all((await shotFiles()).map(async (f) => { const file = path.join(lib, 'Screenshots', f); return { file, at: (await fs.stat(file)).mtimeMs }; }));
        const i = await probe(made.sort((a, b) => b.at - a.at)[0].file); return [i.width, i.height]; }; // by time: two in one second get names that sort the other way
      const first = await point(0), second = await point(1), real = (d) => [d.width, d.height].map((v) => Math.round(v * d.scale));
      // Opens where the mouse is.
      await press(keys[0]);
      await until('snip opens on the second monitor', snipShown, 3000);
      assert.equal((await at()).x, second.x);
      await overlay.screenshot({ path: path.join(shots, 'overlay-second.png') });
      await overlay.click('text="One screen"');
      assert.deepEqual(await sizeOf(3), real(second));
      // Goes along with the mouse, there and back.
      await press(keys[0]);
      await until('snip opens again', snipShown, 3000);
      for (const [n, d] of [[0, first], [1, second], [0, first]]) {
        await point(n);
        await overlay.evaluate(() => document.documentElement.dispatchEvent(new MouseEvent('mouseleave')));
        await until('snip follows the mouse', async () => (await at()).x === d.x && await snipShown(), 3000);
      }
      await overlay.click('text="Both screens"');
      const [w, h] = await sizeOf(4);
      assert.ok(w > real(first)[0] || h > real(first)[1], 'both monitors in one picture');
      await point(1);
      await press(keys[0], 16);
      assert.deepEqual(await sizeOf(5), real(second));
      step(`second monitor snipped, followed and joined: ${w}x${h}`);
    }
    await restoreClipboard();

    // Closing a window that is being recorded files the recording by itself.
    await ask('recordWindow', target.hwnd);
    await wait(2000);
    flash.kill();
    await until('recording of the closed window', async () => (await files(/^Recording.*mp4$/)).length === 2);
    assert.equal((await ask('state')).recording, null);
    step('closing the window saved its recording');

    // Every screen choice this PC offers.
    const { screens } = await ask('state');
    const kinds = [...screens.filter((x) => !x.main).map((x) => [x.id, x.w]), ...(screens.length > 1 ? [['all', null]] : [])];
    for (const [id, w] of kinds) {
      await ask('set', ['recordTarget', id]);
      const before = await files(/^Recording.*mp4$/);
      await ask('record');
      await until('recording', async () => { const { recording } = await ask('state'); return recording && !recording.waiting; });
      await wait(1500);
      await ask('record');
      const [file] = await until('screen recording', async () => (await files(/^Recording.*mp4$/)).filter((f) => !before.includes(f)));
      const i = await probe(path.join(lib, file));
      step(`${id}: ${i.width}x${i.height}, ${i.duration}s`);
      if (w) assert.equal(i.width, w); else assert.ok(i.width > screens[0].w || i.height > screens[0].h);
    }
    await ask('set', ['recordTarget', 'main']);
    const soFar = (await files(/^Recording.*mp4$/)).length;

    // Quitting mid-recording must keep the footage.
    await ask('record');
    await until('recording', async () => (await ask('state')).recording);
    await wait(1500);
    await app.evaluate(({ app: a }) => { setTimeout(() => a.quit(), 50); });
    await until('last recording', async () => (await files(/^Recording.*mp4$/)).length === soFar + 1);
    step('quit during a recording still saved it');
    app = null;
  },

  async signs() {
    await launch();
    await wait(1500);
    const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
    const bounds = (what) => app.evaluate(({ BrowserWindow }, q) => { const w = BrowserWindow.getAllWindows().find((x) => x.isVisible() && x.webContents?.getURL().includes(q)); return w?.isVisible() ? w.getBounds() : null; }, what);
    /** Where a sign itself is on the screen. */
    const signAt = async (kind) => { const w = await bounds(`hud.html?${kind}`), i = w && await at(`hud.html?${kind}`).locator('.badge').boundingBox(); return i && { x: w.x + i.x, y: w.y + i.y, width: i.width, height: i.height }; };
    const at = (what) => app.windows().find((w) => w.url().includes(what));
    const set = (key, value) => ask('set', [key, value]);

    // Instant replay shows its sign, in the corner that is chosen.
    await set('replayLimit30', true);
    await set('replayOn', true);
    const rates = () => app.evaluate(() => process._getActiveHandles()
      .filter((h) => /ffmpeg/i.test(h.spawnfile ?? ''))
      .flatMap((h) => h.spawnargs.map((arg) => /framerate=(\d+)/.exec(arg)?.[1]).filter(Boolean)).sort());
    assert.deepEqual(await rates(), ['30']);
    let b = await until('replay sign', () => signAt('replay'));
    await wait(300);
    b = await signAt('replay');
    assert.deepEqual([b.x + b.width, b.y], [area.x + area.width - 12, area.y + 12], 'top right');
    await until('said so', () => at('toast')?.evaluate(() => document.body.textContent.includes('Instant replay is on')));
    await set('replayBadge', { show: true, x: 0, y: 1 });
    await wait(300);
    b = await signAt('replay');
    assert.deepEqual([b.x, b.y + b.height], [area.x + 12, area.y + area.height - 12], 'bottom left');
    await assert.rejects(set('replayBadge', { show: true, x: 7, y: 0 }));
    step('replay sign follows its setting');

    // Windows can close a sign from outside, for example with "End task". The app carries on, and the sign returns.
    await app.evaluate(({ BrowserWindow }) => {
      globalThis.crashes = [];
      process.on('uncaughtException', (e) => globalThis.crashes.push(e.message)); // else a dialog waits for a click
      BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('hud.html?replay')).close();
    });
    await until('sign closed', async () => !await bounds('hud.html?replay'));
    const ended = await app.evaluate(() => {
      const captures = process._getActiveHandles().filter((h) => /ffmpeg/i.test(h.spawnfile ?? ''));
      for (const c of captures) c.kill();
      return captures.length;
    });
    assert.ok(ended > 0, 'a capture was running');
    await wait(1500);
    assert.deepEqual(await app.evaluate(() => globalThis.crashes), [], 'no error in the main process');
    await until('sign back', () => signAt('replay'));
    step('a sign closed from outside comes back');

    // Moved by hand, from Settings.
    await page.click('text="File"');
    await page.click('.menu >> text="Settings"');
    await page.click('text="Move on screen"');
    const board = await until('arranging', () => at('arrange'));
    await board.waitForSelector('.badge.record');
    await wait(400);
    const sign = await board.locator('.badge.record').boundingBox();
    await board.mouse.move(sign.x + 20, sign.y + 14); await board.mouse.down(); await board.mouse.move(700, 300, { steps: 6 }); await board.mouse.move(520, 214, { steps: 4 }); await board.mouse.up();
    await board.screenshot({ path: path.join(shots, 'arrange.png'), omitBackground: true });
    await board.click('text="Done"').catch(() => {});
    await until('closed', async () => !await bounds('arrange'));
    await until('place shown', async () => await page.inputValue('[aria-label="While recording"]') === 'own');
    await page.locator('[aria-label="While recording"]').scrollIntoViewIfNeeded();
    await snap('settings-signs');
    step('dragged into place');

    // Recording and saving a replay at once.
    await ask('record');
    assert.deepEqual(await rates(), ['30', '60']);
    b = await until('recording sign', () => signAt('record'));
    await wait(300);
    b = await signAt('record');
    assert.ok(Math.abs(b.x - area.x - 500) <= 1 && Math.abs(b.y - area.y - 200) <= 1, `put at ${b.x},${b.y}`);
    await until('recording', async () => { const { recording } = await ask('state'); return recording && !recording.waiting; });
    await wait(3400);
    assert.ok(await at('hud.html?record').evaluate(() => document.body.classList.contains('faint') && /0:0[2-9]/.test(document.body.textContent)));
    // Windows itself says whether a window is left out of captures (0x11).
    const affinity = koffi.load('user32.dll').func('bool __stdcall GetWindowDisplayAffinity(uintptr_t hwnd, _Out_ uint32_t* value)');
    const hidden = async (what) => { const v = [0]; affinity(Number(await app.evaluate(({ BrowserWindow }, q) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes(q)).getNativeWindowHandle().readBigUInt64LE().toString(), what)), v); return v[0] === 0x11; };
    assert.deepEqual([await hidden('hud.html?record'), await hidden('hud.html?replay')], [true, true], 'the signs stay out of recordings');
    await at('hud.html?record').screenshot({ path: path.join(shots, 'sign-record.png') });
    await at('hud.html?replay').screenshot({ path: path.join(shots, 'sign-replay.png') });
    const t0 = Date.now(), saving = ask('saveReplay');
    await until('saving notice', () => at('toast')?.evaluate(() => document.body.textContent.includes('Saving replay')), 1500);
    const shown = Date.now() - t0;
    await at('toast').screenshot({ path: path.join(shots, 'saving.png') });
    b = await bounds('toast');
    const r = await signAt('replay');
    assert.ok(b.x === r.x && b.y + b.height <= r.y, 'the notice sits by the replay sign without covering it');
    await until('saved notice', () => at('toast')?.evaluate(() => document.body.textContent.includes('Replay saved')), 8000);
    await saving;
    await wait(500);
    await at('toast').screenshot({ path: path.join(shots, 'saved.png') });
    step(`saving notice after ${shown} ms, then saved`);
    await at('hud.html?record').click('button');
    await until('stopped from the sign', async () => !(await ask('state')).recording);
    await until('recording sign gone', async () => !await bounds('hud.html?record'));
    await set('replayBadge', { show: false, x: 0, y: 1 });
    await until('replay sign off', async () => !await bounds('hud.html?replay'));
    await set('replayOn', false);
    step('stopped from the sign; signs can be turned off');
    problems.splice(0, problems.length, ...problems.filter((x) => !x.includes('not valid')));
  },

  async mic() {
    await launch();
    await ask('record');
    await until('recording', async () => (await ask('state')).recording);
    await wait(4000);
    await ask('record');
    const [rec] = await until('recording file', () => files(/^Recording.*mp4$/));
    const info = await probe(path.join(lib, rec));
    assert.deepEqual(info.tracks, ['pc', 'mic']);
    const log = await run(['-i', path.join(lib, rec), '-map', '0:a:1', '-af', 'volumedetect', '-f', 'null', '-']);
    const peak = Number(/max_volume: ([-\d.]+)/.exec(log)[1]);
    step(`two tracks, mic peak ${peak} dB`);
    assert.ok(peak > -40, 'mic track has sound');
    await wait(300);
    await page.click(`[aria-label^="Open Recording"]`);
    await page.waitForSelector('.clip');
    const mic = await page.evaluate(async (n) => (await fetch(`/mic/${encodeURIComponent(n)}`)).status, rec);
    assert.equal(mic, 200);

    // A crash leaves a raw recording behind; the next start files it.
    await app.close();
    await run(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=2', '-c:v', 'libx264', '-f', 'mpegts', path.join(data, 'unfinished', '123.silent.0000.ts')]);
    await launch();
    await until('recovered file', () => files(/^Recovered recording.*mp4$/));
    step('unfinished recording recovered');
  },

  async timeline() {
    const sound = (hz) => ['-f', 'lavfi', '-i', `sine=${hz}:d=9`];
    await Promise.all([run(['-f', 'lavfi', '-i', 'color=c=#c04040:s=1280x720:r=30:d=9', ...sound(440), ...sound(2000), '-map', '0', '-map', '1', '-map', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
      '-metadata:s:a:0', 'handler_name=PC audio', '-metadata:s:a:1', 'handler_name=Microphone', path.join(lib, 'Take.mp4')]),
      ...[['Blue', '#2040c0'], ['Green', '#20a040']].map(([n, c]) => run(['-f', 'lavfi', '-i', `color=c=${c}:s=640x360:r=30:d=6`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(lib, `${n}.mp4`)]))]);
    step('videos made');
    await launch();
    await until('listed', async () => await page.locator('.item').count() === 3);
    step('library open');
    const box = async (sel, i = 0) => page.locator(sel).nth(i).boundingBox();

    // The library: a frame from an empty place selects what it touches.
    const [a, b, g] = [await box('.item', 0), await box('.item', 1), await box('.grid')], names = () => page.locator('.item.picked').count();
    const frame = async (x1, y1, x2, y2) => { await page.mouse.move(x1, y1); await page.mouse.down(); await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 3 }); await page.mouse.move(x2, y2, { steps: 3 }); };
    await frame(g.x + 6, a.y + a.height + 14, a.x + 30, a.y + 20);
    assert.equal(await names(), 1);
    await page.mouse.move(b.x + 20, b.y + 20, { steps: 3 });
    assert.equal(await names(), 2);
    await snap('library-frame');
    await page.keyboard.press('Escape');
    assert.equal(await names(), 0, 'Esc gives up');
    await page.mouse.up();
    await frame(g.x + 6, a.y + a.height + 14, g.x + g.width - 30, a.y + 5); await page.mouse.up();
    assert.equal(await names(), 3);
    assert.equal(await page.locator('.select-frame').count(), 0);
    await page.mouse.click(g.x + 200, a.y + a.height + 60);
    assert.equal(await names(), 0, 'a click beside the files selects nothing');
    step('library: frame selects one, two, all; Esc and a click undo it');

    await page.click('[aria-label="Open Take"]');
    await page.waitForSelector('.clip');
    const ruler = await box('.ruler'), px = ruler.width / 9, x = (s) => ruler.x + s * px;
    const count = async () => [await page.locator('.piece.clip').count(), await page.locator('[data-kind=pc]').count(), await page.locator('[data-kind=mic]').count(), await page.locator('.piece.gap').count()].join(' ');
    const time = async () => Number(/\/ 0:([\d.]+)/.exec(await page.locator('.transport output').textContent())[1]);
    const saved = async () => { await page.keyboard.press('Control+s'); await wait(150); return page.evaluate((n) => window.cubakosc.ask('loadEdit', n), 'Take.mp4'); };
    for (const s of [3, 6]) { await page.mouse.click(x(s), ruler.y + 10); await page.keyboard.press('s'); }
    assert.equal(await count(), '3 3 3 0');

    // Deleting a picture leaves its sound and its place.
    await page.locator('.piece.clip').nth(1).click();
    await page.keyboard.press('Delete');
    assert.equal(await count(), '2 3 3 0');
    assert.equal(await time(), 9);
    assert.ok(Math.abs((await box('.piece.clip', 1)).x - x(6)) < 3, 'the last clip did not move');
    await snap('timeline-lift');
    // With its sound too it is a gap, which Delete closes.
    await page.locator('[data-kind=pc]').nth(1).click();
    await page.locator('[data-kind=mic]').nth(1).click({ modifiers: ['Control'] });
    assert.equal(await page.locator('.piece[aria-pressed=true]').count(), 2);
    await page.keyboard.press('Delete');
    assert.equal(await count(), '2 2 2 1');
    await snap('timeline-gap');
    await page.locator('.piece.gap').click();
    await page.keyboard.press('Delete');
    assert.deepEqual([await count(), await time()], ['2 2 2 0', 6]);
    await page.keyboard.press('Control+z');
    assert.deepEqual([await count(), await time()], ['2 2 2 1', 9]);

    // Playing runs through the gap at the right speed.
    await page.mouse.click(x(2.5), ruler.y + 10);
    await page.keyboard.press('w');
    const now = async () => Number(/0:([\d.]+) \//.exec(await page.locator('.transport output').textContent())[1]);
    await until('in the gap', async () => await now() > 3.2);
    const t0 = Date.now(), p0 = await now();
    await until('after the gap', async () => await now() > 6.6, 8000);
    const pace = (await now() - p0) / ((Date.now() - t0) / 1000);
    await page.keyboard.press('w');
    assert.ok(pace > 0.85 && pace < 1.15, `pace ${pace}`);
    step(`plays through a gap at ${pace.toFixed(2)}x`);
    await page.keyboard.press('Control+z');
    assert.equal(await count(), '2 3 3 0');

    const export1 = async () => {
      const had = await files(/^Edit.*mp4$/);
      await page.click('text="Export" >> nth=-1');
      const [out] = await until('export', async () => { const n = (await files(/^Edit.*mp4$/)).filter((f) => !had.includes(f)); return n.length && n; }, 40000);
      const file = path.join(lib, out), color = async (at) => { const { stdout } = await exec(FFMPEG, ['-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { encoding: 'buffer' }); return [...stdout]; };
      const level = async (hz, at) => Number(/mean_volume: ([-\d.]+)/.exec(await run(['-ss', String(at), '-t', '1', '-i', file, '-af', `bandpass=f=${hz}:w=50,volumedetect`, '-vn', '-f', 'null', '-']))[1]);
      return { info: await probe(file), color, level };
    };
    let made = await export1();
    const [c1, c2, c3] = [await made.color(1.5), await made.color(4.5), await made.color(7.5)], [l1, l2] = [await made.level(440, 1), await made.level(440, 4)];
    assert.ok(Math.abs(made.info.duration - 9) < 0.15);
    assert.ok(c1[0] > 150 && c3[0] > 150 && Math.max(...c2) < 8, `pictures ${c1} | ${c2} | ${c3}`);
    assert.ok(Math.abs(l1 - l2) < 1, `the sound goes on: ${l1}, ${l2}`);
    step(`export: black where the picture was deleted, sound ${l1} and ${l2} dB`);

    // Trimming. Without Ripple only the picture changes, and the sound stays one piece.
    const pull = async (sel, i, side, by) => { const p = await box(sel, i), at = side === 'end' ? p.x + p.width - 4 : p.x + 4; await page.mouse.move(at, p.y + p.height - 6); await page.mouse.down(); await page.mouse.move(at + by * px * 0.5, p.y + p.height - 6, { steps: 3 }); await page.mouse.move(at + by * px, p.y + p.height - 6, { steps: 3 }); await page.mouse.up(); };
    await page.keyboard.press('r');
    assert.equal(await page.locator('.transport input[type=checkbox]').first().isChecked(), false);
    await pull('.piece.clip', 0, 'end', -1);
    assert.deepEqual([await count(), await time()], ['2 3 3 0', 9]);
    assert.ok(Math.abs((await box('.piece.clip', 0)).width - 2 * px) < 5);
    await pull('[data-kind=mic]', 2, 'start', 1);
    assert.deepEqual([await count(), await time()], ['2 3 3 0', 9]);
    assert.ok(Math.abs((await box('[data-kind=mic]', 2)).width - 2 * px) < 5 && Math.abs((await box('.piece.clip', 1)).width - 3 * px) < 5, 'only the microphone got shorter');
    await pull('.piece.clip', 0, 'end', 3);
    assert.ok(Math.abs((await box('.piece.clip', 0)).width - 5 * px) < 5, 'pulled back over the deleted part');
    await page.keyboard.press('Control+z');
    // With Ripple the whole clip goes and the rest closes up.
    await page.keyboard.press('r');
    await pull('.piece.clip', 1, 'start', 1);
    assert.ok(Math.abs(await time() - 8) < 0.1, `after a ripple trim ${await time()}`);
    await page.keyboard.press('Control+z');
    step('trims: in place, back out, and closing up');

    // Two layers in one place: the order decides what is seen. A frame and Ctrl+A select across rows.
    for (const n of ['Blue', 'Green']) {
      await page.mouse.click(x(0) + 1, ruler.y + 10);
      await page.keyboard.press('Shift+V');
      await page.click(`.picker [data-name="${n}.mp4"]`);
      await page.click('dialog >> text="Add layer"');
      await until('layer', async () => await page.locator('.piece.layer').count() === (n === 'Blue' ? 1 : 2));
    }
    const layers = async () => (await saved()).layers.map((l) => l.name[0]).join('');
    assert.equal(await layers(), 'BG');
    await page.keyboard.press('Control+Shift+[');
    assert.equal(await layers(), 'GB');
    await page.keyboard.press('Control+]');
    assert.equal(await layers(), 'BG');
    await page.click('text="Arrange"');
    await page.click('.menu >> text="Send to back"');
    assert.equal(await layers(), 'GB');
    await page.keyboard.press('Alt+ArrowRight');
    assert.ok(Math.abs((await saved()).layers[0].at - 1 / 30) < 0.03);
    await page.keyboard.press('Control+a');
    assert.equal(await page.locator('.piece[aria-pressed=true]').count(), await page.locator('.piece').count());
    const l1y = await box('.piece.layer', 0), l2y = await box('.piece.layer', 1);
    await frame(x(8.2), l1y.y + 4, x(5.5), l2y.y + l2y.height - 4);
    await snap('timeline-frame');
    await page.mouse.up();
    assert.deepEqual([await page.locator('.piece[aria-pressed=true]').count(), await page.locator('.piece.layer[aria-pressed=true]').count()], [2, 2]);
    // Dragging one of them takes both along.
    const was = (await saved()).layers.map((l) => l.at);
    await page.mouse.move(x(3), l1y.y + 10); await page.mouse.down(); await page.mouse.move(x(3.5), l1y.y + 10, { steps: 3 }); await page.mouse.move(x(4.3), l1y.y + 10, { steps: 3 }); await page.mouse.up();
    const is = (await saved()).layers.map((l) => l.at);
    assert.ok(is.every((v, i) => Math.abs(v - was[i] - 1.3) < 0.15), `moved ${was} to ${is}`);
    await snap('timeline-layers');
    await page.keyboard.press('Delete');
    assert.equal(await page.locator('.piece.layer').count(), 0);
    // Everything goes but the last clip; an empty timeline is refused.
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Space');
    await until('refused', () => page.evaluate(() => document.body.textContent.includes('needs at least one clip')));
    assert.ok(await page.locator('.piece.clip').count() > 0);
    // It opens again as it was left.
    const before = await count();
    await saved();
    await page.click('[aria-label="Back to library"]');
    await page.click('[aria-label="Open Take"]');
    await page.waitForSelector('.clip');
    assert.equal(await count(), before);
    step('layer order, several at once, reopened');
    // The buttons still fit when the window is as small as it gets.
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('index.html')); w.setSize(...w.getMinimumSize()); });
    await wait(400);
    await snap('timeline-small');
    const bar = await page.evaluate(() => { const b = document.querySelector('.transport'); return [b.scrollWidth, b.clientWidth, innerWidth]; });
    assert.ok(bar[0] <= bar[1], `the bar needs ${bar}`);
  },

  async editor() {
    await Promise.all([
      run(['-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=60:d=6', '-f', 'lavfi', '-i', 'sine=440:d=6', '-f', 'lavfi', '-i', 'sine=2000:d=6', '-map', '0', '-map', '1', '-map', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '60', '-pix_fmt', 'yuv420p', '-metadata:s:a:0', 'handler_name=PC audio', '-metadata:s:a:1', 'handler_name=Microphone', path.join(lib, 'Wide.mp4')]),
      run(['-f', 'lavfi', '-i', 'smptebars=s=720x1280:r=30:d=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(lib, 'Tall & 100%.mp4')]),
    ]);
    await launch();
    await wait(1200);
    await snap('library');
    await page.click('[aria-label="Open Wide"]');
    await page.waitForSelector('.clip');
    await page.click('text="Add clips"');
    await page.click('.picker button:has-text("Tall")');
    await page.click('text="Add to timeline"');
    await until('two clips', async () => await page.locator('.clip').count() === 2);
    const strips = await page.evaluate(() => Promise.all(['Wide.mp4', 'Tall & 100%.mp4'].map(async (n) => (await fetch(`/strip/${encodeURIComponent(n)}`)).status)));
    assert.deepEqual(strips, [200, 200]);
    step('second clip joined');

    // Split Wide at about 2 s and 4 s, drop the middle.
    const box = async (sel, i = 0) => page.locator(sel).nth(i).boundingBox();
    const ruler = await box('.ruler'), px = ruler.width / 9;
    for (const s of [2, 4]) { await page.mouse.click(ruler.x + s * px, ruler.y + 10); await page.keyboard.press('s'); }
    assert.equal(await page.locator('.clip').count(), 4);
    await page.locator('.clip').nth(1).click();
    await page.keyboard.press('Space');
    assert.equal(await page.locator('.clip').count(), 3);
    await page.keyboard.press('Control+z');
    assert.equal(await page.locator('.clip').count(), 4);
    await page.keyboard.press('Control+y');
    // Drag the last clip to the front, then trim its end by a second.
    const last = await box('.clip', 2), first = await box('.clip', 0);
    await page.mouse.move(last.x + last.width / 2, last.y + 30); await page.mouse.down();
    await page.mouse.move(first.x + 60, first.y + 30, { steps: 5 }); await page.mouse.move(first.x + 5, first.y + 30); await page.mouse.up();
    assert.match(await page.locator('.clip').nth(0).getAttribute('aria-label'), /Tall/);
    const c0 = await box('.clip', 0);
    await page.mouse.move(c0.x + c0.width - 4, c0.y + 30); await page.mouse.down();
    await page.mouse.move(c0.x + (c0.width * 2) / 3, c0.y + 30, { steps: 4 }); await page.mouse.up();
    const text = await page.locator('.transport output').textContent();
    step(`split, delete, undo, reorder, trim: ${text}`);
    const total = Number(/\/ 0:([\d.]+)/.exec(text)[1]);
    assert.ok(Math.abs(total - 6) < 0.3, `length ${total}`);

    await page.click('aside >> text="9:16"');
    await page.mouse.click(ruler.x + ruler.width * 0.6, ruler.y + 10);
    await wait(500);
    await snap('video-editor');

    const slide = (label, v) => page.locator(`[aria-label="${label}"]`).fill(String(v));
    // In the video editor: zoom in, move by dragging outside the crop, crop still works, zoom back out.
    const area = await box('.area'), size0 = (await box('.stage')).width;
    await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
    for (let k = 0; k < 3; k++) await page.mouse.wheel(0, -100);
    await until('video zoomed', async () => (await box('.stage')).width > size0 * 1.9);
    const s0 = await box('.stage');
    await page.mouse.move(area.x + 40, area.y + 200); await page.mouse.down(); await page.mouse.move(area.x + 100, area.y + 230); await page.mouse.up();
    assert.ok((await box('.stage')).x > s0.x + 40, 'dragging moves the picture');
    await snap('video-zoom');
    await page.keyboard.press('Control+0');
    assert.ok(Math.abs((await box('.stage')).width - size0) < 1);
    step('preview zooms and moves');
    await page.click('text="Sound"');
    await slide('Desktop volume', 0.5);
    await page.locator('.clip').nth(2).click();
    await slide('Fade out', 1.5);
    await wait(400);
    assert.ok(await page.locator('.options:visible').evaluate((x) => x.querySelector('[aria-label="Fade out"]').getBoundingClientRect().bottom <= x.getBoundingClientRect().bottom), 'volume and fades are in view; Clean is below them');
    await snap('sound');
    // Play across the cuts to the end.
    await page.mouse.click(ruler.x + 1, ruler.y + 10);
    await page.click('[aria-label="Play"]');
    const t0 = Date.now();
    await until('playback end', async () => page.locator('[aria-label="Play"]').count(), 12000);
    const took = (Date.now() - t0) / 1000;
    step(`played ${total}s of timeline in ${took.toFixed(1)}s`);
    assert.ok(took > total - 0.6 && took < total + 2);

    await page.selectOption('[aria-label="Size"]', '1080');
    await page.click('text="Export" >> nth=-1');
    const [out] = await until('export', () => files(/^Edit.*mp4$/), 30000);
    const info = await probe(path.join(lib, out));
    step(`exported ${JSON.stringify(info)}`);
    assert.deepEqual([info.width, info.height], [1080, 1920]);
    assert.ok(Math.abs(info.duration - total) < 0.15);
    // PC sound at half volume is 6 dB down, and the last clip fades out.
    const fadeTail = Number(/mean_volume: ([-\d.]+)/.exec(await run(['-sseof', '-0.3', '-i', path.join(lib, out), '-af', 'volumedetect', '-vn', '-f', 'null', '-']))[1]);
    // First clip is silent; the later ones carry both PC (440 Hz) and mic (2 kHz) tones.
    const level = async (from, f) => Number(/mean_volume: ([-\d.]+)/.exec(await run(['-ss', String(from), '-t', '1', '-i', path.join(lib, out), '-af', `bandpass=f=${f}:w=50,volumedetect`, '-vn', '-f', 'null', '-']))[1]);
    const levels = await Promise.all([level(0.5, 440), level(3, 440), level(3, 2000)]);
    step(`sound levels ${levels}`);
    assert.ok(levels[0] < -70 && levels[2] > -26);
    assert.ok(Math.abs(levels[2] - levels[1] - 6) < 1, 'PC sound is half as loud as the mic');
    assert.ok(fadeTail < levels[2] - 12, `fade out, ${fadeTail} dB at the end`);

    await page.click('text="GIF"');
    await page.click('text="Export" >> nth=-1');
    await until('gif', () => files(/^Edit.*gif$/), 30000);
    step('GIF exported');
    await page.click('text="MP4 video"');
    await page.click('text="Export" >> nth=-1');
    await page.click('.exporting button');
    await page.waitForSelector('text="Export cancelled"');
    assert.deepEqual(await files(/part$/), []);
    step('cancel leaves nothing behind');

    // The timeline is remembered, and follows a renamed clip.
    await page.click('[aria-label="Back to library"]');
    await page.hover('.item:has-text("Tall")');
    await page.locator('.item:has-text("Tall") [aria-label=Rename]').click();
    await page.fill('dialog input', 'Phone');
    await page.keyboard.press('Enter');
    await until('renamed', () => files(/^Phone\.mp4$/));
    await page.click('[aria-label="Open Wide"]');
    await until('restored timeline', async () => await page.locator('.clip').count() === 3);
    assert.match(await page.locator('.clip').nth(0).getAttribute('aria-label'), /Phone/);
    step('timeline restored after reopening and renaming');
    await assert.rejects(ask('info', '..\\secret.mp4'));
    await assert.rejects(ask('rename', { name: 'Wide.mp4', base: 'Phone' }));
    await wait(100);
    assert.equal(problems.splice(0).length, 2); // those two refusals, and nothing else
  },

  async layers() {
    const video = (src, name, ...more) => run(['-f', 'lavfi', '-i', src, ...more, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-pix_fmt', 'yuv420p', path.join(lib, `${name}.mp4`)]);
    await Promise.all([
      video('testsrc2=s=1280x720:r=30:d=5', 'Alpha', '-f', 'lavfi', '-i', 'sine=440:d=5', '-f', 'lavfi', '-i', 'sine=2000:d=5', '-map', '0', '-map', '1', '-map', '2', '-metadata:s:a:0', 'handler_name=PC audio', '-metadata:s:a:1', 'handler_name=Microphone', '-c:a', 'aac'),
      // Tagged the way the app's own recordings are.
      video('smptehdbars=s=1280x720:r=30:d=5', 'Beta', '-vf', 'format=gbrp,scale=out_color_matrix=bt601:out_range=tv,format=yuv420p,setparams=colorspace=bt470bg:color_primaries=bt709:color_trc=iec61966-2-1:range=tv'),
      video('testsrc=s=1280x720:r=30:d=5', 'Gamma'),
    ]);
    await launch();
    await wait(1200);
    const box = (sel, i = 0) => page.locator(sel).nth(i).boundingBox();
    const seekTo = async (t, total) => { const b = await box('.ruler'); await page.mouse.click(b.x + (t / total) * b.width, b.y + 8); };
    const totalNow = async () => Number(/\/ 0:([\d.]+)/.exec(await page.locator('.transport output').textContent())[1]);

    // File, New project, from two videos.
    await page.click('text="File"');
    await page.click('.menu >> text="New project"');
    await page.click('.picker button:has-text("Alpha")');
    await page.click('.picker button:has-text("Beta")');
    await page.click('text="Create project"');
    await until('project open', async () => await page.locator('.clip').count() === 2);
    const [project] = await files(/cubakosc$/, path.join(lib, 'Projects'));
    assert.equal(await page.locator('.wave').count(), 2, 'PC sound and microphone have their own rows');
    assert.deepEqual(await files(/cubakosc$/), [], 'projects have a folder of their own');
    // Right click on the timeline selects the piece and offers its actions.
    const offered = () => page.locator('.menu button .grow').allTextContents();
    await page.locator('.clip').nth(1).click({ button: 'right' });
    assert.equal(await page.locator('.clip').nth(1).getAttribute('aria-pressed'), 'true');
    assert.deepEqual((await offered()).filter((x) => x !== 'Mute'), ['Split at the playhead', 'Split every track', 'Copy', 'Cut', 'Delete', 'Ripple delete']);
    await snap('menu-timeline');
    await page.click('.menu >> text="Ripple delete"');
    await until('clip gone', async () => await page.locator('.clip').count() === 1);
    await page.locator('.ruler').click({ button: 'right' });
    await page.click('.menu >> text="Undo"');
    await until('clip back', async () => await page.locator('.clip').count() === 2);
    await page.locator('.area').click({ button: 'right' });
    assert.ok((await offered()).includes('Save this frame as a picture'));
    await page.keyboard.press('Escape');
    step('right-click menus in the video editor');
    step(`new project: ${project}`);
    // A clip's edge trims it.
    const c1 = await box('.clip', 1);
    await page.mouse.move(c1.x + c1.width - 4, c1.y + 30); await page.mouse.down(); await page.mouse.move(c1.x + c1.width / 2, c1.y + 30, { steps: 3 }); await page.mouse.up();
    assert.ok(Math.abs(await totalNow() - 7.5) < 0.1, 'trimmed');
    await page.keyboard.press('Control+z');

    assert.equal(await page.locator('.joint, .tabs >> text="Effects"').count(), 0);

    // Layers from the + button, then moved on the picture and in the timeline.
    await seekTo(1, 10);
    await page.click('text="+ Add layer"');
    await wait(150);
    await snap('add-layer');
    await page.click('.menu >> text="Video"');
    await page.click('.picker button:has-text("Gamma")');
    await page.click('dialog >> text="Add layer"');
    await page.waitForSelector('.piece.layer');
    await wait(500);
    const pic = await box('.result'), on = (x, y) => [pic.x + x * pic.width, pic.y + y * pic.height];
    const drag = async (a, b) => { await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 4 }); await page.mouse.move(...b, { steps: 4 }); await page.mouse.up(); };
    const before = await box('.outline');
    await drag(on(0.8, 0.8), on(0.6, 0.3));
    await until('the layer follows the pointer', async () => (await box('.outline')).x < before.x - pic.width * 0.15, 2000);
    const piece = await box('.piece.layer');
    await drag([piece.x + 60, piece.y + 12], [piece.x + 160, piece.y + 12]);
    assert.ok((await box('.piece.layer')).x > piece.x + 80, 'the layer moves in time');
    step('video layer');

    await page.click('.transport', { position: { x: 3, y: 24 } }); // beside the buttons
    await page.keyboard.press('t');
    await page.keyboard.type('Goal!');
    assert.equal(await page.inputValue('[aria-label="Words"]'), 'Goal!');
    await page.fill('[aria-label="Font"]', 'impa');
    await page.keyboard.press('Enter');
    await page.locator('.look [aria-label=Outline]').fill('0.14');
    await wait(500);
    assert.ok(await page.locator('.options:visible').evaluate((x) => x.scrollWidth <= x.clientWidth), 'the text panel fits its width');
    await snap('text');
    await page.click('text="+ Add layer"');
    await page.click('.menu >> text="Annotate"');
    await drag(on(0.1, 0.2), on(0.35, 0.5));
    assert.equal(await page.locator('.options:visible >> text="Marker"').count(), 0);
    await drag(on(0.1, 0.6), on(0.4, 0.6));
    assert.equal(await page.locator('.piece.paint').count(), 1);
    await wait(200);
    await snap('paint');
    await page.click('text="Eraser"');
    await page.mouse.click(...on(0.25, 0.6));
    const saved = () => fs.readFile(path.join(lib, 'Projects', project), 'utf8').then(JSON.parse);
    await until('one stroke left', async () => (await saved()).paints[0]?.strokes.length === 1);
    await page.keyboard.press('Control+z');
    await until('stroke back', async () => (await saved()).paints[0]?.strokes.length === 2);
    step('text, paint, eraser, undo');

    // Silence only the PC sound of the clip; the microphone stays.
    await page.locator('.wave').nth(0).click();
    await page.keyboard.press('Delete');
    await until('sound deleted', async () => await page.locator('.wave').count() === 1);
    await page.click('text="Export" >> nth=-1');
    const [out] = await until('export', () => files(/^Edit.*mp4$/), 40000);
    const info = await probe(path.join(lib, out));
    assert.ok(Math.abs(info.duration - 10) < 0.15, `length ${info.duration}`);
    const level = async (f) => Number(/mean_volume: ([-\d.]+)/.exec(await run(['-ss', '1', '-t', '2', '-i', path.join(lib, out), '-af', `bandpass=f=${f}:w=50,volumedetect`, '-vn', '-f', 'null', '-']))[1]);
    const heard = [await level(440), await level(2000)];
    assert.ok(heard[0] < heard[1] - 25, `PC sound silenced alone: ${heard}`);
    step(`exported ${info.duration}s, PC and mic levels ${heard}`);

    // The project is listed under Recent edits, survives a rename of its clips, and opens again.
    await page.click('[aria-label="Back to library"]');
    await wait(600); // the library reads each clip's length first
    await ask('rename', { name: 'Gamma.mp4', base: 'Delta' });
    assert.deepEqual((await saved()).layers.map((l) => l.name), ['Delta.mp4']);
    await page.click('text="File"');
    await wait(200);
    await snap('recent');
    await page.click(`.menu [title="${project}"]`);
    await until('reopened', async () => await page.locator('.piece.layer, .piece.text, .piece.paint').count() === 3);
    await page.click('[aria-label="Back to library"]');
    await page.keyboard.press('F1');
    await page.waitForSelector('.guide');
    for (const b of await page.locator('.guide-list button').all()) await b.click();
    await snap('guide');
    await page.keyboard.press('Escape');
    // Open project: one from another folder joins the library.
    await fs.copyFile(path.join(lib, 'Projects', project), path.join(dir, 'Elsewhere.screenit'));
    await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, path.join(dir, 'Elsewhere.screenit'));
    await page.keyboard.press('Control+o');
    await until('opened from elsewhere', async () => await page.locator('.editor-bar h1').textContent() === 'Elsewhere' && await page.locator('.clip').count() === 2);
    await page.click('[aria-label="Back to library"]');
    step('recent edits, rename, guide, open project');
    await page.click('text="File"');
    await page.click('.menu >> text="About"');
    assert.match(await page.textContent('dialog'), /^cubakoSC.*dyrenom/);
    await page.click('dialog >> text="Close"');
    assert.equal(await page.evaluate(() => fetch('https://example.com').then(() => 'reached', () => 'blocked')), 'blocked');
    assert.equal(await app.evaluate(async ({ BrowserWindow }) => { const w = new BrowserWindow({ show: false }); try { await w.loadURL('https://example.com'); return 'reached'; } catch (e) { return e.code; } finally { w.destroy(); } }), 'ERR_BLOCKED_BY_CLIENT');
    await until('the refusal is logged', async () => problems.some((x) => x.includes('ERR_BLOCKED_BY_CLIENT')));
    problems.splice(0, problems.length, ...problems.filter((x) => !x.includes('ERR_BLOCKED_BY_CLIENT')));
    step('about; the internet is out of reach');

    // What the preview shows is what comes out: every clip, layer, text and annotation, side by side.
    const sound = { pc: { volume: 1, fadeIn: 0, fadeOut: 0 }, mic: { volume: 1, fadeIn: 0, fadeOut: 0 } };
    const clip = (id, name) => ({ id, name: `${name}.mp4`, start: 1, end: 4, audio: sound });
    const full = { x: 0, y: 0, w: 1, h: 1 };
    await ask('saveEdit', { name: 'Alpha.mp4', edit: {
      clips: [clip(1, 'Alpha'), clip(2, 'Beta'), clip(3, 'Delta'), clip(4, 'Beta'), clip(5, 'Delta')],
      crops: { 'Alpha.mp4': full, 'Beta.mp4': { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, 'Delta.mp4': full }, ratio: 'free', fit: false, sound: { pc: true, mic: true }, volume: { pc: 1, mic: 1 },
      layers: [{ id: 6, name: 'Delta.mp4', start: 0.5, end: 4.5, at: 1, x: 0.6, y: 0.55, w: 0.35, audio: sound.pc }],
      texts: [{ id: 7, text: 'Rising\ntext', at: 3, len: 3, x: 0.3, y: 0.4, size: 0.14, font: 'Georgia', bold: true, color: '#f2c14e', style: 'outline', motion: 'rise' }, { id: 8, text: 'Boxed', at: 7, len: 2.5, x: 0.5, y: 0.8, size: 0.1, font: 'Impact', bold: false, color: '#ffffff', style: 'box', motion: 'fade' }],
      paint: { at: 0.5, len: 9, strokes: [{ tool: 'brush', color: '#ff5a3c', size: 0.02, points: [[0.1, 0.1], [0.3, 0.2], [0.5, 0.1]] }, { tool: 'marker', color: '#4fc08d', size: 0.07, points: [[0.6, 0.2], [0.9, 0.3]] }] },
    } });
    await page.click('[aria-label="Open Alpha"]');
    await until('five clips', async () => await page.locator('.clip').count() === 5);
    await page.click('.tool-list >> text="Annotate"');
    const known = await files(/^Edit.*mp4$/);
    await page.click('text="Export" >> nth=-1');
    const both = await until('second export', async () => (await files(/^Edit.*mp4$/)).filter((f) => !known.includes(f)), 40000);
    const drift = [];
    for (const t of [0.2, 1.5, 2.3, 2.7, 3.2, 3.5, 4.3, 4.5, 4.8, 5.5, 5.9, 6.3, 6.7, 7.2, 7.6, 8.4, 8.7, 9.4, 10.4, 11.9, 12.1, 14.5]) {
      await seekTo(t, 15);
      await wait(350);
      // A click lands on a whole pixel, so compare the export at the moment the playhead really shows.
      const at = await page.evaluate(() => (new DOMMatrix(getComputedStyle(document.querySelector('.head')).transform).e / document.querySelector('.lane').clientWidth) * 15);
      const seen = await page.evaluate(() => { const o = new OffscreenCanvas(160, 90), c = o.getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(document.querySelector('.result'), 0, 0, 160, 90); return [...c.getImageData(0, 0, 160, 90).data].filter((_, i) => i % 4 !== 3); });
      const against = async (when) => {
        const { stdout: made } = await exec(FFMPEG, ['-v', 'error', '-ss', String(when), '-i', path.join(lib, both[0]), '-frames:v', '1', '-vf', 'scale=160:90:flags=area', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
        return seen.reduce((sum, v, i) => sum + Math.abs(v - made[i]), 0) / seen.length;
      };
      // Exactly between two frames, the browser and FFmpeg may each pick a different one; both are right.
      const off = Math.min(await against(at), await against(at - 1 / 60));
      if (off > 6) { await snap(`differs-${t}`); step(`${t} is ${off.toFixed(1)} off, playhead ${at.toFixed(3)}`); }
      drift.push([t, Number(off.toFixed(1))]);
      if (off > 6) { await snap(`differs-${t}`); await run(['-y', '-ss', String(t), '-i', path.join(lib, both[0]), '-frames:v', '1', path.join(shots, `differs-${t}-export.png`)]); step(`${t} is ${off.toFixed(1)} off, playhead ${at.toFixed(3)}`); }
    }
    step(`preview against export, mean difference of 255: ${drift.map((d) => d.join(':')).join(' ')}`);
    assert.ok(drift.every(([, d]) => d <= 6), 'the export looks like the preview');

    // Plays through every cut in real time.
    await seekTo(0, 15);
    const t0 = Date.now();
    await page.click('[aria-label="Play"]');
    await until('playback end', async () => page.locator('[aria-label="Play"]').count(), 21000);
    const took = (Date.now() - t0) / 1000;
    step(`played 15 s in ${took.toFixed(1)} s`);
    assert.ok(took > 14.3 && took < 17.5);
  },

  async panels() {
    await Promise.all([
      run(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=6', '-f', 'lavfi', '-i', 'sine=440:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(lib, 'Clip.mp4')]),
      run(['-f', 'lavfi', '-i', 'testsrc2=s=1600x900', '-frames:v', '1', path.join(lib, 'Old shot.png')]),
    ]);
    await launch();
    const other = path.join(lib, '..', 'shots elsewhere');
    await ask('set', ['shotFolder', other]);
    await press(keys[0], 16);
    const [shot] = await until('screenshot in its own folder', () => files(/^Screenshot.*png$/, other));
    assert.equal((await shotFiles()).length, 0);
    const names = () => page.evaluate(async () => (await cubakosc.ask('list')).map((i) => i.name));
    await until('one library', async () => { const n = await names(); return [shot, 'Old shot.png', 'Clip.mp4'].every((x) => n.includes(x)); });
    const renamed = await ask('rename', { name: shot, base: 'My shot' });
    assert.ok((await files(/^My shot\.png$/, other)).length === 1, `${renamed} stays in its folder`);
    await assert.rejects(ask('rename', { name: 'My shot.png', base: 'Old shot' }), /already/);
    problems.length = 0; // that refusal was wanted
    // A folder that cannot be used must never cost a screenshot.
    await ask('set', ['shotFolder', 'Q:\\nowhere\\shots']);
    await press(keys[0], 16);
    await until('kept anyway', async () => (await shotFiles()).length + (await files(/^Screenshot/)).length === 1);
    await ask('set', ['shotFolder', null]);
    await restoreClipboard();
    step('screenshots go to their own folder and are never lost');

    const box = (s) => page.locator(s).first().boundingBox();
    const dragEdge = async (s, dx, dy) => { const b = await box(s), x = b.x + b.width / 2, y = b.y + b.height / 2; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 }); await page.mouse.move(x + dx, y + dy, { steps: 4 }); await page.mouse.up(); await wait(250); };
    const open = async (name, bar) => { await page.locator('.item', { hasText: name }).locator('button').first().click(); await page.waitForSelector(bar); await wait(900); };
    await open('Clip', '.timeline');
    const before = { side: await box('aside'), tracks: await box('.tracks'), area: await box('.area'), lane: await box('.row-lane.video'), preview: await box('.preview') };
    await dragEdge('.edge.side', -140, 0);
    const preview = await box('.preview');
    assert.ok(preview.width > before.preview.width + 60, `preview ${before.preview.width} to ${preview.width}`);
    await snap('panels-side');
    await dragEdge('.edge.timeline', 0, -120);
    const after = { side: await box('aside'), tracks: await box('.tracks'), area: await box('.area'), lane: await box('.row-lane.video') };
    assert.ok(Math.abs(after.side.width - before.side.width - 140) <= 2, `side ${before.side.width} to ${after.side.width}`);
    assert.ok(Math.abs(after.tracks.height - before.tracks.height - 120) <= 2, `timeline ${before.tracks.height} to ${after.tracks.height}`);
    assert.ok(after.area.width < before.area.width && after.lane.height > before.lane.height + 40, JSON.stringify([before, after]));
    await snap('panels');
    // One kind of row at a time: the others keep their height, and the name stays beside its row.
    const high = async (k) => (await box(`.row-lane[data-row=${k}]`)).height;
    await page.locator('.edge.timeline').dblclick();
    await wait(200);
    const auto = [await high('video'), await high('pc')];
    await dragEdge('.name[data-row=pc] .edge', 0, 50);
    assert.deepEqual([await high('video'), await high('pc')], [auto[0], auto[1] + 50]);
    await dragEdge('.name[data-row=video] .edge', 0, 40);
    assert.deepEqual([await high('video'), await high('pc')], [auto[0] + 40, auto[1] + 50]);
    const [n, l] = [await box('.name[data-row=pc]'), await box('.row-lane[data-row=pc]')];
    assert.deepEqual([n.y, n.height], [l.y, l.height]);
    await dragEdge('.name[data-row=pc] .edge', 0, -300);
    assert.equal(await high('pc'), 22, 'stops at a usable height');
    await dragEdge('.name[data-row=pc] .edge', 0, 60);
    await snap('rows');
    assert.deepEqual((await ask('state')).settings.layout.rows, { pc: 82, video: auto[0] + 40 });
    await page.locator('.name[data-row=pc] .edge').dblclick();
    await page.locator('.name[data-row=video] .edge').dblclick();
    assert.deepEqual([await high('video'), await high('pc')], auto);
    await assert.rejects(ask('set', ['layout', { side: null, timeline: null, rows: { video: 'x' } }]));
    problems.length = 0; // that refusal was wanted
    step('rows resize one kind at a time');

    // Undo and Redo sit in the top bar.
    assert.equal(await page.locator('text="Start over"').count(), 0);
    assert.equal(await page.locator('.editor-bar >> text="Undo"').count() + await page.locator('.transport >> text="Undo"').count(), 1);
    await page.keyboard.press('t');
    await wait(300);
    await page.locator('.editor-bar >> text="Undo"').click();
    await wait(200);
    assert.equal(await page.locator('[data-kind=text]').count(), 0);
    await page.locator('.editor-bar >> text="Redo"').click();
    await wait(200);
    assert.equal(await page.locator('[data-kind=text]').count(), 1);

    // The frame at the playhead, against the same moment of the exported video.
    for (let i = 0; i < 2; i++) await page.keyboard.press('Shift+ArrowRight');
    await page.click('text="Export frame"');
    const [png] = await until('frame saved', () => shotFiles(/^Frame.*png$/));
    const still = path.join(lib, 'Screenshots', png), i = await probe(still);
    assert.deepEqual([i.width, i.height], [1280, 720]);
    await page.locator('.export button.primary').click();
    const [film] = await until('video', () => files(/^Edit.*mp4$/), 30000);
    await fs.copyFile(still, path.join(shots, 'frame.png'));
    const gap = async (at) => { const { stdout } = await exec(FFMPEG, ['-v', 'error', '-ss', String(at), '-i', path.join(lib, film), '-i', still, '-filter_complex', '[0:v]format=gbrp[a];[1:v]format=gbrp[b];[a][b]blend=all_mode=difference,scale=32:18:flags=area,format=gray', '-frames:v', '1', '-f', 'rawvideo', '-'], { encoding: 'buffer' }); return Math.max(...stdout); }; // the worst of 576 areas
    const gaps = [await gap(2), await gap(3), await gap(0)];
    assert.ok(gaps[0] < 12 && gaps[0] * 3 < gaps[1] && gaps[0] * 3 < gaps[2], `differs from the video at 2, 3 and 0 s by ${gaps}`);
    step(`frame saved at full size; differs from the video at 2, 3 and 0 s by ${gaps}`);
    await dragEdge('.edge.timeline', 0, -120);

    // Dragging too far stops at a usable size, and nothing is pushed out of the window.
    await dragEdge('.edge.side', -900, 0);
    await dragEdge('.edge.timeline', 0, -700);
    const area = await box('.area'), fits = await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth);
    assert.ok(area.width >= 400 && area.height >= 120 && fits, JSON.stringify([area, fits, await page.evaluate(() => [document.documentElement.scrollHeight, innerHeight, document.documentElement.scrollWidth, innerWidth])]));
    await snap('panels-most');
    const button = await box('.export button.primary'), aside = await box('aside');
    assert.ok(button.y + button.height <= aside.y + aside.height, 'Export stays in view');
    // The size is kept for the next time, also for pictures; double-click resets it.
    const wide = (await box('aside')).width;
    await page.click('[aria-label="Back to library"]');
    await open('Old shot', 'aside');
    assert.ok(Math.abs((await box('aside')).width - wide) <= 1, 'same width for pictures');
    await page.locator('.edge.side').dblclick();
    await wait(200);
    assert.equal((await box('aside')).width, 300);
    assert.equal((await ask('state')).settings.layout.side, null);
    await page.focus('.edge.side');
    await page.keyboard.press('ArrowLeft');
    assert.equal((await box('aside')).width, 316);
    step('panels resize, stop at the limits, are remembered and reset');

    // A laptop screen at 200%: 960 x 520 is all there is.
    const fit = (size) => app.evaluate(({ BrowserWindow, screen }, area) => {
      screen.realMatching ??= screen.getDisplayMatching;
      const real = screen.getPrimaryDisplay();
      screen.getDisplayMatching = area ? () => ({ ...real, workArea: { ...real.workArea, ...area } }) : screen.realMatching;
      const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('cubakosc://main/'));
      main.emit('moved');
      if (!area) main.setSize(1280, 820);
      return { size: main.getSize(), zoom: main.webContents.getZoomFactor() };
    }, size);
    const small = await fit({ width: 960, height: 520 });
    assert.ok(small.size[0] <= 960 && small.size[1] <= 520, String(small.size));
    await until('the interface shrinks', () => page.evaluate(() => innerWidth >= 1199));
    assert.equal((await fit(null)).zoom, 1);
    step('fits a small screen');
  },

  async audio() {
    await Promise.all([
      run(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=8', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(lib, 'Silent.mp4')]),
      run(['-f', 'lavfi', '-i', 'sine=1000:d=20', '-ac', '2', path.join(lib, 'Song.mp3')]),
      run(['-f', 'lavfi', '-i', 'sine=300:d=2', path.join(lib, 'Voice.wav')]),
    ]);
    await launch();
    await until('listed as audio', async () => (await page.evaluate(() => cubakosc.ask('list'))).filter((i) => i.kind === 'audio').length === 2);
    await page.click('[data-v="audio"]');
    await until('its picture', () => page.evaluate(() => [...document.querySelectorAll('.item img')].length === 2 && [...document.querySelectorAll('.item img')].every((i) => i.naturalWidth > 0)));
    await snap('library-audio');
    await page.click('[aria-label="Open Song"]');
    await until('plays in the library', () => page.evaluate(async () => { const a = document.querySelector('audio.listen'); await a?.play(); return a?.currentTime > 0.2; }));
    await page.click('text="Close"');
    await page.click('[data-v="all"]');
    await page.click('[aria-label="Open Silent"]');
    await page.waitForSelector('.timeline');
    await wait(800);
    const add = async (name) => { await page.click('text="+ Add layer"'); await page.click('.menu >> text="Audio"'); await page.click(`.picker [data-name="${name}"]`); await page.click('dialog >> text="Add layer"'); await page.waitForSelector(`[data-kind=audio][aria-label="Audio, ${name.split('.')[0]}"]`); await wait(300); };
    await add('Song.mp3');
    await add('Voice.wav');
    const edit = async () => { await wait(700); return page.evaluate(() => cubakosc.ask('loadEdit', 'Silent.mp4')); };
    let e = await edit();
    assert.deepEqual(e.audios.map((a) => [a.name, a.at, Math.round(a.end)]), [['Song.mp3', 0, 8], ['Voice.wav', 0, 2]]);
    assert.equal(await page.locator('.row-lane.sound').count(), 2, 'one row each, as they overlap');
    // Move the voice to about 5 s, and trim the song's end to about 4 s.
    const piece = (n) => page.locator(`[data-kind=audio][aria-label="Audio, ${n}"]`).first();
    const pps = (await piece('Voice').boundingBox()).width / 2;
    const slide = async (x, y, dx) => { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y, { steps: 5 }); await page.mouse.move(x + dx, y, { steps: 5 }); await page.mouse.up(); await wait(200); };
    let b = await piece('Voice').boundingBox();
    await slide(b.x + b.width / 2, b.y + b.height / 2, 5 * pps);
    b = await piece('Song').boundingBox();
    await slide(b.x + b.width - 3, b.y + b.height / 2, -4 * pps);
    e = await edit();
    assert.ok(Math.abs(e.audios[1].at - 5) < 0.2 && Math.abs(e.audios[0].end - 4) < 0.2, JSON.stringify(e.audios));
    await piece('Song').click();
    await until('sound panel', () => page.evaluate(() => document.querySelector('aside').textContent.includes('Selected audio')));
    await snap('audio-layer');
    // Both are heard while playing.
    await page.keyboard.press('Home');
    await page.keyboard.press('w');
    await wait(1200);
    assert.ok(await page.evaluate(() => document.querySelectorAll('.stage video').length) === 2, 'audio adds no picture');
    await page.keyboard.press('w');
    step('two audio layers added, moved, trimmed');
    // The meter shows what the export will have, on both sides, and falls when paused.
    const number = async () => Number((await page.textContent('.loudest')).replace('\u2212', '-'));
    const values = () => page.evaluate(() => [...document.querySelectorAll('.level')].map((b) => Number(b.getAttribute('aria-valuenow'))));
    const ruler = await page.locator('.ruler').boundingBox();
    await page.mouse.click(ruler.x + 1, ruler.y + 8);
    await page.click('.loudest');
    await page.keyboard.press('w');
    await wait(700);
    const seen = [];
    for (let i = 0; i < 12; i++) { seen.push(await values()); await wait(100); }
    const sides = seen.map((v) => v[0]).sort((a, b) => a - b).slice(6, 7).concat(seen.map((v) => v[1]).sort((a, b) => a - b).slice(6, 7)); // the usual level
    await snap('meter');
    await page.keyboard.press('w');
    const shownLoud = await number();
    await wait(2500);
    assert.deepEqual(await values(), [-60, -60], 'falls to nothing');
    await page.click('text="Export"').catch(() => {});
    await page.locator('.export button.primary').click().catch(() => {});
    const [out] = await until('export', async () => (await files(/^Edit.*mp4$/)), 40000);
    const loud = async (from, hz) => { const log = await run(['-ss', String(from), '-t', '0.8', '-i', path.join(lib, out), '-af', `bandpass=f=${hz}:w=60,volumedetect`, '-vn', '-f', 'null', '-']); return Number(/max_volume: (-?[\d.]+)/.exec(log)[1]); };
    const real = Number(/max_volume: (-?[\d.]+)/.exec(await run(['-ss', '0.3', '-t', '1', '-i', path.join(lib, out), '-af', 'volumedetect', '-vn', '-f', 'null', '-']))[1]);
    assert.ok(Math.abs(shownLoud - real) < 1.5 && sides.every((v) => Math.abs(v - real) < 2.5), `meter ${shownLoud} (${sides}), export ${real}`);
    step(`meter shows ${shownLoud} dB, the export has ${real} dB`);
    const at = { song1: await loud(1, 1000), song45: await loud(4.4, 1000), voice1: await loud(1, 300), voice55: await loud(5.5, 300) };
    assert.ok(at.song1 > -30 && at.song45 < -45 && at.voice1 < -40 && at.voice55 > -30, JSON.stringify(at));
    step(`export has each sound only where it was put: ${JSON.stringify(at)}`);
    // Split, delete, undo; then a renamed file keeps its place.
    await page.click('[aria-label="Back to library"]');
    await page.waitForSelector('[aria-label="Open Song"]');
    await wait(500);
    const t0 = Date.now();
    await page.evaluate(() => cubakosc.ask('rename', { name: 'Song.mp3', base: 'Tune' }));
    e = await page.evaluate(() => cubakosc.ask('loadEdit', 'Silent.mp4'));
    assert.equal(e.audios[0].name, 'Tune.mp3');
    await page.click('[aria-label="Open Silent"]');
    await page.waitForSelector('[aria-label="Audio, Tune"]');
    await piece('Tune').click({ position: { x: 1.5 * pps, y: 12 } });
    await page.keyboard.press('Delete');
    await wait(300);
    assert.equal(await page.locator('[aria-label="Audio, Tune"]').count(), 0);
    await page.keyboard.press('Control+z');
    await wait(300);
    assert.equal(await page.locator('[aria-label="Audio, Tune"]').count(), 1);
    assert.ok(Date.now() - t0 < 4000, 'nothing covers the timeline');
    step('renamed, reopened, deleted and brought back');
  },

  async image() {
    await run(['-f', 'lavfi', '-i', 'testsrc2=s=1600x900', '-frames:v', '1', path.join(lib, 'Shot.png')]);
    await launch();
    // Slider and list drive the same length.
    await page.locator('.replay-length').fill('45');
    await until('slider saved', async () => (await ask('state')).settings.replaySeconds === 45);
    assert.equal(await page.locator('[aria-label="Replay length"]').evaluate((e) => e.selectedOptions[0].textContent), '45 sec');
    await snap('slider');
    await page.selectOption('[aria-label="Replay length"]', '120');
    await until('list saved', async () => (await ask('state')).settings.replaySeconds === 120);
    assert.equal(await page.inputValue('.replay-length'), '120');
    await page.click('text="File"');
    await wait(200);
    await snap('file-menu');
    await page.click('.menu >> text="Settings"');
    await wait(300);
    await snap('settings');
    const compact = page.locator('label').filter({ hasText: 'Prefer smaller HEVC' });
    await compact.click();
    await until('H.264 selected', async () => (await ask('state')).settings.compactCapture === false);
    await compact.click();
    await until('HEVC preference restored', async () => (await ask('state')).settings.compactCapture === true);
    const limitReplay = page.locator('label').filter({ hasText: 'Limit instant replay' });
    await limitReplay.click();
    await until('replay cap saved', async () => {
      const { settings } = await ask('state');
      return settings.replayLimit30 && settings.fps === 60;
    });
    await limitReplay.click();
    await until('replay cap off', async () => !(await ask('state')).settings.replayLimit30);
    // Numpad shortcuts: refused with Num Lock off, taken alone or with modifiers, and they really fire.
    const row = page.locator('.key').nth(3);
    const type = (init) => row.evaluate((b, i) => { b.focus(); b.click(); b.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...i })); }, init);
    const replayKey = async () => (await ask('state')).settings.keys.replay;
    const was = await replayKey();
    await type({ code: 'Numpad7', key: 'Home' });
    await wait(200);
    assert.equal(await replayKey(), was);
    await type({ code: 'NumpadAdd', key: '+' });
    await until('single numpad key', async () => await replayKey() === 'numadd' && await row.textContent() === 'Num +');
    await type({ code: 'Numpad7', key: '7', ctrlKey: true, altKey: true });
    await until('numpad with modifiers', async () => await replayKey() === 'Ctrl+Alt+num7' && await row.textContent() === 'Ctrl + Alt + Num 7');
    assert.deepEqual((await ask('state')).keyErrors, []);
    await wait(300);
    await press('Num7');
    await until('numpad shortcut fires', async () => app.windows().some((w) => w.url().includes('toast')));
    // Replay is off here, so the shortcut's proof is that exact complaint.
    await until('replay complaint', async () => problems.some((x) => x.includes('Instant replay is off')));
    problems.splice(0, problems.length, ...problems.filter((x) => !x.includes('Instant replay is off')));
    step('numpad shortcuts set and fired');
    const shade = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const light = await shade();
    await page.locator('[aria-label="Appearance"]').selectOption('dark');
    await until('dark appearance', async () => await shade() !== light);
    await snap('settings-dark');
    await page.click('dialog >> text="Done"');
    await page.click('[aria-label="Open Shot"]');
    await page.waitForSelector('.stage canvas');
    await wait(300);
    const b = await page.locator('.stage canvas').boundingBox();
    const at = (x, y) => [b.x + b.width * x, b.y + b.height * y];
    const drag = async (x0, y0, x1, y1) => { await page.mouse.move(...at(x0, y0)); await page.mouse.down(); await page.mouse.move(...at((x0 + x1) / 2, (y0 + y1) / 2)); await page.mouse.move(...at(x1, y1)); await page.mouse.up(); };
    // Zoom towards a point: it must stay under the pointer. Dragging outside the crop then moves the picture.
    const spot = at(0.25, 0.25), where = async () => { const c = await page.locator('.stage canvas').boundingBox(); return [(spot[0] - c.x) / c.width, (spot[1] - c.y) / c.height, c.width]; };
    await page.mouse.move(...spot);
    for (let k = 0; k < 4; k++) await page.mouse.wheel(0, -100);
    await until('zoomed in', async () => (await where())[2] > b.width * 2.3);
    const held = await where();
    assert.ok(Math.abs(held[0] - 0.25) < 0.01 && Math.abs(held[1] - 0.25) < 0.01, `zoom drifted to ${held}`);
    await page.mouse.down({ button: 'middle' }); await page.mouse.move(spot[0] - 80, spot[1] - 40); await page.mouse.up({ button: 'middle' });
    assert.ok((await where())[0] > 0.26, 'middle drag moves the picture');
    // Drawing while zoomed lands where the pointer is.
    await page.click('[data-tool=box]');
    await page.mouse.move(spot[0], spot[1]); await page.mouse.down(); await page.mouse.move(spot[0] + 60, spot[1] + 50); await page.mouse.up();
    await snap('zoom');
    await page.keyboard.press('Control+z');
    await page.click('text="Fit" >> nth=-1');
    assert.ok(Math.abs((await where())[2] - b.width) < 1, 'Fit restores the size');
    step('zoom holds the point, moves, and resets');
    await page.click('[data-tool=arrow]'); await drag(0.4, 0.7, 0.55, 0.5);
    await page.click('[data-tool=box]'); await drag(0.55, 0.3, 0.7, 0.48);
    await page.click('[data-tool=blur]'); await drag(0.3, 0.1, 0.45, 0.3);
    await page.click('[data-tool=text]'); await page.mouse.click(...at(0.35, 0.8)); await page.keyboard.type('Look here'); await page.keyboard.press('Enter');
    await page.click('[data-tool=move]'); await drag(0.62, 0.4, 0.6, 0.6);
    await page.click('text="1:1"');
    await page.click('[data-tool=crop]');
    await snap('image-editor');
    await page.click('text="Save as PNG"');
    const [out] = await until('saved picture', () => shotFiles(/^Edit.*png$/));
    const i = await probe(path.join(lib, 'Screenshots', out));
    assert.deepEqual([i.width, i.height], [900, 900]);
    await fs.copyFile(path.join(lib, 'Screenshots', out), path.join(shots, 'image-export.png'));
    await page.click('text="Fit with bars"');
    await page.click('text="Copy or drag"');
    await until('1600x1600 on the clipboard', async () => await pasted() === '1600x1600');
    await restoreClipboard();
    step('drew, cropped to 1:1, saved, copied with bars');

    await page.selectOption('[aria-label="Picture format"]', 'jpg');
    await page.click('text="Save as JPG"');
    await until('saved JPG', () => shotFiles(/^Edit.*jpg$/));
    await snap('image-export-buttons');

    // Right click on a shape selects it and offers what can be done with it; the picture has its own menu.
    const S = await page.locator('.stage').boundingBox();
    const right = (x, y) => page.mouse.click(S.x + S.width * x, S.y + S.height * y, { button: 'right' });
    const shapes = async () => { await wait(100); await until('saved', async () => await page.locator('output.saved').textContent() === 'Saved'); return (await ask('loadEdit', 'Shot.png')).picture.items; };
    const n = (await shapes()).length;
    await right(0.37, 0.2);
    await snap('menu-shape');
    await page.click('.menu >> text="Duplicate"');
    assert.equal((await shapes()).length, n + 1);
    await page.keyboard.press('Control+z');
    await right(0.37, 0.2);
    await page.click('.menu >> text="Bring to front"');
    assert.equal((await shapes()).at(-1).type, 'blur');
    await right(0.37, 0.2);
    await page.click('.menu >> text="Delete"');
    assert.equal((await shapes()).length, n - 1);
    // With the button set to JPG, asking for PNG still gives PNG.
    const pngs = (await shotFiles(/^Edit.*png$/)).length;
    await right(0.95, 0.9);
    await page.click('.menu >> text="Save as PNG"');
    await until('PNG from the menu', async () => (await shotFiles(/^Edit.*png$/)).length === pngs + 1);
    step('right-click menus in the picture editor');

    // The library shows the edit, at once after leaving, and the original again when everything is undone.
    const card = () => page.evaluate(async () => { const i = document.querySelector('[data-name="Shot.png"] .open img'); i.loading = 'eager'; await i.decode(); return [i.naturalWidth, i.naturalHeight]; });
    const leave = async () => { await page.click('[aria-label="Back to library"]'); await page.waitForSelector('[data-name="Shot.png"] .open img'); };
    const before = await fs.stat(path.join(lib, 'Shot.png'));
    await leave();
    assert.deepEqual(await card(), [480, 480]);
    await snap('image-thumbnail');
    await page.click('[aria-label="Open Shot"]');
    await page.waitForSelector('.tool-list');
    await page.click('text="Crop to fill"');
    await page.click('text="16:9"');
    await leave();
    assert.deepEqual(await card(), [480, 270]);
    assert.equal(await ask('rename', { name: 'Shot.png', base: 'Shot two' }), 'Shot two.png');
    assert.ok((await ask('list')).find((i) => i.name === 'Shot two.png').look, 'the look follows a rename');
    await ask('rename', { name: 'Shot two.png', base: 'Shot' });
    await ask('saveEdit', { name: 'Shot.png', edit: { picture: { items: [], crop: { x: 0, y: 0, w: 1, h: 1 }, ratio: 'free', fit: false } }, look: null });
    assert.equal((await ask('list')).find((i) => i.name === 'Shot.png').look, undefined);
    assert.equal((await fs.stat(path.join(lib, 'Shot.png'))).mtimeMs, before.mtimeMs, 'the original is untouched');
    step('the thumbnail follows the edit and the original stays');
  },
  /** Shapes, brush, eraser, text looks and the movable tools panel, in both editors. */
  async design() {
    await Promise.all([run(['-f', 'lavfi', '-i', 'color=c=0x336699:s=1600x900', '-frames:v', '1', '-y', path.join(lib, 'Picture.png')]),
      run(['-f', 'lavfi', '-i', 'color=c=0x336699:s=1280x720:r=30:d=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-y', path.join(lib, 'Clip.mp4')])]);
    await launch();
    await page.click('[aria-label="Open Picture"]');
    await page.waitForSelector('.tool-list');
    await wait(400);
    const saved = async (name) => { await wait(150); await until('saved', () => page.evaluate(() => document.querySelector('.saved').textContent === 'Saved')); return ask('loadEdit', name); };
    const items = async () => (await saved('Picture.png')).picture.items;
    const spot = async (sel, x, y) => { const b = await page.locator(sel).boundingBox(); return [b.x + b.width * x, b.y + b.height * y]; };
    const pull = async (sel, a, b, key) => {
      await page.mouse.move(...await spot(sel, ...a)); await page.mouse.down();
      if (key) await page.keyboard.down(key);
      await page.mouse.move(...await spot(sel, ...b), { steps: 8 }); await page.mouse.up();
      if (key) await page.keyboard.up(key);
    };
    const S = '.stage';
    const names = await page.locator('[data-shape]').evaluateAll((all) => [...new Set(all.map((b) => b.dataset.shape))]);
    for (const [i, id] of names.entries()) {
      await page.keyboard.press('r');
      await page.evaluate(() => document.activeElement.blur());
      if (await page.locator('.handles').isVisible()) { await page.keyboard.press('v'); await page.mouse.click(...await spot(S, 0.99, 0.99)); await page.keyboard.press('r'); }
      await page.click(`[data-shape=${id}]:visible`);
      const x = 0.05 + (i % 6) * 0.155, y = 0.06 + Math.floor(i / 6) * 0.26;
      await pull(S, [x, y], [x + 0.12, y + 0.2]);
    }
    let all = await items();
    assert.deepEqual(all.map((i) => i.shape ?? i.type), names, 'every shape');
    assert.equal(all[0].size, 1, 'shapes start thin');
    await page.locator('[aria-label=Width]').fill('300');
    await page.keyboard.press('Enter');
    all = await items();
    assert.ok(Math.abs(all.at(-1).x2 - all.at(-1).x1 - 300) < 1.5, 'an exact width');
    await page.click('.shapes >> text="Filled"');
    assert.equal((await items()).at(-1).fill, true);
    await page.keyboard.press('d');
    for (const y of [0.7, 0.85]) await pull(S, [0.06, y], [0.4, y]);
    assert.deepEqual((await items()).slice(-2).map((i) => i.type), ['stroke', 'stroke']);
    await page.keyboard.press('e');
    await pull(S, [0.2, 0.8], [0.2, 0.9]);
    all = await items();
    assert.equal(all.filter((i) => i.type === 'stroke').length, 1, 'the eraser takes one stroke');
    await snap('design-shapes');
    await page.keyboard.press('t');
    await page.mouse.click(...await spot(S, 0.5, 0.68));
    await page.keyboard.type('Shadow and outline');
    await page.keyboard.press('Enter');
    await page.locator('.look [aria-label=Outline]').fill('0.2');
    await page.locator('.look [aria-label=Shadow]').fill('0.8');
    await page.locator('textarea[aria-label=Words]').fill('Dressed\ntwice');
    await page.locator('textarea[aria-label=Words]').blur();
    await page.click('[aria-label^="Background colour"]');
    await page.click('.color-panel [aria-label="#F2C14E"]');
    await snap('design-text');
    await page.keyboard.press('Escape');
    const t = (await items()).at(-1);
    assert.deepEqual([t.text, t.look.line, t.look.shadow, t.look.back, t.look.backColor], ['Dressed\ntwice', 0.2, 0.8, 1, '#f2c14e']);
    step('pictures: shapes, brush, eraser and text looks');

    const dock = async (side) => { await page.click('[aria-label="Move this panel"]'); await page.locator('.menu').last().locator(`text="${side}"`).click(); await wait(250); };
    const sits = () => page.evaluate(() => { const [a, p, b] = ['.area', 'aside', '.editor-body'].map((q) => document.querySelector(q).getBoundingClientRect()); return { left: p.left < a.left, top: p.top < a.top, w: p.width, h: p.height, in: p.right <= b.right + 1 && p.bottom <= b.bottom + 1, area: [a.width, a.height] }; });
    for (const [label, name] of [['Move to the left', 'left'], ['Move to the top', 'top'], ['Move to the bottom', 'bottom'], ['Detach', 'float']]) {
      await dock(label);
      const at = await sits();
      assert.ok(at.in && at.area[0] > 300 && at.area[1] > 120, `${name}: ${JSON.stringify(at)}`);
      await snap(`design-${name}`);
    }
    // Dragging its bar: to a side it docks, elsewhere it floats.
    const drag = async (x, y) => { await page.mouse.move(...await spot('.panel-bar', 0.4, 0.5)); await page.mouse.down(); await page.mouse.move(...await spot('.editor-body', x, y), { steps: 6 }); await wait(60); };
    await drag(0.01, 0.5);
    await snap('design-drag');
    await page.mouse.up();
    assert.equal((await ask('state')).settings.layout.dock.image, 'left');
    await drag(0.5, 0.4);
    await page.mouse.up();
    assert.equal((await ask('state')).settings.layout.dock.image, 'float');
    await dock('Move to the right');
    await page.click('[aria-label="Back to library"]');
    step('the tools panel moves, floats and docks');

    await page.click('[aria-label="Open Clip"]');
    await page.waitForSelector('.ruler');
    await wait(400);
    // Video tools match the picture editor: Crop, Select, Arrow, Shapes, Annotate (Brush + Eraser only), Text, Blur, Sound.
    assert.deepEqual(await page.locator('.video-tools button').allTextContents(), ['Crop', 'Select', 'Arrow', 'Shapes', 'Annotate', 'Text', 'Blur', 'Sound']);
    await page.click('.video-tools [data-tool=paint]');
    assert.deepEqual(await page.locator('[aria-label="Annotate tool"] button').allTextContents(), ['Brush', 'Eraser']);

    await page.keyboard.press('u');
    await pull('.glass', [0.1, 0.15], [0.35, 0.55]);
    await page.keyboard.press('u'); // deselect previous shape before picking the next shape, just like the picture editor
    await page.click('[data-shape=oval]:visible');
    await pull('.glass', [0.45, 0.15], [0.6, 0.5], 'Shift');
    await page.keyboard.press('u');
    await page.click('[data-shape=star]:visible');
    await page.click('.shapes >> text="Filled" >> visible=true');
    await pull('.glass', [0.7, 0.15], [0.9, 0.55]);
    // Arrow and Blur on video.
    await page.keyboard.press('a');
    await pull('.glass', [0.15, 0.75], [0.4, 0.65]);
    await page.keyboard.press('Shift+B');
    await pull('.glass', [0.5, 0.65], [0.75, 0.85]);
    await page.locator('[aria-label=Strength]').fill('4');
    await page.locator('[aria-label=Rotation]').fill('15');
    let clipEdit = await saved('Clip.mp4');
    let strokes = clipEdit.paints[0].strokes;
    assert.deepEqual(strokes.map((s) => s.shape ?? s.tool), ['rect', 'oval', 'star', 'arrow']);
    assert.equal(clipEdit.blurs.length, 1);
    assert.deepEqual([clipEdit.blurs[0].size, clipEdit.blurs[0].angle], [4, 15]);
    const [a, b] = strokes[1].points;
    assert.ok(Math.abs((b[0] - a[0]) * 16 / 9 - (b[1] - a[1])) < 0.01, 'Shift draws a circle');
    // Select tool selects and scales/rotates an existing shape; eraser removes shapes/arrows but leaves blurs.
    await page.keyboard.press('v');
    await page.mouse.click(...await spot('.glass', 0.1, 0.35));
    assert.equal(await page.locator('.handles').isVisible(), true, 'Select shows handles on video shapes');
    await page.keyboard.press('Shift+E');
    await page.mouse.click(...await spot('.glass', 0.1, 0.35));
    await page.mouse.click(...await spot('.glass', 0.62, 0.75)); // over blur: must keep blur
    clipEdit = await saved('Clip.mp4');
    assert.equal(clipEdit.paints[0].strokes.length, 3);
    assert.equal(clipEdit.blurs.length, 1, 'eraser leaves blurs alone');
    await page.keyboard.press('u');
    await snap('design-video');
    await page.keyboard.press('t');
    await page.locator('.look [aria-label=Outline]').fill('0.2');
    await wait(200);
    await snap('design-video-text');
    await dock('Move to the bottom');
    assert.ok((await sits()).in);
    await snap('design-video-bottom');
    await dock('Detach');
    await snap('design-video-float');
    await dock('Move to the right');
    await page.click('[aria-label="Back to library"]');
    step('video: unified tools, shapes, arrow, blur, select handles, text looks and movable panel');

    // Projects can mix videos and images on the timeline, plus image layers and blur export!
    await page.click('text="File"');
    await page.click('.menu >> text="New project"');
    await page.click('.picker button:has-text("Clip")');
    await page.click('.picker button:has-text("Picture")');
    await page.click('text="Create project"');
    await until('mixed project open', async () => await page.locator('.clip').count() === 2);
    assert.equal(await page.locator('.clip.still').count(), 1, 'still image clip on timeline');
    // Add Picture as an image overlay layer too, plus a blur.
    await page.click('text="+ Add layer"');
    await page.click('.menu >> text="Image"');
    await page.click('.picker button:has-text("Picture")');
    await page.click('dialog >> text="Add layer"');
    await page.waitForSelector('.piece.layer');
    await page.keyboard.press('Shift+B');
    await pull('.glass', [0.2, 0.2], [0.45, 0.45]);
    assert.equal(await page.locator('.piece.blur').count(), 1, 'blur row on timeline');
    await snap('design-mixed-project');
    const had = await files(/^Edit.*mp4$/);
    await page.click('text="Export" >> nth=-1');
    const [mixedOut] = await until('mixed project exported', async () => (await files(/^Edit.*mp4$/)).filter((f) => !had.includes(f)), 40000);
    const mixedInfo = await probe(path.join(lib, mixedOut));
    assert.ok(Math.abs(mixedInfo.duration - 8) < 0.2, `mixed project duration ${mixedInfo.duration}`);
    step(`mixed video+image project exported (${mixedInfo.duration.toFixed(1)}s)`);
  },
  async tools() {
    await run(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=6', '-f', 'lavfi', '-i', 'sine=440:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-y', path.join(lib, 'Clip.mp4')]);
    await run(['-f', 'lavfi', '-i', 'color=c=0x336699:s=800x600', '-frames:v', '1', '-y', path.join(lib, 'Picture.png')]);
    await run(['-f', 'lavfi', '-i', "color=c=white:s=800x600,format=gray,geq=lum='if(mod(floor(X/2),2),255,0)'", '-frames:v', '1', '-y', path.join(lib, 'Lines.png')]);
    const own = path.join(dir, 'my exports');
    await fs.mkdir(own, { recursive: true });
    await launch();
    page.setDefaultTimeout(8000);
    await page.click('[aria-label="Open Clip"]');
    await page.waitForSelector('.ruler');
    const edit = async () => { await until('saved', () => page.evaluate(() => document.querySelector('.saved').textContent === 'Saved')); return ask('loadEdit', 'Clip.mp4'); };
    const box = () => page.locator('.glass').boundingBox();
    await wait(600);

    // The brush ring follows the pointer at the size that is painted.
    await page.keyboard.press('3');
    let b = await box();
    await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5);
    const ring = async () => (await page.locator('.ring').boundingBox())?.width;
    const thin = await ring();
    await page.keyboard.down('Shift');
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -100);
    await page.keyboard.up('Shift');
    await page.keyboard.press(']');
    const thick = await ring();
    assert.ok(Math.abs(thick - (0.012 + 7 * 0.004) * b.height) < 2.5, `ring ${thick} of ${b.height}`);
    assert.ok(thick > thin * 2);
    await snap('tools-ring');
    // A square drawn on the picture.
    const corners = [[0.42, 0.35], [0.42 + 0.3 * 9 / 16, 0.35], [0.42 + 0.3 * 9 / 16, 0.65], [0.42, 0.65], [0.42, 0.35]].map(([x, y]) => [b.x + x * b.width, b.y + y * b.height]);
    await page.mouse.move(...corners[0]);
    await page.mouse.down();
    for (const c of corners.slice(1)) await page.mouse.move(...c, { steps: 8 });
    await page.mouse.up();
    step(`ring ${thin.toFixed(0)} px, then ${thick.toFixed(0)} px`);

    // Text catches on the middle, unless Alt is held.
    await page.keyboard.press('t');
    await page.locator('textarea[aria-label=Words]').fill('Hello');
    await page.locator('textarea[aria-label=Words]').blur();
    b = await box();
    const dragText = async (to) => {
      const { x, y } = (await edit()).texts[0];
      await page.mouse.move(b.x + x * b.width, b.y + y * b.height);
      await page.mouse.down();
      await page.mouse.move(b.x + to[0] * b.width, b.y + to[1] * b.height, { steps: 5 });
      await snap('tools-snap');
      await page.mouse.up();
      return (await edit()).texts[0];
    };
    let text = await dragText([0.505, 0.2]);
    assert.ok(Math.abs(text.x - 0.5) < 1e-6, `text at ${text.x}`);
    await page.keyboard.down('Control');
    text = await dragText([0.507, 0.2]);
    await page.keyboard.up('Control');
    assert.ok(Math.abs(text.x - 0.5) > 0.004, 'Ctrl moves freely');
    step('text snaps');

    // Another shape of frame: what lies on it keeps its shape and its place on the picture.
    const onPicture = (e) => {
      const c = e.crops['Clip.mp4'], bars = e.fit && e.ratio === '1:1', W = c.w * 1280, H = bars ? W : c.h * 720, Y = c.y * 720 - (H - c.h * 720) / 2;
      const p = e.paints[0].strokes[0].points.map(([x, y]) => [c.x * 1280 + x * W, Y + y * H]), xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), e.paints[0].strokes[0].size * H, e.texts[0].size * H];
    };
    const same = (x, y, what) => x.forEach((v, i) => assert.ok(Math.abs(v - y[i]) < 1.5, `${what}: ${x.map(Math.round)} became ${y.map(Math.round)}`));
    const before = onPicture(await edit());
    assert.ok(Math.abs(before[2] - before[3]) < 6, 'a square to begin with');
    await page.keyboard.press('1');
    await page.click('text="1:1"');
    same(before, onPicture(await edit()), 'cropped to 1:1');
    await wait(300);
    await snap('tools-frame');
    // The Frame tab shows the paint over the source, where it is in the result.
    const red = await page.evaluate(([x, y]) => {
      const c = document.querySelector('.above'), a = c.getBoundingClientRect(), s = document.querySelector('.stage').getBoundingClientRect();
      const px = ((s.left + (x / 1280) * s.width - a.left) / a.width) * c.width, py = ((s.top + (y / 720) * s.height - a.top) / a.height) * c.height;
      return [...c.getContext('2d').getImageData(px, py, 1, 1).data];
    }, [before[0], before[1] + before[3] / 2]);
    assert.deepEqual(red, [255, 90, 60, 255]);
    await page.click('text="Fit with bars"');
    same(before, onPicture(await edit()), 'with bars');
    await page.click('text="Crop to fill"');
    await page.click('text="9:16"');
    same(before, onPicture(await edit()), 'cropped to 9:16');
    await page.keyboard.press('Shift+G');
    await page.keyboard.press('g');
    await until('guides', async () => { const { guides } = (await ask('state')).settings; return guides.safe && guides.grid; });
    await wait(400);
    await snap('tools-guides');
    await page.keyboard.press('1');
    await page.click('text="16:9"');
    same(before, onPicture(await edit()), 'back to 16:9');
    step('paint and text keep their shape and place in every frame');

    // Exports go where the user says. The guides are on screen, and must not be in the picture.
    await ask('set', ['exportTo', own]);
    await page.keyboard.press('Home');
    await page.keyboard.press('2');
    await wait(300);
    await page.keyboard.press('Control+Shift+E');
    const [withGuides] = await until('frame in my folder', () => files(/^Frame.*png$/, own));
    await page.keyboard.press('g');
    await page.keyboard.press('Shift+G');
    await until('guides off', async () => !(await ask('state')).settings.guides.grid);
    await wait(1100);
    await page.keyboard.press('Control+Shift+E');
    const second = await until('second frame', async () => (await files(/^Frame.*png$/, own)).find((f) => f !== withGuides));
    const bytes = await Promise.all([withGuides, second].map((f) => fs.readFile(path.join(own, f))));
    assert.ok(bytes[0].equals(bytes[1]), 'guides change nothing in the export');
    assert.deepEqual(await shotFiles(/^Frame/), []);

    // In and out points: only that part is exported, to the file chosen in the dialog.
    const goTo = async (s) => { await page.keyboard.press('Home'); for (let i = 0; i < s; i++) await page.keyboard.press('Shift+ArrowRight'); };
    await goTo(1);
    await page.keyboard.press('i');
    await goTo(3);
    await page.keyboard.press('o');
    await goTo(2);
    await page.keyboard.press('m');
    await page.locator('textarea[aria-label=Comment]').fill('Fix the title here');
    await page.keyboard.press('Enter');
    const marked = await edit();
    assert.deepEqual([marked.span.in, marked.span.out].map(Math.round), [1, 3]);
    assert.deepEqual(marked.markers.map((m) => [Math.round(m.at), m.text]), [[2, 'Fix the title here']]);
    await wait(300);
    const place = async (q) => page.locator(q).first().boundingBox();
    const [label, flag, paintBar] = [await place('.name[data-row=marker]'), await place('.piece.mark'), await place('.piece.paint')];
    assert.ok(Math.abs(label.y - flag.y) < 3 && flag.y + flag.height <= paintBar.y + 1, 'markers have a row of their own');
    await snap('tools-timeline');
    await ask('set', ['exportTo', 'ask']);
    const chosen = path.join(own, 'Final cut.mp4');
    await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, chosen);
    await page.keyboard.press('Control+E');
    await until('export', () => files(/^Final cut\.mp4$/, own), 40000);
    const made = await probe(chosen);
    assert.ok(Math.abs(made.duration - 2) < 0.12, `exported ${made.duration} s`);
    // Choosing the video being edited must not destroy it.
    const original = (await fs.stat(path.join(lib, 'Clip.mp4'))).size;
    await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, path.join(lib, 'Clip.mp4'));
    await page.keyboard.press('Control+E');
    await page.waitForSelector('.notice:has-text("part of this work")');
    assert.equal((await fs.stat(path.join(lib, 'Clip.mp4'))).size, original);
    problems.splice(0, problems.length, ...problems.filter((x) => !/part of this work/.test(x)));
    step('exported 2 s to a chosen file; the original is safe');

    // A project copy, and a key changed in Settings.
    await page.click('text="Save as project"');
    await page.locator('input[aria-label="Project name"]').fill('My project');
    await page.keyboard.press('Enter');
    await until('project', () => files(/^My project\.cubakosc$/, path.join(lib, 'Projects')));
    await page.click('text="File"');
    await page.click('.menu >> text="Settings"');
    await page.click('text="Editing shortcuts"');
    await page.click('[aria-label^="Split what is selected at the playhead:"]');
    await page.keyboard.press('k');
    await page.click('[aria-label^="Add a marker:"]');
    await page.keyboard.press('i');
    await wait(300);
    await snap('tools-shortcuts');
    assert.deepEqual((await ask('state')).settings.shortcuts, { split: 'K', marker: 'I', setIn: '' });
    await page.click('dialog:has(.shortcuts) .primary');
    await page.click('dialog .primary');
    await goTo(4);
    await page.keyboard.press('s');
    assert.equal((await edit()).clips.length, 1);
    await page.keyboard.press('k');
    assert.equal((await edit()).clips.length, 2);
    step('project saved, keys changed');

    // Quitting straight after a change, in the middle of typing, loses nothing.
    await goTo(2);
    await page.keyboard.press('t');
    await page.locator('textarea[aria-label=Words]').fill('Last words');
    await app.evaluate(({ app: a }) => { setTimeout(() => a.quit(), 0); });
    await app.waitForEvent('close');
    await launch();
    await page.click('[aria-label="Open Clip"]');
    await page.waitForSelector('.ruler');
    assert.ok((await ask('loadEdit', 'Clip.mp4')).texts.some((x) => x.text === 'Last words'));
    await page.click('[aria-label="Back to library"]');

    // Pictures: keys, and the same saving.
    await page.click('[aria-label="Open Picture"]');
    await page.waitForSelector('.tool-list');
    await wait(400);
    await page.keyboard.press('r');
    const s = await page.locator('.stage').boundingBox();
    await page.mouse.move(s.x + s.width * 0.2, s.y + s.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(s.x + s.width * 0.6, s.y + s.height * 0.6, { steps: 4 });
    await page.mouse.up();
    await app.evaluate(({ app: a }) => { setTimeout(() => a.quit(), 0); });
    await app.waitForEvent('close');
    await launch();
    const kept = (await ask('loadEdit', 'Picture.png')).picture;
    assert.equal(kept.items[0].type, 'box');
    await page.click('[aria-label="Open Picture"]');
    await page.waitForSelector('.tool-list');
    await wait(300);
    // Shapes: sliders, handles and the colour panel.
    const shape = async (n = 0) => { await until('saved', () => page.evaluate(() => document.querySelector('.saved').textContent === 'Saved')); return (await ask('loadEdit', 'Picture.png')).picture.items[n]; };
    const S = await page.locator('.stage').boundingBox(), spot = (x, y) => [S.x + S.width * x, S.y + S.height * y];
    const pull = async (from, to) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps: 5 }); await page.mouse.up(); };
    const middle = async (q) => { const r = await page.locator(q).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
    await page.keyboard.press('v');
    await page.mouse.click(...spot(0.4, 0.4));
    await page.locator('[aria-label=Thickness]').fill('7.5');
    await page.locator('[aria-label=Scale]').fill('0.5');
    await page.locator('[aria-label=Rotation]').fill('45');
    let it = await shape();
    assert.deepEqual([it.size, it.scale, it.angle], [7.5, 0.5, 45]);
    await pull(await middle('.handles .turn'), spot(0.4, 0.1));
    it = await shape();
    assert.ok(Math.abs(it.angle) <= 1, `turned to ${it.angle}`);
    const corner = await middle('.handles .se'), c0 = spot(0.4, 0.4);
    await pull(corner, [c0[0] + (corner[0] - c0[0]) * 2, c0[1] + (corner[1] - c0[1]) * 2]);
    it = await shape();
    assert.ok(Math.abs(it.scale - 1) < 0.03, `scaled to ${it.scale}`);
    const right = await middle('.handles .e');
    await pull(right, [right[0] + 60, right[1]]);
    const wide = await shape();
    assert.ok(wide.x2 - wide.x1 > it.x2 - it.x1 + 40 && Math.abs(wide.x1 - it.x1) < 1, 'the side stretches');
    await page.click('.color .now:visible');
    await page.locator('.hex').fill('12ab9f');
    await page.keyboard.press('Enter');
    await page.click('.color-panel >> text="Keep"');
    await until('own swatch', async () => (await ask('state')).settings.swatches[0] === '#12ab9f');
    assert.equal((await shape()).color, '#12ab9f');
    const wheel = await page.locator('.wheel').boundingBox();
    await page.locator('[aria-label=Brightness]').fill('100');
    await pull([wheel.x + 100, wheel.y + 100], [wheel.x + 199, wheel.y + 100]); // the right edge is hue 90, full strength
    assert.match((await shape()).color, /^#(7[c-f]|8[0-3])ff0[0-7]$/);
    await snap('tools-color');
    await page.keyboard.press('Escape');
    await until('panel closed', async () => !(await page.locator('.color-panel').count()));
    await page.keyboard.press('a');
    await pull(spot(0.15, 0.85), spot(0.4, 0.75));
    await page.keyboard.press('t');
    await page.mouse.click(...spot(0.55, 0.75));
    await page.keyboard.type('Turned');
    await page.keyboard.press('Enter');
    for (let i = 0; i < 6; i++) await page.keyboard.press('=');
    for (let i = 0; i < 4; i++) await page.keyboard.press(',');
    const words = await shape(2);
    assert.ok(words.scale > 1.7 && words.angle === -20);
    await wait(200);
    await snap('tools-picture');
    // What is under a blur must be gone, also when it is turned and hangs over the edge.
    await page.click('[aria-label="Back to library"]');
    await page.click('[aria-label="Open Lines"]');
    await page.waitForSelector('.tool-list');
    await wait(400);
    const L = await page.locator('.stage').boundingBox(), on = (x, y) => [L.x + L.width * x, L.y + L.height * y];
    await page.keyboard.press('b');
    await pull(on(0.5, 0.3), on(1.02, 0.7));
    await page.locator('[aria-label=Rotation]').fill('20');
    await ask('set', ['exportTo', own]);
    await page.click('text="Save as PNG"');
    const [blurred] = await until('blurred picture', () => files(/^Edit.*png$/, own));
    const { stdout: px } = await exec(FFMPEG, ['-v', 'error', '-i', path.join(own, blurred), '-vf', 'format=gray,crop=200:2:600:299', '-f', 'rawvideo', '-'], { encoding: 'buffer' });
    const spread = Math.max(...px) - Math.min(...px);
    assert.ok(spread < 70, `stripes of 255 are left at ${spread}`);
    step(`shapes scale, turn and stretch; colours; stripes under a blur keep ${spread} of 255`);
    step('nothing is lost on closing, in videos and pictures');
  },
  async sound() {
    // PC sound: a 1 kHz tone. Microphone: bursts of three tones with pauses, over steady noise. Music: 5 kHz.
    const talk = "aevalsrc='0.12*(sin(2*PI*310*t)+sin(2*PI*720*t)+sin(2*PI*1900*t))*lt(mod(t,2),1.2)':s=48000:d=8", noise = 'anoisesrc=c=white:a=0.02:s=2:r=48000:d=8';
    await run(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=8', '-f', 'lavfi', '-i', 'sine=1000:d=8:r=48000', '-f', 'lavfi', '-i', talk, '-f', 'lavfi', '-i', noise, '-filter_complex', '[2:a][3:a]amix=inputs=2:normalize=0[m]',
      '-map', '0:v', '-map', '1:a', '-map', '[m]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', '-metadata:s:a:0', 'handler_name=PC audio', '-metadata:s:a:1', 'handler_name=Microphone', path.join(lib, 'Talk.mp4')]);
    await run(['-f', 'lavfi', '-i', 'sine=5000:d=8:r=48000', path.join(lib, 'Music.wav')]);
    const level = async (file, from, len, band = '', track = 0) => Number(/mean_volume: (-?[\d.]+)/.exec(await run(['-ss', String(from), '-t', String(len), '-i', file, '-map', `0:a:${track}`, '-af', `${band && `bandpass=f=${band}:w=60,bandpass=f=${band}:w=60,`}volumedetect`, '-f', 'null', '-']))[1]);
    await launch();
    page.setDefaultTimeout(8000);
    await page.click('[aria-label="Open Talk"]');
    await page.waitForSelector('.ruler');
    await page.click('text="+ Add layer"');
    await page.click('.menu >> text="Audio"');
    await page.click('.picker [data-name="Music.wav"]');
    await page.click('dialog >> text="Add layer"');
    await page.waitForSelector('[data-kind=audio][aria-label="Audio, Music"]');
    const edit = async () => { await until('saved', () => page.evaluate(() => document.querySelector('.saved').textContent === 'Saved')); return ask('loadEdit', 'Talk.mp4'); };
    const exportNow = async () => {
      const had = await files(/^Edit.*mp4$/);
      await page.keyboard.press('Control+E');
      return path.join(lib, await until('export', async () => (await files(/^Edit.*mp4$/)).find((f) => !had.includes(f)), 40000));
    };
    await wait(1100);

    // The microphone alone is cleaned; the music row and the PC sound of the clip are muted.
    await page.locator('.piece[data-kind=mic]').click();
    await page.click('text="Sound"');
    await page.click('.choices >> text="Strong"');
    await until('cleaned', () => page.locator('text=/^Ready/').count(), 20000);
    await snap('sound-clean');
    await page.locator('.name[data-row=audio] input').click();
    await page.locator('.piece[data-kind=pc]').click();
    await page.click('.transport >> text="Mute"');
    let e = await edit();
    assert.deepEqual([e.clips[0].audio.pc.muted, !!e.clips[0].audio.mic.muted, e.audios[0].audio.muted, e.clips[0].audio.mic.clean, e.clips[0].audio.pc.clean ?? 'off'], [true, false, true, 'strong', 'off']);
    await snap('sound-muted');
    const talkFile = path.join(lib, 'Talk.mp4'), first = await exportNow();
    const was = { pause: await level(talkFile, 3.4, 0.5, '', 1), talk: await level(talkFile, 2.2, 0.8, 720, 1) }, now = { pause: await level(first, 3.4, 0.5), talk: await level(first, 2.2, 0.8, 720) };
    assert.ok(now.pause < was.pause - 18, `noise ${was.pause} dB became ${now.pause}`);
    assert.ok(Math.abs(now.talk - was.talk) < 1.5, `voice ${was.talk} dB became ${now.talk}`);
    const gone = [await level(first, 2.2, 0.8, 1000), await level(first, 2.2, 0.8, 5000)];
    assert.ok(gone.every((v) => v < -60), `muted sounds are left at ${gone}`);
    // Cleaned sound stays in step with the picture.
    const starts = async (file, track) => { // when the second and third burst begin, in ms
      const { stdout } = await exec(FFMPEG, ['-v', 'error', '-i', file, '-map', `0:a:${track}`, '-ac', '1', '-ar', '48000', '-f', 's16le', '-'], { encoding: 'buffer', maxBuffer: 1e8 });
      return [2, 4].map((at) => { let i = Math.round((at - 0.15) * 48000); while (Math.abs(stdout.readInt16LE(i * 2)) < 5000) i++; return i / 48 - at * 1000; });
    };
    const [a, b] = await Promise.all([starts(talkFile, 1), starts(first, 0)]);
    assert.ok(a.every((v, i) => Math.abs(b[i] - v) < 8), `bursts began at ${a} ms, now ${b}`);
    step(`noise in a pause ${was.pause} dB, then ${now.pause}; voice ${was.talk}, then ${now.talk}; start ${a.map(Math.round)} ms, then ${b.map(Math.round)}; muted sounds ${gone}`);

    // The preview says the same: in a pause only the cleaned microphone is left.
    const peak = async () => { await page.keyboard.press('Home'); await page.click('.loudest'); await page.keyboard.press('w'); await wait(1000); await page.keyboard.press('w'); return Number((await page.textContent('.loudest')).replace('\u2212', '-')); };
    const talking = await peak();
    await page.locator('.piece[data-kind=mic]').click();
    await page.keyboard.press('Shift+M');
    await page.click('.loudest');
    const nothing = await peak();
    assert.ok(talking > -20 && !(nothing > -60), `preview ${talking} dB, all muted ${nothing}`);
    await page.keyboard.press('Shift+M');

    // Everything back on, with the voice enhanced. A quiet voice becomes about as loud as -16 LUFS.
    await page.click('.choices:visible >> text="Off"');
    await page.click('text=/^Enhance voice/');
    await until('enhanced', () => page.locator('text=/^Ready/').count(), 20000);
    await wait(1100);
    const second = await exportNow(), loud = Number([...(await run(['-i', second, '-af', 'ebur128', '-f', 'null', '-'])).matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)[1]);
    assert.ok(Math.abs(loud + 16) < 2, `${loud} LUFS`);
    await page.locator('.name[data-row=audio] input').click();
    e = await edit();
    assert.equal(e.audios[0].audio.muted, false);
    step(`preview ${talking} dB, muted ${nothing}; enhanced voice at ${loud} LUFS`);

    // Screenshots only on the clipboard.
    await ask('set', ['saveShots', false]);
    await press(keys[0], 16);
    await until('1920x1080 on the clipboard', async () => await pasted() === '1920x1080');
    await wait(500);
    assert.deepEqual([await shotFiles().catch(() => []), (await ask('list')).filter((f) => /^Screenshot/.test(f.name)).length], [[], 0]);
    await ask('set', ['saveShots', true]);
    await press(keys[0], 16);
    await until('a saved screenshot', async () => (await shotFiles().catch(() => [])).length === 1);
    await until('its copy', async () => await pasted() === '1920x1080');
    await restoreClipboard();
    step('a screenshot that is only copied leaves no file; switched back on, it is saved');
  },
  // Cutting single tracks, the playhead, the magnet, the keys, colours, volume, copies, and files dropped in.
  async cuts() {
    const outside = path.join(dir, 'Holiday');
    await fs.mkdir(outside);
    const tone = ['-f', 'lavfi', '-i', 'sine=440:d=9', '-f', 'lavfi', '-i', 'sine=880:d=9', '-map', '0', '-map', '1', '-map', '2', '-metadata:s:a:0', 'handler_name=PC audio', '-metadata:s:a:1', 'handler_name=Microphone', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac'];
    await Promise.all([
      run(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=9', ...tone, path.join(lib, 'Take.mp4')]),
      run(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(outside, 'Beach.mp4')]),
      run(['-f', 'lavfi', '-i', 'sine=300:d=2', path.join(outside, 'Waves.mp3')]),
    ]);
    await fs.writeFile(path.join(outside, 'notes.txt'), 'x');
    await launch();
    await until('Take listed', () => page.locator('[aria-label="Open Take"]').count());

    // Files dropped on the library. The drop is a real one, with paths, through the browser's own drag.
    const cdp = await page.context().newCDPSession(page);
    const drop = async (...names) => {
      const data = { items: [], files: names, dragOperationsMask: 1 };
      for (const type of ['dragEnter', 'dragOver']) await cdp.send('Input.dispatchDragEvent', { type, x: 500, y: 300, data });
      const shown = await page.evaluate(() => document.body.classList.contains('dropping'));
      await cdp.send('Input.dispatchDragEvent', { type: 'drop', x: 500, y: 300, data });
      return shown;
    };
    assert.equal(await drop(outside), true, 'the window says it takes files');
    await until('imported', async () => await page.locator('.item').count() === 2 && page.locator('h2:text-is("From Holiday")').count());
    assert.deepEqual((await files(/./, path.join(lib, 'Imported'))).filter((n) => /mp/.test(n)).sort(), ['Beach.mp4', 'Waves.mp3']);
    assert.deepEqual((await files(/./, outside)).sort(), ['Beach.mp4', 'Waves.mp3', 'notes.txt'], 'the originals stay');
    await snap('imported');
    await page.click('text="Captured"');
    assert.deepEqual(await page.locator('.item').evaluateAll((l) => l.map((x) => x.dataset.name)), ['Take.mp4']);
    // A file that is already in the library is not copied again. The page cannot bring in a path by itself.
    await drop(path.join(lib, 'Take.mp4'));
    await wait(500);
    assert.deepEqual(await files(/^Take/), ['Take.mp4']);
    assert.equal(await page.evaluate(() => window.cubakosc.ask('takeIn', ['C:\\Windows\\win.ini']).then(() => 'done', () => 'refused')), 'refused');
    problems.length = 0;
    // Renamed, it still knows where it came from.
    await ask('rename', { name: 'Beach.mp4', base: 'Shore' });
    assert.deepEqual((await ask('list')).filter((i) => i.imported).map((i) => [i.name, path.basename(i.source)]).sort(), [['Shore.mp4', 'Holiday'], ['Waves.mp3', 'Holiday']]);
    step('dropped folder: copied in, in its own tab, under where it came from');

    await page.click('[aria-label="Open Take"]');
    await page.waitForSelector('.clip');
    const box = async (sel, i = 0) => page.locator(sel).nth(i).boundingBox();
    const ruler = await box('.ruler'), px = ruler.width / 9, x = (s) => ruler.x + s * px;
    const count = async () => [await page.locator('.piece.clip').count(), await page.locator('[data-kind=pc]').count(), await page.locator('[data-kind=mic]').count()].join(' ');
    const now = async () => Number(/0:([\d.]+) \//.exec(await page.locator('.transport output').textContent())[1]);
    const length = async () => Number(/\/ 0:([\d.]+)/.exec(await page.locator('.transport output').textContent())[1]);
    const at = async (s) => { await page.mouse.click(x(s), ruler.y + 10); await wait(80); };
    const place = async (s) => { const v = await now(); assert.ok(Math.abs(v - s) < 0.11, `the playhead is at ${v}, not ${s}`); };
    const pressed = () => page.locator('.piece[aria-pressed=true]').evaluateAll((l) => l.map((e) => e.dataset.kind).join());

    // Only what is selected is cut.
    await at(3);
    await page.locator('.piece.clip').click({ position: { x: 5 * px, y: 20 } });
    await place(3);
    await page.keyboard.press('s');
    assert.equal(await count(), '2 1 1');
    assert.equal(await pressed(), 'clip');
    await page.locator('[data-kind=pc]').click({ position: { x: 7 * px, y: 10 } });
    await at(5);
    await page.keyboard.press('s');
    assert.equal(await count(), '2 2 1');
    await at(7);
    await page.keyboard.press('Control+k');
    assert.equal(await count(), '3 3 2');
    await snap('cuts');
    await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
    assert.equal(await count(), '1 1 1');
    // Cutting the picture out of the middle leaves the sound whole.
    await page.locator('.piece.clip').click({ position: { x: 1 * px, y: 20 } });
    for (const s of [3, 6]) { await at(s); await page.keyboard.press('s'); }
    assert.equal(await count(), '3 1 1');
    await page.locator('.piece.clip').nth(1).click();
    await place(6);
    await page.keyboard.press('Delete');
    assert.equal(await count(), '2 1 1');
    assert.equal(await length(), 9);
    await page.keyboard.press('Control+z');
    // Every piece has its own colour.
    const tints = await page.locator('.piece.clip').evaluateAll((l) => l.map((e) => getComputedStyle(e.querySelector('span')).backgroundColor));
    assert.equal(new Set(tints).size, 3, `colours ${tints}`);
    // The cut is remembered.
    await page.keyboard.press('Control+s'); await wait(200);
    await page.click('[aria-label="Back to library"]');
    await page.click('[aria-label="Open Take"]');
    await page.waitForSelector('.clip');
    assert.equal(await count(), '3 1 1');
    step('cuts only what is selected; colours; reopened');

    // Clicks elsewhere leave the playhead. Sliding it catches on the cut, but not with the magnet off.
    await at(1);
    await page.locator('.piece.clip').nth(1).click(); await place(1);
    await page.locator('[data-kind=mic]').click({ position: { x: 5 * px, y: 10 } }); await place(1);
    const slideTo = async (s) => { await page.mouse.move(x(1), ruler.y + 10); await page.mouse.down(); await page.mouse.move(x(2), ruler.y + 10, { steps: 3 }); await page.mouse.move(s, ruler.y + 10, { steps: 3 }); await page.mouse.up(); await wait(100); return page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.head')).transform).e); };
    assert.ok(Math.abs(await slideTo(x(3) + 5) - 3 * px) < 0.6, 'caught on the cut');
    await page.keyboard.press('Shift+S');
    assert.ok(Math.abs(await slideTo(x(3) + 5) - 3 * px - 5) < 0.6, 'free without the magnet');
    assert.equal((await ask('state')).settings.magnet, false);
    await page.click('.transport >> text="Magnet"');
    assert.equal((await ask('state')).settings.magnet, true);
    // Trimming shows the edge, but the playhead stays.
    await at(1);
    const c = await box('.piece.clip', 2);
    await page.mouse.move(c.x + c.width - 4, c.y + 30); await page.mouse.down(); await page.mouse.move(c.x + c.width - 4 - px, c.y + 30, { steps: 4 });
    const line = await page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.head')).transform).e);
    await page.mouse.up();
    assert.ok(Math.abs(line - px) < 3, 'the playhead stays while trimming');
    await place(1);
    await page.keyboard.press('Control+z');
    step('playhead and magnet');

    // Z, X, C zoom. Q plays backwards, E forwards.
    const wide = async () => (await box('.ruler')).width, w0 = await wide();
    await page.keyboard.press('x'); await page.keyboard.press('x');
    const w2 = await wide();
    await page.keyboard.press('z');
    const w1 = await wide();
    assert.ok(w2 > w1 && w1 > w0, `${w0} ${w1} ${w2}`);
    await page.keyboard.press('c');
    assert.ok(Math.abs(await wide() - w0) < 1);
    await at(5);
    await page.keyboard.press('q');
    const t0 = Date.now(), from = await now();
    await until('backwards', async () => await now() < 3.6, 6000);
    const pace = (from - await now()) / ((Date.now() - t0) / 1000);
    assert.ok(pace > 0.7 && pace < 1.25, `backwards at ${pace}`);
    await page.keyboard.press('e');
    const turned = await now();
    await until('forwards again', async () => await now() > turned + 0.5, 5000);
    await page.keyboard.press('w');
    const stopped = await now(); await wait(300);
    assert.equal(await now(), stopped);
    await at(0.6);
    await page.keyboard.press('q');
    await until('stops at the start', async () => await now() === 0 && page.locator('[aria-label="Play"]').count(), 4000);
    step(`backwards at ${pace.toFixed(2)}x, and forwards from there`);
    // Pressed again it goes faster, up to 3 times. W pauses, and the next start is at normal speed.
    const paceOf = async (key, times, start) => {
      await at(start);
      for (let k = 0; k < times; k++) await page.keyboard.press(key);
      await wait(400);
      const sign = await page.locator('.speed').isVisible() ? await page.textContent('.speed') : '', a = await page.evaluate(() => [performance.now(), document.querySelector('.transport output').textContent]);
      await wait(1200);
      const b = await page.evaluate(() => [performance.now(), document.querySelector('.transport output').textContent]), sec = (s) => Number(/0:([\d.]+) \//.exec(s)[1]);
      if (times === 3 && key === 'e') await snap('speed');
      await page.keyboard.press('w');
      const still = await now(); await wait(150);
      assert.equal(await now(), still, 'W pauses');
      return [sign, (sec(b[1]) - sec(a[1])) / ((b[0] - a[0]) / 1000)];
    };
    const paces = [];
    for (const [key, times, start, sign, want] of [['e', 1, 1, '', 1], ['e', 2, 1, '2\u00d7', 2], ['e', 3, 1, '3\u00d7', 3], ['e', 5, 1, '3\u00d7', 3], ['q', 2, 8, '\u22122\u00d7', -2], ['q', 3, 8, '\u22123\u00d7', -3]]) {
      const [shown, v] = await paceOf(key, times, start);
      paces.push(v.toFixed(2));
      assert.equal(shown, sign);
      assert.ok(Math.abs(v - want) < 0.3 * Math.abs(want), `${key} pressed ${times} times plays at ${v}`);
    }
    step(`speeds ${paces.join(', ')}`);

    // Space closes the gap, also right after a button was clicked.
    const had = await count(), long = await length();
    await page.locator('.piece.clip').nth(1).click();
    await page.click('.transport >> text="Ripple"'); await page.click('.transport >> text="Ripple"');
    await page.keyboard.press('Space');
    await until('ripple deleted', async () => await length() < long - 1);
    await page.keyboard.press('Control+z');
    assert.equal(await count(), had);

    // The volume moves in small steps, and the wave with it.
    await page.locator('[data-kind=pc]').click({ position: { x: 1 * px, y: 10 } });
    assert.equal(await page.locator('.tabs >> text="Clean"').count(), 0);
    assert.ok(await page.locator('aside >> text="Remove background noise"').isVisible(), 'Clean is under Sound');
    const loud = page.locator('[aria-label="Volume"]'), wave = () => page.locator('[data-kind=pc]').first().evaluate((e) => parseFloat(getComputedStyle(e).backgroundSize.split(' ')[1].replace(/^calc\(/, '')) + getComputedStyle(e).getPropertyValue('--loud'));
    assert.equal(await loud.getAttribute('step'), '0.01');
    const high = await wave();
    await loud.evaluate((e) => { e.value = '0.37'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.notEqual(await wave(), high);
    assert.equal(await page.locator('[data-kind=pc]').first().evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--loud'))), 0.37);
    await loud.evaluate((e) => e.dispatchEvent(new Event('change', { bubbles: true })));
    await snap('volume');
    step('volume in small steps, with the wave');

    // The cogwheel: settings and shortcuts for editing.
    await page.click('.transport [aria-label="Editing settings and shortcuts"]');
    await page.selectOption('[aria-label="Keep a copy of the edit"]', '15');
    assert.equal((await ask('state')).settings.autosave, 15);
    await snap('controls');
    await page.click('dialog >> text="Give every cut piece its own colour"');
    assert.equal((await ask('state')).settings.pieceColors, false);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.tinted').count(), 0);

    // A copy to go back to.
    await page.click('text="Versions"');
    await page.click('.menu >> text="Keep a copy now"');
    await until('copy', async () => (await ask('versions', 'Take.mp4')).length === 1);
    const then = await count();
    await page.locator('.piece.clip').nth(2).click();
    await page.keyboard.press('Space');
    await until('changed', async () => await count() !== then);
    await page.click('text="Versions"');
    await snap('versions');
    await page.locator('.menu button').nth(1).click();
    await until('went back', async () => await page.locator('.piece.clip').count() === 3);
    assert.equal(await count(), then);
    assert.equal((await ask('versions', 'Take.mp4')).length, 2, 'the edit before going back is kept too');
    // And the timer does it by itself.
    await page.evaluate(() => { const real = Date.now; Date.now = () => real() + 16 * 60000; });
    await page.locator('.piece.clip').nth(0).click();
    await page.keyboard.press('Delete');
    await until('timed copy', async () => (await ask('versions', 'Take.mp4')).length === 3, 9000);
    assert.equal(await page.evaluate(() => window.cubakosc.ask('restoreVersion', { name: 'Take.mp4', id: '..\\..\\x' }).then(() => 'done', () => 'refused')), 'refused');
    problems.length = 0;
    step('copies: by hand, timed, and back');

    // Dropped while editing, a video joins the timeline and a sound becomes a layer.
    const clips = await page.locator('.piece.clip').count();
    await fs.copyFile(path.join(outside, 'Beach.mp4'), path.join(outside, 'Dunes.mp4'));
    await drop(path.join(outside, 'Dunes.mp4'), path.join(outside, 'Waves.mp3'));
    await until('on the timeline', async () => await page.locator('.piece.clip').count() === clips + 1 && await page.locator('[data-kind=audio]').count() === 1);
    // A layer is cut without touching what is under it.
    const before = await count(), a = await box('[data-kind=audio]');
    await page.mouse.click(a.x + a.width - 10, a.y + 10);
    const r = await box('.ruler');
    await page.mouse.click(a.x + a.width / 2, r.y + 10);
    await page.keyboard.press('s');
    assert.deepEqual([await count(), await page.locator('[data-kind=audio]').count()], [before, 2]);
    await snap('cuts-end');
    step('dropped on the timeline; a layer cut alone');

    // Text and annotations are cut like everything else.
    const edit = async () => { await page.keyboard.press('Control+s'); await wait(150); return ask('loadEdit', 'Take.mp4'); };
    const rulerAt = async (s) => { const q = await box('.ruler'), end = await length(); await page.mouse.click(q.x + (s / end) * q.width, q.y + 10); await wait(80); return q.width / end; };
    const bar = async (kind, i = 0) => { await page.locator(`[data-kind=${kind}]`).nth(i).scrollIntoViewIfNeeded(); return box(`[data-kind=${kind}]`, i); }, n = (kind) => page.locator(`[data-kind=${kind}]`).count();
    await page.keyboard.press('c');
    let scale = await rulerAt(1);
    await page.click('.transport', { position: { x: 3, y: 24 } });
    await page.keyboard.press('t');
    await page.keyboard.type('One');
    await page.fill('[aria-label="Font"]', 'georg');
    assert.ok(await page.locator('.fonts [role=option]').count() < 6, 'the list is searched');
    await snap('fonts');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('text="Rise"').count(), 0);
    await page.click('.look >> text="Outline"');
    await snap('text-switches');
    let e1 = await edit();
    assert.deepEqual([e1.texts[0].font, e1.texts[0].look.line, 'motion' in e1.texts[0]], ['Georgia', 0.1, false]);
    await page.click('.look >> text="Outline"');
    assert.equal((await edit()).texts[0].look.line, 0);
    await rulerAt(2);
    await page.locator('[data-kind=text]').click();
    await page.keyboard.press('s');
    assert.equal(await n('text'), 2);
    e1 = await edit();
    const { len: l0, at: a0 } = e1.texts[0];
    assert.ok(Math.abs(e1.texts[1].at - a0 - l0) < 1e-6 && Math.abs(l0 + e1.texts[1].len - 3) < 1e-6, 'the two halves meet');
    await page.click('.tool-list >> text="Annotate"');
    const glass = await box('.glass');
    await page.mouse.move(glass.x + 40, glass.y + 40); await page.mouse.down(); await page.mouse.move(glass.x + 120, glass.y + 90, { steps: 5 }); await page.mouse.up();
    assert.equal(await n('paint'), 1);
    await page.keyboard.press('s');
    assert.equal(await n('paint'), 2);
    step('text and annotations are cut; fonts are searched; styles switch on and off');

    // Copy and paste: a text, an annotation, a sound of the clip, and a clip.
    await page.locator('[data-kind=text]').first().click();
    await page.keyboard.press('Control+c');
    await rulerAt(4);
    await page.keyboard.press('Control+v');
    assert.equal(await n('text'), 3);
    e1 = await edit();
    assert.ok(Math.abs(e1.texts[2].at - 4) < 0.1 && e1.texts[2].text === 'One' && e1.texts[2].id !== e1.texts[0].id);
    await page.locator('[data-kind=paint]').first().click();
    await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v');
    assert.equal(await n('paint'), 3);
    const sounds = await n('audio');
    await page.locator('[data-kind=mic]').first().click();
    await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v');
    assert.equal(await n('audio'), sounds + 1);
    assert.equal((await edit()).audios.at(-1).only, 'mic');
    const long0 = await length(), clips0 = await n('clip'), first = await page.locator('.piece.clip').first().getAttribute('aria-label');
    await page.locator('.piece.clip').first().click();
    await page.keyboard.press('Control+c');
    await page.keyboard.press('End');
    await page.keyboard.press('Control+v');
    assert.equal(await n('clip'), clips0 + 1);
    assert.ok(await length() > long0 + 0.5);
    assert.equal(await page.locator('.piece.clip').last().getAttribute('aria-label').then((v) => v.replace(/^Clip \d+/, '')), first.replace(/^Clip \d+/, ''));
    // In the middle of a clip it goes in between, and what follows moves along with its layers.
    await page.keyboard.press('Control+z');
    const late = (await edit()).texts[2].at;
    await rulerAt(3.5);
    await page.keyboard.press('Control+v');
    assert.equal(await n('clip'), clips0 + 2);
    assert.ok((await edit()).texts[2].at > late + 0.5, 'the text stays with its picture');
    await page.keyboard.press('Control+z');
    // Cut takes it away, and it can come back.
    await page.locator('[data-kind=text]').last().click();
    const texts = await n('text');
    await page.keyboard.press('Control+x');
    assert.equal(await n('text'), texts - 1);
    await page.keyboard.press('Control+v');
    assert.equal(await n('text'), texts);
    // While typing the same keys are for the words.
    await page.locator('textarea[aria-label=Words]').click();
    await page.keyboard.press('Control+a'); await page.keyboard.press('Control+v');
    assert.equal(await n('text'), texts);
    await page.keyboard.press('Control+z');
    await page.click('.transport', { position: { x: 3, y: 24 } });
    step('copy, cut and paste');

    // Alt and drag leaves the original and moves a copy: on the timeline and on the picture.
    await page.keyboard.press('Control+z');
    const altDrag = async (b, dx, dy = 0) => { const X = b.x + b.width / 2, Y = b.y + b.height / 2; await page.keyboard.down('Alt'); await page.mouse.move(X, Y); await page.mouse.down(); await page.mouse.move(X + dx / 2, Y + dy / 2, { steps: 3 }); await page.mouse.move(X + dx, Y + dy, { steps: 3 }); await page.mouse.up(); await page.keyboard.up('Alt'); await wait(100); };
    for (const kind of ['text', 'paint', 'audio']) {
      const had = (await edit())[`${kind}s`], b = await bar(kind);
      await altDrag(b, 1.5 * scale);
      const has = (await edit())[`${kind}s`];
      assert.equal(has.length, had.length + 1, kind);
      assert.deepEqual(has.slice(0, had.length).map((q) => q.at), had.map((q) => q.at), 'the originals stay');
    }
    const c4 = await n('clip'), lastClip = await bar('clip', c4 - 1);
    await altDrag(await bar('clip'), lastClip.x + lastClip.width - (await bar('clip')).x);
    assert.equal(await n('clip'), c4 + 1);
    const micBar = await bar('mic'), tunes = await n('audio');
    await altDrag(micBar, scale);
    assert.equal(await n('audio'), tunes + 1);
    e1 = await edit();
    await page.click('.tool-list >> text="Text"');
    await rulerAt(e1.texts[0].at + 0.2);
    const g2 = await box('.glass'), before2 = e1.texts.length;
    await altDrag({ x: g2.x + e1.texts[0].x * g2.width - 5, y: g2.y + e1.texts[0].y * g2.height - 5, width: 10, height: 10 }, 0, -g2.height * 0.3);
    e1 = await edit();
    assert.equal(e1.texts.length, before2 + 1);
    assert.ok(e1.texts.at(-1).y < e1.texts[0].y - 0.2);
    await snap('copies');
    step('Alt and drag makes copies');

    // The new kinds come out of an export, one microphone alone among them.
    await page.click('text="Export" >> nth=-1');
    const [out] = await until('export', () => files(/^Edit.*mp4$/), 40000);
    assert.ok(Math.abs((await probe(path.join(lib, out))).duration - await length()) < 0.2);
    // The font stays for the next video, also after the app was closed. What was copied can be pasted there.
    await page.locator('[data-kind=text]').first().click();
    await page.keyboard.press('Control+c');
    await page.click('[aria-label="Back to library"]');
    await page.click('text="Imported"');
    await page.click('[aria-label="Open Dunes"]');
    await page.waitForSelector('.clip');
    await page.keyboard.press('Control+v');
    await until('pasted elsewhere', async () => await n('text') === 1);
    assert.match(await page.textContent('.brand small'), /^v\d+\.\d+\.\d+$/);
    await app.close();
    await launch();
    await page.click('text="Imported"');
    await page.click('[aria-label="Open Shore"]');
    await page.waitForSelector('.clip');
    await page.keyboard.press('t');
    assert.equal(await page.inputValue('[aria-label="Font"]'), 'Georgia');
    step('exported; pasted in another video; the font is remembered');
  },

  async playback() {
    const make = (name, ...codec) => run(['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=4', '-f', 'lavfi', '-i', 'sine=440:d=4:r=48000', ...codec, path.join(lib, name)]);
    await Promise.all([make('Normal.mp4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'), make('Surround.mp4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'ac3'),
      make('Old.mp4', '-c:v', 'mpeg4', '-c:a', 'aac'), make('Phone.mp4', '-c:v', 'libx265', '-tag:v', 'hvc1', '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p', '-c:a', 'aac')]);
    const video = () => page.evaluate(() => { const v = document.querySelector('video.front'); return { copy: v.src.includes('/play/'), time: v.currentTime, wide: v.videoWidth, sound: v.webkitAudioDecodedByteCount > 0 }; });
    const note = () => page.evaluate(() => { const n = document.querySelector('.copy-note'); return n.hidden ? '' : n.textContent; });
    const plays = async (name, copy) => {
      await page.click(`[aria-label="Open ${name}"]`);
      await page.waitForSelector('.ruler');
      await page.keyboard.press('w');
      if (copy) { await until(`a copy of ${name}`, async () => (await video()).copy, 20000); await until('no note', async () => !await note()); }
      await page.keyboard.press('Home');
      if (await page.locator('[aria-label="Play"]').count()) await page.keyboard.press('w');
      await wait(1500);
      const v = await video();
      assert.ok(v.time > 0.8 && v.wide === 1280 && v.sound && v.copy === copy, `${name}: ${JSON.stringify(v)}`);
      await page.reload();
      await page.waitForSelector('.library');
    };
    await launch();
    await plays('Normal', false);
    await plays('Surround', true);
    await plays('Old', true);
    // A file that cannot be converted either says so, instead of doing nothing.
    await page.click('[aria-label="Open Normal"]');
    await page.waitForSelector('.ruler');
    await page.evaluate(() => { const v = document.querySelector('video.front'); Object.defineProperty(v, 'videoWidth', { get: () => 0 }); });
    await until('it is said', async () => /does not play on this PC/.test(await note()), 20000);
    await snap('playback-note');
    step('normal video plays as it is; AC-3 sound and MPEG-4 play from a copy; what still fails is said');
    // Without the graphics card, HEVC has no picture of its own.
    await ask('set', ['gpuVideo', false]);
    await app.close();
    await launch();
    assert.ok(await app.evaluate(({ app: a }) => a.commandLine.hasSwitch('disable-accelerated-video-decode')));
    await plays('Normal', false);
    await plays('Phone', true);
    step('without the graphics card, normal video plays and HEVC plays from a copy');
  },

  async library() {
    const names = ['A.mp4', 'B.mp4', 'C.mp4', 'D.mp4', 'E.mp4'];
    await run(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(lib, 'A.mp4')]);
    for (const n of names.slice(1)) await fs.copyFile(path.join(lib, 'A.mp4'), path.join(lib, n));
    for (const [i, n] of names.entries()) await fs.utimes(path.join(lib, n), new Date(), new Date(Date.now() - (9 - i) * 60000));
    await launch();
    await until('pictures', () => page.evaluate(() => document.querySelectorAll('.item img').length === 5 && [...document.querySelectorAll('.item img')].every((i) => i.naturalWidth > 0)));

    // Another Windows program that takes files, and a real mouse.
    const log = path.join(dir, 'dropped.txt'), script = path.join(dir, 'target.ps1');
    await fs.writeFile(script, `Add-Type -AssemblyName System.Windows.Forms
$f = New-Object Windows.Forms.Form -Property @{ Text = 'Drop here'; StartPosition = 'Manual'; Left = 1100; Top = 200; Width = 400; Height = 400; TopMost = $true; AllowDrop = $true }
$f.Add_DragEnter({ $_.Effect = 'Copy' })
$f.Add_DragDrop({ [IO.File]::WriteAllText('${log}', "$($_.AllowedEffect)|" + ($_.Data.GetData('FileDrop') -join '|')) })
$f.Add_Shown({ [Console]::Out.WriteLine('ready') })
[Windows.Forms.Application]::Run($f)`);
    flash = spawn('powershell', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script]);
    await new Promise((r) => flash.stdout.once('data', r));
    const user32 = koffi.load('user32.dll'), move = user32.func('bool __stdcall SetCursorPos(int x, int y)'), button = user32.func('void __stdcall mouse_event(uint32_t f, uint32_t x, uint32_t y, uint32_t d, uintptr_t e)');
    const where = user32.func('bool __stdcall GetCursorPos(_Out_ int32_t* p)'), was = new Int32Array(2), at = new Int32Array(2);
    where(was);
    const content = await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('index.html'));
      w.unmaximize(); w.setBounds({ x: 0, y: 0, width: 1060, height: 800 }); w.setAlwaysOnTop(true); w.show();
      globalThis.gap = 0; let last = Date.now();
      setInterval(() => { globalThis.gap = Math.max(globalThis.gap, Date.now() - last); last = Date.now(); }, 20);
      return w.getContentBounds();
    });
    await wait(500);
    const dragTo = async (name, x, y, hold = 600, again = 3, from = `[data-name="${name}"] .open`) => {
      let touched = false;
      await fs.rm(log, { force: true });
      const b = await page.locator(from).boundingBox();
      const sx = Math.round(content.x + b.x + b.width / 2), sy = Math.round(content.y + b.y + b.height / 2);
      try {
        move(sx, sy); await wait(100);
        button(2, 0, 0, 0, 0); await wait(100);
        for (let i = 1; i <= 25; i++) { move(Math.round(sx + (x - sx) * i / 25), Math.round(sy + (y - sy) * i / 25)); await wait(30); }
        for (const end = Date.now() + hold; Date.now() < end; await wait(15)) move(x, y); // whoever is at the PC may touch the mouse
      } finally { where(at); touched = at[0] !== x || at[1] !== y; button(4, 0, 0, 0, 0); await wait(400); move(was[0], was[1]); } // Windows drops where the pointer is a moment later
      if (touched && again) await dragTo(name, x, y, hold, again - 1, from); // someone moved the mouse
    };
    const dropped = async () => { const [effect, ...f] = (await until('dropped', () => fs.readFile(log, 'utf8').catch(() => ''))).split('|'); return { effect, files: f.map((p) => path.basename(p)).sort() }; };
    await app.evaluate(() => { globalThis.gap = 0; });
    await dragTo('A.mp4', 1300, 400);
    const one = await dropped();
    assert.deepEqual(one.files, ['A.mp4']);
    assert.ok(!/Move/.test(one.effect), one.effect);
    step(`dragged one file into another program (${one.effect})`);
    assert.equal(await page.locator('.editor').count(), 0);

    // The picture editor's button takes the edited picture out as a file, in the chosen format, and changes nothing here.
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('index.html')).restore(); });
    await run(['-f', 'lavfi', '-i', 'testsrc2=s=1600x900', '-frames:v', '1', path.join(lib, 'Look.png')]);
    await ask('saveEdit', { name: 'Look.png', edit: { picture: { items: [], crop: { x: 0, y: 0, w: 0.5, h: 0.5 }, ratio: 'free', fit: false } } });
    await page.waitForSelector('[aria-label="Open Look"]');
    await page.click('[aria-label="Open Look"]');
    await page.waitForSelector('.out');
    const had = (await ask('list')).length;
    for (const type of ['png', 'jpg']) {
      await page.selectOption('[aria-label="Picture format"]', type);
      await dragTo('', 1300, 400, 600, 3, '.out > button');
      const got = await dropped(), file = (await fs.readFile(log, 'utf8')).split('|')[1], size = await probe(file);
      assert.deepEqual(got.files, [`Look edited.${type}`]);
      assert.ok(!/Move/.test(got.effect), got.effect);
      assert.deepEqual([size.width, size.height], [800, 450]);
    }
    assert.equal((await ask('list')).length, had, 'nothing was added to the library');
    assert.equal(await page.evaluate(() => document.querySelector('.out > button').matches(':active')), false, 'the button is let go');
    await snap('image-after-drag');
    step('dragged the edited picture out of the editor as PNG and JPG');
    await page.click('[aria-label="Back to library"]');
    await fs.rm(path.join(lib, 'Look.png'));
    await until('picture gone from the library', () => page.evaluate(() => !document.querySelector('[data-name="Look.png"]')));
    await wait(800); // the list redraws once more when the folder settles

    // A drag must not hold up a recording, however long it takes.
    await ask('record');
    const { startedAt } = await until('recording', async () => (await ask('state')).recording);
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('index.html')).restore(); globalThis.gap = 0; });
    await wait(500);
    await dragTo('A.mp4', 1300, 400, 3000);
    await dropped();
    const gap = await app.evaluate(() => globalThis.gap), length = (Date.now() - startedAt) / 1000;
    await ask('record');
    const [rec] = await until('recording saved', () => files(/^Recording.*mp4$/));
    const { duration } = await probe(path.join(lib, rec));
    step(`recorded ${duration.toFixed(1)} s through a drag of ${length.toFixed(1)} s; longest pause ${gap} ms`);
    assert.ok(gap < 500, `paused ${gap} ms`);
    assert.ok(Math.abs(duration - length) < 1.5);
    await until('its picture', () => page.evaluate((n) => document.querySelector(`[data-name="${n}"] img`)?.naturalWidth > 0, rec));
    await fs.rm(path.join(lib, rec));
    await until('listed', async () => await page.locator('.item').count() === 5);

    // A web page, as Google Drive or a chatbot is, has to see what kind of file it gets.
    const shots0 = path.join(lib, 'Screenshots'), whereIs = (n) => path.join(/png$/.test(n) ? shots0 : lib, n);
    await run(['-f', 'lavfi', '-i', 'testsrc2=s=640x360', '-frames:v', '1', path.join(shots0, 'Picture.png')]);
    await until('listed', () => page.locator('[data-name="Picture.png"]').count());
    const edge = await chromium.launch({ channel: 'msedge', headless: false, args: ['--window-position=1100,200', '--window-size=600,600'] });
    try {
      const web = await edge.newPage({ viewport: null });
      await web.setContent('<body style="margin:0;height:100vh">Drop</body>');
      await web.evaluate(() => { addEventListener('dragover', (e) => e.preventDefault()); addEventListener('drop', async (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; const b = new Uint8Array(await f.arrayBuffer()); window.got = [f.name, f.type, b.length]; }); });
      for (const move of [false, true]) {
        await ask('set', ['dragMove', move]);
        for (const [name, type] of [['A.mp4', 'video/mp4'], ['Picture.png', 'image/png']]) {
          await web.evaluate(() => { window.got = null; });
          flash.kill(); // the window that would be in front
          await web.bringToFront();
          await dragTo(name, 1400, 600);
          const got = await until(`${name} on the page, move ${move}`, () => web.evaluate(() => window.got));
          assert.deepEqual(got, [name, type, (await fs.stat(whereIs(name))).size]);
        }
      }
    } finally { await edge.close(); }
    step('a web page sees video/mp4 and image/png, whole, and never takes the original');

    // Moving out into a real Explorer folder.
    const out = process.env.E2E_OUT ?? path.join(dir, 'out'); // set it to a folder on another drive to test that
    await fs.mkdir(out, { recursive: true });
    const shell = (body) => exec('powershell', ['-NoProfile', '-Command', `$w = (New-Object -ComObject Shell.Application).Windows() | Where-Object { $_.Document.Folder.Self.Path -eq '${out}' }; ${body}`]).then((r) => r.stdout.trim());
    await exec('explorer', [out]).catch(() => {}); // it always reports 1
    const folder = Number(await until('Explorer', () => shell('$w.HWND')));
    try {
      user32.func('bool __stdcall SetWindowPos(uintptr_t h, intptr_t after, int x, int y, int w, int hh, uint32_t f)')(folder, -1, 1100, 200, 700, 600, 0x40);
      await wait(500);
      await ask('set', ['dragMove', false]);
      await dragTo('Picture.png', 1600, 650);
      await until('copied', async () => (await files(/png$/, out)).length);
      assert.equal((await files(/png$/, shots0)).length, 1);
      await fs.rm(path.join(out, 'Picture.png'));
      await page.click('.toggle:visible >> text="Move when dragged"');
      await until('switched', async () => (await ask('state')).settings.dragMove);
      // Two files from two folders at once.
      await fs.copyFile(path.join(lib, 'A.mp4'), path.join(lib, 'Extra.mp4'));
      await until('listed', () => page.locator('[data-name="Extra.mp4"]').count());
      for (const n of ['Extra', 'Picture']) await page.click(`[aria-label="Open ${n}"]`, { modifiers: ['Control'] });
      await app.evaluate(() => { globalThis.gap = 0; });
      await dragTo('Picture.png', 1600, 650, 1500);
      await until('moved', async () => (await files(/png$|Extra/, out)).length === 2 && !(await files(/png$/, shots0)).length && !(await files(/Extra/)).length);
      const held = await app.evaluate(() => globalThis.gap);
      assert.ok(held < 500, `paused ${held} ms`);
      await until('gone from the library', async () => !await page.locator('[data-name="Picture.png"]').count());
      await snap('library-move-on');
      step(`Explorer gets a copy, or with the switch on the file itself; longest pause ${held} ms`);
    } finally { await shell('$w.Quit()'); }
    await page.click('.toggle:visible >> text="Move when dragged"');
    flash = spawn('powershell', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script]);
    await new Promise((r) => flash.stdout.once('data', r));

    // Selecting.
    const count = () => page.locator('.item.picked').count();
    await page.locator('[data-name="E.mp4"]').hover();
    await page.click('[aria-label="Select E"]');
    await page.click('[aria-label="Open C"]', { modifiers: ['Shift'] });
    assert.equal(await count(), 3);
    await page.click('[aria-label="Open D"]');
    assert.equal(await count(), 2);
    await snap('library-selected');
    await dragTo('C.mp4', 1300, 400);
    assert.deepEqual((await dropped()).files, ['C.mp4', 'E.mp4']);
    await dragTo('A.mp4', 1300, 400);
    assert.deepEqual((await dropped()).files, ['A.mp4']);
    await dragTo('B.mp4', content.x + 500, content.y + 700); // back onto the app
    assert.deepEqual((await files(/mp4$/)).sort(), names);
    assert.equal(await count(), 2);
    assert.match(page.url(), /index\.html$/);
    step('a selection drags as one; dropping on the app does nothing');
    await page.keyboard.press('Escape');
    assert.equal(await count(), 0);
    await page.keyboard.press('Control+a');
    assert.equal(await count(), 5);
    await page.click('.bar >> text="Done"');

    // Renaming, with one number already in use and a project that plays two of them.
    // Right-click menus: one file, several files, and an empty place.
    const offered = () => page.locator('.menu button .grow').allTextContents();
    await page.click('[aria-label="Open C"]', { button: 'right' });
    assert.deepEqual(await offered(), ['Open', 'New project from this video', 'Show in folder', 'Rename', 'Move to folder', 'Select', 'Delete']);
    await snap('menu-library');
    await page.click('.menu >> text="Select"');
    await page.click('[aria-label="Select D"]');
    await page.click('[aria-label="Open D"]', { button: 'right' });
    assert.deepEqual(await offered(), ['New project from 2 videos', 'Rename', 'Move to folder', 'Clear selection', 'Delete']);
    await page.click('.menu >> text="Clear selection"');
    assert.equal(await page.locator('.item.picked').count(), 0);
    await page.locator('.cards').first().evaluate((el) => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5000, clientY: 5000 })));
    assert.ok((await offered()).includes('Show projects folder'));
    assert.ok(await page.locator('.menu').last().evaluate((m) => { const b = m.getBoundingClientRect(); return b.right <= innerWidth && b.top >= 0; }), 'a menu stays inside the window');
    await page.keyboard.press('Escape');
    step('right-click menus in the library');

    // Projects can go to a folder the user chose, and one that an earlier version kept beside the videos still opens.
    const elsewhere = path.join(dir, 'My projects');
    await ask('set', ['projectFolder', elsewhere]);
    const old = await ask('newProject', ['C.mp4']);
    await fs.rename(path.join(elsewhere, old), path.join(lib, old));
    assert.equal((await ask('loadEdit', old)).clips.length, 1);
    assert.ok((await ask('recentEdits')).some((e) => e.name === old));
    await fs.rm(path.join(lib, old));
    await ask('set', ['projectFolder', null]);
    step('projects go to their own folder, older ones still open');
    await ask('newProject', ['C.mp4', 'D.mp4']);
    await ask('rename', { name: 'E.mp4', base: 'Trip 2' });
    await until('listed', () => page.locator('[data-name="Trip 2.mp4"]').count());
    for (const n of ['C', 'B', 'D']) await page.click(`[aria-label="Open ${n}"]`, { modifiers: ['Control'] });
    await page.click('.bar >> text="Rename"');
    await page.fill('dialog input', 'Trip');
    await snap('library-rename');
    await page.keyboard.press('Enter');
    await until('renamed', async () => (await files(/mp4$/)).sort().join() === 'A.mp4,Trip 1.mp4,Trip 2.mp4,Trip 3.mp4,Trip 4.mp4');
    const [project] = await files(/cubakosc$/, path.join(lib, 'Projects'));
    assert.deepEqual((await ask('loadEdit', project)).clips.map((c) => c.name), ['Trip 3.mp4', 'Trip 4.mp4']);
    assert.deepEqual(await ask('renameAll', { names: ['A.mp4'], base: 'a/b' }).then((r) => r.done), 0);
    step('renamed several, oldest first; projects follow');

    // Moving. A file of that name is already there and must survive.
    const away = path.join(dir, 'away');
    await fs.mkdir(away);
    await fs.writeFile(path.join(away, 'Trip 3.mp4'), 'mine');
    await app.evaluate(({ dialog }, to) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [to] }); }, away);
    await until('listed', () => page.locator('[data-name="Trip 3.mp4"]').count());
    for (const n of ['Trip 1', 'Trip 3']) await page.click(`[aria-label="Open ${n}"]`, { modifiers: ['Control'] });
    await page.click('text="Move to folder"');
    assert.match(await page.textContent('dialog'), /Used in "Project/);
    await snap('library-move');
    await page.click('text="Choose folder"');
    await until('moved', async () => (await files(/mp4$/)).length === 3);
    assert.deepEqual((await files(/./, away)).sort(), ['Trip 1.mp4', 'Trip 3 (2).mp4', 'Trip 3.mp4']);
    assert.equal(await fs.readFile(path.join(away, 'Trip 3.mp4'), 'utf8'), 'mine');
    step('moved several; nothing overwritten');

    // Deleting asks first.
    await until('listed', async () => await page.locator('.item').count() === 4);
    for (const n of ['A', 'Trip 2']) await page.click(`[aria-label="Open ${n}"]`, { modifiers: ['Control'] });
    await page.keyboard.press('Delete');
    await page.click('dialog >> text="Cancel"');
    assert.equal((await files(/mp4$/)).length, 3);
    await page.keyboard.press('Delete');
    await page.click('dialog >> text="Delete"');
    await until('deleted', async () => (await files(/mp4$/)).join() === 'Trip 4.mp4');
    await until('selection gone', async () => await count() === 0 && await page.locator('.bar >> text="Done"').isHidden());
    await page.click(`[aria-label="Open Trip 4"]`);
    await page.waitForSelector('.editor');
    step('deleted several after asking; a plain click still opens');
  },
};

let code = 0;
try {
  await parts[part]();
  assert.deepEqual(problems, []);
} catch (e) {
  code = 1;
  console.error(e.stack);
  if (problems.length) console.error('Problems:', problems.join('\n'));
  await page?.screenshot({ path: path.join(shots, `failed-${part}.png`), timeout: 3000 }).catch(() => {});
}
flash?.kill();
await Promise.race([app?.close(), wait(5000)]);
process.exit(code);
