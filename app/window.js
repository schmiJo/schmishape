// The desktop app can have many windows, each with a document of its own. They share the browser's storage, so what
// belongs to a document is kept under the window's number here, before any of the app's code reads it. Settings, versions
// and what the kernel built are the same for all of them. The first window, 0, keeps things as a browser does.
(() => {
  const app = window.schmishapeDesktop, n = app?.window;
  if (n === undefined) return;
  // Everything about the open document. src/store/versions.ts says which of it goes into a file.
  const OWN = /^schmishape\.((tabs|title|variables|variable-folders|variable-notes|opened-from|folded-variables|saved|branch|tab-pictures)$|(document|assembly|drawing|dimension-places)(\.|$))/;
  const real = window.localStorage, mine = n ? `window-${n}/` : '';
  if (app.fresh && !sessionStorage.getItem('schmishape.begun')) {
    // The number was another window's, which was closed for good.
    for (const k of Object.keys(real)) if (k.startsWith(mine) && OWN.test(k.slice(mine.length))) real.removeItem(k);
  }
  sessionStorage.setItem('schmishape.begun', 'yes');
  if (!n) return;
  const to = (k) => (OWN.test(k) ? mine + k : String(k));
  // By number it has this window's own under their plain names, and those of the others under their whole ones, so that
  // whoever looks for what's still used by any document finds it.
  const names = () => Object.keys(real).flatMap((k) => (k.startsWith(mine) ? [k.slice(mine.length)] : OWN.test(k) ? [] : [k]));
  Object.defineProperty(window, 'localStorage', { value: {
    get length() { return names().length; },
    key: (i) => names()[i] ?? null,
    getItem: (k) => real.getItem(to(k)),
    setItem: (k, v) => real.setItem(to(k), v),
    removeItem: (k) => real.removeItem(to(k)),
    clear: () => { for (const k of names()) real.removeItem(to(k)); },
  } });
})();
