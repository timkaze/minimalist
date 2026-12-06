// v0.9（試作）：1つの人数だけで手早く確かめる（席ごとの勝率・お気に入りの取られ方・よく買われるタイル）
//   npx tsx training/v09-quick.ts 人数 試合数   （BAN=BOTH で，全員がその種類を取得しない）
import { readFileSync } from 'node:fs';
import { GRec, GameOpts, Job, Pool } from './v09-arena';
import { FAVS, Kind, MARKET_TILES, TILES } from '../src/v09/tiles';
import { Params } from '../src/v09/value';

{
  const m = /^(\d+)(?:c(\d))?(?:i(\d))?$/.exec(process.env.V09_BOTH ?? '');
  if (m) Object.assign(TILES.BOTH, { cost: +m[1], calmNeed: m[2] ? +m[2] : undefined, buyNeed: m[3] ? +m[3] : undefined });
}
const n = +(process.argv[2] ?? 4), N = +(process.argv[3] ?? 1200);
const params: Params = JSON.parse(readFileSync('src/v09/params.json', 'utf8'));
const pool = new Pool();
const t0 = Date.now();
// 環境変数 BAN：全員が取得しない種類（コンマ区切り）
const ban = (process.env.BAN ?? '').split(',').filter(Boolean) as Kind[];
const specs: GameOpts[] = Array.from({ length: N }, (_, i) => ({ n, seed: 8200000 + i, params: [params], plies: 2, ban: ban.length ? Array(n).fill(ban) : undefined }));
const jobs: Job[] = [];
for (let i = 0; i < specs.length; i += 10) jobs.push({ type: 'games', games: specs.slice(i, i + 10) });
const gs = (await pool.run<{ games: GRec[] }>(jobs)).flatMap(r => r.games).filter(g => g.winners.length);
const pct = (x: number) => `${(100 * x).toFixed(0)}%`;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const all = gs.flatMap(g => g.players.map((r, i) => ({ r, g, seat: i, win: g.winners.includes(i) ? 1 / g.winners.length : 0 })));
const seat = Array.from({ length: n }, (_, i) => avg(all.filter(x => x.seat === i).map(x => x.win)));
console.log(`## ${n}人戦 ${gs.length} 試合（読みの深さ2．${((Date.now() - t0) / 1000).toFixed(0)}秒）`);
console.log(`- 平均 ${avg(gs.map(g => g.rounds)).toFixed(1)} ラウンド，席ごとの勝率 ${seat.map(x => (100 * x).toFixed(1)).join(' / ')}（±${(100 * Math.sqrt((1 / n) * (1 - 1 / n) / gs.length)).toFixed(1)}）`);
console.log(`- お気に入りを持つ勝者 ${pct(avg(all.filter(x => x.win > 0).map(x => (Object.keys(x.r.permRound).length ? 1 : 0))))}，2位が残り2枚以内 ${pct(avg(gs.map(g => (Math.min(...g.players.filter((_, i) => !g.winners.includes(i)).map(r => r.left)) <= 2 ? 1 : 0))))}`);
console.log(`\n| お気に入り | コスト | 取られた試合 | 取ったラウンド（平均） | 取った人の勝率 | 取った席（1〜${n}番手の割合） |\n|---|---|---|---|---|---|`);
for (const k of FAVS) {
  const got = all.filter(x => k in x.r.permRound);
  console.log(`| ★${TILES[k].name} | ${TILES[k].cost}${TILES[k].calmNeed ? `・理性${TILES[k].calmNeed}` : TILES[k].buyNeed ? `・衝動${TILES[k].buyNeed}` : ''} | ${pct(got.length / gs.length)} | ${avg(got.map(x => x.r.permRound[k]!)).toFixed(1)} | ${got.length ? pct(avg(got.map(x => x.win))) : '—'} | ${Array.from({ length: n }, (_, i) => (got.length ? pct(got.filter(x => x.seat === i).length / got.length) : '—')).join(' / ')} |`);
}
{
  // 一石二鳥を取った人が，取ってから1手番あたり何回使ったか（種類ごと）
  const got = all.filter(x => 'BOTH' in x.r.permRound);
  const turns = got.reduce((a, x) => a + Math.max(1, x.r.turns - x.r.permRound.BOTH! + 1), 0);
  const uses = MARKET_TILES.map(k => [k, got.reduce((a, x) => a + (x.r.boths[k] ?? 0), 0)] as const).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
  if (got.length) console.log(`\n一石二鳥を取った人が使った回数（取ってからの1手番あたり）：計 ${(uses.reduce((a, x) => a + x[1], 0) / turns).toFixed(2)} 回（${uses.map(([k, c]) => `${TILES[k as Kind].name} ${(c / turns).toFixed(2)}`).join('・')}）`);
}
console.log(`\nふつうのタイルを買った人：${MARKET_TILES.map(k => `${TILES[k as Kind].name} ${pct(avg(all.map(x => ((x.r.bought[k] ?? 0) > 0 ? 1 : 0))))}`).join('・')}`);
pool.close();
process.exit(0);
