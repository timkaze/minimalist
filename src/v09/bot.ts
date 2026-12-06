// v0.9（試作）のボット（画面・部屋から使う）：先読み（search.ts）＋評価関数（value.ts）
//   評価関数の数値は params.json（自己対戦で調整したもの．training/v09-evolve.ts）．空なら手で置いた値

import { Action, State } from './engine';
import { chooseSearch } from './search';
import { Params, makeEvaluator } from './value';
import tuned from './params.json';

export const BOT_LABELS: Record<string, string> = { easy: 'ボット' };
export const DEFAULT_BOT = 'easy';

const ev = makeEvaluator(tuned as Params);

/** plies：「引く」を何枚ぶん先まで読むか（2 = 3枚先まで．1 より片付け終わるまでが1割ほど短い） */
export function chooseAction(s: State, plies = 2): Action {
  // 定位置は「持つと片付けが 1.8 手番遅くなる」と測れたので買わない（式は「持って遅くなる」を表せないため，ここで外す）
  return chooseSearch(s, { ev, plies, ban: ['HOME'] });
}
