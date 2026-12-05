// オーバーレイ版 v0.9（試作）のルールのテスト
import { describe, expect, it } from 'vitest';
import { Action, Player, State, Tile, applyAction, fxAt, hereFx, newGame, ownedTiles, printedFx } from '../src/v09/engine';
import { Kind } from '../src/v09/tiles';
import { chooseAction } from '../src/v09/bot';

const game = (n = 2) => newGame(Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}` })), 12345);
let id = 1000;
const tiles = (...ks: Kind[]): Tile[] => ks.map(kind => ({ id: id++, kind }));
/** 袋を1枚だけにして引く（引く順番を決める） */
function draw(s: State, k: Kind, rest: Kind[] = []): Tile {
  const p = s.players[s.current];
  const keepBag = p.bag;
  const t = tiles(k)[0];
  p.bag = [t];
  applyAction(s, s.current, { type: 'draw' });
  p.bag = [...keepBag, ...tiles(...rest)];
  return t;
}
const act = (s: State, a: Action) => applyAction(s, s.current, a);
const me = (s: State): Player => s.players[s.current];

describe('v0.9 準備と盤', () => {
  it('初期の袋は7枚，決心チップも目標も無い', () => {
    const s = game(3);
    for (const p of s.players) expect(p.bag.map(c => c.kind).sort()).toEqual(['DOUBT', 'HES', 'HES', 'HES', 'JUNK', 'WANT', 'WANT']);
    expect(s.favShown.length).toBe(2);
    expect(s.favQueue.length).toBe(3);
    expect(s.market.DOWN).toBe(3);
  });
  it('福袋と運試しのマスは無い', () => {
    expect(printedFx({ x: 2, y: 0 })).toEqual({ kind: 'buy', amount: 2 });
    expect(printedFx({ x: -2, y: 1 })).toEqual({ kind: 'buy', amount: 1 });
    expect(printedFx({ x: 1, y: -1 })).toEqual({ kind: 'remove', amount: 1 });
    expect(printedFx({ x: -2, y: -2 })).toEqual({ kind: 'remove', amount: 2 });
    expect(printedFx({ x: 0, y: -2 })).toEqual({ kind: 'buy', amount: 2 });
  });
});

describe('v0.9 表と裏', () => {
  it('裏の無いタイルはそのまま盤に置いて動く', () => {
    const s = game();
    draw(s, 'WANT');
    expect(s.turn).toBe('move');
    expect(me(s).pos).toEqual({ x: 0, y: 1 });
    expect(me(s).placed.length).toBe(1);
  });
  it('両面のタイルは表か裏を選ぶ．裏は脇に置いて動かない', () => {
    const s = game();
    draw(s, 'DANSHARI');
    expect(s.turn).toBe('face');
    act(s, { type: 'face', side: 'back' });
    expect(me(s).pos).toEqual({ x: 0, y: 0 });
    expect(me(s).aside.map(c => c.kind)).toEqual(['DANSHARI']);
    draw(s, 'DOWN');
    expect(hereFx(me(s))).toEqual({ kind: 'remove', amount: 2 }); // 量1 + 断捨離の裏 +1
  });
  it('自分のタイルの上で止まったら効果なし', () => {
    const s = game();
    draw(s, 'WANT'); // START に置いて (0,1) へ
    draw(s, 'DOWN'); // (0,1) に置いて START へ戻る
    expect(me(s).pos).toEqual({ x: 0, y: 0 });
    expect(hereFx(me(s)).kind).toBe('none');
    expect(fxAt(me(s), { x: 0, y: 1 }).kind).toBe('none');
  });
  it('ためらいは止まる．決心が脇にあれば止まらず，決心は捨て山へ', () => {
    const s = game();
    draw(s, 'HES');
    act(s, { type: 'face', side: 'front', dir: 'L' });
    expect(s.turn).toBe('resolve');

    const t = game();
    draw(t, 'RESOLVE');
    act(t, { type: 'face', side: 'back' });
    draw(t, 'HES');
    act(t, { type: 'face', side: 'front', dir: 'L' });
    expect(t.turn).toBe('move');
    expect(me(t).aside.length).toBe(0);
    expect(me(t).discard.some(c => c.kind === 'RESOLVE')).toBe(true);
    expect(me(t).placed.map(c => c.kind)).toEqual(['HES']);
  });
  it('少なくとも1枚は袋から引く', () => {
    const s = game();
    expect(() => act(s, { type: 'stop' })).toThrow();
  });
});

describe('v0.9 取得と排除', () => {
  it('取得したタイルは袋に入る', () => {
    const s = game();
    draw(s, 'JUNK'); // (1,0) 額2
    act(s, { type: 'stop' });
    const p = me(s);
    act(s, { type: 'resolve', buy: ['DOWN', 'DOWN'], remove: [] });
    expect(p.bag.filter(c => c.kind === 'DOWN').length).toBe(2);
    expect(p.discard.map(c => c.kind)).toEqual(['JUNK']);
    expect(s.market.DOWN).toBe(0);
  });
  it('脇のタイルは排除できない．盤のタイルは重さと条件を見る', () => {
    const s = game();
    const p = me(s);
    const a = draw(s, 'DANSHARI');
    act(s, { type: 'face', side: 'back' });
    const d = draw(s, 'DOWN'); // (0,-1) 量1+1
    const h = draw(s, 'HES');
    act(s, { type: 'face', side: 'front', dir: 'L' }); // (-1,-1) 量1+1，理性1
    expect(s.turn).toBe('resolve');
    expect(hereFx(p)).toEqual({ kind: 'remove', amount: 2 });
    expect(() => act(s, { type: 'resolve', buy: [], remove: [a.id] })).toThrow();
    expect(() => act(s, { type: 'resolve', buy: [], remove: [h.id, d.id] })).toThrow(); // 重さ3 > 量2
    act(s, { type: 'resolve', buy: [], remove: [h.id] });
    expect(p.removed).toBe(1);
    expect(p.discard.map(c => c.kind).sort()).toEqual(['DANSHARI', 'DOWN']);
  });
  it('理性の条件：中央の列ではためらいを排除できない．冷静の裏があればできる', () => {
    const s = game();
    const p = me(s);
    p.pos = { x: 0, y: -3 };
    const h = tiles('HES')[0];
    p.placed.push({ ...h, pos: { x: 1, y: -3 } });
    p.drew = true;
    s.turn = 'resolve';
    expect(() => act(s, { type: 'resolve', buy: [], remove: [h.id] })).toThrow();
    p.aside.push(...tiles('CALM'));
    act(s, { type: 'resolve', buy: [], remove: [h.id] });
    expect(p.removed).toBe(1);
  });
  it('道連れ袋の裏：1枚の重さを0にする', () => {
    const s = game();
    const p = me(s);
    p.pos = { x: -1, y: -1 }; // 量1，理性1
    const h = tiles('HES', 'DOWN');
    p.placed.push({ ...h[0], pos: { x: 0, y: -1 } }, { ...h[1], pos: { x: 0, y: 0 } });
    p.aside.push(...tiles('DRAG'));
    p.drew = true;
    s.turn = 'resolve';
    act(s, { type: 'resolve', buy: [], remove: h.map(c => c.id) }); // ためらいの重さ2を0に，片付けたい1
    expect(p.removed).toBe(2);
  });
});

describe('v0.9 新しいタイル', () => {
  it('見比べる：2枚めくって1枚を使い，もう1枚は捨て山へ', () => {
    const s = game();
    const p = me(s);
    draw(s, 'COMPARE');
    p.bag = tiles('HES', 'DOWN');
    act(s, { type: 'face', side: 'back' });
    expect(s.turn).toBe('compare');
    act(s, { type: 'pick', id: p.reveal.find(c => c.kind === 'DOWN')!.id });
    expect(p.pos).toEqual({ x: 0, y: -1 });
    expect(p.discard.map(c => c.kind)).toEqual(['HES']);
  });
  it('手放す：捨て山から1枚を排除．条件は今いる列で見る', () => {
    const s = game();
    const p = me(s);
    const h = tiles('HES')[0];
    p.discard.push(h);
    draw(s, 'LETGO');
    act(s, { type: 'face', side: 'back' });
    expect(s.turn).toBe('letgo');
    expect(() => act(s, { type: 'letgo', id: h.id })).toThrow(); // 中央の列
    act(s, { type: 'letgo', id: null });
    p.pos = { x: -1, y: 0 };
    p.hand.push(...tiles('LETGO'));
    act(s, { type: 'play', id: p.hand[0].id });
    act(s, { type: 'face', side: 'back' });
    act(s, { type: 'letgo', id: h.id });
    expect(p.removed).toBe(1);
    expect(p.discard.length).toBe(0);
  });
  it('寄り道：2枚を手札に持つ．手札のためらいは置くまで止まらない．残りは手番の終わりに捨て山へ', () => {
    const s = game();
    const p = me(s);
    draw(s, 'DETOUR');
    p.bag = tiles('HES', 'DOWN');
    act(s, { type: 'face', side: 'back' });
    expect(p.hand.map(c => c.kind).sort()).toEqual(['DOWN', 'HES']);
    expect(s.turn).toBe('move');
    act(s, { type: 'play', id: p.hand.find(c => c.kind === 'DOWN')!.id });
    act(s, { type: 'stop' });
    act(s, { type: 'resolve', buy: [], remove: [] });
    expect(p.hand.length).toBe(0);
    expect(p.discard.map(c => c.kind).sort()).toEqual(['DETOUR', 'DOWN', 'HES']);
  });
});

describe('v0.9 お気に入り', () => {
  it('とっておき：手札を2枚まで持ち越す', () => {
    const s = game();
    const p = me(s);
    p.perms.push('KEEP');
    p.hand.push(...tiles('HES', 'DOWN', 'WANT'));
    draw(s, 'JUNK');
    act(s, { type: 'stop' });
    expect(() => act(s, { type: 'resolve', buy: [], remove: [], keep: p.hand.map(c => c.id) })).toThrow();
    act(s, { type: 'resolve', buy: [], remove: [], keep: [p.hand[0].id, p.hand[1].id] });
    expect(p.hand.map(c => c.kind)).toEqual(['HES', 'DOWN']);
  });
  it('すぐ使う：取得したタイルは手札に入り，次の手番の終わりまで持てる', () => {
    const s = game();
    const p = me(s);
    p.perms.push('QUICK');
    draw(s, 'JUNK');
    act(s, { type: 'stop' });
    act(s, { type: 'resolve', buy: ['DOWN'], remove: [] });
    expect(p.hand.map(c => c.kind)).toEqual(['DOWN']);
    // 相手の手番
    draw(s, 'WANT'); act(s, { type: 'stop' }); act(s, { type: 'resolve', buy: [], remove: [] });
    draw(s, 'WANT'); act(s, { type: 'stop' }); act(s, { type: 'resolve', buy: [], remove: [] });
    expect(p.hand.length).toBe(0);
  });
  it('掘り出し物：手番の初めに捨て山から1枚を手札へ', () => {
    const s = game(2);
    s.players[1].perms.push('DIG');
    s.players[1].discard.push(...tiles('DOWN'));
    draw(s, 'WANT'); act(s, { type: 'stop' }); act(s, { type: 'resolve', buy: [], remove: [] });
    expect(s.turn).toBe('dig');
    act(s, { type: 'dig', id: s.players[1].discard[0].id });
    expect(s.players[1].hand.map(c => c.kind)).toEqual(['DOWN']);
    expect(s.turn).toBe('move');
  });
  it('定位置：脇のタイルは手番の終わりに袋へ戻る', () => {
    const s = game();
    const p = me(s);
    p.perms.push('HOME');
    draw(s, 'DANSHARI');
    act(s, { type: 'face', side: 'back' });
    act(s, { type: 'stop' });
    act(s, { type: 'resolve', buy: [], remove: [] });
    expect(p.bag.some(c => c.kind === 'DANSHARI')).toBe(true);
    expect(p.discard.length).toBe(0);
  });
  it('大容量ゴミ袋：量の枚数まで捨て山からも排除', () => {
    const s = game();
    const p = me(s);
    p.perms.push('BAG');
    const d = tiles('DOWN', 'WANT', 'DOUBT');
    p.discard.push(...d);
    draw(s, 'DOWN'); // (0,-1) 量1
    act(s, { type: 'stop' });
    expect(() => act(s, { type: 'resolve', buy: [], remove: [d[0].id, d[1].id] })).toThrow();
    act(s, { type: 'resolve', buy: [], remove: [d[1].id] }); // 重さは数えない
    expect(p.removed).toBe(1);
  });
  it('並びを流す：額1で2枚を山の底へ', () => {
    const s = game();
    const before = [...s.favShown];
    draw(s, 'JUNK');
    act(s, { type: 'stop' });
    act(s, { type: 'flush' });
    expect(s.favShown).not.toEqual(before);
    expect(s.favQueue.slice(-2)).toEqual(before);
    expect(() => act(s, { type: 'resolve', buy: ['DOWN', 'DOWN'], remove: [] })).toThrow(); // 額2のうち1を使った
  });
});

describe('v0.9 終わり方', () => {
  it('持ち物が0枚になったら片付けを終え，そのラウンドの最後で終了', () => {
    const s = game();
    const p = me(s);
    p.bag = [];
    const d = draw(s, 'DOWN');
    p.bag = [];
    act(s, { type: 'stop' });
    act(s, { type: 'resolve', buy: [], remove: [d.id] });
    expect(p.finished).toBe(true);
    expect(s.phase).toBe('play');
    draw(s, 'WANT'); act(s, { type: 'stop' }); act(s, { type: 'resolve', buy: [], remove: [] });
    expect(s.phase).toBe('over');
    expect(s.winners).toEqual([0]);
  });
  it('ボット同士で最後まで進む（タイルの総数が合う）', () => {
    for (const seed of [1, 2]) {
      const s = newGame([{ name: 'A', isBot: true }, { name: 'B', isBot: true }], seed);
      let guard = 0;
      while (s.phase === 'play' && guard++ < 20000) applyAction(s, s.current, chooseAction(s, 3));
      expect(s.phase).toBe('over');
      for (const p of s.players) expect(ownedTiles(p).length + p.removed).toBe(7 + p.bought - p.perms.length);
    }
  });
});
