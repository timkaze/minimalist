// v0.9（試作）：後手の初手のおまけの付け方を比べる（席ごとの勝率）
//   npx tsx training/v09-seats.ts 人数 試合数 '[0,0,1,2]' '[0,0,1,1]' …   （付け方は席ごとの額のおまけ．'[]' はおまけなし）
import { readFileSync } from 'node:fs';
import { GRec, GameOpts, Job, Pool } from './v09-arena';
import { Params } from '../src/v09/value';

const n = +(process.argv[2] ?? 4), N = +(process.argv[3] ?? 2000), schemes = process.argv.slice(4).map(x => JSON.parse(x) as number[]);
const params: Params = JSON.parse(readFileSync('src/v09/params.json', 'utf8'));
const pool = new Pool();
for (const bonus of schemes) {
  const specs: GameOpts[] = Array.from({ length: N }, (_, i) => ({ n, seed: 3100000 + i, params: [params], plies: 2, seatBonus: bonus }));
  const jobs: Job[] = [];
  for (let i = 0; i < specs.length; i += 10) jobs.push({ type: 'games', games: specs.slice(i, i + 10) });
  const gs = (await pool.run<{ games: GRec[] }>(jobs)).flatMap(r => r.games).filter(g => g.winners.length);
  const seat = Array.from({ length: n }, (_, i) => gs.reduce((a, g) => a + (g.winners.includes(i) ? 1 / g.winners.length : 0), 0) / gs.length);
  const spread = Math.max(...seat) - Math.min(...seat);
  console.log(`${n}人・おまけ ${JSON.stringify(bonus.length ? bonus : Array(n).fill(0))}：席ごとの勝率 ${seat.map(x => (100 * x).toFixed(1)).join(' / ')}（最大と最小の差 ${(100 * spread).toFixed(1)}，平均 ${(gs.reduce((a, g) => a + g.rounds, 0) / gs.length).toFixed(1)} ラウンド，${gs.length} 試合・±${(100 * Math.sqrt((1 / n) * (1 - 1 / n) / gs.length)).toFixed(1)}）`);
}
pool.close();
process.exit(0);
