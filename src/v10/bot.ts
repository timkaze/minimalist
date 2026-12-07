// v0.10案（宣言版・試作）のボット（画面・部屋から使う）：先読み（search.ts）＋評価関数（value.ts）
//   評価関数の数値は params.json（自己対戦で調整したもの．training/v10-evolve.ts）．空なら手で置いた値
//   壁のルール（rules.walls）のときは，壁ありの対戦で調整した params-walls.json を使う

import { Action, State } from './engine';
import { chooseSearch } from './search';
import { Params, makeEvaluator } from './value';
import tuned from './params.json';
import tunedWalls from './params-walls.json';

export const BOT_LABELS: Record<string, string> = { easy: 'ボット' };
export const DEFAULT_BOT = 'easy';

const ev = makeEvaluator(tuned as Params);
const evWalls = makeEvaluator(tunedWalls as Params, { walls: true });

/** ボットの次の手．plies：「引く」を何枚ぶん先まで読むか（2 = 3枚先まで） */
export function chooseAction(s: State, plies = 2): Action {
  return chooseSearch(s, { ev: s.rules.walls ? evWalls : ev, plies });
}
