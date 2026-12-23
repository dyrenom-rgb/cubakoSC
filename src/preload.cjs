const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = ['state', 'library', 'open', 'export-progress', 'toast', 'hud', 'snip', 'flush'];

contextBridge.exposeInMainWorld('cubakosc', {
  name: process.argv.find((a) => a.startsWith('--app-name='))?.slice(11),
  async ask(name, arg) {
    const { value, error } = await ipcRenderer.invoke('request', name, arg);
    if (error) throw new Error(error);
    return value;
  },
  on(event, fn) {
    if (EVENTS.includes(event)) ipcRenderer.on(event, (_e, data) => fn(data));
  },
  drag: (names, picture) => ipcRenderer.send('drag', names, picture),
  samples: (buffer) => ipcRenderer.send('samples', buffer),
});
