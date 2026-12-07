// オーバーレイ版 v0.10案（宣言版・試作）のルール．設計図：Memories/01_BoardGames/ミニマリスト_オーバーレイ版_設計図_v0.10案_宣言版.md
//   盤：6×6．START は左下 (0,0)．進むのは ↑（y+1）と →（x+1）だけ．毎手番 START から
//   個人盤は両面：物欲の面（宣言の前．取得だけ）と捨欲の面（宣言のあと．排除だけ）
//   縦の段＝「どれだけ」（額・量），横の列＝「何枚まで」
//   ためらい：動かずに，その場で止まる．止まったら枚数は1．止めたためらいはその手番に捨てられない．手札から出せば止まらない
//   仕切り直し（この試作で足した保証）：何も取得も排除もしなかった手番のあと，次の手番の初めに1枚引いて手札に持つ
//   壁（切り替え rules.walls．2026-12-07 の案）：排除した初期タイルは，黒い面にして，その手番に止まったマスに置く．そのマスは壁（入れない）．
//     START で止まったときは START の右のマス（すでに壁なら上．両方壁なら右に重ねる）．手番をパスすると，壁のタイルを1枚取り除ける（詰み防止）

import { DELTA, Dir, FAVS, Kind, MARKET_TILES, STARTING_BAG, TILES, isPerm } from './tiles';
import { nextRandom } from '../engine/rng';

export const SIZE = 6;
/** 段ごとの額（物欲の面）・量（捨欲の面），列ごとの枚数（両面） */
// 2026-12-07：額 1・2・3・4・5・6 → 2・2・3・4・5・6（ためらいが進まなくなり，1枚目のためらいが START で止まる．額1だと何も買えない手番が出たため）
export const BUY_ROW = [2, 2, 3, 4, 5, 6];
// 2026-12-07：量 1・1・2・3・4・5 → 1・1・2・2・3・4，枚数 1・2・2・3・3・4 → 1・1・2・2・3・3（ボット同士だと1手番に何枚も片付いて，試合が短すぎた）
// 2026-12-07（2回目）：遠くのマスだけ高くした．量 1・1・2・2・3・4 → 1・1・2・3・5・7，枚数 1・1・2・2・3・3 → 1・1・2・3・4・5
//   近く＝構築しない人の速さ，遠く＝構築した人の上限．ためらいが進まないので，遠くは買ったタイルでしか届かない
//   （6ラウンド目以降に宣言する人の勝率 6.7% → 24.7%．2ラウンド目に宣言する人は 3% のまま）
export const REMOVE_ROW = [1, 1, 2, 3, 5, 7];
export const COUNT_COL = [1, 1, 2, 3, 4, 5];
/** 全部出し：止めたときに袋も捨て山も空なら，量に足す数 */
export const ALL_OUT_BONUS = 2;
/** このラウンドの終わりまでにだれも終えなければ，残りの枚数が少ない人の勝ち */
export const MAX_ROUNDS = 20;

/** 試すための切り替え（既定は DEFAULT_RULES） */
export interface Rules {
  /** 仕切り直し：何も取得も排除もしなかった手番のあと，次の手番の初めに袋から1枚引いて手札に持つ */
  regroup: boolean;
  /** 後手の初手のおまけ（true：SEAT_BONUS_4P．いまは全員 0．数の並びなら席ごとの値） */
  seatBonus: boolean | number[];
  /** 打ち切りのラウンド */
  maxRounds: number;
  /** 壁：排除した初期タイルを，黒い面にして止まったマスに置く（そのマスには入れなくなる）．手番をパスすると壁のタイルを1枚取り除ける */
  walls: boolean;
}
export const DEFAULT_RULES: Rules = { regroup: true, seatBonus: true, maxRounds: MAX_ROUNDS, walls: false };

// ---- 盤 ----

export interface Pos { x: number; y: number }
/** 盤の面：want＝物欲の面（宣言の前），purge＝捨欲の面（宣言のあと） */
export type Side = 'want' | 'purge';
/** 止まったマスの効果：amount＝額か量，count＝枚数 */
export interface Fx { kind: 'buy' | 'remove'; amount: number; count: number }
export const samePos = (a: Pos, b: Pos) => a.x === b.x && a.y === b.y;
export const inBoard = (p: Pos) => p.x >= 0 && p.x < SIZE && p.y >= 0 && p.y < SIZE;
export const step = (pos: Pos, dir: Dir): Pos => ({ x: pos.x + DELTA[dir][0], y: pos.y + DELTA[dir][1] });
/** 盤に印刷してある数字（その面で） */
export const printedFx = (side: Side, pos: Pos): Fx =>
  side === 'want' ? { kind: 'buy', amount: BUY_ROW[pos.y], count: COUNT_COL[pos.x] } : { kind: 'remove', amount: REMOVE_ROW[pos.y], count: COUNT_COL[pos.x] };

// ---- 状態 ----

export interface Tile { id: number; kind: Kind }
/** on：裏の効果を使ってから表で置いた（一石二鳥）．fromHand：手札から出した */
export interface Placed extends Tile { pos: Pos; on?: boolean; fromHand?: boolean }
export interface Pending extends Tile { fromHand: boolean }
/** 壁になった初期タイル（黒い面）．同じマスに重なることがある */
export interface WallTile extends Tile { pos: Pos }

/**
 * 手番の場面
 *   move：（手番の初めなら）宣言する・引く・手札から置く・止める／face：引いたタイルの表か裏か，向きを選ぶ
 *   letgo：手放すで捨て山から1枚を選ぶ／resolve：止まったマスの効果を使う
 */
export type Turn = 'move' | 'face' | 'letgo' | 'resolve';

export interface Player {
  name: string;
  isBot: boolean;
  botType?: string;
  /** 盤の面 */
  side: Side;
  /** 宣言したラウンド（まだなら null） */
  declaredRound: number | null;
  bag: Tile[];
  discard: Tile[];
  /** この手番に盤へ置いたタイル（置いた順） */
  placed: Placed[];
  /** この手番に脇へ置いたタイル（裏で使った） */
  aside: Tile[];
  hand: Tile[];
  /** 引いた（手札から出した）タイル：表か裏か，向きを選ぶところ */
  pending: Pending | null;
  /** 今いるマス */
  pos: Pos;
  /** ★お気に入り（宣言のときに選んだもの） */
  perms: Kind[];
  removed: number;
  /** 排除したタイル（終了時に見せる） */
  gone: Tile[];
  bought: number;
  finished: boolean;
  /** この手番に袋から1枚以上引いたか */
  drew: boolean;
  /** 手番の初め（まだ何もしていない）で，宣言できる */
  canDeclare: boolean;
  /** この手番に効いている裏の効果：ためらいを通り抜けられる残りの回数／何枚でも通り抜ける／数字に足す数／止めたためらいも捨てられる／捨て山からも選べる */
  passLeft: number;
  passAll: boolean;
  plus: number;
  bold: boolean;
  trashDay: boolean;
  /** この手番を止めたためらいの id（止められていなければ null） */
  stoppedBy: number | null;
  /** この手番に取得か排除をしたか */
  gained: boolean;
  /** 仕切り直し：次の手番の初めに1枚引いて手札に持つ */
  regroup: boolean;
  /** 一石二鳥：手放すの途中で，このあと表で置くタイルと向き */
  deferred: { tile: Pending; dir: Dir | null } | null;
  /** 後手の初手のおまけ：最初の手番だけ，止まったマスの額に足す */
  firstBonus: number;
  /** 壁（rules.walls）：盤に残っている黒いタイル．捨欲の面で，この人だけに効く */
  walls: WallTile[];
  /** 壁：この手番に手放すで排除した初期タイル（止まったマスに置くまで持っておく） */
  wallDebt: Tile[];
  /** 手番の初めで，まだ何もしていない（パスできる） */
  fresh: boolean;
}

export interface State {
  players: Player[];
  /** 市場の在庫 */
  market: Partial<Record<Kind, number>>;
  /** ★お気に入りの残り */
  favLeft: Partial<Record<Kind, number>>;
  current: number;
  round: number;
  phase: 'play' | 'over';
  turn: Turn;
  winners: number[];
  log: string[];
  rng: number;
  nextId: number;
  rules: Rules;
  /** 練習・学習用：だれかが終えても，全員が終えるまで続ける（終えた人の手番は飛ばす） */
  playOut?: boolean;
}

export type Action =
  /** ミニマリスト宣言：盤を捨欲の面に裏返し，★を1つ選ぶ（残っていなければ null） */
  | { type: 'declare'; fav: Kind | null }
  | { type: 'draw' }
  /** 手札のタイルを出す（そのあと面・向きを選ぶ） */
  | { type: 'play'; id: number }
  /** 表で置く．dir が null なら動かない（動かないタイル，または盤の端で進めないとき） */
  | { type: 'face'; side: 'front'; dir: Dir | null }
  | { type: 'face'; side: 'back' }
  /** 一石二鳥：裏の効果を使ってから，表で置く */
  | { type: 'face'; side: 'both'; dir: Dir | null }
  /** 手放す：捨て山から排除する1枚（null は排除しない） */
  | { type: 'letgo'; id: number | null }
  | { type: 'stop' }
  /** 壁：手番をパスして，そのマスの壁のタイルを1枚取り除く（手番の初めだけ） */
  | { type: 'pass'; x: number; y: number }
  | { type: 'resolve'; buy: Kind[]; remove: number[] };

export class RuleError extends Error {}

/**
 * 後手の初手のおまけ（最初の手番だけ，額に足す）．2026-12-07：いまの決まり（ためらいは進まない・一番下の段は額2）では，**おまけなしが一番平ら**だったので，なしにした．
 * 4人戦の席ごとの勝率（各 800 試合）：なし 24.3 / 25.4 / 25.5 / 24.9，4番手だけ +1 20.6 / 20.2 / 21.8 / 37.4，3・4番手 +1 14.9 / 18.7 / 30.0 / 36.4，+1・+2 14.5 / 19.0 / 29.8 / 36.8
 * （+1 があると初手で額3に届き，手放すを1手番目に買える）．比べるときは rules.seatBonus に席ごとの数の並びを渡す
 */
export const SEAT_BONUS_4P = [0, 0, 0, 0];
export const seatBonusOf = (seat: number, n: number) => (n === 4 ? SEAT_BONUS_4P[seat] ?? 0 : 0);
/** ★の在庫：4人までは各1枚，5〜6人は各2枚 */
export const favCopiesOf = (n: number) => (n <= 4 ? 1 : 2);

export function newGame(setup: { name: string; isBot?: boolean; botType?: string }[], seed: number, rules: Partial<Rules> = {}): State {
  const r: Rules = { ...DEFAULT_RULES, ...rules };
  const s: State = { players: [], market: {}, favLeft: {}, current: 0, round: 1, phase: 'play', turn: 'move', winners: [], log: [], rng: seed, nextId: 1, rules: r };
  for (const k of MARKET_TILES) s.market[k] = Math.max(2, setup.length);
  for (const k of FAVS) s.favLeft[k] = favCopiesOf(setup.length);
  for (const p of setup) {
    const bag: Tile[] = [];
    for (const [k, n] of STARTING_BAG) for (let i = 0; i < n; i++) bag.push({ id: s.nextId++, kind: k });
    const seat = s.players.length;
    s.players.push({
      name: p.name, isBot: !!p.isBot, botType: p.botType, side: 'want', declaredRound: null,
      bag, discard: [], placed: [], aside: [], hand: [], pending: null, pos: { x: 0, y: 0 }, perms: [], removed: 0, gone: [], bought: 0, finished: false,
      drew: false, canDeclare: false, walls: [], wallDebt: [], fresh: false, passLeft: 0, passAll: false, plus: 0, bold: false, trashDay: false, stoppedBy: null, gained: false, regroup: false, deferred: null,
      firstBonus: Array.isArray(r.seatBonus) ? r.seatBonus[seat] ?? 0 : r.seatBonus ? seatBonusOf(seat, setup.length) : 0,
    });
  }
  s.log.push('ゲーム開始');
  beginTurn(s, s.players[0]);
  return s;
}

// ---- 手番の中で使う計算（画面・ボットからも使う） ----

/** 持ち物の全部（★お気に入りは数えない） */
export const ownedTiles = (p: Player): Tile[] => [...p.bag, ...p.discard, ...p.placed, ...p.aside, ...p.hand, ...(p.pending ? [p.pending] : []), ...(p.deferred ? [p.deferred.tile] : [])];
/** まだ袋から引けるか（袋が空なら捨て山を戻して引く） */
export const canDraw = (p: Player) => p.bag.length > 0 || p.discard.length > 0;
/** 止める前に，袋から1枚引く必要があるか */
export const mustDraw = (p: Player) => !p.drew && canDraw(p);
/** 初期の袋のタイルか（排除すると壁になる） */
export const isInitial = (k: Kind) => STARTING_BAG.some(x => x[0] === k);
/** そのマスが壁か（黒いタイルが1枚でもある） */
export const isWall = (p: Player, pos: Pos) => p.walls.some(w => samePos(w.pos, pos));
/** 壁のあるマスと，重なっている枚数 */
export function wallCells(p: Player): { pos: Pos; n: number }[] {
  const out: { pos: Pos; n: number }[] = [];
  for (const w of p.walls) { const c = out.find(o => samePos(o.pos, w.pos)); if (c) c.n++; else out.push({ pos: { ...w.pos }, n: 1 }); }
  return out;
}
/** その種類のタイルが，今いるマスから進める向き（盤の外と壁には進めない） */
export const openDirs = (p: Player, kind: Kind): Dir[] => TILES[kind].dirs.filter(d => { const n = step(p.pos, d); return inBoard(n) && !isWall(p, n); });
/**
 * 壁：いま止まって初期タイルを排除したら，黒いタイルを置くマス．
 * 止まったマス．START なら右のマス（すでに壁なら上のマス．両方壁なら右に重ねる）
 */
export function wallSpot(p: Player): Pos {
  if (p.pos.x !== 0 || p.pos.y !== 0) return { ...p.pos };
  const right = { x: 1, y: 0 }, up = { x: 0, y: 1 };
  return !isWall(p, right) ? right : !isWall(p, up) ? up : right;
}
/** 壁：いまパスして壁のタイルを取り除けるか（捨欲の面で，手番の初め） */
export const canPass = (s: State, p: Player) => s.rules.walls && s.turn === 'move' && p.fresh && p.walls.length > 0;
/** その種類のタイルを，いま裏で使えるか（緑の2種と思い切りの裏は，宣言のあとだけ） */
export const backUsable = (p: Player, kind: Kind) => { const b = TILES[kind].back; return !!b && (!b.purgeOnly || p.side === 'purge'); };
/** 全部出し：捨欲の面で，袋も捨て山も空（持ち物を全部並べた手番） */
export const allOut = (p: Player) => p.side === 'purge' && p.bag.length === 0 && p.discard.length === 0;
/** 排除で捨て山のタイルも選べるか（ゴミの日・★大容量ゴミ袋） */
export const canPickDiscard = (p: Player) => p.side === 'purge' && (p.trashDay || p.perms.includes('BAG'));
/** 止めたためらいも捨てられるか（思い切り・全部出し） */
export const canDropStopper = (p: Player) => p.bold || allOut(p);

/** そのマスで止まったときの効果（脇の効果・全部出し・初手のおまけ込み．ためらいで止められていれば枚数は1） */
export function fxAt(p: Player, pos: Pos): Fx {
  const fx = printedFx(p.side, pos);
  const amount = fx.amount + p.plus + (p.side === 'want' ? p.firstBonus : allOut(p) ? ALL_OUT_BONUS : 0);
  return { kind: fx.kind, amount, count: p.stoppedBy !== null ? 1 : fx.count };
}
export const hereFx = (p: Player): Fx => fxAt(p, p.pos);
/** 止まったときに排除で選べるタイル（盤のタイル＋選べるなら捨て山．止めたためらいは，思い切りか全部出しが無ければ除く） */
export function removable(p: Player): Tile[] {
  if (p.side !== 'purge') return [];
  const board = p.placed.filter(c => c.id !== p.stoppedBy || canDropStopper(p));
  return canPickDiscard(p) ? [...board, ...p.discard] : board;
}
/** いま選べる★お気に入り */
export const favChoices = (s: State): Kind[] => FAVS.filter(k => (s.favLeft[k] ?? 0) > 0);

// ---- 袋 ----

/** 袋から1枚（無作為に）．袋が空なら捨て山を戻す */
function takeFromBag(s: State, p: Player): Tile | null {
  if (!p.bag.length) {
    if (!p.discard.length) return null;
    p.bag = p.discard;
    p.discard = [];
  }
  return p.bag.splice(Math.floor(nextRandom(s) * p.bag.length), 1)[0];
}

/**
 * ボットの先読み・テスト用：袋（空なら捨て山を戻した袋）から，指定した種類のタイルを「引いた」ことにして進める．
 * 部屋（applyAction）からは呼ばれない．乱数は使わない
 */
export function drawKind(s: State, seat: number, kind: Kind): void {
  const p = s.players[seat];
  if (s.turn !== 'move') throw new RuleError('今は引けません');
  if (!p.bag.length) { p.bag = p.discard; p.discard = []; }
  const i = p.bag.findIndex(c => c.kind === kind);
  if (i < 0) throw new RuleError('袋にない種類です');
  p.drew = true;
  p.canDeclare = false;
  p.fresh = false;
  beginPending(s, p, { ...p.bag.splice(i, 1)[0], fromHand: false });
}

// ---- 置く ----

/** 引いた（手札から出した）タイル：選ぶことが無ければそのまま表で置く */
function beginPending(s: State, p: Player, tile: Pending): void {
  p.pending = tile;
  const open = openDirs(p, tile.kind);
  if (!backUsable(p, tile.kind) && open.length <= 1) placeFront(s, p, open[0] ?? null);
  else s.turn = 'face';
}

/** 向きの確かめ：進める向きがあるなら，その中から選ぶ．無ければ動かない（null） */
function checkDir(p: Player, kind: Kind, dir: Dir | null): void {
  const open = openDirs(p, kind);
  if (dir === null) { if (open.length) throw new RuleError('進める向きを選んでください'); }
  else if (!open.includes(dir)) throw new RuleError('その向きには出られません');
}

/** 表：今いるマスに置き，矢印の向きへ1マス進む（進めなければ動かない） */
function placeFront(s: State, p: Player, dir: Dir | null): void {
  const tile = p.pending!;
  checkDir(p, tile.kind, dir);
  p.pending = null;
  placeTile(s, p, tile, dir, false);
}

/** 盤に置いて進む．袋から引いたためらいは止まる（決心・勢いが効いていれば止まらない）．手札から出したためらいは止まらない */
function placeTile(s: State, p: Player, tile: Pending, dir: Dir | null, on: boolean): void {
  const c: Placed = { id: tile.id, kind: tile.kind, pos: { ...p.pos } };
  if (on) c.on = true;
  if (tile.fromHand) c.fromHand = true;
  p.placed.push(c);
  if (dir) p.pos = step(p.pos, dir);
  s.turn = 'move';
  if (tile.kind !== 'HES') return;
  if (tile.fromHand) { s.log.push(`${p.name}：手札のためらいを出した（止まらない）`); return; }
  if (p.passAll) { s.log.push(`${p.name}：勢いでためらいを通り抜けた`); return; }
  if (p.passLeft > 0) { p.passLeft--; s.log.push(`${p.name}：決心でためらいを通り抜けた`); return; }
  p.stoppedBy = tile.id;
  s.turn = 'resolve';
}

/** 裏の効果を使う（手放すで捨て山から選ぶ場面に入ったら true） */
function useBack(s: State, p: Player, kind: Kind): boolean {
  const b = TILES[kind].back!;
  switch (b.type) {
    case 'pass1': p.passLeft += p.perms.includes('KAKUGO') ? 2 : 1; break;
    case 'passAll': p.passAll = true; break;
    case 'draw': for (let i = b.n ?? 1; i > 0; i--) { const c = takeFromBag(s, p); if (c) p.hand.push(c); } break;
    case 'trashday': p.trashDay = true; break;
    case 'plus': p.plus += b.n ?? 0; break;
    case 'bold': p.bold = true; break;
    case 'letgo': if (p.discard.length) { s.turn = 'letgo'; return true; } break;
  }
  return false;
}

/** 裏：脇に置いて効果を使う（動かない．この手番には排除できない） */
function placeBack(s: State, p: Player): void {
  const tile = p.pending!;
  if (!TILES[tile.kind].back) throw new RuleError('このタイルに裏はありません');
  if (!backUsable(p, tile.kind)) throw new RuleError('この裏の効果は，宣言のあとでないと使えません');
  p.aside.push({ id: tile.id, kind: tile.kind });
  p.pending = null;
  s.turn = 'move';
  useBack(s, p, tile.kind);
}

/** 一石二鳥：裏の効果を使ってから，表で置く */
function placeBoth(s: State, p: Player, dir: Dir | null): void {
  const tile = p.pending!;
  if (!p.perms.includes('BOTH')) throw new RuleError('一石二鳥を持っていません');
  if (!backUsable(p, tile.kind)) throw new RuleError('このタイルの裏は使えません');
  checkDir(p, tile.kind, dir);
  p.pending = null;
  if (useBack(s, p, tile.kind)) { p.deferred = { tile, dir }; return; }
  placeTile(s, p, tile, dir, true);
}

/** 一石二鳥：手放すが済んだので，取っておいたタイルを表で置く */
function placeDeferred(s: State, p: Player): void {
  if (!p.deferred) return;
  const { tile, dir } = p.deferred;
  p.deferred = null;
  placeTile(s, p, tile, dir, true);
}

// ---- 手番 ----

/** 手番の初め：宣言できる（まだの人）．仕切り直し・★とっておきで手札を引く */
function beginTurn(s: State, p: Player): void {
  s.turn = 'move';
  p.fresh = true;
  p.canDeclare = p.side === 'want';
  if (p.regroup) {
    p.regroup = false;
    const c = takeFromBag(s, p);
    if (c) { p.hand.push(c); s.log.push(`${p.name}：仕切り直しで1枚引いて手札に持った`); }
  }
  if (p.perms.includes('KEEP')) { const c = takeFromBag(s, p); if (c) p.hand.push(c); }
}

export function applyAction(s: State, seat: number, a: Action): void {
  if (s.phase !== 'play') throw new RuleError('ゲームは終了しています');
  if (seat !== s.current) throw new RuleError('あなたの手番ではありません');
  const p = s.players[seat];
  switch (a.type) {
    case 'declare': {
      if (s.turn !== 'move' || !p.canDeclare) throw new RuleError('宣言できるのは，自分の手番の初め（引く前）だけです');
      const choices = favChoices(s);
      if (a.fav === null) { if (choices.length) throw new RuleError('★を1つ選んでください'); }
      else if (!choices.includes(a.fav)) throw new RuleError('その★は残っていません');
      p.side = 'purge';
      p.declaredRound = s.round;
      p.canDeclare = false;
      if (a.fav) { p.perms.push(a.fav); s.favLeft[a.fav]!--; }
      s.log.push(`◆ ${p.name}がミニマリスト宣言！${a.fav ? `（★${TILES[a.fav].name}）` : ''}`);
      if (a.fav === 'KEEP') { const c = takeFromBag(s, p); if (c) p.hand.push(c); }
      return;
    }
    case 'draw': {
      if (s.turn !== 'move') throw new RuleError('今は引けません');
      const c = takeFromBag(s, p);
      if (!c) throw new RuleError('袋も捨て山も空です');
      p.drew = true;
      p.canDeclare = false;
      p.fresh = false;
      beginPending(s, p, { ...c, fromHand: false });
      return;
    }
    case 'play': {
      if (s.turn !== 'move') throw new RuleError('今は手札を出せません');
      const i = p.hand.findIndex(c => c.id === a.id);
      if (i < 0) throw new RuleError('手札にないタイルです');
      p.canDeclare = false;
      p.fresh = false;
      beginPending(s, p, { ...p.hand.splice(i, 1)[0], fromHand: true });
      return;
    }
    case 'face': {
      if (s.turn !== 'face' || !p.pending) throw new RuleError('面を選ぶ場面ではありません');
      if (a.side === 'back') placeBack(s, p); else if (a.side === 'both') placeBoth(s, p, a.dir); else placeFront(s, p, a.dir);
      return;
    }
    case 'letgo': {
      if (s.turn !== 'letgo') throw new RuleError('今は選べません');
      if (a.id !== null) {
        const i = p.discard.findIndex(c => c.id === a.id);
        if (i < 0) throw new RuleError('捨て山にないタイルです');
        const c = p.discard.splice(i, 1)[0];
        p.removed++;
        p.gone.push(c);
        p.gained = true;
        if (s.rules.walls && isInitial(c.kind)) p.wallDebt.push(c);
        s.log.push(`${p.name}：手放すで捨て山の「${TILES[c.kind].name}」を排除`);
      }
      s.turn = 'move';
      placeDeferred(s, p);
      return;
    }
    case 'stop': {
      if (s.turn !== 'move') throw new RuleError('今は止められません');
      if (mustDraw(p)) throw new RuleError('少なくとも1枚は袋から引いてください');
      p.canDeclare = false;
      p.fresh = false;
      s.turn = 'resolve';
      return;
    }
    case 'pass': {
      if (!s.rules.walls) throw new RuleError('このルールではパスできません');
      if (s.turn !== 'move' || !p.fresh) throw new RuleError('パスできるのは，自分の手番の初め（引く前）だけです');
      let i = -1;
      for (let k = p.walls.length - 1; k >= 0; k--) if (p.walls[k].pos.x === a.x && p.walls[k].pos.y === a.y) { i = k; break; }
      if (i < 0) throw new RuleError('そのマスに壁はありません');
      p.walls.splice(i, 1);
      p.gained = true; // パスは仕切り直しの対象にしない
      s.log.push(`${p.name}：手番をパスして，壁を1枚取り除いた（${isWall(p, a) ? 'まだ壁が残っている' : 'マスが空いた'}）`);
      endTurn(s, p);
      return;
    }
    case 'resolve': {
      if (s.turn !== 'resolve') throw new RuleError('まだ止まっていません');
      resolve(s, p, a);
      return;
    }
  }
}

function resolve(s: State, p: Player, a: { buy: Kind[]; remove: number[] }): void {
  const fx = hereFx(p);
  const stopped = p.stoppedBy !== null;
  const parts = [`${p.name}：${fx.kind === 'buy' ? '額' : '量'}${fx.amount}・${fx.count}枚まで${stopped ? '（ためらいで止まった）' : ''}`];
  if (fx.kind === 'buy') {
    // 取得（物欲の面）
    if (a.remove.length) throw new RuleError('宣言の前は排除できません');
    if (a.buy.length > fx.count) throw new RuleError(`取得できるのは${fx.count}枚までです`);
    let total = 0;
    const need: Partial<Record<Kind, number>> = {};
    for (const k of a.buy) {
      const d = TILES[k];
      if (!d || d.cost === null || isPerm(k)) throw new RuleError('市場にないタイルです');
      need[k] = (need[k] ?? 0) + 1;
      total += d.cost;
    }
    for (const [k, n] of Object.entries(need)) if ((s.market[k as Kind] ?? 0) < n!) throw new RuleError(`${TILES[k as Kind].name}は売り切れです`);
    if (total > fx.amount) throw new RuleError(`額${fx.amount}を超えています`);
    for (const k of a.buy) { s.market[k]!--; p.bag.push({ id: s.nextId++, kind: k }); p.bought++; }
    if (a.buy.length) { p.gained = true; parts.push(`取得 ${a.buy.map(k => TILES[k].name).join('・')}`); }
  } else {
    // 排除（捨欲の面）
    if (a.buy.length) throw new RuleError('宣言のあとは取得できません');
    const ids = [...new Set(a.remove)];
    if (ids.length > fx.count) throw new RuleError(`排除できるのは${fx.count}枚までです`);
    const pool = removable(p);
    const picked = ids.map(id => pool.find(c => c.id === id));
    if (picked.some(c => !c)) {
      if (ids.includes(p.stoppedBy ?? -1)) throw new RuleError('止められたためらいは，この手番には捨てられません');
      throw new RuleError('排除できるのは，この手番に盤へ置いたタイルだけです（脇のタイルと手札は排除できません）');
    }
    const tiles = picked as Tile[];
    const load = tiles.reduce((n, c) => n + TILES[c.kind].weight, 0);
    if (load > fx.amount) throw new RuleError(`重さの合計が量${fx.amount}を超えています`);
    if (ids.length) {
      const gone = new Set(ids);
      p.gone.push(...tiles.map(c => ({ id: c.id, kind: c.kind })));
      p.placed = p.placed.filter(c => !gone.has(c.id));
      p.discard = p.discard.filter(c => !gone.has(c.id));
      p.removed += ids.length;
      p.gained = true;
      parts.push(`${ids.length}枚排除（${tiles.map(c => TILES[c.kind].name).join('・')}）`);
    }
    // 壁：この手番に排除した初期タイル（手放すで排除したものも）を，黒い面にして止まったマスに置く
    if (s.rules.walls) {
      const black = [...p.wallDebt, ...tiles.filter(c => isInitial(c.kind))];
      if (black.length) {
        const spot = wallSpot(p);
        p.walls.push(...black.map(c => ({ id: c.id, kind: c.kind, pos: { ...spot } })));
        parts.push(`壁 ${black.length}枚（${spot.x === p.pos.x && spot.y === p.pos.y ? '止まったマス' : 'START の隣'}）`);
      }
    }
  }
  s.log.push(parts.join(' / '));
  endTurn(s, p);
}

function endTurn(s: State, p: Player): void {
  // 脇・残った手札・盤のタイルは捨て山へ
  p.discard.push(...p.aside, ...p.hand, ...p.placed.map(c => ({ id: c.id, kind: c.kind })));
  p.aside = [];
  p.hand = [];
  p.placed = [];
  p.pos = { x: 0, y: 0 };
  p.drew = false;
  p.canDeclare = false;
  p.fresh = false;
  p.wallDebt = [];
  p.firstBonus = 0;
  p.passLeft = 0;
  p.passAll = false;
  p.plus = 0;
  p.bold = false;
  p.trashDay = false;
  p.stoppedBy = null;
  if (ownedTiles(p).length === 0 && !p.finished) {
    p.finished = true;
    s.log.push(`★ ${p.name}が片付けを終えた！`);
  }
  // 仕切り直し：何も取得も排除もしなかった手番のあと
  p.regroup = s.rules.regroup && !p.gained && !p.finished;
  if (p.regroup) s.log.push(`${p.name}：何も得られなかった → 仕切り直し（次の手番の初めに手札+1）`);
  p.gained = false;
  // 次の人へ（ラウンドの最後なら終了の判定．練習用の playOut では，終えた人を飛ばして全員が終えるまで続ける）
  for (;;) {
    if (s.current + 1 >= s.players.length) {
      const all = s.players.map((q, i) => ({ q, i }));
      const done = all.filter(x => x.q.finished);
      const capped = s.round >= s.rules.maxRounds;
      if (done.length && (!s.playOut || done.length === s.players.length || capped)) {
        const best = Math.max(...done.map(x => x.q.removed));
        return finish(s, done.filter(x => x.q.removed === best).map(x => x.i), '');
      }
      if (capped) {
        // だれも終えていない：残りの枚数が少ない人．同じなら排除した枚数が多い人
        const least = Math.min(...all.map(x => ownedTiles(x.q).length));
        const few = all.filter(x => ownedTiles(x.q).length === least);
        const best = Math.max(...few.map(x => x.q.removed));
        return finish(s, few.filter(x => x.q.removed === best).map(x => x.i), `（${s.rules.maxRounds}ラウンドでだれも終えなかったので，残りの枚数で）`);
      }
      s.round++;
      s.current = 0;
    } else s.current++;
    if (!(s.playOut && s.players[s.current].finished)) break;
  }
  beginTurn(s, s.players[s.current]);
}

function finish(s: State, winners: number[], note: string): void {
  s.winners = winners;
  s.phase = 'over';
  s.log.push(`ゲーム終了${note}：${winners.map(i => s.players[i].name).join('・')}の${winners.length > 1 ? '共同勝利' : '勝利'}`);
}
