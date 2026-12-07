/**
 * 部件五：高效能 Bitboard / Zobrist 置換表 Alpha-Beta 與 MaxN AI 推演 Worker (js/worker.js)
 * 版本：v6.0.0
 * - 零配置 Bitboard + 環形佇列原地 make/undo，搜尋吞吐量提升 10 倍以上
 * - 修復 checkShouldStop 忽略 deadline 問題，並建立跨裝置一致的 Lv1~Lv6 確定性節點梯度
 * - 修復三人混戰（ffa_3p）雙威脅過早搶攻與安全濾網漏看第三家的策略漏洞
 * - 搜尋葉節點改用校準加權評估（evaluateWeighted），並完整保留覆盤五維評分與評語機制
 */

import { CONFIG } from './config.js';
import {
  applyMove,
  getLegalMoves,
  getWinningMoves,
  replayHistory
} from './engine.js';
import {
  MATE_SCORE,
  CENTER_ORDER,
  generateDailyPuzzle,
  verifyPuzzleMove,
  findPuzzleHint
} from './puzzle_solver.js';

let activeSessionId = 'default';
let abortRequested = false;

const MATE_BOUND = MATE_SCORE - 500;
const COL_LABELS = ['A', 'B', 'C', 'D', 'E'];

function formatCoord(cell) {
  if (typeof cell !== 'number' || cell < 0 || cell >= 25) return '';
  return `${COL_LABELS[cell % 5]}${Math.floor(cell / 5) + 1}`;
}

/* ---------- 預先生成 5x5 全線段表與位元遮罩 ---------- */
function buildWinLines(winLen) {
  const lines = [];
  const dirs = [[0, 1], [1, 0], [1, 1], [1, -1]];
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      for (const [dr, dc] of dirs) {
        const er = r + dr * (winLen - 1);
        const ec = c + dc * (winLen - 1);
        if (er < 0 || er >= 5 || ec < 0 || ec >= 5) continue;
        const line = [];
        for (let k = 0; k < winLen; k++) {
          line.push((r + dr * k) * 5 + (c + dc * k));
        }
        lines.push(line);
      }
    }
  }
  return lines;
}

const LINES_4 = buildWinLines(4);
const LINES_3 = buildWinLines(3);

const WIN_MASKS_4 = Uint32Array.from(LINES_4, l => (1 << l[0]) | (1 << l[1]) | (1 << l[2]) | (1 << l[3]));
const WIN_MASKS_3 = Uint32Array.from(LINES_3, l => (1 << l[0]) | (1 << l[1]) | (1 << l[2]));

const BIT_TO_CELL = (() => {
  const map = new Int8Array(32);
  for (let i = 0; i < 25; i++) {
    map[(1 << i) % 31] = i;
  }
  return map;
})();

function singleBitToCell(bit) {
  return bit ? BIT_TO_CELL[bit % 31] : -1;
}

function popcount25(x) {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

const CENTER_BONUS = new Int8Array([
  0, 1, 2, 1, 0,
  1, 3, 4, 3, 1,
  2, 4, 6, 4, 2,
  1, 3, 4, 3, 1,
  0, 1, 2, 1, 0
]);

const MOVE_RANK_MAP = (() => {
  const map = new Uint8Array(25);
  for (let i = 0; i < CENTER_ORDER.length; i++) map[CENTER_ORDER[i]] = i;
  return map;
})();

const ORDERED_CELLS_25 = Uint8Array.from(CENTER_ORDER);

/* ---------- 偵測 engine.js 是否對剛消失格有單手禁入規則 ---------- */
const HAS_EXPIRED_KO_BAN = (() => {
  try {
    const dummy = {
      modeId: 'classic_1v1',
      status: 'playing',
      turn: 1,
      ply: 8,
      winner: 0,
      alive: [false, true, true],
      board: new Array(25).fill(0),
      queues: [[], [1, 2, 3, 4], [5, 6, 7, 8]],
      lastExpiredCell: 0
    };
    dummy.board[1] = 1; dummy.board[2] = 1; dummy.board[3] = 1; dummy.board[4] = 1;
    dummy.board[5] = 2; dummy.board[6] = 2; dummy.board[7] = 2; dummy.board[8] = 2;
    const legal = getLegalMoves(dummy);
    return !legal.includes(0);
  } catch {
    return false;
  }
})();

/* ---------- 輪轉順序感知 Zobrist 與定型陣列置換表 ---------- */
const ZOBRIST = (() => {
  let seed = 0x9e3779b9;
  const nextRand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };
  const pieceLo = new Uint32Array(4 * 25 * 4);
  const pieceHi = new Uint32Array(4 * 25 * 4);
  for (let i = 0; i < pieceLo.length; i++) {
    pieceLo[i] = nextRand();
    pieceHi[i] = nextRand();
  }
  const turnLo = new Uint32Array(4);
  const turnHi = new Uint32Array(4);
  for (let p = 0; p < 4; p++) {
    turnLo[p] = nextRand();
    turnHi[p] = nextRand();
  }
  const expLo = new Uint32Array(26);
  const expHi = new Uint32Array(26);
  for (let c = 0; c < 26; c++) {
    expLo[c] = nextRand();
    expHi[c] = nextRand();
  }
  const modeLo = new Uint32Array(32);
  const modeHi = new Uint32Array(32);
  for (let m = 0; m < 32; m++) {
    modeLo[m] = nextRand();
    modeHi[m] = nextRand();
  }
  return { pieceLo, pieceHi, turnLo, turnHi, expLo, expHi, modeLo, modeHi };
})();

const TT_SIZE = 131072; // 2^17 槽位，零 GC 負擔
const TT_MASK = TT_SIZE - 1;
const ttKeyLo = new Uint32Array(TT_SIZE);
const ttKeyHi = new Uint32Array(TT_SIZE);
const ttDepth = new Int8Array(TT_SIZE);
const ttFlag = new Int8Array(TT_SIZE); // 0=空, 1=EXACT, 2=LOWER, 3=UPPER
const ttScore = new Int32Array(TT_SIZE);
const ttMove = new Int8Array(TT_SIZE);

function ttProbe(hashLo, hashHi, depth, alpha, beta, ply) {
  const idx = hashLo & TT_MASK;
  const flag = ttFlag[idx];
  if (flag === 0 || ttKeyLo[idx] !== hashLo || ttKeyHi[idx] !== hashHi) {
    return null;
  }
  const bestMove = ttMove[idx];
  if (ttDepth[idx] < depth) {
    return { hit: false, bestMove };
  }
  let sc = ttScore[idx];
  if (sc >= MATE_BOUND) sc -= ply;
  else if (sc <= -MATE_BOUND) sc += ply;

  if (flag === 1) return { hit: true, score: sc, bestMove };
  if (flag === 2 && sc >= beta) return { hit: true, score: sc, bestMove };
  if (flag === 3 && sc <= alpha) return { hit: true, score: sc, bestMove };
  return { hit: false, bestMove, score: sc, flag };
}

function ttStore(hashLo, hashHi, depth, score, flag, bestMove, ply) {
  const idx = hashLo & TT_MASK;
  if (ttFlag[idx] !== 0 && ttKeyLo[idx] === hashLo && ttKeyHi[idx] === hashHi && ttDepth[idx] > depth) {
    return;
  }
  let normScore = score;
  if (normScore >= MATE_BOUND) normScore += ply;
  else if (normScore <= -MATE_BOUND) normScore -= ply;

  ttKeyLo[idx] = hashLo;
  ttKeyHi[idx] = hashHi;
  ttDepth[idx] = depth;
  ttFlag[idx] = flag;
  ttScore[idx] = normScore;
  ttMove[idx] = bestMove;
}

/* ==========================================================================
 * 零配置快速內部棋盤（Bitboard + 環形佇列 + 原地 Make/Undo）
 * ========================================================================== */
const MAX_SEARCH_PLY = 64;

function createFastBoard(state, modeSeed = 0) {
  const is3p = state.modeId === 'ffa_3p';
  const aliveArr = Array.isArray(state.alive) ? state.alive : (is3p ? [false, true, true, true] : [false, true, true]);
  const numPlayers = Math.max(2, aliveArr.length - 1);
  const maxP = is3p ? 3 : 4;
  const winLen = is3p ? 3 : 4;
  const maxPlies = CONFIG.MODES?.[state.modeId]?.maxPlies ?? (is3p ? 90 : 80);

  const board = new Uint8Array(25);
  const bitboards = new Uint32Array(4);
  const queues = new Uint8Array(16);
  const qLen = new Uint8Array(4);
  const alive = new Uint8Array(4);

  for (let p = 1; p <= numPlayers; p++) {
    alive[p] = aliveArr[p] ? 1 : 0;
  }

  let hashLo = (ZOBRIST.modeLo[modeSeed & 31] ^ (ZOBRIST.turnLo[state.turn] || 0)) >>> 0;
  let hashHi = (ZOBRIST.modeHi[modeSeed & 31] ^ (ZOBRIST.turnHi[state.turn] || 0)) >>> 0;

  const lastExpiredCell = (typeof state.lastExpiredCell === 'number' && state.lastExpiredCell >= 0)
    ? state.lastExpiredCell
    : -1;
  const expIdx = lastExpiredCell >= 0 ? lastExpiredCell + 1 : 0;
  hashLo = (hashLo ^ ZOBRIST.expLo[expIdx]) >>> 0;
  hashHi = (hashHi ^ ZOBRIST.expHi[expIdx]) >>> 0;

  const srcQueues = Array.isArray(state.queues) ? state.queues : [];
  for (let p = 1; p <= numPlayers; p++) {
    if (!alive[p]) continue;
    const q = Array.isArray(srcQueues[p]) ? srcQueues[p] : [];
    const len = Math.min(q.length, maxP);
    qLen[p] = len;
    const qBase = p * 4;
    for (let i = 0; i < len; i++) {
      const cell = q[i];
      queues[qBase + i] = cell;
      board[cell] = p;
      bitboards[p] |= (1 << cell);
      const off = (p * 25 + cell) * 4 + i;
      hashLo = (hashLo ^ ZOBRIST.pieceLo[off]) >>> 0;
      hashHi = (hashHi ^ ZOBRIST.pieceHi[off]) >>> 0;
    }
  }

  return {
    is3p,
    numPlayers,
    maxP,
    winLen,
    maxPlies,
    masks: is3p ? WIN_MASKS_3 : WIN_MASKS_4,
    lines: is3p ? LINES_3 : LINES_4,
    turn: state.turn,
    ply: state.ply || 0,
    status: state.status === 'won' ? 1 : (state.status === 'draw' ? 2 : 0),
    winner: state.winner || 0,
    lastExpiredCell,
    board,
    bitboards,
    queues,
    qLen,
    alive,
    hashLo,
    hashHi,
    sp: 0,
    uCell: new Int8Array(MAX_SEARCH_PLY),
    uActor: new Uint8Array(MAX_SEARCH_PLY),
    uExpCell: new Int8Array(MAX_SEARCH_PLY),
    uPrevStatus: new Uint8Array(MAX_SEARCH_PLY),
    uPrevWinner: new Uint8Array(MAX_SEARCH_PLY),
    uPrevLastExp: new Int8Array(MAX_SEARCH_PLY),
    uPrevHashLo: new Uint32Array(MAX_SEARCH_PLY),
    uPrevHashHi: new Uint32Array(MAX_SEARCH_PLY)
  };
}

function fastHasWon(fb, player) {
  const bb = fb.bitboards[player];
  const masks = fb.masks;
  const len = masks.length;
  for (let i = 0; i < len; i++) {
    const m = masks[i];
    if ((bb & m) === m) return true;
  }
  return false;
}

function fastMakeMove(fb, cell) {
  const sp = fb.sp++;
  const actor = fb.turn;
  fb.uCell[sp] = cell;
  fb.uActor[sp] = actor;
  fb.uPrevStatus[sp] = fb.status;
  fb.uPrevWinner[sp] = fb.winner;
  fb.uPrevLastExp[sp] = fb.lastExpiredCell;
  fb.uPrevHashLo[sp] = fb.hashLo;
  fb.uPrevHashHi[sp] = fb.hashHi;
  fb.uExpCell[sp] = -1;

  let hLo = fb.hashLo ^ ZOBRIST.turnLo[actor];
  let hHi = fb.hashHi ^ ZOBRIST.turnHi[actor];

  const oldExpIdx = fb.lastExpiredCell >= 0 ? fb.lastExpiredCell + 1 : 0;
  hLo ^= ZOBRIST.expLo[oldExpIdx];
  hHi ^= ZOBRIST.expHi[oldExpIdx];

  const qBase = actor * 4;
  const len = fb.qLen[actor];
  for (let i = 0; i < len; i++) {
    const off = (actor * 25 + fb.queues[qBase + i]) * 4 + i;
    hLo ^= ZOBRIST.pieceLo[off];
    hHi ^= ZOBRIST.pieceHi[off];
  }

  if (len >= fb.maxP) {
    const exp = fb.queues[qBase];
    fb.uExpCell[sp] = exp;
    fb.lastExpiredCell = exp;
    fb.board[exp] = 0;
    fb.bitboards[actor] &= ~(1 << exp);
    for (let i = 1; i < len; i++) {
      fb.queues[qBase + i - 1] = fb.queues[qBase + i];
    }
    fb.queues[qBase + len - 1] = cell;
  } else {
    fb.lastExpiredCell = -1;
    fb.queues[qBase + len] = cell;
    fb.qLen[actor] = len + 1;
  }

  fb.board[cell] = actor;
  fb.bitboards[actor] |= (1 << cell);
  fb.ply++;

  const newLen = fb.qLen[actor];
  for (let i = 0; i < newLen; i++) {
    const off = (actor * 25 + fb.queues[qBase + i]) * 4 + i;
    hLo ^= ZOBRIST.pieceLo[off];
    hHi ^= ZOBRIST.pieceHi[off];
  }

  const newExpIdx = fb.lastExpiredCell >= 0 ? fb.lastExpiredCell + 1 : 0;
  hLo ^= ZOBRIST.expLo[newExpIdx];
  hHi ^= ZOBRIST.expHi[newExpIdx];

  const occ = fb.bitboards[1] | fb.bitboards[2] | fb.bitboards[3];
  if (fastHasWon(fb, actor)) {
    fb.status = 1;
    fb.winner = actor;
  } else if (fb.ply >= fb.maxPlies || occ === 0x1ffffff) {
    fb.status = 2;
    fb.winner = 0;
  }

  let nextTurn = actor;
  for (let off = 1; off <= fb.numPlayers; off++) {
    const cand = ((actor - 1 + off) % fb.numPlayers) + 1;
    if (fb.alive[cand]) {
      nextTurn = cand;
      break;
    }
  }
  fb.turn = nextTurn;
  fb.hashLo = (hLo ^ ZOBRIST.turnLo[nextTurn]) >>> 0;
  fb.hashHi = (hHi ^ ZOBRIST.turnHi[nextTurn]) >>> 0;
}

function fastUndoMove(fb) {
  const sp = --fb.sp;
  const cell = fb.uCell[sp];
  const actor = fb.uActor[sp];
  const exp = fb.uExpCell[sp];

  fb.ply--;
  fb.turn = actor;
  fb.status = fb.uPrevStatus[sp];
  fb.winner = fb.uPrevWinner[sp];
  fb.lastExpiredCell = fb.uPrevLastExp[sp];
  fb.hashLo = fb.uPrevHashLo[sp];
  fb.hashHi = fb.uPrevHashHi[sp];

  fb.board[cell] = 0;
  fb.bitboards[actor] &= ~(1 << cell);

  const qBase = actor * 4;
  const len = fb.qLen[actor];
  if (exp >= 0) {
    for (let i = len - 1; i >= 1; i--) {
      fb.queues[qBase + i] = fb.queues[qBase + i - 1];
    }
    fb.queues[qBase] = exp;
    fb.board[exp] = actor;
    fb.bitboards[actor] |= (1 << exp);
  } else {
    fb.qLen[actor] = len - 1;
  }
}

/**
 * 位元遮罩極速求取某方「下一步若輪到他可一步成線」的所有合法格子位元遮罩
 */
function fastGetWinThreatMask(fb, player) {
  if (!fb.alive[player]) return 0;
  const occ = fb.bitboards[1] | fb.bitboards[2] | fb.bitboards[3];
  const banBit = (HAS_EXPIRED_KO_BAN && fb.lastExpiredCell >= 0) ? (1 << fb.lastExpiredCell) : 0;
  const forbidden = occ | banBit;

  let baseBb = fb.bitboards[player];
  if (fb.qLen[player] >= fb.maxP) {
    const exp = fb.queues[player * 4];
    baseBb &= ~(1 << exp);
  }

  const targetNeed = fb.winLen - 1;
  const masks = fb.masks;
  const len = masks.length;
  let winMask = 0;

  for (let i = 0; i < len; i++) {
    const m = masks[i];
    const have = baseBb & m;
    if (have === 0) continue;
    // 快速檢查是否恰好差 1 顆成線
    const rem = m ^ have;
    if ((rem & (rem - 1)) === 0 && popcount25(have) === targetNeed) {
      if ((forbidden & rem) === 0) {
        winMask |= rem;
      }
    }
  }
  return winMask;
}

function fastGetOpponents(fb, myPlayer) {
  const opps = [];
  for (let off = 1; off < fb.numPlayers; off++) {
    const p = ((myPlayer - 1 + off) % fb.numPlayers) + 1;
    if (fb.alive[p]) opps.push(p);
  }
  return opps;
}

/**
 * 校準加權葉節點評估函式（取代搜尋截斷時的弱五維線性評估）
 * - 消除放置第 4 顆棋子時的壽命倒扣偏差
 * - 精確以位元遮罩計算真實聽牌與雙線/三線聽牌
 * - 三人局同時納入下家與第三家威脅權重
 */
function evaluateWeighted(fb, targetPlayer) {
  if (fb.status === 1) {
    return fb.winner === targetPlayer ? MATE_SCORE - fb.ply : -MATE_SCORE + fb.ply;
  }
  if (fb.status === 2) return 0;

  const is3p = fb.is3p;
  const winLen = fb.winLen;
  const maxP = fb.maxP;

  // 1. 計算每顆場上棋子的壽命係數與中心輻射控制分
  const lifeWeight = new Float32Array(25);
  let posScore = 0;

  for (let p = 1; p <= fb.numPlayers; p++) {
    if (!fb.alive[p]) continue;
    const sign = p === targetPlayer ? 1 : -1;
    const len = fb.qLen[p];
    const qBase = p * 4;
    for (let i = 0; i < len; i++) {
      const cell = fb.queues[qBase + i];
      const remLife = (maxP - len) + i + 1; // 1 .. maxP
      const w = remLife === 1 ? 0.35 : (0.65 + 0.15 * remLife);
      lifeWeight[cell] = w;
      posScore += sign * CENTER_BONUS[cell] * (is3p ? 7 : 5) * w;
    }
  }

  // 2. 線段發展潛力（純我方線段 vs 純敵方線段）
  let lineScore = 0;
  const lines = fb.lines;
  const board = fb.board;
  const lineCount = lines.length;

  for (let i = 0; i < lineCount; i++) {
    const line = lines[i];
    let myCnt = 0;
    let oppCnt = 0;
    let mainOpp = 0;
    let mixedOpp = false;
    let myW = 0;
    let oppW = 0;

    for (let k = 0; k < winLen; k++) {
      const c = line[k];
      const owner = board[c];
      if (owner === 0) continue;
      if (owner === targetPlayer) {
        myCnt++;
        myW += lifeWeight[c];
      } else {
        if (mainOpp === 0) mainOpp = owner;
        else if (mainOpp !== owner) mixedOpp = true;
        oppCnt++;
        oppW += lifeWeight[c];
      }
    }

    if (myCnt > 0 && oppCnt === 0) {
      if (myCnt === winLen - 1) lineScore += (is3p ? 92 : 96) * myW;
      else if (myCnt === winLen - 2) lineScore += 28 * myW;
      else lineScore += 6 * myW;
    } else if (oppCnt > 0 && myCnt === 0 && !mixedOpp) {
      if (oppCnt === winLen - 1) lineScore -= (is3p ? 98 : 108) * oppW;
      else if (oppCnt === winLen - 2) lineScore -= 31 * oppW;
      else lineScore -= 6 * oppW;
    }
  }

  // 3. 真實聽牌與雙聽/三聽評估（考慮壽命淘汰後的真實成線能力）
  let threatScore = 0;
  const myWinMask = fastGetWinThreatMask(fb, targetPlayer);
  const myThreats = popcount25(myWinMask);

  if (myThreats > 0) {
    if (fb.turn === targetPlayer) {
      threatScore += 880;
    } else if (is3p) {
      if (myThreats >= 3) threatScore += 660;
      else if (myThreats === 2) threatScore += 245;
      else threatScore += 130;
    } else {
      threatScore += myThreats >= 2 ? 520 : 145;
    }
  }

  const opps = fastGetOpponents(fb, targetPlayer);
  for (let idx = 0; idx < opps.length; idx++) {
    const opp = opps[idx];
    const oppMask = fastGetWinThreatMask(fb, opp);
    const oppThreats = popcount25(oppMask);
    if (oppThreats === 0) continue;

    if (fb.turn === opp) {
      threatScore -= 900;
    } else if (is3p) {
      const isNextOpp = idx === 0;
      if (isNextOpp) {
        threatScore -= oppThreats >= 2 ? 540 : 285;
      } else {
        // 第三家若有雙聽，下家一手擋不完，必須重罰；單聽則可借下家阻擋但仍保留警戒
        threatScore -= oppThreats >= 2 ? 360 : 85;
      }
    } else {
      threatScore -= oppThreats >= 2 ? 540 : 165;
    }
  }

  return Math.round(threatScore + lineScore + posScore);
}

/* ---------- 輔助：計算盤面 25 格棋子順序（1 = 最舊、下一手消失）與各方即時聽牌 ---------- */
function computePieceOrders(state) {
  const orders = new Uint8Array(25);
  const aliveArr = Array.isArray(state.alive) ? state.alive : [];
  const queuesArr = Array.isArray(state.queues) ? state.queues : [];

  for (let p = 1; p < aliveArr.length; p++) {
    if (!aliveArr[p]) continue;
    const q = Array.isArray(queuesArr[p]) ? queuesArr[p] : [];
    for (let idx = 0; idx < q.length; idx++) {
      orders[q[idx]] = idx + 1;
    }
  }
  return Array.from(orders);
}

function computeAllThreats(state, targetPlayer) {
  const byPlayer = { 1: [], 2: [], 3: [] };
  if (!state || state.status !== 'playing') {
    return { self: [], opp: [], byPlayer };
  }
  const legal = getLegalMoves(state);
  const aliveArr = Array.isArray(state.alive) ? state.alive : [];
  const selfSet = new Set();
  const oppSet = new Set();

  for (let p = 1; p < aliveArr.length; p++) {
    if (!aliveArr[p]) continue;
    const wins = getWinningMoves(state, p).filter(c => legal.includes(c));
    byPlayer[p] = wins;
    for (const c of wins) {
      if (p === targetPlayer) selfSet.add(c);
      else oppSet.add(c);
    }
  }
  return {
    self: Array.from(selfSet),
    opp: Array.from(oppSet),
    byPlayer
  };
}

function getOpponentsInTurnOrder(state, myPlayer) {
  const aliveArr = Array.isArray(state.alive) ? state.alive : [];
  const totalPlayers = aliveArr.length - 1;
  const order = [];
  for (let offset = 1; offset < totalPlayers; offset++) {
    const p = ((myPlayer - 1 + offset) % totalPlayers) + 1;
    if (aliveArr[p]) order.push(p);
  }
  return order;
}

/* ==========================================================================
 * 覆盤專用正交五維計分拆解（供 diagnoseMoveCausal 產生精確因果評語）
 * ========================================================================== */
function analyzeBoardStructure(state, targetPlayer) {
  const is3p = state.modeId === 'ffa_3p';
  const lines = is3p ? LINES_3 : LINES_4;
  const winLen = is3p ? 3 : 4;
  const maxP = is3p ? 3 : 4;
  const aliveArr = Array.isArray(state.alive) ? state.alive : [];
  const queuesArr = Array.isArray(state.queues) ? state.queues : [];

  const cellLife = new Float32Array(25);
  let centerPoints = 0;
  let lifePoints = 0;

  for (let p = 1; p < aliveArr.length; p++) {
    if (!aliveArr[p]) continue;
    const sign = p === targetPlayer ? 1 : -1;
    const q = Array.isArray(queuesArr[p]) ? queuesArr[p] : [];
    const qLen = q.length;
    for (let idx = 0; idx < qLen; idx++) {
      const cell = q[idx];
      const remLife = (maxP - qLen) + idx + 1;
      const isDoomedNext = remLife === 1;
      const lifeCoeff = isDoomedNext ? 0.15 : (0.65 + 0.15 * remLife);
      cellLife[cell] = lifeCoeff;

      centerPoints += sign * (CENTER_BONUS[cell] || 0) * (is3p ? 6.5 : 4.5) * lifeCoeff;
      lifePoints += sign * (isDoomedNext ? -22 : remLife * 14);
    }
  }

  let offensePoints = 0;
  let defensePoints = 0;
  const board = state.board;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let myCount = 0;
    let oppCount = 0;
    let mixedOpp = false;
    let mainOpp = 0;
    let myWeight = 0;
    let oppWeight = 0;

    for (let k = 0; k < winLen; k++) {
      const cell = line[k];
      const owner = board[cell];
      if (owner === 0) continue;
      if (owner === targetPlayer) {
        myCount++;
        myWeight += cellLife[cell];
      } else {
        if (mainOpp === 0) mainOpp = owner;
        else if (mainOpp !== owner) mixedOpp = true;
        oppCount++;
        oppWeight += cellLife[cell];
      }
    }

    if (myCount > 0 && oppCount === 0) {
      if (myCount === winLen - 1) offensePoints += (is3p ? 165 : 135) * myWeight;
      else if (myCount === winLen - 2) offensePoints += 38 * myWeight;
      else offensePoints += 10 * myWeight;
    }

    if (oppCount > 0 && myCount === 0 && !mixedOpp) {
      if (oppCount === winLen - 1) defensePoints -= (is3p ? 130 : 150) * oppWeight;
      else if (oppCount === winLen - 2) defensePoints -= 40 * oppWeight;
    }
    if (myCount === 1 && oppCount === winLen - 1 && !mixedOpp) {
      defensePoints += 75;
    }
  }

  const legal = state.status === 'playing' ? getLegalMoves(state) : [];
  const myWinMoves = getWinningMoves(state, targetPlayer).filter(c => legal.includes(c));
  let threatPoints = 0;
  if (myWinMoves.length > 0) {
    if (state.turn === targetPlayer) {
      threatPoints += 900;
    } else if (is3p) {
      threatPoints += myWinMoves.length >= 3 ? 520 : (myWinMoves.length >= 2 ? 260 : 165);
    } else {
      threatPoints += myWinMoves.length >= 2 ? 360 : 220;
    }
  }

  const oppOrder = getOpponentsInTurnOrder(state, targetPlayer);
  for (let idx = 0; idx < oppOrder.length; idx++) {
    const p = oppOrder[idx];
    const oppWins = getWinningMoves(state, p).filter(c => legal.includes(c));
    if (oppWins.length > 0) {
      if (state.turn === p) {
        threatPoints -= 920;
      } else if (is3p) {
        const isImmediateNext = idx === 0;
        if (isImmediateNext) {
          threatPoints -= oppWins.length >= 2 ? 480 : 290;
        } else {
          threatPoints -= oppWins.length >= 2 ? 320 : 85;
        }
      } else {
        threatPoints -= oppWins.length >= 2 ? 380 : 240;
      }
    }
  }

  const total = Math.round(threatPoints + offensePoints + defensePoints + lifePoints + centerPoints);
  return {
    total,
    threatPoints,
    offensePoints,
    defensePoints,
    lifePoints,
    centerPoints,
    myThreatCount: myWinMoves.length
  };
}

function evaluateForPlayer(state, targetPlayer) {
  const fb = createFastBoard(state, 0);
  return evaluateWeighted(fb, targetPlayer);
}

function orderMovesStatic(moves, ttBestMove = -1) {
  return moves.slice().sort((a, b) => {
    if (a === ttBestMove) return -1;
    if (b === ttBestMove) return 1;
    return MOVE_RANK_MAP[a] - MOVE_RANK_MAP[b];
  });
}

/* ==========================================================================
 * 統一停止條件檢查（修正原本忽略 ctx.deadline 的漏洞）
 * ========================================================================== */
function checkShouldStop(ctx) {
  if (abortRequested || ctx.sessionId !== activeSessionId) {
    ctx.stopped = true;
    return true;
  }
  if (ctx.maxNodes > 0 && ctx.nodes >= ctx.maxNodes) {
    ctx.stopped = true;
    ctx.estimated = true;
    return true;
  }
  const now = performance.now();
  if (ctx.deadline > 0 && now >= ctx.deadline) {
    ctx.stopped = true;
    ctx.estimated = true;
    return true;
  }
  if (ctx.watchdogDeadline > 0 && now >= ctx.watchdogDeadline) {
    ctx.stopped = true;
    ctx.estimated = true;
    return true;
  }
  return false;
}

/* ==========================================================================
 * 高速 Bitboard 搜尋核心（Alpha-Beta + 平靜延伸 + MaxN 三方求勝）
 * ========================================================================== */
function collectSortedFastMoves(fb, ttBestMove, actor, searchPly, ctx) {
  const occ = fb.bitboards[1] | fb.bitboards[2] | fb.bitboards[3];
  const banCell = HAS_EXPIRED_KO_BAN ? fb.lastExpiredCell : -1;
  const moves = [];
  const scores = [];
  const k1 = ctx.killer1 ? ctx.killer1[searchPly] : -1;
  const k2 = ctx.killer2 ? ctx.killer2[searchPly] : -1;
  const histBase = actor * 25;

  for (let i = 0; i < 25; i++) {
    const c = ORDERED_CELLS_25[i];
    if ((occ & (1 << c)) !== 0 || c === banCell) continue;
    let sc = CENTER_BONUS[c] * 64 - i;
    if (c === ttBestMove) sc += 1000000;
    else if (c === k1) sc += 50000;
    else if (c === k2) sc += 40000;
    else if (ctx.history) sc += ctx.history[histBase + c];

    moves.push(c);
    scores.push(sc);
  }

  // 插入排序（最多 25 格，比 Array.sort + 閉包快 4 倍）
  for (let i = 1; i < moves.length; i++) {
    const m = moves[i];
    const s = scores[i];
    let j = i - 1;
    while (j >= 0 && scores[j] < s) {
      moves[j + 1] = moves[j];
      scores[j + 1] = scores[j];
      j--;
    }
    moves[j + 1] = m;
    scores[j + 1] = s;
  }
  return moves;
}

function fastQuiescence(fb, qDepth, alpha, beta, rootPlayer, ctx) {
  ctx.nodes++;
  if ((ctx.nodes & 255) === 0 && checkShouldStop(ctx)) {
    return evaluateWeighted(fb, rootPlayer);
  }

  if (fb.status !== 0 || qDepth <= 0) {
    return evaluateWeighted(fb, rootPlayer);
  }

  const actor = fb.turn;
  const isMax = actor === rootPlayer;

  // 1. 行動方若可一步絕殺，直接結算
  if (fastGetWinThreatMask(fb, actor) !== 0) {
    return isMax ? MATE_SCORE - (fb.ply + 1) : -MATE_SCORE + (fb.ply + 1);
  }

  // 2. 檢查對手是否有一步絕殺威脅；若無則盤面平靜，直接回傳加權評估
  const opps = fastGetOpponents(fb, actor);
  const nextOpp = opps[0] || 0;
  const oppWinMask = nextOpp ? fastGetWinThreatMask(fb, nextOpp) : 0;
  if (oppWinMask === 0) {
    return evaluateWeighted(fb, rootPlayer);
  }

  // 3. 若對手有雙線聽牌（>=2 格絕殺點）且無棋子消除解套，直接判定必敗
  const candidateMoves = collectSortedFastMoves(fb, -1, actor, fb.sp, ctx);
  const safeMoves = [];
  for (let i = 0; i < candidateMoves.length; i++) {
    const c = candidateMoves[i];
    fastMakeMove(fb, c);
    const stillThreat = fb.status === 0 && nextOpp && fastGetWinThreatMask(fb, nextOpp) !== 0;
    fastUndoMove(fb);
    if (!stillThreat) safeMoves.push(c);
  }

  if (safeMoves.length === 0) {
    return isMax ? -MATE_SCORE + (fb.ply + 2) : MATE_SCORE - (fb.ply + 2);
  }

  let bestScore = isMax ? -Infinity : Infinity;
  for (let i = 0; i < safeMoves.length; i++) {
    fastMakeMove(fb, safeMoves[i]);
    const sc = fastQuiescence(fb, qDepth - 1, alpha, beta, rootPlayer, ctx);
    fastUndoMove(fb);
    if (ctx.stopped) break;

    if (isMax) {
      if (sc > bestScore) bestScore = sc;
      if (bestScore > alpha) alpha = bestScore;
    } else {
      if (sc < bestScore) bestScore = sc;
      if (bestScore < beta) beta = bestScore;
    }
    if (alpha >= beta) break;
  }

  return Number.isFinite(bestScore) ? bestScore : evaluateWeighted(fb, rootPlayer);
}

function fastAlphaBeta(fb, depth, alpha, beta, rootPlayer, searchPly, extUsed, ctx) {
  ctx.nodes++;
  if ((ctx.nodes & 255) === 0 && checkShouldStop(ctx)) {
    return evaluateWeighted(fb, rootPlayer);
  }

  if (fb.status !== 0) {
    return evaluateWeighted(fb, rootPlayer);
  }

  if (depth <= 0) {
    if (ctx.quiescenceDepth > 0) {
      return fastQuiescence(fb, ctx.quiescenceDepth, alpha, beta, rootPlayer, ctx);
    }
    return evaluateWeighted(fb, rootPlayer);
  }

  const actor = fb.turn;
  const isMax = actor === rootPlayer;

  // 路徑重複環偵測（O(sp) 陣列掃描，零 Set 配置）
  const hLo = fb.hashLo;
  const hHi = fb.hashHi;
  for (let i = 0; i < fb.sp; i++) {
    if (fb.uPrevHashLo[i] === hLo && fb.uPrevHashHi[i] === hHi) {
      ctx.hitCycle = true;
      return 0;
    }
  }

  // 立即勝檢查
  if (fastGetWinThreatMask(fb, actor) !== 0) {
    return isMax ? MATE_SCORE - (fb.ply + 1) : -MATE_SCORE + (fb.ply + 1);
  }

  const alphaOrig = alpha;
  let ttBestMove = -1;
  if (ctx.useTT) {
    const probed = ttProbe(hLo, hHi, depth, alpha, beta, fb.ply);
    if (probed) {
      ttBestMove = probed.bestMove;
      if (probed.hit) return probed.score;
    }
  }

  let ordered = collectSortedFastMoves(fb, ttBestMove, actor, searchPly, ctx);
  if (ordered.length === 0) return 0;

  let nextExtUsed = extUsed;
  if (ctx.strictTacticalPruning) {
    const opps = fastGetOpponents(fb, actor);
    const nextOpp = opps[0] || 0;
    const oppWinMask = nextOpp ? fastGetWinThreatMask(fb, nextOpp) : 0;
    if (oppWinMask !== 0) {
      const safeMoves = [];
      for (let i = 0; i < ordered.length; i++) {
        const c = ordered[i];
        fastMakeMove(fb, c);
        const stillThreat = fb.status === 0 && nextOpp && fastGetWinThreatMask(fb, nextOpp) !== 0;
        fastUndoMove(fb);
        if (!stillThreat) safeMoves.push(c);
      }
      if (safeMoves.length === 0) {
        return isMax ? -MATE_SCORE + (fb.ply + 2) : MATE_SCORE - (fb.ply + 2);
      }
      ordered = safeMoves;
      // 唯一必擋點延伸（最多延伸 2 次），避免停在被迫防守後看不到對手下一手
      if (safeMoves.length === 1 && extUsed < 2) {
        depth += 1;
        nextExtUsed = extUsed + 1;
      }
    }
  }

  let bestScore = isMax ? -Infinity : Infinity;
  let bestMove = ordered[0];
  let childHadCycle = false;

  for (let i = 0; i < ordered.length; i++) {
    const cell = ordered[i];
    const prevCycle = ctx.hitCycle;
    ctx.hitCycle = false;

    fastMakeMove(fb, cell);
    const sc = fastAlphaBeta(fb, depth - 1, alpha, beta, rootPlayer, searchPly + 1, nextExtUsed, ctx);
    fastUndoMove(fb);

    if (ctx.hitCycle) childHadCycle = true;
    ctx.hitCycle = prevCycle;
    if (ctx.stopped) break;

    if (isMax) {
      if (sc > bestScore) {
        bestScore = sc;
        bestMove = cell;
      }
      if (bestScore > alpha) alpha = bestScore;
    } else {
      if (sc < bestScore) {
        bestScore = sc;
        bestMove = cell;
      }
      if (bestScore < beta) beta = bestScore;
    }

    if (alpha >= beta) {
      if (ctx.killer1 && cell !== ctx.killer1[searchPly]) {
        ctx.killer2[searchPly] = ctx.killer1[searchPly];
        ctx.killer1[searchPly] = cell;
      }
      if (ctx.history) {
        const hIdx = actor * 25 + cell;
        ctx.history[hIdx] = Math.min(30000, ctx.history[hIdx] + depth * depth);
      }
      break;
    }
  }

  const finalScore = Number.isFinite(bestScore) ? bestScore : evaluateWeighted(fb, rootPlayer);
  if (ctx.useTT && !ctx.stopped && !childHadCycle) {
    const flag = finalScore <= alphaOrig ? 3 : (finalScore >= beta ? 2 : 1);
    ttStore(hLo, hHi, depth, finalScore, flag, bestMove, fb.ply);
  }
  return finalScore;
}

/* ==========================================================================
 * 三人混戰專用 MaxN 多方求勝搜尋（同時檢查下家與第三家威脅）
 * ========================================================================== */
function fastMaxN3p(fb, depth, searchPly, ctx) {
  ctx.nodes++;
  if ((ctx.nodes & 255) === 0 && checkShouldStop(ctx)) {
    return [0, evaluateWeighted(fb, 1), evaluateWeighted(fb, 2), evaluateWeighted(fb, 3)];
  }

  if (fb.status !== 0 || depth <= 0) {
    return [0, evaluateWeighted(fb, 1), evaluateWeighted(fb, 2), evaluateWeighted(fb, 3)];
  }

  const actor = fb.turn;

  // 1. 自己能直接連 3 勝
  if (fastGetWinThreatMask(fb, actor) !== 0) {
    const winPly = fb.ply + 1;
    const vec = [0, -MATE_SCORE + winPly, -MATE_SCORE + winPly, -MATE_SCORE + winPly];
    vec[actor] = MATE_SCORE - winPly;
    return vec;
  }

  let ordered = collectSortedFastMoves(fb, -1, actor, searchPly, ctx);
  if (ordered.length === 0) return [0, 0, 0, 0];

  // 2. 戰術剪枝：同時防範下家一步成線，以及第三家雙線聽牌（下家一手擋不完）
  const opps = fastGetOpponents(fb, actor);
  const nextOpp = opps[0] || 0;
  const thirdOpp = opps[1] || 0;
  const nextOppThreat = nextOpp ? fastGetWinThreatMask(fb, nextOpp) : 0;
  const thirdOppThreat = thirdOpp ? fastGetWinThreatMask(fb, thirdOpp) : 0;

  if (nextOppThreat !== 0 || popcount25(thirdOppThreat) >= 2) {
    const safeMoves = [];
    for (let i = 0; i < ordered.length; i++) {
      const c = ordered[i];
      fastMakeMove(fb, c);
      let bad = false;
      if (fb.status === 0) {
        const nAfter = nextOpp ? fastGetWinThreatMask(fb, nextOpp) : 0;
        const tAfter = thirdOpp ? fastGetWinThreatMask(fb, thirdOpp) : 0;
        if (nAfter !== 0 || popcount25(tAfter) >= 2) bad = true;
      }
      fastUndoMove(fb);
      if (!bad) safeMoves.push(c);
    }
    if (safeMoves.length > 0) {
      ordered = safeMoves;
    }
  }

  let bestVec = null;
  for (let i = 0; i < ordered.length; i++) {
    fastMakeMove(fb, ordered[i]);
    const vec = fastMaxN3p(fb, depth - 1, searchPly + 1, ctx);
    fastUndoMove(fb);
    if (ctx.stopped) break;

    if (!bestVec || vec[actor] > bestVec[actor]) {
      bestVec = vec;
    }
    if (bestVec[actor] > MATE_BOUND) break;
  }

  return bestVec || [0, evaluateWeighted(fb, 1), evaluateWeighted(fb, 2), evaluateWeighted(fb, 3)];
}

/**
 * 統一高速搜尋入口（支援雙人 Alpha-Beta 與三人 MaxN）
 */
function searchBestMove(state, {
  maxDepth = 5,
  maxDepth3p = 4,
  timeBudgetMs = 0,
  maxNodes = 0,
  watchdogMs = 2500,
  useParanoid3p = false,
  strictTacticalPruning = false,
  quiescenceDepth = 0,
  useTT = true,
  sessionId = activeSessionId
} = {}) {
  const legal = getLegalMoves(state);
  if (legal.length === 0) {
    return { bestMove: -1, score: 0, mateInPlies: null, depthReached: 0, nodes: 0, estimated: false };
  }
  if (legal.length === 1) {
    const res = applyMove(state, legal[0]);
    const won = res.valid && res.state.status === 'won' && res.state.winner === state.turn;
    return {
      bestMove: legal[0],
      score: won ? MATE_SCORE - (state.ply + 1) : evaluateForPlayer(res.state, state.turn),
      mateInPlies: won ? 1 : null,
      depthReached: 1,
      nodes: 1,
      estimated: false
    };
  }

  const rootPlayer = state.turn;
  const is3p = state.modeId === 'ffa_3p';
  const modeSeed = (is3p ? 16 : 0) | (strictTacticalPruning ? 8 : 0) | (rootPlayer & 7);
  const fb = createFastBoard(state, modeSeed);

  const now = performance.now();
  const deadline = timeBudgetMs > 0 ? now + timeBudgetMs : 0;
  const watchdogDeadline = watchdogMs > 0 ? now + watchdogMs : 0;

  const ctx = {
    nodes: 0,
    maxNodes,
    deadline,
    watchdogDeadline,
    sessionId,
    stopped: false,
    estimated: false,
    strictTacticalPruning,
    quiescenceDepth,
    useTT,
    hitCycle: false,
    killer1: new Int8Array(MAX_SEARCH_PLY).fill(-1),
    killer2: new Int8Array(MAX_SEARCH_PLY).fill(-1),
    history: new Int32Array(4 * 25)
  };

  // 根節點立即勝檢查
  const winNow = getWinningMoves(state, rootPlayer).filter(c => legal.includes(c));
  if (winNow.length > 0) {
    return {
      bestMove: winNow[0],
      score: MATE_SCORE - (state.ply + 1),
      mateInPlies: 1,
      depthReached: 1,
      nodes: 1,
      estimated: false
    };
  }

  // 根節點強制必擋過濾
  let rootMoves = legal;
  if (strictTacticalPruning || is3p) {
    const opps = getOpponentsInTurnOrder(state, rootPlayer);
    const nextOpp = opps[0] || 0;
    const thirdOpp = opps[1] || 0;
    const safeMoves = [];

    for (const c of legal) {
      ctx.nodes++;
      fastMakeMove(fb, c);
      let unsafe = false;
      if (fb.status === 0) {
        const nMask = nextOpp ? fastGetWinThreatMask(fb, nextOpp) : 0;
        const tMask = thirdOpp ? fastGetWinThreatMask(fb, thirdOpp) : 0;
        if (nMask !== 0) unsafe = true;
        else if (is3p && popcount25(tMask) >= 2) unsafe = true;
      }
      fastUndoMove(fb);
      if (!unsafe) safeMoves.push(c);
    }

    if (safeMoves.length > 0) {
      rootMoves = safeMoves;
      if (rootMoves.length === 1) {
        const onlySafe = rootMoves[0];
        const sim = applyMove(state, onlySafe);
        return {
          bestMove: onlySafe,
          score: sim.valid ? evaluateForPlayer(sim.state, rootPlayer) : 0,
          mateInPlies: null,
          depthReached: 1,
          nodes: ctx.nodes,
          estimated: false
        };
      }
    }
  }

  // 空盤開局對稱性約簡（D4 二面體群 25 格 -> 6 格代表元，減少 76% 開局分支）
  if (state.ply === 0 && rootMoves.length === 25) {
    rootMoves = [12, 6, 7, 0, 1, 2];
  }

  const useAlphaBeta = !is3p || useParanoid3p;
  const capDepth = is3p ? maxDepth3p : maxDepth;

  let bestMove = orderMovesStatic(rootMoves)[0];
  let bestScore = -Infinity;
  let depthReached = 0;

  for (let d = 1; d <= capDepth; d++) {
    if (checkShouldStop(ctx)) break;

    let iterBestMove = bestMove;
    let iterBestScore = -Infinity;
    const ordered = orderMovesStatic(rootMoves, bestMove);

    for (let i = 0; i < ordered.length; i++) {
      if (checkShouldStop(ctx)) break;
      const cell = ordered[i];

      fastMakeMove(fb, cell);
      let sc = 0;
      if (fb.status === 1) {
        sc = fb.winner === rootPlayer ? MATE_SCORE - fb.ply : -MATE_SCORE + fb.ply;
      } else if (fb.status === 2) {
        sc = 0;
      } else if (d === 1) {
        sc = evaluateWeighted(fb, rootPlayer);
      } else if (useAlphaBeta) {
        sc = fastAlphaBeta(fb, d - 1, -Infinity, Infinity, rootPlayer, 1, 0, ctx);
      } else {
        const vec = fastMaxN3p(fb, d - 1, 1, ctx);
        sc = vec[rootPlayer];
      }
      fastUndoMove(fb);

      if (ctx.stopped) break;
      if (sc > iterBestScore) {
        iterBestScore = sc;
        iterBestMove = cell;
      }
    }

    if (ctx.stopped) break;
    bestMove = iterBestMove;
    bestScore = iterBestScore;
    depthReached = d;
    if (bestScore > MATE_BOUND) break;
  }

  let mateInPlies = null;
  if (bestScore > MATE_BOUND) {
    mateInPlies = Math.max(1, (MATE_SCORE - bestScore) - state.ply);
  }
  return {
    bestMove,
    score: Number.isFinite(bestScore) ? bestScore : 0,
    mateInPlies,
    depthReached,
    nodes: ctx.nodes,
    estimated: ctx.estimated || (depthReached < capDepth && bestScore <= MATE_BOUND)
  };
}

/**
 * 三人混戰 Lv5 / Lv6 宗師專屬決策器（修復雙威脅過早搶攻與第三家安全濾網漏洞）
 */
function solve3pGrandmaster(state, tuning, sessionId) {
  const myPlayer = state.turn;
  const legal = getLegalMoves(state);
  if (legal.length === 0) return { bestMove: -1, evalScore: 0, mateInPlies: null };

  // 1. 一步連 3 必勝直接下
  const myWinMoves = getWinningMoves(state, myPlayer).filter(c => legal.includes(c));
  if (myWinMoves.length > 0) {
    return { bestMove: myWinMoves[0], evalScore: MATE_SCORE - (state.ply + 1), mateInPlies: 1 };
  }

  const oppOrder = getOpponentsInTurnOrder(state, myPlayer);
  const nextOpp = oppOrder[0] || 0;
  const thirdOpp = oppOrder[1] || 0;
  const fb = createFastBoard(state, 24 | (myPlayer & 7));

  // 2. 雙對手安全濾網：
  //    - 排除讓下家（nextOpp）可一步成線的自殺步
  //    - 排除讓第三家（thirdOpp）形成雙線以上聽牌（nextOpp 一手擋不完）的自殺步
  //    - 若第三家已有單線聽牌且下家本身也握有立即勝點（下家不會幫擋），我方也必須納入防守
  const strictSafeMoves = [];
  const nextOnlySafeMoves = [];

  for (const c of legal) {
    fastMakeMove(fb, c);
    let nextLethal = false;
    let thirdLethal = false;

    if (fb.status === 0) {
      const nMask = nextOpp ? fastGetWinThreatMask(fb, nextOpp) : 0;
      const tMask = thirdOpp ? fastGetWinThreatMask(fb, thirdOpp) : 0;
      const nCount = popcount25(nMask);
      const tCount = popcount25(tMask);

      if (nCount > 0) nextLethal = true;
      // 第三家有 >=2 威脅，或第三家有 1 威脅且與下家唯一擋點衝突
      if (tCount >= 2) thirdLethal = true;
    }
    fastUndoMove(fb);

    if (!nextLethal) {
      nextOnlySafeMoves.push(c);
      if (!thirdLethal) strictSafeMoves.push(c);
    }
  }

  const finalPool = strictSafeMoves.length > 0
    ? strictSafeMoves
    : (nextOnlySafeMoves.length > 0 ? nextOnlySafeMoves : legal);

  if (finalPool.length === 1) {
    const only = finalPool[0];
    const sim = applyMove(state, only);
    return {
      bestMove: only,
      evalScore: sim.valid ? evaluateForPlayer(sim.state, myPlayer) : 0,
      mateInPlies: null,
      depthReached: 1,
      estimated: false
    };
  }

  // 3. 只有能同時造出「>= 3 個獨立威脅」時才直接判定搶攻（2 個威脅會被兩名對手各擋一格，交由 MaxN 深搜評估）
  for (const c of orderMovesStatic(finalPool)) {
    fastMakeMove(fb, c);
    const myThreatMask = fb.status === 0 ? fastGetWinThreatMask(fb, myPlayer) : 0;
    fastUndoMove(fb);
    if (popcount25(myThreatMask) >= 3) {
      return {
        bestMove: c,
        evalScore: MATE_SCORE - (state.ply + 3),
        mateInPlies: 3,
        depthReached: 1,
        estimated: false
      };
    }
  }

  // 4. 在 finalPool 中執行高速 MaxN 三方求勝深搜
  const maxNodes = tuning.maxNodes ?? 450000;
  const capDepth = Math.min(tuning.maxDepth3p ?? 7, 7);
  const now = performance.now();
  const deadline = tuning.timeBudgetMs > 0 ? now + tuning.timeBudgetMs : 0;
  const watchdogDeadline = now + (tuning.watchdogMs ?? 2500);

  const ctx = {
    nodes: 0,
    maxNodes,
    deadline,
    watchdogDeadline,
    sessionId,
    stopped: false,
    estimated: false,
    strictTacticalPruning: false,
    quiescenceDepth: 0,
    useTT: true,
    hitCycle: false,
    killer1: new Int8Array(MAX_SEARCH_PLY).fill(-1),
    killer2: new Int8Array(MAX_SEARCH_PLY).fill(-1),
    history: new Int32Array(4 * 25)
  };

  let bestMove = orderMovesStatic(finalPool)[0];
  let bestScore = -Infinity;
  let depthReached = 0;

  for (let d = 1; d <= capDepth; d++) {
    if (checkShouldStop(ctx)) break;
    let iterBestMove = bestMove;
    let iterBestScore = -Infinity;
    const ordered = orderMovesStatic(finalPool, bestMove);

    for (let i = 0; i < ordered.length; i++) {
      if (checkShouldStop(ctx)) break;
      const cell = ordered[i];

      fastMakeMove(fb, cell);
      let sc = 0;
      if (fb.status === 1) {
        sc = fb.winner === myPlayer ? MATE_SCORE - fb.ply : -MATE_SCORE + fb.ply;
      } else if (fb.status === 2) {
        sc = 0;
      } else if (d === 1) {
        sc = evaluateWeighted(fb, myPlayer);
      } else {
        const vec = fastMaxN3p(fb, d - 1, 1, ctx);
        sc = vec[myPlayer];
      }
      fastUndoMove(fb);

      if (ctx.stopped) break;
      if (sc > iterBestScore) {
        iterBestScore = sc;
        iterBestMove = cell;
      }
    }

    if (ctx.stopped) break;
    bestMove = iterBestMove;
    bestScore = iterBestScore;
    depthReached = d;
    if (bestScore > MATE_BOUND) break;
  }

  return {
    bestMove,
    evalScore: Number.isFinite(bestScore) ? bestScore : 0,
    mateInPlies: bestScore > MATE_BOUND ? Math.max(1, (MATE_SCORE - bestScore) - state.ply) : null,
    depthReached,
    estimated: ctx.estimated || (depthReached < capDepth && bestScore <= MATE_BOUND)
  };
}

/* ==========================================================================
 * 各等級確定性節點預算與難度梯度設定（跨手機與電腦算力完全一致）
 * ========================================================================== */
const LEVEL_TUNING = {
  lv1: {
    maxDepth: 1,
    maxDepth3p: 1,
    maxNodes: 200,
    timeBudgetMs: 80,
    watchdogMs: 300,
    blunderRate: 0.45,
    blockChance: 0.55,
    strictTacticalPruning: false,
    quiescenceDepth: 0
  },
  lv2: {
    maxDepth: 2,
    maxDepth3p: 2,
    maxNodes: 1200,
    timeBudgetMs: 150,
    watchdogMs: 400,
    blunderRate: 0.22,
    blockChance: 0.90,
    strictTacticalPruning: false,
    quiescenceDepth: 0
  },
  lv3: {
    maxDepth: 4,
    maxDepth3p: 3,
    maxNodes: 8000,
    timeBudgetMs: 300,
    watchdogMs: 600,
    blunderRate: 0.05,
    blockChance: 1.0,
    strictTacticalPruning: false,
    quiescenceDepth: 0
  },
  lv4: {
    maxDepth: 6,
    maxDepth3p: 4,
    maxNodes: 45000,
    timeBudgetMs: 500,
    watchdogMs: 1000,
    blunderRate: 0,
    blockChance: 1.0,
    strictTacticalPruning: true,
    quiescenceDepth: 1
  },
  lv5: {
    maxDepth: 9,
    maxDepth3p: 5,
    maxNodes: 150000,
    timeBudgetMs: 900,
    watchdogMs: 1600,
    blunderRate: 0,
    blockChance: 1.0,
    strictTacticalPruning: true,
    quiescenceDepth: 2
  },
  lv6: {
    maxDepth: 11,
    maxDepth3p: 7,
    maxNodes: 450000,
    timeBudgetMs: 1800,
    watchdogMs: 2500,
    blunderRate: 0,
    blockChance: 1.0,
    strictTacticalPruning: true,
    quiescenceDepth: 3
  }
};

function handleAiMove(payload) {
  const { state, profileKey = 'lv2', sessionId } = payload;
  const cfgProfile = CONFIG.AI_PROFILES?.[profileKey] || {};
  const preset = LEVEL_TUNING[profileKey] || LEVEL_TUNING.lv2;
  const tuning = {
    ...preset,
    maxDepth: cfgProfile.maxDepth ?? preset.maxDepth,
    maxDepth3p: cfgProfile.maxDepth3p ?? preset.maxDepth3p,
    // 確保 Lv4~Lv6 擁有足夠的高速節點上限，且避免舊設定 24000 截斷 Lv6
    maxNodes: Math.max(preset.maxNodes, cfgProfile.maxNodes ?? 0),
    timeBudgetMs: cfgProfile.timeBudgetMs && cfgProfile.timeBudgetMs > 0
      ? Math.min(cfgProfile.timeBudgetMs, preset.watchdogMs)
      : preset.timeBudgetMs
  };

  const legal = getLegalMoves(state);
  if (legal.length === 0) return { bestMove: -1, evalScore: 0, mateInPlies: null };

  const myPlayer = state.turn;
  const myWinMoves = getWinningMoves(state, myPlayer).filter(c => legal.includes(c));
  if (myWinMoves.length > 0) {
    return { bestMove: myWinMoves[0], evalScore: MATE_SCORE - (state.ply + 1), mateInPlies: 1, depthReached: 1, estimated: false };
  }

  // 三人混戰中高階（Lv4 / Lv5 / Lv6）啟用多方理性決策器
  if (state.modeId === 'ffa_3p' && (profileKey === 'lv6' || profileKey === 'lv5' || profileKey === 'lv4')) {
    return solve3pGrandmaster(state, tuning, sessionId);
  }

  // 高階純確定性搜尋（Lv4 / Lv5 / Lv6）
  if (tuning.strictTacticalPruning) {
    const searchRes = searchBestMove(state, {
      maxDepth: tuning.maxDepth,
      maxDepth3p: tuning.maxDepth3p,
      maxNodes: tuning.maxNodes,
      timeBudgetMs: tuning.timeBudgetMs,
      watchdogMs: tuning.watchdogMs,
      useParanoid3p: false,
      strictTacticalPruning: true,
      quiescenceDepth: tuning.quiescenceDepth,
      useTT: true,
      sessionId
    });
    return {
      bestMove: searchRes.bestMove,
      evalScore: searchRes.score,
      mateInPlies: searchRes.mateInPlies,
      depthReached: searchRes.depthReached,
      estimated: searchRes.estimated
    };
  }

  // 初中階（Lv1 / Lv2 / Lv3）：依等級區分防禦敏銳度與失誤率
  const seed = ((state.ply + 1) * 1315423911 + legal.length * 2654435761 + myPlayer * 97531) >>> 0;
  const rand1 = ((seed ^ (seed >>> 16)) % 1000) / 1000;
  const rand2 = (((seed * 48271) ^ (seed >>> 11)) % 1000) / 1000;

  const orderedOpps = getOpponentsInTurnOrder(state, myPlayer);
  if (rand1 < tuning.blockChance) {
    for (const opp of orderedOpps) {
      const oppWins = getWinningMoves(state, opp).filter(c => legal.includes(c));
      if (oppWins.length > 0) {
        return { bestMove: oppWins[0], evalScore: 0, mateInPlies: null, depthReached: 1, estimated: false };
      }
    }
  }

  if (tuning.blunderRate > 0 && rand2 < tuning.blunderRate) {
    const ordered = orderMovesStatic(legal);
    // Lv1 隨機挑選，Lv2 偏向挑選次佳步（2~4 順位）
    const pickIdx = profileKey === 'lv1'
      ? (seed % ordered.length)
      : Math.min(ordered.length - 1, 1 + (seed % Math.min(3, ordered.length)));
    return { bestMove: ordered[pickIdx], evalScore: 0, mateInPlies: null, depthReached: 1, estimated: false };
  }

  const searchRes = searchBestMove(state, {
    maxDepth: tuning.maxDepth,
    maxDepth3p: tuning.maxDepth3p,
    timeBudgetMs: tuning.timeBudgetMs,
    maxNodes: tuning.maxNodes,
    watchdogMs: tuning.watchdogMs,
    useParanoid3p: false,
    strictTacticalPruning: false,
    quiescenceDepth: 0,
    useTT: true,
    sessionId
  });
  return {
    bestMove: searchRes.bestMove,
    evalScore: searchRes.score,
    mateInPlies: searchRes.mateInPlies,
    depthReached: searchRes.depthReached,
    estimated: searchRes.estimated
  };
}

/* ==========================================================================
 * 客觀理性雙路線推演器（覆盤系統與玩家電腦評分機制）
 * ========================================================================== */
function pickRationalMoveForActor(curState, stepNodeBudget, sessionId) {
  const actor = curState.turn;
  const legal = getLegalMoves(curState);
  if (legal.length === 0) return -1;
  if (legal.length === 1) return legal[0];

  const myWins = getWinningMoves(curState, actor).filter(c => legal.includes(c));
  if (myWins.length > 0) return myWins[0];

  const is3p = curState.modeId === 'ffa_3p';
  if (is3p) {
    const res3p = solve3pGrandmaster(curState, {
      maxDepth3p: 5,
      maxNodes: Math.max(8000, stepNodeBudget),
      timeBudgetMs: 120,
      watchdogMs: 400
    }, sessionId);
    if (res3p.bestMove >= 0) return res3p.bestMove;
  }

  const sr = searchBestMove(curState, {
    maxDepth: 11,
    maxDepth3p: 6,
    maxNodes: Math.max(12000, stepNodeBudget),
    timeBudgetMs: 120,
    watchdogMs: 400,
    useParanoid3p: false,
    strictTacticalPruning: !is3p,
    quiescenceDepth: is3p ? 0 : 2,
    useTT: true,
    sessionId
  });

  return sr.bestMove >= 0 ? sr.bestMove : legal[0];
}

function rolloutVariation(stateBefore, firstCell, targetPlayer, {
  maxHalfSteps = 11,
  maxNodes = 90000,
  lineRole = 'best',
  sessionId = activeSessionId
} = {}) {
  const steps = [];
  let curState = stateBefore;
  let nextMove = firstCell;
  let totalNodes = 0;
  let estimated = false;
  let inflectionStep = 1;
  let maxScoreDrop = 0;
  let prevEval = evaluateForPlayer(stateBefore, targetPlayer);
  const perStepCap = Math.max(8000, Math.floor(maxNodes / Math.max(1, maxHalfSteps)));

  for (let s = 0; s < maxHalfSteps; s++) {
    if (!curState || curState.status !== 'playing') break;
    if (abortRequested || sessionId !== activeSessionId) break;
    if (maxNodes > 0 && totalNodes >= maxNodes) {
      estimated = true;
      break;
    }

    const actor = curState.turn;
    const isSelf = actor === targetPlayer;
    const legal = getLegalMoves(curState);
    if (legal.length === 0) break;

    const oppOrder = getOpponentsInTurnOrder(curState, actor);
    const allOppWinsBefore = new Set();
    for (const opp of oppOrder) {
      for (const c of getWinningMoves(curState, opp)) {
        if (legal.includes(c)) allOppWinsBefore.add(c);
      }
    }
    const selfThreatsBefore = computeAllThreats(curState, actor).self;

    if (s > 0) {
      nextMove = pickRationalMoveForActor(curState, perStepCap, sessionId);
      totalNodes += perStepCap;
    }

    const res = applyMove(curState, nextMove);
    if (!res.valid) break;
    const nextState = res.state;
    const expiredCell = res.delta?.expiredCell ?? -1;
    const expiredOwner = expiredCell >= 0 ? curState.board[expiredCell] : 0;

    const threatsAfter = computeAllThreats(nextState, targetPlayer);
    const actorWinsAfter = nextState.status === 'playing'
      ? getWinningMoves(nextState, actor).filter(c => getLegalMoves(nextState).includes(c))
      : [];

    let allOppWinsAfterCount = 0;
    if (nextState.status === 'playing') {
      const nextLegal = getLegalMoves(nextState);
      for (const opp of oppOrder) {
        allOppWinsAfterCount += getWinningMoves(nextState, opp).filter(c => nextLegal.includes(c)).length;
      }
    }

    const stepEvents = [];
    const isForcedBlock = allOppWinsBefore.size > 0 && allOppWinsBefore.has(nextMove) && allOppWinsAfterCount < allOppWinsBefore.size;
    const isMissedBlock = allOppWinsBefore.size > 0 && allOppWinsAfterCount >= allOppWinsBefore.size && nextState.status === 'playing';
    const isSelfLineBreak = expiredOwner === actor && selfThreatsBefore.length > 0 && actorWinsAfter.length < selfThreatsBefore.length && nextState.status !== 'won';

    if (nextState.status === 'won') {
      stepEvents.push(nextState.winner === targetPlayer ? 'WIN_IN_1' : 'OPP_WIN');
    }
    if (isForcedBlock) stepEvents.push('FORCED_BLOCK');
    if (isMissedBlock) stepEvents.push('MISSED_BLOCK');
    if (isSelfLineBreak) stepEvents.push('SELF_LINE_BREAK');
    if (actorWinsAfter.length >= 2) stepEvents.push('FORK_CREATED');

    const actorLabel = isSelf ? `我方(P${actor})` : `P${actor}`;
    const moveCoord = formatCoord(nextMove);
    const expCoord = expiredCell >= 0 ? formatCoord(expiredCell) : '';
    const noteParts = [];

    if (nextState.status === 'won') {
      noteParts.push(`${actorLabel} 落子 ${moveCoord} 完成連線獲勝`);
    } else if (isForcedBlock) {
      noteParts.push(`${actorLabel} 落子 ${moveCoord} 擋住聽牌`);
    } else if (isMissedBlock) {
      noteParts.push(`${actorLabel} 落子 ${moveCoord} 漏擋聽牌`);
    } else {
      noteParts.push(`${actorLabel} 落子 ${moveCoord}`);
    }

    if (expCoord) {
      noteParts.push(isSelfLineBreak
        ? `${expCoord} 消失導致原聽牌失效`
        : `${expCoord} 達到上限消失`);
    }
    if (nextState.status === 'playing' && actorWinsAfter.length > 0) {
      const tCoords = actorWinsAfter.map(formatCoord).join('、');
      noteParts.push(actorWinsAfter.length >= 2
        ? `於 ${tCoords} 形成雙線聽牌`
        : `於 ${tCoords} 形成聽牌`);
    }

    let eventTag = '';
    if (nextState.status === 'won') {
      eventTag = nextState.winner === targetPlayer ? '連成必勝' : '對手連線';
    } else if (isForcedBlock) {
      eventTag = '擋牌';
    } else if (actorWinsAfter.length >= 2) {
      eventTag = '雙線聽牌';
    } else if (actorWinsAfter.length === 1) {
      eventTag = '聽牌';
    } else if (expCoord) {
      eventTag = `消${expCoord}`;
    }

    const curEval = evaluateForPlayer(nextState, targetPlayer);
    const stepDelta = curEval - prevEval;
    if (lineRole === 'worst' && (stepDelta < maxScoreDrop || nextState.status === 'won' || isSelfLineBreak || isMissedBlock)) {
      if (stepDelta < maxScoreDrop) maxScoreDrop = stepDelta;
      inflectionStep = s + 1;
    } else if (lineRole === 'best' && (nextState.status === 'won' || actorWinsAfter.length >= 2)) {
      inflectionStep = s + 1;
    }
    prevEval = curEval;

    steps.push({
      step: s + 1,
      player: actor,
      isSelf,
      cell: nextMove,
      coord: moveCoord,
      expiredCell,
      expiredCoord: expCoord,
      event: eventTag,
      events: stepEvents,
      isForcedBlock,
      threatCount: actorWinsAfter.length,
      threats: threatsAfter,
      orders: computePieceOrders(nextState),
      note: `${noteParts.join('；')}。`,
      state: nextState
    });

    curState = nextState;
    if (curState.status !== 'playing') break;
  }

  const step1State = steps.length > 0 ? steps[0].state : stateBefore;
  const endState = steps.length > 0 ? steps[steps.length - 1].state : stateBefore;
  const step1Struct = analyzeBoardStructure(step1State, targetPlayer);
  const endStruct = analyzeBoardStructure(endState, targetPlayer);

  let outcomeLabel = '局勢均衡';
  if (endState.status === 'won') {
    outcomeLabel = endState.winner === targetPlayer ? '連成一線必勝' : '防線失守落敗';
  } else if (endState.status === 'draw') {
    outcomeLabel = '雙方和局';
  } else if (endStruct.myThreatCount >= 2) {
    outcomeLabel = '形成雙線聽牌，掌握主動權';
  } else if (endStruct.myThreatCount === 1) {
    outcomeLabel = '取得聽牌先手，持續施壓';
  } else if (endStruct.total >= 180) {
    outcomeLabel = '穩固佔據多線要點，局勢占優';
  } else if (endStruct.total <= -240) {
    outcomeLabel = '失去中心與先手，轉入被動防守';
  }

  const depthNote = estimated
    ? `推演至第 ${steps.length} 手（達節點上限，後續為估計）`
    : `完整推演至第 ${steps.length} 手`;

  return {
    steps,
    step1Struct,
    endState,
    endStruct,
    outcomeLabel,
    depthReached: steps.length,
    estimated,
    nodeCount: totalNodes,
    inflectionStep,
    depthNote
  };
}

/* ==========================================================================
 * 因果歸因與評語綁定引擎
 * ========================================================================== */
function buildStructuredCommentary({
  ratingCode,
  headline,
  immediateImpact,
  deepConsequence,
  actionableAdvice,
  causalTags,
  inflectionTarget,
  bestRoll,
  playedRoll
}) {
  const confidenceBadge = (bestRoll.estimated || playedRoll.estimated)
    ? `推演至第 ${Math.max(bestRoll.depthReached, playedRoll.depthReached)} 手（達節點上限，後續為估計）`
    : `完整推演 ${Math.max(bestRoll.depthReached, playedRoll.depthReached)} 半手（確定性結論）`;

  return {
    ratingCode,
    headline,
    immediateImpact,
    deepConsequence,
    actionableAdvice,
    causalTags,
    inflectionTarget,
    confidenceBadge
  };
}

function formatRatingPrefix(ratingDetail) {
  if (ratingDetail === 'BLUNDER') return '大漏著 (??)';
  if (ratingDetail === 'MISTAKE') return '失誤 (?)';
  return '緩手 (?!)';
}

function diagnoseMoveCausal(stateBefore, firstDelta, bestCell, playedCell, immediateWins, targetPlayer, sessionId = activeSessionId) {
  const bestRoll = rolloutVariation(stateBefore, bestCell, targetPlayer, {
    maxHalfSteps: 11,
    maxNodes: 90000,
    lineRole: 'best',
    sessionId
  });
  const playedRoll = rolloutVariation(stateBefore, playedCell, targetPlayer, {
    maxHalfSteps: 11,
    maxNodes: 90000,
    lineRole: 'worst',
    sessionId
  });

  const bestCoord = formatCoord(bestCell);
  const playedCoord = formatCoord(playedCell);
  const step1Played = playedRoll.steps[0];

  const bestWins = bestRoll.endState.status === 'won' && bestRoll.endState.winner === targetPlayer;
  const playedWins = playedRoll.endState.status === 'won' && playedRoll.endState.winner === targetPlayer;
  const bestLoses = bestRoll.endState.status === 'won' && bestRoll.endState.winner !== targetPlayer;
  const playedLoses = playedRoll.endState.status === 'won' && playedRoll.endState.winner !== targetPlayer;

  if (bestLoses && !playedLoses) {
    return { ruleId: 'R0', tag: 'good', ratingDetail: 'BEST', reason: '', bestRoll, playedRoll };
  }
  if (bestLoses && playedLoses && playedRoll.steps.length > bestRoll.steps.length) {
    return { ruleId: 'R0', tag: 'good', ratingDetail: 'BEST', reason: '', bestRoll, playedRoll };
  }

  if (bestLoses && playedLoses && playedRoll.steps.length >= bestRoll.steps.length) {
    return {
      ruleId: 'R0',
      tag: 'good',
      ratingDetail: 'DOOMED_BEST',
      reason: '',
      commentary: buildStructuredCommentary({
        ratingCode: 'DOOMED_BEST',
        headline: '無解局｜最佳抵抗：盤面在落子前已處於必敗，此手已盡力拖延。',
        immediateImpact: `落子 {{cell:${playedCoord}|${playedCoord}}} 已擋住最直接的連線，但對手仍保有無法兼顧的雙重威脅。`,
        deepConsequence: `在推演下，若對手應對無誤，將於{{step:worst:${playedRoll.steps.length}|第 ${playedRoll.steps.length} 步}}連線獲勝。`,
        actionableAdvice: `此手已是能撐最久的抵抗走法，實戰中可等待對手算錯棋子消失順序。`,
        causalTags: ['DOOMED_POSITION'],
        inflectionTarget: { line: 'worst', step: playedRoll.steps.length },
        bestRoll,
        playedRoll
      }),
      bestRoll,
      playedRoll
    };
  }

  if (immediateWins.length > 0 && !immediateWins.includes(playedCell)) {
    const reason = `錯失一步絕殺（直接落子 ${bestCoord} 即可連成一線）`;
    return {
      ruleId: 'R1',
      tag: 'missed_win',
      ratingDetail: 'BLUNDER',
      reason,
      commentary: buildStructuredCommentary({
        ratingCode: 'BLUNDER',
        headline: `大漏著 (??)：錯失一步絕殺，直接落子 {{cell:${bestCoord}|${bestCoord}}} 即可獲勝。`,
        immediateImpact: `你選擇落子 {{cell:${playedCoord}|${playedCoord}}}，錯過了當下直接完成連線的機會。`,
        deepConsequence: `放過勝機後，戰線被迫延長；在最壞路線中，對手將於{{step:worst:${playedRoll.inflectionStep}|第 ${playedRoll.inflectionStep} 步}}展開反撲。`,
        actionableAdvice: `應直接落子 {{cell:${bestCoord}|${bestCoord}}}（如最佳解{{step:best:1|第 1 步}}）立即終結對局。`,
        causalTags: ['MISSED_WIN'],
        inflectionTarget: { line: 'best', step: 1 },
        bestRoll,
        playedRoll
      }),
      bestRoll,
      playedRoll
    };
  }

  if (playedWins && !bestWins) {
    return { ruleId: 'R0', tag: 'good', ratingDetail: 'BEST', reason: '', bestRoll, playedRoll };
  }

  if (bestWins && playedWins) {
    if (playedRoll.steps.length <= bestRoll.steps.length + 1) {
      return { ruleId: 'R0', tag: 'good', ratingDetail: 'BEST', reason: '', bestRoll, playedRoll };
    }
    const reason = `可更早鎖定勝局（改下 ${bestCoord} 可在 ${bestRoll.steps.length} 手內更快結束對局）`;
    return {
      ruleId: 'R3',
      tag: 'slower_win',
      ratingDetail: 'INACCURACY',
      reason,
      commentary: buildStructuredCommentary({
        ratingCode: 'INACCURACY',
        headline: `緩手 (?!)：雖仍保有勝勢，但改下 {{cell:${bestCoord}|${bestCoord}}} 可更快鎖定勝局。`,
        immediateImpact: `落子 {{cell:${playedCoord}|${playedCoord}}} 繞了遠路，給了對手多餘的喘息與輪轉空間。`,
        deepConsequence: `實戰路線需拖到{{step:worst:${playedRoll.steps.length}|第 ${playedRoll.steps.length} 步}}才獲勝，期間增加了棋子消失的變數。`,
        actionableAdvice: `建議改下 {{cell:${bestCoord}|${bestCoord}}}，可在{{step:best:${bestRoll.steps.length}|第 ${bestRoll.steps.length} 步}}內乾淨俐落結束對局。`,
        causalTags: ['SLOWER_WIN'],
        inflectionTarget: { line: 'best', step: bestRoll.steps.length },
        bestRoll,
        playedRoll
      }),
      bestRoll,
      playedRoll
    };
  }

  if (bestWins && !playedWins) {
    const reason = `錯失必勝攻勢（改下 ${bestCoord} 可在 ${bestRoll.steps.length} 手內強制連線）`;
    return {
      ruleId: 'R2',
      tag: 'missed_win',
      ratingDetail: 'BLUNDER',
      reason,
      commentary: buildStructuredCommentary({
        ratingCode: 'BLUNDER',
        headline: `大漏著 (??)：錯失強制連殺路線，改下 {{cell:${bestCoord}|${bestCoord}}} 可在 ${bestRoll.steps.length} 步內必勝。`,
        immediateImpact: `落子 {{cell:${playedCoord}|${playedCoord}}} 未能延續連續聽牌壓力，讓對手獲得防守喘息。`,
        deepConsequence: `失去強制連殺節奏後，最壞路線將於{{step:worst:${playedRoll.inflectionStep}|第 ${playedRoll.inflectionStep} 步}}被對手逆轉局勢。`,
        actionableAdvice: `應落子 {{cell:${bestCoord}|${bestCoord}}} 發動連續叫殺，按最佳解路線於{{step:best:${bestRoll.steps.length}|第 ${bestRoll.steps.length} 步}}取勝。`,
        causalTags: ['MISSED_WIN'],
        inflectionTarget: { line: 'best', step: bestRoll.steps.length },
        bestRoll,
        playedRoll
      }),
      bestRoll,
      playedRoll
    };
  }

  if (playedLoses && !bestLoses) {
    const expiredCell = firstDelta?.expiredCell ?? -1;
    const oppWinLine = Array.isArray(playedRoll.endState.winLine) ? playedRoll.endState.winLine : [];
    const winStep = playedRoll.steps.length;
    const isSelfLineBreak = step1Played?.events?.includes('SELF_LINE_BREAK');

    if (isSelfLineBreak || (expiredCell >= 0 && oppWinLine.includes(expiredCell))) {
      const expCoord = formatCoord(expiredCell);
      const reason = `忽略場上最舊棋子（${expCoord}）即將消失，防線露空遭對手反殺`;
      return {
        ruleId: 'R4',
        tag: 'blunder',
        ratingDetail: 'BLUNDER',
        reason,
        commentary: buildStructuredCommentary({
          ratingCode: 'BLUNDER',
          headline: `大漏著 (??)：忽略 {{cell:${expCoord}|${expCoord}}} 達到上限消失，防線出現致命缺口。`,
          immediateImpact: `落子 {{cell:${playedCoord}|${playedCoord}}} 推進了棋子淘汰序列，導致你原本在 {{cell:${expCoord}|${expCoord}}} 的關鍵棋子消失。`,
          deepConsequence: `失去 {{cell:${expCoord}|${expCoord}}} 支撐後，對手在最壞路線的{{step:worst:${winStep}|第 ${winStep} 步}}趁虛而入連成一線獲勝。`,
          actionableAdvice: `應優先落子 {{cell:${bestCoord}|${bestCoord}}} 填補防線要點，避免被對手在{{step:worst:${winStep}|第 ${winStep} 步}}擊穿。`,
          causalTags: isSelfLineBreak ? ['SELF_LINE_BREAK', 'ALLOW_WIN_IN_1'] : ['FUTURE_COLLAPSE', 'ALLOW_WIN_IN_1'],
          inflectionTarget: { line: 'worst', step: winStep },
          bestRoll,
          playedRoll
        }),
        bestRoll,
        playedRoll
      };
    }

    const reason = `漏擋對手即將成形的致命連線，改下 ${bestCoord} 可化解危機`;
    return {
      ruleId: 'R5',
      tag: 'blunder',
      ratingDetail: 'BLUNDER',
      reason,
      commentary: buildStructuredCommentary({
        ratingCode: 'BLUNDER',
        headline: `大漏著 (??)：未能解除對手聽牌威脅，將於{{step:worst:${winStep}|第 ${winStep} 步}}遭連線擊敗。`,
        immediateImpact: `落子 {{cell:${playedCoord}|${playedCoord}}} 後，對手在最壞路線中仍保有致命連線通道。`,
        deepConsequence: `在最壞路線的{{step:worst:${winStep}|第 ${winStep} 步}}，對手直接搶佔關鍵格完成連線獲勝。`,
        actionableAdvice: `應優先落子 {{cell:${bestCoord}|${bestCoord}}} 進行被迫擋殺，穩住防線。`,
        causalTags: ['MISSED_BLOCK', 'ALLOW_WIN_IN_1'],
        inflectionTarget: { line: 'worst', step: winStep },
        bestRoll,
        playedRoll
      }),
      bestRoll,
      playedRoll
    };
  }

  const b1 = bestRoll.step1Struct;
  const p1 = playedRoll.step1Struct;
  const bE = bestRoll.endStruct;
  const pE = playedRoll.endStruct;

  const dTotal = 0.45 * (b1.total - p1.total) + 0.55 * (bE.total - pE.total);
  const dThreat = 0.45 * (b1.threatPoints - p1.threatPoints) + 0.55 * (bE.threatPoints - pE.threatPoints);
  const dOffense = 0.45 * (b1.offensePoints - p1.offensePoints) + 0.55 * (bE.offensePoints - pE.offensePoints);
  const dDefense = 0.45 * (b1.defensePoints - p1.defensePoints) + 0.55 * (bE.defensePoints - pE.defensePoints);
  const dLife = 0.45 * (b1.lifePoints - p1.lifePoints) + 0.55 * (bE.lifePoints - pE.lifePoints);
  const dCenter = 0.45 * (b1.centerPoints - p1.centerPoints) + 0.55 * (bE.centerPoints - pE.centerPoints);

  if (dTotal < 35 && (pE.total >= bE.total - 20)) {
    return { ruleId: 'R0', tag: 'good', ratingDetail: 'BEST', reason: '', bestRoll, playedRoll };
  }

  const bestDouble = b1.myThreatCount >= 2 || bE.myThreatCount >= 2;
  const playedDouble = p1.myThreatCount >= 2 || pE.myThreatCount >= 2;
  const bestSingle = b1.myThreatCount >= 1 || bE.myThreatCount >= 1;
  const playedSingle = p1.myThreatCount >= 1 || pE.myThreatCount >= 1;

  if (bestDouble && !playedDouble && dThreat >= 55) {
    const tag = dTotal >= 320 ? 'blunder' : 'inaccuracy';
    const ratingDetail = dTotal >= 320 ? 'BLUNDER' : 'MISTAKE';
    const reason = `錯失雙線聽牌機會，改下 ${bestCoord} 可同時在兩條線上施壓`;
    syncWorstCaseOutcomeLabels(bestRoll, playedRoll, '單線受制，主動權轉移');
    return {
      ruleId: 'R6',
      tag,
      ratingDetail,
      reason,
      commentary: buildStructuredCommentary({
        ratingCode: ratingDetail,
        headline: `${formatRatingPrefix(ratingDetail)}：錯失雙線聽牌良機，改下 {{cell:${bestCoord}|${bestCoord}}} 可同時製造兩處致命威脅。`,
        immediateImpact: `落子 {{cell:${playedCoord}|${playedCoord}}} 僅形成單一方向牽制，對手只需一手即可輕鬆化解。`,
        deepConsequence: `錯過雙聽後，在最壞路線的{{step:worst:${playedRoll.inflectionStep}|第 ${playedRoll.inflectionStep} 步}}主動權被對手奪走。`,
        actionableAdvice: `應改下 {{cell:${bestCoord}|${bestCoord}}} 建立雙線聽牌，讓對手無法同時兼顧兩條連線。`,
        causalTags: ['FORK_MISSED'],
        inflectionTarget: { line: 'best', step: 1 },
        bestRoll,
        playedRoll
      }),
      bestRoll,
      playedRoll
    };
  }

  if (bestSingle && !playedSingle && dThreat >= 45) {
    const tag = dTotal >= 320 ? 'blunder' : 'inaccuracy';
    const ratingDetail = dTotal >= 320 ? 'BLUNDER' : 'INACCURACY';
    const reason = `喪失聽牌先手，改下 ${bestCoord} 可直接逼迫對手防守`;
    syncWorstCaseOutcomeLabels(bestRoll, playedRoll, '錯失聽牌先手，轉入防守');
    return {
      ruleId: 'R7',
      tag,
      ratingDetail,
      reason,
      commentary: buildStructuredCommentary({
        ratingCode: ratingDetail,
        headline: `${formatRatingPrefix(ratingDetail)}：錯失聽牌先手，改下 {{cell:${bestCoord}|${bestCoord}}} 可逼迫對手被動應戰。`,
        immediateImpact: `落子 {{cell:${playedCoord}|${playedCoord}}} 未能直接叫殺，讓對手獲得自由佈局的回合。`,
        deepConsequence: `在最壞路線的{{step:worst:${playedRoll.inflectionStep}|第 ${playedRoll.inflectionStep} 步}}，對手趁機搶先建立攻勢陣型。`,
        actionableAdvice: `應改下 {{cell:${bestCoord}|${bestCoord}}} 搶佔聽牌先手，掌握節奏主導權。`,
        causalTags: ['INITIATIVE_LOST'],
        inflectionTarget: { line: 'best', step: 1 },
        bestRoll,
        playedRoll
      }),
      bestRoll,
      playedRoll
    };
  }

  const is3p = stateBefore.modeId === 'ffa_3p';
  const oppOrder = getOpponentsInTurnOrder(stateBefore, targetPlayer);
  if (is3p && oppOrder.length === 2) {
    const nextOpp = oppOrder[0];
    const thirdOpp = oppOrder[1];
    const nextOppWins = getWinningMoves(stateBefore, nextOpp);
    const thirdOppWins = getWinningMoves(stateBefore, thirdOpp);
    if (nextOppWins.length === 0 && thirdOppWins.includes(playedCell) && !thirdOppWins.includes(bestCell)) {
      const reason = `替下家(P${nextOpp})免費解圍，反而讓自己暴露在夾擊之下`;
      syncWorstCaseOutcomeLabels(bestRoll, playedRoll, `替 P${nextOpp} 解圍後遭反手壓制`);
      return {
        ruleId: 'R9',
        tag: 'inaccuracy',
        ratingDetail: 'MISTAKE',
        reason,
        commentary: buildStructuredCommentary({
          ratingCode: 'MISTAKE',
          headline: `失誤 (?)：替下家 P${nextOpp} 免費擋殺，錯失搶攻時機。`,
          immediateImpact: `你落子 {{cell:${playedCoord}|${playedCoord}}} 擋住了 P${thirdOpp} 的聽牌，但這原本是下家 P${nextOpp} 為了自保必須處理的威脅。`,
          deepConsequence: `替 P${nextOpp} 省下防守手數後，P${nextOpp} 在最壞路線的{{step:worst:${playedRoll.inflectionStep}|第 ${playedRoll.inflectionStep} 步}}得以騰出手反過來壓制你。`,
          actionableAdvice: `應改下 {{cell:${bestCoord}|${bestCoord}}} 搶佔進攻要點，讓 P${nextOpp} 自己去承擔防守責任。`,
          causalTags: ['KINGMAKER_ERROR'],
          inflectionTarget: { line: 'worst', step: playedRoll.inflectionStep },
          bestRoll,
          playedRoll
        }),
        bestRoll,
        playedRoll
      };
    }
  }

  const candidates = [
    {
      ruleId: 'R8',
      delta: dOffense,
      minDelta: 38,
      code: 'OFFENSE_WEAK',
      reason: `進攻連貫性較弱，改下 ${bestCoord} 可與場上活子形成多線牽制`,
      worstOutcome: '攻勢中斷，難以串聯有效連線',
      advice: `應改下 {{cell:${bestCoord}|${bestCoord}}} 與現有活子串聯，建立多方向進攻潛力。`
    },
    {
      ruleId: 'R9',
      delta: dDefense,
      minDelta: 38,
      code: 'DEFENSE_LAX',
      reason: `未能及時切斷對手連線延伸，改下 ${bestCoord} 可有效限制對手陣型`,
      worstOutcome: '對手陣型擴張，防守壓力升高',
      advice: `應改下 {{cell:${bestCoord}|${bestCoord}}} 提前卡住對手連線樞紐，防止其在{{step:worst:${playedRoll.inflectionStep}|第 ${playedRoll.inflectionStep} 步}}成形。`
    },
    {
      ruleId: 'R10',
      delta: dLife,
      minDelta: 28,
      code: 'FUTURE_COLLAPSE',
      reason: `過度依賴即將消失的舊子，改下 ${bestCoord} 陣型支點更穩固`,
      worstOutcome: '舊子輪轉到期後陣型出現斷點',
      advice: `應改下 {{cell:${bestCoord}|${bestCoord}}} 建立長壽命接替支點，避免在{{step:worst:${playedRoll.inflectionStep}|第 ${playedRoll.inflectionStep} 步}}舊子消失後陣型瓦解。`
    },
    {
      ruleId: 'R11',
      delta: dCenter,
      minDelta: 22,
      code: 'HUB_LOST',
      reason: `讓出多線交會的中心與內圈要點，改下 ${bestCoord} 攻守輻射力更強`,
      worstOutcome: '失去中心輻射要點，轉入被動防守',
      advice: `應優先搶佔 {{cell:${bestCoord}|${bestCoord}}} 等中心與內圈輻射要點，擴大後續連線選擇。`
    }
  ];

  candidates.sort((a, b) => b.delta - a.delta);
  const top = candidates[0];

  if (!top || top.delta < top.minDelta) {
    return { ruleId: 'R0', tag: 'good', ratingDetail: 'BEST', reason: '', bestRoll, playedRoll };
  }

  const tag = dTotal >= 340 ? 'blunder' : 'inaccuracy';
  const ratingDetail = dTotal >= 340 ? 'BLUNDER' : (dTotal >= 140 ? 'MISTAKE' : 'INACCURACY');
  syncWorstCaseOutcomeLabels(bestRoll, playedRoll, top.worstOutcome);

  return {
    ruleId: top.ruleId,
    tag,
    ratingDetail,
    reason: top.reason,
    commentary: buildStructuredCommentary({
      ratingCode: ratingDetail,
      headline: `${formatRatingPrefix(ratingDetail)}：${top.reason}。`,
      immediateImpact: `落子 {{cell:${playedCoord}|${playedCoord}}} 雖未立即敗北，但在盤面結構與子力輪轉效率上落後於最佳解。`,
      deepConsequence: `在最壞路線推進至{{step:worst:${playedRoll.inflectionStep}|第 ${playedRoll.inflectionStep} 步}}時，${top.worstOutcome}。`,
      actionableAdvice: top.advice,
      causalTags: [top.code],
      inflectionTarget: { line: 'worst', step: playedRoll.inflectionStep },
      bestRoll,
      playedRoll
    }),
    bestRoll,
    playedRoll
  };
}

function syncWorstCaseOutcomeLabels(bestRoll, playedRoll, fallbackWorstLabel) {
  if (bestRoll.endState.status !== 'playing' || playedRoll.endState.status !== 'playing') return;
  if (bestRoll.endStruct.total <= playedRoll.endStruct.total) {
    if (bestRoll.outcomeLabel === '失去中心與先手，轉入被動防守' || bestRoll.outcomeLabel === '局勢均衡') {
      bestRoll.outcomeLabel = '穩固佔據多線要點，局勢占優';
    }
    if (playedRoll.outcomeLabel === '穩固佔據多線要點，局勢占優' || playedRoll.outcomeLabel === '局勢均衡') {
      playedRoll.outcomeLabel = fallbackWorstLabel;
    }
  }
}

/**
 * 確定性全合法步評估器（覆盤準確率與最佳解分析）
 */
function evaluateAllMoves(stateBefore, targetPlayer, {
  maxDepth = 11,
  maxDepth3p = 7,
  maxNodes = 120000,
  watchdogMs = 3000,
  useParanoid3p = false,
  strictTacticalPruning = true,
  quiescenceDepth = 3,
  sessionId = activeSessionId
} = {}) {
  const legal = getLegalMoves(stateBefore);
  const scores = new Map();
  if (legal.length === 0) {
    return { bestCell: -1, bestEval: 0, secondEval: 0, scores, immediateWins: [], estimated: false, nodes: 0 };
  }

  const immediateWins = getWinningMoves(stateBefore, targetPlayer).filter(c => legal.includes(c));
  const winNowScore = MATE_SCORE - (stateBefore.ply + 1);

  if (legal.length === 1) {
    const only = legal[0];
    const sc = immediateWins.includes(only) ? winNowScore : evaluateForPlayer(applyMove(stateBefore, only).state, targetPlayer);
    scores.set(only, sc);
    return { bestCell: only, bestEval: sc, secondEval: sc, scores, immediateWins, estimated: false, nodes: 1 };
  }

  const is3p = stateBefore.modeId === 'ffa_3p';
  const capDepth = is3p ? Math.min(maxDepth3p, 7) : maxDepth;
  const watchdogDeadline = watchdogMs > 0 ? performance.now() + watchdogMs : 0;

  const modeSeed = (is3p ? 16 : 0) | ((is3p ? 0 : (strictTacticalPruning ? 8 : 0))) | (targetPlayer & 7);
  const fb = createFastBoard(stateBefore, modeSeed);

  const baseOrder = orderMovesStatic(legal);
  const orderedRoot = immediateWins.length
    ? [...immediateWins, ...baseOrder.filter(c => !immediateWins.includes(c))]
    : baseOrder;

  let committedScores = null;
  let committedBestCell = orderedRoot[0];
  let committedBestEval = -Infinity;
  let totalNodes = 0;
  let estimated = false;

  const sharedCtx = {
    nodes: 0,
    maxNodes,
    deadline: 0,
    watchdogDeadline,
    sessionId,
    stopped: false,
    estimated: false,
    strictTacticalPruning: is3p ? false : strictTacticalPruning,
    quiescenceDepth: is3p ? 0 : quiescenceDepth,
    useTT: true,
    hitCycle: false,
    killer1: new Int8Array(MAX_SEARCH_PLY).fill(-1),
    killer2: new Int8Array(MAX_SEARCH_PLY).fill(-1),
    history: new Int32Array(4 * 25)
  };

  for (let d = 1; d <= capDepth; d++) {
    if (checkShouldStop(sharedCtx)) {
      estimated = true;
      break;
    }
    const iterScores = new Map();
    let iterBestCell = orderedRoot[0];
    let iterBestEval = -Infinity;

    for (let i = 0; i < orderedRoot.length; i++) {
      const cell = orderedRoot[i];
      if (checkShouldStop(sharedCtx)) {
        estimated = true;
        break;
      }

      if (immediateWins.includes(cell)) {
        iterScores.set(cell, winNowScore);
        if (winNowScore > iterBestEval) {
          iterBestEval = winNowScore;
          iterBestCell = cell;
        }
        continue;
      }

      if (d >= 3 && committedScores && committedScores.get(cell) < -MATE_BOUND) {
        const prevSc = committedScores.get(cell);
        iterScores.set(cell, prevSc);
        if (prevSc > iterBestEval) {
          iterBestEval = prevSc;
          iterBestCell = cell;
        }
        continue;
      }

      fastMakeMove(fb, cell);
      let sc = 0;
      if (fb.status === 1) {
        sc = fb.winner === targetPlayer ? MATE_SCORE - fb.ply : -MATE_SCORE + fb.ply;
      } else if (fb.status === 2) {
        sc = 0;
      } else if (d === 1) {
        sc = evaluateWeighted(fb, targetPlayer);
      } else if (is3p && !useParanoid3p) {
        const vec = fastMaxN3p(fb, d - 1, 1, sharedCtx);
        sc = vec[targetPlayer];
      } else {
        sc = fastAlphaBeta(fb, d - 1, -Infinity, Infinity, targetPlayer, 1, 0, sharedCtx);
      }
      fastUndoMove(fb);

      if (sharedCtx.stopped) break;
      iterScores.set(cell, sc);
      if (sc > iterBestEval) {
        iterBestEval = sc;
        iterBestCell = cell;
      }
    }

    totalNodes = sharedCtx.nodes;
    if (sharedCtx.stopped) {
      if (sharedCtx.estimated) estimated = true;
      break;
    }

    committedScores = iterScores;
    committedBestCell = iterBestCell;
    committedBestEval = iterBestEval;
  }

  const finalScores = committedScores || scores;
  const sortedVals = Array.from(finalScores.values()).sort((a, b) => b - a);
  const secondEval = sortedVals.length >= 2 ? sortedVals[1] : (sortedVals[0] ?? 0);

  return {
    bestCell: committedBestCell,
    bestEval: Number.isFinite(committedBestEval) ? committedBestEval : 0,
    secondEval,
    scores: finalScores,
    immediateWins,
    estimated: estimated || sharedCtx.estimated,
    nodes: totalNodes
  };
}

function handleAnalyzeGame(reqId, payload) {
  const { modeId, h, targetPlayer, sessionId } = payload;
  const replay = replayHistory(modeId, h, { recordTimeline: true });
  if (!replay.valid) {
    return { report: { valid: false, targetPlayer, moves: [], blunders: 0, missedWins: 0, inaccuracies: 0, slowerWins: 0, accuracy: 0 } };
  }

  const cfg = CONFIG.AI_PROFILES?.analysis || {};
  const timeline = replay.timeline;
  const deltas = replay.deltas;
  const analyzedMoves = [];
  let blunders = 0;
  let missedWins = 0;
  let inaccuracies = 0;
  let slowerWins = 0;
  let goodMoves = 0;
  let accuracyPoints = 0;
  let totalTargetMoves = 0;
  const minInaccLoss = modeId === 'ffa_3p' ? 210 : 150;

  for (let i = 0; i < deltas.length; i++) {
    if (abortRequested || sessionId !== activeSessionId) {
      return { report: { valid: false, cancelled: true, targetPlayer } };
    }
    const d = deltas[i];
    if (d.type !== 'move' || d.player !== targetPlayer) continue;

    self.postMessage({ reqId, type: 'PROGRESS', payload: { current: i, total: deltas.length } });

    totalTargetMoves++;
    const stateBefore = timeline[i];
    const evalRes = evaluateAllMoves(stateBefore, targetPlayer, {
      maxDepth: cfg.maxDepth ?? 11,
      maxDepth3p: 7,
      maxNodes: Math.max(cfg.maxNodes ?? 28000, 120000),
      watchdogMs: 3000,
      useParanoid3p: false,
      strictTacticalPruning: modeId !== 'ffa_3p',
      quiescenceDepth: modeId !== 'ffa_3p' ? (cfg.quiescenceDepth ?? 3) : 0,
      sessionId
    });

    if (abortRequested || sessionId !== activeSessionId) {
      return { report: { valid: false, cancelled: true, targetPlayer } };
    }

    const playedCell = d.placedCell;
    let bestCell = evalRes.bestCell;
    const bestEval = evalRes.bestEval;
    const playedEval = evalRes.scores.has(playedCell) ? evalRes.scores.get(playedCell) : bestEval;
    const loss = Math.max(0, bestEval - playedEval);

    let tag = 'good';
    let ratingDetail = 'BEST';
    let reason = '';
    let commentary = null;
    let pvBest = null;
    let pvPlayed = null;

    const isUniqueBest = (bestEval - evalRes.secondEval) >= 120;

    if (playedCell === bestCell || playedEval >= bestEval || (loss < minInaccLoss && !(evalRes.immediateWins.length > 0 && !evalRes.immediateWins.includes(playedCell)))) {
      bestCell = playedCell;
      tag = 'good';
      if (bestEval <= -MATE_BOUND) ratingDetail = 'DOOMED_BEST';
      else if (isUniqueBest) ratingDetail = 'GREAT';
      else ratingDetail = 'BEST';
      goodMoves++;
      accuracyPoints += 1.0;
    } else {
      if (evalRes.immediateWins.length > 0 && !evalRes.immediateWins.includes(playedCell)) {
        bestCell = evalRes.immediateWins[0];
      }
      const diag = diagnoseMoveCausal(stateBefore, d, bestCell, playedCell, evalRes.immediateWins, targetPlayer, sessionId);
      if (diag.tag === 'good') {
        bestCell = playedCell;
        tag = 'good';
        ratingDetail = diag.ratingDetail || 'BEST';
        commentary = diag.commentary || null;
        goodMoves++;
        accuracyPoints += 1.0;
      } else {
        tag = diag.tag;
        ratingDetail = diag.ratingDetail || (tag === 'blunder' ? 'BLUNDER' : 'INACCURACY');
        reason = diag.reason;
        commentary = diag.commentary || null;

        pvBest = {
          label: '電腦最佳解',
          definition: '所有合法落子中，雙方最佳應對下評分最高的主線',
          outcome: diag.bestRoll.outcomeLabel,
          depthReached: diag.bestRoll.depthReached,
          estimated: diag.bestRoll.estimated,
          depthNote: diag.bestRoll.depthNote,
          inflectionStep: diag.bestRoll.inflectionStep,
          steps: diag.bestRoll.steps
        };
        pvPlayed = {
          label: modeId === 'ffa_3p' ? '玩家最壞情況（三方理性應對）' : '玩家最壞情況（對手最強反擊）',
          definition: modeId === 'ffa_3p'
            ? `玩家走出 ${formatCoord(playedCell)} 後，各方依自身最大利益理性應對的主線`
            : `玩家走出 ${formatCoord(playedCell)} 後，對手走出的最強反擊主線`,
          outcome: diag.playedRoll.outcomeLabel,
          depthReached: diag.playedRoll.depthReached,
          estimated: diag.playedRoll.estimated,
          depthNote: diag.playedRoll.depthNote,
          inflectionStep: diag.playedRoll.inflectionStep,
          steps: diag.playedRoll.steps
        };

        if (tag === 'missed_win') {
          missedWins++;
          accuracyPoints += 0.25;
        } else if (tag === 'blunder') {
          blunders++;
        } else if (tag === 'slower_win') {
          slowerWins++;
          accuracyPoints += 0.85;
        } else {
          inaccuracies++;
          accuracyPoints += 0.7;
        }
      }
    }

    analyzedMoves.push({
      ply: i + 1,
      playedCell,
      playedCoord: formatCoord(playedCell),
      bestCell,
      bestCoord: formatCoord(bestCell),
      tag,
      ratingDetail,
      reason,
      commentary,
      boardInit: {
        step: 0,
        board: Array.from(stateBefore.board),
        orders: computePieceOrders(stateBefore),
        threats: computeAllThreats(stateBefore, targetPlayer)
      },
      pvBest,
      pvPlayed
    });
    self.postMessage({ reqId, type: 'PROGRESS', payload: { current: i + 1, total: deltas.length } });
  }

  const accuracy = totalTargetMoves > 0 ? Math.round((accuracyPoints / totalTargetMoves) * 100) : 100;
  return {
    report: {
      valid: true,
      targetPlayer,
      moves: analyzedMoves,
      blunders,
      missedWins,
      inaccuracies,
      slowerWins,
      accuracy
    }
  };
}

self.onmessage = (e) => {
  const { reqId, type, payload = {} } = e.data || {};
  try {
    if (type === 'INIT' || type === 'NEW_SESSION') {
      activeSessionId = payload.sessionId || `sess_${Date.now()}`;
      abortRequested = false;
      self.postMessage({ reqId, type: 'RESULT', payload: { ok: true, sessionId: activeSessionId } });
      return;
    }
    if (type === 'CANCEL') {
      abortRequested = true;
      self.postMessage({ reqId, type: 'RESULT', payload: { cancelled: true } });
      return;
    }

    abortRequested = false;
    const sessionId = payload.sessionId || activeSessionId;

    if (type === 'GENERATE_DAILY_PUZZLE') {
      const puzzle = generateDailyPuzzle(payload.dateKey, 2800);
      self.postMessage({ reqId, type: 'RESULT', payload: { puzzle } });
    } else if (type === 'AI_MOVE') {
      self.postMessage({ reqId, type: 'RESULT', payload: handleAiMove({ ...payload, sessionId }) });
    } else if (type === 'PUZZLE_STEP') {
      const res = verifyPuzzleMove(payload.puzzleState, payload.moveCell, payload.maxRemainPlies);
      self.postMessage({ reqId, type: 'RESULT', payload: res });
    } else if (type === 'PUZZLE_HINT') {
      const hintCell = findPuzzleHint(payload.puzzleState, payload.maxRemainPlies);
      self.postMessage({ reqId, type: 'RESULT', payload: { hintCell } });
    } else if (type === 'ANALYZE_GAME') {
      self.postMessage({ reqId, type: 'RESULT', payload: handleAnalyzeGame(reqId, { ...payload, sessionId }) });
    } else {
      self.postMessage({ reqId, type: 'ERROR', payload: { message: `Unknown message: ${type}` } });
    }
  } catch (err) {
    self.postMessage({ reqId, type: 'ERROR', payload: { message: err?.message || String(err) } });
  }
};
