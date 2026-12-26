/** Quiet colors for parts nobody has given one, light enough for their edges to show, and none near the amber of what's selected. */
const TINTS = ['#8ba7bf', '#97b08c', '#bf9a8c', '#a699bd', '#83b0ac', '#b992a8', '#a9ab80'];
/** The first part's, which goes with the theme. Given to another part by hand, it's drawn the same way. */
export const ALLOY = '#c4ccd1';

/**
 * The colors a Part Studio's parts have by default, by the kernel's names, so that parts can be told apart. The first is
 * the plain alloy and isn't in the list. Each goes by the number of the feature that made it, so a part made later never
 * changes another's, and takes the next color if a part before it has that one, until all are taken.
 */
export function tintsOf(parts: { name: string }[]): Map<string, string> {
  const out = new Map<string, string>(), taken = new Set<number>();
  parts.slice(1).forEach((p) => {
    if (taken.size === TINTS.length) taken.clear();
    let k = Number(/\d+/.exec(p.name)?.[0] ?? 0) % TINTS.length;
    while (taken.has(k)) k = (k + 1) % TINTS.length;
    taken.add(k);
    out.set(p.name, TINTS[k]);
  });
  return out;
}
