// オーバーレイ版 v0.9（試作）のルール．仕様：Memories/01_BoardGames/ミニマリスト_オーバーレイ版_ルール原本_v0.9_下書き.md
//   盤：横 x = −3（理性3）〜3（衝動3）．縦は中央 y = 0 から上が物欲（3行），下が捨欲（4行）．毎手番 START (0,0) から
//   手番：袋から引く → 表（盤に置いて矢印へ1マス）か裏（脇に置いて効果）を選ぶ，を繰り返し，好きなところで止める
//   止まったマスが額なら取得，量なら「この手番に盤へ置いたタイル」を排除．自分のタイルの上で止まったら効果なし
//   決心チップ・目標・福袋・運試し・動かないタイル・置いたマスの効果は無い．取得したタイルは袋に入る

import { DELTA, Dir, FAVS, Kind, MARKET_TILES, STARTING_BAG, TILES, isPerm } from './tiles';
import { nextRandom, shuffle } from '../engine/rng';

export const X_MIN = -3, X_MAX = 3, Y_MAX = 3, Y_MIN = -4;
export const MAX_ROUNDS = 60;
/** 並べるお気に入りの数（FAV_ALL が false のとき．山から並べる前の決まり） */
export const FAV_DISPLAY = 2;
/** お気に入りをはじめから全部並べる（各1枚の取り合い） */
export const FAV_ALL = true;
/** 並びを流すのに払う額 */
export const FLUSH_COST = 1;
/** 後手の初手のおまけを付けるか（newGame の opts.seatBonus で試合ごとに変えられる） */
export const SEAT_BONUS = true;

// ---- 盤 ----

export interface Pos { x: number; y: number }
export interface Fx { kind: 'buy' | 'remove' | 'none'; amount: number }
export const NO_FX: Fx = { kind: 'none', amount: 0 };
export const samePos = (a: Pos, b: Pos) => a.x === b.x && a.y === b.y;
export const inBoard = (p: Pos) => p.x >= X_MIN && p.x <= X_MAX && p.y >= Y_MIN && p.y <= Y_MAX;
export const step = (pos: Pos, dir: Dir): Pos => ({ x: pos.x + DELTA[dir][0], y: pos.y + DELTA[dir][1] });

const BUY_ROWS = [2, 3, 4], REMOVE_ROWS = [1, 1, 2, 2];
const buyCol = (x: number) => (x > 0 ? x : x < 0 ? -[1, 1, 2][-x - 1] : 0);
const removeCol = (x: number) => (x < 0 ? [0, 1, 1][-x - 1] : x > 0 ? -[0, 1, 1][x - 1] : 0);
/** 特別な額のマス（まわりの並びと違う値．v0.8 の盤から福袋・運試しを除いたもの） */
const SPECIAL: { x: number; y: number; amount: number }[] = [
  { x: 0, y: -2, amount: 2 }, { x: -2, y: -1, amount: 2 }, { x: -1, y: -3, amount: 2 }, { x: 1, y: -4, amount: 3 }, { x: -1, y: 1, amount: 2 },
];
export const isSpecial = (pos: Pos) => SPECIAL.some(c => c.x === pos.x && c.y === pos.y);

/** 盤に印刷してある効果（列の増減込み） */
export function printedFx(pos: Pos): Fx {
  const sp = SPECIAL.find(c => c.x === pos.x && c.y === pos.y);
  if (sp) return { kind: 'buy', amount: sp.amount };
  if (pos.y === 0) return pos.x !== 0 ? { kind: 'buy', amount: 2 } : NO_FX;
  return pos.y > 0
    ? { kind: 'buy', amount: Math.max(0, BUY_ROWS[pos.y - 1] + buyCol(pos.x)) }
    : { kind: 'remove', amount: Math.max(0, REMOVE_ROWS[-pos.y - 1] + removeCol(pos.x)) };
}

// ---- 状態 ----

export interface Tile { id: number; kind: Kind }
/** on：裏の効果も効いている（一石二鳥で，裏の効果を使ってから表で置いた．量 +n・額 +n・決心） */
export interface Placed extends Tile { pos: Pos; on?: boolean }
export type HandTile = Tile;

/**
 * 手番の場面
 *   dig：掘り出し物（捨て山から1枚を手札へ）／move：引く・手札から置く・止める／face：引いたタイルの表か裏かを選ぶ
 *   compare：見比べるでめくった2枚から1枚を選ぶ／letgo：手放すで捨て山から1枚を選ぶ／resolve：止まったマスの効果を使う
 */
export type Turn = 'dig' | 'move' | 'face' | 'compare' | 'letgo' | 'resolve';

export interface Player {
  name: string;
  isBot: boolean;
  botType?: string;
  bag: Tile[];
  discard: Tile[];
  /** この手番に盤へ置いたタイル（置いた順） */
  placed: Placed[];
  /** この手番に脇へ置いたタイル（裏で使った） */
  aside: Tile[];
  hand: HandTile[];
  /** 引いた（手札から出した）タイル：表か裏かを選ぶところ */
  pending: Tile | null;
  /** 見比べるでめくったタイル */
  reveal: Tile[];
  /** 今いるマス */
  pos: Pos;
  perms: Kind[];
  removed: number;
  /** 排除したタイル（終了時に見せる） */
  gone: Tile[];
  bought: number;
  finished: boolean;
  /** この手番に袋から1枚以上引いたか */
  drew: boolean;
  /** この手番に並びを流すのに使った額 */
  flushSpent: number;
  /** 一石二鳥：裏の効果（見比べる・手放す）の途中で，このあと表で置くタイルと向き */
  deferred: { tile: Tile; dir: Dir } | null;
  /** 後手の初手のおまけ：最初の手番だけ，止まった額のマスの額に足す（最初の手番の終わりに0になる） */
  firstBonus: number;
}

export interface State {
  players: Player[];
  /** ふつうのタイルの在庫 */
  market: Partial<Record<Kind, number>>;
  /** 並んでいるお気に入り */
  favShown: Kind[];
  /** お気に入りの山（先頭が一番上） */
  favQueue: Kind[];
  /** お気に入りの在庫（試すルール用．無ければ各1枚） */
  favLeft?: Partial<Record<Kind, number>>;
  current: number;
  round: number;
  phase: 'play' | 'over';
  turn: Turn;
  winners: number[];
  log: string[];
  rng: number;
  nextId: number;
  /** 練習・学習用：だれかが終えても，全員が終えるまで続ける（終えた人の手番は飛ばす） */
  playOut?: boolean;
}

export type Action =
  | { type: 'dig'; id: number | null }
  | { type: 'draw' }
  /** 手札のタイルを出す（そのあと面を選ぶ） */
  | { type: 'play'; id: number }
  | { type: 'face'; side: 'front'; dir: Dir }
  | { type: 'face'; side: 'back' }
  /** 一石二鳥：裏の効果を使ってから，表で置いて dir へ出る */
  | { type: 'face'; side: 'both'; dir: Dir }
  /** 見比べる：使う1枚 */
  | { type: 'pick'; id: number }
  /** 手放す：捨て山から排除する1枚（null は排除しない） */
  | { type: 'letgo'; id: number | null }
  | { type: 'stop' }
  | { type: 'flush' }
  | { type: 'resolve'; buy: Kind[]; remove: number[] };

export class RuleError extends Error {}

/**
 * 後手の初手のおまけ：4人戦の3番手は額 +1，4番手は額 +2（最初の手番だけ）．
 * ボット同士の4人戦で，席ごとの勝率が 27.0 / 28.1 / 24.1 / 20.8 → 23.1 / 24.0 / 25.4 / 27.5 になった（1600試合）．
 * ほかの人数は，まだ良い付け方が見つかっていないので付けない（+1 はほとんど効かず，+3 は効きすぎた）
 */
export const seatBonusOf = (seat: number, n: number) => (n === 4 ? [0, 0, 1, 2][seat] ?? 0 : 0);

/**
 * opts.seatBonus：true／false で既定の付け方のあり・なし．数の並びなら，席ごとのおまけをそのまま指定（比べるため）
 * opts.favAll：お気に入りを山にせず，はじめから全部並べる（省いたら FAV_ALL）．opts.favCopies：お気に入りの在庫（既定は各1枚）
 */
export function newGame(setup: { name: string; isBot?: boolean; botType?: string }[], seed: number, opts: { seatBonus?: boolean | number[]; favAll?: boolean; favCopies?: number } = {}): State {
  const s: State = { players: [], market: {}, favShown: [], favQueue: [], current: 0, round: 1, phase: 'play', turn: 'move', winners: [], log: [], rng: seed, nextId: 1 };
  for (const k of MARKET_TILES) s.market[k] = Math.max(2, setup.length);
  const favs = [...FAVS];
  shuffle(favs, s);
  const shown = (opts.favAll ?? FAV_ALL) ? favs.length : FAV_DISPLAY;
  s.favShown = favs.slice(0, shown);
  s.favQueue = favs.slice(shown);
  if (opts.favCopies && opts.favCopies > 1) s.favLeft = Object.fromEntries(favs.map(k => [k, opts.favCopies!]));
  for (const p of setup) {
    const bag: Tile[] = [];
    for (const [k, n] of STARTING_BAG) for (let i = 0; i < n; i++) bag.push({ id: s.nextId++, kind: k });
    s.players.push({ name: p.name, isBot: !!p.isBot, botType: p.botType, bag, discard: [], placed: [], aside: [], hand: [], pending: null, reveal: [], pos: { x: 0, y: 0 }, perms: [], removed: 0, gone: [], bought: 0, finished: false, drew: false, flushSpent: 0, deferred: null, firstBonus: Array.isArray(opts.seatBonus) ? opts.seatBonus[s.players.length] ?? 0 : (opts.seatBonus ?? SEAT_BONUS) ? seatBonusOf(s.players.length, setup.length) : 0 });
  }
  s.log.push('ゲーム開始');
  return s;
}

// ---- 手番の中で使う計算（画面・ボットからも使う） ----

/** 持ち物の全部（お気に入りは数えない） */
export const ownedTiles = (p: Player): Tile[] => [...p.bag, ...p.discard, ...p.placed, ...p.aside, ...p.hand, ...p.reveal, ...(p.pending ? [p.pending] : []), ...(p.deferred ? [p.deferred.tile] : [])];
export const favCost = (p: Player) => p.perms.reduce((n, k) => n + (TILES[k].cost ?? 0), 0);
/** まだ袋から引けるか（袋が空なら捨て山を戻して引く） */
export const canDraw = (p: Player) => p.bag.length > 0 || p.discard.length > 0;
/** 止める前に，袋から1枚引く必要があるか */
export const mustDraw = (p: Player) => !p.drew && canDraw(p);
/** 脇のタイルの効果の合計 */
/** 効果が効いているタイル：脇に置いたタイルと，一石二鳥で裏の効果を使ってから盤に置いたタイル */
const active = (p: Player): Tile[] => (p.placed.some(c => c.on) ? [...p.aside, ...p.placed.filter(c => c.on)] : p.aside);
export const asideSum = (p: Player, type: 'buy' | 'rem') => active(p).reduce((n, c) => n + (TILES[c.kind].back?.type === type ? TILES[c.kind].back!.n ?? 0 : 0), 0);
export const asideCount = (p: Player, type: string) => active(p).filter(c => TILES[c.kind].back?.type === type).length;

/** そのマスで止まったときの効果：この手番のタイルが載っていれば効果なし．額・量には脇のタイルが足す */
export function fxAt(p: Player, pos: Pos): Fx {
  if (p.placed.some(c => samePos(c.pos, pos))) return NO_FX;
  const fx = printedFx(pos);
  if (fx.kind === 'none') return fx;
  const add = fx.kind === 'buy' ? asideSum(p, 'buy') + p.firstBonus : asideSum(p, 'rem');
  return add ? { kind: fx.kind, amount: fx.amount + add } : fx;
}
export const hereFx = (p: Player): Fx => fxAt(p, p.pos);

export const canBuyAt = (k: Kind, x: number) => (TILES[k].buyNeed ?? 0) <= Math.max(0, x) && (TILES[k].calmNeed ?? 0) <= Math.max(0, -x);
/** その列で排除の条件を満たすか */
export const canDropAt = (k: Kind, x: number) => (TILES[k].dropNeed ?? 0) <= Math.max(0, -x);
/** 一番下の行の量のマスでは，捨て山から1枚を重さを数えずに排除できる */
export const freeDiscards = (p: Player, fx: Fx) => (fx.kind === 'remove' && p.pos.y === Y_MIN ? 1 : 0);
/** 捨て山から排除できる枚数：大容量ゴミ袋があれば何枚でも（重さは数える），なければ一番下の行の1枚だけ */
export const discardLimit = (p: Player, fx: Fx) => (fx.kind !== 'remove' ? 0 : p.perms.includes('BAG') ? Infinity : freeDiscards(p, fx));
/** 排除の重さの合計：盤のタイル＋捨て山のタイル（捨て山のうち重いものから free 枚は数えない） */
export function removeLoad(board: Tile[], discard: Tile[] = [], free = 0): number {
  const w = (ts: Tile[]) => ts.map(c => TILES[c.kind].weight).sort((a, b) => b - a);
  return w(board).reduce((n, x) => n + x, 0) + w(discard).slice(free).reduce((n, x) => n + x, 0);
}

// ---- 進行 ----

/**
 * ボットの先読み用：袋（空なら捨て山を戻した袋）から，指定した種類のタイルを「引いた」ことにして進める．
 * 部屋（applyAction）からは呼ばれない．乱数は使わない
 */
export function drawKind(s: State, seat: number, kind: Kind): void {
  const p = s.players[seat];
  if (s.turn !== 'move') throw new RuleError('今は引けません');
  if (!p.bag.length) { p.bag = p.discard; p.discard = []; }
  const i = p.bag.findIndex(c => c.kind === kind);
  if (i < 0) throw new RuleError('袋にない種類です');
  p.drew = true;
  beginPending(s, p, p.bag.splice(i, 1)[0]);
}

/** 袋から1枚（無作為に）．袋が空なら捨て山を戻す */
function takeFromBag(s: State, p: Player): Tile | null {
  if (!p.bag.length) {
    if (!p.discard.length) return null;
    p.bag = p.discard;
    p.discard = [];
  }
  return p.bag.splice(Math.floor(nextRandom(s) * p.bag.length), 1)[0];
}

/** 引いた（手札から出した）タイル：選ぶことが無ければそのまま表で置く */
function beginPending(s: State, p: Player, tile: Tile): void {
  const d = TILES[tile.kind];
  p.pending = { id: tile.id, kind: tile.kind };
  if (!d.back && d.dirs.length === 1) placeFront(s, p, d.dirs[0]);
  else s.turn = 'face';
}

/** 表：今いるマスに置き，矢印の向きへ1マス出る（盤の外なら動かない）．ためらいは止まる（決心が効いていれば止まらない） */
function placeFront(s: State, p: Player, dir: Dir): void {
  const tile = p.pending!;
  p.pending = null;
  placeTile(s, p, tile, dir, false);
}

/** on：裏の効果も効かせたまま置く（一石二鳥） */
function placeTile(s: State, p: Player, tile: Tile, dir: Dir, on: boolean): void {
  if (!TILES[tile.kind].dirs.includes(dir)) throw new RuleError('その向きには出られません');
  p.placed.push(on ? { id: tile.id, kind: tile.kind, pos: { ...p.pos }, on: true } : { id: tile.id, kind: tile.kind, pos: { ...p.pos } });
  const next = step(p.pos, dir);
  if (inBoard(next)) p.pos = next;
  s.turn = 'move';
  if (tile.kind !== 'HES') return;
  // 決心：脇にあれば捨て山へ送る．一石二鳥で盤に置いてあれば，効果だけ切れて盤に残る
  const i = p.aside.findIndex(c => TILES[c.kind].back?.type === 'hes');
  const j = p.placed.findIndex(c => c.on && TILES[c.kind].back?.type === 'hes');
  if (i >= 0) p.discard.push(p.aside.splice(i, 1)[0]);
  else if (j >= 0) p.placed[j] = { id: p.placed[j].id, kind: p.placed[j].kind, pos: p.placed[j].pos };
  else { s.turn = 'resolve'; return; }
  s.log.push(`${p.name}：決心でためらいを通り抜けた`);
}

/** 一石二鳥：裏の効果を使ってから，表で置いて dir へ出る */
function placeBoth(s: State, p: Player, dir: Dir): void {
  const tile = p.pending!;
  const b = TILES[tile.kind].back;
  if (!b) throw new RuleError('このタイルに裏はありません');
  if (!p.perms.includes('BOTH')) throw new RuleError('一石二鳥を持っていません');
  if (!TILES[tile.kind].dirs.includes(dir)) throw new RuleError('その向きには出られません');
  p.pending = null;
  if (b.type === 'compare') {
    const got = [takeFromBag(s, p), takeFromBag(s, p)].filter(Boolean) as Tile[];
    if (got.length === 2) { p.deferred = { tile, dir }; p.reveal = got; s.turn = 'compare'; return; }
    placeTile(s, p, tile, dir, false);
    if (got.length === 1) beginPending(s, p, got[0]);
    return;
  }
  if (b.type === 'letgo' && p.discard.length) { p.deferred = { tile, dir }; s.turn = 'letgo'; return; }
  if (b.type === 'detour' || b.type === 'draw1') for (let i = b.type === 'detour' ? 2 : 1; i > 0; i--) { const c = takeFromBag(s, p); if (c) p.hand.push(c); }
  placeTile(s, p, tile, dir, b.type === 'hes' || b.type === 'buy' || b.type === 'rem');
}

/** 一石二鳥：裏の効果（見比べる・手放す）が済んだので，取っておいたタイルを表で置く */
function placeDeferred(s: State, p: Player): void {
  if (!p.deferred) return;
  const { tile, dir } = p.deferred;
  p.deferred = null;
  placeTile(s, p, tile, dir, false);
}

/** 裏：脇に置いて効果を使う */
function placeBack(s: State, p: Player): void {
  const tile = p.pending!;
  const b = TILES[tile.kind].back;
  if (!b) throw new RuleError('このタイルに裏はありません');
  p.aside.push(tile);
  p.pending = null;
  s.turn = 'move';
  if (b.type === 'compare') {
    const got = [takeFromBag(s, p), takeFromBag(s, p)].filter(Boolean) as Tile[];
    if (got.length === 2) { p.reveal = got; s.turn = 'compare'; }
    else if (got.length === 1) beginPending(s, p, got[0]);
  } else if (b.type === 'detour' || b.type === 'draw1') {
    for (let i = b.type === 'detour' ? 2 : 1; i > 0; i--) { const c = takeFromBag(s, p); if (c) p.hand.push(c); }
  } else if (b.type === 'letgo') {
    if (p.discard.length) s.turn = 'letgo';
  }
}

export function applyAction(s: State, seat: number, a: Action): void {
  if (s.phase !== 'play') throw new RuleError('ゲームは終了しています');
  if (seat !== s.current) throw new RuleError('あなたの手番ではありません');
  const p = s.players[seat];
  switch (a.type) {
    case 'dig': {
      if (s.turn !== 'dig') throw new RuleError('今は選べません');
      if (a.id !== null) {
        const i = p.discard.findIndex(c => c.id === a.id);
        if (i < 0) throw new RuleError('捨て山にないタイルです');
        const c = p.discard.splice(i, 1)[0];
        p.bag.push(c);
        s.log.push(`${p.name}：掘り出し物で「${TILES[c.kind].name}」を袋へ戻した`);
      }
      s.turn = 'move';
      keepDraw(s, p);
      return;
    }
    case 'draw': {
      if (s.turn !== 'move') throw new RuleError('今は引けません');
      const c = takeFromBag(s, p);
      if (!c) throw new RuleError('袋も捨て山も空です');
      p.drew = true;
      beginPending(s, p, c);
      return;
    }
    case 'play': {
      if (s.turn !== 'move') throw new RuleError('今は手札を出せません');
      const i = p.hand.findIndex(c => c.id === a.id);
      if (i < 0) throw new RuleError('手札にないタイルです');
      beginPending(s, p, p.hand.splice(i, 1)[0]);
      return;
    }
    case 'face': {
      if (s.turn !== 'face' || !p.pending) throw new RuleError('面を選ぶ場面ではありません');
      if (a.side === 'back') placeBack(s, p); else if (a.side === 'both') placeBoth(s, p, a.dir); else placeFront(s, p, a.dir);
      return;
    }
    case 'pick': {
      if (s.turn !== 'compare') throw new RuleError('選ぶ場面ではありません');
      const c = p.reveal.find(x => x.id === a.id);
      if (!c) throw new RuleError('めくったタイルから選んでください');
      p.discard.push(...p.reveal.filter(x => x !== c));
      p.reveal = [];
      placeDeferred(s, p); // 一石二鳥：見比べる自身を先に表で置いてから，選んだ1枚を使う
      beginPending(s, p, c);
      return;
    }
    case 'letgo': {
      if (s.turn !== 'letgo') throw new RuleError('今は選べません');
      if (a.id !== null) {
        const i = p.discard.findIndex(c => c.id === a.id);
        if (i < 0) throw new RuleError('捨て山にないタイルです');
        const c = p.discard[i];
        if (!canDropAt(c.kind, p.pos.x)) throw new RuleError(`${TILES[c.kind].name}は理性${TILES[c.kind].dropNeed}以上の列でないと排除できません`);
        p.discard.splice(i, 1);
        p.removed++;
        p.gone.push(c);
        s.log.push(`${p.name}：手放すで捨て山の「${TILES[c.kind].name}」を排除`);
      }
      s.turn = 'move';
      placeDeferred(s, p);
      return;
    }
    case 'stop': {
      if (s.turn !== 'move') throw new RuleError('今は止められません');
      if (mustDraw(p)) throw new RuleError('少なくとも1枚は袋から引いてください');
      s.turn = 'resolve';
      return;
    }
    case 'flush': {
      if (s.turn !== 'resolve') throw new RuleError('まだ止まっていません');
      const fx = hereFx(p);
      if (fx.kind !== 'buy') throw new RuleError('額のマスでしか流せません');
      if (!s.favQueue.length) throw new RuleError('山が空です');
      if (p.flushSpent + FLUSH_COST > fx.amount) throw new RuleError('額が足りません');
      s.favQueue.push(...s.favShown);
      s.favShown = s.favQueue.splice(0, FAV_DISPLAY);
      p.flushSpent += FLUSH_COST;
      s.log.push(`${p.name}：お気に入りの並びを流した →「${s.favShown.map(k => TILES[k].name).join('」「')}」`);
      return;
    }
    case 'resolve': {
      if (s.turn !== 'resolve') throw new RuleError('まだ止まっていません');
      resolve(s, p, a);
      return;
    }
  }
}

function resolve(s: State, p: Player, a: { buy: Kind[]; remove: number[]; keep?: number[] }): void {
  const fx = hereFx(p);
  // 取得
  if (fx.kind !== 'buy' && a.buy.length) throw new RuleError('額のマスでしか取得できません');
  let total = 0;
  const need: Partial<Record<Kind, number>> = {};
  for (const k of a.buy) {
    const d = TILES[k];
    if (!d || d.cost === null) throw new RuleError('市場にないタイルです');
    if (d.perm) {
      if (!s.favShown.includes(k)) throw new RuleError(`${d.name}は並んでいません`);
      if (p.perms.includes(k) || a.buy.filter(x => x === k).length > 1) throw new RuleError('同じお気に入りは1枚まで');
      if (!canBuyAt(k, p.pos.x)) throw new RuleError(d.calmNeed ? `${d.name}は理性${d.calmNeed}以上の列でないと取得できません` : `${d.name}は衝動${d.buyNeed}以上の列でないと取得できません`);
    } else need[k] = (need[k] ?? 0) + 1;
    total += d.cost;
  }
  for (const [k, n] of Object.entries(need)) if ((s.market[k as Kind] ?? 0) < n!) throw new RuleError(`${TILES[k as Kind].name}は売り切れです`);
  if (total + p.flushSpent > fx.amount && a.buy.length) throw new RuleError(`額${fx.amount}を超えています${p.flushSpent ? `（流すのに${p.flushSpent}使用）` : ''}`);
  // 排除
  const ids = [...new Set(a.remove)];
  const fromBoard = ids.map(id => p.placed.find(c => c.id === id)).filter(Boolean) as Tile[];
  const fromDiscard = ids.map(id => p.discard.find(c => c.id === id)).filter(Boolean) as Tile[];
  if (fromBoard.length + fromDiscard.length !== ids.length) throw new RuleError('排除できるのは，この手番に盤へ置いたタイルだけです（脇のタイルと手札は排除できません）');
  if (ids.length) {
    if (fx.kind !== 'remove') throw new RuleError('量のマスでしか排除できません');
    const hard = [...fromBoard, ...fromDiscard].find(c => !canDropAt(c.kind, p.pos.x));
    if (hard) throw new RuleError(`${TILES[hard.kind].name}は理性${TILES[hard.kind].dropNeed}以上の列でないと排除できません`);
    if (fromDiscard.length > discardLimit(p, fx)) throw new RuleError('捨て山から排除できる枚数を超えています');
    if (removeLoad(fromBoard, fromDiscard, freeDiscards(p, fx)) > fx.amount) throw new RuleError(`重さの合計が量${fx.amount}を超えています`);
  }

  const parts = [`${p.name}：${fx.kind === 'buy' ? `額${fx.amount}` : fx.kind === 'remove' ? `量${fx.amount}` : '効果なし'}で止まった`];
  for (const k of a.buy) {
    if (isPerm(k)) {
      p.perms.push(k);
      if (s.favLeft) s.favLeft[k] = (s.favLeft[k] ?? 1) - 1;
      if ((s.favLeft?.[k] ?? 0) <= 0) {
        s.favShown = s.favShown.filter(x => x !== k);
        if (s.favQueue.length) s.favShown.push(s.favQueue.shift()!);
      }
    } else {
      s.market[k]!--;
      p.bag.push({ id: s.nextId++, kind: k });
    }
    p.bought++;
  }
  if (a.buy.length) parts.push(`取得 ${a.buy.map(k => TILES[k].name).join('・')}`);
  if (ids.length) {
    const gone = new Set(ids);
    p.gone.push(...[...fromBoard, ...fromDiscard].map(c => ({ id: c.id, kind: c.kind })));
    p.placed = p.placed.filter(c => !gone.has(c.id));
    p.discard = p.discard.filter(c => !gone.has(c.id));
    p.removed += ids.length;
    parts.push(`${ids.length}枚排除（${[...fromBoard, ...fromDiscard].map(c => TILES[c.kind].name).join('・')}）`);
  }
  s.log.push(parts.join(' / '));
  endTurn(s, p);
}

function endTurn(s: State, p: Player): void {
  // 脇のタイルは捨て山へ
  p.discard.push(...p.aside);
  p.aside = [];
  // 残った手札は捨て山へ
  p.discard.push(...p.hand);
  p.hand = [];
  p.discard.push(...p.placed.map(c => ({ id: c.id, kind: c.kind })));
  p.placed = [];
  p.pos = { x: 0, y: 0 };
  p.drew = false;
  p.firstBonus = 0;
  p.flushSpent = 0;
  if (ownedTiles(p).length === 0 && !p.finished) {
    p.finished = true;
    s.log.push(`★ ${p.name}が片付けを終えた！`);
  }
  // 次の人へ（ラウンドの最後なら終了の判定．練習用の playOut では，終えた人を飛ばして全員が終えるまで続ける）
  for (;;) {
    if (s.current + 1 >= s.players.length) {
      const done = s.players.map((q, i) => ({ q, i })).filter(x => x.q.finished);
      if (done.length && (!s.playOut || done.length === s.players.length || s.round >= MAX_ROUNDS)) {
        const best = Math.max(...done.map(x => x.q.removed));
        let win = done.filter(x => x.q.removed === best);
        const fc = Math.max(...win.map(x => favCost(x.q)));
        win = win.filter(x => favCost(x.q) === fc);
        s.winners = win.map(x => x.i);
        s.phase = 'over';
        s.log.push(`ゲーム終了：${s.winners.map(i => s.players[i].name).join('・')}の${s.winners.length > 1 ? '共同勝利' : '勝利'}`);
        return;
      }
      if (s.round >= MAX_ROUNDS) {
        s.phase = 'over';
        s.log.push('ゲーム終了：規定ラウンドに達したため引き分け');
        return;
      }
      s.round++;
      s.current = 0;
    } else s.current++;
    if (!(s.playOut && s.players[s.current].finished)) break;
  }
  // 手番の初め：掘り出し物（捨て山から1枚を袋へ戻すか選ぶ）→ とっておき（袋から1枚引いて手札へ）
  const q = s.players[s.current];
  if (q.perms.includes('DIG') && q.discard.length) s.turn = 'dig';
  else { s.turn = 'move'; keepDraw(s, q); }
}

/** とっておき：手番の初めに，袋から1枚引いて手札に持つ */
function keepDraw(s: State, p: Player): void {
  if (!p.perms.includes('KEEP')) return;
  const c = takeFromBag(s, p);
  if (c) p.hand.push(c);
}
