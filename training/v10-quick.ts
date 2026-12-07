// v0.10案（試作）：手早い確かめ．数試合を1プロセスで回して，長さ・宣言・終わり方を出す
//   npx tsx training/v10-quick.ts [試合数=20] [人数=4] [数値の JSON] [読みの深さ=2]
import { readFileSync } from 'node:fs';
import { playGame } from './v10-arena';
import { TILES } from '../src/v10/tiles';

const N = +(process.argv[2] ?? 20), PL = +(process.argv[3] ?? 4), PFILE = process.argv[4] ?? 'src/v10/params.json', PLIES = +(process.argv[5] ?? 2);
const params = JSON.parse(readFileSync(PFILE, 'utf8'));
const rules = process.env.RULES ? JSON.parse(process.env.RULES) : {};
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const t0 = Date.now();
const gs = Array.from({ length: N }, (_, i) => playGame({ n: PL, seed: 3000 + i, params: [params], plies: PLIES, rules }));
const ps = gs.flatMap(g => g.players);
const dead = (k: 'deadWant' | 'deadPurge') => { const t = ps.reduce((a, r) => a + r[k].turns, 0), d = ps.reduce((a, r) => a + r[k].dead, 0); return `${(100 * d / Math.max(1, t)).toFixed(0)}%（${t}手番）`; };
console.log(`${N}試合・${PL}人：平均 ${avg(gs.map(g => g.rounds)).toFixed(1)} ラウンド，打ち切り ${gs.filter(g => g.capped).length}，1試合 ${((Date.now() - t0) / N).toFixed(0)}ms`);
console.log(`宣言のラウンド 平均 ${avg(ps.filter(r => r.declaredRound > 0).map(r => r.declaredRound)).toFixed(1)}（宣言しなかった ${ps.filter(r => r.declaredRound < 0).length}人），宣言したときの枚数 ${avg(ps.filter(r => r.declaredRound > 0).map(r => r.ownedAtDeclare)).toFixed(1)}`);
console.log(`片付け終えた ${ps.filter(r => r.finished).length}/${ps.length}，残り 平均 ${avg(ps.map(r => r.left)).toFixed(1)}枚`);
console.log(`何も得られない手番：物欲の面 ${dead('deadWant')}・捨欲の面 ${dead('deadPurge')}`);
const bought: Record<string, number> = {};
for (const r of ps) for (const [k, n] of Object.entries(r.bought)) bought[k] = (bought[k] ?? 0) + n!;
console.log('取得（1人あたり）：' + Object.entries(bought).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${TILES[k as keyof typeof TILES].name} ${(n / ps.length).toFixed(2)}`).join('・'));
const favs: Record<string, number> = {};
for (const r of ps) if (r.fav) favs[r.fav] = (favs[r.fav] ?? 0) + 1;
console.log('★：' + Object.entries(favs).map(([k, n]) => `${TILES[k as keyof typeof TILES].name} ${n}`).join('・'));
