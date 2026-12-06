// v0.9（試作）：調整したボット同士の対戦から統計を取り，metrics.md に書く
//   npx tsx training/v09-metrics.ts 名前 [試合数=2000] [数値の JSON=src/v09/params.json]
//   環境変数：PLIES（読みの深さ．既定2），PROBE（検査1つあたりの2人戦の数．既定400．0 で検査を省く），SEATBONUS（1：後手の初手のおまけあり／0：なし．省いたらルールの既定），FAVALL（1：お気に入りをはじめから全部並べる），FAVCOPIES（お気に入りの在庫．数か players）
//   結果：training/v09-runs/名前/metrics.md

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { GRec, GameOpts, Job, PRec, Pool } from './v09-arena';
import { FAVS, Kind, MARKET_TILES, TILES } from '../src/v09/tiles';
import { Params } from '../src/v09/value';

const NAME = process.argv[2] ?? 'metrics', N = +(process.argv[3] ?? 2000), PFILE = process.argv[4] ?? 'src/v09/params.json';
const PLIES = +(process.env.PLIES ?? 2), PROBE = +(process.env.PROBE ?? 400);
const params: Params = JSON.parse(readFileSync(PFILE, 'utf8'));
const dir = `training/v09-runs/${NAME}`;
mkdirSync(dir, { recursive: true });
const pool = new Pool();
const t0 = Date.now();

async function games(specs: GameOpts[]): Promise<GRec[]> {
  const jobs: Job[] = [];
  for (let i = 0; i < specs.length; i += 10) jobs.push({ type: 'games', games: specs.slice(i, i + 10) });
  return (await pool.run<{ games: GRec[] }>(jobs)).flatMap(r => r.games);
}
const SB: Partial<GameOpts> = { ...(process.env.SEATBONUS === undefined ? {} : { seatBonus: process.env.SEATBONUS === '1' }), ...(process.env.FAVALL === '1' ? { favAll: true } : {}), ...(process.env.FAVCOPIES ? { favCopies: process.env.FAVCOPIES === 'players' ? 'players' as const : +process.env.FAVCOPIES } : {}) };
const spec = (n: number, seed: number, extra: Partial<GameOpts> = {}): GameOpts => ({ n, seed, params: [params], plies: PLIES, ...SB, ...extra });
const pct = (x: number, d = 0) => `${(100 * x).toFixed(d)}%`;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const quant = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN; };
const f1 = (x: number) => (Number.isNaN(x) ? '—' : x.toFixed(1));
const f2 = (x: number) => (Number.isNaN(x) ? '—' : x.toFixed(2));
const nm = (k: Kind) => TILES[k].name;

const out: string[] = [];
out.push(`## v0.9（試作）の統計：${NAME}`);
out.push(`数値 ${PFILE}，読みの深さ ${PLIES}．通常の終わり方（だれかが終えたラウンドの最後まで．60ラウンドで打ち切り）${process.env.SEATBONUS === undefined ? '' : `．後手の初手のおまけ：${process.env.SEATBONUS === '1' ? 'あり' : 'なし'}`}${process.env.FAVALL === '1' ? `．お気に入りは全部並べる（在庫 ${process.env.FAVCOPIES ?? '各1枚'}）` : ''}`);

// ---- 混ぜた卓（2〜4人） ----
const mixed = await games(Array.from({ length: N }, (_, i) => spec([2, 3, 4][i % 3], 5000 + i)));
const all = mixed.flatMap(g => g.players.map((r, i) => ({ r, g, win: g.winners.includes(i) })));
const winners = all.filter(x => x.win), losers = all.filter(x => !x.win && x.g.winners.length);
const done = mixed.filter(g => g.winners.length);
const per = (f: (r: PRec) => number) => avg(all.map(x => f(x.r)));
const turns = all.reduce((a, x) => a + x.r.turns, 0);
const stops = all.reduce((a, x) => ({ buy: a.buy + x.r.stops.buy, remove: a.remove + x.r.stops.remove, none: a.none + x.r.stops.none }), { buy: 0, remove: 0, none: 0 });
const by = all.reduce((a, x) => ({ board: a.board + x.r.removedBy.board, letgo: a.letgo + x.r.removedBy.letgo, discard: a.discard + x.r.removedBy.discard }), { board: 0, letgo: 0, discard: 0 });
const byN = by.board + by.letgo + by.discard;
const second = done.map(g => Math.min(...g.players.filter((_, i) => !g.winners.includes(i)).map(r => r.left)));

out.push(`\n### 長さと終わり方（2〜4人を混ぜた ${N} 試合）`);
out.push(`- 平均 ${f1(avg(done.map(g => g.rounds)))} ラウンド（10%点 ${quant(done.map(g => g.rounds), 0.1)}・90%点 ${quant(done.map(g => g.rounds), 0.9)}），60ラウンドで終わらなかった試合 ${pct(1 - done.length / mixed.length, 1)}`);
out.push(`- 2位が残り2枚以内 ${pct(avg(second.map(x => (x <= 2 ? 1 : 0))))}，敗者の残り 平均 ${f1(avg(losers.map(x => x.r.left)))}枚，同じラウンドに複数達成 ${pct(avg(done.map(g => (g.players.filter(r => r.finished).length > 1 ? 1 : 0))))}，共同勝利 ${pct(avg(done.map(g => (g.winners.length > 1 ? 1 : 0))))}`);
out.push(`- 1手番に袋から引いた枚数 ${f2(all.reduce((a, x) => a + x.r.draws, 0) / turns)}，手札から出した回数 ${f2(per(r => r.handPlays))}回/人`);
out.push(`- 止まったマス：取得 ${pct(stops.buy / turns)}・排除 ${pct(stops.remove / turns)}・効果なし ${pct(stops.none / turns)}`);
out.push(`- ためらい：止まった手番 ${f2(per(r => r.hesStops))}回/人（全手番の ${pct(all.reduce((a, x) => a + x.r.hesStops, 0) / turns)}），そのうち1枚目がためらい ${f2(per(r => r.hesFirst))}回/人，決心で通り抜けた ${f2(per(r => r.hesPass))}回/人`);
out.push(`- 排除の内訳：盤に置いたタイル ${pct(by.board / byN)}・手放す（裏） ${pct(by.letgo / byN)}・止まったマスで捨て山から ${pct(by.discard / byN)}`);

out.push(`\n### 初期のタイルを手放す時期（勝者）`);
const wHes = winners.filter(x => x.r.hesGone > 0), wHard = winners.filter(x => x.r.hardGone > 0);
out.push(`- ためらい3枚を手放し終えたラウンド：平均 ${f1(avg(wHes.map(x => x.r.hesGone)))}．そこから片付け終わるまで 平均 ${f1(avg(wHes.map(x => x.r.finishRound - x.r.hesGone)))} ラウンド`);
out.push(`- ためらい・ガラクタ・欲しいを全部手放し終えたラウンド：平均 ${f1(avg(wHard.map(x => x.r.hardGone)))}．そこから片付け終わるまで 平均 ${f1(avg(wHard.map(x => x.r.finishRound - x.r.hardGone)))} ラウンド`);
const kindsHard: Kind[] = ['HES', 'JUNK', 'WANT', 'DOUBT'];
out.push(`- 試合の終わりに残っていた初期のタイル（敗者1人あたり）：${kindsHard.map(k => `${nm(k)} ${f2(avg(losers.map(x => x.r.leftKinds[k] ?? 0)))}`).join('・')}`);
const rounds = [1, 3, 5, 7, 9, 11, 13, 15, 18, 21, 25];
out.push(`\n### 持ち物の枚数の推移（ラウンドの始め．その時点でまだ手番のある人）`);
out.push(`| ラウンド | ${rounds.join(' | ')} |\n|---|${rounds.map(() => '---').join('|')}|`);
out.push(`| 中央値 | ${rounds.map(r => { const xs = all.map(x => x.r.ownedByRound[r]).filter(v => v !== undefined && v !== null); return xs.length > 20 ? quant(xs, 0.5) : '—'; }).join(' | ')} |`);
out.push(`| 10%点〜90%点 | ${rounds.map(r => { const xs = all.map(x => x.r.ownedByRound[r]).filter(v => v !== undefined && v !== null); return xs.length > 20 ? `${quant(xs, 0.1)}〜${quant(xs, 0.9)}` : '—'; }).join(' | ')} |`);

out.push(`\n### 勝者の買い方`);
out.push(`- お気に入りを持つ勝者 ${pct(avg(winners.map(x => (Object.keys(x.r.permRound).length ? 1 : 0))))}（敗者 ${pct(avg(losers.map(x => (Object.keys(x.r.permRound).length ? 1 : 0))))}）`);
const boughtN = (r: PRec) => Object.values(r.bought).reduce((a, b) => a + (b ?? 0), 0);
out.push(`- 取得した枚数（お気に入りを含む）：勝者 平均 ${f1(avg(winners.map(x => boughtN(x.r))))}・敗者 ${f1(avg(losers.map(x => boughtN(x.r))))}`);
out.push(`\n### タイルごと`);
out.push(`倍率＝そのタイルを買った人の勝率 ÷ 卓の人数から決まる平均の勝率．裏で使った割合＝置いた回数のうち裏（脇）で使った回数`);
out.push(`| タイル | コスト | 買った人 | 平均枚数 | 勝者で買った人 | 買った人の勝率倍率 | 裏で使った割合 | 初取得ラウンド |\n|---|---|---|---|---|---|---|---|`);
const decided = all.filter(x => x.g.winners.length);
for (const k of [...MARKET_TILES, ...FAVS]) {
  const buyers = decided.filter(x => (x.r.bought[k] ?? 0) > 0);
  const mult = buyers.length ? avg(buyers.map(x => (x.win ? x.g.n / x.g.winners.length : 0))) : NaN;
  const fb = all.reduce((a, x) => [a[0] + (x.r.faces[k]?.[0] ?? 0), a[1] + (x.r.faces[k]?.[1] ?? 0)], [0, 0]);
  const back = TILES[k].back ? (fb[0] + fb[1] ? pct(fb[1] / (fb[0] + fb[1])) : '—') : '';
  const first = TILES[k].perm ? f1(avg(all.filter(x => k in x.r.permRound).map(x => x.r.permRound[k]!))) : '';
  out.push(`| ${TILES[k].perm ? '★' : ''}${nm(k)} | ${TILES[k].cost} | ${pct(avg(all.map(x => ((x.r.bought[k] ?? 0) > 0 ? 1 : 0))))} | ${f2(per(r => r.bought[k] ?? 0))} | ${pct(avg(winners.map(x => ((x.r.bought[k] ?? 0) > 0 ? 1 : 0))))} | ${f2(mult)} | ${back} | ${first} |`);
}
out.push(`\n初期のタイルの使い方・捨て方（1人あたり）：${kindsHard.map(k => `${nm(k)} 排除 ${f2(per(r => r.removedKinds[k] ?? 0))}枚`).join('・')}`);

// ---- 人数ごと ----
out.push(`\n### 人数ごと（各 ${Math.round(N / 3)} 試合）`);
out.push(`| 人数 | 平均ラウンド（10〜90%点） | 終わらなかった試合 | 席ごとの勝率 | お気に入りを持つ勝者 | 2位が残り2枚以内 |\n|---|---|---|---|---|---|`);
for (const n of [2, 3, 4, 5, 6]) {
  const gs = await games(Array.from({ length: Math.round(N / 3) }, (_, i) => spec(n, 70000 + n * 10000 + i)));
  const dn = gs.filter(g => g.winners.length);
  const seat = Array.from({ length: n }, (_, i) => dn.reduce((a, g) => a + (g.winners.includes(i) ? 1 / g.winners.length : 0), 0) / dn.length);
  const sec = dn.map(g => Math.min(...g.players.filter((_, i) => !g.winners.includes(i)).map(r => r.left)));
  const favW = dn.flatMap(g => g.winners.map(i => (Object.keys(g.players[i].permRound).length ? 1 : 0)));
  out.push(`| ${n} | ${f1(avg(dn.map(g => g.rounds)))}（${quant(dn.map(g => g.rounds), 0.1)}〜${quant(dn.map(g => g.rounds), 0.9)}） | ${pct(1 - dn.length / gs.length, 1)} | ${seat.map(x => (100 * x).toFixed(1)).join(' / ')} | ${pct(avg(favW))} | ${pct(avg(sec.map(x => (x <= 2 ? 1 : 0))))} |`);
}

// ---- 検査：ある種類を買わない側の勝率（2人戦．席は交互） ----
if (PROBE > 0) {
  out.push(`\n### 買わないと決めた側の勝率（2人戦 各 ${PROBE} 試合．席は交互．50% なら無くても同じ，低いほど頼っている）`);
  out.push(`| 買わないもの | 買わない側の勝率 | 平均ラウンド |\n|---|---|---|`);
  const probes: [string, Kind[]][] = [
    ['お気に入り全部', [...FAVS]], ['手放す', ['LETGO']], ['断捨離', ['DANSHARI']], ['手放す・断捨離', ['LETGO', 'DANSHARI']], ['決心', ['RESOLVE']],
    ['手札を持つタイル（寄り道・冷静）', ['DETOUR', 'CALM']], ['見比べる', ['COMPARE']], ['向きを選ぶタイル（深呼吸・背伸び・気まま）', ['BREATH', 'STRETCH', 'FREE']],
    ['思い出の品', ['MEMO']], ['ご褒美', ['TREAT']], ...FAVS.map(k => [`★${nm(k)}`, [k]] as [string, Kind[]]),
  ];
  for (const [label, ban] of probes) {
    const gs = await games(Array.from({ length: PROBE }, (_, i) => spec(2, 900000 + i, { ban: i % 2 ? [undefined, ban] : [ban, undefined] })));
    let w = 0, d = 0;
    gs.forEach((g, i) => { if (!g.winners.length) return; d++; const side = i % 2 ? 1 : 0; if (g.winners.includes(side)) w += 1 / g.winners.length; });
    out.push(`| ${label} | ${pct(w / d, 1)} | ${f1(avg(gs.filter(g => g.winners.length).map(g => g.rounds)))} |`);
  }
}
out.push(`\n計算 ${((Date.now() - t0) / 1000).toFixed(0)}秒`);
writeFileSync(`${dir}/metrics.md`, out.join('\n') + '\n');
console.log(out.join('\n'));
pool.close();
process.exit(0);
