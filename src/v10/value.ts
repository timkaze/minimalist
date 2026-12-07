// v0.10案（宣言版・試作）の評価関数：「あと何手番で片付け終わるか」の見込み（小さいほど良い．単位は手番）
//   purge：捨欲の面（宣言のあと）．その持ち物と★で，あと何手番か
//          ＝（初期のタイルを捨て切るまでの手番）＋（残りの道具を片付ける手番）
//          初期のタイルを捨てる速さは，持っている道具と★で決まる．道具は速さを上げるが，あとで片付ける手間になる
//   want ：物欲の面（宣言の前）．「あと j 手番買い足してから宣言する」のうち一番早い見込み（j = 0〜BUY_LOOK）
//          買い足しは，ふつうの額で買える範囲から，purge が一番良くなるものを1枚ずつ足して見積もる
//   式の中の数値（Params）は，自己対戦で「片付け終わるまでの手番が短くなる」ように調整する（training/v10-evolve.ts．結果は params.json）
//   v0.9 で，評価を対戦の結果に「当てはめる」方式は全部弱くなったので，式は手作りのまま数値だけを調整する
//   壁（rules.walls）：↑と→にしか進めないので，壁は関所になる．「届きやすさ」＝壁を避けて進んだときに止まれるマスの良さの見込み（壁なしの盤との比）で
//          捨てる速さを割り引く．これから置くことになる壁の損は，初期のタイルの枚数と，袋の薄さから見積もる（道具が多いほど遠くで捨てられる）

import { Kind, KIND_ORDER, MARKET_TILES, TILES } from './tiles';
import { COUNT_COL, REMOVE_ROW, SIZE } from './engine';

/** 袋に入る種類（★お気に入り以外） */
export const BAG_KINDS: Kind[] = KIND_ORDER.filter(k => !TILES[k].perm);
export const NK = BAG_KINDS.length;
export const KI = Object.fromEntries(KIND_ORDER.map(k => [k, BAG_KINDS.indexOf(k)])) as Record<Kind, number>;
export const zeros = () => new Array<number>(NK).fill(0);
export function counts(tiles: readonly { kind: Kind }[], out = zeros()): number[] {
  for (const c of tiles) out[KI[c.kind]]++;
  return out;
}

/** 名前 → 値．どれも正の数（調整は対数の目盛りで行う） */
export type Params = Record<string, number>;

const HARD_KINDS: Kind[] = ['HES', 'WANT', 'JUNK', 'DOUBT'];
/** 何手番ぶん先の買い足しまで見積もるか */
const BUY_LOOK = 3;

/** 手で置いたはじめの値 */
export const DEFAULT_PARAMS: Params = {
  // 初期のタイルの捨てにくさ（ためらい1枚ぶんを1として）
  'hard.HES': 1, 'hard.WANT': 0.5, 'hard.JUNK': 0.5, 'hard.DOUBT': 0.15,
  // 道具が上げる「初期のタイルを捨てる速さ」（1手番あたり）：1枚目／2枚目
  'speed1.DOWN': 0.03, 'speed2.DOWN': 0.02, 'speed1.BREATH': 0.02, 'speed2.BREATH': 0.01, 'speed1.FREE': 0.04, 'speed2.FREE': 0.02,
  'speed1.RESOLVE': 0.08, 'speed2.RESOLVE': 0.06, 'speed1.MOMENTUM': 0.14, 'speed2.MOMENTUM': 0.04,
  'speed1.CALM': 0.05, 'speed2.CALM': 0.03, 'speed1.DETOUR': 0.09, 'speed2.DETOUR': 0.04,
  'speed1.TRASHDAY': 0.06, 'speed2.TRASHDAY': 0.02, 'speed1.LETGO': 0.12, 'speed2.LETGO': 0.08,
  'speed1.DANSHARI': 0.08, 'speed2.DANSHARI': 0.04, 'speed1.BOLD': 0.09, 'speed2.BOLD': 0.05,
  // ★が上げる速さ／その色のタイル1枚ごとの上乗せ（覚悟：決心2枚まで．とっておき：青2枚まで．大容量ゴミ袋：緑2枚まで．一石二鳥：両面のタイル3枚まで）
  'fav.KAKUGO': 0.02, 'fav.KEEP': 0.08, 'fav.BAG': 0.08, 'fav.BOTH': 0.03,
  'syn.KAKUGO': 0.05, 'syn.KEEP': 0.02, 'syn.BAG': 0.02, 'syn.BOTH': 0.03,
  // 道具が無いときの速さ／速さの上限／道具を片付ける速さ（1手番あたりの枚数）
  baseSpeed: 0.03, maxSpeed: 0.7, cleanSpeed: 1.8,
  // 物欲の面：ふつうの手番で使える額（これより高いタイルは買える見込みが下がる）／買い足す1手番の重み（大きいほど早く宣言する）
  typAmount: 2.6, buyTurn: 1,
  // 仕切り直し（次の手番に手札 +1）の値打ち（手番）
  regroup: 0.15,
  // 壁（rules.walls のときだけ使う）：届きやすさが落ちたぶん，初期のタイルを捨てる速さ／道具を片付ける速さを割り引く強さ（指数）
  'wall.pow': 1, 'wall.restPow': 0.5,
  // 壁：これから置く壁の損．初期のタイル1枚ごとに，捨て切るまでの手番が延びる割合（袋が薄いほど大きい．速さが wall.ref のとき半分）
  'wall.future': 0.04, 'wall.ref': 0.5,
};
export const PARAM_NAMES = Object.keys(DEFAULT_PARAMS);

// ---- 壁：届きやすさ ----
const NCELL = SIZE * SIZE;
/** 捨欲の面で，そのマスに止まったときの良さ（量と枚数．量1のマスは，重さ2以上を捨てられないので低く見る） */
const CELL_V = new Float64Array(NCELL);
for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) CELL_V[y * SIZE + x] = REMOVE_ROW[y] + 0.4 * (COUNT_COL[x] - 1) - (REMOVE_ROW[y] < 2 ? 0.6 : 0);
/** 1手番に引くタイルの向きの割合（ふつうの袋の目安）：↑だけ／→だけ／選べる／動かない／ためらい（選んで進み，止まる） */
const MIX = { U: 0.27, R: 0.27, E: 0.08, N: 0.13, H: 0.25 };
/** ためらいで止められたマスの良さの割引（枚数が1になり，止めたためらいは捨てられない） */
const HES_STOP = 0.6;
const REACH_STEPS = 6;
/** 壁の場所を1つの数にまとめる（マス 0〜35 のビット．32ビットを超えるので上下に分けて足す） */
export function wallKeyOf(walls: readonly { pos: { x: number; y: number } }[], extra?: { x: number; y: number }, without?: { x: number; y: number }): number {
  let lo = 0, hi = 0;
  const set = (x: number, y: number) => { const i = y * SIZE + x; if (i < 18) lo |= 1 << i; else hi |= 1 << (i - 18); };
  for (const w of walls) if (!(without && w.pos.x === without.x && w.pos.y === without.y)) set(w.pos.x, w.pos.y);
  if (extra) set(extra.x, extra.y);
  return hi * 262144 + lo;
}
/** その壁の並びで，START から1手番に見込める「止まれるマスの良さ」（引くか止めるかを選びながら REACH_STEPS 枚まで） */
function reachRaw(key: number): number {
  const lo = key % 262144, hi = Math.floor(key / 262144);
  const wall = (i: number) => (i < 18 ? (lo >> i) & 1 : (hi >> (i - 18)) & 1) === 1;
  let g = Float64Array.from(CELL_V);
  for (let k = 0; k < REACH_STEPS; k++) {
    const n = new Float64Array(NCELL);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const up = y + 1 < SIZE && !wall(i + SIZE) ? i + SIZE : i, right = x + 1 < SIZE && !wall(i + 1) ? i + 1 : i;
      const hes = up === i && right === i ? CELL_V[i] : Math.max(up === i ? -1 : CELL_V[up], right === i ? -1 : CELL_V[right]);
      const go = MIX.U * g[up] + MIX.R * g[right] + MIX.E * Math.max(g[up], g[right]) + MIX.N * g[i] + MIX.H * HES_STOP * hes;
      n[i] = Math.max(CELL_V[i], go);
    }
    g = n;
  }
  // 手番は必ず1枚引くので，START から「1枚引いたあと」の見込み
  const up = !wall(SIZE) ? SIZE : 0, right = !wall(1) ? 1 : 0;
  const hes = up === 0 && right === 0 ? CELL_V[0] : Math.max(up === 0 ? -1 : CELL_V[up], right === 0 ? -1 : CELL_V[right]);
  return MIX.U * g[up] + MIX.R * g[right] + MIX.E * Math.max(g[up], g[right]) + MIX.N * g[0] + MIX.H * HES_STOP * hes;
}
const REACH_OPEN = reachRaw(0);
const reachCache = new Map<number, number>();
/** 届きやすさ（壁なしの盤を1として 0.05〜1） */
export function wallFactor(key: number): number {
  if (!key) return 1;
  let f = reachCache.get(key);
  if (f === undefined) { f = Math.max(0.05, Math.min(1, reachRaw(key) / REACH_OPEN)); if (reachCache.size > 200000) reachCache.clear(); reachCache.set(key, f); }
  return f;
}

export interface Evaluator {
  /** 捨欲の面：その持ち物（種類ごとの枚数）と★で，あと何手番か．reach：壁があるときの届きやすさ（wallFactor．壁が無ければ 1） */
  purge(own: ArrayLike<number>, perms: readonly Kind[], reach?: number): number;
  /** 宣言したとして，選べる★のうち一番良いものでの purge（選べる★が無ければ★なし） */
  purgeBest(own: ArrayLike<number>, favs: readonly Kind[]): number;
  /** purgeBest で選ばれる★ */
  bestFav(own: ArrayLike<number>, favs: readonly Kind[]): Kind | null;
  /** 物欲の面：その持ち物から，買い足して宣言して片付け終わるまで，あと何手番か */
  want(own: ArrayLike<number>, favs: readonly Kind[], stock: Partial<Record<Kind, number>>): number;
  /** 仕切り直しの値打ち（手番） */
  regroup: number;
}

/** 数値から評価関数を作る．opts.walls：壁のルールで打つ（これから置く壁の損を見積もりに入れる） */
export function makeEvaluator(params: Params = DEFAULT_PARAMS, opts: { walls?: boolean } = {}): Evaluator {
  const P = { ...DEFAULT_PARAMS, ...params };
  const wallsRule = !!opts.walls;
  const hard = new Float64Array(NK), sp1 = new Float64Array(NK), sp2 = new Float64Array(NK);
  for (const k of HARD_KINDS) hard[KI[k]] = P[`hard.${k}`];
  for (const k of MARKET_TILES) { sp1[KI[k]] = P[`speed1.${k}`]; sp2[KI[k]] = P[`speed2.${k}`]; }
  const iRes = KI.RESOLVE;
  const blue = MARKET_TILES.filter(k => TILES[k].color === 'blue').map(k => KI[k]);
  const green = MARKET_TILES.filter(k => TILES[k].color === 'green').map(k => KI[k]);
  const twoSided = MARKET_TILES.filter(k => TILES[k].back).map(k => KI[k]);
  const sumOf = (own: ArrayLike<number>, idx: number[]) => { let n = 0; for (const i of idx) n += own[i]; return n; };
  const favSpeed = (own: ArrayLike<number>, k: Kind): number => {
    switch (k) {
      case 'KAKUGO': return P['fav.KAKUGO'] + P['syn.KAKUGO'] * Math.min(2, own[iRes]);
      case 'KEEP': return P['fav.KEEP'] + P['syn.KEEP'] * Math.min(2, sumOf(own, blue));
      case 'BAG': return P['fav.BAG'] + P['syn.BAG'] * Math.min(2, sumOf(own, green));
      case 'BOTH': return P['fav.BOTH'] + P['syn.BOTH'] * Math.min(3, sumOf(own, twoSided));
      default: return 0;
    }
  };
  /** favAdd：★が足す速さ．reach：届きやすさ（壁のルールのときだけ使う） */
  const turns = (own: ArrayLike<number>, favAdd: number, reach = 1): number => {
    let n = 0, h = 0, speed = P.baseSpeed + favAdd, rest = 0, init = 0;
    for (let i = 0; i < NK; i++) {
      const c = own[i];
      if (!c) continue;
      n += c;
      if (hard[i]) { h += hard[i] * c; init += c; } else rest += c;
      speed += sp1[i] + (c > 1 ? sp2[i] : 0);
    }
    if (!n) return 0;
    if (!wallsRule) return h / Math.min(P.maxSpeed, Math.max(0.02, speed)) + rest / P.cleanSpeed + 1;
    // 壁：いまの壁で落ちた届きやすさ（reach）と，これから置く壁の損（初期のタイルの枚数 × 袋の薄さ）
    const sp = Math.max(0.02, speed);
    const future = 1 + P['wall.future'] * init / (1 + sp / P['wall.ref']);
    return (h / Math.min(P.maxSpeed, sp)) * future / Math.pow(reach, P['wall.pow']) + rest / (P.cleanSpeed * Math.pow(reach, P['wall.restPow'])) + 1;
  };
  const purge = (own: ArrayLike<number>, perms: readonly Kind[], reach = 1) => { let f = 0; for (const k of perms) f += favSpeed(own, k); return turns(own, f, reach); };
  const bestFav = (own: ArrayLike<number>, favs: readonly Kind[]): Kind | null => {
    let best: Kind | null = null, bv = -1;
    for (const k of favs) { const v = favSpeed(own, k); if (v > bv) { bv = v; best = k; } }
    return best;
  };
  const purgeBest = (own: ArrayLike<number>, favs: readonly Kind[]) => { const f = bestFav(own, favs); return turns(own, f ? favSpeed(own, f) : 0); };
  /** その値段のタイルを，ふつうの手番で買える見込み（0〜1） */
  const afford = (cost: number) => Math.max(0, Math.min(1, P.typAmount + 1 - cost));
  const cur = new Float64Array(NK);
  return {
    purge, purgeBest, bestFav,
    regroup: P.regroup,
    want(own, favs, stock) {
      for (let i = 0; i < NK; i++) cur[i] = own[i];
      // t：見込み（買える見込みで割り引いた値）．tc：いま足してある持ち物そのものの値
      let tc = purgeBest(cur, favs), t = tc, best = t;
      const used: Partial<Record<Kind, number>> = {};
      for (let j = 1; j <= BUY_LOOK; j++) {
        let bk: Kind | null = null, bg = 1e-6;
        for (const k of MARKET_TILES) {
          if ((stock[k] ?? 0) - (used[k] ?? 0) < 1) continue;
          const a = afford(TILES[k].cost!);
          if (!a) continue;
          cur[KI[k]]++;
          const g = a * (tc - purgeBest(cur, favs));
          cur[KI[k]]--;
          if (g > bg) { bg = g; bk = k; }
        }
        if (!bk) break;
        cur[KI[bk]]++;
        used[bk] = (used[bk] ?? 0) + 1;
        t -= bg;
        tc = purgeBest(cur, favs);
        if (j * P.buyTurn + t < best) best = j * P.buyTurn + t;
      }
      return best;
    },
  };
}
