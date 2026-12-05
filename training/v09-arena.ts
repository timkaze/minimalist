// v0.9（試作）の対戦の土台：1試合を記録つきで回す／仕事を複数のプロセスで並べて回す
//   並列数は環境変数 JOBS（既定：コア数−2，最大14）

import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Action, State, applyAction, hereFx, newGame, ownedTiles } from '../src/v09/engine';
import { chooseSearch } from '../src/v09/search';
import { Evaluator, KI, Params, counts, makeEvaluator, zonesAfter } from '../src/v09/value';
import { Kind } from '../src/v09/tiles';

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
}

const yardstick = makeEvaluator();
const evCache = new Map<string, Evaluator>();
const evOf = (p: Params) => { const k = JSON.stringify(p); let e = evCache.get(k); if (!e) evCache.set(k, e = makeEvaluator(p)); return e; };

export function playGame(o: GameOpts): GRec {
  const s: State = newGame(Array.from({ length: o.n }, (_, i) => ({ name: `B${i}`, isBot: true })), o.seed);
  s.playOut = !!o.playOut;
  const cap = o.cap ?? 60;
  const evs = Array.from({ length: o.n }, (_, i) => evOf(o.params[i % o.params.length]));
  let rs = (o.seed ^ 0x9e3779b9) >>> 0;
  const rand = () => { rs = (rs + 0x6d2b79f5) | 0; let t = rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const recs: PRec[] = Array.from({ length: o.n }, () => ({
    finished: false, finishRound: -1, left: 0, leftKinds: {}, removed: 0, bought: {}, permRound: {}, stops: { buy: 0, remove: 0, none: 0 }, turns: 0, draws: 0,
    hesStops: 0, hesFirst: 0, hesPass: 0, faces: {}, removedBy: { board: 0, letgo: 0, discard: 0 }, removedKinds: {}, hardGone: -1, hesGone: -1, handPlays: 0, ownedByRound: [], estLeft: 0,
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
      for (const k of a.buy) { r.bought[k] = (r.bought[k] ?? 0) + 1; if (!(k in r.permRound) && ['KEEP', 'QUICK', 'DIG', 'HOME', 'BAG'].includes(k)) r.permRound[k] = round; }
      for (const id of a.remove) {
        const onBoard = p.placed.find(c => c.id === id);
        if (onBoard) r.removedBy.board++; else r.removedBy.discard++;
        gone(r, (onBoard ?? p.discard.find(c => c.id === id)!).kind);
      }
    }
    applyAction(s, seat, a);
    if (a.type === 'face') {
      face(r, pendingKind!, a.side === 'back');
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
    r.estLeft = r.finished ? 0 : Math.min(40, yardstick.end(zonesAfter(p, [], NONE, NONE)));
  });
  return { n: o.n, rounds: Math.min(s.round, cap), winners: s.winners, finishedAny: recs.some(r => r.finished), players: recs };
}

// ---- 仕事（プロセスをまたいで JSON で渡す） ----

export type Job =
  /** 数値の良さ：全員が同じ数値で，全員が終えるまで打つ．片付け終わるまでの手番の平均（終わらなかった人は，打ち切りまでの手番＋見積もり） */
  | { type: 'eval'; params: Params; seeds: number[]; players: number[]; plies: number; cap: number }
  /** 試合の記録をそのまま返す */
  | { type: 'games'; games: GameOpts[] };
export type JobResult = { score: number; finished: number } | { games: GRec[] };

export function runJob(job: Job): JobResult {
  if (job.type === 'games') return { games: job.games.map(playGame) };
  let total = 0, fin = 0, n = 0;
  job.seeds.forEach((seed, g) => {
    const rec = playGame({ n: job.players[g % job.players.length], seed, params: [job.params], plies: job.plies, playOut: true, cap: job.cap });
    for (const r of rec.players) { total += r.finished ? r.finishRound : job.cap + r.estLeft; if (r.finished) fin++; n++; }
  });
  return { score: total / n, finished: fin / n };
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
