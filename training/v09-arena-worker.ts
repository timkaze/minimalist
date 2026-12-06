// v09-arena.ts の Pool から呼ばれる働き手：標準入力から仕事（JSON を1行ずつ）を受け，結果を1行ずつ返す
import { createInterface } from 'node:readline';
import { Job, runJob } from './v09-arena';
import { TILES } from '../src/v09/tiles';

// 試すための切り替え：V09_BOTH=3c1（一石二鳥をコスト3・理性1に）／5（コスト5・条件なし）など．「数字」「c＋理性」「i＋衝動」
const both = /^(\d+)(?:c(\d))?(?:i(\d))?$/.exec(process.env.V09_BOTH ?? '');
if (both) Object.assign(TILES.BOTH, { cost: +both[1], calmNeed: both[2] ? +both[2] : undefined, buyNeed: both[3] ? +both[3] : undefined });

createInterface({ input: process.stdin }).on('line', line => {
  process.stdout.write(JSON.stringify(runJob(JSON.parse(line) as Job)) + '\n');
});
