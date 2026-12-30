export const calls = (n: number) => `${n || 'no'} ${n === 1 ? 'call' : 'calls'}`;
/** What the app says went wrong comes back beside the answer, and is thrown here. */
export async function said<T>(asked: Promise<{ is: T; error?: undefined } | { error: string }>): Promise<T> {
  const r = await asked;
  if (r.error !== undefined) throw new Error(r.error);
  return r.is;
}
export const day = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(new Date(t).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
