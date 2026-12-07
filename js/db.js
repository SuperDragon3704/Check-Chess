/* IndexedDB storage: games, moves (one record per game), reviews, puzzles, meta. */
const U = u => String(u || '').trim().toLowerCase();
const p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

let dbp;
export const open = () => dbp ??= new Promise((res, rej) => {
  const r = indexedDB.open('chess-zen', 1);
  r.onupgradeneeded = () => {
    const d = r.result;
    const g = d.createObjectStore('games', {keyPath: 'id', autoIncrement: true});
    g.createIndex('uuid', 'uuid', {unique: true});
    g.createIndex('byUser', ['username', 'end_time']);
    d.createObjectStore('moves', {keyPath: 'game_id'});
    d.createObjectStore('reviews', {keyPath: 'game_id'});
    const pz = d.createObjectStore('puzzles', {keyPath: 'id', autoIncrement: true});
    pz.createIndex('gp', ['game_id', 'ply'], {unique: true});
    pz.createIndex('byUser', 'username');
    d.createObjectStore('meta', {keyPath: 'key'});
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});

/** Run fn inside one transaction; only await IndexedDB requests inside fn. */
async function tx(names, mode, fn) {
  const d = await open(), t = d.transaction(names, mode);
  const done = new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  const s = Object.fromEntries([].concat(names).map(n => [n, t.objectStore(n)]));
  const out = await fn(s);
  await done;
  return out;
}
const userRange = u => IDBKeyRange.bound([U(u), 0], [U(u), Infinity]);
function eachGame(s, u, fn) {   // newest first; fn returns false to stop
  return new Promise((res, rej) => {
    const c = s.games.index('byUser').openCursor(userRange(u), 'prev');
    c.onsuccess = () => { const cur = c.result; if (!cur || fn(cur.value) === false) return res(); cur.continue(); };
    c.onerror = () => rej(c.error);
  });
}

/* ------------------------------------------------------------- games */
export async function insertGames(items) {
  return tx(['games', 'moves'], 'readwrite', async s => {
    let n = 0;
    for (const {game, moves} of items) {
      if (await p(s.games.index('uuid').getKey(game.uuid)) !== undefined) continue;
      const id = await p(s.games.add({...game, username: U(game.username), analyzed: 0, scanned: 0}));
      await p(s.moves.put({game_id: id, moves}));
      n++;
    }
    return n;
  });
}

export const listGames = (username, limit = 200) => tx(['games', 'reviews'], 'readonly', async s => {
  const reviews = new Map((await p(s.reviews.getAll())).map(r => [r.game_id, r]));
  const out = [];
  await eachGame(s, username, g => {
    const r = reviews.get(g.id);
    out.push({id: g.id, white: g.white, black: g.black, white_rating: g.white_rating, black_rating: g.black_rating,
      user_color: g.user_color, result: g.result, time_class: g.time_class, opening: g.opening, end_time: g.end_time,
      analyzed: g.analyzed, accuracy: r ? (g.user_color === 'white' ? r.white_accuracy : r.black_accuracy) : null});
    return out.length < limit;
  });
  return out;
});

export const getGame = id => tx(['games', 'moves', 'reviews'], 'readonly', async s => {
  const game = await p(s.games.get(id));
  if (!game) throw new Error('Game not found');
  const rec = await p(s.moves.get(id)), review = await p(s.reviews.get(id));
  return {game, moves: rec.moves.map(m => ({pv: [], ...m})), review: review || null};
});

/* ---------------------------------------------------------- analysis */
/** kind 'review' = full review (moves + review + puzzles); 'mine' = puzzles only. */
export const saveAnalysis = (id, {rows = [], review = null, puzzles = []}, kind) =>
  tx(['games', 'moves', 'reviews', 'puzzles'], 'readwrite', async s => {
    const game = await p(s.games.get(id));
    if (kind === 'review') {
      const rec = await p(s.moves.get(id)), byPly = new Map(rows.map(r => [r.ply, r]));
      rec.moves = rec.moves.map(m => ({...m, ...byPly.get(m.ply)}));
      await p(s.moves.put(rec));
      await p(s.reviews.put({game_id: id, ...review, created_at: Date.now()}));
      game.analyzed = 1;
    }
    game.scanned = 1;
    await p(s.games.put(game));
    const gp = s.puzzles.index('gp');
    for (const pz of puzzles) {
      const ex = await p(gp.get([id, pz.ply]));
      const rec = {...pz, game_id: id, username: game.username, attempts: ex?.attempts || 0, solved: ex?.solved || 0};
      if (ex) rec.id = ex.id;
      await p(s.puzzles.put(rec));
    }
    if (kind === 'review') {                      // drop puzzles the newer review no longer produces
      const keep = new Set(puzzles.map(x => x.ply));
      for (const ex of await p(gp.getAll(IDBKeyRange.bound([id, 0], [id, Infinity]))))
        if (!keep.has(ex.ply)) await p(s.puzzles.delete(ex.id));
    }
  });

export const markScanned = id => tx('games', 'readwrite', async s => {
  const g = await p(s.games.get(id)); if (g) { g.scanned = 1; await p(s.games.put(g)); }
});

/* ----------------------------------------------------------- puzzles */
export const listPuzzles = username => tx(['puzzles', 'games'], 'readonly', async s => {
  const games = new Map((await p(s.games.getAll())).map(g => [g.id, g]));
  const all = await p(s.puzzles.index('byUser').getAll(U(username)));
  return all.map(z => {
    const g = games.get(z.game_id) || {};
    return {...z, white: g.white, black: g.black, user_color: g.user_color, end_time: g.end_time || 0,
      opponent: g.user_color === 'white' ? g.black : g.white};
  }).sort((a, b) => b.end_time - a.end_time || a.ply - b.ply);
});

export const recordPuzzle = (id, solved, attempts) => tx('puzzles', 'readwrite', async s => {
  const z = await p(s.puzzles.get(id)); if (!z) return {ok: false};
  z.attempts += attempts; z.solved = Math.max(z.solved, solved ? 1 : 0);
  await p(s.puzzles.put(z));
  return {ok: true};
});

/* ------------------------------------------------------------- miner */
export const minerStats = username => tx('games', 'readonly', async s => {
  let total = 0, scanned = 0;
  await eachGame(s, username, g => { total++; if (g.analyzed || g.scanned) scanned++; });
  return {total, scanned};
});
export const nextUnscanned = username => tx('games', 'readonly', async s => {
  let hit = null;
  await eachGame(s, username, g => { if (!g.analyzed && !g.scanned) { hit = g; return false; } });
  return hit;
});

/* -------------------------------------------------------------- meta */
export const getMeta = key => tx('meta', 'readonly', async s => (await p(s.meta.get(key)))?.value);
export const setMeta = (key, value) => tx('meta', 'readwrite', s => p(s.meta.put({key, value})));
