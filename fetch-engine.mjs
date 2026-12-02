// Downloads Stockfish (WASM, single-threaded) from npm into ./engine and writes engine/manifest.json.
// Used by the GitHub Pages workflow and for local development:  node scripts/fetch-engine.mjs
import {execSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PKG = process.env.STOCKFISH_NPM || 'stockfish@16.0.0';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-'));
execSync(`npm install ${PKG} --no-audit --no-fund --prefix "${tmp}"`, {stdio: 'inherit'});

const walk = d => fs.readdirSync(d, {withFileTypes: true}).flatMap(e =>
  e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const files = walk(path.join(tmp, 'node_modules', 'stockfish'));

// Single-threaded builds need no SharedArrayBuffer, so they work on plain GitHub Pages.
const score = f => {
  const n = path.basename(f).toLowerCase();
  if (!n.endsWith('.js') || /no-worker|asm|test|\.min\./.test(n)) return -1;
  if (!files.includes(f.replace(/\.js$/, '.wasm'))) return -1;
  return (n.includes('single') ? 10 : 0) + (n.includes('lite') ? 5 : 0) - (n.includes('no-simd') ? 3 : 0);
};
const best = files.map(f => [score(f), f]).filter(([s]) => s >= 0).sort((a, b) => b[0] - a[0])[0];
if (!best) { console.error('No usable Stockfish WASM build found in', PKG); process.exit(1); }

const js = best[1], wasm = js.replace(/\.js$/, '.wasm');
fs.rmSync('engine', {recursive: true, force: true});
fs.mkdirSync('engine');
fs.copyFileSync(js, path.join('engine', path.basename(js)));
fs.copyFileSync(wasm, path.join('engine', path.basename(wasm)));
fs.writeFileSync('engine/manifest.json', JSON.stringify({js: path.basename(js)}));
console.log('Engine ready:', path.basename(js), `(${(fs.statSync(wasm).size / 1e6).toFixed(1)} MB wasm)`);
