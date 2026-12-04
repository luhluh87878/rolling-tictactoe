/**
 * 部件五：非阻塞式極小化極大 / MaxN AI 與確定性每日殘局生成 Worker (js/worker.js)
 * 版本：v3.2.6（3~7 步必勝精確迫殺求解器、動態星級 3步=1★~7步=5★、剔除2步以下題目）
 */

import { CONFIG } from './config.js';
import {
  createInitialState,
  applyMove,
  getLegalMoves,
  getWinningMoves,
  hasImmediateThreat,
  replayHistory
} from './engine.js';

const MATE_SCORE = 100000;
const TT_MAX_SIZE = 65536;
const TT_EXACT = 0;
const TT_LOWER = 1;
const TT_UPPER = 2;

const transpositionTable = new Map();
let activeSessionId = 'default';
let abortRequested = false;

const CENTER_ORDER = [
  12, 6, 7, 8, 11, 13, 16, 17, 18,
  2, 10, 14, 22, 1, 3, 5, 9, 15, 19, 21, 23,
  0, 4, 20, 24
];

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

function hashString32(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createMulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function encodeStateKey(state, rootPlayer) {
  const aliveArr = Array.isArray(state?.alive) ? state.alive : [];
  let aliveMask = 0;
  for (let p = 1; p < aliveArr.length; p++) {
    if (aliveArr[p]) aliveMask |= (1 << (p - 1));
  }
  const q = Array.isArray(state?.queues) ? state.queues : [];
  const q1 = Array.isArray(q[1]) ? q[1].join(',') : '';
  const q2 = Array.isArray(q[2]) ? q[2].join(',') : '';
  const q3 = Array.isArray(q[3]) ? q[3].join(',') : '';
  return `${rootPlayer}|${state?.modeId || ''}|${aliveMask}|${state?.turn || 1}|${q1}|${q2}|${q3}`;
}

function ttGet(key, depth) {
  const entry = transpositionTable.get(key);
  if (!entry || entry.depth < depth) return null;
  transpositionTable.delete(key);
  transpositionTable.set(key, entry);
  return entry;
}

function ttSet(key, depth, score, flag, bestMove) {
  if (transpositionTable.has(key)) {
    transpositionTable.delete(key);
  } else if (transpositionTable.size >= TT_MAX_SIZE) {
    const oldest = transpositionTable.keys().next().value;
    transpositionTable.delete(oldest);
  }
  transpositionTable.set(key, { depth, score, flag, bestMove });
}

/* ---------- 盤面靜態評估 ---------- */
function evaluateForPlayer(state, targetPlayer) {
  if (state.status === 'won') {
    return state.winner === targetPlayer ? MATE_SCORE - state.ply : -MATE_SCORE + state.ply;
  }
  if (state.status === 'draw') return 0;

  let score = 0;
  const aliveArr = Array.isArray(state.alive) ? state.alive : [];
  const queuesArr = Array.isArray(state.queues) ? state.queues : [];
  const maxP = CONFIG?.MODES?.[state.modeId]?.maxPieces || 4;

  for (let p = 1; p < aliveArr.length; p++) {
    if (!aliveArr[p]) continue;
    const isSelf = p === targetPlayer;
    const sign = isSelf ? 1 : -1;
    const q = Array.isArray(queuesArr[p]) ? queuesArr[p] : [];

    for (let idx = 0; idx < q.length; idx++) {
      const cell = q[idx];
      const ageRatio = (idx + 1) / maxP;
      const lifeWeight = q.length === maxP && idx === 0 ? 0.25 : 0.6 + 0.5 * ageRatio;
      score += sign * (CENTER_BONUS[cell] || 0) * 4 * lifeWeight;
    }

    const winMoves = getWinningMoves(state, p);
    if (winMoves.length > 0) {
      const isNextToAct = p === state.turn;
      const threatVal = isNextToAct ? 680 : (winMoves.length >= 2 ? 420 : 260);
      score += sign * threatVal;
    }
  }
  return score;
}

function orderMoves(moves, ttBestMove) {
  return moves.slice().sort((a, b) => {
    if (a === ttBestMove) return -1;
    if (b === ttBestMove) return 1;
    return MOVE_RANK_MAP[a] - MOVE_RANK_MAP[b];
  });
}

/* ---------- 雙人對戰 Alpha-Beta 搜尋 ---------- */
function alphabeta(state, depth, alpha, beta, rootPlayer, ctx) {
  ctx.nodes++;
  if (ctx.nodeBudget > 0 && ctx.nodes >= ctx.nodeBudget) {
    ctx.stopped = true;
    return evaluateForPlayer(state, rootPlayer);
  }
  if ((ctx.nodes & 255) === 0) {
    if (abortRequested || ctx.sessionId !== activeSessionId) {
      ctx.stopped = true;
      return 0;
    }
    if (ctx.deadline > 0 && performance.now() >= ctx.deadline) {
      ctx.stopped = true;
      return evaluateForPlayer(state, rootPlayer);
    }
  }

  if (state.status !== 'playing' || depth <= 0) {
    return evaluateForPlayer(state, rootPlayer);
  }

  const key = encodeStateKey(state, rootPlayer);
  const origAlpha = alpha;
  const origBeta = beta;
  const cached = ttGet(key, depth);
  if (cached) {
    if (cached.flag === TT_EXACT) return cached.score;
    if (cached.flag === TT_LOWER && cached.score > alpha) alpha = cached.score;
    else if (cached.flag === TT_UPPER && cached.score < beta) beta = cached.score;
    if (alpha >= beta) return cached.score;
  }

  const legal = getLegalMoves(state);
  if (legal.length === 0) return 0;

  const isMax = state.turn === rootPlayer;
  const winNow = getWinningMoves(state, state.turn);
  const baseOrder = orderMoves(legal, cached?.bestMove ?? -1);
  const ordered = winNow.length
    ? [...winNow, ...baseOrder.filter(c => !winNow.includes(c))]
    : baseOrder;

  let bestMove = ordered[0];
  let bestScore = isMax ? -Infinity : Infinity;

  for (const cell of ordered) {
    const res = applyMove(state, cell);
    if (!res.valid) continue;
    const childScore = alphabeta(res.state, depth - 1, alpha, beta, rootPlayer, ctx);
    if (ctx.stopped) break;

    if (isMax) {
      if (childScore > bestScore) { bestScore = childScore; bestMove = cell; }
      if (bestScore > alpha) alpha = bestScore;
    } else {
      if (childScore < bestScore) { bestScore = childScore; bestMove = cell; }
      if (bestScore < beta) beta = bestScore;
    }
    if (alpha >= beta) break;
  }

  if (!ctx.stopped && Number.isFinite(bestScore)) {
    const flag = bestScore <= origAlpha ? TT_UPPER : bestScore >= origBeta ? TT_LOWER : TT_EXACT;
    ttSet(key, depth, bestScore, flag, bestMove);
  }
  return Number.isFinite(bestScore) ? bestScore : evaluateForPlayer(state, rootPlayer);
}

/* ---------- 三人混戰 MaxN 獨立利益搜尋 ---------- */
function maxn3p(state, depth, ctx) {
  ctx.nodes++;
  if ((ctx.nodes & 255) === 0) {
    if (abortRequested || ctx.sessionId !== activeSessionId) {
      ctx.stopped = true;
      return [0, 0, 0, 0];
    }
    if (ctx.deadline > 0 && performance.now() >= ctx.deadline) {
      ctx.stopped = true;
      return [0, evaluateForPlayer(state, 1), evaluateForPlayer(state, 2), evaluateForPlayer(state, 3)];
    }
  }

  if (state.status !== 'playing' || depth <= 0) {
    return [0, evaluateForPlayer(state, 1), evaluateForPlayer(state, 2), evaluateForPlayer(state, 3)];
  }

  const legal = getLegalMoves(state);
  if (legal.length === 0) return [0, 0, 0, 0];

  const actor = state.turn;
  const ordered = orderMoves(legal, -1);
  let bestVec = null;

  for (const cell of ordered) {
    const res = applyMove(state, cell);
    if (!res.valid) continue;
    const vec = maxn3p(res.state, depth - 1, ctx);
    if (ctx.stopped) break;

    if (!bestVec || vec[actor] > bestVec[actor]) {
      bestVec = vec;
    }
    if (bestVec[actor] > MATE_SCORE - 200) break;
  }

  return bestVec || [0, evaluateForPlayer(state, 1), evaluateForPlayer(state, 2), evaluateForPlayer(state, 3)];
}

function searchBestMove(state, { maxDepth = 5, timeBudgetMs = 400, nodeBudget = 0, sessionId = activeSessionId } = {}) {
  const legal = getLegalMoves(state);
  if (legal.length === 0) return { bestMove: -1, score: 0, mateInPlies: null, reachedDepth: 0 };
  if (legal.length === 1) {
    const res = applyMove(state, legal[0]);
    const won = res.valid && res.state.status === 'won' && res.state.winner === state.turn;
    return { bestMove: legal[0], score: won ? MATE_SCORE - (state.ply + 1) : 0, mateInPlies: won ? 1 : null, reachedDepth: 1 };
  }

  const rootPlayer = state.turn;
  const deadline = timeBudgetMs > 0 ? performance.now() + timeBudgetMs : 0;
  const ctx = { nodes: 0, nodeBudget, deadline, sessionId, stopped: false };
  const is3p = state.modeId === 'ffa_3p';

  let bestMove = legal[0];
  let bestScore = -Infinity;
  let reachedDepth = 0;
  const capDepth = is3p ? Math.min(maxDepth, 5) : maxDepth;

  for (let d = 1; d <= capDepth; d++) {
    let iterBestMove = bestMove;
    let iterBestScore = -Infinity;
    const winNow = getWinningMoves(state, rootPlayer);
    const baseOrder = orderMoves(legal, bestMove);
    const ordered = winNow.length
      ? [...winNow, ...baseOrder.filter(c => !winNow.includes(c))]
      : baseOrder;

    for (const cell of ordered) {
      const res = applyMove(state, cell);
      if (!res.valid) continue;
      let sc = 0;
      if (is3p) {
        const vec = maxn3p(res.state, d - 1, ctx);
        sc = vec[rootPlayer];
      } else {
        sc = alphabeta(res.state, d - 1, -Infinity, Infinity, rootPlayer, ctx);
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
    reachedDepth = d;
    if (bestScore > MATE_SCORE - 200) break;
  }

  let mateInPlies = null;
  if (bestScore > MATE_SCORE - 200) {
    const winPly = MATE_SCORE - bestScore;
    mateInPlies = Math.max(1, winPly - state.ply);
  }
  return { bestMove, score: bestScore, mateInPlies, reachedDepth };
}

/* ==========================================================================
 * 精確殘局迫殺求解器（支援 3~7 步 / 5~13 手深度必勝驗證）
 * ========================================================================== */

function puzzleMinimaxExact(state, remainPlies, alpha, beta, memo) {
  if (state.status === 'won') {
    return state.winner === 1 ? MATE_SCORE - state.ply : -MATE_SCORE + state.ply;
  }
  if (state.status === 'draw' || remainPlies <= 0) return 0;

  const memoKey = `${remainPlies}|${encodeStateKey(state, 1)}`;
  const cached = memo.get(memoKey);
  if (cached !== undefined) return cached;

  const legal = getLegalMoves(state);
  if (legal.length === 0) return 0;

  if (state.turn === 1) {
    // 玩家 1（進攻方）：優先檢查一步絕殺
    const win1 = getWinningMoves(state, 1).filter(c => legal.includes(c));
    if (win1.length > 0) {
      const val = MATE_SCORE - (state.ply + 1);
      memo.set(memoKey, val);
      return val;
    }
    if (remainPlies === 1) {
      memo.set(memoKey, 0);
      return 0;
    }

    // 篩選能製造叫聽威脅的迫殺手（深度 <= 5 時亦納入中心戰術手）
    const forcingMoves = [];
    const quietMoves = [];
    for (const c of orderMoves(legal, -1)) {
      const res = applyMove(state, c);
      if (!res.valid) continue;
      const threats = getWinningMoves(res.state, 1);
      if (threats.length > 0) {
        forcingMoves.push({ cell: c, nextState: res.state, threatCount: threats.length });
      } else if (remainPlies <= 5) {
        quietMoves.push({ cell: c, nextState: res.state });
      }
    }

    forcingMoves.sort((a, b) => b.threatCount - a.threatCount);
    const candidates = remainPlies <= 5 ? [...forcingMoves, ...quietMoves] : forcingMoves;

    let best = -Infinity;
    for (const item of candidates) {
      const sc = puzzleMinimaxExact(item.nextState, remainPlies - 1, alpha, beta, memo);
      if (sc > best) best = sc;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    const finalVal = Number.isFinite(best) ? best : 0;
    memo.set(memoKey, finalVal);
    return finalVal;
  } else {
    // 玩家 2（守關 AI 防守方）
    const win2 = getWinningMoves(state, 2).filter(c => legal.includes(c));
    if (win2.length > 0) {
      const val = -MATE_SCORE + (state.ply + 1);
      memo.set(memoKey, val);
      return val;
    }

    const p1Threats = getWinningMoves(state, 1);
    if (p1Threats.length >= 2) {
      // 雙邊聽牌無法單手全擋，玩家 1 下一手必勝
      const val = MATE_SCORE - (state.ply + 2);
      memo.set(memoKey, val);
      return val;
    }

    // 若玩家 1 正在叫聽，防守方唯一合法抵抗只有封堵該威脅格
    const defenseCells = p1Threats.length === 1
      ? p1Threats.filter(c => legal.includes(c))
      : orderMoves(legal, -1);

    if (defenseCells.length === 0) {
      const val = MATE_SCORE - (state.ply + 2);
      memo.set(memoKey, val);
      return val;
    }

    let worst = Infinity;
    for (const c of defenseCells) {
      const res = applyMove(state, c);
      if (!res.valid) continue;
      const sc = puzzleMinimaxExact(res.state, remainPlies - 1, alpha, beta, memo);
      if (sc < worst) worst = sc;
      if (worst < beta) beta = worst;
      if (alpha >= beta) break;
    }
    const finalVal = Number.isFinite(worst) ? worst : 0;
    memo.set(memoKey, finalVal);
    return finalVal;
  }
}

function solvePuzzleExact(state, maxPlies = 13) {
  const legal = getLegalMoves(state);
  if (legal.length === 0) return { bestMove: -1, mateInPlies: null, winningFirstMoves: 0 };

  const memo = new Map();
  let bestMove = -1;
  let bestScore = -Infinity;
  let winningFirstMoves = 0;

  for (const cell of orderMoves(legal, -1)) {
    const res = applyMove(state, cell);
    if (!res.valid) continue;
    const sc = puzzleMinimaxExact(res.state, maxPlies - 1, -Infinity, Infinity, memo);
    if (sc > MATE_SCORE - 200) {
      winningFirstMoves++;
      if (sc > bestScore) {
        bestScore = sc;
        bestMove = cell;
      }
    }
  }

  if (bestScore > MATE_SCORE - 200) {
    const winPly = MATE_SCORE - bestScore;
    const mateInPlies = Math.max(1, winPly - state.ply);
    return { bestMove, mateInPlies, winningFirstMoves };
  }
  return { bestMove: -1, mateInPlies: null, winningFirstMoves: 0 };
}

/* ---------- 精選多星級輪轉殘局保底庫（3步=1★ ~ 7步=5★） ---------- */
const VERIFIED_FIFO_BANK = [
  // 3 步必勝（5 手 -> 1 星）：雙重輪轉解封
  {
    title: '雙重輪轉解封',
    setupMoves: [0, 21, 10, 1, 12, 18, 16, 9]
  },
  // 3 步必勝（5 手 -> 1 星）：三線連鎖迫殺
  {
    title: '三線連鎖迫殺',
    setupMoves: [24, 15, 6, 3, 12, 2, 16, 4]
  },
  // 4 步必勝（7 手 -> 2 星）：四重過期連環
  {
    title: '四重過期連環',
    setupMoves: [24, 13, 0, 21, 10, 1, 12, 18]
  },
  // 5 步必勝（9 手 -> 3 星）：五步時空置換
  {
    title: '五步時空置換',
    setupMoves: [24, 13, 0, 21, 10, 1, 12, 18, 16, 2]
  },
  // 6 步必勝（11 手 -> 4 星）：六步深算封鎖
  {
    title: '六步深算封鎖',
    setupMoves: [4, 2, 24, 13, 0, 21, 10, 1, 12, 18]
  },
  // 7 步必勝（13 手 -> 5 星）：七步極限輪轉
  {
    title: '七步極限輪轉',
    setupMoves: [20, 3, 4, 2, 24, 13, 0, 21, 10, 1, 12, 18]
  }
];

function buildPuzzleObject(dateKey, title, state, solveRes) {
  const plies = Math.max(5, solveRes.mateInPlies || 5);
  const stepsToWin = Math.ceil(plies / 2); // 3..7 步
  const stars = Math.max(1, Math.min(5, stepsToWin - 2)); // 3步=1★, 4步=2★, 5步=3★, 6步=4★, 7步=5★
  return {
    id: `daily_${dateKey}`,
    dateKey,
    title,
    stars,
    stepsToWin,
    plies,
    bestFirstMove: solveRes.bestMove,
    state
  };
}

function generateDeterministicDailyPuzzle(dateKey, sessionId) {
  const safeKey = String(dateKey || '2026-01-01');
  const seed = hashString32(`rolling_ttt_daily_v326_${safeKey}`);
  const rng = createMulberry32(seed);
  const targetStars = (seed % 5) + 1; // 1..5 星輪替

  const titlesByStars = {
    1: ['三步輪轉殺', '雙重解封', '過期時間差'],
    2: ['四步連環殺', '時空置換', '借刀迫殺'],
    3: ['五步深算', '連鎖淘汰', '中腹封鎖'],
    4: ['六步布局', '逆轉輪迴', '極限迫殺'],
    5: ['七步終局', '神之一手', '無盡輪轉']
  };

  let bestAnyValid = null;

  // 1. 確定性搜尋當日專屬 3~7 步（5~13 手）必勝殘局，嚴格排除 < 3 步
  for (let attempt = 0; attempt < 260; attempt++) {
    if (abortRequested || sessionId !== activeSessionId) break;

    let st = createInitialState('classic_1v1');
    const setupPlies = 8 + Math.floor(rng() * 5) * 2; // 8, 10, 12, 14, 16 手
    let ok = true;

    for (let p = 0; p < setupPlies; p++) {
      const legal = getLegalMoves(st);
      if (legal.length === 0) { ok = false; break; }

      // 偏好中心與戰術連線格，提高形成連鎖迫殺的機率
      const weighted = [];
      for (const cell of legal) {
        const rank = MOVE_RANK_MAP[cell];
        const w = rank < 9 ? 5 : rank < 13 ? 3 : 1;
        for (let k = 0; k < w; k++) weighted.push(cell);
      }
      const chosen = weighted[Math.floor(rng() * weighted.length)];
      const moveRes = applyMove(st, chosen);
      if (!moveRes.valid || moveRes.state.status !== 'playing') {
        ok = false;
        break;
      }
      st = moveRes.state;
    }

    if (!ok || st.status !== 'playing' || st.turn !== 1) continue;
    if (hasImmediateThreat(st, 1) || hasImmediateThreat(st, 2)) continue;

    const solveRes = solvePuzzleExact(st, 13);
    // 嚴格禁止 2 步必勝以下（plies < 5 代表 1 步或 2 步必勝，直接剔除）
    if (!solveRes.mateInPlies || solveRes.mateInPlies < 5 || solveRes.mateInPlies > 13) continue;
    if (solveRes.winningFirstMoves > 2) continue;

    const stepsToWin = Math.ceil(solveRes.mateInPlies / 2);
    const stars = Math.max(1, Math.min(5, stepsToWin - 2));
    const pool = titlesByStars[stars] || ['輪轉殘局'];
    const title = pool[seed % pool.length];
    const candidate = buildPuzzleObject(safeKey, title, st, solveRes);

    if (stars === targetStars) {
      return candidate;
    }
    if (!bestAnyValid || candidate.stepsToWin > bestAnyValid.stepsToWin) {
      bestAnyValid = candidate;
    }
  }

  if (bestAnyValid) return bestAnyValid;

  // 2. 保底題庫同樣經過求解器即時精算，確保必勝步數與星級 100% 吻合
  const verifiedBank = [];
  for (const item of VERIFIED_FIFO_BANK) {
    let st = createInitialState('classic_1v1');
    let valid = true;
    for (const m of item.setupMoves) {
      const r = applyMove(st, m);
      if (!r.valid || r.state.status !== 'playing') { valid = false; break; }
      st = r.state;
    }
    if (!valid || st.turn !== 1) continue;
    const solveRes = solvePuzzleExact(st, 13);
    if (solveRes.mateInPlies && solveRes.mateInPlies >= 5) {
      verifiedBank.push(buildPuzzleObject(safeKey, item.title, st, solveRes));
    }
  }

  if (verifiedBank.length > 0) {
    const matched = verifiedBank.find(p => p.stars === targetStars);
    return matched || verifiedBank[seed % verifiedBank.length];
  }

  // 3. 絕對保底（3 步必勝 = 1 星）
  let fb = createInitialState('classic_1v1');
  for (const m of [0, 21, 10, 1, 12, 18, 16, 9]) fb = applyMove(fb, m).state;
  const fbSolve = solvePuzzleExact(fb, 13);
  return buildPuzzleObject(safeKey, '雙重輪轉解封', fb, {
    bestMove: fbSolve.bestMove >= 0 ? fbSolve.bestMove : 11,
    mateInPlies: Math.max(5, fbSolve.mateInPlies || 5)
  });
}

/* ---------- 取得行動順位對手清單 ---------- */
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

/* ---------- AI 落子計算 ---------- */
function handleAiMove(payload) {
  const { state, profileKey = 'lv2', sessionId } = payload;
  const fallbackProfiles = {
    lv1: { maxDepth: 1, timeBudgetMs: 120, blunderRate: 0.75 },
    lv2: { maxDepth: 2, timeBudgetMs: 220, blunderRate: 0.35 },
    lv3: { maxDepth: 5, timeBudgetMs: 550, blunderRate: 0.12 },
    lv4: { maxDepth: 9, timeBudgetMs: 1200, blunderRate: 0 }
  };
  const profile = CONFIG?.AI_PROFILES?.[profileKey] || fallbackProfiles[profileKey] || fallbackProfiles.lv2;

  const legal = getLegalMoves(state);
  if (legal.length === 0) return { bestMove: -1, evalScore: 0, mateInPlies: null };

  const myPlayer = state.turn;

  const myWinMoves = getWinningMoves(state, myPlayer);
  if (myWinMoves.length > 0) {
    return { bestMove: myWinMoves[0], evalScore: MATE_SCORE - (state.ply + 1), mateInPlies: 1 };
  }

  const seed = (state.ply * 1315423911 + legal.length * 2654435761) >>> 0;
  const rand = ((seed ^ (seed >>> 16)) % 1000) / 1000;
  if (profile.blunderRate > 0 && rand < profile.blunderRate) {
    return { bestMove: legal[seed % legal.length], evalScore: 0, mateInPlies: null };
  }

  const orderedOpps = getOpponentsInTurnOrder(state, myPlayer);
  for (const opp of orderedOpps) {
    const oppWins = getWinningMoves(state, opp).filter(c => legal.includes(c));
    if (oppWins.length > 0) {
      return { bestMove: oppWins[0], evalScore: 0, mateInPlies: null };
    }
  }

  const searchRes = searchBestMove(state, {
    maxDepth: profile.maxDepth,
    timeBudgetMs: profile.timeBudgetMs,
    sessionId
  });
  return { bestMove: searchRes.bestMove, evalScore: searchRes.score, mateInPlies: searchRes.mateInPlies };
}

/* ---------- 每日殘局單步驗證與解答提示 ---------- */
function handlePuzzleStep(payload) {
  const { puzzleState, moveCell, maxRemainPlies = 13 } = payload;
  const afterPlayer = applyMove(puzzleState, moveCell);
  if (!afterPlayer.valid) return { validMove: false, blunder: true, solved: false, replyMove: -1 };
  if (afterPlayer.state.status === 'won' && afterPlayer.state.winner === 1) {
    return { validMove: true, blunder: false, solved: true, replyMove: -1 };
  }
  if (afterPlayer.state.status === 'draw') {
    return { validMove: true, blunder: true, solved: false, replyMove: -1 };
  }

  const legalOpp = getLegalMoves(afterPlayer.state);
  if (legalOpp.length === 0) return { validMove: true, blunder: true, solved: false, replyMove: -1 };

  const memo = new Map();
  const oppWin = getWinningMoves(afterPlayer.state, 2).filter(c => legalOpp.includes(c));
  if (oppWin.length > 0) {
    return { validMove: true, blunder: true, solved: false, replyMove: -1 };
  }

  const p1Threats = getWinningMoves(afterPlayer.state, 1);
  const defenseCells = p1Threats.length === 1
    ? p1Threats.filter(c => legalOpp.includes(c))
    : orderMoves(legalOpp, -1);

  if (defenseCells.length === 0) {
    return { validMove: true, blunder: false, solved: false, replyMove: legalOpp[0] };
  }

  let worstScoreForPlayer = Infinity;
  let bestOppReply = defenseCells[0];

  for (const oppCell of defenseCells) {
    const afterOpp = applyMove(afterPlayer.state, oppCell);
    if (!afterOpp.valid) continue;
    const sc = puzzleMinimaxExact(afterOpp.state, Math.max(0, maxRemainPlies - 2), -Infinity, Infinity, memo);
    if (sc < worstScoreForPlayer) {
      worstScoreForPlayer = sc;
      bestOppReply = oppCell;
    }
  }

  const isForcedWin = worstScoreForPlayer > MATE_SCORE - 200;
  const pliesLeftAfterOpp = isForcedWin ? (MATE_SCORE - worstScoreForPlayer - afterPlayer.state.ply) : 999;

  if (!isForcedWin || pliesLeftAfterOpp > maxRemainPlies - 1) {
    return { validMove: true, blunder: true, solved: false, replyMove: -1 };
  }

  return {
    validMove: true,
    blunder: false,
    solved: false,
    replyMove: bestOppReply
  };
}

function handlePuzzleHint(payload) {
  const { puzzleState, maxRemainPlies = 13 } = payload;
  const res = solvePuzzleExact(puzzleState, Math.max(1, maxRemainPlies));
  return { hintCell: res.bestMove };
}

/* ---------- 賽後棋局分析 ---------- */
function handleAnalyzeGame(reqId, payload) {
  const { modeId, h, targetPlayer, sessionId } = payload;
  const replay = replayHistory(modeId, h, { recordTimeline: true });
  if (!replay.valid) return { report: { valid: false, moves: [], blunders: 0, missedWins: 0, accuracy: 0 } };

  const cfg = CONFIG?.AI_PROFILES?.analysis || { maxDepth: 4, timeBudgetMs: 180 };
  const timeline = replay.timeline;
  const deltas = replay.deltas;
  const analyzedMoves = [];
  let blunders = 0;
  let missedWins = 0;
  let goodMoves = 0;
  let totalTargetMoves = 0;

  for (let i = 0; i < deltas.length; i++) {
    if (abortRequested || sessionId !== activeSessionId) {
      return { report: { valid: false, cancelled: true } };
    }
    const d = deltas[i];
    if (d.type !== 'move' || d.player !== targetPlayer) continue;

    totalTargetMoves++;
    const stateBefore = timeline[i];
    const bestRes = searchBestMove(stateBefore, {
      maxDepth: cfg.maxDepth,
      timeBudgetMs: cfg.timeBudgetMs,
      sessionId
    });
    const stateAfter = timeline[i + 1];
    let playedEval = 0;
    if (stateAfter.status === 'won' && stateAfter.winner === targetPlayer) {
      playedEval = MATE_SCORE - stateAfter.ply;
    } else if (stateAfter.status !== 'draw') {
      const oppRes = searchBestMove(stateAfter, {
        maxDepth: Math.max(1, cfg.maxDepth - 1),
        timeBudgetMs: Math.floor(cfg.timeBudgetMs * 0.7),
        sessionId
      });
      playedEval = -oppRes.score;
    }

    const bestEval = bestRes.score;
    const loss = bestEval - playedEval;
    let tag = 'good';
    if (bestEval > MATE_SCORE - 200 && playedEval < MATE_SCORE - 200) {
      tag = 'missed_win';
      missedWins++;
    } else if (loss >= 350) {
      tag = 'blunder';
      blunders++;
    } else if (loss >= 150) {
      tag = 'inaccuracy';
    } else {
      goodMoves++;
    }

    analyzedMoves.push({
      ply: i + 1,
      playedCell: d.placedCell,
      bestCell: bestRes.bestMove,
      bestEval,
      playedEval,
      tag
    });
    self.postMessage({ reqId, type: 'PROGRESS', payload: { current: i + 1, total: deltas.length } });
  }

  const accuracy = totalTargetMoves > 0 ? Math.round((goodMoves / totalTargetMoves) * 100) : 100;
  return { report: { valid: true, moves: analyzedMoves, blunders, missedWins, accuracy } };
}

self.onmessage = (e) => {
  const { reqId, type, payload = {} } = e.data || {};
  try {
    if (type === 'INIT' || type === 'NEW_SESSION') {
      activeSessionId = payload.sessionId || `sess_${Date.now()}`;
      abortRequested = false;
      transpositionTable.clear();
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
      const puzzle = generateDeterministicDailyPuzzle(payload.dateKey, sessionId);
      self.postMessage({ reqId, type: 'RESULT', payload: { puzzle } });
    } else if (type === 'AI_MOVE') {
      self.postMessage({ reqId, type: 'RESULT', payload: handleAiMove({ ...payload, sessionId }) });
    } else if (type === 'PUZZLE_STEP') {
      self.postMessage({ reqId, type: 'RESULT', payload: handlePuzzleStep({ ...payload, sessionId }) });
    } else if (type === 'PUZZLE_HINT') {
      self.postMessage({ reqId, type: 'RESULT', payload: handlePuzzleHint({ ...payload, sessionId }) });
    } else if (type === 'ANALYZE_GAME') {
      self.postMessage({ reqId, type: 'RESULT', payload: handleAnalyzeGame(reqId, { ...payload, sessionId }) });
    } else {
      self.postMessage({ reqId, type: 'ERROR', payload: { message: `Unknown message: ${type}` } });
    }
  } catch (err) {
    self.postMessage({ reqId, type: 'ERROR', payload: { message: err?.message || String(err) } });
  }
};
