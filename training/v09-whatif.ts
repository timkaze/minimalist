// v0.9（試作）：「このタイル／お気に入りをもし1つ持っていたら，片付け終わるまでが何手番変わるか」を，実際に先まで打って測る
//   npx tsx training/v09-whatif.ts 名前 [試合数=1400] [式の数値=src/v09/params.json]
//   環境変数：SAMPLE（手番の終わりのうち測る割合．既定0.2），ROLLOUTS（1つの持ち物あたりの試し打ち．既定3），HORIZON（先まで打つ手番．既定16），
//             SINGLES（1つの場面で試す種類の数．既定6），PAIRS_PER（1つの場面で試す組の数．既定2），PLIES（試し打ちの読みの深さ．既定1），
//             PLAYERS（卓の人数．既定 2,3,4），ONLY=favs（お気に入りだけを測る）
//   測り方：ボット同士の対戦の途中，ある人が手番を終えたところで持ち物を写し取り，
//           「そのまま」「＋A」「＋B」「＋A＋B」のそれぞれを，1人で片付け終わるまで（同じ乱数で）打って比べる．
//           ボットの「買いたいかどうか」を通さないので，買われないタイルが本当に弱いのか，ボットが過小評価しているだけかが分かる
//           （ただし，持ったあとに使いこなせるかはボットの腕による）
//   上乗せ＝（＋A＋B の効果）−（＋A の効果）−（＋B の効果）．負なら，一緒に持つと単独の合計よりさらに早い
//   結果：training/v09-runs/名前/whatif.md

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Job, Pool, WhatIfResult } from './v09-arena';
import { FAVS, Kind, MARKET_TILES, TILES } from '../src/v09/tiles';
import { DEFAULT_PARAMS, Params } from '../src/v09/value';

const NAME = process.argv[2] ?? 'whatif', GAMES = +(process.argv[3] ?? 1400), PFILE = process.argv[4] ?? 'src/v09/params.json';
const params: Params = { ...DEFAULT_PARAMS, ...JSON.parse(readFileSync(PFILE, 'utf8')) };
const SAMPLE = +(process.env.SAMPLE ?? 0.2), ROLLOUTS = +(process.env.ROLLOUTS ?? 3), HORIZON = +(process.env.HORIZON ?? 16);
const SINGLES = +(process.env.SINGLES ?? 6), PAIRS_PER = +(process.env.PAIRS_PER ?? 2), PLIES = +(process.env.PLIES ?? 1);
/** 上乗せを測る組：お気に入り×道具（狙った組み合わせ）と，道具×道具 */
const PAIRS: [Kind, Kind][] = [
  ['KEEP', 'DETOUR'], ['KEEP', 'CALM'], ['KEEP', 'LETGO'], ['KODAWARI', 'LETGO'], ['KODAWARI', 'DANSHARI'], ['KODAWARI', 'BAG'],
  ['DIG', 'LETGO'], ['DIG', 'RESOLVE'], ['DIG', 'DANSHARI'], ['HOME', 'DANSHARI'], ['HOME', 'RESOLVE'], ['HOME', 'LETGO'], ['HOME', 'MEMO'],
  ['BAG', 'COMPARE'], ['BAG', 'DANSHARI'], ['BAG', 'MEMO'],
  ['COMPARE', 'LETGO'], ['DETOUR', 'LETGO'], ['CALM', 'LETGO'], ['DETOUR', 'RESOLVE'], ['MEMO', 'DANSHARI'], ['RESOLVE', 'DANSHARI'],
  ['BREATH', 'LETGO'], ['DETOUR', 'CALM'], ['TREAT', 'LETGO'], ['COMPARE', 'DETOUR'],
];
const dir = `training/v09-runs/${NAME}`;
mkdirSync(dir, { recursive: true });
const pool = new Pool();
const t0 = Date.now();
const jobs: Job[] = [];
for (let g = 0; g < GAMES; g += 4) jobs.push({ type: 'whatif', params, seeds: Array.from({ length: 4 }, (_, i) => (424243 + (g + i) * 7919) | 0), players: (process.env.PLAYERS ?? '2,3,4').split(',').map(Number), plies: PLIES, sample: SAMPLE, rollouts: ROLLOUTS, horizon: HORIZON, singles: SINGLES, singlePool: process.env.ONLY === 'favs' ? FAVS : undefined, pairs: PAIRS, pairsPer: PAIRS_PER });
const res = await pool.run<WhatIfResult>(jobs);
const single = res.flatMap(r => r.single), pair = res.flatMap(r => r.pair), decisions = res.reduce((a, r) => a + r.decisions, 0);

const stat = (xs: number[]) => {
  if (xs.length < 2) return { m: NaN, se: NaN, n: xs.length };
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return { m, se: Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) / xs.length), n: xs.length };
};
const show = (s: { m: number; se: number; n: number }) => (s.n < 20 ? '—' : `${s.m >= 0 ? '+' : ''}${s.m.toFixed(2)} ±${s.se.toFixed(2)}`);
const nm = (k: Kind) => `${TILES[k].perm ? '★' : ''}${TILES[k].name}`;
const out: string[] = [];
out.push(`## v0.9（試作）：もし持っていたら，片付け終わるまでが何手番変わるか（${NAME}）`);
out.push(`式の数値 ${PFILE}．${GAMES} 試合の途中の ${decisions} 場面．1つの持ち物あたり ${ROLLOUTS} 回，最長 ${HORIZON} 手番まで1人で打つ（読みの深さ ${PLIES}）．`);
out.push(`値は「足した場合 − 足さない場合」の手番の差（負なら早く片付く）．± は標準誤差．ただで1枚増えた場合の効果で，買うための手番や額は含まない．`);
out.push(`\n### 1つ足した場合`);
out.push(`| タイル | コスト | 全体 | まだ持っていないとき | すでに持っているとき | 〜5ラウンド | 6〜10ラウンド | 11ラウンド〜 | 場面 |\n|---|---|---|---|---|---|---|---|---|`);
const order = [...MARKET_TILES, ...FAVS].map(k => ({ k, s: stat(single.filter(x => x.k === k).map(x => x.d)) })).sort((a, b) => a.s.m - b.s.m);
for (const { k, s } of order) {
  const of = (f: (x: (typeof single)[number]) => boolean) => show(stat(single.filter(x => x.k === k && f(x)).map(x => x.d)));
  out.push(`| ${nm(k)} | ${TILES[k].cost} | ${show(s)} | ${of(x => !x.has)} | ${TILES[k].perm ? '' : of(x => x.has)} | ${of(x => x.round <= 5)} | ${of(x => x.round > 5 && x.round <= 10)} | ${of(x => x.round > 10)} | ${s.n} |`);
}
out.push(`\n### 2つ一緒に足した場合の上乗せ`);
out.push(`上乗せ＝（2つ足した効果）−（片方ずつ足した効果の合計）．負なら，一緒に持つとさらに早い．± の2倍より大きく負なら，偶然ではなさそう`);
out.push(`| 組 | 2つ足した効果 | 片方ずつの合計 | 上乗せ | 場面 |\n|---|---|---|---|---|`);
const prow = PAIRS.map(([a, b]) => {
  const xs = pair.filter(x => x.a === a && x.b === b);
  return { a, b, both: stat(xs.map(x => x.dAB)), sum: stat(xs.map(x => x.dA + x.dB)), syn: stat(xs.map(x => x.dAB - x.dA - x.dB)) };
}).sort((x, y) => x.syn.m - y.syn.m);
for (const r of prow) out.push(`| ${nm(r.a)}＋${nm(r.b)} | ${show(r.both)} | ${show(r.sum)} | ${show(r.syn)} | ${r.syn.n} |`);
out.push(`\n計算 ${((Date.now() - t0) / 1000).toFixed(0)}秒`);
writeFileSync(`${dir}/whatif.md`, out.join('\n') + '\n');
writeFileSync(`${dir}/whatif.json`, JSON.stringify({ single: order.map(o => ({ k: o.k, ...o.s })), pair: prow.map(r => ({ a: r.a, b: r.b, both: r.both, sum: r.sum, syn: r.syn })) }));
console.log(out.join('\n'));
pool.close();
process.exit(0);
