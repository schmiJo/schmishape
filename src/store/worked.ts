// What expressions come to, worked out by the kernel in an engine beside the document's and remembered. What's known of an
// expression goes by the values of the names in it, so with other values it isn't known until it's worked out again, and
// nothing old is ever shown for it.
import { createSignal } from 'solid-js';
import { namesIn, valuesWith } from './variables';
import { unitProblem } from './units';

export type Env = Record<string, number>;
/** Null is one that can't be worked out. */
const known = new Map<string, number | null>();
const asked = new Map<string, { expression: string; env: Env }>();
const [count, setCount] = createSignal(0);
/** Goes up when more has been worked out. */
export const workedOut = count;

const FUNCTION_NAMES = new Set(['pi']);
const keyOf = (expression: string, env: Env) => JSON.stringify([expression, ...[...new Set(namesIn(expression))].map((n) => [n, env[n] ?? null])]);

/** What an expression comes to with these values, null if it can't be worked out, or undefined until it's known, which `workedOut` tells. */
export function valueOf(expression: string, env: Env): number | null | undefined {
  const plain = Number(expression);
  if (expression.trim() && Number.isFinite(plain)) return plain;
  const key = keyOf(expression, env);
  if (known.has(key)) return known.get(key);
  if (!expression.trim() || unitProblem(expression) || namesIn(expression).some((n) => !Object.hasOwn(env, n) && !FUNCTION_NAMES.has(n))) return null;
  if (!asked.size) queueMicrotask(() => void work());
  asked.set(key, { expression, env });
  return undefined;
}

/** Waits until all that has been asked for is worked out. */
export async function allWorkedOut() { while (asked.size) await new Promise((r) => setTimeout(r, 5)); }

let working = false;
async function work() {
  if (working) return;
  working = true;
  try {
    while (asked.size) {
      // Those that agree on the values of all they name go together.
      const env: Env = {}, now: [string, string][] = [];
      for (const [key, x] of asked) {
        const names = namesIn(x.expression).filter((n) => Object.hasOwn(x.env, n));
        if (names.some((n) => Object.hasOwn(env, n) && env[n] !== x.env[n])) continue;
        for (const n of names) env[n] = x.env[n];
        now.push([key, x.expression]);
      }
      const values = await valuesWith(now.map(([, e]) => e), env).catch(() => now.map(() => null));
      if (known.size > 5000) known.clear();
      now.forEach(([key], i) => { known.set(key, values[i]); asked.delete(key); });
      setCount((n) => n + 1);
    }
  } finally {
    working = false;
  }
}
