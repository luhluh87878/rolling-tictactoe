/**
 * 部件五：非阻塞式極小化極大 / MaxN AI 與確定性每日殘局生成 Worker (js/worker.js)
 * 版本：v3.2.1（修復三人混戰 AI 聯手問題：導入三方獨立利益評估與順位優先封堵）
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

/* ---------- 盤面靜態評估（對任意指定視角 player 獨立評估） ---------- */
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
      // 若對手下一手就要行動且有必殺點，給予極高負分迫使當前行動者阻擋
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

/* ---------- 雙人 Alpha-Beta 搜尋 ---------- */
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
  return Number.isFinite(bestScore) ? bestScore : evaluateForPlayer(state, rootPlayer);
}

/* ---------- 三人混戰 MaxN 獨立利益搜尋（每個玩家皆為自身利益最大化） ---------- */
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
    const ordered = orderMoves(legal, bestMove);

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

/* ---------- 確定性每日殘局生成器 ---------- */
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

    const rootEval = searchBestMove(st, { maxDepth: 11, timeBudgetMs: 0, nodeBudget: 24000, sessionId });
    const plies = rootEval.mateInPlies;
    if (!plies || plies < 3 || plies > 11 || plies % 2 === 0) continue;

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

    const playerStepsToWin = Math.ceil(plies / 2);
    const stars = Math.max(1, Math.min(5, playerStepsToWin - 1));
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

/* ---------- 取得行動順位對手清單（下一位行動者最優先） ---------- */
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

/* ---------- AI 落子計算（順位優先封堵 ＋ 獨立利益 MaxN 搜尋） ---------- */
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

  // 1. 自己能直接連線獲勝，立刻執行
  const myWinMoves = getWinningMoves(state, myPlayer);
  if (myWinMoves.length > 0) {
    return { bestMove: myWinMoves[0], evalScore: MATE_SCORE - (state.ply + 1), mateInPlies: 1 };
  }

  // 2. 依難度失誤率模擬破綻
  const seed = (state.ply * 1315423911 + legal.length * 2654435761) >>> 0;
  const rand = ((seed ^ (seed >>> 16)) % 1000) / 1000;
  if (profile.blunderRate > 0 && rand < profile.blunderRate) {
    return { bestMove: legal[seed % legal.length], evalScore: 0, mateInPlies: null };
  }

  // 3. 按行動順位檢查對手威脅（優先封堵下一位就要行動的對手，避免兩個 AI 互放）
  const orderedOpps = getOpponentsInTurnOrder(state, myPlayer);
  for (const opp of orderedOpps) {
    const oppWins = getWinningMoves(state, opp).filter(c => legal.includes(c));
    if (oppWins.length > 0) {
      return { bestMove: oppWins[0], evalScore: 0, mateInPlies: null };
    }
  }

  // 4. 執行搜尋（雙人 Alpha-Beta / 三人 MaxN）
  const searchRes = searchBestMove(state, {
    maxDepth: profile.maxDepth,
    timeBudgetMs: profile.timeBudgetMs,
    sessionId
  });
  return { bestMove: searchRes.bestMove, evalScore: searchRes.score, mateInPlies: searchRes.mateInPlies };
}

/* ---------- 每日殘局單步驗證 ---------- */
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
