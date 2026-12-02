/* The old FastAPI routes, answered locally. The UI calls api('/games?...') exactly as before. */
import * as DB from './db.js';
import * as CC from './chesscom.js';
import * as Engine from './engine.js';

export async function api(path, body) {
  const [route, qs] = path.split('?'), q = new URLSearchParams(qs || '');
  let m;
  if (route === '/sync') return CC.sync(body);
  if (route === '/games') return DB.listGames(q.get('username'));
  if ((m = route.match(/^\/games\/(\d+)$/))) return DB.getGame(+m[1]);
  if (route === '/analyze') return Engine.submit(body.game_ids, body.depth);
  if (route === '/status') return Engine.status();
  if (route === '/config') return Engine.config();
  if (route === '/puzzles') return DB.listPuzzles(q.get('username'));
  if ((m = route.match(/^\/puzzles\/(\d+)\/result$/))) return DB.recordPuzzle(+m[1], body.solved, body.attempts);
  throw new Error('Unknown route ' + route);
}
