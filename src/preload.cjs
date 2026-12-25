const { contextBridge, ipcRenderer, webUtils } = require('electron');

const EVENTS = ['state', 'library', 'open', 'export-progress', 'toast', 'hud', 'snip', 'flush'];

const answer = ({ value, error }) => { if (error) throw new Error(error); return value; };

contextBridge.exposeInMainWorld('cubakosc', {
  name: process.argv.find((a) => a.startsWith('--app-name='))?.slice(11),
  ask: async (name, arg) => answer(await ipcRenderer.invoke('request', name, arg)),
  /** Files dropped on the window. Only here do they become paths, so the page can never name one itself. */
  dropped: async (files) => answer(await ipcRenderer.invoke('dropped', files.map((f) => webUtils.getPathForFile(f)).filter(Boolean))),
  on(event, fn) {
    if (EVENTS.includes(event)) ipcRenderer.on(event, (_e, data) => fn(data));
  },
  drag: (names, picture) => ipcRenderer.send('drag', names, picture),
  samples: (buffer) => ipcRenderer.send('samples', buffer),
});
