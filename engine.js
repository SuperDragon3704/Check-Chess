/* Talks to analysis.worker.js. One job at a time; user-requested reviews always go before background mining. */
import * as DB from './db.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const worker = new Worker(new URL('./analysis.worker.js', import.meta.url));

let engineOk = false, engineErr = null, resolveReady, rejectReady;
export const ready = new Promise((res, rej) => { resolveReady = res; rejectReady = rej; });
ready.catch(() => {});

const jobs = new Map(); let seq = 0;
const st = {current: null, done: 0, total: 0, completed: 0, queue: [], error: null};
const depths = new Map();
let draining = false, mining = false;

worker.onmessage = ({data: m}) => {
  if (m.type === 'ready') { engineOk = true; resolveReady(); }
  else if (m.type === 'fatal') { engineErr = m.message; rejectReady(new Error(m.message)); }
  else if (m.type === 'progress') { if (m.kind === 'review') { st.done = m.done; st.total = m.total; } }
  else if (m.type === 'result') { jobs.get(m.jobId)?.res(m); jobs.delete(m.jobId); }
  else if (m.type === 'error') { jobs.get(m.jobId)?.rej(new Error(m.message)); jobs.delete(m.jobId); }
};
worker.onerror = e => { engineErr = 'The analysis worker failed to load: ' + (e.message || 'unknown error'); rejectReady(new Error(engineErr)); };

const run = (kind, game, depth) => new Promise((res, rej) => {
  const jobId = ++seq; jobs.set(jobId, {res, rej});
  worker.postMessage({cmd: 'job', jobId, kind, depth, game});
});
async function load(id) {
  const d = await DB.getGame(id);
  return {id, userColor: d.game.user_color,
    moves: d.moves.map(({ply, color, san, uci, fen_before, fen_after}) => ({ply, color, san, uci, fen_before, fen_after}))};
}

/* ----------------------------------------------------- user reviews */
async function drain() {
  if (draining) return; draining = true;
  try {
    while (st.queue.length) {
      while (mining) await sleep(100);
      const id = st.queue.shift();
      Object.assign(st, {current: id, done: 0, total: 0, error: null});
      try { await ready; await DB.saveAnalysis(id, await run('review', await load(id), depths.get(id)), 'review'); }
      catch (e) { st.error = e.message; }
      finally { st.current = null; st.completed++; }
    }
  } finally { draining = false; }
}
export function submit(ids, depth = 16) {
  if (engineErr) throw new Error(engineErr);
  for (const id of ids) if (id !== st.current && !st.queue.includes(id)) { st.queue.push(id); depths.set(id, Math.max(8, Math.min(depth, 24))); }
  drain();
  return status();
}
export const status = () => ({...st, queue: [...st.queue], running: st.current !== null || st.queue.length > 0});
export const reviewBusy = () => draining || st.queue.length > 0;

/* ------------------------------------------------ background mining */
export async function mineGame(id, depth = 12) {
  while (draining) await sleep(300);
  mining = true;                                   // set synchronously after the wait so reviews can't interleave
  try {
    await ready;
    const res = await run('mine', await load(id), depth);
    await DB.saveAnalysis(id, {puzzles: res.puzzles}, 'mine');
  } catch (e) {
    if (!engineOk) throw e;
    await DB.markScanned(id);                      // a bad game must never block the queue
  } finally { mining = false; }
}

export async function config() {
  try {
    await Promise.race([ready, sleep(90000).then(() => { throw new Error('The engine took too long to load.'); })]);
    return {stockfish: true, default_depth: 16};
  } catch (e) { return {stockfish: false, error: e.message}; }
}
