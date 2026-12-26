// The desktop app with its file dialogs answered by a script, for scripts/desktop-test.mjs. It isn't in the package.
import { app, BrowserWindow, dialog, shell } from 'electron';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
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
await import('./main.mjs');
