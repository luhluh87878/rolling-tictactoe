/**
 * 部件三：背景搜尋引擎與題庫管線 (js/worker.js)
 * 版本：v1.0.2
 * 特性：
 * - 1v1 迭代加深 Negamax + Alpha-Beta + 路徑依賴保守置換表 (Zobrist TT) + 壽命加權靜態估值
 * - 三人混戰三層決策：即勝/順位防禦 -> 三元組 MaxN 搜尋（含 ply 狀態鍵） -> 淘汰轉兩人無縫切換
 * - 精確 FIFO 雙威脅剪枝（僅基於 getWinningMoves 模擬結果）
 * - 糾正模式預計算 (PRECOMPUTE)、賽後精準度分析 (ANALYZE_GAME)、每日一題防守驗證 (PUZZLE_STEP)
 */

import { CONFIG } from './config.js';
import {
  getGeometry,
  createInitialState,
  applyMove,
  getLegalMoves,
  getWinningMoves,
  replayHistory
} from './engine.js';

const INF = 1_000_000;
const WIN_SCORE = 100_000;
const TT_MAX_SIZE = 131_072; // 限制置换表上限防止行動裝置記憶體溢位

// TT Flag 常數
const TT_EXACT = 0;
const TT_LOWER = 1;
const TT_UPPER = 2;

let currentSessionId = '';
let activeReqId = 0;
const cancelledReqIds = new Set();

// 1v1 Zobrist 隨機表與置換表
const zobrist = initZobristTables();
const ttMap = new Map();
const precomputeCache = new Map(); // stateKey -> { depth, evals, bestMove, pvLine }

/**
 * 初始化 5x5 FIFO Zobrist 雜湊表（區分盤面與各玩家有序佇列 0..3 槽位）
 */
function initZobristTables() {
  let seed = 0x9e3779b9;
  const nextRand32 = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };

  // players 1..3, queueSlot 0..3, cell 0..24
  const slotTable = Array.from({ length: 4 }, () =>
    Array.from({ length: 4 }, () => {
      const arr = new Uint32Array(25);
      for (let c = 0; c < 25; c++) arr[c] = nextRand32();
      return arr;
    })
  );
  const turnTable = new Uint32Array([0, nextRand32(), nextRand32(), nextRand32()]);
  return { slotTable, turnTable };
}

function computeZobristHash(queues, turn) {
  let h = zobrist.turnTable[turn] || 0;
  for (let p = 1; p < queues.length; p++) {
    const q = queues[p];
    if (!q) continue;
    for (let idx = 0; idx < q.length; idx++) {
      h = (h ^ zobrist.slotTable[p][idx][q[idx]]) >>> 0;
    }
  }
  return h;
}

function clearSearchCaches() {
  ttMap.clear();
  precomputeCache.clear();
}

function yieldSlice() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function isAborted(reqId, sessionId) {
  return (
    cancelledReqIds.has(reqId) ||
    reqId !== activeReqId ||
    (sessionId && sessionId !== currentSessionId)
  );
}

/**
 * 內部高速可變棋盤（專供 1v1 搜尋樹原地 make/unmake，零記憶體配置）
 */
class FastBoard1v1 {
  constructor(state) {
    this.modeId = state.modeId;
    this.cfg = CONFIG.MODES[state.modeId];
    this.geo = getGeometry(state.modeId);
    this.board = state.board.slice();
    this.masks = state.masks.slice();
    this.q1 = state.queues[1].slice();
    this.q2 = state.queues[2].slice();
    this.queues = [null, this.q1, this.q2];
    this.turn = state.turn;
    this.ply = state.ply;
    this.repCounts = new Map(state.repetitionMap);
    this.historyStack = [];
    this.killer1 = new Int8Array(32).fill(-1);
    this.killer2 = new Int8Array(32).fill(-1);
    this.historyHeuristic = [
      null,
      new Int32Array(25),
      new Int32Array(25)
    ];
  }

  getStateKey() {
    return `3|${this.q1.join(',')};${this.q2.join(',')}|${this.turn}`;
  }

  getPathRepCount() {
    if (this.cfg.drawRepetition <= 0) return 0;
    return this.repCounts.get(this.getStateKey()) || 0;
  }

  makeMove(cell) {
    const p = this.turn;
    const q = this.queues[p];
    let expiredCell = -1;

    if (q.length >= this.cfg.maxPieces) {
      expiredCell = q.shift();
      this.board[expiredCell] = 0;
      this.masks[p] = (this.masks[p] & ~(1 << expiredCell)) >>> 0;
    }

    this.board[cell] = p;
    q.push(cell);
    this.masks[p] = (this.masks[p] | (1 << cell)) >>> 0;
    this.turn = p === 1 ? 2 : 1;
    this.ply += 1;

    // 檢查落子方是否直接連線
    let won = false;
    const pMask = this.masks[p];
    for (const lineIdx of this.geo.cellToLines[cell]) {
      const wMask = this.geo.winMasks[lineIdx];
      if ((pMask & wMask) === wMask) {
        won = true;
        break;
      }
    }

    let repKey = null;
    let prevRepCount = 0;
    let isRepDraw = false;

    if (!won && this.cfg.drawRepetition > 0) {
      repKey = this.getStateKey();
      prevRepCount = this.repCounts.get(repKey) || 0;
      const nextCount = prevRepCount + 1;
      this.repCounts.set(repKey, nextCount);
      if (nextCount >= this.cfg.drawRepetition) {
        isRepDraw = true;
      }
    }

    this.historyStack.push({ cell, expiredCell, repKey, prevRepCount });
    return { won, isRepDraw };
  }

  unmakeMove() {
    const rec = this.historyStack.pop();
    const prevTurn = this.turn === 1 ? 2 : 1;
    const q = this.queues[prevTurn];

    if (rec.repKey !== null) {
      if (rec.prevRepCount === 0) this.repCounts.delete(rec.repKey);
      else this.repCounts.set(rec.repKey, rec.prevRepCount);
    }

    const popped = q.pop();
    this.board[popped] = 0;
    this.masks[prevTurn] = (this.masks[prevTurn] & ~(1 << popped)) >>> 0;

    if (rec.expiredCell >= 0) {
      q.unshift(rec.expiredCell);
      this.board[rec.expiredCell] = prevTurn;
      this.masks[prevTurn] = (this.masks[prevTurn] | (1 << rec.expiredCell)) >>> 0;
    }

    this.turn = prevTurn;
    this.ply -= 1;
  }

  /**
   * 精確計算指定玩家當前的所有一步即勝格（嚴格遵守 FIFO 禁下原位）
   */
  getExactWinningMoves(player) {
    const q = this.queues[player];
    const doomed = q.length >= this.cfg.maxPieces ? q[0] : -1;
    let simMask = this.masks[player];
    if (doomed >= 0) simMask = (simMask & ~(1 << doomed)) >>> 0;

    const wins = [];
    for (let c = 0; c < this.geo.cellCount; c++) {
      if (this.board[c] !== 0) continue;
      const testMask = (simMask | (1 << c)) >>> 0;
      for (const lineIdx of this.geo.cellToLines[c]) {
        const wMask = this.geo.winMasks[lineIdx];
        if ((testMask & wMask) === wMask) {
          wins.push(c);
          break;
        }
      }
    }
    return wins;
  }

  /**
   * 壽命加權靜態估值（僅作為非終局葉節點啟發式，扣減瀕死最老棋子的潛力權重）
   */
  evaluateStatic() {
    const me = this.turn;
    const opp = me === 1 ? 2 : 1;
    const maxP = this.cfg.maxPieces;

    // 排除即將在下一手消失的最老棋子，避免高估依賴過期棋子的假線
    const myDoomed = this.queues[me].length >= maxP ? this.queues[me][0] : -1;
    const oppDoomed = this.queues[opp].length >= maxP ? this.queues[opp][0] : -1;

    const myActiveMask = myDoomed >= 0 ? (this.masks[me] & ~(1 << myDoomed)) >>> 0 : this.masks[me];
    const oppActiveMask = oppDoomed >= 0 ? (this.masks[opp] & ~(1 << oppDoomed)) >>> 0 : this.masks[opp];

    let score = 0;
    const L = this.geo.winLength;

    for (let i = 0; i < this.geo.winLines.length; i++) {
      const line = this.geo.winLines[i];
      let myCnt = 0;
      let oppCnt = 0;

      for (let k = 0; k < L; k++) {
        const bit = 1 << line[k];
        if (myActiveMask & bit) myCnt++;
        else if (oppActiveMask & bit) oppCnt++;
      }

      if (myCnt > 0 && oppCnt === 0) {
        score += myCnt === 3 ? 260 : myCnt === 2 ? 45 : 8;
      } else if (oppCnt > 0 && myCnt === 0) {
        score -= oppCnt === 3 ? 280 : oppCnt === 2 ? 48 : 8;
      }
    }

    // 中心位置微幅加權
    for (const c of this.queues[me]) {
      if (c !== myDoomed) score += this.geo.centerWeights[c] * 3;
    }
    for (const c of this.queues[opp]) {
      if (c !== oppDoomed) score -= this.geo.centerWeights[c] * 3;
    }

    return score;
  }

  generateOrderedMoves(plyFromRoot, ttBestMove) {
    const me = this.turn;
    const opp = me === 1 ? 2 : 1;

    // 1. 己方一步即勝 -> 唯一必走
    const myWins = this.getExactWinningMoves(me);
    if (myWins.length > 0) return [myWins[0]];

    // 2. 對手存在精確威脅格 -> 強制僅搜尋防守格（若 >=2 格則形成精確雙威脅）
    const oppWins = this.getExactWinningMoves(opp);
    if (oppWins.length > 0) return oppWins;

    const moves = [];
    for (let c = 0; c < this.geo.cellCount; c++) {
      if (this.board[c] === 0) moves.push(c);
    }

    const k1 = this.killer1[plyFromRoot] ?? -1;
    const k2 = this.killer2[plyFromRoot] ?? -1;
    const hist = this.historyHeuristic[me];

    moves.sort((a, b) => {
      if (a === ttBestMove) return -1;
      if (b === ttBestMove) return 1;
      if (a === k1) return -1;
      if (b === k1) return 1;
      if (a === k2) return -1;
      if (b === k2) return 1;
      const diff = hist[b] - hist[a];
      if (diff !== 0) return diff;
      return this.geo.centerWeights[b] - this.geo.centerWeights[a];
    });

    return moves;
  }
}

/**
 * 1v1 Negamax + Alpha-Beta（含路徑依賴保守 TT 截斷規則 - Patch v1.0.2）
 */
function negamax1v1(fb, depth, plyFromRoot, alpha, beta) {
  const origAlpha = alpha;
  const me = fb.turn;
  const opp = me === 1 ? 2 : 1;

  // 和局半手上限檢查
  if (fb.cfg.drawMoveLimit > 0 && fb.ply >= fb.cfg.drawMoveLimit) {
    return { score: 0, hasRepDep: false };
  }

  const pathRepCount = fb.getPathRepCount();
  const hasRepDep = pathRepCount > 1; // 該節點在當前路徑已出現過（曾經歷重複）
  const zHash = computeZobristHash(fb.queues, me);
  const ttEntry = ttMap.get(zHash);
  let ttBestMove = -1;

  if (ttEntry) {
    ttBestMove = ttEntry.bestMove;
    const remainingPliesToLimit = fb.cfg.drawMoveLimit - fb.ply;

    // 嚴格保守 TT 截斷條件（Patch v1.0.2）：
    // 僅當無路徑重複歷史、條目本身無重複依賴、且距半手上限足夠深時才直接使用截斷分數
    const canUseCutoff =
      ttEntry.depth >= depth &&
      !hasRepDep &&
      !ttEntry.hasRepDep &&
      (fb.cfg.drawMoveLimit <= 0 || remainingPliesToLimit >= depth);

    if (canUseCutoff) {
      if (ttEntry.flag === TT_EXACT) return { score: ttEntry.score, hasRepDep: false };
      if (ttEntry.flag === TT_LOWER && ttEntry.score > alpha) alpha = ttEntry.score;
      else if (ttEntry.flag === TT_UPPER && ttEntry.score < beta) beta = ttEntry.score;
      if (alpha >= beta) return { score: ttEntry.score, hasRepDep: false };
    }
  }

  // 精確雙威脅剪枝（僅基於 getExactWinningMoves，不誤剪依賴過期棋子的假線）
  const myWins = fb.getExactWinningMoves(me);
  if (myWins.length > 0) {
    return { score: WIN_SCORE - plyFromRoot, hasRepDep };
  }
  const oppWins = fb.getExactWinningMoves(opp);
  if (oppWins.length >= 2) {
    return { score: -(WIN_SCORE - (plyFromRoot + 1)), hasRepDep };
  }

  if (depth <= 0) {
    return { score: fb.evaluateStatic(), hasRepDep };
  }

  const moves = fb.generateOrderedMoves(plyFromRoot, ttBestMove);
  if (moves.length === 0) return { score: 0, hasRepDep };

  let bestScore = -INF;
  let bestMove = moves[0];
  let subtreeRepDep = hasRepDep;

  for (let i = 0; i < moves.length; i++) {
    const cell = moves[i];
    const { won, isRepDraw } = fb.makeMove(cell);

    let val;
    if (won) {
      val = WIN_SCORE - (plyFromRoot + 1);
    } else if (isRepDraw) {
      val = 0;
      subtreeRepDep = true;
    } else {
      const child = negamax1v1(fb, depth - 1, plyFromRoot + 1, -beta, -alpha);
      val = -child.score;
      if (child.hasRepDep) subtreeRepDep = true;
    }

    fb.unmakeMove();

    if (val > bestScore) {
      bestScore = val;
      bestMove = cell;
    }
    if (val > alpha) {
      alpha = val;
    }
    if (alpha >= beta) {
      if (plyFromRoot < 32) {
        fb.killer2[plyFromRoot] = fb.killer1[plyFromRoot];
        fb.killer1[plyFromRoot] = cell;
      }
      fb.historyHeuristic[me][cell] += depth * depth;
      break;
    }
  }

  // 寫入置換表（超過上限時淘汰最舊條目）
  if (ttMap.size >= TT_MAX_SIZE) {
    const firstKey = ttMap.keys().next().value;
    ttMap.delete(firstKey);
  }
  const flag = bestScore <= origAlpha ? TT_UPPER : bestScore >= beta ? TT_LOWER : TT_EXACT;
  ttMap.set(zHash, {
    depth,
    score: bestScore,
    flag,
    bestMove,
    hasRepDep: subtreeRepDep
  });

  return { score: bestScore, hasRepDep: subtreeRepDep };
}

/**
 * 1v1 根節點迭代加深搜尋（評估所有合法步並回傳最佳步與評分清單）
 */
async function search1v1Root(state, maxDepth, timeBudgetMs, reqId, sessionId) {
  const fb = new FastBoard1v1(state);
  const rootMoves = getLegalMoves(state);
  if (rootMoves.length === 0) return { bestMove: -1, evals: [], depth: 0 };
  if (rootMoves.length === 1) {
    return { bestMove: rootMoves[0], evals: [{ cell: rootMoves[0], score: 0 }], depth: 1 };
  }

  const startTime = performance.now();
  let bestMove = rootMoves[0];
  let evals = rootMoves.map(c => ({ cell: c, score: 0 }));
  let completedDepth = 0;

  // 根節點初始排序：優先考量即勝與防守步
  const priorityMoves = fb.generateOrderedMoves(0, -1);
  const orderedRoot = [
    ...priorityMoves,
    ...rootMoves.filter(c => !priorityMoves.includes(c))
  ];

  for (let d = 1; d <= maxDepth; d++) {
    if (isAborted(reqId, sessionId)) return null;

    const iterEvals = [];
    let iterBestMove = orderedRoot[0];
    let iterBestScore = -INF;

    for (const cell of orderedRoot) {
      const { won, isRepDraw } = fb.makeMove(cell);
      let score;
      if (won) {
        score = WIN_SCORE - 1;
      } else if (isRepDraw) {
        score = 0;
      } else {
        const res = negamax1v1(fb, d - 1, 1, -INF, INF);
        score = -res.score;
      }
      fb.unmakeMove();

      iterEvals.push({ cell, score });
      if (score > iterBestScore) {
        iterBestScore = score;
        iterBestMove = cell;
      }
    }

    iterEvals.sort((a, b) => b.score - a.score);
    evals = iterEvals;
    bestMove = iterBestMove;
    completedDepth = d;

    // 下一層迭代優先搜尋上一層最優走法
    orderedRoot.sort((a, b) => {
      const sa = evals.find(e => e.cell === a)?.score ?? -INF;
      const sb = evals.find(e => e.cell === b)?.score ?? -INF;
      return sb - sa;
    });

    // 若已發現強制必勝或時間預算耗盡則提前結束
    if (Math.abs(iterBestScore) >= WIN_SCORE - 50) break;
    if (performance.now() - startTime >= timeBudgetMs) break;

    await yieldSlice();
  }

  return { bestMove, evals, depth: completedDepth };
}

/**
 * 三人混戰靜態向量評估 [0, s1, s2, s3]（考慮 FIFO 最老棋子即將消失）
 */
function evaluate3pVector(state) {
  const geo = getGeometry(state.modeId);
  const cfg = CONFIG.MODES[state.modeId];
  const scores = [0, 0, 0, 0];

  if (state.status === 'won') {
    for (let p = 1; p <= 3; p++) {
      scores[p] = p === state.winner ? WIN_SCORE : -WIN_SCORE / 2;
    }
    return scores;
  }

  const activeMasks = [0, 0, 0, 0];
  for (let p = 1; p <= 3; p++) {
    if (!state.alive[p]) continue;
    const doomed = state.queues[p].length >= cfg.maxPieces ? state.queues[p][0] : -1;
    activeMasks[p] = doomed >= 0 ? (state.masks[p] & ~(1 << doomed)) >>> 0 : state.masks[p];
  }

  for (let i = 0; i < geo.winLines.length; i++) {
    const line = geo.winLines[i];
    const counts = [0, 0, 0, 0];
    let owners = 0;
    let soloOwner = 0;

    for (let k = 0; k < 3; k++) {
      const bit = 1 << line[k];
      for (let p = 1; p <= 3; p++) {
        if (activeMasks[p] & bit) {
          if (counts[p] === 0) { owners++; soloOwner = p; }
          counts[p]++;
        }
      }
    }

    if (owners === 1 && soloOwner > 0) {
      const c = counts[soloOwner];
      scores[soloOwner] += c === 2 ? 180 : 25;
    }
  }

  // 對「下家擁有即勝威脅」施加高度懲罰，避免幫下家做球（Anti-Kingmaker）
  const nextP = ((state.turn) % 3) + 1;
  if (state.alive[nextP] && getWinningMoves(state, nextP).length > 0) {
    scores[state.turn] -= 600;
  }

  return scores;
}

/**
 * 三人混戰三層決策引擎（即勝/順位防禦 -> 含 ply 狀態鍵的 MaxN 搜尋 -> 淘汰轉兩人切換）
 */
function solve3pDecision(state, maxDepth) {
  const me = state.turn;
  const aliveCount = state.alive.filter(Boolean).length;

  // 若場上因淘汰僅剩 2 人，無縫切換為雙人確定性評估
  const legal = getLegalMoves(state);
  if (legal.length === 0) return -1;
  if (legal.length === 1) return legal[0];

  // 第一層：己方一步即勝
  const myWins = getWinningMoves(state, me);
  if (myWins.length > 0) return myWins[0];

  // 順位防禦：下家（nextP）威脅優先於下下家（afterNextP）
  const order = [];
  for (let step = 1; step <= 2; step++) {
    const p = ((me - 1 + step) % 3) + 1;
    if (state.alive[p]) order.push(p);
  }

  for (const opp of order) {
    const oppWins = getWinningMoves(state, opp);
    if (oppWins.length > 0) {
      // 優先挑選出同時能堵截該對手並為己方創造威脅的防守格
      let bestBlock = oppWins[0];
      let bestBlockScore = -INF;
      for (const c of oppWins) {
        const sim = applyMove(state, c).state;
        const vec = evaluate3pVector(sim);
        if (vec[me] > bestBlockScore) {
          bestBlockScore = vec[me];
          bestBlock = c;
        }
      }
      return bestBlock;
    }
  }

  // 第二層：三元組 MaxN 搜尋（狀態鍵納入存活遮罩、三方佇列、turn 與 ply - Patch v1.0.2）
  const maxnCache = new Map();
  const searchDepth = Math.min(maxDepth, aliveCount === 2 ? 4 : 3);

  function maxN(st, d) {
    if (st.status !== 'playing' || d <= 0) {
      return evaluate3pVector(st);
    }

    const aliveMask = (st.alive[1] ? 1 : 0) | (st.alive[2] ? 2 : 0) | (st.alive[3] ? 4 : 0);
    const key = `${aliveMask}|${st.queues[1].join(',')}|${st.queues[2].join(',')}|${st.queues[3].join(',')}|t${st.turn}|p${st.ply}|d${d}`;
    if (maxnCache.has(key)) return maxnCache.get(key);

    const cur = st.turn;
    const moves = getLegalMoves(st);
    let bestVec = null;

    for (const c of moves) {
      const nextSt = applyMove(st, c).state;
      const vec = maxN(nextSt, d - 1);
      if (!bestVec || vec[cur] > bestVec[cur]) {
        bestVec = vec;
      }
    }

    maxnCache.set(key, bestVec);
    return bestVec;
  }

  let bestMove = legal[0];
  let bestVal = -INF;
  for (const c of legal) {
    const nextSt = applyMove(state, c).state;
    const vec = maxN(nextSt, searchDepth - 1);
    if (vec[me] > bestVal) {
      bestVal = vec[me];
      bestMove = c;
    }
  }
  return bestMove;
}

/**
 * 依難度設定挑選 AI 最終落子
 */
async function handleAiMove(payload, reqId, sessionId) {
  const { modeId, state, profileKey } = payload;
  const profile = CONFIG.AI_PROFILES[profileKey] || CONFIG.AI_PROFILES.lv2;
  const legal = getLegalMoves(state);
  if (legal.length === 0) return { bestMove: -1 };

  // Lv1 入門隨機（低機率抓一步殺）
  if (profile.id === 'lv1') {
    const wins = getWinningMoves(state, state.turn);
    if (wins.length > 0 && Math.random() > profile.blunderRate) {
      return { bestMove: wins[0] };
    }
    return { bestMove: legal[Math.floor(Math.random() * legal.length)] };
  }

  if (modeId === 'ffa_3p') {
    const best = solve3pDecision(state, profile.maxDepth);
    if (profile.blunderRate > 0 && Math.random() < profile.blunderRate && legal.length > 1) {
      return { bestMove: legal[Math.floor(Math.random() * legal.length)] };
    }
    return { bestMove: best };
  }

  const res = await search1v1Root(state, profile.maxDepth, profile.timeBudgetMs, reqId, sessionId);
  if (!res) return null;

  // 若設定失誤率且非必殺局面，偶爾從前 3 候選中抽樣
  if (
    profile.blunderRate > 0 &&
    res.evals.length > 1 &&
    Math.abs(res.evals[0].score) < WIN_SCORE - 50 &&
    Math.random() < profile.blunderRate
  ) {
    const pool = res.evals.slice(0, Math.min(3, res.evals.length));
    return { bestMove: pool[Math.floor(Math.random() * pool.length)].cell, evals: res.evals };
  }

  return { bestMove: res.bestMove, evals: res.evals };
}

/**
 * 賽後逐手精準度分析 (ANALYZE_GAME)
 */
async function handleAnalyzeGame(payload, reqId, sessionId) {
  const { modeId, h, targetPlayer } = payload;
  if (modeId !== 'classic_1v1') {
    return { report: { supported: false } };
  }

  const replay = replayHistory(modeId, h, { recordTimeline: true });
  if (!replay.valid) return { report: { valid: false } };

  const cfg = CONFIG.AI_PROFILES.analysis;
  const stepGrades = [];
  let totalLoss = 0;
  let evaluatedMoves = 0;
  let hasFatalBlunder = false;

  for (let i = 0; i < replay.deltas.length; i++) {
    if (isAborted(reqId, sessionId)) return null;

    const delta = replay.deltas[i];
    const stateBefore = replay.timeline[i];
    if (delta.type !== 'move' || delta.player !== targetPlayer) continue;

    const searchRes = await search1v1Root(stateBefore, cfg.maxDepth, cfg.timeBudgetMs, reqId, sessionId);
    if (!searchRes) return null;

    const bestEval = searchRes.evals[0]?.score ?? 0;
    const playedEval = searchRes.evals.find(e => e.cell === delta.placedCell)?.score ?? bestEval;
    const diff = Math.max(0, bestEval - playedEval);

    let grade = 'best';
    if (diff >= 500 || (bestEval >= WIN_SCORE - 50 && playedEval < WIN_SCORE - 50)) {
      grade = 'blunder';
      hasFatalBlunder = true;
    } else if (diff >= 180) {
      grade = 'inaccuracy';
    } else if (diff >= 50) {
      grade = 'good';
    }

    const cappedLoss = Math.min(diff, 600);
    totalLoss += cappedLoss;
    evaluatedMoves++;

    stepGrades.push({
      plyIndex: i,
      playedCell: delta.placedCell,
      bestCell: searchRes.bestMove,
      grade,
      scoreDiff: diff
    });

    self.postMessage({
      reqId,
      type: 'PROGRESS',
      payload: { doneSteps: i + 1, totalSteps: replay.deltas.length }
    });
  }

  const accuracy = evaluatedMoves === 0
    ? 100
    : Math.max(0, Math.round(100 - (totalLoss / (evaluatedMoves * 600)) * 100));

  return {
    report: {
      supported: true,
      accuracy,
      hasFatalBlunder,
      stepGrades
    }
  };
}

/**
 * 每日難題即時驗證與最頑強防守回應 (PUZZLE_STEP)
 */
async function handlePuzzleStep(payload, reqId, sessionId) {
  const { puzzleState, moveCell } = payload;
  const afterPlayer = applyMove(puzzleState, moveCell);
  if (!afterPlayer.valid) {
    return { validMove: false, solved: false, blunder: true };
  }

  const st1 = afterPlayer.state;
  // 玩家已直接連成四子通關
  if (st1.status === 'won' && st1.winner === puzzleState.turn) {
    return { validMove: true, solved: true, nextState: st1, replyMove: -1 };
  }

  // 搜尋對手（防守方）最佳應對：若防守方評分無法阻擋玩家強制必勝（即玩家仍必勝），回傳最頑強防守步
  const defRes = await search1v1Root(st1, 7, 650, reqId, sessionId);
  if (!defRes) return null;

  const defenderBestScore = defRes.evals[0]?.score ?? 0;
  const playerStillForcesWin = defenderBestScore <= -(WIN_SCORE - 30);

  if (!playerStillForcesWin) {
    return {
      validMove: true,
      solved: false,
      blunder: true,
      refutationMove: defRes.bestMove
    };
  }

  // 玩家步法完全正確，回傳防守方撐最久的應對步
  const replyCell = defRes.bestMove;
  const afterDef = applyMove(st1, replyCell);

  return {
    validMove: true,
    solved: false,
    blunder: false,
    replyMove: replyCell,
    nextState: afterDef.state
  };
}

/**
 * Worker 訊息總線
 */
self.onmessage = async (event) => {
  const { reqId, type, payload } = event.data || {};

  if (type === 'INIT') {
    currentSessionId = payload?.sessionId || `sess_${Date.now()}`;
    clearSearchCaches();
    getGeometry('classic_1v1');
    getGeometry('ffa_3p');
    self.postMessage({ reqId, type: 'READY', payload: { sessionId: currentSessionId } });
    return;
  }

  if (type === 'NEW_SESSION') {
    currentSessionId = payload?.sessionId || `sess_${Date.now()}`;
    cancelledReqIds.clear();
    clearSearchCaches();
    return;
  }

  if (type === 'CANCEL') {
    if (payload?.reqId) cancelledReqIds.add(payload.reqId);
    else activeReqId = -1;
    return;
  }

  const sessionId = payload?.sessionId || currentSessionId;
  if (payload?.sessionId && payload.sessionId !== currentSessionId) {
    currentSessionId = payload.sessionId;
    clearSearchCaches();
  }

  activeReqId = reqId;

  try {
    if (type === 'AI_MOVE') {
      const result = await handleAiMove(payload, reqId, sessionId);
      if (result && !isAborted(reqId, sessionId)) {
        self.postMessage({ reqId, type: 'RESULT', payload: result });
      }
      return;
    }

    if (type === 'PRECOMPUTE') {
      const { state } = payload;
      const key = `${sessionId}|${state.ply}|${state.queues[1].join(',')};${state.queues[2].join(',')}`;
      if (precomputeCache.has(key)) {
        self.postMessage({ reqId, type: 'RESULT', payload: precomputeCache.get(key) });
        return;
      }
      const cfg = CONFIG.AI_PROFILES.precompute;
      const res = await search1v1Root(state, cfg.maxDepth, cfg.timeBudgetMs, reqId, sessionId);
      if (res && !isAborted(reqId, sessionId)) {
        precomputeCache.set(key, res);
        self.postMessage({ reqId, type: 'RESULT', payload: res });
      }
      return;
    }

    if (type === 'ANALYZE_GAME') {
      const result = await handleAnalyzeGame(payload, reqId, sessionId);
      if (result && !isAborted(reqId, sessionId)) {
        self.postMessage({ reqId, type: 'RESULT', payload: result });
      }
      return;
    }

    if (type === 'PUZZLE_STEP') {
      const result = await handlePuzzleStep(payload, reqId, sessionId);
      if (result && !isAborted(reqId, sessionId)) {
        self.postMessage({ reqId, type: 'RESULT', payload: result });
      }
    }
  } catch (err) {
    self.postMessage({
      reqId,
      type: 'ERROR',
      payload: { message: err?.message || 'Worker execution error' }
    });
  }
};



