import {api} from './api.js';
import {miner} from './miner.js';
const $$ = (s, r = document) => r.querySelector(s);
const PIECES = 'https://chessboardjs.com/img/chesspieces/wikipedia/{piece}.png';
const LABEL = {brilliant:'Brilliant', best:'Best', good:'Good', inaccuracy:'Inaccuracy', mistake:'Mistake', blunder:'Blunder', missed:'Missed win'};
const state = {user: localStorage.getItem('cz-user') || '', games: [], game: null, status: {}, completed: 0, filter: 'unsolved'};

/* ---------------- helpers ---------------- */
let toastTimer;
function toast(msg) { const t = $$('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200); }
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const badge = c => `<span class="badge c-${c}"><i class="dot"></i>${LABEL[c]}</span>`;
const winPct = cp => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, cp)))) - 1);
function fmtEval(cp) { if (cp == null) return '–'; if (Math.abs(cp) >= 9000) return cp > 0 ? '+M' : '−M'; const v = (cp / 100).toFixed(1); return (cp > 0 ? '+' : cp < 0 ? '−' : '') + Math.abs(v); }
const sqOf = u => [u.slice(0, 2), u.slice(2, 4)];
function markSquares(sel, cls, squares) {
  $(sel + ' .square-55d63').removeClass(cls);
  squares.forEach(s => $(`${sel} .square-${s}`).addClass(cls));
}
function dateStr(ts) { return ts ? new Date(ts * 1000).toLocaleDateString(undefined, {month: 'short', day: 'numeric'}) : ''; }
function outcome(g) { const r = g.result, w = g.user_color === 'white'; if (r === '1/2-1/2') return 'draw'; return (r === '1-0') === w ? 'win' : 'loss'; }

/* ---------------- tabs ---------------- */
function moveIndicator() {
  const t = $$('.tab.active'), ind = $$('#tabInd');
  ind.style.transform = `translate3d(${t.offsetLeft}px,0,0) scaleX(${t.offsetWidth / 100})`;
}
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + t.dataset.view));
  moveIndicator(); resizeBoards();
  if (t.dataset.view === 'puzzles') loadPuzzles();
}));
document.querySelectorAll('.swatch').forEach(s => s.addEventListener('click', () => {
  document.body.dataset.board = s.dataset.board;
  document.querySelectorAll('.swatch').forEach(x => x.classList.toggle('on', x === s));
}));

/* ---------------- sync popover ---------------- */
const pop = $$('#popover');
$$('#syncBtn').onclick = e => { e.stopPropagation(); pop.classList.toggle('open'); };
document.addEventListener('click', e => { if (!pop.contains(e.target)) pop.classList.remove('open'); });
$$('#syncMode').addEventListener('click', e => {
  const m = e.target.dataset.m; if (!m) return;
  document.querySelectorAll('#syncMode button').forEach(b => b.classList.toggle('on', b === e.target));
  $$('#syncLast').hidden = m !== 'last'; $$('#syncRange').hidden = m !== 'range';
});
$$('#syncGo').onclick = async () => {
  const user = $$('#username').value.trim();
  if (!user) return toast('Enter your Chess.com username first.');
  setUser(user);
  const range = !$$('#syncRange').hidden;
  const body = {username: user};
  if (range) { body.start = $$('#dStart').value || null; body.end = $$('#dEnd').value || null; if (!body.start && !body.end) return toast('Pick at least one date.'); }
  else body.last_n = +$$('#lastN').value || 20;
  const btn = $$('#syncGo'); btn.disabled = true; $$('#syncMsg').textContent = 'Fetching…'; $$('#syncMsg').classList.add('pulse');
  try {
    const r = await api('/sync', body);
    $$('#syncMsg').textContent = `${r.imported} new, ${r.skipped} already saved`;
    toast(r.imported ? `Imported ${r.imported} game${r.imported === 1 ? '' : 's'}` : 'No new games found');
    await loadGames();
    pop.classList.remove('open');
  } catch (e) { $$('#syncMsg').textContent = e.message; toast(e.message); }
  finally { btn.disabled = false; $$('#syncMsg').classList.remove('pulse'); }
};
function setUser(u) { state.user = u; localStorage.setItem('cz-user', u); miner.setUser(u); }
$$('#username').value = state.user;
$$('#username').addEventListener('keydown', e => { if (e.key === 'Enter') { setUser(e.target.value.trim()); loadGames(); } });

/* ---------------- game list ---------------- */
async function loadGames() {
  if (!state.user) return;
  state.games = await api('/games?username=' + encodeURIComponent(state.user));
  renderGames();
}
function renderGames() {
  const el = $$('#gameList'), st = state.status, queued = new Set(st.queue || []);
  if (!state.games.length) { el.innerHTML = '<div class="empty">No games saved yet. Use “Sync games”.</div>'; return; }
  el.innerHTML = state.games.map(g => {
    const opp = g.user_color === 'white' ? g.black : g.white, o = outcome(g);
    const col = o === 'win' ? 'var(--sage)' : o === 'loss' ? 'var(--terracotta)' : 'var(--muted)';
    const busy = st.current === g.id || queued.has(g.id);
    const right = busy ? '<span class="label pulse">reviewing</span>' : g.analyzed ? `<span class="mono label">${g.accuracy?.toFixed(0) ?? ''}%</span>` : '';
    return `<div class="game ${state.game?.game.id === g.id ? 'sel' : ''}" data-id="${g.id}">
      <div style="min-width:0"><div class="who"><i class="dot" style="--c:${col};margin-right:8px"></i>${esc(opp)}</div>
      <div class="sub">${dateStr(g.end_time)} · ${esc(g.time_class || '')}</div></div>${right}</div>`;
  }).join('');
}
$$('#gameList').addEventListener('click', e => { const g = e.target.closest('.game'); if (g) openGame(+g.dataset.id); });
$$('#analyzeAll').onclick = async () => {
  const ids = state.games.filter(g => !g.analyzed).map(g => g.id);
  if (!ids.length) return toast('Every game is already reviewed.');
  startAnalysis(ids);
};
async function startAnalysis(ids, depth) {
  try { state.status = await api('/analyze', {game_ids: ids, depth: depth || +($$('#depthSel')?.value) || 16}); toast(`Reviewing ${ids.length} game${ids.length > 1 ? 's' : ''}…`); renderGames(); poll(); }
  catch (e) { toast(e.message); }
}

/* ---------------- status polling ---------------- */
let pollTimer;
function poll() { clearTimeout(pollTimer); pollTimer = setTimeout(tick, 900); }
async function tick() {
  try {
    const st = await api('/status'), bar = $$('#progress');
    if (st.completed !== state.completed) {
      const had = state.completed; state.completed = st.completed;
      if (had !== undefined && st.error) toast(st.error);
      await loadGames();
      if (state.game && !state.game.game.analyzed) openGame(state.game.game.id, true);
    }
    state.status = st;
    const total = st.total || 1, frac = st.running ? ((st.done / total) + (st.queue?.length ? 0 : 0)) : 0;
    bar.style.opacity = st.running ? 1 : 0; bar.style.transform = `scaleX(${Math.min(1, frac)})`;
    renderGames();
    if (st.running) poll(); else { bar.style.transform = 'scaleX(0)'; }
  } catch { poll(); }
}

/* ---------------- review board ---------------- */
const chessEngine = new Chess();
let board = null, ply = 0, showBest = false, orientation = 'white';
const R = {fens: [], series: []};

function boardSize() { board && board.resize(); chartRender(); }
function resizeBoards() { requestAnimationFrame(() => { board && board.resize(); pBoard && pBoard.resize(); chartRender(); }); }
window.addEventListener('resize', () => { moveIndicator(); resizeBoards(); });

async function openGame(id, quiet) {
  const data = await api('/games/' + id);
  state.game = data; ply = 0; showBest = false;
  const m = data.moves;
  R.fens = [m[0].fen_before, ...m.map(x => x.fen_after)];
  R.series = data.game.analyzed ? [m[0].eval_before, ...m.map(x => x.eval_after)] : null;
  orientation = data.game.user_color;
  board.orientation(orientation);
  $$('#evalbar').classList.toggle('flip', orientation === 'black');
  renderSummary(); renderMoves(); renderGames();
  $$('#detail').hidden = !data.game.analyzed; $$('#movesCard').hidden = false;
  goto(quiet ? ply : 0, false); chartRender();
}

function renderSummary() {
  const {game: g, review: r} = state.game, el = $$('#summary');
  const head = `<div class="head"><div><div style="font-weight:500">${esc(g.white)} <span class="muted">vs</span> ${esc(g.black)}</div>
    <div class="label">${esc(g.opening || 'Game')}</div></div><span class="mono label">${esc(g.result)}</span></div>`;
  if (!r) {
    const busy = state.status.current === g.id || (state.status.queue || []).includes(g.id);
    el.innerHTML = head + `<p class="muted" style="margin:24px 0 16px">${busy ? 'Stockfish is reviewing this game…' : 'This game hasn’t been reviewed yet.'}</p>
      <div class="actions"><select class="field" id="depthSel" style="width:auto"><option>12</option><option>14</option><option selected>16</option><option>18</option></select>
      <button class="btn primary" id="reviewBtn" ${busy ? 'disabled' : ''}>Review game</button></div>`;
    $$('#reviewBtn').onclick = () => startAnalysis([g.id]); return;
  }
  const c = r.counts, row = k => `<span>${badge(k)}</span><span>${c.white[k]}</span><span>${c.black[k]}</span>`;
  el.innerHTML = head + `<div class="acc" style="margin-top:24px">
      <div><div class="label">White · ${esc(g.white)}</div><div class="n">${r.white_accuracy.toFixed(1)}%</div><div class="label mono">ACPL ${r.white_acpl}</div></div>
      <div><div class="label">Black · ${esc(g.black)}</div><div class="n">${r.black_accuracy.toFixed(1)}%</div><div class="label mono">ACPL ${r.black_acpl}</div></div></div>
    <div class="counts"><span class="h">Depth ${r.depth}</span><span class="h">W</span><span class="h">B</span>
      ${['brilliant','best','good','inaccuracy','mistake','blunder'].map(row).join('')}</div>`;
}

function renderMoves() {
  const m = state.game.moves, an = state.game.game.analyzed; let html = '';
  m.forEach((x, i) => {
    if (x.color === 'white') html += `<div class="num">${Math.ceil(x.ply / 2)}</div>`;
    html += `<div class="mv" data-ply="${x.ply}"><span>${esc(x.san)}</span>${an ? `<i class="dot c-${x.classification}" title="${LABEL[x.classification]}"></i>` : ''}</div>`;
    if (i === m.length - 1 && x.color === 'white') html += '<div></div>';
  });
  $$('#moves').innerHTML = html;
}
$$('#moves').addEventListener('click', e => { const m = e.target.closest('.mv'); if (m) goto(+m.dataset.ply, true); });

function goto(p, animate = true) {
  const G = state.game; if (!G) return;
  ply = Math.max(0, Math.min(R.fens.length - 1, p)); showBest = false;
  paint(animate);
}
function paint(animate = true) {
  const G = state.game, mv = ply > 0 ? G.moves[ply - 1] : null;
  let fen = R.fens[ply];
  if (showBest && mv) { chessEngine.load(mv.fen_before); const [f, t] = sqOf(mv.best_uci); chessEngine.move({from: f, to: t, promotion: mv.best_uci[4]}); fen = chessEngine.fen(); }
  board.position(fen, animate);
  markSquares('#board', 'sq-last', showBest ? [] : mv ? sqOf(mv.uci) : []);
  markSquares('#board', 'sq-best', showBest && mv ? sqOf(mv.best_uci) : []);
  document.querySelectorAll('.mv').forEach(e => e.classList.toggle('sel', +e.dataset.ply === ply));
  const sel = $$('.mv.sel'); if (sel) sel.scrollIntoView({block: 'nearest', behavior: 'smooth'});
  // eval bar + text
  const cp = R.series ? R.series[ply] : 0, share = R.series ? winPct(cp) / 100 : 0.5;
  $$('#evalfill').style.transform = `scaleY(${share})`;
  $$('#evalText').textContent = R.series ? fmtEval(cp) : '–';
  chartCursor();
  // detail card
  const d = $$('#detail');
  if (!G.game.analyzed) return;
  if (!mv) { d.innerHTML = `<div class="label">Start position</div><div class="fen">${esc(R.fens[0])}</div>`; return; }
  const num = Math.ceil(mv.ply / 2) + (mv.color === 'white' ? '.' : '…');
  const good = ['best', 'brilliant'].includes(mv.classification);
  d.innerHTML = `<div class="head"><span class="mono" style="font-size:18px">${num} ${esc(mv.san)}</span>${badge(mv.classification)}</div>
    <div class="label mono">${fmtEval(mv.eval_before)} → ${fmtEval(mv.eval_after)} · loss ${mv.cpl} cp</div>
    ${good ? '' : `<div>Best was <span class="mono">${esc(mv.best_san)}</span></div>
      <div class="actions"><button class="btn" id="bestBtn">${showBest ? 'Show played move' : 'Show best move'}</button></div>`}
    ${mv.pv.length ? `<div class="fen">${esc(mv.pv.slice(0, 5).join(' '))}</div>` : ''}`;
  const b = $$('#bestBtn'); if (b) b.onclick = () => { showBest = !showBest; paint(true); };
}
$$('#bFirst').onclick = () => goto(0); $$('#bPrev').onclick = () => goto(ply - 1);
$$('#bNext').onclick = () => goto(ply + 1); $$('#bLast').onclick = () => goto(1e9);
$$('#bFlip').onclick = () => { orientation = orientation === 'white' ? 'black' : 'white'; board.orientation(orientation);
  $$('#evalbar').classList.toggle('flip', orientation === 'black'); paint(false); };
document.addEventListener('keydown', e => {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || !$$('#view-review').classList.contains('active')) return;
  if (e.key === 'ArrowLeft') { goto(ply - 1); e.preventDefault(); }
  else if (e.key === 'ArrowRight') { goto(ply + 1); e.preventDefault(); }
  else if (e.key === 'Home') goto(0); else if (e.key === 'End') goto(1e9);
  else if (e.key === 'f') $$('#bFlip').click();
});

/* ---------------- eval chart ---------------- */
function chartRender() {
  const box = $$('#chart'), old = box.querySelector('svg'); if (old) old.remove();
  if (!R.series || !state.game) return;
  const W = box.clientWidth, H = box.clientHeight, n = R.series.length - 1 || 1;
  const x = i => (i / n) * W, y = cp => H - (winPct(cp) / 100) * H;
  const pts = R.series.map((cp, i) => `${x(i).toFixed(1)},${y(cp).toFixed(1)}`);
  const dots = state.game.moves.map((m, i) => ['mistake', 'blunder', 'brilliant'].includes(m.classification)
    ? `<circle cx="${x(i + 1).toFixed(1)}" cy="${y(R.series[i + 1]).toFixed(1)}" r="3.5" fill="var(--${m.classification === 'brilliant' ? 'teal' : m.classification === 'blunder' ? 'terracotta' : 'orange'})"/>` : '').join('');
  box.insertAdjacentHTML('afterbegin', `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="rgba(255,255,255,.08)"/>
    <path d="M0,${H} L${pts.join(' L')} L${W},${H} Z" fill="rgba(222,214,200,.16)"/>
    <polyline points="${pts.join(' ')}" fill="none" stroke="rgba(228,228,231,.55)" stroke-width="1.5" stroke-linejoin="round"/>${dots}</svg>`);
  chartCursor();
}
function chartCursor() {
  const box = $$('#chart'), n = R.fens.length - 1 || 1;
  $$('#chartCursor').style.transform = `translate3d(${(ply / n) * box.clientWidth}px,0,0)`;
  $$('#chartCursor').style.display = R.series ? '' : 'none';
}
$$('#chart').addEventListener('click', e => {
  if (!R.series) return; const r = e.currentTarget.getBoundingClientRect();
  goto(Math.round(((e.clientX - r.left) / r.width) * (R.fens.length - 1)));
});

/* ---------------- puzzles ---------------- */
let pBoard = null, puzzles = [], P = null, selSq = null;
const pGame = new Chess();

async function loadPuzzles() {
  if (!state.user) return;
  puzzles = await api('/puzzles?username=' + encodeURIComponent(state.user));
  renderPList();
  if (!P || !visible().some(p => p.id === P.puz.id)) { const v = visible(); v.length ? startPuzzle(v[Math.floor(Math.random() * v.length)]) : emptyPrompt(); }
}
const visible = () => puzzles.filter(p => state.filter === 'all' || !p.solved);
function emptyPrompt() {
  P = null; pBoard.position('start', false);
  $$('#prompt').innerHTML = `<div class="empty">${puzzles.length ? 'Every puzzle is solved. Nicely done.' : 'Review a few games and your mistakes will show up here as puzzles.'}</div>`;
}
function renderPList() {
  const v = visible();
  $$('#pList').innerHTML = v.length ? v.map(p => `<div class="pcard ${P?.puz.id === p.id ? 'sel' : ''}" data-id="${p.id}">
    <div style="min-width:0"><div class="mono">${p.fen.split(' ')[5]}. ${esc(p.played_san)}</div><div class="sub label">vs ${esc(p.opponent)} · ${dateStr(p.end_time)}</div></div>
    <span style="display:flex;gap:8px;align-items:center">${p.solved ? '<span class="label">solved</span>' : ''}${badge(p.classification)}</span></div>`).join('')
    : '<div class="empty">Nothing here yet.</div>';
}
$$('#pList').addEventListener('click', e => { const c = e.target.closest('.pcard'); if (c) startPuzzle(puzzles.find(p => p.id === +c.dataset.id)); });
$$('#pFilter').addEventListener('click', e => { const f = e.target.dataset.f; if (!f) return; state.filter = f;
  document.querySelectorAll('#pFilter button').forEach(b => b.classList.toggle('on', b === e.target)); renderPList(); });

function startPuzzle(puz) {
  pGame.load(puz.fen);
  P = {puz, idx: 0, wrong: 0, revealed: false, done: false, locked: false, pv: puz.solution_uci, user: pGame.turn()};
  selSq = null;
  pBoard.orientation(P.user === 'w' ? 'white' : 'black'); pBoard.position(puz.fen, false);
  markSquares('#pboard', 'sq-ok sq-bad sq-best sq-sel sq-last', []);
  const side = P.user === 'w' ? 'White' : 'Black', total = visible().length;
  $$('#prompt').innerHTML = `<div class="label">${side} to move · ${total} in queue</div>
    <div class="big">You played <span class="mono">${esc(puz.played_san)}</span> in this real game. Find the correct move.</div>
    <div class="label">vs ${esc(puz.opponent)} · move ${puz.fen.split(' ')[5]} · ${badge(puz.classification)} <span class="mono">−${(puz.cpl / 100).toFixed(1)}</span></div>
    <div class="fb" id="fb"></div>
    <div class="actions"><button class="btn" id="pShow">Show solution</button><button class="btn" id="pSkip">Skip</button><button class="btn primary" id="pNext" hidden>Next puzzle</button></div>
    <div class="solution" id="solution"></div>`;
  $$('#pShow').onclick = reveal; $$('#pSkip').onclick = $$('#pNext').onclick = nextPuzzle;
  renderPList();
}
function say(kind, msg) { const f = $$('#fb'); f.className = 'fb ' + kind; f.textContent = msg; requestAnimationFrame(() => f.classList.add('show')); }
function nextPuzzle() {
  const v = visible().filter(p => p.id !== P?.puz.id); if (!v.length) { if (P?.done) { loadPuzzles(); } return toast('That was the last one.'); }
  startPuzzle(v[Math.floor(Math.random() * v.length)]);
}
function reveal() {
  if (!P) return; P.revealed = true;
  const parts = P.puz.fen.split(' '); let n = +parts[5], white = parts[1] === 'w', out = '';
  P.puz.solution_san.forEach((s, i) => { if (white) out += `${n}. `; else if (i === 0) out += `${n}… `; out += s + ' '; if (!white) n++; white = !white; });
  const el = $$('#solution'); el.textContent = out.trim(); el.classList.add('show');
  markSquares('#pboard', 'sq-best', sqOf(P.pv[0]));
}
function flash(sq, kind) { const el = $(`#pboard .square-${sq}`); el.removeClass('sq-ok sq-bad'); void el[0]?.offsetWidth; el.addClass('sq-' + kind);
  if (kind === 'bad') setTimeout(() => el.removeClass('sq-bad'), 950); }

function attempt(from, to) {
  if (!P || P.done || P.locked) return 'snapback';
  const mv = pGame.move({from, to, promotion: 'q'}); if (!mv) return 'snapback';
  const uci = mv.from + mv.to + (mv.promotion || ''), same = u => u.slice(0, 4) === uci.slice(0, 4);
  markSquares('#pboard', 'sq-sel sq-best sq-ok', []);
  if (!(same(P.pv[P.idx]) || (P.idx === 0 && P.puz.accepted.some(same)))) {
    pGame.undo(); P.wrong++; flash(to, 'bad');
    say('bad', uci === P.puz.played_uci ? 'That’s the move you played in the game. Look for something stronger.' : `${mv.san} isn’t it. Try again.`);
    return 'snapback';
  }
  flash(to, 'ok');
  if (P.idx === 0 && !same(P.pv[0])) { say('ok', `Also strong. The engine’s top choice was ${P.puz.solution_san[0]}.`); return finish(); }
  P.idx++;
  if (P.idx >= P.pv.length) { say('ok', 'Correct.'); return finish(); }
  P.locked = true; say('ok', 'Good. Keep going.');
  setTimeout(() => {
    try { const [f, t] = sqOf(P.pv[P.idx]); pGame.move({from: f, to: t, promotion: P.pv[P.idx][4]}); pBoard.position(pGame.fen(), true); markSquares('#pboard', 'sq-ok', []); }
    catch { say('ok', 'Correct.'); return finish(); }
    P.idx++; P.locked = false;
    if (P.idx >= P.pv.length) { say('ok', 'Correct.'); finish(); }
  }, 450);
}
function finish() {
  P.done = true; $$('#pNext').hidden = false; $$('#pShow').hidden = true;
  const ok = !P.revealed; api(`/puzzles/${P.puz.id}/result`, {solved: ok, attempts: P.wrong + 1}).catch(() => {});
  if (ok) P.puz.solved = 1; renderPList();
}
function onPuzzleSquareClick(sq) {
  if (!P || P.done || P.locked) return;
  const piece = pGame.get(sq);
  if (selSq && selSq !== sq) {
    const r = attempt(selSq, sq); selSq = null; markSquares('#pboard', 'sq-sel', []);
    if (r !== 'snapback') pBoard.position(pGame.fen(), true);
  } else if (piece && piece.color === pGame.turn()) { selSq = sq; markSquares('#pboard', 'sq-sel', [sq]); }
}

/* ---------------- boot ---------------- */
$(function () {
  board = Chessboard('board', {position: 'start', pieceTheme: PIECES, draggable: false, moveSpeed: 240, appearSpeed: 200, showNotation: true});
  pBoard = Chessboard('pboard', {
    position: 'start', pieceTheme: PIECES, draggable: true, moveSpeed: 240, snapSpeed: 90, snapbackSpeed: 240, showNotation: true,
    onDragStart: (src, piece) => !(!P || P.done || P.locked || (pGame.turn() === 'w' && /^b/.test(piece)) || (pGame.turn() === 'b' && /^w/.test(piece))),
    onDrop: (src, tgt) => (tgt === 'offboard' || src === tgt) ? 'snapback' : attempt(src, tgt),
    onSnapEnd: () => pBoard.position(pGame.fen()),
  });
  $('#pboard').on('click', '.square-55d63', function () { onPuzzleSquareClick($(this).attr('data-square')); });
  moveIndicator(); resizeBoards();
  document.fonts?.ready.then(moveIndicator);
  api('/config').then(c => { if (!c.stockfish) toast(c.error || 'The engine failed to load.'); });
  if (state.user) { loadGames(); miner.setUser(state.user); }
  tick(); initMinerUI();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
});

/* ---------------- background puzzle miner indicator ---------------- */
function initMinerUI() {
  const box = $$('#miner'), txt = $$('#minerText'), btn = $$('#minerBtn'), dot = $$('#minerDot');
  let lastTotal = 0, t;
  miner.on(s => {
    box.hidden = !s.user;
    const running = !s.paused && (s.phase === 'archives' || s.phase === 'scanning');
    txt.textContent = s.error ? 'Miner: ' + s.error.slice(0, 64)
      : s.phase === 'archives' && !s.paused ? `Fetching archives ${s.month} / ${s.months || 12}`
      : `Indexed ${s.scanned} / ${s.total} games${s.paused ? ' · paused' : ''}`;
    dot.classList.toggle('pulse', running);
    btn.hidden = s.phase === 'done' || !!s.error; btn.textContent = s.paused ? 'Resume' : 'Pause';
    if (s.total !== lastTotal) { lastTotal = s.total; clearTimeout(t); t = setTimeout(loadGames, 800); }
  });
  btn.onclick = () => miner.toggle();
}

window.__czLoaded = true;
