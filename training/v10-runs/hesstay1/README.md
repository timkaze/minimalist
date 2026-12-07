# 試し：ためらいが進まない（2026-12-07）

ためらいを「↑か→に進んで止まる」から「動かずに，その場で止まる」に変えた場合の測定．
リポジトリの外の写しで `src/v10/tiles.ts` の `HES` の向きを `[]` にしただけ（ほかの数字・壁なし・仕切り直しありは `final` と同じ）．
**リポジトリのルールには入れていない．**

- `params.json`：この案でボットの数値を調整し直したもの（`final` の数値から，5世代＋8世代．`final` より調整は浅い）
- `metrics.md`：4人戦 300 試合の統計（検査は各 150 試合）．比べる相手は `../final/metrics.md`・`../nowalls2/metrics.md`
- `duel.txt`：評価の「速さの上限」を 1.6 倍にしたボット 2人 対 ふつう 2人（200 試合）．どちらも同じ買い方になり，差は出なかった

再現：`HES` の向きを `[]` にして `INIT=training/v10-runs/hesstay1/params.json` で `v10-evolve.ts`，または `v10-metrics.ts 名前 300 training/v10-runs/hesstay1/params.json`．
