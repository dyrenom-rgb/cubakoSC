import { h, icon } from './dom.js';

/** The small on-screen signs: a dot and timer while recording, a word while instant replay is on. */
export function badge(kind, stop) {
  const text = h('span.time', {}, kind === 'record' ? '0:00' : 'Replay');
  const el = h(`div.badge.${kind}`, {}, kind === 'record' ? h('i.dot') : icon('replay'), text,
    stop && h('button', { title: 'Stop recording', 'aria-label': 'Stop recording', onclick: stop }));
  return Object.assign(el, { text });
}
