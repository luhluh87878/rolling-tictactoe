/**
 * 部件五：非阻塞式極小化極大 / MaxN AI 與大師級覆盤推演 Worker (js/worker.js)
 * 版本：v3.9.0（三人局視界平衡、首步雙線聽牌客觀護欄、雙方必勝歸因、推演逆向豁免與加權精準度）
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

/* ---------- 輪轉順序感知 Zobrist 置換表（區分佇列新舊順位與禁下格） ---------- */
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

const TT_MAX_SIZE = 32000;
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

/* ---------- 結構化盤面評估（有效線段潛力 + 棋子剩餘壽命加權 + 葉節點威脅平滑） ---------- */
function analyzeBoardStructure(state, targetPlayer) {
  const is3p = state.modeId === 'ffa_3p';
  const lines = is3p ? LINES_3 : LINES_4;
  const winLen = is3p ? 3 : 4;
  const maxP = is3p ? 3 : 4;
  const aliveArr = Array.isArray(state.alive) ? state.alive : [];
  const queuesArr = Array.isArray(state.queues) ? state.queues : [];

  const cellLife = new Float32Array(25);
  let centerControl = 0;
  let lifeStability = 0;

  for (let p = 1; p < aliveArr.length; p++) {
    if (!aliveArr[p]) continue;
    const sign = p === targetPlayer ? 1 : -1;
    const q = Array.isArray(queuesArr[p]) ? queuesArr[p] : [];
    for (let idx = 0; idx < q.length; idx++) {
      const cell = q[idx];
      const isDoomedNext = q.length === maxP && idx === 0;
      const life = isDoomedNext ? 0.15 : (0.7 + 0.15 * idx);
      cellLife[cell] = life;
      centerControl += sign * (CENTER_BONUS[cell] || 0) * life;
      lifeStability += sign * (isDoomedNext ? -2 : idx + 1);
    }
  }

  let offensePotential = 0;
  let defenseBlock = 0;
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
      if (myCount === winLen - 1) offensePotential += 135 * myWeight;
      else if (myCount === winLen - 2) offensePotential += 38 * myWeight;
      else offensePotential += 10 * myWeight;
    }

    if (oppCount > 0 && myCount === 0 && !mixedOpp) {
      if (oppCount === winLen - 1) defenseBlock -= 150 * oppWeight;
      else if (oppCount === winLen - 2) defenseBlock -= 40 * oppWeight;
    }

    if (myCount === 1 && oppCount === winLen - 1 && !mixedOpp) {
      defenseBlock += 75;
    }
  }

  // 葉節點威脅平滑：輪到自己行動的聽牌為真威脅；非自己回合的聽牌在三人局會遭兩家圍堵，適度降權防視界騙分
  const myWinMoves = getWinningMoves(state, targetPlayer);
  let threatBonus = 0;
  if (myWinMoves.length > 0) {
    if (state.turn === targetPlayer) {
      threatBonus += 700;
    } else if (is3p) {
      threatBonus += myWinMoves.length >= 2 ? 220 : 140;
    } else {
      threatBonus += myWinMoves.length >= 2 ? 360 : 220;
    }
  }

  for (let p = 1; p < aliveArr.length; p++) {
    if (p === targetPlayer || !aliveArr[p]) continue;
    const oppWins = getWinningMoves(state, p);
    if (oppWins.length > 0) {
      if (state.turn === p) {
        threatBonus -= 720;
      } else if (is3p) {
        threatBonus -= oppWins.length >= 2 ? 250 : 155;
      } else {
        threatBonus -= oppWins.length >= 2 ? 380 : 240;
      }
    }
  }

  const total = Math.round(offensePotential + defenseBlock + centerControl * 4.5 + threatBonus);
  return {
    total,
    offensePotential,
    defenseBlock,
    centerControl,
    lifeStability,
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
    return actor === rootPlayer
      ? MATE_SCORE - (state.ply + 1)
      : -MATE_SCORE + (state.ply + 1);
  }

  const alphaOrig = alpha;
  const ttKey = `${rootPlayer}_${computeZobristHash(state)}`;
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

  const isMax = actor === rootPlayer;
  const ordered = orderMoves(legal, ttMove);

  let bestScore = isMax ? -Infinity : Infinity;
  let bestMove = ordered[0];

  for (const cell of ordered) {
    const res = applyMove(state, cell);
    if (!res.valid) continue;
    const childScore = alphabeta(res.state, depth - 1, alpha, beta, rootPlayer, ctx);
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

  const finalScore = Number.isFinite(bestScore) ? bestScore : evaluateForPlayer(state, rootPlayer);
  if (!ctx.stopped) {
    const flag = finalScore <= alphaOrig ? 1 : (finalScore >= beta ? -1 : 0);
    ttSet(ttKey, { depth, score: finalScore, flag, bestMove });
  }
  return finalScore;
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

function searchBestMove(state, { maxDepth = 5, maxDepth3p = 4, timeBudgetMs = 400, sessionId = activeSessionId } = {}) {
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
  const capDepth = is3p ? maxDepth3p : maxDepth;

  for (let d = 1; d <= capDepth; d++) {
    let iterBestMove = bestMove;
    let iterBestScore = -Infinity;
    const winNow = getWinningMoves(state, rootPlayer).filter(c => legal.includes(c));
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
    lv1: { maxDepth: 1, maxDepth3p: 1, timeBudgetMs: 120, blunderRate: 0.65, mustBlockImmediate: false },
    lv2: { maxDepth: 2, maxDepth3p: 2, timeBudgetMs: 220, blunderRate: 0.28, mustBlockImmediate: false },
    lv3: { maxDepth: 4, maxDepth3p: 3, timeBudgetMs: 450, blunderRate: 0.06, mustBlockImmediate: true },
    lv4: { maxDepth: 6, maxDepth3p: 4, timeBudgetMs: 700, blunderRate: 0, mustBlockImmediate: true },
    lv5: { maxDepth: 9, maxDepth3p: 5, timeBudgetMs: 1100, blunderRate: 0, mustBlockImmediate: true }
  };
  const profile = CONFIG?.AI_PROFILES?.[profileKey] || fallbackProfiles[profileKey] || fallbackProfiles.lv2;

  const legal = getLegalMoves(state);
  if (legal.length === 0) return { bestMove: -1, evalScore: 0, mateInPlies: null };

  const myPlayer = state.turn;
  const myWinMoves = getWinningMoves(state, myPlayer).filter(c => legal.includes(c));
  if (myWinMoves.length > 0) {
    return { bestMove: myWinMoves[0], evalScore: MATE_SCORE - (state.ply + 1), mateInPlies: 1 };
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

  const seed = (state.ply * 1315423911 + legal.length * 2654435761) >>> 0;
  const rand = ((seed ^ (seed >>> 16)) % 1000) / 1000;
  if (profile.blunderRate > 0 && rand < profile.blunderRate) {
    return { bestMove: legal[seed % legal.length], evalScore: 0, mateInPlies: null };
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
    maxDepth: profile.maxDepth,
    maxDepth3p: profile.maxDepth3p ?? Math.min(profile.maxDepth, 4),
    timeBudgetMs: profile.timeBudgetMs,
    sessionId
  });
  return { bestMove: searchRes.bestMove, evalScore: searchRes.score, mateInPlies: searchRes.mateInPlies };
}

/* ==========================================================================
 * 確定性雙路線推演器（最多延伸 8 半手，產出逐步狀態鏈與戰術標籤）
 * ========================================================================== */
function rolloutVariation(stateBefore, firstCell, targetPlayer, maxHalfSteps = 8) {
  const steps = [];
  let curState = stateBefore;
  let nextMove = firstCell;

  for (let s = 0; s < maxHalfSteps; s++) {
    if (!curState || curState.status !== 'playing') break;
    const actor = curState.turn;

    if (s > 0) {
      const legal = getLegalMoves(curState);
      if (legal.length === 0) break;
      const winNow = getWinningMoves(curState, actor).filter(c => legal.includes(c));
      if (winNow.length > 0) {
        nextMove = winNow[0];
      } else {
        const oppOrder = getOpponentsInTurnOrder(curState, actor);
        let blockMove = -1;
        for (const opp of oppOrder) {
          const oppW = getWinningMoves(curState, opp).filter(c => legal.includes(c));
          if (oppW.length > 0) {
            blockMove = oppW[0];
            break;
          }
        }
        if (blockMove >= 0) {
          nextMove = blockMove;
        } else {
          const sr = searchBestMove(curState, { maxDepth: 6, maxDepth3p: 4, timeBudgetMs: 110 });
          nextMove = sr.bestMove >= 0 ? sr.bestMove : legal[0];
        }
      }
    }

    const res = applyMove(curState, nextMove);
    if (!res.valid) break;
    curState = res.state;

    const expiredCell = res.delta?.expiredCell ?? -1;
    const postWinMoves = curState.status === 'playing' ? getWinningMoves(curState, actor) : [];

    let eventTag = '';
    if (curState.status === 'won') {
      eventTag = actor === targetPlayer ? '連成必勝' : '對手連線';
    } else if (postWinMoves.length >= 2) {
      eventTag = '雙線聽牌';
    } else if (postWinMoves.length === 1) {
      eventTag = '聽牌';
    } else if (expiredCell >= 0) {
      eventTag = `消${formatCoord(expiredCell)}`;
    }

    steps.push({
      step: s + 1,
      player: actor,
      isSelf: actor === targetPlayer,
      cell: nextMove,
      coord: formatCoord(nextMove),
      expiredCell,
      expiredCoord: expiredCell >= 0 ? formatCoord(expiredCell) : '',
      event: eventTag,
      threatCount: postWinMoves.length,
      state: curState
    });

    if (curState.status !== 'playing') break;
  }

  const endState = steps.length > 0 ? steps[steps.length - 1].state : stateBefore;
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

  return { steps, endState, endStruct, outcomeLabel };
}

/* ---------- 單一事實來源白話診斷生成器（含推演逆向豁免、雙方必勝歸因與首步客觀護欄） ---------- */
function diagnoseMoveCausal(stateBefore, firstDelta, bestCell, playedCell, immediateWins, targetPlayer) {
  const bestRoll = rolloutVariation(stateBefore, bestCell, targetPlayer, 8);
  const playedRoll = rolloutVariation(stateBefore, playedCell, targetPlayer, 8);

  const bestWins = bestRoll.endState.status === 'won' && bestRoll.endState.winner === targetPlayer;
  const playedWins = playedRoll.endState.status === 'won' && playedRoll.endState.winner === targetPlayer;
  const bestLoses = bestRoll.endState.status === 'won' && bestRoll.endState.winner !== targetPlayer;
  const playedLoses = playedRoll.endState.status === 'won' && playedRoll.endState.winner !== targetPlayer;

  // 【逆向豁免 1】8 半手推演證明實戰反而能贏（而推薦步未贏），或實戰贏得一樣快／更快 -> 直接改判好手
  if (immediateWins.length === 0) {
    if (playedWins && !bestWins) {
      return { tag: 'good', reason: '', bestRoll, playedRoll };
    }
    if (bestWins && playedWins && playedRoll.steps.length <= bestRoll.steps.length + 1) {
      return { tag: 'good', reason: '', bestRoll, playedRoll };
    }
    // 【逆向豁免 2】雙方都未分出勝負，但 8 半手推演顯示實戰局面並不遜於推薦步 -> 撤銷警告改判好手
    if (!bestWins && !playedWins && !bestLoses && !playedLoses) {
      if (playedRoll.endStruct.total >= bestRoll.endStruct.total - 25) {
        return { tag: 'good', reason: '', bestRoll, playedRoll };
      }
    }
  }

  // 保證「正解路線」終局結論在邏輯上絕不遜於「實戰路線」
  if (bestRoll.endState.status === 'playing' && playedRoll.endState.status === 'playing') {
    if (bestRoll.endStruct.total < playedRoll.endStruct.total) {
      bestRoll.outcomeLabel = playedRoll.outcomeLabel === '失去中心與先手，轉入被動防守'
        ? '局勢均衡，保有輪轉攻守彈性'
        : playedRoll.outcomeLabel;
    }
  }

  // 1. 錯失一步絕殺
  if (immediateWins.length > 0 && !immediateWins.includes(playedCell)) {
    return {
      tag: 'missed_win',
      reason: `錯失一步絕殺（直接落子 ${formatCoord(bestCell)} 即可連成一線）`,
      bestRoll,
      playedRoll
    };
  }

  // 2. 雙方推演皆必勝，但實戰多花了至少 2 半手（絕不套用「錯失雙線／失去先手」等矛盾理由）
  if (bestWins && playedWins) {
    return {
      tag: 'slower_win',
      reason: `可更早鎖定勝局（改下 ${formatCoord(bestCell)} 可在 ${bestRoll.steps.length} 手內更快結束對局）`,
      bestRoll,
      playedRoll
    };
  }

  // 3. 正解推演直接連成一線獲勝，實戰卻沒有
  if (bestWins && !playedWins) {
    return {
      tag: 'missed_win',
      reason: `錯失必勝攻勢（改下 ${formatCoord(bestCell)} 可在 ${bestRoll.steps.length} 手內強制連線）`,
      bestRoll,
      playedRoll
    };
  }

  // 4. 實戰推演被對手連線擊敗，而正解可以守住
  if (playedLoses && !bestLoses) {
    const expiredCell = firstDelta?.expiredCell ?? -1;
    const oppWinLine = Array.isArray(playedRoll.endState.winLine) ? playedRoll.endState.winLine : [];
    if (expiredCell >= 0 && oppWinLine.includes(expiredCell)) {
      return {
        tag: 'blunder',
        reason: `忽略場上最舊棋子（${formatCoord(expiredCell)}）即將消失，防線露空遭對手反殺`,
        bestRoll,
        playedRoll
      };
    }
    return {
      tag: 'blunder',
      reason: `漏擋對手即將成形的致命連線，改下 ${formatCoord(bestCell)} 可化解危機`,
      bestRoll,
      playedRoll
    };
  }

  // 5. 局部優勢流失：套用「首步客觀事實護欄」，杜絕實戰已雙線聽牌卻被罵進攻連貫性弱
  const bFirst = bestRoll.steps[0];
  const pFirst = playedRoll.steps[0];
  const bFirstDouble = (bFirst?.threatCount || 0) >= 2;
  const pFirstDouble = (pFirst?.threatCount || 0) >= 2;

  const bS = bestRoll.endStruct;
  const pS = playedRoll.endStruct;
  const structDiff = Math.max(0, bS.total - pS.total);
  const tag = structDiff >= 360 ? 'blunder' : 'inaccuracy';

  const dOffense = bS.offensePotential - pS.offensePotential;
  const dDefense = bS.defenseBlock - pS.defenseBlock;
  const dCenter = (bS.centerControl - pS.centerControl) * 4.5;
  const dLife = (bS.lifeStability - pS.lifeStability) * 28;

  let reason = `改下 ${formatCoord(bestCell)} 在後續輪轉中的攻守銜接更緊湊`;
  if (pFirstDouble) {
    // 實戰第一步本身已經形成雙線聽牌，強制鎖定僅比較位置或防守細節
    if (dCenter > 25) {
      reason = `雖已形成雙線聽牌，但改下 ${formatCoord(bestCell)} 對中心要點的控制更穩固`;
    } else if (dDefense > 45) {
      reason = `雖已形成雙線聽牌，但改下 ${formatCoord(bestCell)} 能更有效限制對手連線`;
    } else {
      reason = `雖同樣形成雙線聽牌，但改下 ${formatCoord(bestCell)} 在後續輪轉中的陣型支點更穩固`;
    }
  } else if (bFirstDouble) {
    reason = `錯失雙線聽牌機會，改下 ${formatCoord(bestCell)} 可同時在兩條線上施壓`;
  } else if ((bFirst?.threatCount || 0) === 1 && (pFirst?.threatCount || 0) === 0) {
    reason = `喪失聽牌先手，改下 ${formatCoord(bestCell)} 可直接逼迫對手防守`;
  } else if (bS.myThreatCount >= 2 && pS.myThreatCount < 2) {
    reason = `後續未能維持雙線牽制，將進攻主動權拱手讓人`;
  } else if (dLife >= dOffense && dLife >= dCenter && dLife >= dDefense && dLife > 40) {
    reason = `過度依賴即將消失的舊子，導致後續陣型支點不穩`;
  } else if (dCenter >= dOffense && dCenter >= dDefense && dCenter > 35) {
    reason = `讓出多線交會的中心與內圈要點，後續攻守受限`;
  } else if (dDefense >= dOffense && dDefense > 60) {
    reason = `未能及時切斷對手的連線延伸，讓對手輕鬆擴張陣型`;
  } else if (dOffense > 60) {
    reason = `進攻連貫性較弱，未能與場上活子形成多線牽制`;
  }

  return { tag, reason, bestRoll, playedRoll };
}

/**
 * 分層同步全合法步評估器（大師級深度，確保所有候選步在同一完成深度下公平比較）
 */
function evaluateAllMoves(stateBefore, targetPlayer, { maxDepth = 9, maxDepth3p = 6, timeBudgetMs = 1200, sessionId = activeSessionId } = {}) {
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
  const capDepth = is3p ? maxDepth3p : maxDepth;
  const deadline = timeBudgetMs > 0 ? performance.now() + timeBudgetMs : 0;

  const baseOrder = orderMoves(legal);
  const orderedRoot = immediateWins.length
    ? [...immediateWins, ...baseOrder.filter(c => !immediateWins.includes(c))]
    : baseOrder;

  let committedScores = null;
  let committedBestCell = orderedRoot[0];
  let committedBestEval = -Infinity;

  for (let d = 1; d <= capDepth; d++) {
    const iterDeadline = d <= 3 ? 0 : deadline;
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
    return { report: { valid: false, targetPlayer, moves: [], blunders: 0, missedWins: 0, inaccuracies: 0, slowerWins: 0, accuracy: 0 } };
  }

  const cfg = CONFIG?.AI_PROFILES?.analysis || { maxDepth: 9, maxDepth3p: 6, timeBudgetMs: 1200 };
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

    totalTargetMoves++;
    const stateBefore = timeline[i];
    const evalRes = evaluateAllMoves(stateBefore, targetPlayer, {
      maxDepth: cfg.maxDepth || 9,
      maxDepth3p: Math.max(6, cfg.maxDepth3p || 6),
      timeBudgetMs: Math.max(1200, cfg.timeBudgetMs || 1200),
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
    let pvBest = null;
    let pvPlayed = null;

    if (playedCell === bestCell || playedEval >= bestEval || (loss < minInaccLoss && !(evalRes.immediateWins.length > 0 && !evalRes.immediateWins.includes(playedCell)))) {
      bestCell = playedCell;
      tag = 'good';
      goodMoves++;
      accuracyPoints += 1.0;
    } else {
      if (evalRes.immediateWins.length > 0 && !evalRes.immediateWins.includes(playedCell)) {
        bestCell = evalRes.immediateWins[0];
      }
      const diag = diagnoseMoveCausal(stateBefore, d, bestCell, playedCell, evalRes.immediateWins, targetPlayer);
      if (diag.tag === 'good') {
        bestCell = playedCell;
        tag = 'good';
        goodMoves++;
        accuracyPoints += 1.0;
      } else {
        tag = diag.tag;
        reason = diag.reason;
        pvBest = {
          outcome: diag.bestRoll.outcomeLabel,
          steps: diag.bestRoll.steps
        };
        pvPlayed = {
          outcome: diag.playedRoll.outcomeLabel,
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
      reason,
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
