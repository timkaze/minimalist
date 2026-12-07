// v0.10案（宣言版・試作）：調整したボット同士の対戦から統計を取り，metrics.md に書く
//   npx tsx training/v10-metrics.ts 名前 [4人戦の試合数=600] [数値の JSON=src/v10/params.json]
//   環境変数：PLIES（読みの深さ．既定2），PROBE（打ち方の検査1つあたりの試合数．既定400．0 で省く），RULES（ルールの切り替えの JSON．例 '{"walls":true}'），JOBS（並列数．既定6），
//             SIDE（人数ごと・仕切り直しのあり・なしの比べを省くなら 0）
//   壁あり：npx tsx training/v10-metrics.ts 名前 300 src/v10/params-walls.json を RULES='{"walls":true}' で（壁の場所・詰まり・パスの項目が増える）
//   結果：training/v10-runs/名前/metrics.md

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DeadCount, GRec, GameOpts, Job, PRec, Pool, Style } from './v10-arena';
import { COLORS, Color, FAVS, Kind, MARKET_TILES, TILES } from '../src/v10/tiles';
import { Params } from '../src/v10/value';
import { Rules } from '../src/v10/engine';

const NAME = process.argv[2] ?? 'metrics', N = +(process.argv[3] ?? 600), PFILE = process.argv[4] ?? 'src/v10/params.json';
const PLIES = +(process.env.PLIES ?? 2), PROBE = +(process.env.PROBE ?? 400), SIDE = process.env.SIDE !== '0';
const RULES: Partial<Rules> = process.env.RULES ? JSON.parse(process.env.RULES) : {};
const params: Params = JSON.parse(readFileSync(PFILE, 'utf8'));
const dir = `training/v10-runs/${NAME}`;
mkdirSync(dir, { recursive: true });
const pool = new Pool();
const t0 = Date.now();

async function games(specs: GameOpts[]): Promise<GRec[]> {
  const jobs: Job[] = [];
  for (let i = 0; i < specs.length; i += 10) jobs.push({ type: 'games', games: specs.slice(i, i + 10) });
  return (await pool.run<{ games: GRec[] }>(jobs)).flatMap(r => r.games);
}
const spec = (n: number, seed: number, extra: Partial<GameOpts> = {}): GameOpts => ({ n, seed, params: [params], plies: PLIES, rules: RULES, ...extra });
const pct = (x: number, d = 0) => (Number.isNaN(x) ? '—' : `${(100 * x).toFixed(d)}%`);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const quant = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN; };
const f1 = (x: number) => (Number.isNaN(x) ? '—' : x.toFixed(1));
const f2 = (x: number) => (Number.isNaN(x) ? '—' : x.toFixed(2));
const nm = (k: Kind) => TILES[k].name;
type Row = { r: PRec; g: GRec; seat: number; win: number };
const rowsOf = (gs: GRec[]): Row[] => gs.flatMap(g => g.players.map((r, i) => ({ r, g, seat: i, win: g.winners.includes(i) ? 1 / g.winners.length : 0 })));
/** 勝率の倍率：その人たちの勝率 ÷ 卓の人数から決まる平均の勝率 */
const mult = (xs: Row[]) => (xs.length ? avg(xs.map(x => x.win * x.g.n)) : NaN);
const addDead = (a: DeadCount, b: DeadCount): DeadCount => ({ turns: a.turns + b.turns, dead: a.dead + b.dead, hesFirst: a.hesFirst + b.hesFirst, hesLater: a.hesLater + b.hesLater, self: a.self + b.self, wall: a.wall + b.wall, pass: a.pass + b.pass });
const Z: DeadCount = { turns: 0, dead: 0, hesFirst: 0, hesLater: 0, self: 0, wall: 0, pass: 0 };
const deadLine = (d: DeadCount) => `${pct(d.dead / Math.max(1, d.turns))}（1枚目のためらい ${pct(d.hesFirst / Math.max(1, d.turns))}・それ以外のためらい ${pct(d.hesLater / Math.max(1, d.turns))}・自分で止めた ${pct(d.self / Math.max(1, d.turns))}）`;
/** 色つきのタイルを一番多く買った色（同数なら mixed．色つきを買っていなければ none） */
function mainColor(r: PRec): Color | 'mixed' | 'none' {
  const c: Partial<Record<Color, number>> = {};
  for (const [k, n] of Object.entries(r.bought)) { const col = TILES[k as Kind].color; if (col !== 'gray') c[col] = (c[col] ?? 0) + n!; }
  const e = Object.entries(c).sort((a, b) => b[1]! - a[1]!);
  if (!e.length) return 'none';
  return e.length > 1 && e[0][1] === e[1][1] ? 'mixed' : (e[0][0] as Color);
}
const colorsBought = (r: PRec) => new Set(Object.keys(r.bought).map(k => TILES[k as Kind].color).filter(c => c !== 'gray')).size;
const boughtN = (r: PRec) => sum(Object.values(r.bought).map(x => x ?? 0));

const out: string[] = [];
out.push(`## v0.10案（宣言版・試作）の統計：${NAME}`);
out.push(`数値 ${PFILE}，読みの深さ ${PLIES}${Object.keys(RULES).length ? `，ルールの切り替え ${JSON.stringify(RULES)}` : ''}．ふつうの終わり方（だれかが終えたラウンドの最後まで．20ラウンドで打ち切り）`);

// ---- 4人戦 ----
const g4 = await games(Array.from({ length: N }, (_, i) => spec(4, 5000 + i)));
const all = rowsOf(g4);
const winners = all.filter(x => x.win > 0), losers = all.filter(x => !x.win);
const second = g4.filter(g => !g.capped).map(g => Math.min(...g.players.filter((_, i) => !g.winners.includes(i)).map(r => r.left)));
const turns = sum(all.map(x => x.r.turns));
out.push(`\n### 長さと終わり方（4人戦 ${N} 試合）`);
out.push(`- 平均 ${f1(avg(g4.map(g => g.rounds)))} ラウンド（10%点 ${quant(g4.map(g => g.rounds), 0.1)}・中央 ${quant(g4.map(g => g.rounds), 0.5)}・90%点 ${quant(g4.map(g => g.rounds), 0.9)}），20ラウンドの打ち切りで終わった試合 ${pct(avg(g4.map(g => (g.capped ? 1 : 0))), 1)}`);
out.push(`- 席ごとの勝率：${[0, 1, 2, 3].map(i => (100 * avg(g4.map(g => (g.winners.includes(i) ? 1 / g.winners.length : 0)))).toFixed(1)).join(' / ')}`);
out.push(`- 2位が残り2枚以内 ${pct(avg(second.map(x => (x <= 2 ? 1 : 0))))}，敗者の残り 平均 ${f1(avg(losers.map(x => x.r.left)))}枚，同じラウンドに複数が片付け終えた ${pct(avg(g4.map(g => (g.players.filter(r => r.finished).length > 1 ? 1 : 0))))}，共同勝利 ${pct(avg(g4.map(g => (g.winners.length > 1 ? 1 : 0))))}`);
out.push(`- 1手番に袋から引いた枚数 ${f2(sum(all.map(x => x.r.draws)) / turns)}`);
out.push(`- 物欲の面の手番：1人 ${f1(avg(all.map(x => x.r.buyTurns)))} 回．1手番に取得 ${f2(sum(all.map(x => x.r.buyTiles)) / Math.max(1, sum(all.map(x => x.r.buyTurns))))} 枚，止まったマスの額 平均 ${f2(sum(all.map(x => x.r.buyAmount)) / Math.max(1, sum(all.map(x => x.r.buyTurns))))}`);
out.push(`- 捨欲の面の手番：1人 ${f1(avg(all.map(x => x.r.purgeTurns)))} 回．1手番に排除 ${f2(sum(all.map(x => x.r.purgeTiles)) / Math.max(1, sum(all.map(x => x.r.purgeTurns))))} 枚`);
out.push(`- 取得した枚数：勝者 ${f1(avg(winners.map(x => boughtN(x.r))))}・敗者 ${f1(avg(losers.map(x => boughtN(x.r))))}`);
const SAME3: Kind[] = ['RESOLVE', 'LETGO', 'DANSHARI'];
const has3 = (r: PRec) => SAME3.every(k => (r.bought[k] ?? 0) > 0);
out.push(`- 決心・手放す・断捨離の3種を全部買った人 ${pct(avg(all.map(x => (has3(x.r) ? 1 : 0))))}（倍率 ${f2(mult(all.filter(x => has3(x.r))))}）．その3枚ちょうどだけを買った人 ${pct(avg(all.map(x => (has3(x.r) && boughtN(x.r) === 3 ? 1 : 0))))}`);
const rounds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18];
out.push(`\n持ち物の枚数の推移（ラウンドの始め）：`);
out.push(`| ラウンド | ${rounds.join(' | ')} |\n|---|${rounds.map(() => '---').join('|')}|`);
out.push(`| 中央値 | ${rounds.map(r => { const xs = all.map(x => x.r.ownedByRound[r]).filter(v => v !== undefined && v !== null); return xs.length > 20 ? quant(xs, 0.5) : '—'; }).join(' | ')} |`);
out.push(`| 宣言済みの人 | ${rounds.map(r => { const xs = all.filter(x => x.r.ownedByRound[r] !== undefined && x.r.ownedByRound[r] !== null); return xs.length > 20 ? pct(avg(xs.map(x => (x.r.declaredRound > 0 && x.r.declaredRound <= r ? 1 : 0)))) : '—'; }).join(' | ')} |`);

// ---- 宣言 ----
out.push(`\n### 宣言（4人戦）`);
const dec = all.filter(x => x.r.declaredRound > 0);
out.push(`- 宣言したラウンド：平均 ${f1(avg(dec.map(x => x.r.declaredRound)))}（10%点 ${quant(dec.map(x => x.r.declaredRound), 0.1)}・90%点 ${quant(dec.map(x => x.r.declaredRound), 0.9)}）．勝者 ${f1(avg(winners.filter(x => x.r.declaredRound > 0).map(x => x.r.declaredRound)))}・敗者 ${f1(avg(losers.filter(x => x.r.declaredRound > 0).map(x => x.r.declaredRound)))}．宣言しないまま終わった人 ${pct(avg(all.map(x => (x.r.declaredRound < 0 ? 1 : 0))), 1)}`);
out.push(`- 宣言したときの持ち物：平均 ${f1(avg(dec.map(x => x.r.ownedAtDeclare)))} 枚．宣言してから片付け終えるまで（勝者）：平均 ${f1(avg(winners.filter(x => x.r.finished).map(x => x.r.finishRound - x.r.declaredRound + 1)))} 手番`);
out.push(`| 宣言したラウンド | 人の割合 | 勝率の倍率（1.00 が平均） |\n|---|---|---|`);
for (const [lo, hi] of [[1, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 9], [10, 20]] as [number, number][]) {
  const xs = dec.filter(x => x.r.declaredRound >= lo && x.r.declaredRound <= hi);
  out.push(`| ${lo === hi ? lo : `${lo}〜${hi}`} | ${pct(xs.length / all.length)} | ${f2(mult(xs))} |`);
}
out.push(`| 卓の中で何番目に宣言したか | 人の割合 | 勝率の倍率 |\n|---|---|---|`);
const orderOf = (x: Row) => (x.r.declaredRound < 0 ? 99 : x.g.players.filter((q, i) => q.declaredRound > 0 && (q.declaredRound < x.r.declaredRound || (q.declaredRound === x.r.declaredRound && i < x.seat))).length + 1);
for (const k of [1, 2, 3, 4]) { const xs = all.filter(x => orderOf(x) === k); out.push(`| ${k}番目 | ${pct(xs.length / all.length)} | ${f2(mult(xs))} |`); }

// ---- 取得した枚数と勝率 ----
const WALLS = !!RULES.walls;
const putDist = (r: PRec) => (r.wallPuts.length ? avg(r.wallPuts.map(w => w.dist)) : NaN);
const avgDef = (xs: number[]) => avg(xs.filter(x => !Number.isNaN(x)));
out.push(`\n### 取得した枚数と勝率（4人戦）`);
out.push(`| 取得した枚数 | 人の割合 | 勝率の倍率 | 宣言したラウンド | 灰のタイル（進むだけ）の枚数 |${WALLS ? ' 壁を置いた回数 | 壁のマス（START からの歩数の平均） | パスした回数 |' : ''}\n|---|---|---|---|---|${WALLS ? '---|---|---|' : ''}`);
const grayN = (r: PRec) => sum(MARKET_TILES.filter(k => TILES[k].color === 'gray').map(k => r.bought[k] ?? 0));
for (const [lo, hi] of [[0, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 99]] as [number, number][]) {
  const xs = all.filter(x => boughtN(x.r) >= lo && boughtN(x.r) <= hi);
  out.push(`| ${lo === hi ? lo : hi > 50 ? `${lo}以上` : `${lo}〜${hi}`} | ${pct(xs.length / all.length)} | ${f2(mult(xs))} | ${f1(avg(xs.filter(x => x.r.declaredRound > 0).map(x => x.r.declaredRound)))} | ${f2(avg(xs.map(x => grayN(x.r))))} |${WALLS ? ` ${f1(avg(xs.map(x => x.r.wallPuts.length)))} | ${f2(avgDef(xs.map(x => putDist(x.r))))} | ${f2(avg(xs.map(x => x.r.passRounds.length)))} |` : ''}`);
}

// ---- 壁 ----
if (WALLS) {
  const puts = all.flatMap(x => x.r.wallPuts);
  const purgeTurns = sum(all.map(x => x.r.deadPurge.turns));
  const passers = all.filter(x => x.r.passRounds.length > 0);
  const passes = all.flatMap(x => x.r.passRounds);
  out.push(`\n### 壁（排除した初期タイルを，止まったマスに黒い面で置く．4人戦）`);
  out.push(`- 1人あたり：壁を置いた手番 ${f1(avg(all.map(x => x.r.wallPuts.length)))} 回（1回に ${f2(puts.length ? sum(puts.map(w => w.n)) / puts.length : NaN)} 枚），試合の終わりの壁 ${f1(avg(all.map(x => x.r.wallCellsEnd)))} マス・${f1(avg(all.map(x => x.r.wallTilesEnd)))} 枚`);
  out.push(`- 壁を置いたマスの START からの歩数：平均 ${f2(avg(puts.map(w => w.dist)))}．勝者 ${f2(avg(winners.flatMap(x => x.r.wallPuts.map(w => w.dist))))}・敗者 ${f2(avg(losers.flatMap(x => x.r.wallPuts.map(w => w.dist))))}．START で止まって隣に置いた ${f2(avg(all.map(x => x.r.wallAtStart)))} 回/人`);
  out.push(`| START からの歩数 | 1 | 2 | 3 | 4 | 5 | 6 | 7以上 |\n|---|---|---|---|---|---|---|---|`);
  out.push(`| 壁を置いた回数の割合 | ${[1, 2, 3, 4, 5, 6].map(d => pct(puts.filter(w => w.dist === d).length / Math.max(1, puts.length))).join(' | ')} | ${pct(puts.filter(w => w.dist >= 7).length / Math.max(1, puts.length))} |`);
  out.push(`| 置いたラウンド（平均） | ${[1, 2, 3, 4, 5, 6].map(d => f1(avg(puts.filter(w => w.dist === d).map(w => w.round)))).join(' | ')} | ${f1(avg(puts.filter(w => w.dist >= 7).map(w => w.round)))} |`);
  out.push(`- 詰まり：捨欲の面の手番の初めに，START の上と右が両方壁だった ${pct(sum(all.map(x => x.r.sealedTurns)) / Math.max(1, purgeTurns), 1)}（1人 ${f2(avg(all.map(x => x.r.sealedTurns)))} 回．1回でもあった人 ${pct(avg(all.map(x => (x.r.sealedTurns > 0 ? 1 : 0))))}），片方だけ壁だった ${pct(sum(all.map(x => x.r.halfSealedTurns)) / Math.max(1, purgeTurns), 1)}`);
  out.push(`- 壁で進めなかった（置いたのに動けなかった）：1人 ${f2(avg(all.map(x => x.r.wallBlocks)))} 回．そういうことがあった手番は捨欲の面の ${pct(sum(all.map(x => x.r.wallBlockTurns)) / Math.max(1, purgeTurns), 1)}`);
  out.push(`- パス：1人 ${f2(avg(all.map(x => x.r.passRounds.length)))} 回（捨欲の面の手番の ${pct(passes.length / Math.max(1, purgeTurns), 1)}）．1回でもパスした人 ${pct(passers.length / all.length)}（勝率の倍率 ${f2(mult(passers))}．パスしなかった人 ${f2(mult(all.filter(x => !x.r.passRounds.length)))}）．パスしたラウンド 平均 ${f1(avg(passes))}（10%点 ${quant(passes, 0.1)}・90%点 ${quant(passes, 0.9)}）`);
  out.push(`- 壁の数と勝率：${[[0, 3], [4, 5], [6, 7], [8, 99]].map(([lo, hi]) => { const xs = all.filter(x => x.r.wallPuts.length >= lo && x.r.wallPuts.length <= hi); return `壁を置いた手番 ${hi > 50 ? `${lo}回以上` : `${lo}〜${hi}回`} ${pct(xs.length / all.length)}（倍率 ${f2(mult(xs))}）`; }).join('・')}`);
  out.push(`- 壁の遠さと勝率（壁を置いたマスの歩数の平均で3つに分ける）：${(() => { const xs = all.filter(x => x.r.wallPuts.length > 0).sort((a, b) => putDist(a.r) - putDist(b.r)); const t = Math.floor(xs.length / 3); return [['近い', xs.slice(0, t)], ['中', xs.slice(t, 2 * t)], ['遠い', xs.slice(2 * t)]].map(([l, g]) => `${l}（歩数 ${f2(avg((g as Row[]).map(x => putDist(x.r))))}・取得 ${f1(avg((g as Row[]).map(x => boughtN(x.r))))} 枚）倍率 ${f2(mult(g as Row[]))}`).join('・'); })()}`);
}

// ---- ★と色 ----
out.push(`\n### ★と色（4人戦）`);
out.push(`| ★ | 選んだ人 | 勝率の倍率 | 1番目に宣言した人が選んだ割合 |\n|---|---|---|---|`);
const firsts = all.filter(x => orderOf(x) === 1);
for (const k of FAVS) { const xs = all.filter(x => x.r.fav === k); out.push(`| ${nm(k)}（${COLORS[TILES[k].color].name}） | ${pct(xs.length / all.length)} | ${f2(mult(xs))} | ${pct(avg(firsts.map(x => (x.r.fav === k ? 1 : 0))))} |`); }
out.push(`\n| 一番多く買った色 | 人の割合 | 勝率の倍率 | その色の★を選んだ |\n|---|---|---|---|`);
const FAV_OF: Partial<Record<Color, Kind>> = { orange: 'KAKUGO', blue: 'KEEP', green: 'BAG', red: 'BOTH' };
for (const c of ['orange', 'blue', 'green', 'red', 'mixed', 'none'] as const) {
  const xs = all.filter(x => mainColor(x.r) === c);
  out.push(`| ${c === 'mixed' ? '同数（絞っていない）' : c === 'none' ? '色つきを買っていない' : `${COLORS[c].name}（${COLORS[c].school}）`} | ${pct(xs.length / all.length)} | ${f2(mult(xs))} | ${c === 'mixed' || c === 'none' ? '' : pct(avg(xs.map(x => (x.r.fav === FAV_OF[c] ? 1 : 0))))} |`);
}
out.push(`\n買った色の数（灰は除く）：${[0, 1, 2, 3, 4].map(k => { const xs = all.filter(x => colorsBought(x.r) === k); return `${k}色 ${pct(xs.length / all.length)}（倍率 ${f2(mult(xs))}）`; }).join('・')}`);

// ---- タイルごと ----
out.push(`\n### タイルごと（4人戦）`);
out.push(`倍率＝そのタイルを買った人の勝率 ÷ 平均の勝率．裏で使った割合＝置いた回数のうち裏（脇）で使った回数（一石二鳥で両方使った回数は別）`);
out.push(`| タイル | 色 | コスト | 買った人 | 平均枚数 | 勝者で買った人 | 買った人の勝率の倍率 | 裏で使った割合 | 一石二鳥で両方 |\n|---|---|---|---|---|---|---|---|---|`);
for (const k of MARKET_TILES) {
  const buyers = all.filter(x => (x.r.bought[k] ?? 0) > 0);
  const fb = all.reduce((a, x) => [a[0] + (x.r.faces[k]?.[0] ?? 0), a[1] + (x.r.faces[k]?.[1] ?? 0), a[2] + (x.r.faces[k]?.[2] ?? 0)], [0, 0, 0]);
  const tot = fb[0] + fb[1] + fb[2];
  out.push(`| ${nm(k)} | ${COLORS[TILES[k].color].name} | ${TILES[k].cost} | ${pct(buyers.length / all.length)} | ${f2(avg(all.map(x => x.r.bought[k] ?? 0)))} | ${pct(avg(winners.map(x => ((x.r.bought[k] ?? 0) > 0 ? 1 : 0))))} | ${f2(mult(buyers))} | ${TILES[k].back ? (tot ? pct(fb[1] / tot) : '—') : ''} | ${TILES[k].back ? (tot ? pct(fb[2] / tot) : '—') : ''} |`);
}

// ---- 何も得られなかった手番 ----
const deadOf = (rows: Row[]) => {
  const want = rows.reduce((a, x) => addDead(a, x.r.deadWant), Z), purge = rows.reduce((a, x) => addDead(a, x.r.deadPurge), Z);
  const ph = [0, 1, 2].map(i => rows.reduce((a, x) => addDead(a, x.r.deadByPhase[i]), Z));
  return { want, purge, total: addDead(want, purge), ph };
};
const D = deadOf(all);
out.push(`\n### 何も得られなかった手番（取得も排除もしなかった手番．4人戦）`);
out.push(`v0.9 の同じ測り方：全体 29%（1〜5ラウンド目 9%・6〜10ラウンド目 47%・11ラウンド目〜 31%）．ほぼ全部がためらいで止められた手番で，半分は1枚目のためらい`);
out.push(`| | 手番の数 | 何も得られなかった手番 | うち1枚目のためらい | うちそれ以外のためらい | うち自分で止めた |${WALLS ? ' （別の数え方）その手番に壁で進めなかった | パスした手番（左には入れていない） | 何も得られなかった＋パス |' : ''}\n|---|---|---|---|---|---|${WALLS ? '---|---|---|' : ''}`);
const dRow = (label: string, d: DeadCount) => `| ${label} | ${d.turns} | ${pct(d.dead / Math.max(1, d.turns), 1)} | ${pct(d.hesFirst / Math.max(1, d.turns), 1)} | ${pct(d.hesLater / Math.max(1, d.turns), 1)} | ${pct(d.self / Math.max(1, d.turns), 1)} |${WALLS ? ` ${pct(d.wall / Math.max(1, d.turns), 1)} | ${pct(d.pass / Math.max(1, d.turns), 1)} | ${pct((d.dead + d.pass) / Math.max(1, d.turns), 1)} |` : ''}`;
out.push(dRow('全体', D.total));
out.push(dRow('物欲の面（宣言の前）', D.want));
out.push(dRow('捨欲の面（宣言のあと）', D.purge));
out.push(dRow('1〜5ラウンド目', D.ph[0]));
out.push(dRow('6〜10ラウンド目', D.ph[1]));
out.push(dRow('11ラウンド目〜', D.ph[2]));

// ---- ためらい ----
const perP = (f: (r: PRec) => number) => avg(all.map(x => f(x.r)));
const by = all.reduce((a, x) => ({ board: a.board + x.r.removedBy.board, letgo: a.letgo + x.r.removedBy.letgo, discard: a.discard + x.r.removedBy.discard }), { board: 0, letgo: 0, discard: 0 });
const byN = by.board + by.letgo + by.discard;
out.push(`\n### ためらいと排除（4人戦．1人あたり）`);
out.push(`- ためらいに止められた手番 ${f2(perP(r => r.hesStops))} 回（全手番の ${pct(sum(all.map(x => x.r.hesStops)) / turns)}），そのうち1枚目がためらい ${f2(perP(r => r.hesFirst))} 回．決心・勢いで通り抜けた ${f2(perP(r => r.hesPass))} 回，手札から出した ${f2(perP(r => r.hesHand))} 回`);
out.push(`- 止めたためらいをその手番に捨てた（思い切り・全部出し） ${f2(perP(r => r.stopperDropped))} 回．全部出しで止めた手番 ${f2(perP(r => r.allOuts))} 回．仕切り直しで手札を引いた ${f2(perP(r => r.regroups))} 回`);
out.push(`- 排除の内訳：盤に置いたタイル ${pct(by.board / byN)}・手放す（裏） ${pct(by.letgo / byN)}・止まったマスで捨て山から（ゴミの日・大容量ゴミ袋） ${pct(by.discard / byN)}．1人あたり：手放すで ${f2(by.letgo / all.length)} 枚・止まったマスで捨て山から ${f2(by.discard / all.length)} 枚`);
out.push(`- ためらい4枚を手放し終えたラウンド（勝者）：平均 ${f1(avg(winners.filter(x => x.r.hesGone > 0 && x.r.finished).map(x => x.r.hesGone)))}．そこから片付け終わるまで 平均 ${f1(avg(winners.filter(x => x.r.hesGone > 0 && x.r.finished).map(x => x.r.finishRound - x.r.hesGone)))} ラウンド`);
out.push(`- 試合の終わりに残っていたタイル（敗者1人あたり）：${(['HES', 'WANT', 'JUNK', 'DOUBT'] as Kind[]).map(k => `${nm(k)} ${f2(avg(losers.map(x => x.r.leftKinds[k] ?? 0)))}`).join('・')}・買ったタイル ${f2(avg(losers.map(x => x.r.left - (['HES', 'WANT', 'JUNK', 'DOUBT'] as Kind[]).reduce((n, k) => n + (x.r.leftKinds[k] ?? 0), 0))))}`);

// ---- 人数ごと ----
const M = Math.max(100, Math.round(N / 2));
if (SIDE) {
out.push(`\n### 人数ごと（各 ${M} 試合）`);
out.push(`| 人数 | 平均ラウンド（10〜90%点） | 打ち切りで終わった試合 | 席ごとの勝率 | 宣言したラウンド | 何も得られなかった手番 | 2位が残り2枚以内 |\n|---|---|---|---|---|---|---|`);
for (const n of [2, 3, 4, 5, 6]) {
  const gs = n === 4 ? g4 : await games(Array.from({ length: M }, (_, i) => spec(n, 70000 + n * 10000 + i)));
  const rs = rowsOf(gs);
  const seat = Array.from({ length: n }, (_, i) => avg(gs.map(g => (g.winners.includes(i) ? 1 / g.winners.length : 0))));
  const sec = gs.filter(g => !g.capped).map(g => Math.min(...g.players.filter((_, i) => !g.winners.includes(i)).map(r => r.left)));
  out.push(`| ${n} | ${f1(avg(gs.map(g => g.rounds)))}（${quant(gs.map(g => g.rounds), 0.1)}〜${quant(gs.map(g => g.rounds), 0.9)}） | ${pct(avg(gs.map(g => (g.capped ? 1 : 0))), 1)} | ${seat.map(x => (100 * x).toFixed(1)).join(' / ')} | ${f1(avg(rs.filter(x => x.r.declaredRound > 0).map(x => x.r.declaredRound)))} | ${pct(deadOf(rs).total.dead / Math.max(1, deadOf(rs).total.turns))} | ${pct(avg(sec.map(x => (x <= 2 ? 1 : 0))))} |`);
}

// ---- 仕切り直しのあり・なし ----
out.push(`\n### 仕切り直し（何も得られなかった手番のあと，次の手番の初めに手札 +1）のあり・なし（4人戦 各 ${N} 試合．同じ種）`);
out.push(`| | 平均ラウンド | 打ち切り | 何も得られなかった手番（全体） | 捨欲の面で | 仕切り直しで引いた回数（1人） | 宣言したラウンド | 取得した枚数 |\n|---|---|---|---|---|---|---|---|`);
for (const on of [true, false]) {
  const gs = on === (RULES.regroup ?? true) ? g4 : await games(Array.from({ length: N }, (_, i) => spec(4, 5000 + i, { rules: { ...RULES, regroup: on } })));
  const rs = rowsOf(gs), d = deadOf(rs);
  out.push(`| ${on ? 'あり' : 'なし'} | ${f1(avg(gs.map(g => g.rounds)))} | ${pct(avg(gs.map(g => (g.capped ? 1 : 0))), 1)} | ${pct(d.total.dead / Math.max(1, d.total.turns), 1)} | ${pct(d.purge.dead / Math.max(1, d.purge.turns), 1)} | ${f2(avg(rs.map(x => x.r.regroups)))} | ${f1(avg(rs.filter(x => x.r.declaredRound > 0).map(x => x.r.declaredRound)))} | ${f1(avg(rs.map(x => boughtN(x.r))))} |`);
}
}

// ---- 打ち方の検査 ----
if (PROBE > 0) {
  out.push(`\n### 打ち方の検査（4人戦 各 ${PROBE} 試合．1人だけがその打ち方をし，席は順に回す．ほかの3人はふつうのボット．25% なら互角）`);
  out.push(`| 1人だけの打ち方 | その人の勝率 | その人が片付け終えた試合 | 平均ラウンド | その人の宣言したラウンド | その人の取得した枚数 |${WALLS ? ' その人の壁（歩数の平均） | その人のパス |' : ''}\n|---|---|---|---|---|---|${WALLS ? '---|---|' : ''}`);
  const allColored = MARKET_TILES.filter(k => TILES[k].color !== 'gray');
  const probes: [string, Style][] = [
    ['何も買わずに1ラウンド目に宣言', { ban: [...MARKET_TILES], declareForce: 1 }],
    ['2ラウンド目に必ず宣言', { declareForce: 2 }],
    ['3ラウンド目に必ず宣言', { declareForce: 3 }],
    ['4ラウンド目に必ず宣言', { declareForce: 4 }],
    ['5ラウンド目より前には宣言しない', { declareMin: 5 }],
    ['6ラウンド目より前には宣言しない', { declareMin: 6 }],
    ['7ラウンド目より前には宣言しない', { declareMin: 7 }],
    ['8ラウンド目より前には宣言しない', { declareMin: 8 }],
    ['10ラウンド目より前には宣言しない', { declareMin: 10 }],
    ['灰のタイルだけを買う', { ban: allColored }],
    ...(['orange', 'blue', 'green', 'red'] as Color[]).map(c => [`${COLORS[c].name}（${COLORS[c].school}）と灰だけを買い，その★を選ぶ`, { color: c }] as [string, Style]),
  ];
  for (const [label, st] of probes) {
    const gs = await games(Array.from({ length: PROBE }, (_, i) => spec(4, 900000 + i, { styles: [0, 1, 2, 3].map(seat => (seat === i % 4 ? st : undefined)) })));
    const me = gs.map((g, i) => ({ r: g.players[i % 4], g, seat: i % 4, win: g.winners.includes(i % 4) ? 1 / g.winners.length : 0 }));
    out.push(`| ${label} | ${pct(avg(me.map(x => x.win)), 1)} | ${pct(avg(me.map(x => (x.r.finished ? 1 : 0))))} | ${f1(avg(gs.map(g => g.rounds)))} | ${f1(avg(me.filter(x => x.r.declaredRound > 0).map(x => x.r.declaredRound)))} | ${f1(avg(me.map(x => boughtN(x.r))))} |${WALLS ? ` ${f2(avgDef(me.map(x => putDist(x.r))))} | ${f2(avg(me.map(x => x.r.passRounds.length)))} |` : ''}`);
  }
  // 4人がそれぞれ別の色に絞る（席は回す）
  const cols: Color[] = ['orange', 'blue', 'green', 'red'];
  const gs = await games(Array.from({ length: PROBE }, (_, i) => spec(4, 950000 + i, { styles: [0, 1, 2, 3].map(seat => ({ color: cols[(seat + i) % 4] })) })));
  out.push(`\n4人がそれぞれ別の色（と灰）に絞った卓（${PROBE} 試合．席は順に回す）：平均 ${f1(avg(gs.map(g => g.rounds)))} ラウンド，打ち切り ${pct(avg(gs.map(g => (g.capped ? 1 : 0))), 1)}`);
  out.push(`| 色 | 勝率 | 片付け終えた試合 | 宣言したラウンド | 取得した枚数 | 試合の終わりの残り |\n|---|---|---|---|---|---|`);
  for (const c of cols) {
    const me = gs.map((g, i) => { const seat = (cols.indexOf(c) - i % 4 + 4) % 4; return { r: g.players[seat], g, seat, win: g.winners.includes(seat) ? 1 / g.winners.length : 0 }; });
    out.push(`| ${COLORS[c].name}（${COLORS[c].school}） | ${pct(avg(me.map(x => x.win)), 1)} | ${pct(avg(me.map(x => (x.r.finished ? 1 : 0))))} | ${f1(avg(me.filter(x => x.r.declaredRound > 0).map(x => x.r.declaredRound)))} | ${f1(avg(me.map(x => boughtN(x.r))))} | ${f1(avg(me.map(x => x.r.left)))} |`);
  }
}
out.push(`\n計算 ${((Date.now() - t0) / 1000).toFixed(0)}秒`);
writeFileSync(`${dir}/metrics.md`, out.join('\n') + '\n');
console.log(out.join('\n'));
pool.close();
process.exit(0);
