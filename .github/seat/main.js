const { app, BrowserWindow } = require('electron');
app.whenReady().then(() => {
  const w = new BrowserWindow({ x: 330, y: 30, width: 660, height: 680, show: false });
  w.loadFile(require('node:path').join(__dirname, 'page.html'));
  w.once('ready-to-show', () => w.showInactive());
});
