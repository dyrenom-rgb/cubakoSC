import { NAME, ask, attempt, choices, clock, dialog, dragPicture, h, icon, mediaUrl, notify, on, openMenu, selectFrame, toggle, wordButton } from './dom.js';
import { ACTIONS, comboOf, GROUPS, keyOf, TAKEN } from '../shared/shortcuts.js';
import { pickMedia } from './clip-picker.js';
import { openGuide } from './guide.js';
import { openImageEditor } from './image-editor.js';
import { openVideoEditor } from './video-editor.js';

let state = await ask('state');
let items = [], place = 'captured', filter = 'all', query = '', editor = null;
const spoken = (s) => (s < 60 ? `${s} sec` : s % 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s / 60} min`);
const lengths = [[15, '15 sec'], [30, '30 sec'], [60, '1 min'], [120, '2 min']];
const set = (key, value) => attempt(ask('set', [key, value]).finally(sync));
/** Numpad keys: the browser's name for each, what Electron calls it, and what people see. */
const NUMPAD = { ...Object.fromEntries([...'0123456789'].map((d) => [`Numpad${d}`, [`num${d}`, `Num ${d}`]])), NumpadDecimal: ['numdec', 'Num .'],
  NumpadAdd: ['numadd', 'Num +'], NumpadSubtract: ['numsub', 'Num -'], NumpadMultiply: ['nummult', 'Num *'], NumpadDivide: ['numdiv', 'Num /'] };
const keyText = (k, gap = ' + ') => k.split('+').map((part) => Object.values(NUMPAD).find(([id]) => id === part)?.[1] ?? part).join(gap);

// ---- header ----

/** What a key does, with its shortcut underneath. */
const legend = (word) => { const name = h('b', {}, word), keys = h('small.time'); return Object.assign(h('span.legend', {}, name, keys), { name, keys }); };
const recordLegend = legend(), snipLegend = legend('Snip'), saveLegend = legend('Save replay');
const recordButton = h('button.record', { onclick: () => ask('record') }, h('i.dot'), recordLegend);
const target = h('select', { 'aria-label': 'What to record', onchange: () => set('recordTarget', target.value) });
const snipButton = h('button', { onclick: () => ask('snip') }, icon('snip'), snipLegend);
const replaySwitch = h('input', { type: 'checkbox', role: 'switch', onchange: () => set('replayOn', replaySwitch.checked) });
const replayLength = h('select', { 'aria-label': 'Replay length', onchange: () => set('replaySeconds', Number(replayLength.value)) },
  lengths.map(([v, t]) => h('option', { value: v }, t)));
const replaySlider = h('input.replay-length', { type: 'range', min: 5, max: 120, step: 5, 'aria-label': 'Replay length slider',
  oninput: () => showLength(Number(replaySlider.value)), onchange: () => set('replaySeconds', Number(replaySlider.value)) });
/** The list and the slider set the same length; lengths between the presets get their own entry. */
function showLength(s) {
  replayLength.querySelector('.custom')?.remove();
  if (!lengths.some(([v]) => v === s)) replayLength.prepend(h('option.custom', { value: s }, spoken(s)));
  replayLength.value = s;
  replaySlider.value = s;
  replaySlider.title = `Save the last ${spoken(s)}`;
  replaySlider.setAttribute('aria-valuetext', spoken(s));
}
const replaySave = h('button', { onclick: () => ask('saveReplay') }, saveLegend);
const fileButton = h('button', { 'aria-haspopup': 'menu', onclick: openFileMenu }, 'File');
const header = h('header', {}, h('div.brand', {}, NAME, h('small', { title: 'The version you have open' }, `v${state.version}`)), fileButton, h('span.grow'), snipButton, recordButton, target,
  h('div.replay', {}, h('label.toggle', { title: 'Keeps the last moments of your main monitor ready to save' }, replaySwitch, h('span', {}, 'Instant replay')),
    replayLength, replaySlider), replaySave);

// ---- File menu ----

async function openFileMenu() {
  const recent = await attempt(ask('recentEdits')) ?? [];
  openMenu(fileButton, [
    { label: 'New project', hint: 'Ctrl+N', run: newProject },
    { label: 'Open project', hint: 'Ctrl+O', run: openProject },
    { label: 'Show projects folder', run: () => attempt(ask('openFolder', 'projects')) },
    { label: 'Import video, image or audio', run: importFiles },
    ...(recent.length ? [null, 'Recent edits', ...recent.map(({ name, modified }) => ({ label: name.replace(/\.[^.]+$/, ''), title: name, hint: when(modified), run: () => open(name) }))] : []),
    null,
    { label: 'Guide', hint: 'F1', run: guide },
    { label: 'About', run: about },
    { label: 'Settings', icon: 'settings', run: openSettings },
  ]);
}
const when = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' }));
function about() {
  const d = dialog(NAME, h('div.about', {}, ['Made by dyrenom. Free to use and share, under the MIT License.', `Everything stays on this PC. ${NAME} does not use the internet, has no account and collects nothing.`, 'It comes without warranty. Only record what you are allowed to record.']
    .map((x) => h('p', {}, x))), [h('button', { onclick: () => attempt(ask('openLicences')) }, 'Licenses'), h('button.primary', { onclick: () => d.close() }, 'Close')]);
}
async function newProject() {
  const names = await pickMedia('New project', 'Create project', { kinds: ['video', 'image'] });
  if (names) await projectFrom(names);
}
async function projectFrom(names) {
  const made = await attempt(ask('newProject', names));
  if (made) open(made);
}
async function openProject() {
  const name = await attempt(ask('openProject'));
  if (name) open(name);
}
const guide = () => openGuide({ ...Object.fromEntries(Object.keys(ACTIONS).map((id) => [id, keyOf(id, state.settings.shortcuts) || 'no key'])), ...Object.fromEntries(Object.entries(state.settings.keys).map(([k, v]) => [k, keyText(v)])) });
addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  const run = e.key === 'F1' ? guide : e.ctrlKey && !e.shiftKey && !e.altKey ? { n: newProject, o: openProject }[e.key.toLowerCase()] : null;
  if (run) { e.preventDefault(); run(); }
});

async function sync(next) {
  state = next ?? await ask('state');
  const { settings, recording } = state;
  recordLegend.name.textContent = recording ? 'Stop' : 'Record';
  showKeys();
  const { screens } = state, all = screens.length > 1;
  target.disabled = !!recording;
  target.replaceChildren(...screens.map((s) => h('option', { value: s.id }, all && s.main ? `${s.label} (main)` : s.label)),
    ...(all ? [h('option', { value: 'all' }, screens.length === 2 ? 'Both screens' : 'All screens')] : []), h('option', { value: 'window' }, 'One window'));
  target.value = settings.recordTarget;
  if (!target.value) target.value = screens.find((s) => s.main).id;
  recordButton.classList.toggle('live', !!recording);
  replaySwitch.checked = settings.replayOn;
  for (const t of moveToggles) t.firstChild.checked = settings.dragMove;
  if (document.activeElement !== replaySlider || !replaySlider.matches(':active')) showLength(settings.replaySeconds);
  replaySave.disabled = !settings.replayOn;
  editor?.settings();
}
function showKeys() {
  const { recording, settings: { keys } } = state;
  snipLegend.keys.textContent = keyText(keys.snip, '+');
  saveLegend.keys.textContent = keyText(keys.replay, '+');
  recordLegend.keys.textContent = recording ? clock((Date.now() - recording.startedAt) / 1000) : keyText(keys.record, '+');
}
setInterval(() => { if (state.recording) showKeys(); }, 250);

// ---- library ----

const grid = h('div.grid');
const search = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search the library', oninput: () => { query = search.value.toLowerCase(); draw(); } });
const filters = h('div.choices', { role: 'group', 'aria-label': 'Show' }, [['all', 'All'], ['video', 'Videos'], ['image', 'Images'], ['audio', 'Audio'], ['project', 'Projects']].map(([v, t]) =>
  h('button', { 'data-v': v, onclick: () => { filter = v; draw(); } }, t)));
/** What was captured here, and what came from elsewhere. */
const places = choices('Where files come from', [['captured', 'Captured'], ['imported', 'Imported']], () => place, (v) => showPlace(v));
function showPlace(v) { place = v; places.sync(); draw(); grid.scrollTop = 0; }
/** Names picked to be handled together, and where a Shift-click range starts. */
const picked = new Set();
let from = null;
const pickedCount = h('h1', { 'aria-live': 'polite' });
const pickedBar = h('div.bar', { hidden: true, role: 'group', 'aria-label': 'Selected items' }, pickedCount,
  h('button', { onclick: () => pickAll() }, 'Select all'), h('span.grow'),
  h('button', { onclick: () => renamePicked() }, 'Rename'), h('button', { onclick: () => movePicked() }, 'Move to folder'),
  h('button', { onclick: () => trashPicked() }, 'Delete'), h('button.primary', { onclick: () => unpick() }, 'Done'));
/** Whether a drag into a folder leaves the file here or takes it out. On show wherever a drag can start. */
const moveToggles = [0, 1].map(() => {
  const t = toggle('Move when dragged', state.settings.dragMove, (v) => set('dragMove', v));
  t.title = `Off: dragging gives a copy. On: dragging into a folder takes the file out of ${NAME}. Websites and chats always get a copy.`;
  return t;
});
pickedBar.querySelector('.grow').after(moveToggles[0]);
const main = h('main', {}, h('section.library', {},
  pickedBar, h('div.bar', {}, h('h1', {}, 'Library'), places, filters, h('span.grow'), moveToggles[1], search,
    h('button', { onclick: importFiles }, 'Import')), grid));
document.body.append(header, main);

const dayName = (ms) => {
  const d = new Date(ms), diff = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 864e5);
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
};
const bytes = (n) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

function card(item) {
  const length = h('span.length');
  if (item.kind === 'video' || item.kind === 'audio') ask('info', item.name).then((i) => { length.textContent = clock(i.duration); }, () => { length.textContent = 'Unreadable'; });
  else if (item.kind === 'project') length.textContent = 'Project';
  else length.textContent = item.name.split('.').pop().toUpperCase();
  const base = item.name.replace(/\.[^.]+$/, '');
  const drag = (e) => {
    e.preventDefault(); // Windows takes over, with the real files
    const names = picked.has(item.name) ? [...picked] : [item.name];
    window.cubakosc.drag(names, dragPicture(e.currentTarget.querySelector('img'), names.length));
  };
  const click = (e) => {
    if (e.shiftKey && from) pickTo(item.name);
    else if (e.ctrlKey || e.shiftKey || picked.size) pick(item.name);
    else open(item.name);
  };
  return h('article.item', { 'data-name': item.name, draggable: true, ondragstart: drag },
    h('button.open', { onclick: click, 'aria-label': `Open ${base}` }, h('img', { loading: 'lazy', src: `${mediaUrl('thumb', item.name)}${item.look ? `?${item.look}` : ''}`, alt: '', draggable: false }), length),
    h('button.tick', { role: 'checkbox', 'aria-checked': 'false', 'aria-label': `Select ${base}`, title: 'Select', onclick: (e) => (e.shiftKey && from ? pickTo(item.name) : pick(item.name)) }),
    h('div.meta', {}, h('b', { title: item.name }, base),
      h('small', {}, `${new Date(item.modified).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}, ${bytes(item.size)}`),
      h('div.tools', {}, wordButton('Rename', 'Rename', () => rename(item.name, base)),
        wordButton('Folder', 'Show in folder', () => attempt(ask('reveal', item.name))),
        wordButton('Delete', 'Move to Recycle Bin', () => attempt(ask('trash', item.name).then(() => notify('Moved to the Recycle Bin')))))));
}
function draw() {
  for (const b of filters.children) b.setAttribute('aria-pressed', String(b.dataset.v === filter));
  const here = items.filter((i) => !!i.imported === (place === 'imported')), shown = here.filter((i) => (filter === 'all' || i.kind === filter) && i.name.toLowerCase().includes(query));
  // Captures by day, imported files by the folder they came from.
  const groups = Map.groupBy(shown, (i) => (i.imported ? i.source ?? '' : dayName(i.modified)));
  const heading = (key) => (place === 'imported' ? h('h2', { title: key || null }, key ? `From ${key.split(/[\\/]/).filter(Boolean).at(-1)}` : 'From elsewhere') : h('h2', {}, key));
  grid.replaceChildren(...[...groups].map(([key, list]) => h('section', {}, heading(key), h('div.cards', {}, list.map(card)))));
  showPicked();
  if (shown.length) return;
  grid.append(here.length ? h('p.empty', {}, 'Nothing matches that search.')
    : place === 'imported' ? h('div.empty', {}, h('h2', {}, 'Files from elsewhere'), h('p', {}, 'Drop videos, sounds, pictures, projects or a whole folder anywhere in this window. They are copied in, and the originals stay where they are.'), h('p', {}, h('button', { onclick: importFiles }, 'Import')))
    : h('div.empty', {}, h('h2', {}, 'Your captures will appear here'),
      h('dl', {}, [['snip', 'Snip an area'], ['screen', 'Screenshot the screen the mouse is on'], ['record', 'Start or stop recording'], ['replay', 'Save the last moments, when instant replay is on']]
        .flatMap(([k, t]) => [h('dt', {}, h('kbd', {}, keyText(state.settings.keys[k]))), h('dd', {}, t)])), h('p', {}, h('button', { onclick: guide }, 'Read the guide'))));
}
async function refresh() {
  items = await attempt(ask('list')) ?? items;
  // A recording reports every write. Drawing only what changed, and never under a pressed mouse button, keeps a card in hand while it is grabbed.
  const now = JSON.stringify([items, new Date().toDateString()]);
  if (now === drawn) return;
  if (pressed) { late = true; return; }
  drawn = now;
  draw();
}
let drawn = '', pressed = false, late = false;
addEventListener('pointerdown', () => { pressed = true; }, true);
for (const end of ['pointerup', 'pointercancel', 'dragstart']) addEventListener(end, () => {
  pressed = false;
  // After the click that this release makes.
  if (late) { late = false; setTimeout(refresh); }
}, true);

// ---- several at once ----

const cards = () => [...grid.querySelectorAll('.item')];
/** Only what is on show can be picked, so nothing out of sight is ever deleted or moved. */
function showPicked() {
  const names = new Set(cards().map((c) => c.dataset.name));
  for (const n of picked) if (!names.has(n)) picked.delete(n);
  if (!names.has(from)) from = null;
  for (const c of cards()) {
    c.classList.toggle('picked', picked.has(c.dataset.name));
    c.querySelector('.tick').setAttribute('aria-checked', String(picked.has(c.dataset.name)));
  }
  grid.classList.toggle('picking', picked.size > 0);
  pickedBar.hidden = !picked.size;
  pickedBar.nextElementSibling.hidden = picked.size > 0;
  pickedCount.textContent = `${picked.size} selected`;
}
function pick(name) {
  if (!picked.delete(name)) picked.add(name);
  from = name;
  showPicked();
}
function pickTo(name) {
  const names = cards().map((c) => c.dataset.name), [a, b] = [names.indexOf(from), names.indexOf(name)].sort((x, y) => x - y);
  for (const n of names.slice(a, b + 1)) picked.add(n);
  showPicked();
}
function pickAll() { for (const c of cards()) picked.add(c.dataset.name); showPicked(); }
/** A frame dragged from any empty place selects every file it touches. With Ctrl or Shift it adds to what was selected. */
grid.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('.item, button, a') || e.offsetX > e.target.clientWidth && e.target === grid) return; // not on the scroll bar
  const before = [...picked], adding = e.ctrlKey || e.shiftKey, choose = (names) => { picked.clear(); for (const n of names) picked.add(n); from = names.at(-1) ?? null; showPicked(); };
  document.activeElement?.blur();
  selectFrame(grid, e, cards(), (hit) => choose(hit ? [...(adding ? before : []), ...hit.map((c) => c.dataset.name)] : before), () => { if (!adding) unpick(); });
});
grid.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const name = e.target.closest('.item')?.dataset.name, item = items.find((i) => i.name === name);
  if (!item) return openMenu(e, [
    { label: 'Import', run: importFiles }, { label: 'New project', hint: 'Ctrl+N', run: newProject }, null,
    ...(cards().length ? [{ label: 'Select all', hint: 'Ctrl+A', run: pickAll }] : []),
    { label: 'Show library folder', run: () => attempt(ask('openFolder', 'library')) }, { label: 'Show projects folder', run: () => attempt(ask('openFolder', 'projects')) }]);
  // On one of several selected files the menu is for all of them, otherwise only for the file under the mouse.
  if (picked.has(name) && picked.size > 1) {
    const visual = [...picked].filter((n) => ['video', 'image'].includes(items.find((i) => i.name === n)?.kind));
    const allVideo = visual.every((n) => items.find((i) => i.name === n)?.kind === 'video');
    const allImage = visual.every((n) => items.find((i) => i.name === n)?.kind === 'image');
    const projLabel = visual.length === 1 ? `New project from the ${allImage ? 'image' : 'video'}`
      : `New project from ${visual.length} ${allVideo ? 'videos' : allImage ? 'images' : 'items'}`;
    return openMenu(e, [`${picked.size} selected`, ...(visual.length ? [{ label: projLabel, run: () => projectFrom(visual) }] : []),
      { label: 'Rename', run: () => renamePicked() }, { label: 'Move to folder', run: () => movePicked() }, { label: 'Clear selection', hint: 'Esc', run: unpick }, null, { label: 'Delete', hint: 'Delete', run: () => trashPicked() }]);
  }
  openMenu(e, [{ label: 'Open', run: () => open(name) }, ...(['video', 'image'].includes(item.kind) ? [{ label: `New project from this ${item.kind}`, run: () => projectFrom([name]) }] : []), { label: 'Show in folder', run: () => attempt(ask('reveal', name)) }, null,
    { label: 'Rename', run: () => rename(name, name.replace(/\.[^.]+$/, '')) }, { label: 'Move to folder', run: () => movePicked([name]) }, { label: picked.has(name) ? 'Deselect' : 'Select', run: () => pick(name) }, null,
    { label: 'Delete', run: () => trashPicked([name]) }]);
});
function unpick() { picked.clear(); from = null; showPicked(); }

const countOf = (n) => (n === 1 ? '1 item' : `${n} items`);
/** Says what was done, and why the rest was not. */
function report(done, { done: n, failed }) {
  notify(failed.length ? `${done(n)}. ${countOf(failed.length)} could not be done. ${failed[0]}` : done(n));
}
/** Projects lose a clip whose file goes away, so say it first. */
const usedText = (used) => (used.length ? `Used in ${used.slice(0, 3).map((n) => `"${n.replace(/\.[^.]+$/, '')}"`).join(', ')}${used.length > 3 ? ` and ${used.length - 3} more` : ''}. The timeline there will open without ${picked.size === 1 ? 'it' : 'them'}.` : '');
function confirm(title, lines, word, run) {
  const d = dialog(title, h('div', {}, lines.filter(Boolean).map((t) => h('p', {}, t))), [
    h('button', { onclick: () => d.close() }, 'Cancel'), h('button.primary', { onclick: () => { d.close(); run(); } }, word)]);
}
async function trashPicked(names = [...picked]) {
  const used = await attempt(ask('usedIn', names));
  if (!used) return;
  confirm(`Delete ${countOf(names.length)}?`, [`${names.length === 1 ? 'It goes' : 'They go'} to the Recycle Bin, where you can restore ${names.length === 1 ? 'it' : 'them'}.`, usedText(used)], 'Delete', async () => {
    const r = await attempt(ask('trashAll', names));
    if (r) report((n) => `${countOf(n)} moved to the Recycle Bin`, r);
  });
}
async function movePicked(names = [...picked]) {
  const used = await attempt(ask('usedIn', names));
  if (!used) return;
  const move = async () => {
    const r = await attempt(ask('moveAll', names));
    if (!r) return;
    unpick();
    report((n) => `${countOf(n)} moved to "${r.folder}"`, r);
  };
  if (used.length) confirm(`Move ${countOf(names.length)}?`, [usedText(used)], 'Choose folder', move);
  else move();
}
function renamePicked() {
  const names = [...picked];
  if (names.length === 1) return rename(names[0], names[0].replace(/\.[^.]+$/, ''));
  const input = h('input', { 'aria-label': 'Name', maxLength: 140 }), example = h('p');
  const show = () => { const n = input.value.trim() || 'Name'; example.textContent = `Becomes "${n} 1", "${n} 2" and so on, oldest first.`; };
  const save = async (e) => {
    e.preventDefault();
    const r = await attempt(ask('renameAll', { names, base: input.value }));
    if (!r) return;
    d.close();
    unpick();
    report((n) => `${countOf(n)} renamed`, r);
  };
  input.oninput = show;
  show();
  const d = dialog(`Rename ${countOf(names.length)}`, h('form.rename-all', { onsubmit: save }, input, example), [
    h('button', { onclick: () => d.close() }, 'Cancel'), h('button.primary', { onclick: save }, 'Rename')]);
  input.focus();
}
addEventListener('keydown', (e) => {
  if (main.classList.contains('editing') || document.querySelector('dialog[open]') || e.target.closest('input, select')) return;
  const run = e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a' ? pickAll : picked.size ? { Escape: unpick, Delete: () => trashPicked() }[e.key] : null;
  if (run) { e.preventDefault(); run(); }
});
// ---- bringing files in ----

async function importFiles() {
  const names = await attempt(ask('importClips'));
  if (names?.length) await arrived(names);
}
/** Shows files that were just imported, or puts them on the timeline that is open. */
async function arrived(names, failed = []) {
  await refresh();
  const left = editor?.take ? await attempt(editor.take(names)) ?? [] : names, used = names.length - left.length;
  if (!editor) { filter = 'all'; search.value = query = ''; showPlace('imported'); }
  const projects = names.filter((n) => /\.(cubakosc|screenit)$/i.test(n)), said = [used && `${countOf(used)} added to the timeline`, left.length && `${countOf(left.length)} imported`,
    failed.length && `${failed.slice(0, 2).join(', ')}${failed.length > 2 ? ` and ${failed.length - 2} more` : ''} could not be imported`].filter(Boolean).join('. ');
  if (said) notify(said, projects.length === 1 ? { label: 'Open the project', run: () => open(projects[0]) } : null);
}
const dropping = (on) => document.body.classList.toggle('dropping', on);
const carriesFiles = (e) => e.dataTransfer.types.includes('Files') && !document.querySelector('dialog[open]');
addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = carriesFiles(e) ? 'copy' : 'none'; dropping(carriesFiles(e)); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) dropping(false); });
addEventListener('drop', async (e) => {
  e.preventDefault();
  dropping(false);
  if (!carriesFiles(e) || !e.dataTransfer.files.length) return;
  notify('Importing');
  const r = await attempt(window.cubakosc.dropped([...e.dataTransfer.files]));
  document.querySelector('.notice')?.textContent === 'Importing' && document.querySelector('.notice').remove();
  if (r && r.names.length + r.failed.length) await arrived(r.names, r.failed); // nothing: it was from the library already
});

function rename(name, base) {
  const input = h('input', { value: base, 'aria-label': 'Name', maxLength: 150 });
  const save = async (e) => {
    e.preventDefault();
    if (await attempt(ask('rename', { name, base: input.value }))) d.close();
  };
  const d = dialog('Rename', h('form', { id: 'rename', onsubmit: save }, input), [
    h('button', { onclick: () => d.close() }, 'Cancel'), h('button.primary', { type: 'submit', form: null, onclick: save }, 'Rename')]);
  input.select();
}

// ---- moving between library and editors ----

async function open(name) {
  await editor?.close();
  editor = null;
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  if (items.find((i) => i.name === name)?.kind === 'audio') {
    const d = dialog(name.replace(/\.[^.]+$/, ''), h('audio.listen', { src: mediaUrl('media', name), controls: true }), [h('button.primary', { onclick: () => d.close() }, 'Close')]);
    return;
  }
  if (/\.gif$/i.test(name)) {
    const d = dialog(name, h('img.viewer', { src: mediaUrl('media', name), alt: '' }), [h('button.primary', { onclick: () => d.close() }, 'Close')]);
    return;
  }
  const host = h('section.editor');
  const back = async () => { await editor?.close(); editor = null; host.remove(); main.classList.remove('editing'); refresh(); };
  main.querySelector('.editor')?.remove();
  main.append(host);
  main.classList.add('editing');
  try {
    editor = await (/\.(mp4|mov|webm|cubakosc|screenit)$/i.test(name) ? openVideoEditor : openImageEditor)(host, name, { back, open, settings: () => state.settings, set, controls: openShortcuts });
  } catch (e) {
    await back();
    notify(`Could not open "${name}". ${e.message}`);
  }
}

// ---- recording one window ----

async function pickWindow() {
  document.querySelectorAll('dialog[open]').forEach((x) => x.close());
  const windows = await attempt(ask('listWindows'));
  if (!windows) return;
  const d = dialog('Record a window', windows.length ? h('div.picker', {}, windows.map((w) =>
    h('button', { title: w.title, onclick: () => { d.close(); attempt(ask('recordWindow', w.hwnd)); } }, h('img', { src: w.picture, alt: '' }), h('span', {}, w.title))))
    : h('p', {}, 'No open windows to record. Minimised windows are not listed.'), [h('button', { onclick: () => d.close() }, 'Cancel')]);
}

// ---- settings ----

/** Every key of the two editors, each of which can be changed. */
function openShortcuts() {
  const own = () => state.settings.shortcuts, rows = [];
  const save = async (next) => { // keep only what differs from the usual keys
    await set('shortcuts', Object.fromEntries(Object.entries(next).filter(([id, k]) => k !== ACTIONS[id].key)));
    rows.forEach((f) => f());
  };
  const row = (a) => {
    const b = h('button.key'), reset = h('button', { 'aria-label': `Usual key for ${a.label}` }, 'Reset');
    const show = () => {
      const key = keyOf(a.id, own());
      b.classList.remove('listening');
      b.textContent = key.replaceAll('+', ' + ') || 'None';
      b.setAttribute('aria-label', `${a.label}: ${b.textContent}. Press to change.`);
      reset.hidden = key === a.key;
    };
    /** Gives `key` to this action. Whatever had it in the same editor is left without one. */
    const give = async (key) => {
      const next = { ...own(), [a.id]: key }, had = Object.values(ACTIONS).filter((x) => x.id !== a.id && key && (x.where === a.where || x.where === 'both' || a.where === 'both') && keyOf(x.id, own()) === key);
      for (const x of had) next[x.id] = '';
      await save(next);
      if (had.length) notify(`${key} was ${had.map((x) => `\u201c${x.label}\u201d`).join(' and ')}, which now has no key.`);
    };
    b.onclick = () => { b.textContent = 'Press keys'; b.classList.add('listening'); };
    b.onblur = show;
    b.onkeydown = async (e) => {
      if (!b.classList.contains('listening') || e.key === 'Tab') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return show();
      const key = comboOf(e);
      if (!key) return;
      const capture = Object.values(state.settings.keys).some((k) => keyText(k, '+') === key);
      if (TAKEN[key] || capture) return notify(`${key} is already used for ${TAKEN[key] ?? 'capturing'}. Choose another.`);
      await give(key);
    };
    reset.onclick = () => give(a.key);
    rows.push(show);
    show();
    return h('div.row', {}, h('span', {}, a.label), reset, b);
  };
  const every = h('select', { 'aria-label': 'Keep a copy of the edit', onchange: () => set('autosave', Number(every.value)) },
    [[0, 'Off'], [5, 'Every 5 minutes'], [10, 'Every 10 minutes'], [15, 'Every 15 minutes'], [30, 'Every 30 minutes'], [60, 'Every hour']].map(([v, l]) => h('option', { value: v }, l)));
  every.value = state.settings.autosave;
  const flag = (key, label) => h('div.row', {}, toggle(label, state.settings[key], (v) => set(key, v)));
  const d = dialog('Editing settings', h('div.settings.shortcuts', {}, h('h3', {}, 'Video editor'),
    h('div.row', {}, h('span', {}, 'Keep a copy to go back to'), every), flag('magnet', 'Magnet: the playhead and what you drag catch on cuts'),
    flag('ripple', 'Ripple: trimming a clip closes the gap'), flag('pieceColors', 'Give every cut piece its own colour'),
    h('p.quiet', {}, 'To change a shortcut, click its key below and press the new one.'), GROUPS.flatMap((g) => [h('h3', {}, g.title), ...g.items.map(row)])), [
    h('button', { onclick: () => save({}) }, 'Reset all'), h('button.primary', { onclick: () => d.close() }, 'Done')]);
  d.addEventListener('cancel', (e) => { if (d.querySelector('.listening')) e.preventDefault(); });
}

function openSettings() {
  const { settings, keyErrors } = state;
  const keyRow = (id, label) => {
    const b = h('button.key', { 'aria-label': `${label}: ${keyText(settings.keys[id])}. Press to change.` }, keyText(settings.keys[id]));
    const warn = h('small.warn', { hidden: !keyErrors.includes(id) }, 'Another app is using these keys');
    b.onclick = () => { b.textContent = 'Press keys'; b.classList.add('listening'); ask('pauseKeys', true); };
    b.onblur = () => { if (b.classList.contains('listening')) ask('pauseKeys', false); b.classList.remove('listening'); b.textContent = keyText(state.settings.keys[id]); };
    b.onkeydown = async (e) => {
      if (!b.classList.contains('listening') || e.key === 'Tab') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return b.blur();
      const pad = NUMPAD[e.code]?.[0];
      // With Num Lock off, or Shift held, Windows turns numpad digits into arrows, Home, End and so on.
      if (/^Numpad(\d|Decimal)$/.test(e.code) && (e.shiftKey || !/^[\d.,]$/.test(e.key))) return notify('Turn on Num Lock and leave out Shift to use this numpad key.');
      const code = pad ?? /^(?:Key|Digit)(.)$/.exec(e.code)?.[1] ?? (/^F\d+$/.test(e.code) ? e.code : { PrintScreen: 'PrintScreen', Insert: 'Insert', Home: 'Home', End: 'End' }[e.code]);
      const mods = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
      if (!code) return;
      if (!pad && !mods.some((m) => m !== 'Shift') && !/^F\d+$|PrintScreen/.test(code)) return notify('Add Ctrl or Alt so it does not fire while you type.');
      await set('keys', { ...state.settings.keys, [id]: [...mods, code].join('+') });
      await sync();
      if (pad && !mods.length && state.settings.keys[id] === code) notify(`${keyText(code)} now belongs to ${NAME}, so it will not type in other apps while ${NAME} is running.`);
      b.blur();
      await sync();
      warn.hidden = !state.keyErrors.includes(id);
      draw();
    };
    return h('div.row', {}, h('span', {}, label, warn), b);
  };
  const fps = h('select', { 'aria-label': 'Smoothness', onchange: () => set('fps', Number(fps.value)) }, h('option', { value: 60 }, '60 frames per second'), h('option', { value: 30 }, '30 frames per second'));
  fps.value = settings.fps;
  const theme = h('select', { 'aria-label': 'Appearance', onchange: () => set('theme', theme.value) }, [['light', 'Light'], ['dark', 'Dark'], ['system', 'Same as Windows']].map(([v, t]) => h('option', { value: v }, t)));
  theme.value = settings.theme;
  const folderRow = (key, label, get) => {
    const where = h('small.path');
    const show = () => { where.textContent = where.title = get(); };
    show();
    folderShows.push(show);
    return h('div.row', {}, h('span', {}, label, where), h('button', { 'aria-label': `Change folder: ${label}`, onclick: async () => { await attempt(ask('pickFolder', key)); await sync(); folderShows.forEach((f) => f()); refresh(); } }, 'Change folder'));
  };
  const folderShows = [];
  const flag = (key, label) => { const t = toggle(label, settings[key], async (v) => { await set(key, v); await sync(); t.firstChild.checked = state.settings[key]; }); return t; };
  const CORNERS = [['1,0', 'Top right'], ['0,0', 'Top left'], ['1,1', 'Bottom right'], ['0,1', 'Bottom left'], ['off', 'Off']];
  const badgePicks = {};
  const badgeRow = (key, label) => {
    const pick = badgePicks[key] = h('select', { 'aria-label': label, onchange: async () => {
      const [x, y] = pick.value.split(',').map(Number), old = state.settings[key];
      await set(key, pick.value === 'off' ? { ...old, show: false } : pick.value === 'own' ? { ...old, show: true } : { show: true, x, y });
      await sync();
      showPlaces();
    } }, CORNERS.map(([v, t]) => h('option', { value: v }, t)), h('option', { value: 'own' }, 'Where I put it'));
    return h('div.row', {}, h('span', {}, label), pick);
  };
  const moveButton = h('button', { onclick: async () => { await attempt(ask('arrange')); await sync(); showPlaces(); } }, 'Move on screen');
  const showPlaces = () => {
    for (const [key, pick] of Object.entries(badgePicks)) {
      const { show, x, y } = state.settings[key], corner = CORNERS.some(([v]) => v === `${x},${y}`);
      pick.lastChild.hidden = corner;
      pick.value = !show ? 'off' : corner ? `${x},${y}` : 'own';
    }
    moveButton.disabled = !Object.keys(badgePicks).some((k) => state.settings[k].show);
  };
  const d = dialog('Settings', h('div.settings', {},
    h('h3', {}, 'Shortcuts'), keyRow('snip', 'Snip an area'), keyRow('screen', 'Screenshot the screen the mouse is on'), keyRow('record', 'Start or stop recording'), keyRow('replay', 'Save replay'),
    h('div.row', {}, h('span', {}, 'Editing'), h('button', { onclick: openShortcuts }, 'Editing shortcuts')),
    h('h3', {}, 'Recording'), flag('pcAudio', 'Record desktop sound'), flag('mic', 'Record microphone'), h('div.row', {}, h('span', {}, 'Smoothness'), fps),
    flag('replayLimit30', 'Limit instant replay to 30 fps to reduce GPU use'),
    flag('compactCapture', 'Prefer smaller HEVC recordings and replays on supported NVIDIA cards'),
    h('h3', {}, 'On-screen indicators'), badgeRow('recordBadge', 'While recording'), badgeRow('replayBadge', 'While instant replay is on'),
    h('div.row', {}, h('span', {}, 'They never appear in your videos.'), moveButton),
    h('h3', {}, 'Storage'), folderRow('folder', 'Videos', () => state.settings.folder), folderRow('shotFolder', 'Screenshots', () => state.shotFolder), folderRow('projectFolder', 'Projects', () => state.projectFolder),
    flag('saveShots', 'Save every screenshot as a file. When off, it is only copied, ready to paste'),
    h('h3', {}, 'Playback'), flag('gpuVideo', `Use the graphics card to play videos. If they stay black or freeze, turn this off and restart ${NAME}`),
    h('h3', {}, 'App'), h('div.row', {}, h('span', {}, 'Appearance'), theme),
    flag('startWithWindows', 'Start with Windows, in the tray')), [h('button.primary', { onclick: () => d.close() }, 'Done')]);
  showPlaces();
}

on('state', sync);
on('library', refresh);
// The app is quitting: write the last change first.
on('flush', async () => { try { await editor?.save(); } finally { ask('flushed'); } });
on('open', ({ name, pick }) => (pick ? pickWindow() : open(name)));
sync(state);
refresh();
if (state.keyErrors.length) notify('Some shortcuts are used by another app.', { label: 'Change them', run: openSettings });
