// Light or dark before anything is painted, so a dark app doesn't start with a white flash. src/ui/theme.ts takes over.
// It's a file of its own as the desktop app allows no script written into the page.
(() => {
  let chosen = null;
  try { chosen = localStorage.getItem('schmishape.theme'); } catch { /* Then it's as the computer is. */ }
  const dark = chosen === 'dark' || (chosen !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();
