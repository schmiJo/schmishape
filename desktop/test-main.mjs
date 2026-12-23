// The desktop app with its file dialogs answered by a script, for scripts/desktop-test.mjs. It isn't in the package.
import { dialog } from 'electron';
const next = () => process.env.SCHMISHAPE_TEST_SAVE;
dialog.showSaveDialog = async () => ({ canceled: !next(), filePath: next() });
dialog.showOpenDialog = async () => ({ canceled: !process.env.SCHMISHAPE_TEST_OPEN, filePaths: [process.env.SCHMISHAPE_TEST_OPEN] });
await import('./main.mjs');
