/* Silent background puzzle miner.
   1. Fetch the archive list, keep the newest MONTHS months, store every game in IndexedDB.
   2. While the tab is open, scan one unscanned game at a time at depth 12 (your moves only, via the Web Worker).
   Games already scanned or fully reviewed are skipped, so progress survives reloads. */
import * as DB from './db.js';
import * as CC from './chesscom.js';
import * as Engine from './engine.js';

export const MONTHS = 12;          // how many monthly archives to index (raise it for your full history)
const DEPTH = 12;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const S = {user: '', phase: 'idle', paused: localStorage.getItem('cz-miner-paused') === '1',
  total: 0, scanned: 0, month: 0, months: 0, error: null};
const listeners = new Set();
const emit = () => listeners.forEach(f => f({...S}));
let runId = 0;

export const miner = {
  on(f) { listeners.add(f); f({...S}); },
  setUser(u) {
    u = (u || '').trim().toLowerCase();
    if (!u || u === S.user) return;
    Object.assign(S, {user: u, error: null, phase: 'idle', total: 0, scanned: 0});
    start();
  },
  toggle() {
    S.paused = !S.paused;
    localStorage.setItem('cz-miner-paused', S.paused ? '1' : '0');
    emit(); if (!S.paused) start();
  },
};

async function refresh() { Object.assign(S, await DB.minerStats(S.user)); emit(); }

async function start() {
  const id = ++runId;
  try {
    if (S.paused) { await refresh(); return; }
    await loop(id);
  } catch (e) {
    if (id === runId) { S.error = e.message || String(e); S.phase = 'error'; emit(); }
  }
}

async function loop(id) {
  const stale = () => id !== runId || S.paused, user = S.user;
  S.phase = 'archives'; S.error = null; await refresh();

  // 1. index archives (current month is refreshed at most every 30 min, older months once)
  const urls = (await CC.archives(user)).slice(-MONTHS); S.months = urls.length;
  const fetched = (await DB.getMeta('fetched:' + user)) || {};
  for (let i = 0; i < urls.length; i++) {
    if (stale()) return;
    S.month = i + 1; emit();
    const url = urls[i], newest = i === urls.length - 1;
    if (fetched[url] && (!newest || Date.now() - fetched[url] < 30 * 60e3)) continue;
    await CC.importRaw(await CC.month(url), user);
    fetched[url] = Date.now(); await DB.setMeta('fetched:' + user, fetched);
    await refresh(); await sleep(300);                   // be polite to the API
  }

  // 2. scan one game at a time; user-requested reviews always take priority
  await Engine.ready;
  S.phase = 'scanning'; emit();
  while (!stale()) {
    while (Engine.reviewBusy() && !stale()) await sleep(500);
    if (stale()) return;
    const g = await DB.nextUnscanned(user);
    if (!g) { S.phase = 'done'; await refresh(); return; }
    await Engine.mineGame(g.id, DEPTH);
    await refresh(); await sleep(50);
  }
}
