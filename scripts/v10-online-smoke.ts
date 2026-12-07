// v0.10案（宣言版・試作）のオンライン対戦の通し確認：npx tsx scripts/v10-online-smoke.ts [http://localhost:8799] [walls]
//   2つ目に walls と書くと，壁ありで始める
// 2人（中身はボットの判断）＋ボット1人で部屋を作り，最後まで遊ぶ
import { chooseAction } from '../src/v10/bot';
import { roomPath, type ServerMsg } from '../src/v10/protocol';
import type { State } from '../src/v10/engine';

const base = (process.argv[2] ?? 'http://localhost:8799').replace(/^http/, 'ws');
const code = 'T' + Math.random().toString(36).slice(2, 7).toUpperCase();
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function client(name: string, token: string) {
  const ws = new WebSocket(`${base}${roomPath(code)}`);
  const c = { ws, last: null as Extract<ServerMsg, { t: 'room' }> | null, errors: [] as string[], hidden: true };
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', name, token }));
  ws.onmessage = e => {
    const m = JSON.parse(String(e.data)) as ServerMsg;
    if (m.t === 'error') c.errors.push(m.message); else {
      c.last = m;
      if (m.state && (m.state.rng !== 0 || m.state.players.some(p => p.bag.some(x => x.id !== 0)))) c.hidden = false;
    }
  };
  return c;
}
const key = (s: State) => `${s.log.length}|${s.turn}|${s.current}|${s.players[s.current].placed.length}|${s.players[s.current].aside.length}|${s.players[s.current].hand.length}|${s.players[s.current].side}`;

const a = client('A', 'tok-a-' + code);
await sleep(700);
const b = client('B', 'tok-b-' + code);
await sleep(700);
a.ws.send(JSON.stringify({ t: 'addBot' }));
await sleep(300);
b.ws.send(JSON.stringify({ t: 'start' })); // ホストでないので拒否される
await sleep(300);
const walls = process.argv[3] === 'walls';
a.ws.send(JSON.stringify({ t: 'start', rules: { regroup: true, walls } }));
await sleep(600);
console.log('席', a.last?.room.seats.map(x => x.name), 'B の拒否', b.errors, '仕切り直し', a.last?.state?.rules.regroup, '壁', a.last?.state?.rules.walls);
let moves = 0;
for (let i = 0; i < 8000; i++) {
  const st: State | null = a.last?.state ?? null;
  if (!st || st.phase === 'over') break;
  const who = [a, b].find(c => c.last?.room.you === st.current);
  if (who && who.last?.state && who.last.state.current === st.current) {
    // 自分の手番：見えている状態（袋は種類順）でボットの判断を借りる
    const before = key(st);
    who.ws.send(JSON.stringify({ t: 'action', action: chooseAction(structuredClone(st)) }));
    moves++;
    for (let k = 0; k < 100; k++) { await sleep(20); const n = a.last!.state!; if (key(n) !== before || n.phase === 'over') break; }
  } else await sleep(100);
}
const st = a.last!.state!;
console.log('終了', st.phase, 'ラウンド', st.round, '勝者', st.winners.map(i => st.players[i].name), '人の操作', moves);
console.log('壁のタイル', st.players.map(p => p.walls.length).join('/'), 'パスの回数', st.log.filter(l => l.includes('パスして')).length);
console.log('宣言したラウンド', st.players.map(p => `${p.name}:${p.declaredRound ?? '—'}${p.perms.length ? `(${p.perms.join(',')})` : ''}`).join(' '), '残り', st.players.map(p => p.bag.length + p.discard.length).join('/'));
const errs = [...a.errors, ...b.errors].filter(x => !x.includes('ホスト'));
console.log('袋の順番と乱数は隠れている', a.hidden && b.hidden, 'エラー', errs);
a.ws.close(); b.ws.close();
process.exit(st.phase === 'over' && a.hidden && b.hidden && !errs.length ? 0 : 1);
