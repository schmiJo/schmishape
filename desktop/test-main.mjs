// The desktop app with its file dialogs answered by a script, for scripts/desktop-test.mjs. It isn't in the package.
import { app, BrowserWindow, dialog, safeStorage, session, shell } from 'electron';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { connect, Socket } from 'node:net';
import { way } from './onshape.mjs';
// Never the person's own Documents.
app.setPath('documents', process.env.SCHMISHAPE_TEST_DOCUMENTS);
const next = () => process.env.SCHMISHAPE_TEST_SAVE;
dialog.showSaveDialog = async () => ({ canceled: !next(), filePath: next() });
dialog.showOpenDialog = async (_win, options) => {
  const path = options.properties.includes('openDirectory') ? process.env.SCHMISHAPE_TEST_FOLDER : process.env.SCHMISHAPE_TEST_OPEN;
  return { canceled: !path, filePaths: [path] };
};
// What's asked goes into a file, and the answer comes from one.
dialog.showMessageBox = async (_win, options) => {
  appendFileSync(process.env.SCHMISHAPE_TEST_ASKED, `${options.message}\n`);
  return { response: options.buttons.indexOf(readFileSync(process.env.SCHMISHAPE_TEST_ANSWER, 'utf8')) };
};
// As the window's own cross closes it, which a page can't do by itself.
app.on('browser-window-created', (_e, win) => win.webContents.on('console-message', (e) => { if (e.message === 'close this window') win.close();
  if (e.message === 'close every window') for (const w of BrowserWindow.getAllWindows()) w.close();
}));
shell.showItemInFolder = (path) => writeFileSync(process.env.SCHMISHAPE_TEST_SHOWN, path);

// Nothing here may ever get to Onshape: a way there is cut off, and noted, which fails the test. The person's calls are few.
const reached = (what) => appendFileSync(process.env.SCHMISHAPE_TEST_REACHED, `${what}\n`);
const isOnshape = (host) => /(^|\.)onshape\.com(\.invalid)?$/i.test(String(host));
const { connect: join } = Socket.prototype;
Socket.prototype.connect = function (...given) {
  const to = [given].flat(2).find((x) => x?.host || typeof x === 'string'), host = to?.host ?? to;
  if (!isOnshape(host)) return join.apply(this, given);
  reached(host);
  process.nextTick(() => this.destroy(Object.assign(new Error('Cut off by the test'), { code: 'ENOTFOUND' })));
  return this;
};
// An address that can't exist shows that this works.
connect({ host: 'guard.onshape.com.invalid', port: 443 }).on('error', () => {});
void app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest({ urls: ['*://*.onshape.com/*'] }, (d, answer) => { reached(d.url); answer({ cancel: true }); }));
app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.onshape.com ~NOTFOUND');
// Links would open in the person's own browser.
shell.openExternal = async (url) => { reached(url); };

// Requests for Onshape go to the test's own server, which sees by their Host whom they were for.
way.request = (options, answered) => http.request({ ...options, host: '127.0.0.1', port: process.env.SCHMISHAPE_TEST_ONSHAPE ?? 9, headers: { ...options.headers, Host: options.host } }, answered);
way.patience = 3000;
// Never the person's own keyring. Without this one there's none, by a switch the test starts with.
if (process.env.SCHMISHAPE_TEST_KEYRING) {
  const turned = (b) => Buffer.from(b).map((x) => x ^ 0x5a);
  Object.assign(safeStorage, { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'gnome_libsecret', encryptString: turned, decryptString: (b) => turned(b).toString() });
}
await import('./main.mjs');
