/**
 * 部件五：非阻塞式極小化極大 AI 與確定性每日殘局生成 Worker (js/worker.js)
 * 版本：v3.1.0（置換表視角隔離、修正三人局 maxPieces、位元遮罩威脅偵測、強化 1~5 星每日殘局）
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

/* ---------- 視角隔離狀態雜湊鍵（含 rootPlayer 與 aliveMask，防 TT 污染） ---------- */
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

/* ---------- 盤面靜態評估（正確讀取各模式 maxPieces 並計算棋子壽命權重） ---------- */
function evaluateBoard(state, rootPlayer) {
  if (state.status === 'won') {
    return state.winner === rootPlayer ? MATE_SCORE - state.ply : -MATE_SCORE + state.ply;
  }
  if (state.status === 'draw') return 0;

  let score = 0;
  const aliveArr = Array.isArray(state.alive) ? state.alive : [];
  const queuesArr = Array.isArray(state.queues) ? state.queues : [];
  const maxP = CONFIG?.MODES?.[state.modeId]?.maxPieces || 4;

  for (let p = 1; p < aliveArr.length; p++) {
    if (!aliveArr[p]) continue;
    const sign = p === rootPlayer ? 1 : -1;
    const q = Array.isArray(queuesArr[p]) ? queuesArr[p] : [];

    for (let idx = 0; idx < q.length; idx++) {
      const cell = q[idx];
      const ageRatio = (idx + 1) / maxP;
      const lifeWeight = q.length === maxP && idx === 0 ? 0.25 : 0.6 + 0.5 * ageRatio;
      score += sign * (CENTER_BONUS[cell] || 0) * 4 * lifeWeight;
    }

    const winMoves = getWinningMoves(state, p);
    if (winMoves.length > 0) {
      const threatVal = p === state.turn ? 460 : (winMoves.length >= 2 ? 360 : 210);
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

/* ---------- Alpha-Beta 極小化極大搜尋 ---------- */
function alphabeta(state, depth, alpha, beta, rootPlayer, ctx) {
  ctx.nodes++;
  if (ctx.nodeBudget > 0 && ctx.nodes >= ctx.nodeBudget) {
    ctx.stopped = true;
    return evaluateBoard(state, rootPlayer);
  }
  if ((ctx.nodes & 255) === 0) {
    if (abortRequested || ctx.sessionId !== activeSessionId) {
      ctx.stopped = true;
      return 0;
    }
    if (ctx.deadline > 0 && performance.now() >= ctx.deadline) {
      ctx.stopped = true;
      return evaluateBoard(state, rootPlayer);
    }
  }

  if (state.status !== 'playing' || depth <= 0) {
    return evaluateBoard(state, rootPlayer);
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
  const ordered = orderMoves(legal, cached?.bestMove ?? -1);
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
  return Number.isFinite(bestScore) ? bestScore : evaluateBoard(state, rootPlayer);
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

  let bestMove = legal[0];
  let bestScore = -Infinity;
  let reachedDepth = 0;

  for (let d = 1; d <= maxDepth; d++) {
    let iterBestMove = bestMove;
    let iterBestScore = -Infinity;
    const ordered = orderMoves(legal, bestMove);

    for (const cell of ordered) {
      const res = applyMove(state, cell);
      if (!res.valid) continue;
      const sc = alphabeta(res.state, d - 1, -Infinity, Infinity, rootPlayer, ctx);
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

/* ---------- 確定性每日殘局生成器（台灣時間日期種子 ＋ 固定節點預算） ---------- */
function generateDeterministicDailyPuzzle(dateKey, sessionId) {
  const safeKey = String(dateKey || '2026-01-01');
  const seed = hashString32(`rolling_ttt_daily_v31_${safeKey}`);
  const rng = createMulberry32(seed);

  for (let attempt = 1; attempt <= 140; attempt++) {
    if (abortRequested || sessionId !== activeSessionId) return null;
    transpositionTable.clear();

    let st = createInitialState('classic_1v1');
    const setupPlies = 8 + Math.floor(rng() * 4) * 2;
    let validSetup = true;

    for (let p = 0; p < setupPlies; p++) {
      const legal = getLegalMoves(st);
      if (legal.length === 0) { validSetup = false; break; }
      const weighted = [];
      for (const cell of legal) {
        const idx = CENTER_ORDER.indexOf(cell);
        const w = idx < 9 ? 5 : idx < 13 ? 3 : 1;
        for (let k = 0; k < w; k++) weighted.push(cell);
      }
      const chosen = weighted[Math.floor(rng() * weighted.length)];
      const moveRes = applyMove(st, chosen);
      if (!moveRes.valid || moveRes.state.status !== 'playing') {
        validSetup = false;
        break;
      }
      st = moveRes.state;
    }

    if (!validSetup || st.status !== 'playing' || st.turn !== 1) continue;
    if (hasImmediateThreat(st, 1)) continue;

    // 固定節點預算（不使用時鐘），確保全服任何設備算出完全相同的盤面
    const rootEval = searchBestMove(st, { maxDepth: 11, timeBudgetMs: 0, nodeBudget: 24000, sessionId });
    const plies = rootEval.mateInPlies;
    if (!plies || plies < 3 || plies > 11 || plies % 2 === 0) continue;

    // 抽樣檢查干擾項，確保不是隨便亂下都能贏
    const legal = getLegalMoves(st);
    let winningMovesCount = 0;
    const sampleStep = legal.length > 10 ? 2 : 1;
    let sampledCount = 0;

    for (let i = 0; i < legal.length; i += sampleStep) {
      const c = legal[i];
      sampledCount++;
      if (c === rootEval.bestMove) { winningMovesCount++; continue; }
      const after = applyMove(st, c).state;
      if (after.status === 'won' && after.winner === 1) { winningMovesCount++; continue; }
      const oppReply = searchBestMove(after, { maxDepth: plies - 1, timeBudgetMs: 0, nodeBudget: 4500, sessionId });
      if (oppReply.score < -(MATE_SCORE - 200) && (MATE_SCORE + oppReply.score - after.ply) <= plies - 1) {
        winningMovesCount++;
      }
    }

    if (sampledCount > 0 && winningMovesCount / sampledCount > 0.35) continue;

    const playerStepsToWin = Math.ceil(plies / 2); // 2 ~ 6 步
    const stars = Math.max(1, Math.min(5, playerStepsToWin - 1)); // 1 ~ 5 星
    const titlesByStars = {
      1: ['兩步絕殺', '雙邊聽牌', '活三迫殺'],
      2: ['三步連環', '輪轉時間差', '過期陷阱'],
      3: ['四步深算', '空間置換', '借刀殺人'],
      4: ['五步布局', '時空封鎖', '連鎖淘汰'],
      5: ['六步極限', '終局推演', '神之一手']
    };
    const pool = titlesByStars[stars] || ['每日殘局'];
    const title = pool[seed % pool.length];

    return {
      id: `daily_${safeKey}`,
      dateKey: safeKey,
      title,
      stars,
      stepsToWin: playerStepsToWin,
      plies,
      bestFirstMove: rootEval.bestMove,
      state: st
    };
  }

  let fallback = createInitialState('classic_1v1');
  for (const m of [0, 4, 1, 9, 11, 20, 12, 24]) {
    fallback = applyMove(fallback, m).state;
  }
  return {
    id: `daily_${safeKey}_fb`,
    dateKey: safeKey,
    title: '雙邊聽牌',
    stars: 1,
    stepsToWin: 2,
    plies: 3,
    bestFirstMove: 13,
    state: fallback
  };
}

/* ---------- AI 落子計算（位元遮罩威脅偵測 ＋ 自然難度分級） ---------- */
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

  // 1. 優先執行一步必殺
  const myWinMoves = getWinningMoves(state, myPlayer);
  if (myWinMoves.length > 0) {
    return { bestMove: myWinMoves[0], evalScore: MATE_SCORE - (state.ply + 1), mateInPlies: 1 };
  }

  // 2. 依難度失誤率模擬人類破綻（置於強制封堵之前，讓入門/初階 AI 表現更自然）
  const seed = (state.ply * 1315423911 + legal.length * 2654435761) >>> 0;
  const rand = ((seed ^ (seed >>> 16)) % 1000) / 1000;
  if (profile.blunderRate > 0 && rand < profile.blunderRate) {
    return { bestMove: legal[seed % legal.length], evalScore: 0, mateInPlies: null };
  }

  // 3. 封堵所有活著對手的一步殺威脅（雙人與三人模式皆適用）
  const dangerCells = new Set();
  const aliveArr = Array.isArray(state.alive) ? state.alive : [];
  for (let p = 1; p < aliveArr.length; p++) {
    if (p === myPlayer || !aliveArr[p]) continue;
    for (const c of getWinningMoves(state, p)) {
      if (legal.includes(c)) dangerCells.add(c);
    }
  }
  if (dangerCells.size === 1) {
    return { bestMove: [...dangerCells][0], evalScore: 0, mateInPlies: null };
  }

  // 4. 執行迭代深化 Alpha-Beta 搜尋
  const searchRes = searchBestMove(state, {
    maxDepth: profile.maxDepth,
    timeBudgetMs: profile.timeBudgetMs,
    sessionId
  });
  return { bestMove: searchRes.bestMove, evalScore: searchRes.score, mateInPlies: searchRes.mateInPlies };
}

/* ---------- 每日殘局單步驗證（支援所有合法必勝分支） ---------- */
function handlePuzzleStep(payload) {
  const { puzzleState, moveCell, maxRemainPlies = 11, sessionId } = payload;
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

  const oppSearch = searchBestMove(afterPlayer.state, {
    maxDepth: Math.max(2, maxRemainPlies - 1),
    timeBudgetMs: 650,
    sessionId
  });

  const oppScore = oppSearch.score;
  const isStillForcedWin = oppScore < -(MATE_SCORE - 200);
  const pliesLeftAfterOpp = isStillForcedWin ? (MATE_SCORE + oppScore - afterPlayer.state.ply) : 999;

  if (!isStillForcedWin || pliesLeftAfterOpp > maxRemainPlies - 1) {
    return { validMove: true, blunder: true, solved: false, replyMove: -1 };
  }

  return {
    validMove: true,
    blunder: false,
    solved: false,
    replyMove: oppSearch.bestMove >= 0 ? oppSearch.bestMove : legalOpp[0]
  };
}

/* ---------- 每日殘局即時提示（針對當下盤面計算最佳步） ---------- */
function handlePuzzleHint(payload) {
  const { puzzleState, maxRemainPlies = 11, sessionId } = payload;
  const res = searchBestMove(puzzleState, {
    maxDepth: Math.max(1, maxRemainPlies),
    timeBudgetMs: 650,
    sessionId
  });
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

/* ---------- Worker 訊息分派中心 ---------- */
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
