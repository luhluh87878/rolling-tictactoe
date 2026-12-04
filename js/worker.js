/**
 * 部件五：非阻塞式極小化極大 / MaxN AI 與每日殘局 Worker (js/worker.js)
 * 版本：v3.4.2（修正三人局 MaxN 覆盤反號錯誤、改用同深度全合法步評估杜絕正解誤判、一步即勝截斷加速）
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

  const actor = state.turn;
  const winNow = getWinningMoves(state, actor).filter(c => legal.includes(c));
  if (winNow.length > 0) {
    // 行動方有一步即勝，直接精確截斷回傳
    return actor === rootPlayer
      ? MATE_SCORE - (state.ply + 1)
      : -MATE_SCORE + (state.ply + 1);
  }

  const isMax = actor === rootPlayer;
  const ordered = orderMoves(legal);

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
  const winNow = getWinningMoves(state, actor).filter(c => legal.includes(c));
  if (winNow.length > 0) {
    // 行動方有一步即勝，立即回傳精確勝負向量（大幅提速且必抓漏擋）
    const winPly = state.ply + 1;
    const vec = [0, -MATE_SCORE + winPly, -MATE_SCORE + winPly, -MATE_SCORE + winPly];
    vec[actor] = MATE_SCORE - winPly;
    return vec;
  }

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
    if (bestVec[actor] > MATE_BOUND) break;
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
  const capDepth = is3p ? Math.min(maxDepth, 4) : maxDepth;

  for (let d = 1; d <= capDepth; d++) {
    let iterBestMove = bestMove;
    let iterBestScore = -Infinity;
    const winNow = getWinningMoves(state, rootPlayer).filter(c => legal.includes(c));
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
    if (bestScore > MATE_BOUND) break;
  }

  let mateInPlies = null;
  if (bestScore > MATE_BOUND) {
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
  const myWinMoves = getWinningMoves(state, myPlayer).filter(c => legal.includes(c));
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

/**
 * 同深度全合法步評估器（覆盤專用）
 * - 確保所有合法步皆在同一完成深度下由 targetPlayer 自身視角計分
 * - d <= 2 強制完成（100% 抓出一步漏殺與漏擋下家順殺）
 * - 三人局直接取 MaxN 向量 vec[targetPlayer]，徹底消除反號錯誤
 */
function evaluateAllMoves(stateBefore, targetPlayer, { maxDepth = 4, timeBudgetMs = 240, sessionId = activeSessionId } = {}) {
  const legal = getLegalMoves(stateBefore);
  const scores = new Map();
  if (legal.length === 0) return { bestCell: -1, bestEval: 0, scores, immediateWins: [] };

  const immediateWins = getWinningMoves(stateBefore, targetPlayer).filter(c => legal.includes(c));
  const winNowScore = MATE_SCORE - (stateBefore.ply + 1);

  if (legal.length === 1) {
    const only = legal[0];
    const sc = immediateWins.includes(only) ? winNowScore : 0;
    scores.set(only, sc);
    return { bestCell: only, bestEval: sc, scores, immediateWins };
  }

  const is3p = stateBefore.modeId === 'ffa_3p';
  const capDepth = is3p ? Math.min(maxDepth, 3) : maxDepth;
  const deadline = timeBudgetMs > 0 ? performance.now() + timeBudgetMs : 0;

  const baseOrder = orderMoves(legal);
  const orderedRoot = immediateWins.length
    ? [...immediateWins, ...baseOrder.filter(c => !immediateWins.includes(c))]
    : baseOrder;

  let committedScores = null;
  let committedBestCell = orderedRoot[0];
  let committedBestEval = -Infinity;

  for (let d = 1; d <= capDepth; d++) {
    const iterDeadline = d <= 2 ? 0 : deadline;
    const ctx = { nodes: 0, deadline: iterDeadline, sessionId, stopped: false };
    const iterScores = new Map();
    let iterBestCell = orderedRoot[0];
    let iterBestEval = -Infinity;

    for (const cell of orderedRoot) {
      if (abortRequested || sessionId !== activeSessionId) {
        ctx.stopped = true;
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

      // d >= 3 時，若上一層已確認這步會直接被下家順殺，沿用敗著分數加速搜尋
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
      } else if (is3p) {
        const vec = maxn3p(res.state, d - 1, ctx);
        sc = vec[targetPlayer];
      } else {
        sc = alphabeta(res.state, d - 1, -Infinity, Infinity, targetPlayer, ctx);
      }

      if (ctx.stopped) break;
      iterScores.set(cell, sc);
      if (sc > iterBestEval) {
        iterBestEval = sc;
        iterBestCell = cell;
      }
    }

    if (ctx.stopped) break;

    committedScores = iterScores;
    committedBestCell = iterBestCell;
    committedBestEval = iterBestEval;

    if (iterDeadline > 0 && performance.now() >= iterDeadline) break;
  }

  return {
    bestCell: committedBestCell,
    bestEval: Number.isFinite(committedBestEval) ? committedBestEval : 0,
    scores: committedScores || scores,
    immediateWins
  };
}

function handleAnalyzeGame(reqId, payload) {
  const { modeId, h, targetPlayer, sessionId } = payload;
  const replay = replayHistory(modeId, h, { recordTimeline: true });
  if (!replay.valid) {
    return { report: { valid: false, targetPlayer, moves: [], blunders: 0, missedWins: 0, inaccuracies: 0, accuracy: 0 } };
  }

  const cfg = CONFIG?.AI_PROFILES?.analysis || { maxDepth: 4, timeBudgetMs: 240 };
  const timeline = replay.timeline;
  const deltas = replay.deltas;
  const analyzedMoves = [];
  let blunders = 0;
  let missedWins = 0;
  let inaccuracies = 0;
  let goodMoves = 0;
  let totalTargetMoves = 0;

  const isMateWin = (sc) => sc > MATE_BOUND;
  const isMateLoss = (sc) => sc < -MATE_BOUND;

  for (let i = 0; i < deltas.length; i++) {
    if (abortRequested || sessionId !== activeSessionId) {
      return { report: { valid: false, cancelled: true, targetPlayer } };
    }
    const d = deltas[i];
    if (d.type !== 'move' || d.player !== targetPlayer) continue;

    totalTargetMoves++;
    const stateBefore = timeline[i];
    const evalRes = evaluateAllMoves(stateBefore, targetPlayer, {
      maxDepth: cfg.maxDepth || 4,
      timeBudgetMs: Math.max(240, cfg.timeBudgetMs || 240),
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
    let reason = '';

    // 同格或同分一律判好手，絕不出現「與正解相同卻判失誤」
    if (playedCell === bestCell || playedEval >= bestEval) {
      bestCell = playedCell;
      tag = 'good';
      goodMoves++;
    } else if (evalRes.immediateWins.length > 0 && !evalRes.immediateWins.includes(playedCell)) {
      bestCell = evalRes.immediateWins[0];
      tag = 'missed_win';
      reason = '錯過一步絕殺';
      missedWins++;
    } else if (isMateWin(bestEval) && !isMateWin(playedEval)) {
      tag = 'missed_win';
      reason = '錯過必勝路線';
      missedWins++;
    } else if (!isMateLoss(bestEval) && isMateLoss(playedEval)) {
      tag = 'blunder';
      reason = '漏擋對手致命連線';
      blunders++;
    } else if (loss >= 350) {
      tag = 'blunder';
      reason = '大幅流失局面優勢';
      blunders++;
    } else if (loss >= 150) {
      tag = 'inaccuracy';
      reason = '錯失較佳佔位或先手';
      inaccuracies++;
    } else {
      goodMoves++;
    }

    analyzedMoves.push({
      ply: i + 1,
      playedCell,
      bestCell,
      bestEval,
      playedEval,
      loss,
      tag,
      reason
    });
    self.postMessage({ reqId, type: 'PROGRESS', payload: { current: i + 1, total: deltas.length } });
  }

  const accuracy = totalTargetMoves > 0 ? Math.round((goodMoves / totalTargetMoves) * 100) : 100;
  return {
    report: {
      valid: true,
      targetPlayer,
      moves: analyzedMoves,
      blunders,
      missedWins,
      inaccuracies,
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
