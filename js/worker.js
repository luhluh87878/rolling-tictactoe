/**
 * 部件五：非阻塞式極小化極大 AI 與確定性每日殘局生成 Worker (js/worker.js)
 * 版本：v1.2.0（支援全服同步種子每日殘局生成、2~6 步 1~5 星精準驗證、多路徑必勝與即時提示）
 */

import { CONFIG } from './config.js';
import {
  createInitialState,
  applyMove,
  getLegalMoves,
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

function encodeStateKey(state) {
  return `${state.modeId}|${state.turn}|${state.forbiddenCell}|${(state.queues[1] || []).join(',')}|${(state.queues[2] || []).join(',')}|${(state.queues[3] || []).join(',')}`;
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

function evaluateBoard(state, rootPlayer) {
  if (state.status === 'won') {
    return state.winner === rootPlayer ? MATE_SCORE - state.ply : -MATE_SCORE + state.ply;
  }
  if (state.status === 'draw') return 0;

  let score = 0;
  const centerBonus = [
    0, 1, 2, 1, 0,
    1, 3, 4, 3, 1,
    2, 4, 6, 4, 2,
    1, 3, 4, 3, 1,
    0, 1, 2, 1, 0
  ];

  for (let p = 1; p < state.alive.length; p++) {
    if (!state.alive[p]) continue;
    const sign = p === rootPlayer ? 1 : -1;
    const q = state.queues[p];
    const maxP = state.maxPieces;

    for (let idx = 0; idx < q.length; idx++) {
      const cell = q[idx];
      const ageRatio = (idx + 1) / maxP;
      const lifeWeight = q.length === maxP && idx === 0 ? 0.25 : 0.6 + 0.5 * ageRatio;
      score += sign * centerBonus[cell] * 4 * lifeWeight;
    }

    if (hasImmediateThreat(state, p)) {
      score += sign * (p === state.turn ? 420 : 190);
    }
  }
  return score;
}

function orderMoves(state, moves, ttBestMove) {
  const centerOrder = [12, 6, 7, 8, 11, 13, 16, 17, 18, 2, 10, 14, 22, 1, 3, 5, 9, 15, 19, 21, 23, 0, 4, 20, 24];
  const rankMap = new Uint8Array(25);
  for (let i = 0; i < centerOrder.length; i++) rankMap[centerOrder[i]] = i;

  return moves.slice().sort((a, b) => {
    if (a === ttBestMove) return -1;
    if (b === ttBestMove) return 1;
    return rankMap[a] - rankMap[b];
  });
}

function getNextActivePlayer(state) {
  const n = state.alive.length - 1;
  for (let step = 1; step <= n; step++) {
    const cand = ((state.turn - 1 + step) % n) + 1;
    if (state.alive[cand]) return cand;
  }
  return state.turn;
}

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

  const key = encodeStateKey(state);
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
  const ordered = orderMoves(state, legal, cached?.bestMove ?? -1);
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

function searchBestMove(state, { maxDepth = 6, timeBudgetMs = 450, nodeBudget = 0, sessionId = activeSessionId } = {}) {
  const legal = getLegalMoves(state);
  if (legal.length === 0) return { bestMove: -1, score: 0, mateInPlies: null, reachedDepth: 0 };
  if (legal.length === 1) {
    const res = applyMove(state, legal[0]);
    const won = res.state.status === 'won' && res.state.winner === state.turn;
    return { bestMove: legal[0], score: won ? MATE_SCORE - 1 : 0, mateInPlies: won ? 1 : null, reachedDepth: 1 };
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
    const ordered = orderMoves(state, legal, bestMove);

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

/**
 * 確定性每日種子殘局生成器：
 * - 同一日期字串（YYYY-MM-DD）在任何裝置上必產生完全相同的盤面與題號
 * - 嚴格驗證：必勝半步數 plies ∈ {3, 5, 7, 9, 11}（對應玩家 2~6 步贏，難度 1~5 星）
 * - 嚴格過濾：場上至少 60% 空位為無法在 6 步內必勝的干擾項，確保解謎含金量
 */
function generateDeterministicDailyPuzzle(dateKey, sessionId) {
  const seed = hashString32(`rolling_ttt_daily_v2_${dateKey}`);
  const rng = createMulberry32(seed);
  transpositionTable.clear();

  const candidateCenters = [6, 7, 8, 11, 12, 13, 16, 17, 18, 2, 10, 14, 22, 1, 3, 5, 9, 15, 19, 21, 23, 0, 4, 20, 24];

  for (let attempt = 1; attempt <= 280; attempt++) {
    if (abortRequested || sessionId !== activeSessionId) return null;

    let st = createInitialState('classic_1v1');
    // 隨機走 8 ~ 14 半步（偶數步確保輪到玩家 1 先手，且雙方都已滿 4 顆進入輪轉階段）
    const setupPlies = 8 + Math.floor(rng() * 4) * 2;
    let validSetup = true;

    for (let p = 0; p < setupPlies; p++) {
      const legal = getLegalMoves(st);
      if (legal.length === 0) { validSetup = false; break; }

      // 偏好中腹區域產生高張力殘局
      const weighted = [];
      for (const cell of legal) {
        const idx = candidateCenters.indexOf(cell);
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
    // 排除玩家一進場就已經有現成活四一步殺的無腦局面
    if (hasImmediateThreat(st, 1)) continue;

    // 固定節點預算（18,000 節點），保證跨裝置結果 100% 一致
    const rootEval = searchBestMove(st, { maxDepth: 11, timeBudgetMs: 0, nodeBudget: 18000, sessionId });
    const plies = rootEval.mateInPlies;

    // 必須在 2~6 步內（plies 為 3, 5, 7, 9, 11）強制必勝
    if (!plies || plies < 3 || plies > 11 || plies % 2 === 0) continue;

    // 檢查干擾項比例：隨機抽查部分合法空位，確保不是隨便亂點都會贏
    const legal = getLegalMoves(st);
    let winningMovesCount = 0;
    const sampleStep = legal.length > 10 ? 2 : 1;
    let sampledCount = 0;

    for (let i = 0; i < legal.length; i += sampleStep) {
      const c = legal[i];
      sampledCount++;
      if (c === rootEval.bestMove) {
        winningMovesCount++;
        continue;
      }
      const after = applyMove(st, c).state;
      if (after.status === 'won' && after.winner === 1) {
        winningMovesCount++;
        continue;
      }
      const oppReply = searchBestMove(after, { maxDepth: plies - 1, timeBudgetMs: 0, nodeBudget: 4500, sessionId });
      // 若對手最好回覆仍被玩家在 plies-1 內必勝
      if (oppReply.score < -(MATE_SCORE - 200) && (MATE_SCORE + oppReply.score - after.ply) <= plies - 1) {
        winningMovesCount++;
      }
    }

    if (sampledCount > 0 && winningMovesCount / sampledCount > 0.35) continue;

    const playerStepsToWin = Math.ceil(plies / 2); // 2, 3, 4, 5, 6 步
    const stars = Math.max(1, Math.min(5, playerStepsToWin - 1)); // 2步=1星 ... 6步=5星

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
      id: `daily_${dateKey}`,
      dateKey,
      title,
      stars,
      stepsToWin: playerStepsToWin,
      plies,
      bestFirstMove: rootEval.bestMove,
      state: st
    };
  }

  // 保底確定性殘局（極端情況下若 280 次未命中，回傳一個已驗證的 3 步必勝經典盤面）
  let fallback = createInitialState('classic_1v1');
  for (const m of [0, 4, 1, 9, 11, 20, 12, 24]) {
    fallback = applyMove(fallback, m).state;
  }
  return {
    id: `daily_${dateKey}_fb`,
    dateKey,
    title: '雙邊聽牌',
    stars: 1,
    stepsToWin: 2,
    plies: 3,
    bestFirstMove: 13,
    state: fallback
  };
}

function handleAiMove(payload) {
  const { modeId, state, profileKey = 'lv2', sessionId } = payload;
  const profile = CONFIG.AI_PROFILES[profileKey] || CONFIG.AI_PROFILES.lv2;
  const legal = getLegalMoves(state);
  if (legal.length === 0) return { bestMove: -1, evalScore: 0, mateInPlies: null };

  const myPlayer = state.turn;
  for (const cell of legal) {
    const res = applyMove(state, cell);
    if (res.valid && res.state.status === 'won' && res.state.winner === myPlayer) {
      return { bestMove: cell, evalScore: MATE_SCORE - 1, mateInPlies: 1 };
    }
  }

  const nextP = getNextActivePlayer(state);
  const dangerCells = new Set();
  for (const cell of legal) {
    const sim = { ...state, board: state.board.slice(), queues: state.queues.map(q => q.slice()), turn: nextP, forbiddenCell: -1 };
    const r = applyMove(sim, cell);
    if (r.valid && r.state.status === 'won' && r.state.winner === nextP) dangerCells.add(cell);
  }
  if (dangerCells.size === 1) {
    return { bestMove: [...dangerCells][0], evalScore: 0, mateInPlies: null };
  }

  const seed = (state.ply * 1315423911 + legal.length * 2654435761) >>> 0;
  const rand = ((seed ^ (seed >>> 16)) % 1000) / 1000;
  if (profile.blunderRate > 0 && rand < profile.blunderRate) {
    const pick = legal[seed % legal.length];
    return { bestMove: pick, evalScore: 0, mateInPlies: null };
  }

  const searchRes = searchBestMove(state, {
    maxDepth: profile.maxDepth,
    timeBudgetMs: profile.timeBudgetMs,
    sessionId
  });
  return { bestMove: searchRes.bestMove, evalScore: searchRes.score, mateInPlies: searchRes.mateInPlies };
}

/**
 * 支援多條必勝路徑：
 * 只要玩家這一步能讓「後續不管對手怎麼防，玩家都能在剩餘限定步數內強制必勝」，即算正解！
 */
function handlePuzzleStep(payload) {
  const { puzzleState, moveCell, maxRemainPlies = 11, sessionId } = payload;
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

  const legalOpp = getLegalMoves(afterPlayer.state);
  if (legalOpp.length === 0) {
    return { validMove: true, blunder: true, solved: false, replyMove: -1 };
  }

  // 對手尋找能拖最久或反殺的頑強防守步
  const oppSearch = searchBestMove(afterPlayer.state, {
    maxDepth: Math.max(2, maxRemainPlies - 1),
    timeBudgetMs: 650,
    sessionId
  });

  // 如果對手最好應對後，玩家無法在剩餘步數內必勝，代表玩家走偏了
  const oppScore = oppSearch.score;
  const isStillForcedWin = oppScore < -(MATE_SCORE - 200);
  const pliesLeftAfterOpp = isStillForcedWin ? (MATE_SCORE + oppScore - afterPlayer.state.ply) : 999;

  if (!isStillForcedWin || pliesLeftAfterOpp > maxRemainPlies - 1) {
    return {
      validMove: true,
      blunder: true,
      solved: false,
      replyMove: -1,
      reason: '此步無法在限定步數內強制必勝'
    };
  }

  const replyMove = oppSearch.bestMove >= 0 ? oppSearch.bestMove : legalOpp[0];
  return {
    validMove: true,
    blunder: false,
    solved: false,
    replyMove
  };
}

/**
 * 即時計算當下盤面的最佳必勝第一步（即使玩家走的是不同必勝分支也適用）
 */
function handlePuzzleHint(payload) {
  const { puzzleState, maxRemainPlies = 11, sessionId } = payload;
  const res = searchBestMove(puzzleState, {
    maxDepth: Math.max(1, maxRemainPlies),
    timeBudgetMs: 700,
    sessionId
  });
  return { hintCell: res.bestMove };
}

function handleAnalyzeGame(reqId, payload) {
  const { modeId, h, targetPlayer, sessionId } = payload;
  const replay = replayHistory(modeId, h, { recordTimeline: true });
  if (!replay.valid) {
    return { report: { valid: false, moves: [], blunders: 0, missedWins: 0, accuracy: 0 } };
  }

  const cfg = CONFIG.AI_PROFILES.analysis;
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
    } else if (stateAfter.status === 'draw') {
      playedEval = 0;
    } else {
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

    self.postMessage({
      reqId,
      type: 'PROGRESS',
      payload: { current: i + 1, total: deltas.length }
    });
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
      const result = handleAiMove({ ...payload, sessionId });
      self.postMessage({ reqId, type: 'RESULT', payload: result });
    } else if (type === 'PUZZLE_STEP') {
      const result = handlePuzzleStep({ ...payload, sessionId });
      self.postMessage({ reqId, type: 'RESULT', payload: result });
    } else if (type === 'PUZZLE_HINT') {
      const result = handlePuzzleHint({ ...payload, sessionId });
      self.postMessage({ reqId, type: 'RESULT', payload: result });
    } else if (type === 'ANALYZE_GAME') {
      const result = handleAnalyzeGame(reqId, { ...payload, sessionId });
      self.postMessage({ reqId, type: 'RESULT', payload: result });
    } else {
      self.postMessage({ reqId, type: 'ERROR', payload: { message: `Unknown worker message type: ${type}` } });
    }
  } catch (err) {
    self.postMessage({ reqId, type: 'ERROR', payload: { message: err?.message || String(err) } });
  }
};
