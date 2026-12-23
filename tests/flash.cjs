// A separate program for the capture test to record: flashes white and beeps at the same instant, once a second.
const { app, BrowserWindow } = require('electron');
app.setPath('userData', process.argv.at(-1));
app.whenReady().then(async () => {
  const w = new BrowserWindow({ x: 200, y: 200, width: 400, height: 400, frame: false, show: false, backgroundColor: '#000', webPreferences: { autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false } });
  w.setAlwaysOnTop(true, 'screen-saver');
  await w.loadURL('data:text/html,<title>Flash test</title><body style="background:black">');
  w.showInactive();
  await w.webContents.executeJavaScript(`(() => { const c = new AudioContext(); const o = c.createOscillator(), g = c.createGain(); g.gain.value = 0; o.frequency.value = 1000; o.connect(g).connect(c.destination); o.start();
    setInterval(() => { const at = c.currentTime + 0.1; g.gain.setValueAtTime(0.08, at); g.gain.setValueAtTime(0, at + 0.2);
      const late = (c.outputLatency || 0) * 1000; setTimeout(() => { document.body.style.background = 'white'; }, 100 + late); setTimeout(() => { document.body.style.background = 'black'; }, 300 + late); }, 1000); })()`, true);
});
