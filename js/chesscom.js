/* Chess.com PubAPI client. Browsers can't set User-Agent, so none is sent (the API allows CORS). */
import * as DB from './db.js';

const PUB = 'https://api.chess.com/pub/player';
const tick = () => new Promise(r => setTimeout(r));

async function cc(url, missingOk = false) {
  let r;
  try { r = await fetch(url); } catch { throw new Error('Couldn’t reach Chess.com. Check your connection.'); }
  if (r.status === 404) { if (missingOk) return null; throw new Error('Chess.com user not found. Check the spelling of the username.'); }
  if (r.status === 429) throw new Error('Chess.com is rate limiting requests. Try again in a minute.');
  if (!r.ok) throw new Error(`Chess.com returned ${r.status}.`);
  return r.json();
}
export const archives = async user => (await cc(`${PUB}/${user.toLowerCase()}/games/archives`)).archives;   // oldest → newest
export const month = async url => (await cc(url, true))?.games || [];

export function parseGame(raw, username) {
  if (raw.rules !== 'chess' || !raw.pgn) return null;
  const g = new Chess();
  if (!g.load_pgn(raw.pgn, {sloppy: true})) return null;
  const h = g.header(), hist = g.history({verbose: true});
  if (!hist.length) return null;
  const r = new Chess(), moves = [];
  hist.forEach((m, i) => {
    const before = r.fen();
    r.move({from: m.from, to: m.to, promotion: m.promotion});
    moves.push({ply: i + 1, color: m.color === 'w' ? 'white' : 'black', san: m.san,
      uci: m.from + m.to + (m.promotion || ''), fen_before: before, fen_after: r.fen()});
  });
  const eco = h.ECOUrl || '';
  return {
    game: {
      uuid: raw.uuid || raw.url, username, url: raw.url, pgn: raw.pgn,
      white: raw.white.username, black: raw.black.username,
      white_rating: raw.white.rating, black_rating: raw.black.rating,
      user_color: raw.white.username.toLowerCase() === username.toLowerCase() ? 'white' : 'black',
      result: h.Result || '*', termination: h.Termination || '',
      time_class: raw.time_class, time_control: raw.time_control,
      opening: eco ? eco.split('/').pop().split(/-\d+\./)[0].replace(/-/g, ' ') : '', end_time: raw.end_time || 0,
    }, moves,
  };
}

export async function importRaw(rawGames, username) {
  const batch = []; let skipped = 0;
  for (const raw of rawGames) {
    const parsed = parseGame(raw, username);
    parsed ? batch.push(parsed) : skipped++;
    if (batch.length % 8 === 0) await tick();             // keep the UI responsive
  }
  const imported = await DB.insertGames(batch);
  return {imported, skipped: skipped + batch.length - imported};
}

/** Manual sync: last N games, or a YYYY-MM-DD range. */
export async function sync({username, last_n, start, end}) {
  username = (username || '').trim();
  if (!username) throw new Error('Enter your Chess.com username first.');
  const arch = await archives(username);
  let raw = [];
  if (start || end) {
    const s = start ? Date.parse(start) : Date.UTC(2007, 0, 1), e = (end ? Date.parse(end) : Date.now()) + 864e5;
    if (isNaN(s) || isNaN(e)) throw new Error('Dates must look like 2025-01-31.');
    const key = t => { const d = new Date(t); return d.getUTCFullYear() * 12 + d.getUTCMonth() + 1; };
    for (const url of arch) {
      const [y, m] = url.replace(/\/$/, '').split('/').slice(-2).map(Number);
      if (y * 12 + m < key(s) || y * 12 + m > key(e)) continue;
      raw.push(...(await month(url)).filter(g => g.end_time * 1000 >= s && g.end_time * 1000 < e));
    }
  } else {
    const want = Math.max(1, Math.min(last_n || 20, 500));
    for (const url of [...arch].reverse()) {
      raw.push(...(await month(url)).sort((a, b) => b.end_time - a.end_time));
      if (raw.length >= want) break;
    }
    raw = raw.slice(0, want);
  }
  return {...(await importRaw(raw, username)), found: raw.length};
}
