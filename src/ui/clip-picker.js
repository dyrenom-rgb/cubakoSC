import { ask, attempt, dialog, h, mediaUrl } from './dom.js';

/** Lets the user choose files of the given kinds, the main one first, from the library or the PC. Resolves to their names in the order picked, or null. */
export function pickMedia(title, action, { single = false, kinds = ['video'] } = {}) {
  return new Promise((resolve) => {
    let picked = [], done = null;
    const list = h('div.picker');
    const fill = async () => {
      const videos = (await ask('list')).filter((i) => kinds.includes(i.kind)).sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
      list.replaceChildren(...(videos.length ? videos.map((v) => {
        const b = h('button', { 'data-name': v.name, onclick: () => {
          if (picked.includes(v.name)) picked = picked.filter((n) => n !== v.name);
          else picked = single ? [v.name] : [...picked, v.name];
          mark();
        } }, h('img', { loading: 'lazy', src: mediaUrl('thumb', v.name), alt: '' }), h('span', {}, v.name.replace(/\.[^.]+$/, '')));
        return b;
      }) : [h('p', {}, kinds[0] === 'audio' ? 'No audio yet. Import a song or a sound from your PC.' : 'No videos yet. Record something, or import one from your PC.')]));
      mark();
    };
    const mark = () => {
      for (const b of list.querySelectorAll('button')) b.setAttribute('aria-pressed', String(picked.includes(b.dataset.name)));
      go.disabled = !picked.length;
    };
    const go = h('button.primary', { disabled: true, onclick: () => { done = picked; d.close(); } }, action);
    const d = dialog(title, list, [
      h('button', { onclick: async () => { const more = await attempt(ask('importClips', kinds[0])) ?? []; picked = single ? (more.length ? more.slice(0, 1) : picked) : [...picked, ...more]; attempt(fill()); } }, 'Import from PC'),
      h('span.grow'), h('button', { onclick: () => d.close() }, 'Cancel'), go]);
    d.addEventListener('close', () => resolve(done));
    attempt(fill());
  });
}
