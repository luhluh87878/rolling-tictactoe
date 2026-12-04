/**
 * 共用零配置位元殘局求解核心 (js/puzzle_solver.js)
 * 版本：v3.4.0（雲端腳本 / Web Worker / 主執行緒三端共用單一真相來源）
 * - 零配置 Make/Unmake 環形佇列狀態機
 * - 精確處理 FIFO 對手最舊棋子 (q2[0]) 過期開門威脅
 * - 3 半手免遞迴精確判定 (hasMateIn3) + 5 半手全盤窮舉 + 7~13 半手迫殺搜尋
 * - 相對距離 Zobrist 置換表 + 零窗截斷 + 回溯加深度搜索
 */

import {
  getGeometry,
  createInitialState,
  applyMove,
  getLegalMoves,
  replayHistory,
  encodeMove
} from './engine.js';

const GEO = getGeometry('classic_1v1');
const WIN_MASKS = GEO.winMasks;
const CELL_TO_LINES = GEO.cellToLines;

export const MATE_SCORE = 100000;
const MATE_BOUND = MATE_SCORE - 500;

const TT_SIZE = 1 << 16; // 65,536 slots
const TT_MASK = TT_SIZE - 1;
const TT_EXACT = 1;
const TT_LOWER = 2;
const TT_UPPER = 3;

export const CENTER_ORDER = [
  12, 6, 7, 8, 11, 13, 16, 17, 18,
  2, 10, 14, 22, 1, 3, 5, 9, 15, 19, 21, 23,
  0, 4, 20, 24
];

const MOVE_RANK_MAP = (() => {
  const m = new Uint8Array(25);
  for (let i = 0; i < CENTER_ORDER.length; i++) m[CENTER_ORDER[i]] = i;
  return m;
})();

export function hashString32(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createMulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 權重星級：1★(35%) > 2★(28%) > 3★(20%) > 4★(12%) > 5★(5%)
export function pickWeightedTargetStars(dateKey) {
  const roll = hashString32(`rolling_ttt_star_weight_${dateKey}`) % 100;
  if (roll < 35) return 1;
  if (roll < 63) return 2;
  if (roll < 83) return 3;
  if (roll < 95) return 4;
  return 5;
}

/* ==========================================================================
 * 一、 Zobrist 雙 32-bit 雜湊與相對距離定長置換表
 * ========================================================================== */

const Z_LO = Array.from({ length: 3 }, () =>
  Array.from({ length: 4 }, () => new Uint32Array(25))
);
const Z_HI = Array.from({ length: 3 }, () =>
  Array.from({ length: 4 }, () => new Uint32Array(25))
);
let Z_TURN_LO = 0;
let Z_TURN_HI = 0;

(() => {
  const rng = createMulberry32(0x9E3779B9);
  for (let p = 1; p <= 2; p++) {
    for (let slot = 0; slot < 4; slot++) {
      for (let cell = 0; cell < 25; cell++) {
        Z_LO[p][slot][cell] = (rng() * 0xFFFFFFFF) >>> 0;
        Z_HI[p][slot][cell] = (rng() * 0xFFFFFFFF) >>> 0;
      }
    }
  }
  Z_TURN_LO = (rng() * 0xFFFFFFFF) >>> 0;
  Z_TURN_HI = (rng() * 0xFFFFFFFF) >>> 0;
})();

const ttKeyLo = new Uint32Array(TT_SIZE);
const ttKeyHi = new Uint32Array(TT_SIZE);
const ttDepth = new Int8Array(TT_SIZE);
const ttFlag = new Uint8Array(TT_SIZE);
const ttScore = new Int32Array(TT_SIZE);

function clearTT() {
  ttFlag.fill(0);
}

/* ==========================================================================
 * 二、 零配置位元狀態機（Make / Unmake Move）
 * ========================================================================== */

function createFastBoard() {
  return {
    board: new Int8Array(25),
    masks: new Uint32Array(3),
    q1: new Int8Array(4),
    q2: new Int8Array(4),
    len1: 0,
    len2: 0,
    turn: 1,
    ply: 0
  };
}

function stateToFastBoard(state) {
  const fb = createFastBoard();
  fb.board.set(state.board);
  fb.masks[1] = state.masks[1] >>> 0;
  fb.masks[2] = state.masks[2] >>> 0;
  const q1 = state.queues[1] || [];
  const q2 = state.queues[2] || [];
  fb.len1 = q1.length;
  fb.len2 = q2.length;
  for (let i = 0; i < fb.len1; i++) fb.q1[i] = q1[i];
  for (let i = 0; i < fb.len2; i++) fb.q2[i] = q2[i];
  fb.turn = state.turn;
  fb.ply = state.ply;
  return fb;
}

function getBaseMask(fb, p) {
  if (p === 1) {
    return fb.len1 === 4 ? (fb.masks[1] & ~(1 << fb.q1[0])) >>> 0 : fb.masks[1];
  }
  return fb.len2 === 4 ? (fb.masks[2] & ~(1 << fb.q2[0])) >>> 0 : fb.masks[2];
}

function getWinningBitmask(pBaseMask, occupiedMask) {
  let winBits = 0;
  for (let i = 0; i < WIN_MASKS.length; i++) {
    const wMask = WIN_MASKS[i];
    const rem = wMask & ~pBaseMask;
    if (rem !== 0 && (rem & (rem - 1)) === 0 && (occupiedMask & rem) === 0) {
      winBits |= rem;
    }
  }
  return winBits >>> 0;
}

function makeMoveFast(fb, cell) {
  const p = fb.turn;
  let expired = -1;

  if (p === 1) {
    if (fb.len1 === 4) {
      expired = fb.q1[0];
      fb.board[expired] = 0;
      fb.masks[1] = (fb.masks[1] & ~(1 << expired)) >>> 0;
      fb.q1[0] = fb.q1[1];
      fb.q1[1] = fb.q1[2];
      fb.q1[2] = fb.q1[3];
      fb.q1[3] = cell;
    } else {
      fb.q1[fb.len1++] = cell;
    }
  } else {
    if (fb.len2 === 4) {
      expired = fb.q2[0];
      fb.board[expired] = 0;
      fb.masks[2] = (fb.masks[2] & ~(1 << expired)) >>> 0;
      fb.q2[0] = fb.q2[1];
      fb.q2[1] = fb.q2[2];
      fb.q2[2] = fb.q2[3];
      fb.q2[3] = cell;
    } else {
      fb.q2[fb.len2++] = cell;
    }
  }

  fb.board[cell] = p;
  fb.masks[p] = (fb.masks[p] | (1 << cell)) >>> 0;
  fb.turn = 3 - p;
  fb.ply++;

  const pMask = fb.masks[p];
  const lines = CELL_TO_LINES[cell];
  let won = false;
  for (let i = 0; i < lines.length; i++) {
    const wMask = WIN_MASKS[lines[i]];
    if ((pMask & wMask) === wMask) {
      won = true;
      break;
    }
  }
  return (expired + 1) | (won ? 32 : 0);
}

function unmakeMoveFast(fb, cell, undoToken) {
  const expired = (undoToken & 31) - 1;
  fb.ply--;
  const p = 3 - fb.turn;
  fb.turn = p;

  fb.board[cell] = 0;
  fb.masks[p] = (fb.masks[p] & ~(1 << cell)) >>> 0;

  if (p === 1) {
    if (expired >= 0) {
      fb.q1[3] = fb.q1[2];
      fb.q1[2] = fb.q1[1];
      fb.q1[1] = fb.q1[0];
      fb.q1[0] = expired;
      fb.board[expired] = 1;
      fb.masks[1] = (fb.masks[1] | (1 << expired)) >>> 0;
    } else {
      fb.len1--;
    }
  } else {
    if (expired >= 0) {
      fb.q2[3] = fb.q2[2];
      fb.q2[2] = fb.q2[1];
      fb.q2[1] = fb.q2[0];
      fb.q2[0] = expired;
      fb.board[expired] = 2;
      fb.masks[2] = (fb.masks[2] | (1 << expired)) >>> 0;
    } else {
      fb.len2--;
    }
  }
}

function computeHash(fb) {
  let lo = fb.turn === 2 ? Z_TURN_LO : 0;
  let hi = fb.turn === 2 ? Z_TURN_HI : 0;
  for (let i = 0; i < fb.len1; i++) {
    const c = fb.q1[i];
    lo ^= Z_LO[1][i][c];
    hi ^= Z_HI[1][i][c];
  }
  for (let i = 0; i < fb.len2; i++) {
    const c = fb.q2[i];
    lo ^= Z_LO[2][i][c];
    hi ^= Z_HI[2][i][c];
  }
  return { lo: lo >>> 0, hi: hi >>> 0 };
}

/* ==========================================================================
 * 三、 定理 1（3 半手免遞迴精確判定）與威脅空間搜尋（TSS）
 * ========================================================================== */

/**
 * 輪到 P1 時，免遞迴精確檢查是否存在 <= 3 半手（1 或 2 步）必勝
 * 100% 窮舉所有合法步，完整納入 P2 最舊棋子 (q2[0]) 過期開門威脅
 */
function hasMateIn3(fb) {
  const occupied = (fb.masks[1] | fb.masks[2]) >>> 0;
  if (getWinningBitmask(getBaseMask(fb, 1), occupied) !== 0) {
    return MATE_SCORE - (fb.ply + 1);
  }

  for (let i = 0; i < 25; i++) {
    const cell = CENTER_ORDER[i];
    if ((occupied & (1 << cell)) !== 0) continue;

    const undo = makeMoveFast(fb, cell);
    const occNow = (fb.masks[1] | fb.masks[2]) >>> 0;
    const win2 = getWinningBitmask(getBaseMask(fb, 2), occNow);

    if (win2 === 0) {
      // P2 任何合法步都會使其最舊棋子 q2[0] 消失，故檢查 occAfterP2Exp
      const occAfterP2Exp = (fb.masks[1] | getBaseMask(fb, 2)) >>> 0;
      const p1NextThreats = getWinningBitmask(getBaseMask(fb, 1), occAfterP2Exp);
      const unstoppable =
        p1NextThreats !== 0 &&
        ((p1NextThreats & (p1NextThreats - 1)) !== 0 || (p1NextThreats & occNow) !== 0);

      if (unstoppable) {
        const sc = MATE_SCORE - (fb.ply + 2);
        unmakeMoveFast(fb, cell, undo);
        return sc;
      }
    }
    unmakeMoveFast(fb, cell, undo);
  }
  return 0;
}

function tssSearch(fb, remainPlies, alpha, beta) {
  if (remainPlies <= 0 || fb.ply >= 120) return 0;

  if (fb.turn === 1) {
    if (remainPlies === 1) {
      const occ = (fb.masks[1] | fb.masks[2]) >>> 0;
      return getWinningBitmask(getBaseMask(fb, 1), occ) !== 0 ? MATE_SCORE - (fb.ply + 1) : 0;
    }
    if (remainPlies === 3) {
      return hasMateIn3(fb);
    }
  }

  const { lo, hi } = computeHash(fb);
  const idx = (lo ^ (remainPlies * 2654435761)) & TT_MASK;
  const origAlpha = alpha;
  const origBeta = beta;

  // 嚴格比對相同 remainPlies，並還原相對距離為絕對步數分數
  if (ttFlag[idx] !== 0 && ttKeyLo[idx] === lo && ttKeyHi[idx] === hi && ttDepth[idx] === remainPlies) {
    let sc = ttScore[idx];
    if (sc > MATE_BOUND) sc -= fb.ply;
    else if (sc < -MATE_BOUND) sc += fb.ply;

    const fl = ttFlag[idx];
    if (fl === TT_EXACT) return sc;
    if (fl === TT_LOWER && sc > alpha) alpha = sc;
    else if (fl === TT_UPPER && sc < beta) beta = sc;
    if (alpha >= beta) return sc;
  }

  const occupied = (fb.masks[1] | fb.masks[2]) >>> 0;
  let finalVal = 0;

  if (fb.turn === 1) {
    if (getWinningBitmask(getBaseMask(fb, 1), occupied) !== 0) {
      return MATE_SCORE - (fb.ply + 1);
    }

    const forcingCells = [];
    const quietCells = [];

    for (let i = 0; i < 25; i++) {
      const cell = CENTER_ORDER[i];
      if ((occupied & (1 << cell)) !== 0) continue;

      const undo = makeMoveFast(fb, cell);
      const occNow = (fb.masks[1] | fb.masks[2]) >>> 0;
      const win2 = getWinningBitmask(getBaseMask(fb, 2), occNow);

      if (win2 === 0) {
        const occAfterP2Exp = (fb.masks[1] | getBaseMask(fb, 2)) >>> 0;
        const p1NextThreats = getWinningBitmask(getBaseMask(fb, 1), occAfterP2Exp);

        if (p1NextThreats !== 0) {
          // 雙聽或指向 P2 即將過期格：2 半手內必勝（已是最短）
          if ((p1NextThreats & (p1NextThreats - 1)) !== 0 || (p1NextThreats & occNow) !== 0) {
            const winScore = MATE_SCORE - (fb.ply + 2);
            unmakeMoveFast(fb, cell, undo);
            ttKeyLo[idx] = lo;
            ttKeyHi[idx] = hi;
            ttDepth[idx] = remainPlies;
            ttScore[idx] = winScore + fb.ply;
            ttFlag[idx] = TT_EXACT;
            return winScore;
          }
          forcingCells.push(cell);
        } else if (remainPlies === 5) {
          quietCells.push(cell);
        }
      }
      unmakeMoveFast(fb, cell, undo);
    }

    const candidates = remainPlies === 5 ? forcingCells.concat(quietCells) : forcingCells;
    let best = 0;

    for (let i = 0; i < candidates.length; i++) {
      const cell = candidates[i];
      const undo = makeMoveFast(fb, cell);
      const sc = tssSearch(fb, remainPlies - 1, alpha, beta);
      unmakeMoveFast(fb, cell, undo);

      if (sc > best) best = sc;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    finalVal = best;
  } else {
    // 防守方（P2）回合
    if (getWinningBitmask(getBaseMask(fb, 2), occupied) !== 0) {
      return -MATE_SCORE + (fb.ply + 1);
    }

    const occAfterP2Exp = (fb.masks[1] | getBaseMask(fb, 2)) >>> 0;
    const p1NextThreats = getWinningBitmask(getBaseMask(fb, 1), occAfterP2Exp);

    if (p1NextThreats !== 0) {
      if ((p1NextThreats & (p1NextThreats - 1)) !== 0 || (p1NextThreats & occupied) !== 0) {
        return remainPlies >= 2 ? MATE_SCORE - (fb.ply + 2) : 0;
      }
      // 單邊空格聽牌：P2 唯一合法抵抗為封堵該格
      const blockCell = 31 - Math.clz32(p1NextThreats);
      const undo = makeMoveFast(fb, blockCell);
      finalVal = tssSearch(fb, remainPlies - 1, alpha, beta);
      unmakeMoveFast(fb, blockCell, undo);
    } else {
      // P1 無立即聽牌威脅：若僅剩 <= 2 半手，P1 絕對來不及獲勝
      if (remainPlies <= 2) return 0;

      let worst = Infinity;
      for (let i = 0; i < 25; i++) {
        const cell = CENTER_ORDER[i];
        if ((occupied & (1 << cell)) !== 0) continue;

        const undo = makeMoveFast(fb, cell);
        const sc = tssSearch(fb, remainPlies - 1, alpha, beta);
        unmakeMoveFast(fb, cell, undo);

        if (sc < worst) worst = sc;
        if (worst < beta) beta = worst;
        if (alpha >= beta) break;
      }
      finalVal = Number.isFinite(worst) ? worst : 0;
    }
  }

  // 以相對距離存入置換表
  let storeVal = finalVal;
  if (storeVal > MATE_BOUND) storeVal += fb.ply;
  else if (storeVal < -MATE_BOUND) storeVal -= fb.ply;

  ttKeyLo[idx] = lo;
  ttKeyHi[idx] = hi;
  ttDepth[idx] = remainPlies;
  ttScore[idx] = storeVal;
  ttFlag[idx] = finalVal <= origAlpha ? TT_UPPER : finalVal >= origBeta ? TT_LOWER : TT_EXACT;
  return finalVal;
}

/**
 * 精確求解指定深度 d（d 為奇數：1, 3, 5, 7, 9, 11, 13）
 * - d = 1, 3, 5：100% 全盤窮舉（包含所有靜默手）
 * - d >= 7：根節點搜尋迫殺手（並可透過 includeQuietRoot = true 進行終驗）
 */
function solveAtExactDepth(fb, depth, includeQuietRoot = false) {
  const occupied = (fb.masks[1] | fb.masks[2]) >>> 0;
  const win1Bits = getWinningBitmask(getBaseMask(fb, 1), occupied);
  if (win1Bits !== 0) {
    const move = 31 - Math.clz32(win1Bits);
    return { solved: true, bestMove: move, mateInPlies: 1, winningFirstMoves: 1 };
  }
  if (depth === 1) {
    return { solved: false, bestMove: -1, mateInPlies: null, winningFirstMoves: 0 };
  }

  let bestMove = -1;
  let bestScore = 0;
  let winningFirstMoves = 0;
  const allowQuiet = depth <= 5 || includeQuietRoot;

  for (let i = 0; i < 25; i++) {
    const cell = CENTER_ORDER[i];
    if ((occupied & (1 << cell)) !== 0) continue;

    const undo = makeMoveFast(fb, cell);
    const occNow = (fb.masks[1] | fb.masks[2]) >>> 0;
    const win2 = getWinningBitmask(getBaseMask(fb, 2), occNow);

    let sc = 0;
    if (win2 === 0) {
      const occAfterP2Exp = (fb.masks[1] | getBaseMask(fb, 2)) >>> 0;
      const p1NextThreats = getWinningBitmask(getBaseMask(fb, 1), occAfterP2Exp);

      if (p1NextThreats !== 0 && ((p1NextThreats & (p1NextThreats - 1)) !== 0 || (p1NextThreats & occNow) !== 0)) {
        sc = MATE_SCORE - (fb.ply + 2);
      } else if (depth === 3) {
        sc = 0; // 定理 1：非雙聽／非過期門，3 半手內絕對無法必勝
      } else if (p1NextThreats !== 0 || allowQuiet) {
        // 使用 alpha = 0 零窗截斷：只要 P2 找到任一反證步 (sc <= 0) 立刻剪枝
        sc = tssSearch(fb, depth - 1, 0, Infinity);
      }
    }
    unmakeMoveFast(fb, cell, undo);

    if (sc > MATE_BOUND) {
      winningFirstMoves++;
      if (sc > bestScore) {
        bestScore = sc;
        bestMove = cell;
      }
    }
  }

  if (bestScore > MATE_BOUND) {
    const winPly = MATE_SCORE - bestScore;
    return { solved: true, bestMove, mateInPlies: Math.max(1, winPly - fb.ply), winningFirstMoves };
  }
  return { solved: false, bestMove: -1, mateInPlies: null, winningFirstMoves: 0 };
}

/* ==========================================================================
 * 四、 對外公開 API（三端共用：還原驗證、步數驗證、提示、每日出題）
 * ========================================================================== */

/**
 * 對給定盤面執行迭代深化精確求解（d = 1 -> 3 -> 5 -> 7 -> 9 -> 11 -> 13）
 */
export function solvePuzzleExact(state, maxPlies = 13) {
  if (!state || state.status !== 'playing' || state.turn !== 1) {
    return { solved: false, bestMove: -1, mateInPlies: null, winningFirstMoves: 0 };
  }
  const fb = stateToFastBoard(state);
  clearTT();

  for (let d = 1; d <= maxPlies; d += 2) {
    const res = solveAtExactDepth(fb, d, false);
    if (res.solved) return res;
  }
  return { solved: false, bestMove: -1, mateInPlies: null, winningFirstMoves: 0 };
}

/**
 * 驗證玩家在每日殘局中的一步落子，並計算守關 AI 最強抵抗步
 */
export function verifyPuzzleMove(puzzleState, moveCell, maxRemainPlies = 13) {
  const afterPlayer = applyMove(puzzleState, moveCell);
  if (!afterPlayer.valid) {
    return { validMove: false, blunder: true, solved: false, replyMove: -1 };
  }
  if (afterPlayer.state.status === 'won' && afterPlayer.state.winner === 1) {
    return { validMove: true, blunder: false, solved: true, replyMove: -1 };
  }
  if (afterPlayer.state.status === 'draw') {
    return { validMove: true, blunder: true, solved: false, replyMove: -1 };
  }

  const remAfterP1 = maxRemainPlies - 1;
  if (remAfterP1 < 2) {
    return { validMove: true, blunder: true, solved: false, replyMove: -1 };
  }

  const fb = stateToFastBoard(afterPlayer.state);
  const occNow = (fb.masks[1] | fb.masks[2]) >>> 0;

  if (getWinningBitmask(getBaseMask(fb, 2), occNow) !== 0) {
    return { validMove: true, blunder: true, solved: false, replyMove: -1 };
  }

  const occAfterP2Exp = (fb.masks[1] | getBaseMask(fb, 2)) >>> 0;
  const p1NextThreats = getWinningBitmask(getBaseMask(fb, 1), occAfterP2Exp);

  // 情況 A：無法阻擋（雙邊聽牌 或 指向 q2[0]），AI 選最自然的一格抵抗
  if (p1NextThreats !== 0 && ((p1NextThreats & (p1NextThreats - 1)) !== 0 || (p1NextThreats & occNow) !== 0)) {
    const emptyThreatBits = p1NextThreats & ~occNow;
    let reply = -1;
    if (emptyThreatBits !== 0) {
      reply = 31 - Math.clz32(emptyThreatBits);
    } else {
      const legalOpp = getLegalMoves(afterPlayer.state);
      reply = legalOpp[0] ?? -1;
    }
    return { validMove: true, blunder: false, solved: false, replyMove: reply };
  }

  clearTT();

  // 情況 B：單邊空格聽牌，AI 必須封堵該唯一格
  if (p1NextThreats !== 0) {
    const blockCell = 31 - Math.clz32(p1NextThreats);
    const undo = makeMoveFast(fb, blockCell);
    const sc = tssSearch(fb, remAfterP1 - 1, 0, Infinity);
    unmakeMoveFast(fb, blockCell, undo);

    if (sc > MATE_BOUND && (MATE_SCORE - sc - afterPlayer.state.ply) <= remAfterP1) {
      return { validMove: true, blunder: false, solved: false, replyMove: blockCell };
    }
    return { validMove: true, blunder: true, solved: false, replyMove: -1 };
  }

  // 情況 C：玩家下出靜默手（無立即聽牌），檢查 AI 所有合法抵抗是否皆會敗北
  if (remAfterP1 <= 2) {
    return { validMove: true, blunder: true, solved: false, replyMove: -1 };
  }

  let worstScoreForPlayer = Infinity;
  let bestOppReply = -1;

  for (let i = 0; i < 25; i++) {
    const oppCell = CENTER_ORDER[i];
    if ((occNow & (1 << oppCell)) !== 0) continue;

    const undo = makeMoveFast(fb, oppCell);
    const sc = tssSearch(fb, remAfterP1 - 1, 0, Infinity);
    unmakeMoveFast(fb, oppCell, undo);

    if (sc <= MATE_BOUND || (MATE_SCORE - sc - afterPlayer.state.ply) > remAfterP1) {
      return { validMove: true, blunder: true, solved: false, replyMove: -1 };
    }
    if (sc < worstScoreForPlayer) {
      worstScoreForPlayer = sc;
      bestOppReply = oppCell;
    }
  }

  return {
    validMove: true,
    blunder: false,
    solved: false,
    replyMove: bestOppReply
  };
}

/**
 * 搜尋當下殘局的最佳必勝提示步
 */
export function findPuzzleHint(puzzleState, maxRemainPlies = 13) {
  const res = solvePuzzleExact(puzzleState, Math.max(1, maxRemainPlies));
  return res.bestMove;
}

/**
 * 透過 setupMoves 還原並現場實測驗證殘局（確保 >= 3 步必勝且步數 100% 準確）
 */
export function hydrateAndVerifyPuzzle(raw, dateKey) {
  if (!raw || !Array.isArray(raw.setupMoves) || raw.setupMoves.length === 0) return null;

  const h = raw.setupMoves.map(m => encodeMove(Number(m))).join('');
  const rep = replayHistory('classic_1v1', h);
  if (!rep.valid || rep.state.status !== 'playing' || rep.state.turn !== 1) return null;

  const exact = solvePuzzleExact(rep.state, 13);
  if (!exact.solved || !exact.mateInPlies || exact.mateInPlies < 5 || exact.mateInPlies > 13) {
    return null;
  }

  const plies = exact.mateInPlies;
  const stepsToWin = Math.ceil(plies / 2);
  const stars = Math.max(1, Math.min(5, stepsToWin - 2));

  return {
    id: `daily_${dateKey}`,
    dateKey,
    title: String(raw.title || '每日輪轉殘局'),
    stars,
    stepsToWin,
    plies,
    bestFirstMove: exact.bestMove,
    setupMoves: raw.setupMoves.map(Number),
    state: rep.state
  };
}

/* ==========================================================================
 * 五、 戰術聚類開局構造 ＋ 往回延伸搜尋（高速產出 1★~5★ 真實殘局）
 * ========================================================================== */

function pickTacticalSetupMove(fb, rng) {
  const p = fb.turn;
  const opp = 3 - p;
  const occNow = (fb.masks[1] | fb.masks[2]) >>> 0;

  const myWinBits = getWinningBitmask(getBaseMask(fb, p), occNow);
  const occAfterMyExp = (fb.masks[opp] | getBaseMask(fb, p)) >>> 0;
  const oppThreatBits = getWinningBitmask(getBaseMask(fb, opp), occAfterMyExp);

  // 若對手已雙聽或指向自己將過期格，模擬已崩盤
  if (oppThreatBits !== 0 && ((oppThreatBits & (oppThreatBits - 1)) !== 0 || (oppThreatBits & occNow) !== 0)) {
    return -1;
  }

  // 若對手單邊聽牌，必須封堵（製造真實拉鋸局勢）
  if (oppThreatBits !== 0) {
    const blockCell = 31 - Math.clz32(oppThreatBits);
    if ((myWinBits & (1 << blockCell)) !== 0) return -1;
    return blockCell;
  }

  const weighted = [];
  for (let cell = 0; cell < 25; cell++) {
    if ((occNow & (1 << cell)) !== 0) continue;
    if ((myWinBits & (1 << cell)) !== 0) continue;

    const r = (cell / 5) | 0;
    const c = cell % 5;
    let w = MOVE_RANK_MAP[cell] < 9 ? 3 : 1;

    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < 5 && nc >= 0 && nc < 5 && fb.board[nr * 5 + nc] !== 0) {
          w += 4;
        }
      }
    }
    for (let k = 0; k < w; k++) weighted.push(cell);
  }

  if (weighted.length === 0) return -1;
  return weighted[Math.floor(rng() * weighted.length)];
}

/**
 * 產出指定日期的確定性每日殘局（支援雲端 12 秒與瀏覽器 2.5 秒預算）
 */
export function generateDailyPuzzle(dateKey, timeBudgetMs = 12_000) {
  const safeKey = String(dateKey || '2026-01-01');
  const targetStars = pickWeightedTargetStars(safeKey);
  const seed = hashString32(`rolling_ttt_tss_v340_${safeKey}`);
  const rng = createMulberry32(seed);

  const titlesByStars = {
    1: ['三步輪轉殺', '雙重解封', '過期時間差'],
    2: ['四步連環殺', '時空置換', '借刀迫殺'],
    3: ['五步深算', '連鎖淘汰', '中腹封鎖'],
    4: ['六步布局', '逆轉輪迴', '極限迫殺'],
    5: ['七步終局', '神之一手', '無盡輪轉']
  };

  let bestFallback = null;
  let scanned = 0;
  const startMs = Date.now();
  const deadline = startMs + timeBudgetMs;

  const evaluateCandidateMoves = (movesArr) => {
    const h = movesArr.map(encodeMove).join('');
    const rep = replayHistory('classic_1v1', h);
    if (!rep.valid || rep.state.status !== 'playing' || rep.state.turn !== 1) return null;

    const fb = stateToFastBoard(rep.state);
    const occNow = (fb.masks[1] | fb.masks[2]) >>> 0;
    if (getWinningBitmask(getBaseMask(fb, 1), occNow) !== 0) return null;
    if (getWinningBitmask(getBaseMask(fb, 2), occNow) !== 0) return null;

    clearTT();
    // 1. 淺題早退（100% 窮舉排除 1~2 步題）
    if (solveAtExactDepth(fb, 3, true).solved) return null;

    // 2. 迭代深化找出嚴格最短必勝步數（5 -> 7 -> 9 -> 11 -> 13）
    let matched = null;
    for (const d of [5, 7, 9, 11, 13]) {
      const res = solveAtExactDepth(fb, d, false);
      if (res.solved) {
        matched = res;
        break;
      }
    }
    if (!matched || matched.mateInPlies < 5 || matched.winningFirstMoves > 2) return null;

    const stepsToWin = Math.ceil(matched.mateInPlies / 2);
    const stars = Math.max(1, Math.min(5, stepsToWin - 2));
    const pool = titlesByStars[stars] || ['輪轉殘局'];

    return {
      id: `daily_${safeKey}`,
      dateKey: safeKey,
      targetStars,
      title: pool[seed % pool.length],
      stars,
      stepsToWin,
      plies: matched.mateInPlies,
      bestFirstMove: matched.bestMove,
      setupMoves: movesArr.slice(),
      state: rep.state,
      scanned,
      elapsedMs: Date.now() - startMs
    };
  };

  while (Date.now() < deadline) {
    scanned++;
    const fb = createFastBoard();
    const setupMoves = [];
    const setupPlies = 8 + Math.floor(rng() * 6) * 2; // 8, 10, 12, 14, 16, 18 半手
    let ok = true;

    for (let step = 0; step < setupPlies; step++) {
      const chosen = pickTacticalSetupMove(fb, rng);
      if (chosen < 0) { ok = false; break; }
      const undo = makeMoveFast(fb, chosen);
      if ((undo & 32) !== 0) { ok = false; break; }
      setupMoves.push(chosen);
    }

    if (!ok || fb.turn !== 1) continue;

    // 快速檢查當前盤面（先不跑 replayHistory，命中後才驗完整規則與回溯加深）
    const occNow = (fb.masks[1] | fb.masks[2]) >>> 0;
    if (getWinningBitmask(getBaseMask(fb, 1), occNow) !== 0) continue;
    if (getWinningBitmask(getBaseMask(fb, 2), occNow) !== 0) continue;

    clearTT();
    if (hasMateIn3(fb) > MATE_BOUND) continue;

    let hit = false;
    for (const d of [5, 7, 9, 11, 13]) {
      if (solveAtExactDepth(fb, d, false).solved) {
        hit = true;
        break;
      }
    }
    if (!hit) continue;

    // 命中有效殘局！同時往回檢查 setupMoves 的前 2~4 半手，嘗試挖掘更深的高星題
    const slicesToCheck = [setupMoves];
    if (targetStars >= 2) {
      for (let len = setupMoves.length - 2; len >= 8; len -= 2) {
        slicesToCheck.push(setupMoves.slice(0, len));
      }
    }

    for (const slice of slicesToCheck) {
      const candidate = evaluateCandidateMoves(slice);
      if (!candidate) continue;

      if (candidate.stars === targetStars) {
        return candidate;
      }
      if (
        !bestFallback ||
        Math.abs(candidate.stars - targetStars) < Math.abs(bestFallback.stars - targetStars)
      ) {
        bestFallback = candidate;
      }
    }
  }

  return bestFallback;
}
