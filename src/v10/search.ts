// v0.10案（宣言版・試作）の先読みボット：数枚先まで読み，その先は「そこで止めた場合」で見積もる
//   引く：袋の中身の種類ごとに「引いたらどうなるか」を全部試し，枚数の比で平均する（plies でさらに先まで）
//   読みの先端：そこで止めて，取得・排除をした場合の評価（盤は進むほど良くなるので，読みの先は「止める」で十分近い）
//   止める：取得・排除の組を，手番の終わりの持ち物が一番良くなるように選ぶ
//   宣言：手番の初めに「宣言して捨欲の面でこの手番を打つ」と「宣言せずに買う」を，同じ先読みで比べる．★は評価の良い順に試す
//   面・向き・手放す：選べる手をそれぞれ試して一番良いもの
//   壁（rules.walls）：止まって初期タイルを捨てると，そのマスが壁になる．評価に「届きやすさ」（value.ts）を入れて，
//     「初期タイルも捨てて壁を作る」と「壁を作らずに済ませる」を比べる．手番の初めには「パスして壁を1枚取り除く」も比べる

import { Action, Player, State, Tile, applyAction, backUsable, canDraw, canPass, drawKind, favChoices, hereFx, isInitial, mustDraw, openDirs, ownedTiles, removable, wallCells, wallSpot } from './engine';
import { Dir, Kind, MARKET_TILES, TILES } from './tiles';
import { Evaluator, KI, counts, wallFactor, wallKeyOf } from './value';

export interface SearchOpts {
  ev: Evaluator;
  rand?: () => number;
  /** 取得しない種類（強さの検査用） */
  ban?: readonly Kind[];
  /** 袋から引く効果（冷静・寄り道の裏，宣言したときのとっておき）を試す回数 */
  samples?: number;
  /** 「引く」をさらに何枚ぶん先まで読むか（0 = 1枚先まで．増やすほど強いが遅い） */
  plies?: number;
  /** 1回の判断で調べる場面の数の上限（超えたら，その先は深く読まない） */
  budget?: number;
  /** 打ち方の検査用：このラウンドより前には宣言しない／このラウンド以降は必ず宣言する／選べるならこの★を選ぶ */
  declareMin?: number;
  declareForce?: number;
  favPrefer?: Kind;
}
let nodes = 0;

/** 手番の人だけを写した軽い複製．先読みでは取得・排除を実際には行わないので，市場は共有する */
function fork(s: State, seat: number): State {
  const p = s.players[seat];
  const q: Player = { ...p, bag: p.bag.slice(), discard: p.discard.slice(), placed: p.placed.slice(), aside: p.aside.slice(), hand: p.hand.slice(), perms: p.perms.slice(), gone: [], walls: p.walls.slice(), wallDebt: p.wallDebt.slice() };
  const players = s.players.slice();
  players[seat] = q;
  return { ...s, players, favLeft: { ...s.favLeft }, log: [] };
}

/** 壁：いまの壁での届きやすさ（壁のルールでなければ 1）．withSpot：いま止まったマスにも壁を置いた場合 */
function reachOf(s: State, p: Player, withSpot = false): number {
  if (!s.rules.walls || (!p.walls.length && !withSpot)) return 1;
  return wallFactor(wallKeyOf(p.walls, withSpot ? wallSpot(p) : undefined));
}

/** 手番の終わりの持ち物の評価：捨欲の面なら purge，物欲の面なら want（買い足してから宣言する見込み） */
function endValue(s: State, p: Player, own: number[], stock: Partial<Record<Kind, number>>, ev: Evaluator): number {
  return p.side === 'purge' ? ev.purge(own, p.perms, reachOf(s, p, p.wallDebt.length > 0)) : ev.want(own, favChoices(s), stock);
}

/** 止まったマスで何を取得・排除するか：手番の終わりの持ち物の評価が一番良くなるように，1枚ずつ足していく */
export function resolveBest(s: State, seat: number, o: SearchOpts): { action: Action; value: number } {
  const p = s.players[seat], ev = o.ev;
  const fx = hereFx(p);
  const own = counts(ownedTiles(p));
  const buy: Kind[] = [];
  const removed: Tile[] = [];
  let value: number;
  if (fx.kind === 'buy') {
    const favs = favChoices(s);
    const stock: Partial<Record<Kind, number>> = { ...s.market };
    let left = fx.amount, best = ev.purgeBest(own, favs);
    while (buy.length < fx.count) {
      let bk: Kind | null = null, bv = best - 1e-6;
      for (const k of MARKET_TILES) {
        if ((stock[k] ?? 0) < 1 || TILES[k].cost! > left || o.ban?.includes(k)) continue;
        own[KI[k]]++;
        const v = ev.purgeBest(own, favs);
        own[KI[k]]--;
        if (v < bv) { bv = v; bk = k; }
      }
      if (!bk) break;
      buy.push(bk);
      own[KI[bk]]++;
      stock[bk]!--;
      left -= TILES[bk].cost!;
      best = bv;
    }
    value = ev.want(own, favs, stock);
  } else {
    const pool = removable(p);
    /** 重さと枚数に収まるように，評価が一番良くなる1枚ずつ足していく．reach：届きやすさ．noInitial：初期タイルは捨てない（壁を作らない） */
    const greedy = (reach: number, noInitial: boolean): { picked: Tile[]; value: number } => {
      const o2 = own.slice(), picked: Tile[] = [];
      let left = fx.amount, best = ev.purge(o2, p.perms, reach);
      while (picked.length < fx.count) {
        let bc: Tile | null = null, bv = best - 1e-6;
        const tried = new Set<Kind>();
        for (const c of pool) {
          if (tried.has(c.kind) || picked.includes(c) || TILES[c.kind].weight > left || (noInitial && isInitial(c.kind))) continue;
          tried.add(c.kind);
          o2[KI[c.kind]]--;
          const v = ev.purge(o2, p.perms, reach);
          o2[KI[c.kind]]++;
          if (v < bv) { bv = v; bc = c; }
        }
        if (!bc) break;
        const c: Tile = bc;
        picked.push(c);
        o2[KI[c.kind]]--;
        left -= TILES[c.kind].weight;
        best = bv;
      }
      return { picked, value: best };
    };
    let pick: { picked: Tile[]; value: number };
    if (!s.rules.walls) pick = greedy(1, false);
    else if (p.wallDebt.length) pick = greedy(reachOf(s, p, true), false); // 手放すで初期タイルを捨てたので，止まったマスはどのみち壁になる
    else {
      // 壁を作らずに済ませる（初期タイルは捨てない）か，初期タイルも捨てて止まったマスを壁にするか
      const now = reachOf(s, p), keep = greedy(now, true), wall = greedy(reachOf(s, p, true), false);
      if (!wall.picked.some(c => isInitial(c.kind))) wall.value = ev.purge(counts(ownedTiles(p).filter(c => !wall.picked.includes(c))), p.perms, now);
      pick = wall.value < keep.value - 1e-9 ? wall : keep;
    }
    removed.push(...pick.picked);
    value = pick.value;
  }
  // 何も得られなかった手番のあとは仕切り直し（次の手番に手札 +1）
  if (s.rules.regroup && !p.gained && !buy.length && !removed.length && value > 0) value -= ev.regroup;
  return { action: { type: 'resolve', buy, remove: removed.map(c => c.id) }, value };
}

const distinct = (ts: readonly Tile[]) => [...new Map(ts.map(c => [c.kind, c])).values()];

/** その場面で選べる手（同じ種類のタイルは1つにまとめる） */
export function candidates(s: State, o: Partial<SearchOpts> = {}): Action[] {
  const p = s.players[s.current];
  switch (s.turn) {
    case 'face': {
      const k = p.pending!.kind, d = TILES[k];
      const open = openDirs(p, k);
      const dirs: (Dir | null)[] = open.length ? open : [null];
      const usable = backUsable(p, k);
      return [...dirs.map(dir => ({ type: 'face', side: 'front', dir }) as Action), ...(usable ? [{ type: 'face', side: 'back' } as Action] : []),
        ...(usable && d.back && p.perms.includes('BOTH') ? dirs.map(dir => ({ type: 'face', side: 'both', dir }) as Action) : [])];
    }
    case 'letgo': return [{ type: 'letgo', id: null }, ...distinct(p.discard).map(c => ({ type: 'letgo', id: c.id }) as Action)];
    case 'move': {
      const out: Action[] = [];
      if (p.canDeclare && !(o.declareMin && s.round < o.declareMin)) {
        let favs: (Kind | null)[] = favChoices(s);
        if (o.favPrefer && favs.includes(o.favPrefer)) favs = [o.favPrefer];
        else if (favs.length > 2 && o.ev) {
          // 評価の良い順に2つだけ試す
          const own = counts(ownedTiles(p)), ev = o.ev;
          favs = [...favs].sort((a, b) => ev.purge(own, [a!]) - ev.purge(own, [b!])).slice(0, 2);
        }
        if (!favs.length) favs = [null];
        const dec = favs.map(fav => ({ type: 'declare', fav }) as Action);
        if (o.declareForce && s.round >= o.declareForce) return dec;
        out.push(...dec);
      }
      if (canDraw(p)) out.push({ type: 'draw' });
      if (!mustDraw(p)) out.push({ type: 'stop' });
      out.push(...distinct(p.hand).map(c => ({ type: 'play', id: c.id }) as Action));
      // 壁：手番をパスして，壁を1枚取り除く（マスごとに1つ）
      if (canPass(s, p)) out.push(...wallCells(p).map(w => ({ type: 'pass', x: w.pos.x, y: w.pos.y }) as Action));
      return out;
    }
    case 'resolve': return [];
  }
}

/** その場面の価値：この手番を含めて，あと何手番で終わる見込みか */
function stateValue(s: State, seat: number, o: SearchOpts, depth: number, plies: number): number {
  const p = s.players[seat];
  if (s.turn === 'resolve') return 1 + resolveBest(s, seat, o).value;
  if (s.turn === 'move' && (plies <= 0 || ++nodes > (o.budget ?? 1500))) {
    // 読みの先端：ここで止めた場合．まだ1枚も引いていなければ止められないので，何もせずに手番を終えた場合で見積もる
    if (!mustDraw(p)) return 1 + resolveBest(s, seat, o).value;
    return 1 + endValue(s, p, counts(ownedTiles(p)), s.market, o.ev);
  }
  let best = Infinity;
  for (const a of candidates(s, o)) {
    if (a.type === 'declare' || a.type === 'pass') continue; // 宣言とパスは手番の初めの判断（chooseSearch）でだけ比べる
    best = Math.min(best, actionValue(s, seat, a, o, depth, a.type === 'draw' ? plies - 1 : plies));
  }
  return best;
}

/** その手を選んだときの価値 */
function actionValue(s: State, seat: number, a: Action, o: SearchOpts, depth: number, plies: number): number {
  const p = s.players[seat];
  if (a.type === 'stop') return 1 + resolveBest(s, seat, o).value;
  if (a.type === 'pass') {
    // そのマスが空くまでパスを続けた場合（重なっていれば枚数ぶんの手番）
    const n = p.walls.filter(w => w.pos.x === a.x && w.pos.y === a.y).length;
    return n + o.ev.purge(counts(ownedTiles(p)), p.perms, wallFactor(wallKeyOf(p.walls, undefined, a)));
  }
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
  // 袋から無作為に引く手（冷静・寄り道の裏，とっておきを選ぶ宣言）は，何回か試して平均する
  const chance = (a.type === 'face' && a.side !== 'front' && TILES[p.pending!.kind].back?.type === 'draw') || (a.type === 'declare' && a.fav === 'KEEP');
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
  const cands = candidates(s, o);
  if (cands.length === 1) return cands[0];
  let best = cands[0], bestV = Infinity;
  nodes = 0;
  for (const a of cands) {
    const v = actionValue(s, seat, a, o, 0, o.plies ?? 0);
    if (v < bestV) { bestV = v; best = a; }
  }
  return best;
}
