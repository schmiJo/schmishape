// The desktop app with its file dialogs answered by a script, for scripts/desktop-test.mjs. It isn't in the package.
import { dialog, shell } from 'electron';
import { writeFileSync } from 'node:fs';
const next = () => process.env.SCHMISHAPE_TEST_SAVE;
dialog.showSaveDialog = async () => ({ canceled: !next(), filePath: next() });
dialog.showOpenDialog = async (_win, options) => {
  const path = options.properties.includes('openDirectory') ? process.env.SCHMISHAPE_TEST_FOLDER : process.env.SCHMISHAPE_TEST_OPEN;
  return { canceled: !path, filePaths: [path] };
};
shell.showItemInFolder = (path) => writeFileSync(process.env.SCHMISHAPE_TEST_SHOWN, path);
await import('./main.mjs');
