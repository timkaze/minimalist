// v0.9（試作）の先読みボット：1手だけ先を読み，その先は評価関数（value.ts）に任せる
//   引く：袋の中身の種類ごとに「引いたらどうなるか」を全部試し，枚数の比で平均する（plies でさらに先まで）
//   読みの先端：そこで止めた場合と，引き続けた場合の見込み（評価関数の mid）の良いほう
//   止める：取得・排除の組を，手番の終わりの持ち物が一番良くなるように選ぶ
//   面・向き・見比べる・手放す・掘り出し物：選べる手をそれぞれ試して一番良いもの
//   ボットは「並びを流す」をしない

import { Action, KEEP_MAX, Player, State, Tile, applyAction, canBuyAt, canDraw, canDropAt, discardLimit, drawKind, freeDiscards, hereFx, mustDraw, removeLoad } from './engine';
import { Kind, MARKET_TILES, TILES } from './tiles';
import { Evaluator, KI, zonesAfter } from './value';

export interface SearchOpts {
  ev: Evaluator;
  /** この確率で，選べる手から無作為に選ぶ（学習のデータ作り用） */
  eps?: number;
  rand?: () => number;
  /** 取得しない種類（強さの検査用） */
  ban?: readonly Kind[];
  /** 袋から引く効果（見比べる・寄り道・冷静の裏）を試す回数 */
  samples?: number;
  /** 「引く」をさらに何枚ぶん先まで読むか（0 = 1枚先まで．増やすほど強いが遅い） */
  plies?: number;
  /** 1回の判断で調べる場面の数の上限（超えたら，その先は深く読まない．手札が多いと候補が増えすぎるため） */
  budget?: number;
}
let nodes = 0;

/** 手番の人だけを写した軽い複製．先読みでは取得・排除を実際には行わないので，市場やお気に入りの並びは共有する */
function fork(s: State, seat: number): State {
  const p = s.players[seat];
  const q: Player = { ...p, bag: p.bag.slice(), discard: p.discard.slice(), placed: p.placed.slice(), aside: p.aside.slice(), hand: p.hand.slice(), reveal: p.reveal.slice(), gone: [] };
  const players = s.players.slice();
  players[seat] = q;
  return { ...s, players, log: [] };
}

/** とっておき：持ち越す手札．上限までの組を全部比べ，手番の終わりの持ち物の評価が一番良いもの */
function chooseKeep(p: Player, ev: Evaluator): Set<number> {
  const none = new Set<number>();
  if (!p.perms.includes('KEEP')) return none;
  const hand = distinct(p.hand.filter(c => !c.fresh));
  if (!hand.length) return none;
  const options: Tile[][] = [[]];
  for (let i = 0; i < hand.length; i++) {
    options.push([hand[i]]);
    if (KEEP_MAX >= 2) {
      const twin = p.hand.find(c => !c.fresh && c.kind === hand[i].kind && c.id !== hand[i].id);
      if (twin) options.push([hand[i], twin]);
      for (let j = i + 1; j < hand.length; j++) options.push([hand[i], hand[j]]);
    }
  }
  // 評価が同じなら，ためらい以外をなるべく多く持ち越す（式に手札の項が無いと，どれも同じ評価になるため）
  let best = none, bestV = Infinity;
  for (const o of options) {
    const keep = new Set(o.map(c => c.id));
    const v = ev.end(zonesAfter(p, [], none, keep)) - 1e-6 * o.filter(c => c.kind !== 'HES').length;
    if (v < bestV - 1e-9) { bestV = v; best = keep; }
  }
  return best;
}

/** 止まったマスで何を取得・排除するか：手番の終わりの持ち物の評価が一番良くなるように，1枚ずつ足していく */
export function resolveBest(s: State, seat: number, o: SearchOpts): { action: Action; value: number } {
  const p = s.players[seat], ev = o.ev;
  const fx = hereFx(p);
  const keep = chooseKeep(p, ev);
  const none = new Set<number>();
  const buy: Kind[] = [];
  const removed: Tile[] = [];
  const z = zonesAfter(p, buy, none, keep);
  let best = ev.end(z);
  if (fx.kind === 'buy') {
    let left = fx.amount - p.flushSpent;
    const stock: Partial<Record<Kind, number>> = { ...s.market };
    const quick = p.perms.includes('QUICK');
    for (;;) {
      let bk: Kind | null = null, bv = best - 1e-6;
      for (const k of MARKET_TILES) {
        if ((stock[k] ?? 0) < 1 || TILES[k].cost! > left || o.ban?.includes(k)) continue;
        const arr = quick ? z.hand : z.bag;
        arr[KI[k]]++;
        const v = ev.end(z);
        arr[KI[k]]--;
        if (v < bv) { bv = v; bk = k; }
      }
      for (const k of s.favShown) {
        if (p.perms.includes(k) || buy.includes(k) || TILES[k].cost! > left || !canBuyAt(k, p.pos.x) || o.ban?.includes(k)) continue;
        const v = ev.end(zonesAfter(p, [...buy, k], none, keep));
        if (v < bv) { bv = v; bk = k; }
      }
      if (!bk) break;
      buy.push(bk);
      left -= TILES[bk].cost!;
      best = bv;
      if (TILES[bk].perm) Object.assign(z, zonesAfter(p, buy, none, keep));
      else { (quick ? z.hand : z.bag)[KI[bk]]++; stock[bk]!--; }
    }
  } else if (fx.kind === 'remove') {
    const free = freeDiscards(p, fx), dlim = discardLimit(p, fx);
    const pickedBoard: Tile[] = [], pickedDisc: Tile[] = [];
    const board = p.placed.filter(c => canDropAt(c.kind, p.pos.x));
    const disc = dlim > 0 ? p.discard.filter(c => canDropAt(c.kind, p.pos.x)) : [];
    for (;;) {
      let bc: Tile | null = null, fromDisc = false, bv = best - 1e-6;
      const tried = new Set<string>();
      const consider = (c: Tile, d: boolean) => {
        const key = (d ? 'd' : 'b') + c.kind;
        if (tried.has(key) || removed.includes(c)) return;
        if (d ? pickedDisc.length >= dlim || removeLoad(pickedBoard, [...pickedDisc, c], free) > fx.amount : removeLoad([...pickedBoard, c], pickedDisc, free) > fx.amount) return;
        tried.add(key);
        z.disc[KI[c.kind]]--;
        const v = ev.end(z);
        z.disc[KI[c.kind]]++;
        if (v < bv) { bv = v; bc = c; fromDisc = d; }
      };
      for (const c of board) consider(c, false);
      for (const c of disc) consider(c, true);
      if (!bc) break;
      const c: Tile = bc;
      removed.push(c);
      (fromDisc ? pickedDisc : pickedBoard).push(c);
      z.disc[KI[c.kind]]--;
      best = bv;
    }
  }
  return { action: { type: 'resolve', buy, remove: removed.map(c => c.id), keep: [...keep] }, value: best };
}

const distinct = (ts: readonly Tile[]) => [...new Map(ts.map(c => [c.kind, c])).values()];

/** その場面で選べる手（同じ種類のタイルは1つにまとめる） */
export function candidates(s: State): Action[] {
  const p = s.players[s.current];
  switch (s.turn) {
    case 'dig': return [{ type: 'dig', id: null }, ...distinct(p.discard).map(c => ({ type: 'dig', id: c.id }) as Action)];
    case 'face': return [...TILES[p.pending!.kind].dirs.map(dir => ({ type: 'face', side: 'front', dir }) as Action), ...(TILES[p.pending!.kind].back ? [{ type: 'face', side: 'back' } as Action] : [])];
    case 'compare': return distinct(p.reveal).map(c => ({ type: 'pick', id: c.id }) as Action);
    case 'letgo': return [{ type: 'letgo', id: null }, ...distinct(p.discard.filter(c => canDropAt(c.kind, p.pos.x))).map(c => ({ type: 'letgo', id: c.id }) as Action)];
    case 'move': return [...(canDraw(p) ? [{ type: 'draw' } as Action] : []), ...(mustDraw(p) ? [] : [{ type: 'stop' } as Action]), ...distinct(p.hand).map(c => ({ type: 'play', id: c.id }) as Action)];
    case 'resolve': return [];
  }
}

const CHANCE_BACK = new Set(['compare', 'detour', 'draw1']);

/** その場面の価値：この手番を含めて，あと何手番で終わる見込みか */
function stateValue(s: State, seat: number, o: SearchOpts, depth: number, plies = o.plies ?? 0): number {
  const p = s.players[seat];
  if (s.turn === 'resolve') return 1 + resolveBest(s, seat, o).value;
  if (s.turn === 'move' && (plies <= 0 || ++nodes > (o.budget ?? 1500))) {
    const m = o.ev.mid(p);
    return mustDraw(p) ? m : Math.min(m, 1 + resolveBest(s, seat, o).value);
  }
  // 引くか止めるかを選ぶ場面をさらに読むときは，「引く」1回ごとに残りの深さを1つ減らす
  let best = Infinity;
  for (const a of candidates(s)) best = Math.min(best, actionValue(s, seat, a, o, depth, a.type === 'draw' ? plies - 1 : plies));
  return best;
}

/** その手を選んだときの価値 */
function actionValue(s: State, seat: number, a: Action, o: SearchOpts, depth: number, plies = o.plies ?? 0): number {
  const p = s.players[seat];
  if (a.type === 'stop') return 1 + resolveBest(s, seat, o).value;
  if (a.type === 'draw') {
    const pool = p.bag.length ? p.bag : p.discard;
    const n = new Map<Kind, number>();
    for (const c of pool) n.set(c.kind, (n.get(c.kind) ?? 0) + 1);
    let v = 0;
    for (const [k, c] of n) {
      const t = fork(s, seat);
      drawKind(t, seat, k);
      v += (c / pool.length) * stateValue(t, seat, o, depth + 1, plies);
    }
    return v;
  }
  const chance = a.type === 'face' && a.side === 'back' && CHANCE_BACK.has(TILES[p.pending!.kind].back!.type);
  const n = chance ? (depth >= 2 ? 1 : o.samples ?? 3) : 1;
  const rand = o.rand ?? Math.random;
  let v = 0;
  for (let i = 0; i < n; i++) {
    const t = fork(s, seat);
    if (chance) t.rng = (rand() * 2 ** 32) | 0;
    applyAction(t, seat, a);
    v += stateValue(t, seat, o, depth + 1, plies);
  }
  return v / n;
}

/** ボットの次の手 */
export function chooseSearch(s: State, o: SearchOpts): Action {
  const seat = s.current;
  if (s.turn === 'resolve') return resolveBest(s, seat, o).action;
  const cands = candidates(s);
  if (cands.length === 1) return cands[0];
  const rand = o.rand ?? Math.random;
  if (o.eps && rand() < o.eps) return cands[Math.floor(rand() * cands.length)];
  let best = cands[0], bestV = Infinity;
  nodes = 0;
  for (const a of cands) {
    const v = actionValue(s, seat, a, o, 0);
    if (v < bestV) { bestV = v; best = a; }
  }
  return best;
}
