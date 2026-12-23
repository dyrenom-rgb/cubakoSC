import { badge } from './badge.js';
import { ask, clock, on } from './dom.js';

const kind = location.search.slice(1);
const el = badge(kind, kind === 'record' && (() => ask('record')));
document.body.append(el);
let info, timer;
const show = () => { if (kind === 'record' && info) el.text.textContent = info.waiting ? 'Paused' : clock((Date.now() - info.startedAt) / 1000); };
/** Clear at first, then faint so it does not distract. */
const wake = () => { document.body.classList.remove('faint'); clearTimeout(timer); timer = setTimeout(() => document.body.classList.add('faint'), 3000); };
on('hud', (next) => { if (JSON.stringify(next) !== JSON.stringify(info)) wake(); info = next; el.classList.toggle('waiting', !!next.waiting); el.classList.toggle('right', next.right); el.classList.toggle('low', next.low); show(); });

if (kind === 'record') {
  setInterval(show, 250);
  // Clicks pass through to what is underneath, unless the pointer rests on the stop button.
  let rest = null;
  const leave = () => { if (rest === null) return; clearTimeout(rest); rest = null; ask('badgeHover', false); };
  document.onmousemove = (e) => {
    if (!e.target.closest('button')) return leave();
    wake();
    rest ??= setTimeout(() => ask('badgeHover', true), 250);
  };
  document.documentElement.onmouseleave = leave;
}
