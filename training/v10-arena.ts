// v0.10案（宣言版・試作）の対戦の土台：1試合を記録つきで回す／仕事を複数のプロセスで並べて回す
//   並列数は環境変数 JOBS（既定 6．この PC は 14 プロセスで不安定になったことがあるので上限 12）

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Action, Rules, State, applyAction, hereFx, inBoard, isInitial, isWall, newGame, ownedTiles, step, wallCells, wallSpot } from '../src/v10/engine';
import { SearchOpts, chooseSearch } from '../src/v10/search';
import { Evaluator, Params, counts, makeEvaluator } from '../src/v10/value';
import { Color, Kind, MARKET_TILES, TILES } from '../src/v10/tiles';

/** 何も得られなかった手番の原因：1枚目のためらいで止められた／それ以外でためらいに止められた／自分で止めた */
export type DeadCause = 'hesFirst' | 'hesLater' | 'self';
/** wall：何も得られなかった手番のうち，その手番に壁で進めなかったことがある手番（原因とは別に数える）．pass：パスした手番（dead には入れない） */
export interface DeadCount { turns: number; dead: number; hesFirst: number; hesLater: number; self: number; wall: number; pass: number }
const deadZero = (): DeadCount => ({ turns: 0, dead: 0, hesFirst: 0, hesLater: 0, self: 0, wall: 0, pass: 0 });

/** 1人ぶんの記録 */
export interface PRec {
  finished: boolean;
  /** 片付けを終えたラウンド（終えていなければ -1） */
  finishRound: number;
  /** 宣言したラウンド（していなければ -1）と選んだ★ */
  declaredRound: number;
  fav: Kind | null;
  left: number;
  leftKinds: Partial<Record<Kind, number>>;
  removed: number;
  bought: Partial<Record<Kind, number>>;
  /** 宣言したときの持ち物の枚数 */
  ownedAtDeclare: number;
  turns: number;
  draws: number;
  /** 何も得られなかった手番：宣言の前／あと，ラウンドの区切り（1〜5・6〜10・11〜）ごと */
  deadWant: DeadCount; deadPurge: DeadCount;
  deadByPhase: [DeadCount, DeadCount, DeadCount];
  /** ためらい：止められた手番／そのうち1枚目／決心・勢いで通り抜けた回数／手札から出した回数 */
  hesStops: number; hesFirst: number; hesPass: number; hesHand: number;
  /** 種類ごと：表で置いた回数・裏で使った回数・一石二鳥で両方使った回数 */
  faces: Partial<Record<Kind, [number, number, number]>>;
  /** 排除の内訳：盤から／手放すで／止まったマスで捨て山から */
  removedBy: { board: number; letgo: number; discard: number };
  removedKinds: Partial<Record<Kind, number>>;
  /** 止めたためらいを捨てた回数（思い切り・全部出し） */
  stopperDropped: number;
  /** 全部出しで止めた手番 */
  allOuts: number;
  /** ためらいを全部手放したラウンド（まだなら -1） */
  hesGone: number;
  /** 仕切り直しで手札を引いた回数 */
  regroups: number;
  /** 1手番に取得した枚数・額，排除した枚数の合計（手番の数で割る） */
  buyTurns: number; buyTiles: number; buyAmount: number; purgeTurns: number; purgeTiles: number;
  /** ラウンドの始めの持ち物の枚数 */
  ownedByRound: number[];
  /** あと何手番かの見積もり（終えた人は 0） */
  estLeft: number;
  // ---- 壁（rules.walls） ----
  /** 壁を置いた回数（止まって初期タイルを捨てた手番）ごと：START からの歩数・置いた枚数・ラウンド */
  wallPuts: { dist: number; n: number; round: number }[];
  /** 試合の終わりに残っている壁：マスの数・タイルの枚数 */
  wallCellsEnd: number; wallTilesEnd: number;
  /** パスしたラウンド */
  passRounds: number[];
  /** 捨欲の面の手番の初めに：START の上と右が両方壁だった回数／どちらか片方が壁だった回数 */
  sealedTurns: number; halfSealedTurns: number;
  /** 壁で進めなかった回数（置いたのに動けなかった．盤の端は数えない）／そういうことがあった手番の数 */
  wallBlocks: number; wallBlockTurns: number;
  /** 初期タイルを捨てたのに壁にならなかった枚数は無い（START でも隣に置く）．START で止まって壁を置いた回数 */
  wallAtStart: number;
}
export interface GRec { n: number; rounds: number; winners: number[]; capped: boolean; players: PRec[] }

/** 打ち方の検査用：席ごとの打ち方 */
export interface Style {
  /** 取得しない種類 */
  ban?: Kind[];
  /** この色（と灰）だけを買い，選べるならその色の★を選ぶ */
  color?: Color;
  /** このラウンドより前には宣言しない／このラウンド以降は必ず宣言する */
  declareMin?: number;
  declareForce?: number;
  favPrefer?: Kind;
}

export interface GameOpts {
  n: number;
  seed: number;
  /** 席ごとの評価関数の数値（1つだけなら全員同じ） */
  params: Params[];
  plies?: number;
  /** 全員が終えるまで続ける（調整用） */
  playOut?: boolean;
  rules?: Partial<Rules>;
  /** 席ごとの打ち方（検査用） */
  styles?: (Style | undefined)[];
}

const FAV_OF: Partial<Record<Color, Kind>> = { orange: 'KAKUGO', blue: 'KEEP', green: 'BAG', red: 'BOTH' };
const yardstick = makeEvaluator();
const evCache = new Map<string, Evaluator>();
export const evOf = (p: Params, walls = false) => { const k = (walls ? 'W' : '') + JSON.stringify(p); let e = evCache.get(k); if (!e) evCache.set(k, e = makeEvaluator(p, { walls })); return e; };

function styleOpts(st: Style | undefined): Partial<SearchOpts> {
  if (!st) return {};
  const ban = [...(st.ban ?? []), ...(st.color ? MARKET_TILES.filter(k => TILES[k].color !== st.color && TILES[k].color !== 'gray') : [])];
  return { ban, declareMin: st.declareMin, declareForce: st.declareForce, favPrefer: st.favPrefer ?? (st.color ? FAV_OF[st.color] : undefined) };
}

export function playGame(o: GameOpts): GRec {
  const s: State = newGame(Array.from({ length: o.n }, (_, i) => ({ name: `B${i}`, isBot: true })), o.seed, o.rules ?? {});
  s.playOut = !!o.playOut;
  const cap = s.rules.maxRounds;
  const evs = Array.from({ length: o.n }, (_, i) => evOf(o.params[i % o.params.length], s.rules.walls));
  const sts = Array.from({ length: o.n }, (_, i) => styleOpts(o.styles?.[i]));
  let rs = (o.seed ^ 0x9e3779b9) >>> 0;
  const rand = () => { rs = (rs + 0x6d2b79f5) | 0; let t = rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const recs: PRec[] = Array.from({ length: o.n }, () => ({
    finished: false, finishRound: -1, declaredRound: -1, fav: null, left: 0, leftKinds: {}, removed: 0, bought: {}, ownedAtDeclare: 0, turns: 0, draws: 0,
    deadWant: deadZero(), deadPurge: deadZero(), deadByPhase: [deadZero(), deadZero(), deadZero()],
    hesStops: 0, hesFirst: 0, hesPass: 0, hesHand: 0, faces: {}, removedBy: { board: 0, letgo: 0, discard: 0 }, removedKinds: {}, stopperDropped: 0, allOuts: 0, hesGone: -1, regroups: 0,
    buyTurns: 0, buyTiles: 0, buyAmount: 0, purgeTurns: 0, purgeTiles: 0, ownedByRound: [], estLeft: 0,
    wallPuts: [], wallCellsEnd: 0, wallTilesEnd: 0, passRounds: [], sealedTurns: 0, halfSealedTurns: 0, wallBlocks: 0, wallBlockTurns: 0, wallAtStart: 0,
  }));
  const face = (r: PRec, k: Kind, i: 0 | 1 | 2) => { (r.faces[k] ??= [0, 0, 0])[i]++; };
  const gone = (r: PRec, k: Kind) => { r.removedKinds[k] = (r.removedKinds[k] ?? 0) + 1; };
  let turnKey = '', turnDraws = 0, turnLetgo = 0, turnBlocked = 0, turnLetgoInit = 0;
  let guard = 0;
  while (s.phase === 'play' && guard++ < 200000) {
    const seat = s.current, p = s.players[seat], r = recs[seat], round = s.round;
    if (turnKey !== `${round}-${seat}`) {
      turnKey = `${round}-${seat}`; turnDraws = 0; turnLetgo = 0; turnBlocked = 0; turnLetgoInit = 0;
      r.ownedByRound[round] = ownedTiles(p).length;
      if (s.rules.walls && p.side === 'purge') {
        const up = isWall(p, { x: 0, y: 1 }), right = isWall(p, { x: 1, y: 0 });
        if (up && right) r.sealedTurns++; else if (up || right) r.halfSealedTurns++;
      }
    }
    const a: Action = chooseSearch(s, { ev: evs[seat], plies: o.plies ?? 2, rand, ...sts[seat] });
    const placedBefore = p.placed.length, pending = p.pending;
    if (a.type === 'declare') { r.declaredRound = round; r.fav = a.fav; r.ownedAtDeclare = ownedTiles(p).length; }
    if (a.type === 'draw') { r.draws++; turnDraws++; }
    if (a.type === 'letgo' && a.id !== null) { const k = p.discard.find(c => c.id === a.id)!.kind; r.removedBy.letgo++; turnLetgo++; if (isInitial(k)) turnLetgoInit++; gone(r, k); }
    if (a.type === 'pass') {
      // パス：手番として数える（何も得られなかった手番には入れず，別に数える）
      const phase = round <= 5 ? 0 : round <= 10 ? 1 : 2;
      for (const d of [r.deadPurge, r.deadByPhase[phase]]) { d.turns++; d.pass++; }
      r.passRounds.push(round);
      r.turns++;
    }
    if (a.type === 'resolve') {
      const fx = hereFx(p), stopped = p.stoppedBy !== null;
      const gained = a.buy.length > 0 || a.remove.length > 0 || turnLetgo > 0;
      const phase = round <= 5 ? 0 : round <= 10 ? 1 : 2;
      for (const d of [p.side === 'want' ? r.deadWant : r.deadPurge, r.deadByPhase[phase]]) {
        d.turns++;
        if (!gained) { d.dead++; d[stopped ? (turnDraws === 1 && p.placed.length === 1 ? 'hesFirst' : 'hesLater') : 'self']++; if (turnBlocked) d.wall++; }
      }
      if (turnBlocked) r.wallBlockTurns++;
      if (s.rules.walls && fx.kind === 'remove') {
        const black = turnLetgoInit + a.remove.filter(id => { const c = p.placed.find(x => x.id === id) ?? p.discard.find(x => x.id === id); return !!c && isInitial(c.kind); }).length;
        if (black) { const spot = wallSpot(p); r.wallPuts.push({ dist: spot.x + spot.y, n: black, round }); if (p.pos.x === 0 && p.pos.y === 0) r.wallAtStart++; }
      }
      if (fx.kind === 'buy') { r.buyTurns++; r.buyTiles += a.buy.length; r.buyAmount += fx.amount; }
      else {
        r.purgeTurns++; r.purgeTiles += a.remove.length + turnLetgo;
        if (p.bag.length === 0 && p.discard.length === 0) r.allOuts++;
      }
      for (const k of a.buy) r.bought[k] = (r.bought[k] ?? 0) + 1;
      for (const id of a.remove) {
        const onBoard = p.placed.find(c => c.id === id);
        if (onBoard) r.removedBy.board++; else r.removedBy.discard++;
        if (id === p.stoppedBy) r.stopperDropped++;
        gone(r, (onBoard ?? p.discard.find(c => c.id === id)!).kind);
      }
    }
    const handBefore = p.hand.length, regroupBefore = s.players.map(q => q.regroup);
    const posBefore = { ...p.pos };
    applyAction(s, seat, a);
    // 壁で進めなかった：置いたのに動かず，そのタイルの向きの先に（盤の中の）壁がある
    if (s.rules.walls && p.placed.length > placedBefore && p.pos.x === posBefore.x && p.pos.y === posBefore.y) {
      const c = p.placed[p.placed.length - 1];
      if (TILES[c.kind].dirs.some(d => { const n = step(posBefore, d); return inBoard(n) && isWall(p, n); })) { r.wallBlocks++; turnBlocked++; }
    }
    if (a.type === 'face' && pending) {
      face(r, pending.kind, a.side === 'front' ? 0 : a.side === 'back' ? 1 : 2);
      if (pending.kind === 'HES') {
        if (pending.fromHand) r.hesHand++;
        else if (s.turn === 'resolve') { r.hesStops++; if (turnDraws === 1 && p.placed.length === 1) r.hesFirst++; }
        else r.hesPass++;
      }
    } else if ((a.type === 'draw' || a.type === 'play') && !p.pending && p.placed.length > placedBefore) {
      // 選ぶことが無く，そのまま表で置かれた
      const c = p.placed[p.placed.length - 1];
      face(r, c.kind, 0);
      if (c.kind === 'HES') {
        if (c.fromHand) r.hesHand++;
        else if (s.turn === 'resolve') { r.hesStops++; if (turnDraws === 1 && p.placed.length === 1) r.hesFirst++; }
        else r.hesPass++;
      }
    }
    void handBefore;
    if (a.type === 'resolve') {
      r.turns++;
      if (p.finished && !r.finished) { r.finished = true; r.finishRound = round; }
      if (r.hesGone < 0 && !ownedTiles(p).some(c => c.kind === 'HES')) r.hesGone = round;
      // 次の人の仕切り直し（手番の初めに引いた）
      if (s.phase === 'play') { const q = s.current; if (regroupBefore[q] && !s.players[q].regroup) recs[q].regroups++; }
    } else if (a.type === 'letgo') {
      if (r.hesGone < 0 && !ownedTiles(p).some(c => c.kind === 'HES')) r.hesGone = round;
    } else if (a.type === 'pass') {
      if (s.phase === 'play') { const q = s.current; if (regroupBefore[q] && !s.players[q].regroup) recs[q].regroups++; }
    }
  }
  s.players.forEach((p, i) => {
    const r = recs[i], own = ownedTiles(p);
    r.left = own.length;
    r.removed = p.removed;
    r.wallCellsEnd = wallCells(p).length;
    r.wallTilesEnd = p.walls.length;
    for (const c of own) r.leftKinds[c.kind] = (r.leftKinds[c.kind] ?? 0) + 1;
    r.estLeft = r.finished ? 0 : Math.min(40, p.side === 'purge' ? yardstick.purge(counts(own), p.perms) : yardstick.want(counts(own), [], s.market) + 2);
  });
  return { n: o.n, rounds: Math.min(s.round, cap), winners: s.winners, capped: !recs.some(r => r.finished), players: recs };
}

// ---- 仕事（プロセスをまたいで JSON で渡す） ----

export type Job =
  /** 数値の良さ：全員が同じ数値で，全員が終えるまで打つ．片付け終わるまでのラウンドの平均（終わらなかった人は，打ち切りのラウンド＋見積もり） */
  | { type: 'eval'; params: Params; seeds: number[]; players: number[]; plies: number; cap: number; rules?: Partial<Rules> }
  /** 試合の記録をそのまま返す */
  | { type: 'games'; games: GameOpts[] };
export type JobResult = { score: number; finished: number } | { games: GRec[] };

export function runJob(job: Job): JobResult {
  if (job.type === 'games') return { games: job.games.map(playGame) };
  let total = 0, fin = 0, n = 0;
  job.seeds.forEach((seed, g) => {
    const rec = playGame({ n: job.players[g % job.players.length], seed, params: [job.params], plies: job.plies, playOut: true, rules: { ...job.rules, maxRounds: job.cap } });
    for (const r of rec.players) { total += r.finished ? r.finishRound : job.cap + r.estLeft; if (r.finished) fin++; n++; }
  });
  return { score: total / n, finished: fin / n };
}

/** 仕事を並べて回す（働き手のプロセスは使い回す）．結果は jobs と同じ順 */
export class Pool {
  private workers: { send: (line: string) => void; busy: boolean; kill: () => void; onLine?: (line: string) => void }[] = [];
  constructor(size = Math.max(1, Math.min(12, +(process.env.JOBS ?? 6)))) {
    const script = fileURLToPath(new URL('./v10-arena-worker.ts', import.meta.url));
    for (let i = 0; i < size; i++) {
      const ch = spawn(process.execPath, ['--import', 'tsx', script], { stdio: ['pipe', 'pipe', 'inherit'] });
      const w = { send: (line: string) => { ch.stdin.write(line + '\n'); }, busy: false, kill: () => ch.kill(), onLine: undefined as ((line: string) => void) | undefined };
      createInterface({ input: ch.stdout }).on('line', line => w.onLine?.(line));
      this.workers.push(w);
    }
  }
  run<T extends JobResult>(jobs: Job[]): Promise<T[]> {
    return new Promise(resolve => {
      const out = new Array<T>(jobs.length);
      let next = 0, done = 0;
      if (!jobs.length) return resolve(out);
      const feed = (w: (typeof this.workers)[number]) => {
        if (next >= jobs.length) return;
        const i = next++;
        w.busy = true;
        w.onLine = line => {
          out[i] = JSON.parse(line) as T;
          w.busy = false;
          if (++done === jobs.length) resolve(out); else feed(w);
        };
        w.send(JSON.stringify(jobs[i]));
      };
      for (const w of this.workers) if (!w.busy) feed(w);
    });
  }
  close(): void { for (const w of this.workers) w.kill(); }
}
