// v0.10案（試作）：1人だけが決まった打ち方をする検査（4人戦．その人の席は試合ごとに回す．ほかの3人はふつうのボット）
//   npx tsx training/v10-probe.ts [試合数=200] '打ち方の JSON' ['打ち方の JSON' ...]
//   打ち方（training/v10-arena.ts の Style）：例 '{"favPrefer":"BOTH"}'（残っていれば★一石二鳥を選ぶ）／'{"declareMin":6}'／'{"declareForce":2}'／'{"ban":["LETGO"]}'
//   環境変数：RULES（ルールの切り替えの JSON），PLIES，JOBS．数値は，RULES に walls があれば params-walls.json，なければ params.json
import { readFileSync } from 'node:fs';
import { GRec, GameOpts, Job, Pool, Style } from './v10-arena';
import { Params } from '../src/v10/value';

const N = +(process.argv[2] ?? 200);
const RULES = process.env.RULES ? JSON.parse(process.env.RULES) : {};
const params: Params = JSON.parse(readFileSync(RULES.walls ? 'src/v10/params-walls.json' : 'src/v10/params.json', 'utf8'));
const pool = new Pool();
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
console.log(`4人戦 各 ${N} 試合${Object.keys(RULES).length ? `（${JSON.stringify(RULES)}）` : ''}．25% なら互角`);
for (const arg of process.argv.slice(3)) {
  const st = JSON.parse(arg) as Style;
  const specs: GameOpts[] = Array.from({ length: N }, (_, i) => ({ n: 4, seed: 900000 + i, params: [params], plies: +(process.env.PLIES ?? 2), rules: RULES, styles: [0, 1, 2, 3].map(seat => (seat === i % 4 ? st : undefined)) }));
  const jobs: Job[] = [];
  for (let i = 0; i < specs.length; i += 10) jobs.push({ type: 'games', games: specs.slice(i, i + 10) });
  const gs = (await pool.run<{ games: GRec[] }>(jobs)).flatMap(r => r.games);
  const me = gs.map((g, i) => ({ r: g.players[i % 4], win: g.winners.includes(i % 4) ? 1 / g.winners.length : 0 }));
  const puts = me.flatMap(x => x.r.wallPuts);
  console.log(`${arg}：勝率 ${(100 * avg(me.map(x => x.win))).toFixed(1)}%，★ ${Object.entries(me.reduce((a, x) => { const k = x.r.fav ?? 'なし'; a[k] = (a[k] ?? 0) + 1; return a; }, {} as Record<string, number>)).map(([k, n]) => `${k} ${Math.round(100 * n / N)}%`).join('・')}，宣言 ${avg(me.filter(x => x.r.declaredRound > 0).map(x => x.r.declaredRound)).toFixed(1)}，取得 ${avg(me.map(x => Object.values(x.r.bought).reduce((a, b) => a + (b ?? 0), 0))).toFixed(1)}，平均 ${avg(gs.map(g => g.rounds)).toFixed(1)} ラウンド`
    + (RULES.walls ? `，壁の歩数 ${avg(puts.map(w => w.dist)).toFixed(2)}，パス ${avg(me.map(x => x.r.passRounds.length)).toFixed(2)}` : ''));
}
pool.close();
process.exit(0);
