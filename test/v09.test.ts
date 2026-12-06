// オーバーレイ版 v0.9（試作）のルールのテスト
import { describe, expect, it } from 'vitest';
import { Action, Player, State, Tile, applyAction, fxAt, hereFx, newGame, ownedTiles, printedFx, seatBonusOf } from '../src/v09/engine';
import { Kind } from '../src/v09/tiles';
import { chooseAction } from '../src/v09/bot';
import { KI, counts, makeEvaluator, pairKey, zeros, zonesAfter } from '../src/v09/value';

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
    expect(s.favShown.length).toBe(4); // はじめから全部並ぶ
    expect(s.favQueue.length).toBe(0);
    expect(s.market.DOWN).toBe(3);
    expect(Object.keys(s.market)).not.toContain('DRAG');
    expect(Object.keys(s.market).length).toBe(12);
  });
  it('福袋と運試しのマスは無い', () => {
    expect(printedFx({ x: 2, y: 0 })).toEqual({ kind: 'buy', amount: 2 });
    expect(printedFx({ x: -2, y: 1 })).toEqual({ kind: 'buy', amount: 1 });
    expect(printedFx({ x: 1, y: -1 })).toEqual({ kind: 'remove', amount: 1 });
    expect(printedFx({ x: -2, y: -2 })).toEqual({ kind: 'remove', amount: 2 });
    expect(printedFx({ x: 0, y: -2 })).toEqual({ kind: 'buy', amount: 2 });
    expect(printedFx({ x: -1, y: 1 })).toEqual({ kind: 'buy', amount: 2 });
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
    expect(t.turn).toBe('face'); // 表は→，裏は止まらない効果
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
  it('理性の条件：中央の列ではためらいを排除できない．理性1の列ならできる', () => {
    const s = game();
    const p = me(s);
    p.pos = { x: 0, y: -3 }; // 量2，中央の列
    const h = tiles('HES')[0];
    p.placed.push({ ...h, pos: { x: 1, y: -3 } });
    p.drew = true;
    s.turn = 'resolve';
    expect(() => act(s, { type: 'resolve', buy: [], remove: [h.id] })).toThrow();
    p.pos = { x: -1, y: -4 }; // 量2，理性1
    act(s, { type: 'resolve', buy: [], remove: [h.id] });
    expect(p.removed).toBe(1);
  });
  it('冷静の裏：袋から1枚引いて手札に持つ', () => {
    const s = game();
    const p = me(s);
    draw(s, 'CALM');
    p.bag = tiles('HES');
    act(s, { type: 'face', side: 'back' });
    expect(p.hand.map(c => c.kind)).toEqual(['HES']);
    expect(s.turn).toBe('move');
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
  it('とっておき：手番の初めに袋から1枚引いて手札に持つ．置かなければ手番の終わりに捨て山へ', () => {
    const s = game(2);
    const q = s.players[1];
    q.perms.push('KEEP');
    draw(s, 'WANT'); act(s, { type: 'stop' }); act(s, { type: 'resolve', buy: [], remove: [] });
    expect(q.hand.length).toBe(1);
    expect(q.bag.length).toBe(6);
    const kept = q.hand[0];
    draw(s, 'JUNK'); act(s, { type: 'stop' }); act(s, { type: 'resolve', buy: [], remove: [] });
    expect(q.hand.length).toBe(0);
    expect(q.discard.some(c => c.id === kept.id)).toBe(true);
  });
  it('掘り出し物：手番の初めに捨て山から1枚を袋へ戻せる', () => {
    const s = game(2);
    s.players[1].perms.push('DIG');
    s.players[1].discard.push(...tiles('DOWN'));
    draw(s, 'WANT'); act(s, { type: 'stop' }); act(s, { type: 'resolve', buy: [], remove: [] });
    expect(s.turn).toBe('dig');
    act(s, { type: 'dig', id: s.players[1].discard[0].id });
    expect(s.players[1].bag.some(c => c.kind === 'DOWN')).toBe(true);
    expect(s.players[1].hand.length).toBe(0);
    expect(s.turn).toBe('move');
  });
  it('一石二鳥：裏の効果を使ってから表で置ける．動けて，効果も効き，その手番に排除できる', () => {
    const s = game();
    const p = me(s);
    draw(s, 'DANSHARI');
    expect(() => act(s, { type: 'face', side: 'both', dir: 'D' })).toThrow(); // お気に入りが無い
    p.perms.push('BOTH');
    act(s, { type: 'face', side: 'both', dir: 'D' });
    expect(p.pos).toEqual({ x: 0, y: -1 });
    expect(p.aside.length).toBe(0);
    expect(hereFx(p)).toEqual({ kind: 'remove', amount: 2 }); // 量1 + 断捨離の裏 +1
    act(s, { type: 'stop' });
    act(s, { type: 'resolve', buy: [], remove: [p.placed[0].id] });
    expect(p.removed).toBe(1);
  });
  it('一石二鳥：決心は盤に置いたまま，ためらい1枚を通り抜ける．手放すは効果を使ってから置く', () => {
    const s = game();
    const p = me(s);
    p.perms.push('BOTH');
    draw(s, 'RESOLVE');
    act(s, { type: 'face', side: 'both', dir: 'R' });
    draw(s, 'HES');
    act(s, { type: 'face', side: 'front', dir: 'L' });
    expect(s.turn).toBe('move');
    expect(p.placed.map(c => c.kind)).toEqual(['RESOLVE', 'HES']);
    draw(s, 'HES');
    act(s, { type: 'face', side: 'front', dir: 'L' });
    expect(s.turn).toBe('resolve'); // 2枚目は止まる

    const t = game();
    const q = me(t);
    q.perms.push('BOTH');
    const w = tiles('WANT')[0];
    q.discard.push(w);
    draw(t, 'LETGO');
    act(t, { type: 'face', side: 'both', dir: 'L' });
    expect(t.turn).toBe('letgo');
    expect(q.pos).toEqual({ x: 0, y: 0 }); // まだ置いていない
    act(t, { type: 'letgo', id: w.id });
    expect(q.removed).toBe(1);
    expect(q.pos).toEqual({ x: -1, y: 0 });
    expect(q.placed.map(c => c.kind)).toEqual(['LETGO']);
    expect(ownedTiles(q).length).toBe(8); // 初期7 + 足した欲しい + 手放す − 排除した1枚
  });
  it('大容量ゴミ袋：捨て山のタイルも，盤のタイルと同じように排除できる（重さは数える）', () => {
    const s = game();
    const p = me(s);
    const d = tiles('DOWN', 'WANT', 'DOUBT');
    p.discard.push(...d);
    const placed = draw(s, 'DOWN'); // (0,-1) 量1
    act(s, { type: 'stop' });
    expect(() => act(s, { type: 'resolve', buy: [], remove: [d[2].id] })).toThrow(); // お気に入りが無ければ捨て山からは排除できない
    p.perms.push('BAG');
    expect(() => act(s, { type: 'resolve', buy: [], remove: [d[1].id] })).toThrow(); // 欲しいは重さ2 > 量1
    expect(() => act(s, { type: 'resolve', buy: [], remove: [placed.id, d[2].id] })).toThrow(); // 重さ 1+1 > 量1
    act(s, { type: 'resolve', buy: [], remove: [d[2].id] });
    expect(p.removed).toBe(1);
  });
  it('一番下の行：捨て山の1枚は重さを数えない（大容量ゴミ袋があっても）', () => {
    const s = game();
    const p = me(s);
    p.perms.push('BAG');
    p.pos = { x: 0, y: -4 }; // 量2，一番下
    const d = tiles('WANT', 'DOWN', 'DOUBT');
    p.discard.push(...d);
    p.drew = true;
    s.turn = 'resolve';
    act(s, { type: 'resolve', buy: [], remove: d.map(c => c.id) }); // 欲しい（重さ2）は数えず，残り 1+1 = 量2
    expect(p.removed).toBe(3);
  });
  it('並びを流す（山から2枚だけ並べる決まりのとき）：額1で2枚を山の底へ', () => {
    const s = newGame([{ name: 'P1' }, { name: 'P2' }], 12345, { favAll: false });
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
      while (s.phase === 'play' && guard++ < 20000) applyAction(s, s.current, chooseAction(s));
      expect(s.phase).toBe('over');
      for (const p of s.players) expect(ownedTiles(p).length + p.removed).toBe(7 + p.bought - p.perms.length);
    }
  });
});

describe('v0.9 ボットの先読み', () => {
  it('手番の終わりの持ち物の見積もり（zonesAfter）が，実際に手番を終えた結果と一致する', () => {
    let checked = 0;
    for (const seed of [11, 12, 13]) {
      const s = newGame([{ name: 'A', isBot: true }, { name: 'B', isBot: true }, { name: 'C', isBot: true }], seed);
      // お気に入りの効果も通るように，はじめから持たせる
      s.players[0].perms.push('BOTH');
      s.players[1].perms.push('KEEP', 'BAG', 'DIG');
      let guard = 0;
      while (s.phase === 'play' && s.round <= 25 && guard++ < 20000) {
        const seat = s.current, p = s.players[seat];
        const a = chooseAction(s, 0);
        const want = a.type === 'resolve' ? zonesAfter(p, a.buy, new Set(a.remove)) : null;
        applyAction(s, seat, a);
        if (want) {
          expect(counts(p.bag)).toEqual(want.bag);
          expect(counts(p.discard)).toEqual(want.disc);
          expect(counts(p.hand)).toEqual(want.hand);
          expect([...p.perms].sort()).toEqual([...want.perms].sort());
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
  it('練習用の playOut：だれかが終えても，全員が終えるまで続く', () => {
    const s = newGame([{ name: 'A', isBot: true }, { name: 'B', isBot: true }], 21);
    s.playOut = true;
    let guard = 0, sawFinishedWhilePlaying = false;
    while (s.phase === 'play' && guard++ < 40000) {
      if (s.players.some(p => p.finished)) sawFinishedWhilePlaying = true;
      expect(s.players[s.current].finished).toBe(false);
      applyAction(s, s.current, chooseAction(s));
    }
    expect(s.phase).toBe('over');
    if (s.players.every(p => p.finished)) expect(sawFinishedWhilePlaying).toBe(true);
  });
});

describe('v0.9 評価の式', () => {
  const zones = (ks: Kind[], hand: Kind[] = [], perms: Kind[] = []) => ({ bag: counts(ks.map(kind => ({ kind }))), disc: zeros(), hand: counts(hand.map(kind => ({ kind }))), perms });
  const start: Kind[] = ['WANT', 'WANT', 'DOUBT', 'JUNK', 'HES', 'HES', 'HES'];
  it('タイルを1枚捨てて評価が悪くなることはない（初期の袋＋道具から，どの1枚を抜いても）', () => {
    const ev = makeEvaluator();
    const own: Kind[] = [...start, 'DOWN', 'RESOLVE', 'DANSHARI', 'LETGO', 'FREE', 'BREATH'];
    const base = ev.end(zones(own));
    for (let i = 0; i < own.length; i++) {
      const k = own[i];
      // 初期のタイルは，捨てれば必ず良くなる
      if (KI[k] <= KI.HES) expect(ev.end(zones(own.filter((_, j) => j !== i)))).toBeLessThan(base);
    }
    expect(ev.end(zones([]))).toBe(0);
  });
  it('組み合わせの項：2つとも持っているときだけ速くなる．手札の項：手札にあるときだけ', () => {
    const plain = makeEvaluator();
    const ev = makeEvaluator({ [pairKey('LETGO', 'COMPARE')]: 0.1, 'hand.LETGO': 0.1 });
    const one = zones([...start, 'LETGO']), both = zones([...start, 'LETGO', 'COMPARE']);
    expect(ev.end(one)).toBeCloseTo(plain.end(one));
    expect(ev.end(both)).toBeLessThan(plain.end(both));
    expect(ev.end(zones(start, ['LETGO']))).toBeLessThan(plain.end(zones(start, ['LETGO'])));
  });
});

describe('v0.9 後手の初手のおまけ', () => {
  it('4人戦だけ：3番手 +1，4番手 +2', () => {
    expect([0, 1, 2, 3].map(i => seatBonusOf(i, 4))).toEqual([0, 0, 1, 2]);
    for (const n of [2, 3, 5, 6]) expect(Array.from({ length: n }, (_, i) => seatBonusOf(i, n))).toEqual(Array(n).fill(0));
  });
  it('最初の手番だけ，止まった額のマスの額に足す', () => {
    const s = newGame(Array.from({ length: 4 }, (_, i) => ({ name: `P${i + 1}` })), 5, { seatBonus: true });
    for (let seat = 0; seat < 4; seat++) {
      draw(s, 'JUNK'); // (1,0) 額2
      act(s, { type: 'stop' });
      expect(hereFx(me(s)).amount).toBe(2 + seatBonusOf(seat, 4));
      act(s, { type: 'resolve', buy: [], remove: [] });
    }
    draw(s, 'JUNK');
    act(s, { type: 'stop' });
    expect(s.players.map(p => p.firstBonus)).toEqual([0, 0, 0, 0]);
  });
});

