// The app's one way to Onshape. Its API can be called only so often in a year, so each request is counted on disk before
// it's sent, none is sent twice by itself, and every answer is kept. The secret key never gets from here to the page.
import { app, ipcMain, safeStorage } from 'electron';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import https from 'node:https';
import { dirname, join } from 'node:path';

/** How requests are made, which only the test program changes. Unlike fetch, this never repeats or redirects one by itself. */
export const way = { request: https.request, patience: 120_000 };
const LARGEST = 100 * 1024 * 1024;
const LIMIT = 50, MOST = 10_000;

/** What's said to the person. Any other error is one of the app's own, and its text stays here. */
class Plain extends Error {}

/**
 * All that's ever asked for. From v9 on, a feature's picks come with the ids Onshape has for the edges and faces, and
 * these three settings are those of its documentation. What docs/onshape-import.md says is a guess has only been read
 * about: the answer is kept whatever its form, as it was paid for.
 */
const place = (w) => `d/${w.did}/${w.wvm}/${w.wvmid}`;
const ENDPOINTS = {
  tabs: (w) => `/api/v10/documents/${place(w)}/elements`,
  folders: (w) => `/api/v10/documents/${place(w)}/contents`,
  features: (w) => `/api/v9/partstudios/${place(w)}/e/${w.eid}/features?rollbackBarIndex=-1&includeGeometryIds=true&noSketchGeometry=false`,
  shapes: (w) => `/api/v9/partstudios/${place(w)}/e/${w.eid}/bodydetails?rollbackBarIndex=-1&includeSurfaces=true&includeGeometricData=true`,
  variables: (w) => `/api/v9/variables/${place(w)}/e/${w.eid}/variables?includeValuesAndReferencedVariables=true`,
  assembly: (w) => `/api/v9/assemblies/${place(w)}/e/${w.eid}?includeMateFeatures=true&includeMateConnectors=true&includeNonSolids=true&excludeSuppressed=false`,
};
/** Those that are of the document and not of one of its tabs. */
const WHOLE = ['tabs', 'folders'];
const isId = (x) => typeof x === 'string' && /^\w{1,64}$/.test(x);
/** Where a request goes. The page only names what it wants, so nothing else can be reached from there. */
function asked(w) {
  const host = String(w?.host).toLowerCase();
  if (!Object.hasOwn(ENDPOINTS, w?.kind) || !/^([a-z0-9-]+\.)+onshape\.com$/.test(host) || ![w.did, w.wvmid].every(isId) || !['w', 'v', 'm'].includes(w.wvm) || (!WHOLE.includes(w.kind) && !isId(w.eid))) throw new Plain('That isn’t the address of a tab in an Onshape document.');
  if (w.kind === 'variables' && w.wvm === 'm') throw new Plain('Onshape gives variables only for a workspace or a version, not for a point in the history. Nothing was sent.');
  // At any other point its ids would be others than those the features name.
  if (w.kind === 'shapes' && w.wvm === 'w') throw new Plain('The finished shapes are only asked for as they were when the features were fetched. Nothing was sent.');
  return { host, path: ENDPOINTS[w.kind](w), kind: w.kind };
}

const folder = () => join(app.getPath('userData'), 'onshape');
/** Whole and on the disk before it returns, and for nobody else to read. */
function put(path, data) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const beside = `${path}.tmp`, f = openSync(beside, 'w', 0o600);
  try {
    for (let b = Buffer.from(data), at = 0; at < b.length;) at += writeSync(f, b, at);
    fsyncSync(f);
  } finally { closeSync(f); }
  renameSync(beside, path);
}

// ----- The count -----

const callsFile = () => join(folder(), 'calls.json');
const today = () => { const d = new Date(), two = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
/** By day. One that can't be read isn't taken for none: that would send more than the person allowed. */
function calls() {
  try {
    const c = JSON.parse(readFileSync(callsFile(), 'utf8'));
    if (Object.values(c.days).every(Number.isSafeInteger) && Number.isSafeInteger(c.limit)) return c;
  } catch (e) {
    if (e.code === 'ENOENT') return { days: {}, limit: LIMIT };
  }
  throw new Plain(`The count of calls can’t be read, so nothing is sent. To start again from none, delete ${callsFile()}`);
}
function count() {
  const c = calls(), day = today(), n = c.days[day] ?? 0;
  if (n >= c.limit) throw new Plain(`That’s today’s limit of ${c.limit} ${c.limit === 1 ? 'call' : 'calls'}, so nothing was sent. You can raise it below.`);
  c.days[day] = n + 1;
  try { put(callsFile(), JSON.stringify(c)); } catch { throw new Plain('The call couldn’t be counted on the disk, so it wasn’t sent.'); }
}

// ----- The keys -----

const keysFile = () => join(folder(), 'keys');
/** Those that can't be encrypted here, which go when the app closes. */
let unsaved = null;
/** Whether what's encrypted can only be read with the person's own keyring. Without one, Linux "encrypts" with a password everybody knows. */
const safe = () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend()));
const there = (path) => { try { return statSync(path).isFile(); } catch { return false; } };
function keep(access, secret) {
  const pair = [access, secret].map((k) => String(k ?? '').trim());
  if (!pair.every((k) => /^[\x21-\x7e]{8,200}$/.test(k))) throw new Plain('Those aren’t both whole keys. Copy each from Onshape again.');
  forget();
  if (!safe()) unsaved = pair;
  else try { put(keysFile(), safeStorage.encryptString(JSON.stringify(pair))); } catch { throw new Plain('The keys couldn’t be stored on this computer.'); }
}
function forget() {
  unsaved = null;
  rmSync(keysFile(), { force: true });
}
function keys() {
  if (unsaved) return unsaved;
  if (!there(keysFile())) throw new Plain('That needs your Onshape keys. Nothing was sent.');
  try { return JSON.parse(safeStorage.decryptString(readFileSync(keysFile()))); } catch { throw new Plain('The stored keys can’t be read any more. Forget them and enter them again. Nothing was sent.'); }
}

// ----- A request -----

/** How many more requests of this kind Onshape said it takes for now. It doesn't say how many are left of the year's. */
let left = null;

const minutes = (seconds) => (seconds > 90 ? `${Math.ceil(seconds / 60)} minutes` : 'a minute');
const KINDS = { features: 'a Part Studio', shapes: 'a Part Studio', variables: 'a Variable Studio', assembly: 'an assembly' };
function refusal(status, headers, host, kind) {
  if (status >= 300 && status < 400) {
    let to = '';
    try { to = new URL(headers.location, `https://${host}`).host; } catch { /* It doesn't say where. */ }
    if (!to || to === host) return 'Onshape sends this on to another place, and the app doesn’t follow it, as that would be one more call.';
    return `Onshape sends this on to another address, ${to}. The app doesn’t follow it, as your keys are only for ${host}.`;
  }
  if (status === 400) return KINDS[kind] ? `Onshape can’t give this for that tab. It may not be ${KINDS[kind]}.` : 'Onshape can’t give this for that document.';
  if (status === 401) return `Onshape doesn’t accept the keys. They may be deleted, or made for another address than ${host}, or this computer’s clock may be wrong.`;
  if (status === 402) return 'Onshape says this year’s calls are used up.';
  if (status === 403) return 'The keys aren’t allowed to read that. They need read access, and the document has to be yours or shared with you.';
  if (status === 404) return 'Onshape can’t find that. It may have been deleted, or it isn’t shared with you.';
  if (status === 429) return `Onshape wants a pause, as this was asked for too often. Try again in ${minutes(Number(headers['retry-after']) || 0)}.`;
  if (status >= 500) return 'Onshape has a fault of its own at the moment. Try again later.';
  return 'Onshape didn’t give an answer the app understands.';
}
function broken(e) {
  if (e instanceof Plain) return e;
  if (e.name === 'AbortError' || e.name === 'TimeoutError') return new Plain('Onshape took too long to answer. The call may still have counted.');
  if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'ETIMEDOUT'].includes(e.code)) return new Plain('Onshape can’t be reached. Is this computer online?');
  if (/CERT|SSL|TLS|SIGNED|ISSUER/.test(e.code)) return new Plain('The connection to Onshape isn’t secure, so nothing was sent.');
  return new Plain('The connection to Onshape broke off. The call may still have counted.');
}
/**
 * Signed as Onshape's documentation says under API Keys, so that the secret itself isn't sent. The signature is for this
 * address alone, and so is no use anywhere else.
 */
function signed(path, [access, secret]) {
  const [at, query = ''] = path.split('?'), date = new Date().toUTCString(), nonce = randomUUID().replaceAll('-', ''), type = 'application/json';
  const signature = createHmac('sha256', secret).update(`GET\n${nonce}\n${date}\n${type}\n${at}\n${query}\n`.toLowerCase()).digest('base64');
  return { Date: date, 'On-Nonce': nonce, 'Content-Type': type, Authorization: `On ${access}:HmacSHA256:${signature}` };
}
const send = ({ host, path, kind }, pair) => new Promise((done, fail) => {
  const headers = { ...signed(path, pair), Accept: 'application/json', 'Accept-Encoding': 'identity', 'User-Agent': 'schmishape' };
  const request = way.request({ host, path, headers, method: 'GET', agent: false, signal: AbortSignal.timeout(way.patience) }, async (answer) => {
    try {
      const n = answer.headers['x-rate-limit-remaining'];
      if (/^\d+$/.test(n)) left = Number(n);
      if (answer.statusCode !== 200) throw new Plain(refusal(answer.statusCode, answer.headers, host, kind));
      const parts = [];
      let size = Number(answer.headers['content-length']) || 0;
      const large = () => { if (size > LARGEST) throw new Plain('That’s too large for the app to take.'); };
      large();
      size = 0;
      for await (const part of answer) { parts.push(part); size += part.length; large(); }
      done(Buffer.concat(parts));
    } catch (e) {
      fail(broken(e));
      request.destroy();
    }
  });
  request.on('error', (e) => fail(broken(e)));
  request.end();
});

// ----- What's been answered -----

const answerFile = ({ host, path }) => join(folder(), 'answers', createHash('sha256').update(host + path).digest('hex').slice(0, 32));
/** When it was fetched. The note is written after the answer, so with a note the answer is whole. */
const when = (r) => { try { return JSON.parse(readFileSync(`${answerFile(r)}.about.json`, 'utf8')).when; } catch { return null; } };
function saved(r) {
  const at = when(r);
  try { return at && { when: at, text: readFileSync(`${answerFile(r)}.json`, 'utf8') }; } catch { return null; }
}
async function ask(what, r) {
  const pair = keys();
  count();
  const answer = await send(r, pair), text = answer.toString('utf8'), at = Date.now();
  // What isn't a list of tabs would be in the way of one from then on.
  let is;
  try { is = JSON.parse(text); } catch { /* Said below. */ }
  if (what.kind === 'tabs' ? !Array.isArray(is) : !is) throw new Plain('Onshape didn’t give an answer the app understands.');
  try {
    put(`${answerFile(r)}.json`, answer);
    put(`${answerFile(r)}.about.json`, JSON.stringify({ when: at, what: what.kind, from: `https://${r.host}${r.path}` }));
  } catch { /* It's still here for this once. */ }
  return { when: at, text };
}
/** Requests under way, so that two windows asking for the same share one. */
const under = new Map();
/** `saved` never sends anything, `fetch` only what isn't saved, and `again` always. */
function get(what, how) {
  const r = asked(what), key = r.host + r.path;
  const have = how === 'again' ? null : saved(r);
  if (have || how === 'saved') return have;
  if (!under.has(key)) under.set(key, ask(what, r).finally(() => under.delete(key)));
  return under.get(key);
}

function state() {
  const stored = unsaved ? 'open' : there(keysFile()) ? 'kept' : null, c = calls(), day = today();
  const year = Object.entries(c.days).reduce((n, [d, k]) => n + (d.startsWith(day.slice(0, 5)) ? k : 0), 0);
  // The keyring is only looked at when it's needed, as it may ask to be unlocked.
  return { stored, safe: stored ? stored === 'kept' : safe(), today: c.days[day] ?? 0, year, limit: c.limit, left };
}
function setLimit(n) {
  if (!Number.isSafeInteger(n) || n < 0 || n > MOST) throw new Plain(`The limit is a whole number up to ${MOST.toLocaleString('en')}.`);
  put(callsFile(), JSON.stringify({ ...calls(), limit: n }));
}

/** `mine` refuses whoever isn't the app's own page. Errors go back as words: thrown, Electron would put its own before them. */
export function serveOnshape(mine) {
  const serve = (name, f) => ipcMain.handle(`onshape-${name}`, async (e, ...given) => {
    mine(e);
    try { return { is: await f(...given) }; } catch (x) { return { error: x instanceof Plain ? x.message : 'The app couldn’t do that.' }; }
  });
  serve('state', state);
  serve('when', (whats) => whats.map((w) => when(asked(w))));
  serve('get', get);
  serve('keep', keep);
  serve('forget', forget);
  serve('limit', setLimit);
}
