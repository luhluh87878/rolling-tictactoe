import assert from 'node:assert/strict';
import {
  getGeometry,
  createInitialState,
  isLegalMove,
  applyMove,
  applyElimination,
  getDoomedCell,
  getWinningMoves,
  hasImmediateThreat,
  encodeMove,
  encodeElimination,
  replayHistory
} from '../js/engine.js';

// 1. 幾何查表數量驗證
{
  const g1 = getGeometry('classic_1v1');
  const g3 = getGeometry('ffa_3p');
  assert.equal(g1.winLines.length, 28, '5x5 連 4 應有 28 條連線');
  assert.equal(g3.winLines.length, 48, '5x5 連 3 應有 48 條連線');
}

// 2. FIFO 第 5 顆退場、禁下原位與不可變深拷貝驗證
{
  let s = createInitialState('classic_1v1');
  const snapshots = [s];
  // P1: 0, 1, 2, 10 (4 顆滿) | P2: 5, 6, 7, 15 (4 顆滿)
  const moves = [0, 5, 1, 6, 2, 7, 10, 15];
  for (const m of moves) {
    const res = applyMove(s, m);
    assert.equal(res.valid, true);
    s = res.state;
    snapshots.push(s);
  }

  assert.equal(getDoomedCell(s, 1), 0, 'P1 最舊棋子應為 0 格');
  assert.equal(isLegalMove(s, 0), false, '當回合禁止重下即將消失的原位 0 格');

  // 驗證 getWinningMoves：P1 若下 3 格，0 格會先消失，無法連成 [0,1,2,3]
  assert.deepEqual(getWinningMoves(s, 1), [], '依賴過期老子 0 格的假連四不應判為即勝');
  assert.equal(hasImmediateThreat(s, 1), false);

  // P1 下第 5 顆於 3 格 -> 0 格消失，不構成獲勝
  const res5 = applyMove(s, 3);
  assert.equal(res5.valid, true);
  assert.equal(res5.delta.expiredCell, 0);
  assert.equal(res5.state.board[0], 0);
  assert.equal(res5.state.status, 'playing');

  // 驗證歷史快照完全未被修改（TypedArray 深拷貝）
  assert.equal(snapshots[0].board[0], 0);
  assert.equal(snapshots[8].board[0], 1);
  assert.deepEqual(snapshots[8].queues[1], [0, 1, 2, 10]);
}

// 3. 三人混戰淘汰清盤、輪次轉移、ply 不遞增與防重複淘汰驗證
{
  let s = createInitialState('ffa_3p');
  // P1->0, P2->6, P3->12
  s = applyMove(s, 0).state;
  s = applyMove(s, 6).state;
  s = applyMove(s, 12).state;
  assert.equal(s.ply, 3);
  assert.equal(s.turn, 1);

  // 非行動方 P2 認輸淘汰 -> 清空 6 格，turn 仍為 1，ply 維持 3
  const elim2 = applyElimination(s, 2, 'resign');
  assert.equal(elim2.valid, true);
  assert.deepEqual(elim2.clearedCells, [6]);
  assert.equal(elim2.state.board[6], 0);
  assert.equal(elim2.state.turn, 1);
  assert.equal(elim2.state.ply, 3);
  assert.equal(elim2.state.status, 'playing');

  // 重複淘汰 P2 必須被拒絕
  const dupElim = applyElimination(elim2.state, 2, 'timeout');
  assert.equal(dupElim.valid, false);

  // 行動方 P1 超時淘汰 -> 僅剩 P3 存活，P3 直接獲勝
  const elim1 = applyElimination(elim2.state, 1, 'timeout');
  assert.equal(elim1.valid, true);
  assert.equal(elim1.state.status, 'won');
  assert.equal(elim1.state.winner, 3);
  assert.equal(elim1.state.endReason, 'timeout');
}

// 4. 棋譜編碼與 replayHistory 一致性驗證
{
  const h =
    encodeMove(0) + encodeMove(6) + encodeMove(12) +
    encodeElimination(2, 'resign') +
    encodeElimination(1, 'timeout');

  const rep = replayHistory('ffa_3p', h, { recordTimeline: true });
  assert.equal(rep.valid, true);
  assert.equal(rep.state.winner, 3);
  assert.equal(rep.state.endReason, 'timeout');
  assert.equal(rep.timeline.length, h.length + 1);

  // 終局後追加多餘字元必須判非法
  const badRep = replayHistory('ffa_3p', h + encodeMove(4));
  assert.equal(badRep.valid, false);
  assert.equal(badRep.errorAt, h.length);
}

console.log('✅ All Module 2 (engine.js) unit tests passed!');
