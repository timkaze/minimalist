// v0.10案（試作）：評価関数の数値を，自己対戦で「片付け終わるまでが短くなる」ように調整する（交差エントロピー法．v09-evolve と同じ方式）
//   npx tsx training/v10-evolve.ts 名前 [世代の数=15] [1世代の候補の数=30] [候補1つあたりの試合数=40]
//   環境変数：PLIES（読みの深さ．既定2），INIT（はじめの数値の JSON．既定は手で置いた値），SIGMA（はじめのばらつき．既定0.35），FIX（調整しない数値の名前．コンマ区切り），JOBS（並列数．既定6），
//             RULES（ルールの切り替えの JSON．例 '{"walls":true}'．壁ありなら結果を src/v10/params-walls.json に写して使う）
//   各世代：今の平均のまわりに候補をばらまく（対数の目盛り）→ 全候補を同じ試合の組で測る → 上位を集めて平均とばらつきを更新
//   測り方：全員が同じ数値で，全員が終えるまで打つ（CAP ラウンドで打ち切り）．片付け終えたラウンドの平均（小さいほど良い）
//   結果：training/v10-runs/名前/（log.txt・params_世代.json・params.json）

import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { Job, Pool } from './v10-arena';
import { DEFAULT_PARAMS, PARAM_NAMES, Params } from '../src/v10/value';

const NAME = process.argv[2] ?? 'evo', GENS = +(process.argv[3] ?? 15), POP = +(process.argv[4] ?? 30), GAMES = +(process.argv[5] ?? 40);
const PLIES = +(process.env.PLIES ?? 2), CAP = 30, ELITE = Math.max(4, Math.round(POP / 5));
const FIX = new Set((process.env.FIX ?? '').split(',').filter(Boolean));
const init: Params = { ...DEFAULT_PARAMS, ...(process.env.INIT ? JSON.parse(readFileSync(process.env.INIT, 'utf8')) : {}) };
const dir = `training/v10-runs/${NAME}`;
mkdirSync(dir, { recursive: true });
const log = (line: string) => { console.log(line); appendFileSync(`${dir}/log.txt`, line + '\n'); };

let rs = 12345;
const rand = () => { rs = (rs + 0x6d2b79f5) | 0; let t = rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
const seedsFor = (gen: number, n: number) => Array.from({ length: n }, (_, i) => (gen * 100003 + i * 7919 + 17) | 0);
const players = [4, 3, 4, 2];
const RULES = process.env.RULES ? JSON.parse(process.env.RULES) : undefined;
const evalJob = (params: Params, seeds: number[]): Job => ({ type: 'eval', params, seeds, players, plies: PLIES, cap: CAP, rules: RULES });
const NAMES = PARAM_NAMES;
const toParams = (mu: number[]): Params => Object.fromEntries(NAMES.map((k, i) => [k, +Math.exp(mu[i]).toPrecision(4)]));

const pool = new Pool();
let mu = NAMES.map(k => Math.log(init[k]));
let sigma: number[] = NAMES.map(k => (FIX.has(k) ? 0 : +(process.env.SIGMA ?? 0.35)));
const t0 = Date.now();
log(`== ${NAME}：世代 ${GENS}，候補 ${POP}，上位 ${ELITE}，試合 ${GAMES}／候補，読みの深さ ${PLIES}`);
// 測り直し用の試合の組（世代をまたいで同じ）：平均の数値の良さの推移を見る
const fixedSeeds = seedsFor(999, 240);
const measure = async (p: Params) => (await pool.run<{ score: number; finished: number }>(Array.from({ length: 8 }, (_, i) => evalJob(p, fixedSeeds.slice(i * 30, i * 30 + 30)))))
  .reduce((a, r) => ({ score: a.score + r.score / 8, finished: a.finished + r.finished / 8 }), { score: 0, finished: 0 });
const base = await measure(toParams(mu));
log(`[0] はじめの数値：平均 ${base.score.toFixed(2)} ラウンド，片付け終えた人 ${(100 * base.finished).toFixed(0)}%`);

for (let gen = 1; gen <= GENS; gen++) {
  const seeds = seedsFor(gen, GAMES);
  const cands = Array.from({ length: POP }, (_, c) => (c === 0 ? [...mu] : mu.map((m, i) => m + sigma[i] * gauss())));
  const res = await pool.run<{ score: number; finished: number }>(cands.map(c => evalJob(toParams(c), seeds)));
  const order = res.map((r, i) => ({ r, i })).sort((a, b) => a.r.score - b.r.score);
  const elite = order.slice(0, ELITE).map(x => cands[x.i]);
  const newMu = mu.map((_, i) => elite.reduce((a, c) => a + c[i], 0) / ELITE);
  const newSigma = sigma.map((s, i) => (s === 0 ? 0 : Math.max(0.04, Math.sqrt(elite.reduce((a, c) => a + (c[i] - newMu[i]) ** 2, 0) / ELITE))));
  mu = mu.map((m, i) => 0.3 * m + 0.7 * newMu[i]);
  sigma = sigma.map((s, i) => 0.3 * s + 0.7 * newSigma[i]);
  const p = toParams(mu);
  writeFileSync(`${dir}/params_${gen}.json`, JSON.stringify(p, null, 1));
  let line = `[${gen}] この世代の試合で：一番 ${order[0].r.score.toFixed(2)}・今の平均の数値 ${res[0].score.toFixed(2)}・候補の中央 ${order[POP >> 1].r.score.toFixed(2)} ラウンド，ばらつき ${(sigma.reduce((a, b) => a + b, 0) / sigma.length).toFixed(3)}`;
  if (gen % 5 === 0 || gen === GENS) { const m = await measure(p); line += ` ／ 測り直し：平均 ${m.score.toFixed(2)} ラウンド，片付け終えた人 ${(100 * m.finished).toFixed(0)}%`; }
  log(`${line}（${((Date.now() - t0) / 1000).toFixed(0)}秒）`);
}
writeFileSync(`${dir}/params.json`, JSON.stringify(toParams(mu), null, 1));
log(`== 完了：${dir}/params.json`);
pool.close();
process.exit(0);
