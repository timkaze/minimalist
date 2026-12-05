// v0.9（試作）のボット．触って確かめるための相手で，学習はしていない
//   手番の中の判断（引く・止める・表か裏か など）は，候補ごとに「手番の残りを何通りか試し打ち」して，手番の終わりの持ち物が一番良くなる手を選ぶ
//   持ち物の良さ（valueOf）：初期のタイル（ためらい・ガラクタ・欲しい）が残るほど悪い．それらが残っているうちは道具に価値がある．
//   枚数が多いほど悪い．↓へ行けるタイルが1枚も無いと捨てに行けないので大きく悪い

import { Action, KEEP_MAX, Player, State, Tile, applyAction, asideCount, canBuyAt, canDraw, canDropAt, condFree, discardLimit, hereFx, mustDraw, ownedTiles, printedFx, removeLoad, samePos } from './engine';
import { Kind, MARKET_TILES, TILES } from './tiles';

export const BOT_LABELS: Record<string, string> = { easy: 'ボット' };
export const DEFAULT_BOT = 'easy';

const HARD_COST: Partial<Record<Kind, number>> = { HES: 4.5, JUNK: 3.5, WANT: 3.5, MEMO: 2.5, DOUBT: 1.2 };
const TOOL: Partial<Record<Kind, number>> = { LETGO: 3.2, DANSHARI: 2.2, CALM: 2.0, RESOLVE: 1.6, DETOUR: 1.6, FREE: 1.6, DOWN: 1.4, BREATH: 1.3, COMPARE: 1.3, DRAG: 1.2, TREAT: 0.5, STRETCH: 0.5 };
const FAV_VALUE: Partial<Record<Kind, number>> = { BAG: 3, DIG: 2.5, KEEP: 1.5, HOME: 1.5, QUICK: 1 };
const hasDown = (k: Kind) => TILES[k].dirs.includes('D');
const isHard = (k: Kind) => k === 'HES' || k === 'JUNK' || k === 'WANT';

/** 持ち物の良さ（大きいほど良い．0枚なら勝ち） */
export function valueOf(kinds: Kind[], perms: Kind[]): number {
  const n = kinds.length;
  if (!n) return 50;
  const scale = Math.min(1, kinds.filter(isHard).length / 2);
  let v = -0.08 * n * n;
  const seen = new Map<Kind, number>();
  for (const k of kinds) {
    v -= HARD_COST[k] ?? 0;
    const c = seen.get(k) ?? 0;
    seen.set(k, c + 1);
    const u = TOOL[k];
    if (u) v += scale * u * (c === 0 ? 1 : k === 'DOWN' && c === 1 ? 0.8 : 0.35);
  }
  if (!kinds.some(hasDown)) v -= 4;
  for (const k of perms) v += scale * (FAV_VALUE[k] ?? 0);
  return v;
}
const kindsOf = (p: Player) => ownedTiles(p).map(c => c.kind);
const without = (kinds: Kind[], k: Kind) => { const i = kinds.indexOf(k); return i < 0 ? kinds : [...kinds.slice(0, i), ...kinds.slice(i + 1)]; };

/** 額のマスで取得する組：良さが一番上がるものから順に */
function bestBuy(s: State, p: Player): Kind[] {
  const fx = hereFx(p);
  if (fx.kind !== 'buy') return [];
  let left = fx.amount - p.flushSpent;
  let kinds = kindsOf(p), perms = [...p.perms];
  const stock: Partial<Record<Kind, number>> = { ...s.market };
  const out: Kind[] = [];
  for (;;) {
    const base = valueOf(kinds, perms);
    let best: Kind | null = null, bestD = 0.05;
    for (const k of MARKET_TILES) {
      if ((stock[k] ?? 0) < 1 || (TILES[k].cost ?? 99) > left) continue;
      const d = valueOf([...kinds, k], perms) - base;
      if (d > bestD) { bestD = d; best = k; }
    }
    for (const k of s.favShown) {
      if (perms.includes(k) || (TILES[k].cost ?? 99) > left || !canBuyAt(k, p.pos.x)) continue;
      const d = valueOf(kinds, [...perms, k]) - base;
      if (d > bestD) { bestD = d; best = k; }
    }
    if (!best) return out;
    out.push(best);
    left -= TILES[best].cost!;
    if (TILES[best].perm) perms.push(best); else { kinds = [...kinds, best]; stock[best]!--; }
  }
}

/** 量のマスで排除する組：良さが一番上がるものから順に（重さの合計が量を超えない範囲で） */
function bestRemove(p: Player): number[] {
  const fx = hereFx(p);
  if (fx.kind !== 'remove') return [];
  const free = condFree(p), drags = asideCount(p, 'drag');
  let kinds = kindsOf(p);
  const picked: Tile[] = [];
  const cand = p.placed.filter(c => canDropAt(c.kind, p.pos.x, free));
  for (;;) {
    const base = valueOf(kinds, p.perms);
    let best: Tile | null = null, bestD = 0.01;
    for (const c of cand) {
      if (picked.includes(c) || removeLoad([...picked, c], drags) > fx.amount) continue;
      const d = valueOf(without(kinds, c.kind), p.perms) - base;
      if (d > bestD) { bestD = d; best = c; }
    }
    if (!best) break;
    picked.push(best);
    kinds = without(kinds, best.kind);
  }
  const fromDiscard: Tile[] = [];
  const dc = p.discard.filter(c => canDropAt(c.kind, p.pos.x, free));
  for (let i = discardLimit(p, fx); i > 0; i--) {
    const base = valueOf(kinds, p.perms);
    let best: Tile | null = null, bestD = 0.01;
    for (const c of dc) {
      if (fromDiscard.includes(c)) continue;
      const d = valueOf(without(kinds, c.kind), p.perms) - base;
      if (d > bestD) { bestD = d; best = c; }
    }
    if (!best) break;
    fromDiscard.push(best);
    kinds = without(kinds, best.kind);
  }
  return [...picked, ...fromDiscard].map(c => c.id);
}

/** いま止めたら，持ち物の良さがどれだけ上がるか */
function stopGain(s: State, p: Player): number {
  const kinds = kindsOf(p);
  const base = valueOf(kinds, p.perms);
  const fx = hereFx(p);
  if (fx.kind === 'buy') {
    const buy = bestBuy(s, p);
    return valueOf([...kinds, ...buy.filter(k => !TILES[k].perm)], [...p.perms, ...buy.filter(k => TILES[k].perm)]) - base;
  }
  if (fx.kind === 'remove') {
    const ids = new Set(bestRemove(p));
    return valueOf(ownedTiles(p).filter(c => !ids.has(c.id)).map(c => c.kind), p.perms) - base;
  }
  return 0;
}

/** まだ買いたい物があるか（あれば額のマスを，無ければ量のマスを目指す） */
function wantsToBuy(s: State, p: Player): boolean {
  const kinds = kindsOf(p), base = valueOf(kinds, p.perms);
  return MARKET_TILES.some(k => (s.market[k] ?? 0) > 0 && valueOf([...kinds, k], p.perms) - base > 0.3);
}

/** 止まらずに続けるときの，今いる場所の見込み */
function potential(p: Player, buying: boolean): number {
  const fx = printedFx(p.pos);
  const onOwn = p.placed.some(c => samePos(c.pos, p.pos));
  if (buying) return (fx.kind === 'buy' ? 0.3 * Math.min(4, fx.amount) : -0.4) - (onOwn ? 0.5 : 0);
  const hardPlaced = p.placed.some(c => TILES[c.kind].dropNeed);
  return (fx.kind === 'remove' ? 0.6 * fx.amount : 0) + 0.15 * -p.pos.y + (p.pos.x < 0 && hardPlaced ? 0.6 : 0) - (onOwn ? 0.6 : 0);
}

/** 試し打ちの中で使う，その場の判断（先は読まない） */
function quick(s: State): Action {
  const seat = s.current;
  const p = s.players[seat];
  switch (s.turn) {
    case 'dig': {
      const c = [...p.discard].filter(x => TOOL[x.kind]).sort((a, b) => TOOL[b.kind]! - TOOL[a.kind]!)[0];
      return { type: 'dig', id: c?.id ?? null };
    }
    case 'face': {
      const tile = p.pending!, d = TILES[tile.kind];
      const buying = wantsToBuy(s, p);
      let best: Action | null = null, bestV = -Infinity;
      for (const dir of d.dirs) {
        const t = cloneFor(s, seat, s.rng);
        const a: Action = { type: 'face', side: 'front', dir };
        applyAction(t, seat, a);
        const q = t.players[seat];
        const v = t.turn === 'resolve' ? stopGain(t, q) : Math.max(0, stopGain(t, q)) * 0.7 + potential(q, buying);
        if (v > bestV) { bestV = v; best = a; }
      }
      if (d.back) {
        const purge = !buying;
        let bonus = 0;
        switch (d.back.type) {
          case 'hes': bonus = asideCount(p, 'hes') === 0 && [...p.bag, ...p.discard, ...p.hand].some(c => c.kind === 'HES') ? 1.5 : -1; break;
          case 'buy': bonus = purge ? -1 : hereFx(p).kind === 'buy' ? 1 : 0.2; break;
          case 'rem': bonus = purge ? (hereFx(p).kind === 'remove' ? 1.6 : 0.8) : -0.5; break;
          case 'calm': bonus = purge && [...p.placed, ...p.discard].some(c => TILES[c.kind].dropNeed) ? 1 : -0.5; break;
          case 'drag': bonus = purge ? 0.6 : -0.5; break;
          case 'compare': bonus = canDraw(p) ? 0.8 : -1; break;
          case 'detour': bonus = canDraw(p) ? 1 : -1; break;
          case 'letgo': {
            const kinds = kindsOf(p), base = valueOf(kinds, p.perms);
            bonus = Math.max(-1, ...p.discard.filter(c => canDropAt(c.kind, p.pos.x, condFree(p))).map(c => valueOf(without(kinds, c.kind), p.perms) - base));
            break;
          }
        }
        const v = Math.max(0, stopGain(s, p)) * 0.7 + potential(p, buying) + bonus;
        if (v > bestV) { bestV = v; best = { type: 'face', side: 'back' }; }
      }
      return best!;
    }
    case 'compare': {
      const v = (c: Tile) => (c.kind === 'HES' ? -5 : 0) + (TOOL[c.kind] ?? 0) * 0.3 + (hasDown(c.kind) ? 0.5 : 0);
      return { type: 'pick', id: [...p.reveal].sort((a, b) => v(b) - v(a))[0].id };
    }
    case 'letgo': {
      const kinds = kindsOf(p), base = valueOf(kinds, p.perms);
      const c = p.discard.filter(x => canDropAt(x.kind, p.pos.x, condFree(p)))
        .map(x => ({ x, d: valueOf(without(kinds, x.kind), p.perms) - base })).filter(o => o.d > 0.01).sort((a, b) => b.d - a.d)[0];
      return { type: 'letgo', id: c?.x.id ?? null };
    }
    case 'resolve': {
      const keep = p.perms.includes('KEEP') ? p.hand.filter(c => !c.fresh).sort((a, b) => (a.kind === 'HES' ? 1 : 0) - (b.kind === 'HES' ? 1 : 0)).slice(0, KEEP_MAX).map(c => c.id) : [];
      return { type: 'resolve', buy: bestBuy(s, p), remove: bestRemove(p), keep };
    }
    case 'move': {
      const cur = stopGain(s, p);
      if (cur < 1.5) {
        const c = p.hand.find(x => x.kind !== 'HES');
        if (c) return { type: 'play', id: c.id };
      }
      if (mustDraw(p)) return { type: 'draw' };
      if (!canDraw(p) || cur >= 2.5) return { type: 'stop' };
      const pool = p.bag.length ? p.bag : p.discard;
      const pHes = pool.filter(c => c.kind === 'HES').length / pool.length;
      if (cur > 0.3 && asideCount(p, 'hes') === 0 && pHes >= 0.34) return { type: 'stop' };
      if (p.placed.length + p.aside.length >= 10) return { type: 'stop' };
      return { type: 'draw' };
    }
  }
}

/** 手番の人だけを写した軽い複製（試し打ち用）．乱数の種を変えれば，袋から引く順番が変わる */
function cloneFor(s: State, seat: number, rng: number): State {
  return { ...s, players: s.players.map((q, i) => (i === seat ? structuredClone(q) : q)), market: { ...s.market }, favShown: [...s.favShown], favQueue: [...s.favQueue], winners: [], log: [], rng };
}

/** その場面で選べる手（同じ種類のタイルは1つにまとめる） */
function candidates(s: State): Action[] {
  const p = s.players[s.current];
  const distinct = (ts: Tile[]) => [...new Map(ts.map(c => [c.kind, c])).values()];
  switch (s.turn) {
    case 'dig': return [{ type: 'dig', id: null }, ...distinct(p.discard).map(c => ({ type: 'dig', id: c.id }) as Action)];
    case 'face': return [...TILES[p.pending!.kind].dirs.map(dir => ({ type: 'face', side: 'front', dir }) as Action), ...(TILES[p.pending!.kind].back ? [{ type: 'face', side: 'back' } as Action] : [])];
    case 'compare': return distinct(p.reveal).map(c => ({ type: 'pick', id: c.id }) as Action);
    case 'letgo': return [{ type: 'letgo', id: null }, ...distinct(p.discard.filter(c => canDropAt(c.kind, p.pos.x, condFree(p)))).map(c => ({ type: 'letgo', id: c.id }) as Action)];
    case 'move': return [...(canDraw(p) ? [{ type: 'draw' } as Action] : []), ...(mustDraw(p) ? [] : [{ type: 'stop' } as Action]), ...distinct(p.hand).map(c => ({ type: 'play', id: c.id }) as Action)];
    case 'resolve': return [quick(s)];
  }
}

/** ボットの次の手．rollouts：候補1つあたりの試し打ちの回数（多いほど強いが遅い） */
export function chooseAction(s: State, rollouts = 10): Action {
  const seat = s.current;
  const cands = candidates(s);
  if (cands.length <= 1) return cands[0] ?? quick(s);
  let best = cands[0], bestV = -Infinity;
  for (const a of cands) {
    const n = a.type === 'stop' ? 1 : rollouts;
    let total = 0;
    for (let i = 0; i < n; i++) {
      const t = cloneFor(s, seat, (Math.random() * 2 ** 32) | 0);
      applyAction(t, seat, a);
      for (let guard = 0; guard < 80 && !turnEnded(s, t, seat); guard++) applyAction(t, seat, quick(t));
      const q = t.players[seat];
      total += valueOf(kindsOf(q), q.perms);
    }
    if (total / n > bestV) { bestV = total / n; best = a; }
  }
  return best;
}

/** 試し打ちが手番の終わりまで進んだか（1人だけの卓でも分かるよう，手番の区切りで見る） */
function turnEnded(orig: State, t: State, seat: number): boolean {
  return t.phase !== 'play' || t.current !== seat || t.round !== orig.round;
}
