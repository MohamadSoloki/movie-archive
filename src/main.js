'use strict';
const { app, BrowserWindow, ipcMain, protocol, net, dialog, shell, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { openDb } = require('./core/db.js');
const { createApi } = require('./api.js');
const { createRenderTunnel } = require('./core/render-tunnel.js');
const { createUpdater } = require('./updater.js');
const RENDER_URL = 'https://movie-archive-catalog.onrender.com';

protocol.registerSchemesAsPrivileged([
  { scheme: 'poster', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// The portable launcher extracts the application to a temporary directory.
const portableDir = app.isPackaged && process.platform === 'win32' && process.env.PORTABLE_EXECUTABLE_DIR;
const portableDataDir = portableDir && path.join(portableDir, 'Movie Archive Data');
if (portableDataDir) {
  try {
    fs.mkdirSync(portableDataDir, { recursive: true });
    app.setPath('userData', portableDataDir);
    app.setPath('sessionData', portableDataDir);
  } catch (error) {
    dialog.showErrorBox('Movie Archive', `Cannot open the portable data folder:\n${portableDataDir}\n\n${error.message}`);
    app.exit(1);
  }
}

// A second launch must not open a second window: it quits at once and the first window comes forward.
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
app.on('second-instance', () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

async function renderEncryptionAvailable() {
  return await safeStorage.isAsyncEncryptionAvailable()
    && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text');
}

app.whenReady().then(async () => {
  if (!primary) return;
  const userData = app.getPath('userData');
  fs.mkdirSync(userData, { recursive: true });
  const tokenFile = path.join(userData, 'render-token.enc');
  let savedToken;
  try {
    const encrypted = await fs.promises.readFile(tokenFile);
    if (await renderEncryptionAvailable()) {
      const decrypted = await safeStorage.decryptStringAsync(encrypted);
      if (!decrypted.isTemporarilyUnavailable) savedToken = decrypted.result;
    }
  } catch { /* a missing or unreadable token can be replaced in Settings */ }
  const tunnel = createRenderTunnel({
    relayFetch: (url, options) => net.fetch(url, options),
    getCredentials: () => savedToken
      ? { url: RENDER_URL, token: savedToken }
      : { url: process.env.MOVIE_ARCHIVE_RENDER_URL || RENDER_URL, token: process.env.MOVIE_ARCHIVE_RENDER_TOKEN },
  });
  const api = createApi({
    tunnel,
    db: openDb(path.join(userData, 'archive.db')), userDataDir: userData,
    openPath: (p) => shell.openPath(p), openExternal: (u) => shell.openExternal(u),
    updater: createUpdater({ isPackaged: app.isPackaged && !portableDir }), version: require('../package.json').version,
  });

  api.initCatalog().catch(() => {}); // the phone catalog comes back when it was left on

  // poster://x/<file>: serves only files inside <userData>/posters (api.posterPath keeps the base name)
  protocol.handle('poster', (req) => {
    const file = api.posterPath(decodeURIComponent(new URL(req.url).pathname));
    return fs.existsSync(file) ? net.fetch(pathToFileURL(file).toString()) : new Response('', { status: 404 });
  });

  for (const name of Object.keys(api)) {
    if (name === 'startQueue' || name === 'startTransfer' || name === 'startPretranslate' || name === 'verifyCopy' || name === 'repairCopy' || name === 'downloadUpdate' || name === 'updateTop250') {
      // long runs: progress goes back on api:progress, the callback is always the last argument
      ipcMain.handle(`api:${name}`, (e, ...args) => api[name](...args, (p) => e.sender.send('api:progress', p)));
    } else {
      ipcMain.handle(`api:${name}`, (_e, ...args) => api[name](...args));
    }
  }
  ipcMain.handle('dialog:folder', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });

  // file pickers for backups; the renderer only gets the chosen path back
  const asFilters = (f) => (Array.isArray(f) ? f.filter((x) => x && typeof x.name === 'string' && Array.isArray(x.extensions)) : []);
  ipcMain.handle('dialog:save', async (_e, name, filters) => {
    const r = await dialog.showSaveDialog({ defaultPath: typeof name === 'string' ? name : undefined, filters: asFilters(filters) });
    return r.canceled ? null : r.filePath;
  });
  ipcMain.handle('dialog:open', async (_e, filters) => {
    const r = await dialog.showOpenDialog({ properties: ['openFile'], filters: asFilters(filters) });
    return r.canceled ? null : r.filePaths[0];
  });

  const win = new BrowserWindow({
    width: 1280, height: 800,
    // spellcheck off: it would load a dictionary into memory for a window with one search box
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  const settingsPage = path.join(__dirname, 'renderer', 'index.html');
  const fromDesktop = (event) => event.sender === win.webContents
    && event.senderFrame?.parent === null
    && event.senderFrame.url === pathToFileURL(settingsPage).href;
  ipcMain.handle('render:token-status', (event) => fromDesktop(event) && Boolean(savedToken));
  let savingRenderToken = false;
  ipcMain.handle('render:save-token', async (event, input) => {
    if (!fromDesktop(event) || savingRenderToken) return { ok: false, error: 'render_save' };
    const token = typeof input === 'string' ? input.trim() : '';
    if (!/^[!-~]{32,512}$/.test(token)) return { ok: false, error: 'render_format' };
    savingRenderToken = true;
    let saved = false;
    try {
      let response;
      try {
        response = await net.fetch(RENDER_URL + '/__render/ready', {
          method: 'POST', redirect: 'error', headers: { authorization: 'Bearer ' + token },
          signal: AbortSignal.timeout(75_000),
        });
        await response.body?.cancel();
      } catch {
        return { ok: false, error: 'render_connection' };
      }
      if (response.status !== 204) {
        return { ok: false, error: response.status === 401 ? 'render_auth' : 'render_connection' };
      }
      if (!(await renderEncryptionAvailable())) return { ok: false, error: 'render_save' };
      const encrypted = await safeStorage.encryptStringAsync(token);
      const temporary = tokenFile + '.tmp';
      await fs.promises.writeFile(temporary, encrypted, { mode: 0o600 });
      await fs.promises.rename(temporary, tokenFile);
      savedToken = token;
      saved = true;
      const catalog = await api.startCatalog();
      if (!catalog.ok) return { ok: false, saved: true, catalogError: catalog.error };
      await tunnel.stop();
      const connected = await api.startInternet();
      return { ok: connected.ok, saved: true, error: connected.error };
    } catch {
      return { ok: false, saved, error: saved ? 'render_connection' : 'render_save' };
    } finally {
      savingRenderToken = false;
    }
  });
  ipcMain.handle('report:save-delivery-pdf', async (event) => {
    if (event.sender !== win.webContents || event.senderFrame?.parent !== null) return { status: 'error' };
    try {
      const data = await win.webContents.printToPDF({ pageSize: 'A4', preferCSSPageSize: true, printBackground: true });
      const stamp = new Intl.DateTimeFormat('sv-SE').format(new Date());
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        defaultPath: path.join(app.getPath('documents'), `Delivery History - ${stamp}.pdf`),
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      if (canceled || !filePath) return { status: 'cancelled' };
      await fs.promises.writeFile(filePath, data);
      return { status: 'saved' };
    } catch {
      return { status: 'error' };
    }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(settingsPage);
});

app.on('window-all-closed', () => app.quit());
