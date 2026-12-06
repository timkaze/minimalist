// v0.9（試作）の対戦の土台：1試合を記録つきで回す／仕事を複数のプロセスで並べて回す
//   並列数は環境変数 JOBS（既定：コア数−2，最大14）

import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Action, Player, State, applyAction, hereFx, newGame, ownedTiles } from '../src/v09/engine';
import { chooseSearch } from '../src/v09/search';
import { Evaluator, KI, Params, Zones, counts, makeEvaluator, zonesAfter } from '../src/v09/value';
import { FAVS, Kind, MARKET_TILES, TILES } from '../src/v09/tiles';

const HARD: Kind[] = ['HES', 'JUNK', 'WANT'];
const NONE: ReadonlySet<number> = new Set();

/** 1人ぶんの記録 */
export interface PRec {
  finished: boolean;
  /** 片付けを終えたラウンド（終えていなければ -1） */
  finishRound: number;
  left: number;
  leftKinds: Partial<Record<Kind, number>>;
  removed: number;
  bought: Partial<Record<Kind, number>>;
  /** お気に入りを取得したラウンド */
  permRound: Partial<Record<Kind, number>>;
  stops: { buy: number; remove: number; none: number };
  turns: number;
  draws: number;
  /** ためらいで止まった手番／そのうち1枚目がためらいだった手番／決心で通り抜けた回数 */
  hesStops: number; hesFirst: number; hesPass: number;
  /** 種類ごと：表で置いた回数・裏で使った回数 */
  faces: Partial<Record<Kind, [number, number]>>;
  /** 一石二鳥で置いた回数（種類ごと） */
  boths: Partial<Record<Kind, number>>;
  /** 排除の内訳：盤から／手放すで／止まったマスで捨て山から */
  removedBy: { board: number; letgo: number; discard: number };
  /** 種類ごとの排除した枚数 */
  removedKinds: Partial<Record<Kind, number>>;
  /** 初期のタイル（ためらい・ガラクタ・欲しい）を全部手放したラウンド（まだなら -1）．ためらいだけの版も */
  hardGone: number; hesGone: number;
  /** 手札から出した回数 */
  handPlays: number;
  /** ラウンドの始めの持ち物の枚数 */
  ownedByRound: number[];
  /** あと何手番かの見積もり（終えた人は 0．終わらなかった人だけ，手で置いた数値の式で見積もる） */
  estLeft: number;
}
export interface GRec { n: number; rounds: number; winners: number[]; finishedAny: boolean; players: PRec[] }

export interface GameOpts {
  n: number;
  seed: number;
  /** 席ごとの評価関数の数値（1つだけなら全員同じ） */
  params: Params[];
  plies?: number;
  /** 全員が終えるまで続ける（学習・練習用） */
  playOut?: boolean;
  /** このラウンドで打ち切る */
  cap?: number;
  /** 席ごとの「取得しない種類」（強さの検査用） */
  ban?: (Kind[] | undefined)[];
  eps?: number;
  /** 後手の初手のおまけ（省いたらルールの既定．数の並びなら席ごとの値） */
  seatBonus?: boolean | number[];
  /** お気に入りをはじめから全部並べる／お気に入りの在庫（'players' は人数ぶん） */
  favAll?: boolean;
  favCopies?: number | 'players';
}

const yardstick = makeEvaluator();
const evCache = new Map<string, Evaluator>();
const evOf = (p: Params) => { const k = JSON.stringify(p); let e = evCache.get(k); if (!e) evCache.set(k, e = makeEvaluator(p)); return e; };

export function playGame(o: GameOpts): GRec {
  const s: State = newGame(Array.from({ length: o.n }, (_, i) => ({ name: `B${i}`, isBot: true })), o.seed, { ...(o.seatBonus === undefined ? {} : { seatBonus: o.seatBonus }), favAll: o.favAll, favCopies: o.favCopies === 'players' ? o.n : o.favCopies });
  s.playOut = !!o.playOut;
  const cap = o.cap ?? 60;
  const evs = Array.from({ length: o.n }, (_, i) => evOf(o.params[i % o.params.length]));
  let rs = (o.seed ^ 0x9e3779b9) >>> 0;
  const rand = () => { rs = (rs + 0x6d2b79f5) | 0; let t = rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const recs: PRec[] = Array.from({ length: o.n }, () => ({
    finished: false, finishRound: -1, left: 0, leftKinds: {}, removed: 0, bought: {}, permRound: {}, stops: { buy: 0, remove: 0, none: 0 }, turns: 0, draws: 0,
    hesStops: 0, hesFirst: 0, hesPass: 0, faces: {}, boths: {}, removedBy: { board: 0, letgo: 0, discard: 0 }, removedKinds: {}, hardGone: -1, hesGone: -1, handPlays: 0, ownedByRound: [], estLeft: 0,
  }));
  const face = (r: PRec, k: Kind, back: boolean) => { const f = (r.faces[k] ??= [0, 0]); f[back ? 1 : 0]++; };
  const gone = (r: PRec, k: Kind) => { r.removedKinds[k] = (r.removedKinds[k] ?? 0) + 1; };
  let turnKey = '';
  while (s.phase === 'play' && s.round <= cap) {
    const seat = s.current, p = s.players[seat], r = recs[seat], round = s.round;
    if (turnKey !== `${round}-${seat}`) { turnKey = `${round}-${seat}`; r.ownedByRound[round] = ownedTiles(p).length; }
    const a: Action = chooseSearch(s, { ev: evs[seat], plies: o.plies ?? 1, ban: o.ban?.[seat], eps: o.eps, rand });
    const placedBefore = p.placed.length;
    const pendingKind = p.pending?.kind;
    if (a.type === 'draw') r.draws++;
    if (a.type === 'play') r.handPlays++;
    if (a.type === 'letgo' && a.id !== null) { r.removedBy.letgo++; gone(r, p.discard.find(c => c.id === a.id)!.kind); }
    if (a.type === 'resolve') {
      r.stops[hereFx(p).kind]++;
      for (const k of a.buy) { r.bought[k] = (r.bought[k] ?? 0) + 1; if (!(k in r.permRound) && (FAVS as string[]).includes(k)) r.permRound[k] = round; }
      for (const id of a.remove) {
        const onBoard = p.placed.find(c => c.id === id);
        if (onBoard) r.removedBy.board++; else r.removedBy.discard++;
        gone(r, (onBoard ?? p.discard.find(c => c.id === id)!).kind);
      }
    }
    applyAction(s, seat, a);
    if (a.type === 'face') {
      face(r, pendingKind!, a.side !== 'front');
      if (a.side === 'both') r.boths[pendingKind!] = (r.boths[pendingKind!] ?? 0) + 1;
      if (pendingKind === 'HES') {
        if (s.turn === 'resolve') { r.hesStops++; if (p.placed.length === 1) r.hesFirst++; } else r.hesPass++;
      }
    } else if ((a.type === 'draw' || a.type === 'play' || a.type === 'pick') && !p.pending && p.placed.length > placedBefore) face(r, p.placed[p.placed.length - 1].kind, false);
    if (a.type === 'resolve' || a.type === 'letgo') {
      const own = counts(ownedTiles(p));
      if (r.hesGone < 0 && own[KI.HES] === 0) r.hesGone = round;
      if (r.hardGone < 0 && HARD.every(k => own[KI[k]] === 0)) r.hardGone = round;
    }
    if (a.type === 'resolve') {
      r.turns++;
      if (p.finished && !r.finished) { r.finished = true; r.finishRound = round; }
    }
  }
  s.players.forEach((p, i) => {
    const r = recs[i], own = ownedTiles(p);
    r.left = own.length;
    r.removed = p.removed;
    for (const c of own) r.leftKinds[c.kind] = (r.leftKinds[c.kind] ?? 0) + 1;
    r.estLeft = r.finished ? 0 : Math.min(40, yardstick.end(zonesAfter(p, [], NONE)));
  });
  return { n: o.n, rounds: Math.min(s.round, cap), winners: s.winners, finishedAny: recs.some(r => r.finished), players: recs };
}

// ---- 仕事（プロセスをまたいで JSON で渡す） ----

export type Job =
  /** 数値の良さ：全員が同じ数値で，全員が終えるまで打つ．片付け終わるまでの手番の平均（終わらなかった人は，打ち切りまでの手番＋見積もり） */
  | { type: 'eval'; params: Params; seeds: number[]; players: number[]; plies: number; cap: number }
  /** 試合の記録をそのまま返す */
  | { type: 'games'; games: GameOpts[] }
  /** 「この道具／お気に入りをもし持っていたら」を，実際に先まで打って測る */
  | WhatIfJob;
export type JobResult = { score: number; finished: number } | { games: GRec[] } | WhatIfResult;

export function runJob(job: Job): JobResult {
  if (job.type === 'games') return { games: job.games.map(playGame) };
  if (job.type === 'whatif') return sampleWhatIf(job);
  let total = 0, fin = 0, n = 0;
  job.seeds.forEach((seed, g) => {
    const rec = playGame({ n: job.players[g % job.players.length], seed, params: [job.params], plies: job.plies, playOut: true, cap: job.cap });
    for (const r of rec.players) { total += r.finished ? r.finishRound : job.cap + r.estLeft; if (r.finished) fin++; n++; }
  });
  return { score: total / n, finished: fin / n };
}

// ---- 「もし持っていたら」を先まで打って測る ----

export interface WhatIfJob {
  type: 'whatif';
  params: Params;
  seeds: number[];
  players: number[];
  /** 試し打ちの中の読みの深さ */
  plies: number;
  /** 手番の終わりのうち，測る割合 */
  sample: number;
  /** 1つの持ち物あたりの試し打ちの数 */
  rollouts: number;
  /** 試し打ちを打ち切る手番の数（残りは評価関数で見積もる） */
  horizon: number;
  /** 1つの場面で試す「1つ足す」の数（無作為に選ぶ） */
  singles: number;
  /** 「1つ足す」の候補（省いたら全部のタイルとお気に入り） */
  singlePool?: Kind[];
  /** 上乗せを測る組の候補と，1つの場面で試す組の数 */
  pairs: [Kind, Kind][];
  pairsPer: number;
}
/** d＝（足した場合の片付け終わるまでの手番）−（足さない場合）．負なら早く片付く．has＝その種類をすでに持っていた */
export interface WhatIfResult {
  single: { k: Kind; round: number; has: boolean; d: number }[];
  /** syn＝dAB − dA − dB．負なら，一緒に持つと単独の合計より早い */
  pair: { a: Kind; b: Kind; round: number; dA: number; dB: number; dAB: number }[];
  decisions: number;
}

const zonesNow = (p: Player): Zones => ({ bag: counts(p.bag), disc: counts(p.discard), hand: counts(p.hand), perms: p.perms });

/** その持ち物で手番を迎えるところから，1人で先まで打って，片付け終わるまでの手番の数（打ち切ったら評価関数の見積もりを足す） */
function rolloutFrom(s: State, p0: Player, add: Kind[], seeds: number[], horizon: number, ev: Evaluator, plies: number): number {
  let total = 0;
  for (const seed of seeds) {
    const p = structuredClone(p0);
    add.forEach((k, i) => { if (TILES[k].perm) p.perms.push(k); else p.bag.push({ id: 900000 + i, kind: k }); });
    const t: State = { players: [p], market: { ...s.market }, favShown: [...s.favShown], favQueue: [...s.favQueue], current: 0, round: 1, phase: 'play', turn: p.perms.includes('DIG') && p.discard.length ? 'dig' : 'move', winners: [], log: [], rng: seed, nextId: s.nextId, playOut: true };
    let rs = seed >>> 0;
    const rand = () => { rs = (rs + 0x6d2b79f5) | 0; let x = rs; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
    let turns = 0;
    while (t.phase === 'play' && turns < horizon) {
      const r = t.round;
      while (t.phase === 'play' && t.round === r) applyAction(t, 0, chooseSearch(t, { ev, plies, rand }));
      turns++;
    }
    total += p.finished ? turns : turns + ev.end(zonesNow(p));
  }
  return total / seeds.length;
}

function sampleWhatIf(job: WhatIfJob): WhatIfResult {
  const ev = evOf(job.params);
  const out: WhatIfResult = { single: [], pair: [], decisions: 0 };
  job.seeds.forEach((seed, g) => {
    const n = job.players[g % job.players.length];
    const s = newGame(Array.from({ length: n }, (_, i) => ({ name: `B${i}`, isBot: true })), seed);
    let rs = (seed ^ 0x51ed270b) >>> 0;
    const rand = () => { rs = (rs + 0x6d2b79f5) | 0; let x = rs; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
    while (s.phase === 'play' && s.round <= 40) {
      const seat = s.current, p = s.players[seat], round = s.round;
      const a = chooseSearch(s, { ev, plies: job.plies, rand });
      applyAction(s, seat, a);
      // 手番を終えた直後の持ち物で測る（片付け終えた人は除く）
      if (a.type !== 'resolve' || p.finished || s.phase !== 'play' || rand() >= job.sample) continue;
      out.decisions++;
      const seeds = Array.from({ length: job.rollouts }, () => (rand() * 2 ** 32) | 0);
      const memo = new Map<string, number>();
      const val = (add: Kind[]) => { const key = [...add].sort().join('+'); let v = memo.get(key); if (v === undefined) memo.set(key, v = rolloutFrom(s, p, add, seeds, job.horizon, ev, job.plies)); return v; };
      const base = val([]);
      const own = new Set(ownedTiles(p).map(c => c.kind));
      const can = (k: Kind) => !(TILES[k].perm && p.perms.includes(k));
      const pool = (job.singlePool ?? [...MARKET_TILES, ...FAVS]).filter(can);
      for (let i = 0; i < job.singles && pool.length; i++) {
        const k = pool.splice(Math.floor(rand() * pool.length), 1)[0];
        out.single.push({ k, round, has: own.has(k), d: +(val([k]) - base).toFixed(3) });
      }
      const pairs = job.pairs.filter(([x, y]) => can(x) && can(y));
      for (let i = 0; i < job.pairsPer && pairs.length; i++) {
        const [x, y] = pairs.splice(Math.floor(rand() * pairs.length), 1)[0];
        out.pair.push({ a: x, b: y, round, dA: +(val([x]) - base).toFixed(3), dB: +(val([y]) - base).toFixed(3), dAB: +(val([x, y]) - base).toFixed(3) });
      }
    }
  });
  return out;
}

/** 仕事を並べて回す（働き手のプロセスは使い回す）．結果は jobs と同じ順 */
export class Pool {
  private workers: { send: (line: string) => void; busy: boolean; kill: () => void; onLine?: (line: string) => void }[] = [];
  constructor(size = Math.max(1, Math.min(14, +(process.env.JOBS ?? cpus().length - 2)))) {
    const script = fileURLToPath(new URL('./v09-arena-worker.ts', import.meta.url));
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
      const feed = (w: (typeof this.workers)[number]) => {
        if (next >= jobs.length) { w.busy = false; return; }
        const i = next++;
        w.busy = true;
        w.onLine = line => { out[i] = JSON.parse(line) as T; if (++done === jobs.length) resolve(out); else feed(w); };
        w.send(JSON.stringify(jobs[i]));
      };
      if (!jobs.length) return resolve(out);
      for (const w of this.workers) feed(w);
    });
  }
  close() { for (const w of this.workers) w.kill(); }
}
