import { ask, h, mediaUrl, on } from './dom.js';

on('toast', ({ message, detail, name, busy }) => {
  const body = [h('span', {}, h('b', {}, message), (name || detail) && h('small', {}, name ? 'Click to edit' : detail)), busy && h('i.busy')];
  if (name) body.unshift(h('img', { src: mediaUrl('thumb', name), alt: '' }));
  document.body.replaceChildren(name ? h('button.card', { onclick: () => ask('openItem', name) }, body) : h('div.card', { role: 'status' }, body));
});
