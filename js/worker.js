/**
 * 部件五：非阻塞式極小化極大 / MaxN AI 與每日殘局 Worker (js/worker.js)
 * 版本：v3.4.0（全面橋接共用零配置位元求解核心 puzzle_solver.js）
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

function orderMoves(moves) {
  return moves.slice().sort((a, b) => MOVE_RANK_MAP[a] - MOVE_RANK_MAP[b]);
}

function alphabeta(state, depth, alpha, beta, rootPlayer, ctx) {
  ctx.nodes++;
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

  const legal = getLegalMoves(state);
  if (legal.length === 0) return 0;

  const isMax = state.turn === rootPlayer;
  const winNow = getWinningMoves(state, state.turn);
  const baseOrder = orderMoves(legal);
  const ordered = winNow.length
    ? [...winNow, ...baseOrder.filter(c => !winNow.includes(c))]
    : baseOrder;

  let bestScore = isMax ? -Infinity : Infinity;
  for (const cell of ordered) {
    const res = applyMove(state, cell);
    if (!res.valid) continue;
    const childScore = alphabeta(res.state, depth - 1, alpha, beta, rootPlayer, ctx);
    if (ctx.stopped) break;

    if (isMax) {
      if (childScore > bestScore) bestScore = childScore;
      if (bestScore > alpha) alpha = bestScore;
    } else {
      if (childScore < bestScore) bestScore = childScore;
      if (bestScore < beta) beta = bestScore;
    }
    if (alpha >= beta) break;
  }
  return Number.isFinite(bestScore) ? bestScore : evaluateForPlayer(state, rootPlayer);
}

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
  const ordered = orderMoves(legal);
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

function searchBestMove(state, { maxDepth = 5, timeBudgetMs = 400, sessionId = activeSessionId } = {}) {
  const legal = getLegalMoves(state);
  if (legal.length === 0) return { bestMove: -1, score: 0, mateInPlies: null };
  if (legal.length === 1) {
    const res = applyMove(state, legal[0]);
    const won = res.valid && res.state.status === 'won' && res.state.winner === state.turn;
    return { bestMove: legal[0], score: won ? MATE_SCORE - (state.ply + 1) : 0, mateInPlies: won ? 1 : null };
  }

  const rootPlayer = state.turn;
  const deadline = timeBudgetMs > 0 ? performance.now() + timeBudgetMs : 0;
  const ctx = { nodes: 0, deadline, sessionId, stopped: false };
  const is3p = state.modeId === 'ffa_3p';

  let bestMove = legal[0];
  let bestScore = -Infinity;
  const capDepth = is3p ? Math.min(maxDepth, 5) : maxDepth;

  for (let d = 1; d <= capDepth; d++) {
    let iterBestMove = bestMove;
    let iterBestScore = -Infinity;
    const winNow = getWinningMoves(state, rootPlayer);
    const baseOrder = orderMoves(legal);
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
    if (bestScore > MATE_SCORE - 200) break;
  }

  let mateInPlies = null;
  if (bestScore > MATE_SCORE - 200) {
    mateInPlies = Math.max(1, (MATE_SCORE - bestScore) - state.ply);
  }
  return { bestMove, score: bestScore, mateInPlies };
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
