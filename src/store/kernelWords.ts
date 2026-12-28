/**
 * The last step in putting what the kernel says into words for a person: whatever no wording of its own was written for.
 * Its own names for faces, edges and parts go by the step that made them, and what it says of its own workings becomes
 * what can be said honestly: that it couldn't, and what usually helps.
 */
const GROUPS = String.raw`\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|\[[^\[\]]*(?:\[[^\[\]]*\][^\[\]]*)*\]`;
const NAME = String.raw`f\d+:(?:[\w.:#@~|]|${GROUPS})*(?:\w|${GROUPS})`;
const EDGE = new RegExp(String.raw`\b(?:on |of )?the edge between "?(${NAME})"? and "?(${NAME})"?`, 'g');
const FACE = new RegExp(String.raw`\b(?:(?:the|a) face )?"?(${NAME})"?`, 'g');
const idOf = (name: string) => Number(/^f(\d+)/.exec(name)![1]);
const PLACE = /\(\s*(-?[\d.]+(?:e-?\d+)?), (-?[\d.]+(?:e-?\d+)?), (-?[\d.]+(?:e-?\d+)?)\s*\)/;

/** Where in the model a message is about, if it says. */
export function placeIn(text: string): [number, number, number] | null {
  const m = PLACE.exec(text);
  const p = m && ([Number(m[1]), Number(m[2]), Number(m[3])] as [number, number, number]);
  return p?.every(Number.isFinite) ? p : null;
}

/** What only means something to who works on the kernel: how it cuts, follows and samples things. */
const WORKINGS = /tangency|tessellation|\bstations?\b|\bloops?\b|\bvert(?:ex|ices)\b|\btraced?\b|\bmesh\b|interpolat|\bu = |\bv = |\be-\d|non-manifold|\bseams?\b|\bpatch(?:es)?\b|\bblends?\b|near-degenerate|internal error|\bsheets?'|\bedge \d+\b|\bface \d+\b/i;
const near = (text: string) => { const p = placeIn(text); return p ? ` near (${p.map((v) => Number(v.toFixed(1))).join(', ')})` : ''; };

/** `nameOf` gives the name a step has in the list, or null once it's gone. */
export function plainWords(text: string, nameOf: (feature: number) => string | null): string {
  const step = (id: number) => nameOf(id) ?? 'a step that’s gone';
  // The category comes at the start, or after the name of the step or part it's about.
  const [, head, kind, rest] = /^((?:.{0,80}?: )?)(internal error|near-degenerate input|invalid body|unsupported): ([\s\S]*)$/i.exec(text) ?? [null, '', '', text];
  let t = rest!;
  if (/internal/i.test(kind!)) t = `the app couldn’t work this shape out${near(rest!)}. That’s a fault of the app, not of your model. A slightly different size or place often gets round it`;
  else if (/invalid body/i.test(kind!)) t = `this wouldn’t give a closed, solid part${near(rest!)}. A slightly different size or place often gets round it`;
  else if (/degenerate/i.test(kind!) && WORKINGS.test(rest!)) {
    t = /\bblends?\b/i.test(rest!)
      ? `the rounding couldn’t be worked out${near(rest!)}, where faces meet almost smoothly. Try another size, or take an edge off the list`
      : `two faces touch or run almost along each other${near(rest!)}, so where they meet can’t be worked out. Move or resize one of them a little`;
  }
  return head + t
    .replace(new RegExp(String.raw`\bthere(?:'s| is) no (body|feature|face) "?(?:${NAME}|f\d+)"?`, 'g'), (_, what: string) => `the ${what === 'body' ? 'part' : what} it was made with isn’t there`)
    .replace(EDGE, (whole, a: string, b: string) => {
      const [x, y] = [step(idOf(a)), step(idOf(b))], lead = /^(on|of) /.exec(whole)?.[0] ?? '';
      return x === y ? `${lead}an edge of ${x}` : `${lead}the edge between ${x} and ${y}`;
    })
    .replace(FACE, (_, name: string) => `a face of ${step(idOf(name))}`)
    .replace(/\b(sketch |feature |step )?f(\d+)\b(?! ?mm)/g, (_, what: string | undefined, id: string) => nameOf(Number(id)) ?? (what ? `a ${what.trim()} that’s gone` : 'a step that’s gone'))
    .replace(new RegExp(PLACE, 'g'), (_, ...p: string[]) => `(${p.slice(0, 3).map((v) => Number(Number(v).toFixed(2))).join(', ')})`)
    .replace(/\bbod(y|ies) (?=\S*[A-Z])/g, (_, many: string) => (many === 'y' ? 'the part of ' : 'the parts of '));
}
