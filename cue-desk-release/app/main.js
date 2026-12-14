const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const path = require('path');
const config = require('./config');
const { LicenseManager } = require('./license');

let mainWin = null;
let licenseManager = null;

function createMainWindow() {
  mainWin = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 620,
    title: 'Cue Desk',
    backgroundColor: '#f2f2f5',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWin.loadFile(path.join(__dirname, 'src', 'index.html'));

  // Handle Clock Window pop-out cleanly, and send external links to the OS browser
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (url.includes('#clock')) {
      const transparent = !url.endsWith('-black') && !url.endsWith('-green');
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1000,
          height: 520,
          title: 'Cue Desk — Clock',
          autoHideMenuBar: true,
          backgroundColor: url.endsWith('-green') ? '#00b140' : '#000000',
          transparent: false,
          webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
          },
        },
      };
    }
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWin.on('closed', () => {
    mainWin = null;
  });
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              {
                label: 'License & Trial…',
                click: () => mainWin && mainWin.webContents.executeJavaScript('window.openLicenseDialog && window.openLicenseDialog()'),
              },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        ...(!isMac
          ? [
              {
                label: 'License & Trial…',
                click: () => mainWin && mainWin.webContents.executeJavaScript('window.openLicenseDialog && window.openLicenseDialog()'),
              },
              { type: 'separator' },
            ]
          : []),
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, ...(isMac ? [{ role: 'front' }] : [{ role: 'close' }])],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  licenseManager = new LicenseManager(app.getPath('userData'), config);

  ipcMain.handle('cuedesk:license-status', () => licenseManager.getStatus());
  ipcMain.handle('cuedesk:start-trial', (_e, email) => licenseManager.startTrial(email));
  ipcMain.handle('cuedesk:activate-license', (_e, key) => licenseManager.activateLicense(key));
  ipcMain.handle('cuedesk:open-buy', () => {
    if (config.BUY_URL) shell.openExternal(config.BUY_URL);
  });

  // CORS-free JSON fetch for local-network OnTime rundown lookup
  ipcMain.handle('cuedesk:fetch-json', async (_e, url) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
      return { ok: false, status: 0, error: 'Invalid URL' };
    }
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 4000);
    try {
      const res = await fetch(url, { signal: ac.signal });
      clearTimeout(timer);
      if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
      const data = await res.json();
      return { ok: true, status: res.status, data };
    } catch (err) {
      clearTimeout(timer);
      return { ok: false, status: 0, error: err.name === 'AbortError' ? 'Timed out' : err.message };
    }
  });

  buildMenu();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
