import type { Value } from '../store/variables';
import { validName } from '../store/variables';
import type { Note } from './convert';
import { readExpression, tidy } from './expression';
import type { Json } from './sketch';

/** What the Variable Studios of a document come to: each variable as it's written here, and what it's worth in mm and degrees. */
export interface VariableStudio { name: string; variables: { name: string; value: Value; now: number; note: string }[]; notes: Note[] }

/**
 * Reads them all together, as one can use another's. Onshape lists those a Variable Studio takes from another as well,
 * under a reference to it, and they count only where the other isn't here.
 */
export function readVariables(answers: { eid: string; name: string; text: string }[]): { studios: VariableStudio[]; known: Map<string, number> } {
  const known = new Map<string, number>(), studios: VariableStudio[] = answers.map((a) => ({ name: a.name, variables: [], notes: [] }));
  const waiting: { at: VariableStudio; name: string; from: Json; own: boolean }[] = [], ids = new Set(answers.map((a) => a.eid));
  answers.forEach(({ text }, i) => {
    const given = JSON.parse(text);
    if (!Array.isArray(given)) { studios[i].notes.push({ feature: studios[i].name, what: 'has no list of variables in what Onshape gave' }); return; }
    for (const group of given) {
      const from = group?.variableStudioReference?.referenceElementId;
      if (from && ids.has(from) && from !== answers[i].eid) continue;
      for (const v of group?.variables ?? []) if (typeof v?.name === 'string') waiting.push({ at: studios[i], name: v.name, from: v, own: !from });
    }
  });
  waiting.sort((a, b) => Number(b.own) - Number(a.own));
  // Whatever only needs what's known already, until nothing more comes of it.
  for (let more = true; more;) {
    more = false;
    for (const w of [...waiting]) {
      const amount = readExpression(String(w.from.expression ?? ''), known);
      if (!amount || !Number.isFinite(amount.value)) continue;
      waiting.splice(waiting.indexOf(w), 1);
      more = true;
      take(w, amount.text, amount.value);
    }
  }
  // One that can't be written here still has what it comes to, if Onshape says so.
  for (const w of waiting) {
    const amount = typeof w.from.value === 'string' ? readExpression(w.from.value, known) : null;
    if (amount && Number.isFinite(amount.value)) {
      take(w, tidy(amount.value), amount.value);
      w.at.notes.push({ feature: w.name, what: `is only its value here, as “${w.from.expression}” can’t be worked out` });
    } else w.at.notes.push({ feature: w.name, what: `can’t be worked out here, “${w.from.expression ?? ''}”` });
  }
  function take(w: (typeof waiting)[number], value: Value, now: number) {
    if (!validName(w.name)) return void w.at.notes.push({ feature: w.name, what: 'has a name that can’t be used here' });
    const other = known.get(w.name);
    if (other !== undefined) { if (Math.abs(other - now) > 1e-9) w.at.notes.push({ feature: w.name, what: 'is in another Variable Studio too, with another value. The other one was taken' }); return; }
    known.set(w.name, now);
    w.at.variables.push({ name: w.name, value, now: tidy(now), note: typeof w.from.description === 'string' ? w.from.description.trim() : '' });
  }
  return { studios, known };
}

/** The variables a Part Studio's features use and none of them assigns. Nothing in the answer says where those are from. */
export function borrowed(answer: Json): string[] {
  const own = new Set<string>(), used = new Set<string>();
  const walk = (v: Json) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (typeof v.expression === 'string') for (const m of v.expression.matchAll(/#([A-Za-z_]\w*)/g)) used.add(m[1]);
      if ((v.featureType === 'assignVariable' || v.featureType === 'variable') && Array.isArray(v.parameters)) for (const p of v.parameters) { const q = p?.message ?? p; if (q?.parameterId === 'name') own.add(String(q.value)); }
      Object.values(v).forEach(walk);
    }
  };
  walk(answer.features);
  return [...used].filter((n) => !own.has(n));
}

/** The same answer with those variables assigned before anything else, so that it converts by itself. */
export function withVariables(answer: Json, names: string[], known: Map<string, number>): Json {
  const first = names.map((n) => ({ btType: 'BTMFeature-134', featureType: 'assignVariable', featureId: `shared.${n}`, name: `#${n}`, parameters: [
    { btType: 'BTMParameterString-149', parameterId: 'name', value: n }, { btType: 'BTMParameterEnum-145', parameterId: 'variableType', value: 'ANY' }, { btType: 'BTMParameterQuantity-147', parameterId: 'anyValue', expression: String(tidy(known.get(n)!)) },
  ] }));
  return { ...answer, features: [...first, ...answer.features] };
}
