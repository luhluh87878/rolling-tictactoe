/**
 * 部件五：非阻塞式極小化極大 / 偏執 Alpha-Beta AI 與大師級覆盤推演 Worker (js/worker.js)
 * 版本：v5.4.0
 * - 修復 Lv6 在三人混戰（ffa_3p）因偏執假設並列最低分而亂下的致命問題
 * - 三人局 Lv6 改用「安全濾網 + 順位移轉博弈（不替下家免費擋下下家）+ MaxN 三方求勝深搜」
 * - 保留雙人局 11 半手確定性 Alpha-Beta 與覆盤一致性防呆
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

/* ---------- 預先生成 5x5 全線段表（雙人 28 條 4 子線 / 三人 48 條 3 子線） ---------- */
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

const CENTER_BONUS = [
  0, 1, 2, 1, 0,
  1, 3, 4, 3, 1,
  2, 4, 6, 4, 2,
  1, 3, 4, 3, 1,
  0, 1, 2, 1, 0
];

const MOVE_RANK_MAP = (() => {
  const map = new Uint8Array(25);
  for (let i = 0; i < CENTER_ORDER.length; i++) map[CENTER_ORDER[i]] = i;
  return map;
})();

/* ---------- 輪轉順序感知 Zobrist 置換表 ---------- */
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
  return { pieceLo, pieceHi, turnLo, turnHi, expLo, expHi };
})();

function computeZobristHash(state) {
  let lo = ZOBRIST.turnLo[state.turn] || 0;
  let hi = ZOBRIST.turnHi[state.turn] || 0;
  const expIdx = (typeof state.lastExpiredCell === 'number' && state.lastExpiredCell >= 0)
    ? state.lastExpiredCell + 1
    : 0;
  lo ^= ZOBRIST.expLo[expIdx];
  hi ^= ZOBRIST.expHi[expIdx];

  const queues = state.queues || [];
  for (let p = 1; p < queues.length; p++) {
    if (!state.alive?.[p]) continue;
    const q = queues[p] || [];
    for (let idx = 0; idx < q.length; idx++) {
      const offset = ((p * 25 + q[idx]) * 4) + idx;
      lo ^= ZOBRIST.pieceLo[offset];
      hi ^= ZOBRIST.pieceHi[offset];
    }
  }
  return `${lo.toString(36)}_${hi.toString(36)}`;
}

const TT_MAX_SIZE = 48000;
const transTable = new Map();

function ttGet(key) {
  return transTable.get(key);
}

function ttSet(key, entry) {
  if (transTable.size >= TT_MAX_SIZE) {
    const firstKey = transTable.keys().next().value;
    transTable.delete(firstKey);
  }
  transTable.set(key, entry);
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

/**
 * 強制擋殺分析器（只針對下一位行動方）
 */
function analyzeTacticalResponses(state, actor, legal = getLegalMoves(state), ctx = null) {
  const winMoves = getWinningMoves(state, actor).filter(c => legal.includes(c));
  const oppOrder = getOpponentsInTurnOrder(state, actor);
  const nextOpp = oppOrder[0] || 0;
  const oppImmediateWins = nextOpp
    ? getWinningMoves(state, nextOpp).filter(c => legal.includes(c))
    : [];

  if (winMoves.length > 0 || oppImmediateWins.length === 0) {
    return {
      winMoves,
      oppImmediateWins,
      safeMoves: winMoves.length > 0 ? winMoves : legal,
      directBlocks: [],
      unstoppableThreat: false
    };
  }

  const safeMoves = [];
  const directBlocks = [];

  for (const cell of legal) {
    if (ctx) ctx.nodes++;
    const res = applyMove(state, cell);
    if (!res.valid) continue;
    if (res.state.status !== 'playing') {
      safeMoves.push(cell);
      continue;
    }
    if (res.state.turn !== nextOpp) {
      safeMoves.push(cell);
      continue;
    }
    const nextLegal = getLegalMoves(res.state);
    const lethalNext = getWinningMoves(res.state, nextOpp).filter(c => nextLegal.includes(c));
    if (lethalNext.length === 0) {
      safeMoves.push(cell);
      if (oppImmediateWins.includes(cell)) directBlocks.push(cell);
    }
  }

  return {
    winMoves,
    oppImmediateWins,
    safeMoves,
    directBlocks,
    unstoppableThreat: safeMoves.length === 0 && legal.length > 0
  };
}

/* ==========================================================================
 * 正交五維計分拆解（針對三人混戰強化順位移轉與雙線聽牌權重）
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
      // 三人局雙線聽牌幾乎等同必勝（下家與下下家很難同時補兩洞）
      threatPoints += myWinMoves.length >= 2 ? 420 : 185;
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
        // 下家聽牌極度危險；下下家聽牌則可借下家之手去擋，懲罰大幅減輕
        const isImmediateNext = idx === 0;
        if (isImmediateNext) {
          threatPoints -= oppWins.length >= 2 ? 480 : 290;
        } else {
          threatPoints -= oppWins.length >= 2 ? 210 : 85;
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
  if (state.status === 'won') {
    return state.winner === targetPlayer ? MATE_SCORE - state.ply : -MATE_SCORE + state.ply;
  }
  if (state.status === 'draw') return 0;
  return analyzeBoardStructure(state, targetPlayer).total;
}

function orderMoves(moves, ttBestMove = -1) {
  return moves.slice().sort((a, b) => {
    if (a === ttBestMove) return -1;
    if (b === ttBestMove) return 1;
    return MOVE_RANK_MAP[a] - MOVE_RANK_MAP[b];
  });
}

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
  if (ctx.watchdogDeadline > 0 && performance.now() >= ctx.watchdogDeadline) {
    ctx.stopped = true;
    ctx.estimated = true;
    return true;
  }
  return false;
}

/* ==========================================================================
 * 終端平靜延伸（Quiescence Extension）
 * ========================================================================== */
function quiescenceSearch(state, qDepth, alpha, beta, rootPlayer, ctx) {
  ctx.nodes++;
  if ((ctx.nodes & 63) === 0 && checkShouldStop(ctx)) {
    return evaluateForPlayer(state, rootPlayer);
  }

  if (state.status !== 'playing' || qDepth <= 0) {
    return evaluateForPlayer(state, rootPlayer);
  }

  const legal = getLegalMoves(state);
  if (legal.length === 0) return 0;

  const actor = state.turn;
  const isMax = actor === rootPlayer;
  const tactics = analyzeTacticalResponses(state, actor, legal, ctx);

  if (tactics.winMoves.length > 0) {
    return isMax ? MATE_SCORE - (state.ply + 1) : -MATE_SCORE + (state.ply + 1);
  }

  if (tactics.oppImmediateWins.length === 0) {
    return evaluateForPlayer(state, rootPlayer);
  }

  if (tactics.unstoppableThreat || tactics.safeMoves.length === 0) {
    return isMax ? -MATE_SCORE + (state.ply + 2) : MATE_SCORE - (state.ply + 2);
  }

  const ordered = orderMoves(tactics.safeMoves);

  let bestScore = isMax ? -Infinity : Infinity;
  for (const cell of ordered) {
    const res = applyMove(state, cell);
    if (!res.valid) continue;
    const sc = quiescenceSearch(res.state, qDepth - 1, alpha, beta, rootPlayer, ctx);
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

  return Number.isFinite(bestScore) ? bestScore : evaluateForPlayer(state, rootPlayer);
}

/* ==========================================================================
 * 確定性 Alpha-Beta 搜尋（循環不寫入置換表）
 * ========================================================================== */
function alphabeta(state, depth, alpha, beta, rootPlayer, ctx) {
  ctx.nodes++;
  if ((ctx.nodes & 63) === 0 && checkShouldStop(ctx)) {
    return evaluateForPlayer(state, rootPlayer);
  }

  if (state.status !== 'playing') {
    return evaluateForPlayer(state, rootPlayer);
  }

  if (depth <= 0) {
    if (ctx.quiescenceDepth > 0) {
      return quiescenceSearch(state, ctx.quiescenceDepth, alpha, beta, rootPlayer, ctx);
    }
    return evaluateForPlayer(state, rootPlayer);
  }

  const legal = getLegalMoves(state);
  if (legal.length === 0) return 0;

  const stateHash = computeZobristHash(state);
  if (ctx.pathHashes && ctx.pathHashes.has(stateHash)) {
    ctx.hitCycle = true;
    return 0;
  }

  const actor = state.turn;
  const isMax = actor === rootPlayer;

  let searchMoves = legal;
  if (ctx.strictTacticalPruning) {
    const tactics = analyzeTacticalResponses(state, actor, legal, ctx);
    if (tactics.winMoves.length > 0) {
      return isMax ? MATE_SCORE - (state.ply + 1) : -MATE_SCORE + (state.ply + 1);
    }
    if (tactics.oppImmediateWins.length > 0) {
      if (tactics.unstoppableThreat) {
        return isMax ? -MATE_SCORE + (state.ply + 2) : MATE_SCORE - (state.ply + 2);
      }
      searchMoves = tactics.safeMoves;
    }
  } else {
    const winNow = getWinningMoves(state, actor).filter(c => legal.includes(c));
    if (winNow.length > 0) {
      return isMax ? MATE_SCORE - (state.ply + 1) : -MATE_SCORE + (state.ply + 1);
    }
  }

  const alphaOrig = alpha;
  const modeTag = ctx.strictTacticalPruning ? 'S' : 'N';
  const modeIdTag = state.modeId || 'default';
  const ttKey = `${modeIdTag}_${modeTag}_${rootPlayer}_${stateHash}`;
  const cached = ttGet(ttKey);
  let ttMove = -1;
  if (cached) {
    ttMove = cached.bestMove;
    if (cached.depth >= depth) {
      if (cached.flag === 0) return cached.score;
      if (cached.flag === -1 && cached.score > alpha) alpha = cached.score;
      else if (cached.flag === 1 && cached.score < beta) beta = cached.score;
      if (alpha >= beta) return cached.score;
    }
  }

  const ordered = orderMoves(searchMoves, ttMove);
  let bestScore = isMax ? -Infinity : Infinity;
  let bestMove = ordered[0];
  let childHadCycle = false;

  if (ctx.pathHashes) ctx.pathHashes.add(stateHash);

  for (const cell of ordered) {
    const res = applyMove(state, cell);
    if (!res.valid) continue;
    const childCtx = { ...ctx, hitCycle: false };
    const childScore = alphabeta(res.state, depth - 1, alpha, beta, rootPlayer, childCtx);
    ctx.nodes = childCtx.nodes;
    ctx.stopped = childCtx.stopped;
    ctx.estimated = childCtx.estimated;
    if (childCtx.hitCycle) childHadCycle = true;
    if (ctx.stopped) break;

    if (isMax) {
      if (childScore > bestScore) {
        bestScore = childScore;
        bestMove = cell;
      }
      if (bestScore > alpha) alpha = bestScore;
    } else {
      if (childScore < bestScore) {
        bestScore = childScore;
        bestMove = cell;
      }
      if (bestScore < beta) beta = bestScore;
    }
    if (alpha >= beta) break;
  }

  if (ctx.pathHashes) ctx.pathHashes.delete(stateHash);

  const finalScore = Number.isFinite(bestScore) ? bestScore : evaluateForPlayer(state, rootPlayer);
  if (!ctx.stopped && !childHadCycle) {
    const flag = finalScore <= alphaOrig ? 1 : (finalScore >= beta ? -1 : 0);
    ttSet(ttKey, { depth, score: finalScore, flag, bestMove });
  }
  return finalScore;
}

/* ==========================================================================
 * 三人混戰專用 MaxN 多方求勝搜尋（每位玩家最大化自身利益，絕不偏執自殺）
 * ========================================================================== */
function maxn3p(state, depth, ctx) {
  ctx.nodes++;
  if ((ctx.nodes & 63) === 0 && checkShouldStop(ctx)) {
    return [0, evaluateForPlayer(state, 1), evaluateForPlayer(state, 2), evaluateForPlayer(state, 3)];
  }

  if (state.status !== 'playing' || depth <= 0) {
    return [0, evaluateForPlayer(state, 1), evaluateForPlayer(state, 2), evaluateForPlayer(state, 3)];
  }

  const legal = getLegalMoves(state);
  if (legal.length === 0) return [0, 0, 0, 0];

  const actor = state.turn;
  const tactics = analyzeTacticalResponses(state, actor, legal, ctx);

  // 1. 自己能直接連 3 勝
  if (tactics.winMoves.length > 0) {
    const winPly = state.ply + 1;
    const vec = [0, -MATE_SCORE + winPly, -MATE_SCORE + winPly, -MATE_SCORE + winPly];
    vec[actor] = MATE_SCORE - winPly;
    return vec;
  }

  // 2. 若下家有即時聽牌，只搜尋能擋住下家的安全步（剪掉所有送頭分支，深度穿透力提升 5 倍）
  let searchMoves = legal;
  if (tactics.oppImmediateWins.length > 0 && !tactics.unstoppableThreat) {
    searchMoves = tactics.safeMoves;
  }

  const ordered = orderMoves(searchMoves);
  let bestVec = null;

  for (const cell of ordered) {
    const res = applyMove(state, cell);
    if (!res.valid) continue;
    const vec = maxn3p(res.state, depth - 1, ctx);
    if (ctx.stopped) break;

    if (!bestVec || vec[actor] > bestVec[actor]) {
      bestVec = vec;
    }
    if (bestVec[actor] > MATE_BOUND) break;
  }

  return bestVec || [0, evaluateForPlayer(state, 1), evaluateForPlayer(state, 2), evaluateForPlayer(state, 3)];
}

/**
 * 統一搜尋入口
 */
function searchBestMove(state, {
  maxDepth = 5,
  maxDepth3p = 4,
  timeBudgetMs = 400,
  maxNodes = 0,
  watchdogMs = 8000,
  useParanoid3p = false,
  strictTacticalPruning = false,
  quiescenceDepth = 0,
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
  const useNodeBudget = maxNodes > 0;
  const deadline = (!useNodeBudget && timeBudgetMs > 0) ? performance.now() + timeBudgetMs : 0;
  const watchdogDeadline = watchdogMs > 0 ? performance.now() + watchdogMs : 0;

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
    pathHashes: new Set(),
    hitCycle: false
  };

  const is3p = state.modeId === 'ffa_3p';
  const useAlphaBeta = !is3p || useParanoid3p;
  const capDepth = is3p ? maxDepth3p : maxDepth;

  let rootMoves = legal;
  if (strictTacticalPruning || is3p) {
    const tactics = analyzeTacticalResponses(state, rootPlayer, legal, ctx);
    if (tactics.winMoves.length > 0) {
      return {
        bestMove: tactics.winMoves[0],
        score: MATE_SCORE - (state.ply + 1),
        mateInPlies: 1,
        depthReached: 1,
        nodes: ctx.nodes,
        estimated: false
      };
    }
    if (tactics.oppImmediateWins.length > 0 && !tactics.unstoppableThreat) {
      rootMoves = tactics.safeMoves;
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

  let bestMove = rootMoves[0];
  let bestScore = -Infinity;
  let depthReached = 0;

  for (let d = 1; d <= capDepth; d++) {
    if (useNodeBudget && ctx.nodes >= maxNodes) {
      ctx.estimated = true;
      break;
    }
    let iterBestMove = bestMove;
    let iterBestScore = -Infinity;
    const winNow = getWinningMoves(state, rootPlayer).filter(c => rootMoves.includes(c));
    const baseOrder = orderMoves(rootMoves, bestMove);
    const ordered = winNow.length
      ? [...winNow, ...baseOrder.filter(c => !winNow.includes(c))]
      : baseOrder;

    for (const cell of ordered) {
      if (useNodeBudget && ctx.nodes >= maxNodes) {
        ctx.stopped = true;
        ctx.estimated = true;
        break;
      }
      const res = applyMove(state, cell);
      if (!res.valid) continue;
      let sc = 0;
      if (useAlphaBeta) {
        sc = alphabeta(res.state, d - 1, -Infinity, Infinity, rootPlayer, ctx);
      } else {
        const vec = maxn3p(res.state, d - 1, ctx);
        sc = vec[rootPlayer];
      }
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
 * 三人混戰 Lv6 宗師專屬決策器：
 * 1. 一步必勝直接下
 * 2. 下家有聽牌必須擋；下家無聽牌但下下家聽牌時，優先讓下家去擋，自己趁機搶攻
 * 3. 安全濾網排除所有會讓下家一步連 3 勝的自殺步
 * 4. 採用 MaxN 三方各自求勝搜尋（maxDepth3p: 7, maxNodes: 24000），杜絕偏執並列最低分亂下
 */
function solve3pGrandmaster(state, profile, sessionId) {
  const myPlayer = state.turn;
  const legal = getLegalMoves(state);
  if (legal.length === 0) return { bestMove: -1, evalScore: 0, mateInPlies: null };

  const myWinMoves = getWinningMoves(state, myPlayer).filter(c => legal.includes(c));
  if (myWinMoves.length > 0) {
    return { bestMove: myWinMoves[0], evalScore: MATE_SCORE - (state.ply + 1), mateInPlies: 1 };
  }

  const oppOrder = getOpponentsInTurnOrder(state, myPlayer);
  const nextOpp = oppOrder[0] || 0;
  const thirdOpp = oppOrder[1] || 0;

  const tactics = analyzeTacticalResponses(state, myPlayer, legal);
  // 下家有即時聽牌且我方有辦法擋
  let candidateMoves = legal;
  if (tactics.oppImmediateWins.length > 0 && !tactics.unstoppableThreat) {
    candidateMoves = tactics.safeMoves;
    if (candidateMoves.length === 1) {
      const only = candidateMoves[0];
      const sim = applyMove(state, only);
      return {
        bestMove: only,
        evalScore: sim.valid ? evaluateForPlayer(sim.state, myPlayer) : 0,
        mateInPlies: null
      };
    }
  } else if (thirdOpp) {
    // 下家沒有聽牌，檢查下下家是否有聽牌：若下家能幫擋，我方保留進攻權；若下家完全無力阻擋（例如雙聽），我方才出手協防
    const thirdWins = getWinningMoves(state, thirdOpp).filter(c => legal.includes(c));
    if (thirdWins.length >= 2) {
      // 下下家雙聽，下家一手擋不完，我方必須先幫忙拔掉其中一顆牙
      candidateMoves = thirdWins;
    } else if (thirdWins.length === 1) {
      // 過濾掉「走完後會讓下家也無力擋下下家」的步法，其餘讓下家去當苦力
      const smartMoves = legal.filter((c) => {
        if (thirdWins.includes(c)) return false; // 不替下家免費打工
        const sim = applyMove(state, c);
        if (!sim.valid || sim.state.status !== 'playing') return true;
        const nextLegal = getLegalMoves(sim.state);
        // 確認下家自己不能一步贏，且下家還有格位能擋下下家
        const nextOppCanWin = nextOpp && getWinningMoves(sim.state, nextOpp).some(m => nextLegal.includes(m));
        const remThirdWins = getWinningMoves(sim.state, thirdOpp).filter(m => nextLegal.includes(m));
        return !nextOppCanWin && remThirdWins.length <= 1;
      });
      if (smartMoves.length > 0) {
        candidateMoves = smartMoves;
      }
    }
  }

  // 安全濾網：確保走完後下家不會一步連 3 勝
  const safePool = candidateMoves.filter((c) => {
    const sim = applyMove(state, c);
    if (!sim.valid) return false;
    if (sim.state.status === 'won' && sim.state.winner === myPlayer) return true;
    if (sim.state.status !== 'playing' || !nextOpp) return true;
    const nextLegal = getLegalMoves(sim.state);
    return getWinningMoves(sim.state, nextOpp).filter(m => nextLegal.includes(m)).length === 0;
  });

  const finalPool = safePool.length > 0 ? safePool : candidateMoves;

  // 若只剩一手可走，直接回傳
  if (finalPool.length === 1) {
    const only = finalPool[0];
    const sim = applyMove(state, only);
    return {
      bestMove: only,
      evalScore: sim.valid ? evaluateForPlayer(sim.state, myPlayer) : 0,
      mateInPlies: null
    };
  }

  // 若有能直接造出「雙線聽牌（Fork）」的步法，直接搶攻
  for (const c of orderMoves(finalPool)) {
    const sim = applyMove(state, c);
    if (!sim.valid || sim.state.status !== 'playing') continue;
    const nextLegal = getLegalMoves(sim.state);
    const myThreatsAfter = getWinningMoves(sim.state, myPlayer).filter(m => nextLegal.includes(m));
    if (myThreatsAfter.length >= 2) {
      return {
        bestMove: c,
        evalScore: evaluateForPlayer(sim.state, myPlayer) + 300,
        mateInPlies: null
      };
    }
  }

  // 使用 MaxN 三方各自求勝搜尋（useParanoid3p: false）在 finalPool 中選出最佳著法
  const maxNodes = profile.maxNodes ?? 24000;
  const capDepth = Math.min(profile.maxDepth3p ?? 7, 7);
  const ctx = {
    nodes: 0,
    maxNodes,
    deadline: 0,
    watchdogDeadline: performance.now() + 9000,
    sessionId,
    stopped: false,
    estimated: false,
    strictTacticalPruning: false,
    quiescenceDepth: 0,
    pathHashes: new Set(),
    hitCycle: false
  };

  let bestMove = orderMoves(finalPool)[0];
  let bestScore = -Infinity;
  let depthReached = 0;

  for (let d = 1; d <= capDepth; d++) {
    if (ctx.nodes >= maxNodes) break;
    let iterBestMove = bestMove;
    let iterBestScore = -Infinity;
    const ordered = orderMoves(finalPool, bestMove);

    for (const cell of ordered) {
      if (ctx.nodes >= maxNodes) {
        ctx.stopped = true;
        break;
      }
      const res = applyMove(state, cell);
      if (!res.valid) continue;
      let sc = 0;
      if (res.state.status === 'won') {
        sc = res.state.winner === myPlayer ? MATE_SCORE - res.state.ply : -MATE_SCORE + res.state.ply;
      } else if (res.state.status === 'draw') {
        sc = 0;
      } else {
        const vec = maxn3p(res.state, d - 1, ctx);
        sc = vec[myPlayer];
      }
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
    estimated: ctx.estimated
  };
}

function handleAiMove(payload) {
  const { state, profileKey = 'lv2', sessionId } = payload;
  const profile = CONFIG.AI_PROFILES?.[profileKey] || CONFIG.AI_PROFILES.lv2;

  const legal = getLegalMoves(state);
  if (legal.length === 0) return { bestMove: -1, evalScore: 0, mateInPlies: null };

  const myPlayer = state.turn;
  const myWinMoves = getWinningMoves(state, myPlayer).filter(c => legal.includes(c));
  if (myWinMoves.length > 0) {
    return { bestMove: myWinMoves[0], evalScore: MATE_SCORE - (state.ply + 1), mateInPlies: 1 };
  }

  // 三人混戰高階難度（Lv5 / Lv6）啟用專屬多方理性決策器，徹底解決偏執並列亂下問題
  if (state.modeId === 'ffa_3p' && (profileKey === 'lv6' || profileKey === 'lv5')) {
    return solve3pGrandmaster(state, profile, sessionId);
  }

  if (profile.strictTacticalPruning) {
    const searchRes = searchBestMove(state, {
      maxDepth: profile.maxDepth ?? 11,
      maxDepth3p: profile.maxDepth3p ?? 7,
      maxNodes: profile.maxNodes ?? 24000,
      timeBudgetMs: profile.timeBudgetMs ?? 0,
      watchdogMs: 9000,
      useParanoid3p: false,
      strictTacticalPruning: true,
      quiescenceDepth: profile.quiescenceDepth ?? 3,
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

  const orderedOpps = getOpponentsInTurnOrder(state, myPlayer);
  if (profile.mustBlockImmediate) {
    for (const opp of orderedOpps) {
      const oppWins = getWinningMoves(state, opp).filter(c => legal.includes(c));
      if (oppWins.length > 0) {
        return { bestMove: oppWins[0], evalScore: 0, mateInPlies: null };
      }
    }
  }

  const blunderRate = profile.blunderRate ?? 0;
  if (blunderRate > 0) {
    const seed = (state.ply * 1315423911 + legal.length * 2654435761) >>> 0;
    const rand = ((seed ^ (seed >>> 16)) % 1000) / 1000;
    if (rand < blunderRate) {
      return { bestMove: legal[seed % legal.length], evalScore: 0, mateInPlies: null };
    }
  }

  if (!profile.mustBlockImmediate) {
    for (const opp of orderedOpps) {
      const oppWins = getWinningMoves(state, opp).filter(c => legal.includes(c));
      if (oppWins.length > 0) {
        return { bestMove: oppWins[0], evalScore: 0, mateInPlies: null };
      }
    }
  }

  const searchRes = searchBestMove(state, {
    maxDepth: profile.maxDepth ?? 5,
    maxDepth3p: profile.maxDepth3p ?? Math.min(profile.maxDepth ?? 5, 4),
    timeBudgetMs: profile.timeBudgetMs ?? 400,
    maxNodes: profile.maxNodes ?? 0,
    watchdogMs: 8000,
    useParanoid3p: false,
    strictTacticalPruning: false,
    quiescenceDepth: profile.quiescenceDepth ?? 0,
    sessionId
  });
  return { bestMove: searchRes.bestMove, evalScore: searchRes.score, mateInPlies: searchRes.mateInPlies };
}

/* ==========================================================================
 * 客觀理性雙路線推演器（每位玩家皆以自身最大利益理性應對，與主搜尋同級）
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
    const res3p = solve3pGrandmaster(curState, { maxDepth3p: 5, maxNodes: Math.max(1800, stepNodeBudget) }, sessionId);
    if (res3p.bestMove >= 0) return res3p.bestMove;
  }

  const sr = searchBestMove(curState, {
    maxDepth: 11,
    maxDepth3p: 6,
    maxNodes: Math.max(2400, stepNodeBudget),
    timeBudgetMs: 0,
    watchdogMs: 7000,
    useParanoid3p: false,
    strictTacticalPruning: !is3p,
    quiescenceDepth: is3p ? 0 : 3,
    sessionId
  });

  return sr.bestMove >= 0 ? sr.bestMove : legal[0];
}

function rolloutVariation(stateBefore, firstCell, targetPlayer, {
  maxHalfSteps = 11,
  maxNodes = 22000,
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
  const perStepCap = Math.max(1800, Math.floor(maxNodes / Math.max(1, maxHalfSteps)));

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
    maxNodes: 22000,
    lineRole: 'best',
    sessionId
  });
  const playedRoll = rolloutVariation(stateBefore, playedCell, targetPlayer, {
    maxHalfSteps: 11,
    maxNodes: 22000,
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

  // 防呆校驗：若建議路線反而落敗、而實戰路線未落敗（或建議路線更早輸），撤銷誤判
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
 * 確定性全合法步評估器
 */
function evaluateAllMoves(stateBefore, targetPlayer, {
  maxDepth = 11,
  maxDepth3p = 7,
  maxNodes = 28000,
  watchdogMs = 10000,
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

  const baseOrder = orderMoves(legal);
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
    pathHashes: new Set(),
    hitCycle: false
  };

  for (let d = 1; d <= capDepth; d++) {
    if (maxNodes > 0 && sharedCtx.nodes >= maxNodes) {
      estimated = true;
      break;
    }
    const iterScores = new Map();
    let iterBestCell = orderedRoot[0];
    let iterBestEval = -Infinity;

    for (const cell of orderedRoot) {
      if (abortRequested || sessionId !== activeSessionId) {
        sharedCtx.stopped = true;
        break;
      }
      if (maxNodes > 0 && sharedCtx.nodes >= maxNodes) {
        sharedCtx.stopped = true;
        sharedCtx.estimated = true;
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

      const res = applyMove(stateBefore, cell);
      if (!res.valid) continue;

      let sc = 0;
      if (res.state.status === 'won') {
        sc = res.state.winner === targetPlayer ? MATE_SCORE - res.state.ply : -MATE_SCORE + res.state.ply;
      } else if (res.state.status === 'draw') {
        sc = 0;
      } else if (d === 1) {
        sc = evaluateForPlayer(res.state, targetPlayer);
      } else if (is3p && !useParanoid3p) {
        const vec = maxn3p(res.state, d - 1, sharedCtx);
        sc = vec[targetPlayer];
      } else {
        sc = alphabeta(res.state, d - 1, -Infinity, Infinity, targetPlayer, sharedCtx);
      }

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
      maxNodes: cfg.maxNodes ?? 28000,
      watchdogMs: 10000,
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
