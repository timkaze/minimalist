// オーバーレイ版 v0.10案（宣言版・試作）のルールのテスト
import { describe, expect, it } from 'vitest';
import { Action, Player, State, Tile, applyAction, canPass, hereFx, isWall, newGame, openDirs, ownedTiles, printedFx, removable, wallCells, wallSpot } from '../src/v10/engine';
import { Kind } from '../src/v10/tiles';
import { chooseAction } from '../src/v10/bot';

const game = (n = 2, rules = {}) => newGame(Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}` })), 12345, rules);
let id = 1000;
const tiles = (...ks: Kind[]): Tile[] => ks.map(kind => ({ id: id++, kind }));
const act = (s: State, a: Action) => applyAction(s, s.current, a);
const me = (s: State): Player => s.players[s.current];
/** 袋を1枚だけにして引く（引く順番を決める） */
function draw(s: State, k: Kind): Tile {
  const p = me(s), keep = p.bag, t = tiles(k)[0];
  p.bag = [t];
  act(s, { type: 'draw' });
  p.bag = keep;
  return t;
}
/** 手番を終える（何も取得・排除しない） */
const pass = (s: State) => { if (s.turn === 'move') act(s, { type: 'stop' }); act(s, { type: 'resolve', buy: [], remove: [] }); };
/** 次の自分（P1）の手番まで進める：相手は1枚引いて何もしない */
function skipOthers(s: State): void {
  while (s.current !== 0 && s.phase === 'play') { draw(s, 'DOUBT'); pass(s); }
}

describe('v0.10 準備と盤', () => {
  it('初期の袋は12枚（ためらい4）．市場は11種，★は4種', () => {
    const s = game(3);
    for (const p of s.players) expect(p.bag.map(c => c.kind).sort()).toEqual(['DOUBT', 'DOUBT', 'HES', 'HES', 'HES', 'HES', 'JUNK', 'JUNK', 'JUNK', 'WANT', 'WANT', 'WANT']);
    expect(Object.keys(s.market).length).toBe(11);
    expect(s.market.DOWN).toBe(3);
    expect(s.favLeft).toEqual({ KAKUGO: 1, KEEP: 1, BAG: 1, BOTH: 1 });
    expect(game(5).favLeft.KEEP).toBe(2);
  });
  it('縦の段＝額・量，横の列＝枚数', () => {
    expect(printedFx('want', { x: 0, y: 0 })).toEqual({ kind: 'buy', amount: 1, count: 1 });
    expect(printedFx('want', { x: 3, y: 2 })).toEqual({ kind: 'buy', amount: 3, count: 2 });
    expect(printedFx('purge', { x: 0, y: 1 })).toEqual({ kind: 'remove', amount: 1, count: 1 });
    expect(printedFx('purge', { x: 5, y: 5 })).toEqual({ kind: 'remove', amount: 4, count: 3 });
  });
});

describe('v0.10 進む・止まる', () => {
  it('↑と→に進む．動かないタイルはその場に置く', () => {
    const s = game();
    draw(s, 'WANT');
    expect(me(s).pos).toEqual({ x: 0, y: 1 });
    draw(s, 'JUNK');
    expect(me(s).pos).toEqual({ x: 1, y: 1 });
    draw(s, 'DOUBT');
    expect(me(s).pos).toEqual({ x: 1, y: 1 });
    expect(me(s).placed.length).toBe(3);
    expect(hereFx(me(s))).toEqual({ kind: 'buy', amount: 2, count: 1 });
  });
  it('自分のタイルの上で止まっても，マスの効果は使える', () => {
    const s = game();
    draw(s, 'DOUBT');
    expect(hereFx(me(s))).toEqual({ kind: 'buy', amount: 1, count: 1 });
    act(s, { type: 'stop' });
    act(s, { type: 'resolve', buy: ['DOWN'], remove: [] });
    expect(s.players[0].bag.some(c => c.kind === 'DOWN')).toBe(true); // 取得したタイルは袋へ
  });
  it('ためらいは向きを選んで進み，そこで止まる．枚数は1になる', () => {
    const s = game();
    draw(s, 'JUNK'); draw(s, 'JUNK'); draw(s, 'JUNK'); // 衝動3：枚数2
    expect(hereFx(me(s)).count).toBe(2);
    draw(s, 'HES');
    expect(s.turn).toBe('face');
    act(s, { type: 'face', side: 'front', dir: 'U' });
    expect(s.turn).toBe('resolve');
    expect(hereFx(me(s))).toEqual({ kind: 'buy', amount: 2, count: 1 });
    expect(() => act(s, { type: 'resolve', buy: ['DOWN', 'BREATH'], remove: [] })).toThrow();
    act(s, { type: 'resolve', buy: ['RESOLVE'], remove: [] });
    expect(s.current).toBe(1);
  });
  it('盤の端では進める向きだけ．進めなければ動かない', () => {
    const s = game();
    me(s).pos = { x: 5, y: 2 };
    draw(s, 'JUNK');
    expect(me(s).pos).toEqual({ x: 5, y: 2 });
    draw(s, 'FREE'); // ↑か→：→は端なので↑だけ
    expect(me(s).pos).toEqual({ x: 5, y: 3 });
  });
  it('少なくとも1枚は袋から引く．取得は額と枚数まで', () => {
    const s = game();
    expect(() => act(s, { type: 'stop' })).toThrow();
    draw(s, 'WANT'); draw(s, 'WANT'); draw(s, 'JUNK'); draw(s, 'JUNK'); // 物欲2・衝動2：額3・2枚
    act(s, { type: 'stop' });
    expect(() => act(s, { type: 'resolve', buy: ['RESOLVE', 'CALM'], remove: [] })).toThrow(); // 額4
    expect(() => act(s, { type: 'resolve', buy: ['DOWN', 'DOWN', 'BREATH'], remove: [] })).toThrow(); // 3枚（在庫も2）
    expect(() => act(s, { type: 'resolve', buy: [], remove: [me(s).placed[0].id] })).toThrow(); // 宣言の前は排除できない
    act(s, { type: 'resolve', buy: ['RESOLVE', 'DOWN'], remove: [] });
    expect(s.players[0].bought).toBe(2);
  });
});

describe('v0.10 宣言', () => {
  it('手番の初めに宣言して★を選ぶ．盤が捨欲の面になり，取得できない', () => {
    const s = game();
    act(s, { type: 'declare', fav: 'BAG' });
    expect(me(s).side).toBe('purge');
    expect(me(s).perms).toEqual(['BAG']);
    expect(s.favLeft.BAG).toBe(0);
    expect(() => act(s, { type: 'declare', fav: 'KEEP' })).toThrow();
    draw(s, 'WANT'); draw(s, 'WANT');
    expect(hereFx(me(s))).toEqual({ kind: 'remove', amount: 2, count: 1 });
    act(s, { type: 'stop' });
    expect(() => act(s, { type: 'resolve', buy: ['DOWN'], remove: [] })).toThrow();
    act(s, { type: 'resolve', buy: [], remove: [me(s).placed[0].id] });
    expect(s.players[0].removed).toBe(1);
    // 相手は，取られた★を選べない
    expect(() => act(s, { type: 'declare', fav: 'BAG' })).toThrow();
  });
  it('引いたあとは宣言できない', () => {
    const s = game();
    draw(s, 'WANT');
    expect(() => act(s, { type: 'declare', fav: 'KEEP' })).toThrow();
  });
  it('緑の裏と思い切りの裏は，宣言の前は使えない（表で置く）', () => {
    const s = game();
    draw(s, 'LETGO');
    expect(s.turn).toBe('move'); // 選ぶことが無いので，そのまま表で置いた
    expect(me(s).pos).toEqual({ x: 1, y: 0 });
    draw(s, 'DANSHARI');
    expect(s.turn).toBe('face');
    act(s, { type: 'face', side: 'back' });
    expect(hereFx(me(s)).amount).toBe(3); // 額1 +2
  });
});

describe('v0.10 ためらいを手放す（捨欲の面）', () => {
  const declared = (fav: Kind = 'BAG') => { const s = game(); act(s, { type: 'declare', fav }); return s; };
  it('止められたためらいは，その手番には捨てられない', () => {
    const s = declared('KAKUGO');
    draw(s, 'WANT'); draw(s, 'WANT');
    const h = draw(s, 'HES');
    act(s, { type: 'face', side: 'front', dir: 'U' });
    expect(hereFx(me(s))).toEqual({ kind: 'remove', amount: 2, count: 1 });
    expect(removable(me(s)).some(c => c.id === h.id)).toBe(false);
    expect(() => act(s, { type: 'resolve', buy: [], remove: [h.id] })).toThrow();
    act(s, { type: 'resolve', buy: [], remove: [me(s).placed[0].id] });
  });
  it('橙：決心が脇にあれば止まらず，通り抜けたためらいは捨てられる．1回でおしまい', () => {
    const s = declared('KEEP');
    me(s).hand = [];
    draw(s, 'RESOLVE'); act(s, { type: 'face', side: 'back' });
    draw(s, 'WANT');
    const h = draw(s, 'HES'); act(s, { type: 'face', side: 'front', dir: 'U' });
    expect(s.turn).toBe('move');
    expect(removable(me(s)).some(c => c.id === h.id)).toBe(true);
    draw(s, 'HES'); act(s, { type: 'face', side: 'front', dir: 'R' });
    expect(s.turn).toBe('resolve');
  });
  it('橙：★覚悟があれば，決心1枚で2枚まで通り抜ける．勢いは何枚でも', () => {
    const s = declared('KAKUGO');
    draw(s, 'RESOLVE'); act(s, { type: 'face', side: 'back' });
    draw(s, 'HES'); act(s, { type: 'face', side: 'front', dir: 'U' });
    draw(s, 'HES'); act(s, { type: 'face', side: 'front', dir: 'U' });
    expect(s.turn).toBe('move');
    draw(s, 'HES'); act(s, { type: 'face', side: 'front', dir: 'U' });
    expect(s.turn).toBe('resolve');
    pass(s); skipOthers(s);
    draw(s, 'MOMENTUM'); act(s, { type: 'face', side: 'back' });
    for (let i = 0; i < 3; i++) { draw(s, 'HES'); act(s, { type: 'face', side: 'front', dir: 'R' }); }
    expect(s.turn).toBe('move');
  });
  it('青：手札から出したためらいでは止まらない', () => {
    const s = declared('BAG');
    const [h] = tiles('HES');
    me(s).bag.push(h);
    draw(s, 'CALM'); act(s, { type: 'face', side: 'back' });
    expect(me(s).hand.length).toBe(2); // 冷静：手札 +2
    me(s).bag = me(s).bag.filter(c => c.id !== h.id);
    me(s).hand = [h];
    draw(s, 'WANT');
    act(s, { type: 'play', id: h.id }); act(s, { type: 'face', side: 'front', dir: 'U' });
    expect(s.turn).toBe('move');
    expect(removable(me(s)).some(c => c.id === h.id)).toBe(true);
  });
  it('緑：手放すは捨て山から1枚（重さ・枚数を数えない）．ゴミの日・★大容量ゴミ袋で捨て山も選べる', () => {
    const s = declared('KEEP');
    me(s).hand = [];
    const [h, w] = tiles('HES', 'WANT');
    me(s).discard = [h, w];
    draw(s, 'LETGO'); act(s, { type: 'face', side: 'back' });
    expect(s.turn).toBe('letgo');
    act(s, { type: 'letgo', id: h.id });
    expect(me(s).removed).toBe(1);
    expect(removable(me(s)).some(c => c.id === w.id)).toBe(false);
    draw(s, 'TRASHDAY'); act(s, { type: 'face', side: 'back' });
    expect(removable(me(s)).some(c => c.id === w.id)).toBe(true);
    draw(s, 'DOWN'); draw(s, 'DOWN'); // 捨欲2：量2・1枚
    act(s, { type: 'stop' });
    act(s, { type: 'resolve', buy: [], remove: [w.id] });
    expect(s.players[0].removed).toBe(2);
  });
  it('赤：思い切りがあれば，止めたためらいも捨てられる．断捨離は量 +2', () => {
    const s = declared('BOTH');
    draw(s, 'BOLD'); act(s, { type: 'face', side: 'back' });
    draw(s, 'DANSHARI'); act(s, { type: 'face', side: 'back' });
    const h = draw(s, 'HES'); act(s, { type: 'face', side: 'front', dir: 'U' });
    expect(hereFx(me(s))).toEqual({ kind: 'remove', amount: 3, count: 1 });
    act(s, { type: 'resolve', buy: [], remove: [h.id] });
    expect(s.players[0].removed).toBe(1);
  });
  it('赤：★一石二鳥は，裏の効果を使ってから表で置ける（その手番に排除もできる）', () => {
    const s = declared('BOTH');
    const d = draw(s, 'DANSHARI');
    act(s, { type: 'face', side: 'both', dir: 'U' });
    expect(me(s).pos).toEqual({ x: 0, y: 1 });
    expect(hereFx(me(s)).amount).toBe(3); // 量1 +2
    expect(removable(me(s)).some(c => c.id === d.id)).toBe(true);
  });
  it('全部出し：袋も捨て山も空なら量 +2．止められたためらいも捨てられる', () => {
    const s = declared('BAG');
    const [h] = tiles('HES');
    me(s).bag = [h];
    act(s, { type: 'draw' });
    act(s, { type: 'face', side: 'front', dir: 'R' });
    expect(hereFx(me(s))).toEqual({ kind: 'remove', amount: 3, count: 1 });
    act(s, { type: 'resolve', buy: [], remove: [h.id] });
    expect(s.players[0].finished).toBe(true);
  });
});

describe('v0.10 仕切り直しと終わり方', () => {
  it('何も得られなかった手番のあと，次の手番の初めに1枚引いて手札に持つ', () => {
    const s = game();
    draw(s, 'WANT'); pass(s);
    expect(s.players[0].regroup).toBe(true);
    skipOthers(s);
    expect(s.players[0].hand.length).toBe(1);
    expect(s.players[0].regroup).toBe(false);
    // 取得した手番のあとは無い
    draw(s, 'WANT'); act(s, { type: 'stop' }); act(s, { type: 'resolve', buy: ['DOWN'], remove: [] });
    skipOthers(s);
    expect(s.players[0].hand.length).toBe(0);
    // 切り替えで無しにできる
    const t = game(2, { regroup: false });
    draw(t, 'WANT'); pass(t);
    expect(t.players[0].regroup).toBe(false);
  });
  it('だれかが片付けを終えたら，そのラウンドの終わりで終了', () => {
    const s = game();
    act(s, { type: 'declare', fav: 'BAG' });
    const [d] = tiles('DOUBT');
    me(s).bag = [d];
    act(s, { type: 'draw' }); act(s, { type: 'stop' });
    act(s, { type: 'resolve', buy: [], remove: [d.id] });
    expect(s.players[0].finished).toBe(true);
    expect(s.phase).toBe('play');
    draw(s, 'DOUBT'); pass(s);
    expect(s.phase).toBe('over');
    expect(s.winners).toEqual([0]);
  });
  it('打ち切りのラウンドでだれも終えていなければ，残りの枚数が少ない人の勝ち', () => {
    const s = game(2, { maxRounds: 1, regroup: false });
    draw(s, 'WANT'); pass(s);
    draw(s, 'WANT'); act(s, { type: 'stop' }); act(s, { type: 'resolve', buy: ['DOWN'], remove: [] });
    expect(s.phase).toBe('over');
    expect(s.winners).toEqual([0]); // P2 は1枚取得して13枚
  });
});

describe('v0.10 壁（切り替え）', () => {
  const walled = () => { const s = game(2, { walls: true, regroup: false }); act(s, { type: 'declare', fav: 'KAKUGO' }); return s; };
  /** 自分（P1）の次の手番まで進める */
  const next = (s: State) => skipOthers(s);
  it('切り替えが無ければ，初期タイルを排除しても壁は残らない', () => {
    const s = game();
    act(s, { type: 'declare', fav: 'KAKUGO' });
    draw(s, 'WANT'); draw(s, 'WANT');
    act(s, { type: 'stop' });
    act(s, { type: 'resolve', buy: [], remove: [me(s).placed[0].id] });
    expect(s.players[0].walls).toEqual([]);
    expect(() => { next(s); act(s, { type: 'pass', x: 0, y: 2 }); }).toThrow();
  });
  it('排除した初期タイルは，止まったマスに黒い面で置く．そのマスには入れない', () => {
    const s = walled();
    draw(s, 'WANT'); draw(s, 'WANT'); // 捨欲2：量2・1枚
    act(s, { type: 'stop' });
    expect(wallSpot(me(s))).toEqual({ x: 0, y: 2 });
    act(s, { type: 'resolve', buy: [], remove: [me(s).placed[0].id] });
    expect(wallCells(s.players[0])).toEqual([{ pos: { x: 0, y: 2 }, n: 1 }]);
    next(s);
    draw(s, 'WANT');
    expect(me(s).pos).toEqual({ x: 0, y: 1 });
    expect(openDirs(me(s), 'WANT')).toEqual([]);
    expect(openDirs(me(s), 'HES')).toEqual(['R']); // ↑は壁なので→だけ
    draw(s, 'WANT'); // 壁に向かうので，置くだけで動かない
    expect(me(s).pos).toEqual({ x: 0, y: 1 });
    expect(me(s).placed.length).toBe(2);
  });
  it('同じ手番に排除した初期タイルは同じマスに重なる．買ったタイルは壁にならない', () => {
    const s = walled();
    draw(s, 'JUNK'); draw(s, 'JUNK'); draw(s, 'DOWN'); draw(s, 'DOWN'); draw(s, 'DOUBT'); draw(s, 'DOUBT'); // (2,2)：量2・2枚
    act(s, { type: 'stop' });
    const [, , d1, , b1, b2] = me(s).placed;
    expect(hereFx(me(s))).toEqual({ kind: 'remove', amount: 2, count: 2 });
    act(s, { type: 'resolve', buy: [], remove: [b1.id, b2.id] });
    expect(wallCells(s.players[0])).toEqual([{ pos: { x: 2, y: 2 }, n: 2 }]);
    next(s);
    draw(s, 'JUNK'); draw(s, 'JUNK'); draw(s, 'DOWN'); draw(s, 'DOWN'); // (2,1) から↑は壁：(2,1) のまま
    expect(me(s).pos).toEqual({ x: 2, y: 1 });
    act(s, { type: 'stop' });
    act(s, { type: 'resolve', buy: [], remove: [me(s).placed[2].id] }); // 片付けたい（買ったタイル）
    expect(s.players[0].walls.length).toBe(2);
    expect(d1.kind).toBe('DOWN');
  });
  it('START で止まったら START の右，次は上，両方壁なら右に重ねる．囲まれたら動けない', () => {
    const s = walled();
    for (const spot of [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }]) {
      const d = draw(s, 'DOUBT');
      act(s, { type: 'stop' });
      expect(wallSpot(me(s))).toEqual(spot);
      act(s, { type: 'resolve', buy: [], remove: [d.id] });
      next(s);
    }
    expect(wallCells(s.players[0])).toEqual([{ pos: { x: 1, y: 0 }, n: 2 }, { pos: { x: 0, y: 1 }, n: 1 }]);
    draw(s, 'JUNK');
    expect(me(s).pos).toEqual({ x: 0, y: 0 });
    draw(s, 'HES'); // どちらにも進めない：置いて，その場で止まる
    expect(s.turn).toBe('resolve');
    expect(me(s).pos).toEqual({ x: 0, y: 0 });
  });
  it('手放すで排除した初期タイルも，止まったマスに置く', () => {
    const s = walled();
    const [h] = tiles('HES');
    me(s).discard = [h];
    draw(s, 'LETGO'); act(s, { type: 'face', side: 'back' });
    act(s, { type: 'letgo', id: h.id });
    draw(s, 'WANT'); draw(s, 'JUNK');
    act(s, { type: 'stop' });
    act(s, { type: 'resolve', buy: [], remove: [] });
    expect(s.players[0].walls.map(w => [w.kind, w.pos])).toEqual([['HES', { x: 1, y: 1 }]]);
  });
  it('手番をパスすると，壁のタイルを1枚取り除ける（手番の初めだけ）', () => {
    const s = walled();
    draw(s, 'JUNK'); draw(s, 'JUNK'); draw(s, 'DOWN'); draw(s, 'DOWN'); draw(s, 'DOUBT'); draw(s, 'DOUBT');
    act(s, { type: 'stop' });
    act(s, { type: 'resolve', buy: [], remove: [me(s).placed[4].id, me(s).placed[5].id] });
    next(s);
    expect(canPass(s, me(s))).toBe(true);
    expect(() => act(s, { type: 'pass', x: 0, y: 0 })).toThrow();
    act(s, { type: 'pass', x: 2, y: 2 });
    expect(s.current).toBe(1); // 手番は終わる
    expect(s.players[0].walls.length).toBe(1);
    expect(s.players[0].regroup).toBe(false);
    next(s);
    draw(s, 'JUNK');
    expect(canPass(s, me(s))).toBe(false);
    expect(() => act(s, { type: 'pass', x: 2, y: 2 })).toThrow(); // 引いたあとはパスできない
    pass(s); next(s);
    act(s, { type: 'pass', x: 2, y: 2 });
    expect(isWall(s.players[0], { x: 2, y: 2 })).toBe(false);
  });
});

describe('v0.10 ボット', () => {
  it('ボット同士で最後まで進む（規則違反が出ない）', () => {
    for (const n of [2, 4, 6]) {
      const s = newGame(Array.from({ length: n }, (_, i) => ({ name: `B${i}`, isBot: true })), 100 + n);
      let guard = 0;
      while (s.phase === 'play' && guard++ < 20000) applyAction(s, s.current, chooseAction(s));
      expect(s.phase).toBe('over');
      expect(s.winners.length).toBeGreaterThan(0);
      for (const p of s.players) expect(ownedTiles(p).length + p.removed).toBe(12 + p.bought);
    }
  });
  it('壁ありでも，ボット同士で最後まで進む（規則違反が出ない．壁は初期タイルだけ）', () => {
    for (const n of [2, 4, 6]) {
      const s = newGame(Array.from({ length: n }, (_, i) => ({ name: `B${i}`, isBot: true })), 200 + n, { walls: true });
      let guard = 0, puts = 0;
      while (s.phase === 'play' && guard++ < 20000) applyAction(s, s.current, chooseAction(s));
      expect(s.phase).toBe('over');
      expect(s.winners.length).toBeGreaterThan(0);
      for (const p of s.players) {
        expect(ownedTiles(p).length + p.removed).toBe(12 + p.bought);
        expect(p.walls.every(w => ['WANT', 'JUNK', 'DOUBT', 'HES'].includes(w.kind) && !(w.pos.x === 0 && w.pos.y === 0))).toBe(true);
        puts += p.walls.length;
      }
      expect(puts).toBeGreaterThan(0);
    }
  });
});
