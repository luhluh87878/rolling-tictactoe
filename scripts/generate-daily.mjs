import fs from 'node:fs';
import {
  createInitialState,
  applyMove,
  getLegalMoves,
  getWinningMoves,
  hasImmediateThreat
} from '../js/engine.js';

const MATE_SCORE = 100000;
const CENTER_ORDER = [
  12, 6, 7, 8, 11, 13, 16, 17, 18,
  2, 10, 14, 22, 1, 3, 5, 9, 15, 19, 21, 23,
  0, 4, 20, 24
];
const MOVE_RANK_MAP = (() => {
  const m = new Uint8Array(25);
  for (let i = 0; i < CENTER_ORDER.length; i++) m[CENTER_ORDER[i]] = i;
  return m;
})();

function getTaiwanDateKey(nowMs = Date.now()) {
  const twMs = nowMs + 8 * 3_600_000;
  const d = new Date(twMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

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

// 依權重決定今日目標星級：1★(35%) > 2★(28%) > 3★(20%) > 4★(12%) > 5★(5%)
function pickWeightedTargetStars(dateKey) {
  const roll = hashString32(`rolling_ttt_star_weight_${dateKey}`) % 100;
  if (roll < 35) return 1;
  if (roll < 63) return 2;
  if (roll < 83) return 3;
  if (roll < 95) return 4;
  return 5;
}

function orderMoves(moves) {
  return moves.slice().sort((a, b) => MOVE_RANK_MAP[a] - MOVE_RANK_MAP[b]);
}

function encodeKey(state) {
  return `${state.turn}|${state.queues[1].join(',')}|${state.queues[2].join(',')}`;
}

function puzzleMinimaxExact(state, remainPlies, alpha, beta, memo) {
  if (state.status === 'won') {
    return state.winner === 1 ? MATE_SCORE - state.ply : -MATE_SCORE + state.ply;
  }
  if (state.status === 'draw' || remainPlies <= 0) return 0;

  const memoKey = `${remainPlies}|${encodeKey(state)}`;
  const cached = memo.get(memoKey);
  if (cached !== undefined) return cached;

  const legal = getLegalMoves(state);
  if (!legal.length) return 0;

  if (state.turn === 1) {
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

    const forcing = [];
    const quiet = [];
    for (const c of orderMoves(legal)) {
      const res = applyMove(state, c);
      if (!res.valid) continue;
      const threats = getWinningMoves(res.state, 1);
      if (threats.length > 0) {
        forcing.push({ nextState: res.state, threatCount: threats.length });
      } else if (remainPlies <= 7) {
        quiet.push({ nextState: res.state });
      }
    }

    forcing.sort((a, b) => b.threatCount - a.threatCount);
    const candidates = remainPlies <= 7 ? [...forcing, ...quiet.slice(0, 6)] : forcing;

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
    const win2 = getWinningMoves(state, 2).filter(c => legal.includes(c));
    if (win2.length > 0) {
      const val = -MATE_SCORE + (state.ply + 1);
      memo.set(memoKey, val);
      return val;
    }

    const p1Threats = getWinningMoves(state, 1);
    if (p1Threats.length >= 2) {
      const val = MATE_SCORE - (state.ply + 2);
      memo.set(memoKey, val);
      return val;
    }

    const defenseCells = p1Threats.length === 1
      ? p1Threats.filter(c => legal.includes(c))
      : orderMoves(legal);

    if (!defenseCells.length) {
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
  if (!legal.length) return { bestMove: -1, mateInPlies: null, winningFirstMoves: 0 };

  const memo = new Map();
  let bestMove = -1;
  let bestScore = -Infinity;
  let winningFirstMoves = 0;

  for (const cell of orderMoves(legal)) {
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
    return { bestMove, mateInPlies: Math.max(1, winPly - state.ply), winningFirstMoves };
  }
  return { bestMove: -1, mateInPlies: null, winningFirstMoves: 0 };
}

const FALLBACK_BANK = [
  { title: '過期解封雙殺', setupMoves: [20, 5, 12, 0, 6, 2, 7, 24] },
  { title: '輪轉時間差', setupMoves: [4, 21, 12, 20, 16, 22, 17, 0] },
  { title: '四步連環迫殺', setupMoves: [24, 15, 20, 5, 12, 0, 6, 2, 7, 19] },
  { title: '五步時空輪轉', setupMoves: [2, 10, 24, 15, 20, 5, 12, 0, 6, 2, 7, 19] }
];

function generateDailyPuzzleForDate(dateKey) {
  const targetStars = pickWeightedTargetStars(dateKey);
  const seed = hashString32(`rolling_ttt_cloud_${dateKey}`);
  const rng = createMulberry32(seed);

  const titlesByStars = {
    1: ['三步輪轉殺', '雙重解封', '過期時間差'],
    2: ['四步連環殺', '時空置換', '借刀迫殺'],
    3: ['五步深算', '連鎖淘汰', '中腹封鎖'],
    4: ['六步布局', '逆轉輪迴', '極限迫殺'],
    5: ['七步終局', '神之一手', '無盡輪轉']
  };

  let bestFallback = null;
  const deadline = Date.now() + 18_000; // 雲端充足演算時間：18 秒

  while (Date.now() < deadline) {
    let st = createInitialState('classic_1v1');
    const setupMoves = [];
    const setupPlies = 8 + Math.floor(rng() * 6) * 2; // 8..18 半手
    let ok = true;

    for (let p = 0; p < setupPlies; p++) {
      const legal = getLegalMoves(st);
      if (!legal.length) { ok = false; break; }
      const weighted = [];
      for (const cell of legal) {
        const rank = MOVE_RANK_MAP[cell];
        const w = rank < 9 ? 6 : rank < 13 ? 3 : 1;
        for (let k = 0; k < w; k++) weighted.push(cell);
      }
      const chosen = weighted[Math.floor(rng() * weighted.length)];
      const res = applyMove(st, chosen);
      if (!res.valid || res.state.status !== 'playing') { ok = false; break; }
      st = res.state;
      setupMoves.push(chosen);
    }

    if (!ok || st.status !== 'playing' || st.turn !== 1) continue;
    if (hasImmediateThreat(st, 1) || hasImmediateThreat(st, 2)) continue;

    const solve = solvePuzzleExact(st, 13);
    if (!solve.mateInPlies || solve.mateInPlies < 5 || solve.mateInPlies > 13) continue;
    if (solve.winningFirstMoves > 2) continue;

    const stepsToWin = Math.ceil(solve.mateInPlies / 2);
    const stars = Math.max(1, Math.min(5, stepsToWin - 2));
    const pool = titlesByStars[stars] || ['輪轉殘局'];
    const candidate = {
      id: `daily_${dateKey}`,
      dateKey,
      targetStars,
      title: pool[seed % pool.length],
      stars,
      stepsToWin,
      plies: solve.mateInPlies,
      bestFirstMove: solve.bestMove,
      setupMoves,
      generatedAt: new Date().toISOString()
    };

    if (stars === targetStars) {
      return candidate;
    }
    if (!bestFallback || Math.abs(candidate.stars - targetStars) < Math.abs(bestFallback.stars - targetStars)) {
      bestFallback = candidate;
    }
  }

  if (bestFallback) return bestFallback;

  const tpl = FALLBACK_BANK[seed % FALLBACK_BANK.length];
  let st = createInitialState('classic_1v1');
  for (const m of tpl.setupMoves) st = applyMove(st, m).state;
  const solve = solvePuzzleExact(st, 13);
  const plies = Math.max(5, solve.mateInPlies || 5);
  const stepsToWin = Math.ceil(plies / 2);
  const stars = Math.max(1, Math.min(5, stepsToWin - 2));

  return {
    id: `daily_${dateKey}`,
    dateKey,
    targetStars,
    title: tpl.title,
    stars,
    stepsToWin,
    plies,
    bestFirstMove: solve.bestMove,
    setupMoves: tpl.setupMoves,
    generatedAt: new Date().toISOString()
  };
}

const dateKey = getTaiwanDateKey();
const puzzle = generateDailyPuzzleForDate(dateKey);
fs.writeFileSync('daily_puzzle.json', JSON.stringify(puzzle, null, 2) + '\n', 'utf8');
console.log(`[DailyPuzzle] Generated ${dateKey}: ${puzzle.title} (${puzzle.stars}★, ${puzzle.stepsToWin} steps)`);
