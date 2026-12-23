import { NAME, ask, attempt, h, notify } from './dom.js';

/** Where exports go: the library, one folder, or a question each time. Call `sync` when settings change. */
export function saveTo({ settings, set }) {
  const el = h('select', { 'aria-label': 'Save to', onchange: async () => {
    if (el.value === 'pick') await attempt(ask('pickExportFolder')); else await set('exportTo', el.value);
    el.sync();
  } });
  el.sync = () => {
    const to = settings().exportTo, own = !['library', 'ask'].includes(to);
    el.replaceChildren(...[['library', `${NAME} folder`], ['ask', 'Ask me each time'], ...(own ? [[to, to]] : []), ['pick', 'Choose a folder\u2026']].map(([v, t]) => h('option', { value: v }, t)));
    el.value = to;
    el.title = own ? to : '';
  };
  el.sync();
  return el;
}
/** Says that an export is done, and offers to show it wherever it went. */
export const exported = (words, made) => notify(`${words} ${made}`, { label: 'Show in folder', run: () => attempt(ask('revealExport')) });
