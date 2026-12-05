// v0.9（試作）：簡単なボット同士で通しの対戦を回し，長さと詰みを数える．npx tsx training/v09-sim.ts 300
import { applyAction, newGame, ownedTiles } from '../src/v09/engine';
import { chooseAction } from '../src/v09/bot';
import { Kind, STARTING_BAG, TILES } from '../src/v09/tiles';

const N = +(process.argv[2] ?? 300);
// 数字を変えて比べる：TWEAK='{"HES":{"weight":1},"DANSHARI":{"backN":2},"HES_COUNT":2}' PLAYERS=2,4
const tweak = JSON.parse(process.env.TWEAK ?? '{}') as Record<string, Record<string, number> | number>;
for (const [k, o] of Object.entries(tweak)) {
  if (k === 'HES_COUNT') STARTING_BAG.find(x => x[0] === 'HES')![1] = o as number;
  else { const { backN, ...rest } = o as Record<string, number>; Object.assign(TILES[k as Kind], rest); if (backN !== undefined) TILES[k as Kind].back!.n = backN; }
}
const PLAYERS = (process.env.PLAYERS ?? '2,4,6').split(',').map(Number);
if (process.env.TWEAK) console.log(`変更：${process.env.TWEAK}`);
for (const n of PLAYERS) {
  let rounds = 0, draws = 0, favWin = 0, wins = 0, loserLeft = 0, losers = 0, hesGoneRound = 0, hesGoneN = 0, afterHes = 0;
  const bought = new Map<Kind, number>();
  const seatWin = Array(n).fill(0);
  for (let g = 0; g < N; g++) {
    const s = newGame(Array.from({ length: n }, (_, i) => ({ name: `B${i}`, isBot: true })), 1000 + g * 7 + n);
    const hesDone: (number | null)[] = Array(n).fill(null);
    const before = s.players.map(() => 0);
    let guard = 0;
    while (s.phase === 'play' && guard++ < 100000) {
      const seat = s.current;
      applyAction(s, seat, chooseAction(s));
      s.players.forEach((p, i) => { if (hesDone[i] === null && !ownedTiles(p).some(c => c.kind === 'HES')) hesDone[i] = s.round; });
      void before;
    }
    rounds += s.round;
    if (!s.winners.length) draws++;
    for (const w of s.winners) { wins++; seatWin[w]++; if (s.players[w].perms.length) favWin++; if (hesDone[w] !== null) { hesGoneRound += hesDone[w]!; hesGoneN++; afterHes += s.round - hesDone[w]!; } }
    s.players.forEach((p, i) => { if (!s.winners.includes(i)) { losers++; loserLeft += ownedTiles(p).length; } });
    for (const p of s.players) for (const c of [...ownedTiles(p), ...p.gone]) if (TILES[c.kind].cost !== null) bought.set(c.kind, (bought.get(c.kind) ?? 0) + 1);
  }
  const per = (k: Kind) => ((bought.get(k) ?? 0) / (N * n)).toFixed(2);
  console.log(`${n}人 ${N}試合：平均 ${(rounds / N).toFixed(1)} ラウンド，引分（60ラウンドで終わらず） ${(100 * draws / N).toFixed(0)}%，お気に入りを持つ勝者 ${(100 * favWin / Math.max(1, wins)).toFixed(0)}%，敗者の残り ${(loserLeft / Math.max(1, losers)).toFixed(1)}枚`);
  console.log(`  勝者が最後のためらいを手放したラウンド 平均 ${(hesGoneRound / Math.max(1, hesGoneN)).toFixed(1)}，そこから終了まで ${(afterHes / Math.max(1, hesGoneN)).toFixed(1)} ラウンド／席ごとの勝ち ${seatWin.join(' / ')}`);
  console.log(`  1人あたりの取得：${[...bought.keys()].sort().map(k => `${TILES[k].name} ${per(k)}`).join('・')}`);
}
