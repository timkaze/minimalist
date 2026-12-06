// v09-arena.ts の Pool から呼ばれる働き手：標準入力から仕事（JSON を1行ずつ）を受け，結果を1行ずつ返す
import { createInterface } from 'node:readline';
import { Job, runJob } from './v09-arena';
import { TRY } from '../src/v09/engine';

// 試すための切り替え：V09_KODAWARI=buy|remove（こだわりを額だけ／量だけにする）
if (process.env.V09_KODAWARI === 'buy' || process.env.V09_KODAWARI === 'remove') TRY.kodawari = process.env.V09_KODAWARI;

createInterface({ input: process.stdin }).on('line', line => {
  process.stdout.write(JSON.stringify(runJob(JSON.parse(line) as Job)) + '\n');
});
