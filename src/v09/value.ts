// v0.9（試作）の評価関数：「あと何手番で片付け終わるか」の見込み（小さいほど良い）
//   end：手番の終わりの持ち物から，あと何手番か
//        ＝（初期のタイルを捨て切るまでの手番）＋（残りの道具を片付ける手番）
//        初期のタイルを捨てる速さは，持っている道具とお気に入りで決まる．道具は速さを上げるが，あとで片付ける手間になる．
//        こうしておくと，タイルを1枚捨てて評価が悪くなることがない
//   mid：手番の途中で「引き続けた場合」の見込み．「いま何もせずに手番を終えた場合の end」から，今いる場所の良さを少し引いたもの．
//        止めた場合は先読み（search.ts）が比べる
//   式の中の数値（Params）は，自己対戦で「片付け終わるまでの手番が短くなる」ように調整する（training/v09-evolve.ts．結果は params.json）
//   組み合わせの項：「捨てる速さ」に，「この2つを一緒に持つと速くなる（pair.A+B）」「手札にあると速くなる（hand.K）」を足せる．
//        大きさは，買う・捨てる候補を実際に先まで打って比べた結果に合うように決める（training/v09-combo.ts）．無ければ0
//        （式を丸ごと置き換える形も試したが，データの薄い持ち物で見積もりが暴れて，買いすぎて終わらなくなった）
//
//   試してやめたもの（2026-12-06）：持ち物から「あと何手番か」を小さな多層パーセプトロンで当てる方式（v0.8 と同じ）．
//   当てはめた評価で打たせると手作りの式より弱くなった（片付け終えた人 66% → 10%）．1試合が長く結果のばらつきが大きいので，
//   「道具が多い＝ゲームの後半＝残りが少ない」のような見かけの関係を拾ってしまう

import { FAVS, Kind, KIND_ORDER, TILES } from './tiles';
import { Player, asideCount, asideSum, ownedTiles, printedFx, samePos } from './engine';

/** 袋に入る種類（お気に入り以外） */
export const BAG_KINDS: Kind[] = KIND_ORDER.filter(k => !TILES[k].perm);
export const NK = BAG_KINDS.length;
export const KI = Object.fromEntries(KIND_ORDER.map(k => [k, BAG_KINDS.indexOf(k)])) as Record<Kind, number>;

/** 持ち物を置き場ごとに，種類ごとの枚数で表したもの */
export interface Zones { bag: number[]; disc: number[]; hand: number[]; perms: Kind[] }
export const zeros = () => new Array<number>(NK).fill(0);
export function counts(tiles: readonly { kind: Kind }[], out = zeros()): number[] {
  for (const c of tiles) out[KI[c.kind]]++;
  return out;
}

/**
 * 止まったあと，buy を取得して removed を排除し keep を持ち越したときの，手番の終わりの持ち物（engine.ts の resolve・endTurn と同じ決まり）
 *   脇のタイルは捨て山へ（定位置があれば袋へ）．手札は捨て山へ（持ち越す分は残る）．取得したタイルは袋へ（すぐ使うがあれば手札へ）
 */
export function zonesAfter(p: Player, buy: readonly Kind[], removed: ReadonlySet<number>, keep: ReadonlySet<number>): Zones {
  const bag = counts(p.bag), disc = zeros(), hand = zeros();
  const perms = [...p.perms, ...buy.filter(k => TILES[k].perm)];
  for (const c of p.discard) if (!removed.has(c.id)) disc[KI[c.kind]]++;
  for (const c of p.placed) if (!removed.has(c.id)) disc[KI[c.kind]]++;
  counts(p.aside, perms.includes('HOME') ? bag : disc);
  for (const c of p.hand) (keep.has(c.id) ? hand : disc)[KI[c.kind]]++;
  const quick = p.perms.includes('QUICK');
  for (const k of buy) if (!TILES[k].perm) (quick ? hand : bag)[KI[k]]++;
  return { bag, disc, hand, perms };
}

/** 評価関数（小さいほど良い．単位は手番） */
export interface Evaluator {
  /** 手番の終わりの持ち物から，あと何手番か */
  end(z: Zones): number;
  /** 手番の途中で引き続けた場合の見込み（この手番を含めてあと何手番か）．止めた場合は先読みの側で比べる */
  mid(p: Player): number;
}

// ---- 式の中の数値 ----

/** 名前 → 値．どれも正の数（調整は対数の目盛りで行う） */
export type Params = Record<string, number>;

const HARD_KINDS: Kind[] = ['HES', 'JUNK', 'WANT', 'MEMO', 'DOUBT'];
const SPEED_KINDS: Kind[] = ['LETGO', 'DANSHARI', 'MEMO', 'RESOLVE', 'DETOUR', 'CALM', 'FREE', 'DOWN', 'BREATH', 'COMPARE', 'TREAT', 'STRETCH'];
const FAV_KINDS: Kind[] = ['BAG', 'DIG', 'KEEP', 'HOME', 'QUICK'];

/** 手で置いたはじめの値 */
export const DEFAULT_PARAMS: Params = {
  // 初期のタイルの捨てにくさ（ためらい1枚ぶんを1として）
  'hard.HES': 1, 'hard.JUNK': 1, 'hard.WANT': 0.8, 'hard.MEMO': 0.7, 'hard.DOUBT': 0.3,
  // 道具が上げる「初期のタイルを捨てる速さ」（1手番あたりの枚数）：1枚目／2枚目
  'speed1.LETGO': 0.14, 'speed2.LETGO': 0.08, 'speed1.DANSHARI': 0.08, 'speed2.DANSHARI': 0.04, 'speed1.MEMO': 0.05, 'speed2.MEMO': 0.005,
  'speed1.RESOLVE': 0.05, 'speed2.RESOLVE': 0.02, 'speed1.DETOUR': 0.04, 'speed2.DETOUR': 0.02, 'speed1.CALM': 0.04, 'speed2.CALM': 0.02,
  'speed1.FREE': 0.04, 'speed2.FREE': 0.02, 'speed1.DOWN': 0.04, 'speed2.DOWN': 0.03, 'speed1.BREATH': 0.03, 'speed2.BREATH': 0.01,
  'speed1.COMPARE': 0.03, 'speed2.COMPARE': 0.01, 'speed1.TREAT': 0.005, 'speed2.TREAT': 0.002, 'speed1.STRETCH': 0.005, 'speed2.STRETCH': 0.002,
  // お気に入りが上げる速さ
  'fav.BAG': 0.12, 'fav.DIG': 0.1, 'fav.KEEP': 0.05, 'fav.HOME': 0.04, 'fav.QUICK': 0.03,
  // 道具が無いときの速さ／速さの上限／道具を片付ける速さ（1手番あたりの枚数）／↓へ行けるタイルが1枚も無いときに足す手番
  baseSpeed: 0.08, maxSpeed: 0.6, cleanSpeed: 1.8, noDown: 3,
  // 手番の途中：道具がこの枚数に足りないうちは額のマスを目指す
  toolsEnough: 4,
  // 今いる場所の良さ：額のマス（額1あたり）／量のマス（量1あたり）／下の行ほど／理性の列／自分のタイルの上（引く）
  'pot.buy': 0.3, 'pot.rem': 0.6, 'pot.depth': 0.15, 'pot.left': 0.3, 'pot.onOwn': 0.6,
  // 脇に量のタイル／脇に決心／手札1枚あたり
  'aside.rem': 0.8, 'aside.hes': 0.5, hand: 0.4,
  // 場所の良さを手番の数に直す比
  midScale: 0.3,
};
export const PARAM_NAMES = Object.keys(DEFAULT_PARAMS);
/** 組み合わせの項に出てくるもの：袋に入る種類（1枚以上持っている）とお気に入り */
export const PAIR_ITEMS: Kind[] = [...BAG_KINDS, ...FAVS];
export const pairKey = (a: Kind, b: Kind) => (PAIR_ITEMS.indexOf(a) < PAIR_ITEMS.indexOf(b) ? `pair.${a}+${b}` : `pair.${b}+${a}`);

/** 数値から評価関数を作る */
export function makeEvaluator(params: Params = DEFAULT_PARAMS): Evaluator {
  const P = { ...DEFAULT_PARAMS, ...params };
  const hard = new Float64Array(NK), sp1 = new Float64Array(NK), sp2 = new Float64Array(NK);
  for (const k of HARD_KINDS) hard[KI[k]] = P[`hard.${k}`];
  for (const k of SPEED_KINDS) { sp1[KI[k]] = P[`speed1.${k}`]; sp2[KI[k]] = P[`speed2.${k}`]; }
  const fav = Object.fromEntries(FAV_KINDS.map(k => [k, P[`fav.${k}`]])) as Partial<Record<Kind, number>>;
  const downI = BAG_KINDS.map((k, i) => (TILES[k].dirs.includes('D') ? i : -1)).filter(i => i >= 0);
  const isTool = BAG_KINDS.map((_, i) => sp1[i] > 0 && !hard[i]);
  // 組み合わせの項（あれば）
  const NP = PAIR_ITEMS.length;
  const pairW = new Float64Array(NP * NP), handW = new Float64Array(NK);
  let hasPairs = false, hasHand = false;
  for (const [key, v] of Object.entries(P)) {
    if (key.startsWith('pair.')) {
      const [a, b] = key.slice(5).split('+').map(k => PAIR_ITEMS.indexOf(k as Kind));
      if (a >= 0 && b >= 0 && v) { pairW[Math.min(a, b) * NP + Math.max(a, b)] = v; hasPairs = true; }
    } else if (key.startsWith('hand.') && KI[key.slice(5) as Kind] >= 0 && v) { handW[KI[key.slice(5) as Kind]] = v; hasHand = true; }
  }
  const have = new Int32Array(NP);

  /** 持ち物から，あと何手番かの目安 */
  const turnsLeft = (own: ArrayLike<number>, perms: readonly Kind[], hand: ArrayLike<number> | null = null): number => {
    let n = 0, h = 0, speed = P.baseSpeed, rest = 0, m = 0;
    for (let i = 0; i < NK; i++) {
      const c = own[i];
      if (!c) continue;
      n += c;
      have[m++] = i;
      if (hard[i]) h += hard[i] * c; else rest += c;
      speed += sp1[i] + (c > 1 ? sp2[i] : 0);
    }
    if (!n) return 0;
    for (const k of perms) speed += fav[k] ?? 0;
    if (hasPairs) {
      for (let f = 0; f < FAVS.length; f++) if (perms.includes(FAVS[f])) have[m++] = NK + f;
      for (let a = 0; a < m; a++) for (let b = a + 1; b < m; b++) speed += pairW[have[a] * NP + have[b]];
    }
    if (hasHand && hand) for (let i = 0; i < NK; i++) if (hand[i]) speed += handW[i] * hand[i];
    if (speed < 0.02) speed = 0.02;
    let down = false;
    for (const i of downI) if (own[i] > 0) { down = true; break; }
    return h / Math.min(P.maxSpeed, speed) + rest / P.cleanSpeed + (down ? 0 : P.noDown) + 1;
  };

  /** 手番の途中の，今いる場所と脇・手札の良さ（大きいほど，引き続ける見込みが良い） */
  const placeBonus = (p: Player, own: number[]): number => {
    const fx = printedFx(p.pos), onOwn = p.placed.some(c => samePos(c.pos, p.pos));
    const hardLeft = own[KI.HES] + own[KI.JUNK] + own[KI.WANT];
    let tools = 0;
    for (let i = 0; i < NK; i++) if (isTool[i]) tools += own[i];
    const buying = hardLeft > 0 && tools < P.toolsEnough;
    const pot = buying
      ? (fx.kind === 'buy' && !onOwn ? P['pot.buy'] * Math.min(4, fx.amount) : -0.4)
      : (fx.kind === 'remove' && !onOwn ? P['pot.rem'] * fx.amount : 0) + P['pot.depth'] * -p.pos.y + (p.pos.x < 0 ? P['pot.left'] : 0) - (onOwn ? P['pot.onOwn'] : 0);
    return pot + (buying ? 0 : P['aside.rem'] * asideSum(p, 'rem')) + P['aside.hes'] * asideCount(p, 'hes') + P.hand * p.hand.length;
  };

  const sum = new Float64Array(NK);
  return {
    end(z) {
      for (let i = 0; i < NK; i++) sum[i] = z.bag[i] + z.disc[i] + z.hand[i];
      return turnsLeft(sum, z.perms, z.hand);
    },
    mid(p) {
      const own = counts(ownedTiles(p));
      return 1 + turnsLeft(own, p.perms) - P.midScale * placeBonus(p, own);
    },
  };
}
