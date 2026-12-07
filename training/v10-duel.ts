// v0.10案（試作）：数値の違う2種類のボットを同じ卓で比べる（4人戦．A・B・A・B の席を試合ごとに入れ替える）
//   npx tsx training/v10-duel.ts [試合数=300] 'A の差し替え JSON' ['B の差し替え JSON'='{}'] [もとの数値の JSON]
//   例：買い足しを長く続ける人（buyTurn を 0.6 倍）と，ふつうの人： npx tsx training/v10-duel.ts 300 '{"buyTurn":0.6}'
//   差し替えは「もとの数値に掛ける倍率」．環境変数：RULES（ルールの切り替えの JSON），PLIES，JOBS
//   もとの数値は，RULES に walls があれば src/v10/params-walls.json，なければ src/v10/params.json
import { readFileSync } from 'node:fs';
import { GRec, GameOpts, Job, Pool } from './v10-arena';
import { Params } from '../src/v10/value';

const N = +(process.argv[2] ?? 300);
const RULES = process.env.RULES ? JSON.parse(process.env.RULES) : {};
const base: Params = JSON.parse(readFileSync(process.argv[5] ?? (RULES.walls ? 'src/v10/params-walls.json' : 'src/v10/params.json'), 'utf8'));
const scaled = (m: Record<string, number>): Params => ({ ...base, ...Object.fromEntries(Object.entries(m).map(([k, f]) => [k, (base[k] ?? 1) * f])) });
const A = scaled(JSON.parse(process.argv[3] ?? '{}')), B = scaled(JSON.parse(process.argv[4] ?? '{}'));
const pool = new Pool();
const specs: GameOpts[] = Array.from({ length: N }, (_, i) => ({ n: 4, seed: 600000 + i, params: i % 2 ? [B, A] : [A, B], plies: +(process.env.PLIES ?? 2), rules: RULES }));
const jobs: Job[] = [];
for (let i = 0; i < specs.length; i += 10) jobs.push({ type: 'games', games: specs.slice(i, i + 10) });
const gs = (await pool.run<{ games: GRec[] }>(jobs)).flatMap(r => r.games);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const side = (who: 0 | 1) => gs.flatMap((g, i) => g.players.map((r, seat) => ({ r, g, win: g.winners.includes(seat) ? 1 / g.winners.length : 0, isA: (seat % 2 === 0) === (i % 2 === 0) })).filter(x => x.isA === (who === 0)));
const line = (label: string, xs: ReturnType<typeof side>) => {
  const puts = xs.flatMap(x => x.r.wallPuts);
  return `${label}：勝率（1席あたり．25% で互角） ${(100 * avg(xs.map(x => x.win))).toFixed(1)}%，宣言 ${avg(xs.filter(x => x.r.declaredRound > 0).map(x => x.r.declaredRound)).toFixed(1)} ラウンド目，取得 ${avg(xs.map(x => Object.values(x.r.bought).reduce((a, b) => a + (b ?? 0), 0))).toFixed(1)} 枚，片付け終えた ${(100 * avg(xs.map(x => (x.r.finished ? 1 : 0)))).toFixed(0)}%，残り ${avg(xs.map(x => x.r.left)).toFixed(1)} 枚`
    + (RULES.walls ? `，壁 ${avg(xs.map(x => x.r.wallPuts.length)).toFixed(1)} 回（歩数 ${avg(puts.map(w => w.dist)).toFixed(2)}），パス ${avg(xs.map(x => x.r.passRounds.length)).toFixed(2)} 回` : '');
};
console.log(`${N} 試合${Object.keys(RULES).length ? `（${JSON.stringify(RULES)}）` : ''}：平均 ${avg(gs.map(g => g.rounds)).toFixed(1)} ラウンド，打ち切り ${(100 * avg(gs.map(g => (g.capped ? 1 : 0)))).toFixed(1)}%`);
console.log(line(`A ${process.argv[3] ?? '{}'}`, side(0)));
console.log(line(`B ${process.argv[4] ?? '{}'}`, side(1)));
pool.close();
process.exit(0);
