import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import solid from 'vite-plugin-solid';

export default defineConfig(({ command }) => ({
  base: './',
  // The app shows how to add its bridge to Claude Code, which takes the file's full path. A built copy can end up anywhere, so it doesn't have this computer's in it.
  define: { __BRIDGE__: JSON.stringify(command === 'serve' ? fileURLToPath(new URL('scripts/claude-bridge.mjs', import.meta.url)) : 'path/to/schmishape/scripts/claude-bridge.mjs') },
  plugins: [solid()],
  worker: { format: 'es' },
  // Colors are light-dark(), which has to stay as it is: written out for older browsers, a white sheet in a dark app goes dark.
  // apart.html is the frame documents are previewed in, apart from the open one.
  build: { target: 'es2022', cssTarget: 'chrome123', assetsInlineLimit: 0, rolldownOptions: { input: ['index.html', 'apart.html'] } },
  server: { port: 5183, strictPort: false },
}));
