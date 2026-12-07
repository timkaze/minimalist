// v0.10案（宣言版・試作）のボット（画面・部屋から使う）
//   いまは仮の手順（数手番ぶん買ってから宣言し，重いものから捨てる）．先読みと評価関数に差し替える予定

import { Action, State, canDraw, favChoices, hereFx, mustDraw, openDirs, removable, backUsable } from './engine';
import { Kind, MARKET_TILES, TILES } from './tiles';

export const BOT_LABELS: Record<string, string> = { easy: 'ボット' };
export const DEFAULT_BOT = 'easy';

/** ボットの次の手 */
export function chooseAction(s: State): Action {
  const p = s.players[s.current];
  switch (s.turn) {
    case 'face': {
      const k = p.pending!.kind, open = openDirs(p, k);
      if (backUsable(p, k) && (p.side === 'purge' || TILES[k].back!.type !== 'pass1')) return { type: 'face', side: 'back' };
      return { type: 'face', side: 'front', dir: open.includes('U') ? 'U' : open[0] ?? null };
    }
    case 'letgo': {
      const c = [...p.discard].sort((a, b) => TILES[b.kind].weight - TILES[a.kind].weight)[0];
      return { type: 'letgo', id: c?.id ?? null };
    }
    case 'resolve': {
      const fx = hereFx(p);
      if (fx.kind === 'buy') {
        const buy: Kind[] = [];
        let left = fx.amount;
        const stock = { ...s.market };
        for (let i = 0; i < fx.count; i++) {
          const k = [...MARKET_TILES].filter(x => (stock[x] ?? 0) > 0 && TILES[x].cost! <= left).sort((a, b) => TILES[b].cost! - TILES[a].cost!)[0];
          if (!k) break;
          buy.push(k); left -= TILES[k].cost!; stock[k]!--;
        }
        return { type: 'resolve', buy, remove: [] };
      }
      const remove: number[] = [];
      let left = fx.amount;
      for (const c of [...removable(p)].sort((a, b) => TILES[b.kind].weight - TILES[a.kind].weight)) {
        if (remove.length >= fx.count) break;
        if (TILES[c.kind].weight <= left) { remove.push(c.id); left -= TILES[c.kind].weight; }
      }
      return { type: 'resolve', buy: [], remove };
    }
    case 'move': {
      if (p.canDeclare && s.round >= 6) return { type: 'declare', fav: favChoices(s)[0] ?? null };
      if (mustDraw(p)) return { type: 'draw' };
      if (p.hand.length) return { type: 'play', id: p.hand[0].id };
      if (canDraw(p) && p.placed.length + p.aside.length < 3) return { type: 'draw' };
      return { type: 'stop' };
    }
  }
}
