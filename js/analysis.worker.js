/* Web Worker: drives Stockfish (WASM, nested worker) and does all game analysis off the main thread.
   Jobs:  review → every move of both sides, full classification, accuracy, puzzles
          mine   → only the user's moves, cheap shortcuts, saves blunders / missed wins as puzzles */
importScripts('https://cdnjs.cloudflare.com/ajax/libs/chess.js/0.10.3/chess.min.js');

const MATE = 1e4, CLAMP = 1e3, DECISIVE = 600;
const BANDS = [[15, 'best'], [45, 'good'], [100, 'inaccuracy'], [250, 'mistake']];
const LABELS = ['brilliant', 'best', 'good', 'inaccuracy', 'mistake', 'blunder'];
const VAL = {p: 1, n: 3, b: 3, r: 5, q: 9};

/* ------------------------------------------------------------ maths */
const winChance = cp => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
const moveAcc = (b, a) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, winChance(b) - winChance(a))) - 3.1669));
const clamp = cp => Math.max(-CLAMP, Math.min(CLAMP, cp));
const mv = u => ({from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4]});
const avg = xs => xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length * 10) / 10 : 0;

function material(fen, side) {                   // side 'w' | 'b' → that side's material minus the other's
  let w = 0, b = 0;
  for (const ch of fen.split(' ')[0]) { const l = ch.toLowerCase(), v = VAL[l]; if (v) ch === l ? b += v : w += v; }
  return side === 'w' ? w - b : b - w;
}
function classify(cpl, before, after) {          // before/after: mover's point of view
  let label = 'blunder';
  for (const [limit, name] of BANDS) if (cpl <= limit) { label = name; break; }
  if (before > 150 && after < -150) return 'blunder';
  if (after >= DECISIVE && (label === 'mistake' || label === 'blunder')) return 'inaccuracy';
  return label;
}
function isBrilliant(fen, played, pv, cpl, before, after, alt) {
  if (cpl > 10 || alt == null || !pv.length || pv[0] !== played || played.length > 4) return false;
  if (after < 100 || before > 500 || before - alt < 150) return false;
  const c = new Chess(fen), me = c.turn(), start = material(fen, me);
  c.move(mv(played));
  if (pv.length > 1) c.move(mv(pv[1]));
  return material(c.fen(), me) - start <= -2;     // down 2+ points after the opponent's best reply
}
function sanOf(fen, uci) { const r = new Chess(fen).move(mv(uci)); return r ? r.san : uci; }
function sanLine(fen, ucis) {
  const c = new Chess(fen), out = [];
  for (const u of ucis) { const r = c.move(mv(u)); if (!r) break; out.push(r.san); }
  return out;
}
function judge(fen, uci, a0, afterWhite, sign) {
  const before = sign * a0.cp, after = sign * afterWhite, cpl = Math.max(0, clamp(before) - clamp(after));
  const alt = a0.alt_cp == null ? null : sign * a0.alt_cp;
  let label = classify(cpl, before, after);
  if (label === 'best' && isBrilliant(fen, uci, a0.pv, cpl, before, after, alt)) label = 'brilliant';
  return {before, after, cpl, label, alt};
}
function makePuzzle(m, a0, j, classification, source) {
  const accepted = [a0.pv[0]];
  if (j.alt != null && a0.alt_uci && j.before - j.alt <= 20) accepted.push(a0.alt_uci);   // near-equal alternative
  return {ply: m.ply, fen: m.fen_before, played_san: m.san, played_uci: m.uci, solution_uci: a0.pv,
    solution_san: sanLine(m.fen_before, a0.pv), accepted, classification, cpl: j.cpl, source};
}

/* ----------------------------------------------------------- engine */
let sf = null, curMulti = 0, isReady = false, resolveReady;
const ready = new Promise(r => resolveReady = r);
const waitLine = pred => new Promise(res => { sf.onmessage = e => { const l = String(e.data); if (pred(l)) res(l); }; });
const fatal = message => postMessage({type: 'fatal', message});

async function initEngine() {
  let man;
  try { man = await (await fetch('../engine/manifest.json', {cache: 'no-cache'})).json(); }
  catch { return fatal('Engine files are missing. Run scripts/fetch-engine.mjs, or deploy with the included GitHub Action.'); }
  setTimeout(() => { if (!isReady) fatal('The engine took too long to start.'); }, 90000);
  sf = new Worker(new URL('../engine/' + man.js, self.location.href).href);
  sf.onerror = e => fatal('Stockfish failed to start: ' + (e.message || 'unknown error'));
  sf.postMessage('uci'); await waitLine(l => l === 'uciok');
  sf.postMessage('setoption name Hash value 32');
  sf.postMessage('isready'); await waitLine(l => l === 'readyok');
  isReady = true; resolveReady(); postMessage({type: 'ready'});
}

async function evalPos(fen, depth, multi) {      // → {cp (White POV), pv, alt_cp, alt_uci}
  const c = new Chess(fen);
  if (c.game_over()) return {cp: c.in_checkmate() ? (c.turn() === 'w' ? -MATE : MATE) : 0, pv: [], alt_cp: null, alt_uci: null};
  if (multi !== curMulti) { sf.postMessage('setoption name MultiPV value ' + multi); curMulti = multi; }
  const sign = c.turn() === 'w' ? 1 : -1;
  const lines = await new Promise(res => {
    const best = {};
    sf.onmessage = e => {
      const l = String(e.data);
      if (l.startsWith('bestmove')) return res(best);
      if (!l.startsWith('info') || !l.includes(' pv ') || /\b(lowerbound|upperbound)\b/.test(l)) return;
      const sc = /score (cp|mate) (-?\d+)/.exec(l); if (!sc) return;
      const k = +(/multipv (\d+)/.exec(l)?.[1] || 1);
      best[k] = {cp: sc[1] === 'cp' ? +sc[2] : (+sc[2] > 0 ? MATE : -MATE), pv: l.split(' pv ')[1].trim().split(' ')};
    };
    sf.postMessage('position fen ' + fen);
    sf.postMessage('go depth ' + depth);
  });
  if (!lines[1]) throw new Error('Engine returned no analysis.');
  return {cp: sign * lines[1].cp, pv: lines[1].pv.slice(0, 6),
    alt_cp: lines[2] ? sign * lines[2].cp : null, alt_uci: lines[2] ? lines[2].pv[0] : null};
}

/* ------------------------------------------------------------- jobs */
async function review(game, depth, progress) {
  const m = game.moves, fens = [m[0].fen_before, ...m.map(x => x.fen_after)], R = [];
  for (let i = 0; i < fens.length; i++) { R.push(await evalPos(fens[i], depth, 2)); progress(i + 1, fens.length); }
  const rows = [], puzzles = [], accs = {white: [], black: []}, cpls = {white: [], black: []};
  const counts = {white: {}, black: {}};
  for (const side of ['white', 'black']) for (const k of LABELS) counts[side][k] = 0;

  m.forEach((x, i) => {
    const sign = x.color === 'white' ? 1 : -1, a0 = R[i], a1 = R[i + 1];
    const j = judge(x.fen_before, x.uci, a0, a1.cp, sign);
    const bestUci = a0.pv[0] || x.uci;
    rows.push({ply: x.ply, eval_before: a0.cp, eval_after: a1.cp, cpl: j.cpl, classification: j.label,
      best_uci: bestUci, best_san: a0.pv[0] ? sanOf(x.fen_before, bestUci) : x.san, pv: a0.pv, alt_uci: a0.alt_uci});
    accs[x.color].push(moveAcc(j.before, j.after)); cpls[x.color].push(j.cpl); counts[x.color][j.label]++;
    if (x.color === game.userColor && ['inaccuracy', 'mistake', 'blunder'].includes(j.label)
        && j.before > -500 && a0.pv.length && x.uci !== bestUci)
      puzzles.push(makePuzzle(x, a0, j, j.label, 'review'));
  });
  return {rows, puzzles, review: {white_accuracy: avg(accs.white), black_accuracy: avg(accs.black),
    white_acpl: avg(cpls.white), black_acpl: avg(cpls.black), counts, depth}};
}

/** Cheap pass over the user's moves only. If the user played the engine's #1 or #2 move, the
    position after it needs no second search (its eval is already known from the same search). */
async function mine(game, depth, progress) {
  const mine = game.moves.filter(x => x.color === game.userColor), puzzles = [];
  for (let i = 0; i < mine.length; i++) {
    const x = mine[i], sign = x.color === 'white' ? 1 : -1;
    const a0 = await evalPos(x.fen_before, depth, 2);
    const afterWhite = x.uci === a0.pv[0] ? a0.cp
      : x.uci === a0.alt_uci ? a0.alt_cp
      : (await evalPos(x.fen_after, depth, 1)).cp;
    const j = judge(x.fen_before, x.uci, a0, afterWhite, sign);
    const missedWin = j.before >= 300 && j.after < 120;
    if ((j.label === 'blunder' || missedWin) && j.before > -500 && a0.pv.length && x.uci !== a0.pv[0])
      puzzles.push(makePuzzle(x, a0, j, j.label === 'blunder' ? 'blunder' : 'missed', 'miner'));
    progress(i + 1, mine.length);
  }
  return {puzzles};
}

onmessage = async e => {
  const {cmd, jobId, kind, depth, game} = e.data;
  if (cmd !== 'job') return;
  try {
    await ready;
    sf.postMessage('ucinewgame'); sf.postMessage('isready'); await waitLine(l => l === 'readyok');
    const progress = (done, total) => postMessage({type: 'progress', jobId, kind, done, total});
    const out = kind === 'mine' ? await mine(game, depth, progress) : await review(game, depth, progress);
    postMessage({type: 'result', jobId, kind, ...out});
  } catch (err) {
    postMessage({type: 'error', jobId, message: String(err && err.message || err)});
  }
};
initEngine();
