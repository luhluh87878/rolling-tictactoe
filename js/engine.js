/**
 * 部件二：純淨規則引擎與雙模式狀態機 (js/engine.js)
 * 版本：v1.0.3（同構純函式、強制深拷貝不可變狀態、精確 FIFO 威脅判定、三人淘汰清盤、內建即時棋譜字串 h 維護）
 */

import { CONFIG } from './config.js';

const GEOMETRY_CACHE = new Map();

/**
 * 依模式參數預計算並快取 5x5 幾何查表（位元遮罩與反向索引）
 */
export function getGeometry(modeId) {
  if (GEOMETRY_CACHE.has(modeId)) return GEOMETRY_CACHE.get(modeId);

  const cfg = CONFIG.MODES[modeId];
  if (!cfg) throw new Error(`Unknown modeId: ${modeId}`);

  const N = cfg.boardSize; // 5
  const L = cfg.winLength; // 4 (1v1) or 3 (3P)
  const cellCount = N * N;

  const winLines = [];
  const winMasksList = [];
  const cellToLines = Array.from({ length: cellCount }, () => []);

  const dirs = [
    [0, 1],  // 水平
    [1, 0],  // 垂直
    [1, 1],  // 主對角線
    [1, -1]  // 副對角線
  ];

  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      for (const [dr, dc] of dirs) {
        const endR = r + dr * (L - 1);
        const endC = c + dc * (L - 1);
        if (endR < 0 || endR >= N || endC < 0 || endC >= N) continue;

        const line = [];
        let mask = 0;
        for (let k = 0; k < L; k++) {
          const idx = (r + dr * k) * N + (c + dc * k);
          line.push(idx);
          mask |= (1 << idx);
        }

        const lineIdx = winLines.length;
        winLines.push(Object.freeze(line));
        winMasksList.push(mask >>> 0);
        for (const idx of line) {
          cellToLines[idx].push(lineIdx);
        }
      }
    }
  }

  const center = Math.floor(N / 2);
  const centerWeights = new Int8Array(cellCount);
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const dist = Math.abs(r - center) + Math.abs(c - center);
      centerWeights[r * N + c] = (N - 1) - dist;
    }
  }

  const geo = Object.freeze({
    boardSize: N,
    winLength: L,
    cellCount,
    winLines: Object.freeze(winLines),
    winMasks: new Uint32Array(winMasksList),
    cellToLines: Object.freeze(cellToLines.map(arr => Object.freeze(arr))),
    centerWeights
  });

  GEOMETRY_CACHE.set(modeId, geo);
  return geo;
}

/**
 * 序列化盤面狀態鍵（含存活狀態、各玩家有序佇列與當前回合方）
 */
export function getStateKey(state) {
  let aliveMask = 0;
  const qParts = [];
  for (let p = 1; p < state.alive.length; p++) {
    if (state.alive[p]) aliveMask |= (1 << (p - 1));
    qParts.push(state.queues[p].join(','));
  }
  return `${aliveMask}|${qParts.join(';')}|${state.turn}`;
}

/**
 * 建立初始空盤面狀態
 */
export function createInitialState(modeId) {
  const cfg = CONFIG.MODES[modeId];
  if (!cfg) throw new Error(`Unknown modeId: ${modeId}`);

  const cellCount = cfg.boardSize * cfg.boardSize;
  const P = cfg.players;

  const queues = [null];
  const alive = [false];
  for (let p = 1; p <= P; p++) {
    queues.push([]);
    alive.push(true);
  }

  const state = {
    modeId,
    h: '',
    board: new Int8Array(cellCount),
    queues,
    masks: new Uint32Array(P + 1),
    alive,
    turn: 1,
    ply: 0,
    status: 'playing',
    winner: 0,
    winLine: null,
    endReason: null,
    lastMove: { player: 0, cell: -1, expiredCell: -1 },
    repetitionMap: new Map()
  };

  if (cfg.drawRepetition > 0) {
    state.repetitionMap.set(getStateKey(state), 1);
  }

  return state;
}

/**
 * 取得指定玩家下一手即將過期消失的最舊棋子格位；未達上限或已淘汰回傳 -1
 */
export function getDoomedCell(state, player = state.turn) {
  const cfg = CONFIG.MODES[state.modeId];
  if (!state.alive[player]) return -1;
  const q = state.queues[player];
  return q.length >= cfg.maxPieces ? q[0] : -1;
}

/**
 * 檢查落子是否合法
 */
export function isLegalMove(state, cell) {
  if (state.status !== 'playing') return false;
  const p = state.turn;
  if (!state.alive[p]) return false;

  const cfg = CONFIG.MODES[state.modeId];
  const cellCount = cfg.boardSize * cfg.boardSize;
  if (!Number.isInteger(cell) || cell < 0 || cell >= cellCount) return false;

  if (cfg.forbidExpiredSquare) {
    return state.board[cell] === 0;
  }
  return state.board[cell] === 0 || cell === getDoomedCell(state, p);
}

/**
 * 取得當前行動方所有合法落點索引陣列
 */
export function getLegalMoves(state) {
  if (state.status !== 'playing' || !state.alive[state.turn]) return [];
  const moves = [];
  for (let i = 0; i < state.board.length; i++) {
    if (isLegalMove(state, i)) moves.push(i);
  }
  return moves;
}

/**
 * 環狀尋找下一位存活玩家
 */
function findNextAlivePlayer(alive, currentPlayer) {
  const totalPlayers = alive.length - 1;
  for (let step = 1; step <= totalPlayers; step++) {
    const cand = ((currentPlayer - 1 + step) % totalPlayers) + 1;
    if (alive[cand]) return cand;
  }
  return currentPlayer;
}

/**
 * 執行一步落子並回傳深拷貝後的新狀態與差量事件
 * 順序：合法檢查 -> FIFO 過期退場 -> 落子入列 -> 勝負判定 -> 回合輪轉 -> 和局檢查
 */
export function applyMove(state, cell) {
  if (!isLegalMove(state, cell)) {
    return { valid: false, state, delta: null };
  }

  const cfg = CONFIG.MODES[state.modeId];
  const geo = getGeometry(state.modeId);
  const p = state.turn;

  // 強制深拷貝所有可變結構，確保歷史快照互不污染
  const nextBoard = state.board.slice();
  const nextMasks = state.masks.slice();
  const nextQueues = state.queues.map(q => (q ? q.slice() : null));
  const nextAlive = state.alive.slice();
  const nextRepMap = new Map(state.repetitionMap);

  // 1. FIFO 過期退場
  let expiredCell = -1;
  if (nextQueues[p].length >= cfg.maxPieces) {
    expiredCell = nextQueues[p].shift();
    nextBoard[expiredCell] = 0;
    nextMasks[p] = (nextMasks[p] & ~(1 << expiredCell)) >>> 0;
  }

  // 2. 落子入列並遞增有效落子半手數
  nextBoard[cell] = p;
  nextQueues[p].push(cell);
  nextMasks[p] = (nextMasks[p] | (1 << cell)) >>> 0;
  const nextPly = state.ply + 1;

  // 檢查是否剛好落在上一手對手剛過期空出的格位
  const hitOpponentExpired =
    state.lastMove.expiredCell === cell &&
    state.lastMove.player !== 0 &&
    state.lastMove.player !== p;

  // 3. 勝負判定（僅檢查經過該格的連線遮罩）
  let nextStatus = 'playing';
  let winner = 0;
  let winLine = null;
  let endReason = null;

  const pMask = nextMasks[p];
  for (const lineIdx of geo.cellToLines[cell]) {
    const mask = geo.winMasks[lineIdx];
    if ((pMask & mask) === mask) {
      nextStatus = 'won';
      winner = p;
      winLine = geo.winLines[lineIdx];
      endReason = 'line';
      break;
    }
  }

  // 4. 回合輪轉
  const nextTurn = nextStatus === 'playing'
    ? findNextAlivePlayer(nextAlive, p)
    : state.turn;

  const nextState = {
    modeId: state.modeId,
    h: (state.h || '') + encodeMove(cell),
    board: nextBoard,
    queues: nextQueues,
    masks: nextMasks,
    alive: nextAlive,
    turn: nextTurn,
    ply: nextPly,
    status: nextStatus,
    winner,
    winLine,
    endReason,
    lastMove: { player: p, cell, expiredCell },
    repetitionMap: nextRepMap
  };

  // 5. 和局檢查（僅在尚未分勝負時執行）
  if (nextState.status === 'playing') {
    if (cfg.drawMoveLimit > 0 && nextPly >= cfg.drawMoveLimit) {
      nextState.status = 'draw';
      nextState.endReason = 'move_limit';
    } else if (cfg.drawRepetition > 0) {
      const key = getStateKey(nextState);
      const count = (nextRepMap.get(key) || 0) + 1;
      nextRepMap.set(key, count);
      if (count >= cfg.drawRepetition) {
        nextState.status = 'draw';
        nextState.endReason = 'repetition';
      }
    }
  }

  const delta = {
    type: 'move',
    player: p,
    placedCell: cell,
    expiredCell,
    winLine: nextState.winLine,
    hitOpponentExpired
  };

  return { valid: true, state: nextState, delta };
}

/**
 * 執行玩家超時或認輸淘汰清盤（Patch v1.0.2）
 * - 拒絕已淘汰玩家重複淘汰與非進行中對局
 * - 淘汰事件不遞增 ply
 * - 僅當被淘汰者為當前行動方且尚餘 >= 2 人時推進 turn
 */
export function applyElimination(state, player, reason = 'timeout') {
  if (
    state.status !== 'playing' ||
    !Number.isInteger(player) ||
    player < 1 ||
    player >= state.alive.length ||
    !state.alive[player]
  ) {
    return { valid: false, state, clearedCells: [], delta: null };
  }

  const nextBoard = state.board.slice();
  const nextMasks = state.masks.slice();
  const nextQueues = state.queues.map(q => (q ? q.slice() : null));
  const nextAlive = state.alive.slice();
  const nextRepMap = new Map(state.repetitionMap);

  const clearedCells = nextQueues[player].slice();
  for (const cell of clearedCells) {
    nextBoard[cell] = 0;
  }
  nextQueues[player] = [];
  nextMasks[player] = 0;
  nextAlive[player] = false;

  const survivors = [];
  for (let p = 1; p < nextAlive.length; p++) {
    if (nextAlive[p]) survivors.push(p);
  }

  let nextStatus = 'playing';
  let winner = 0;
  let endReason = null;
  let nextTurn = state.turn;

  if (survivors.length === 1) {
    nextStatus = 'won';
    winner = survivors[0];
    endReason = reason;
  } else if (state.turn === player) {
    nextTurn = findNextAlivePlayer(nextAlive, player);
  }

  const nextState = {
    modeId: state.modeId,
    h: (state.h || '') + encodeElimination(player, reason),
    board: nextBoard,
    queues: nextQueues,
    masks: nextMasks,
    alive: nextAlive,
    turn: nextTurn,
    ply: state.ply, // 淘汰控制字元不計入有效落子半手數
    status: nextStatus,
    winner,
    winLine: null,
    endReason,
    lastMove: { player, cell: -1, expiredCell: -1 },
    repetitionMap: nextRepMap
  };

  const delta = {
    type: 'elimination',
    player,
    reason,
    clearedCells
  };

  return { valid: true, state: nextState, clearedCells, delta };
}

/**
 * 精確計算指定玩家「若下一手立刻行動」的所有一步即勝格位（Patch v1.0.1 修正版）
 * 嚴格遵守 FIFO 合法落點順序：
 * 1. 先依「移除前的當前盤面」篩選所有空格（自然排除 queues[player][0] 原位）
 * 2. 再模擬移除最舊棋子後的位元遮罩
 * 3. 對候選空格逐一測試是否構成連線
 */
export function getWinningMoves(state, player) {
  if (state.status !== 'playing' || !state.alive[player]) return [];

  const cfg = CONFIG.MODES[state.modeId];
  const geo = getGeometry(state.modeId);
  const q = state.queues[player];

  // 1. 先取得移除前的合法空格（當 forbidExpiredSquare 為 true 時排除即將消失的原位）
  const doomed = q.length >= cfg.maxPieces ? q[0] : -1;
  let simMask = state.masks[player];
  if (doomed >= 0) {
    simMask = (simMask & ~(1 << doomed)) >>> 0;
  }

  const winningCells = [];
  for (let cell = 0; cell < geo.cellCount; cell++) {
    const isCandidate = cfg.forbidExpiredSquare
      ? state.board[cell] === 0
      : (state.board[cell] === 0 || cell === doomed);
    if (!isCandidate) continue;

    const testMask = (simMask | (1 << cell)) >>> 0;
    for (const lineIdx of geo.cellToLines[cell]) {
      const wMask = geo.winMasks[lineIdx];
      if ((testMask & wMask) === wMask) {
        winningCells.push(cell);
        break;
      }
    }
  }

  return winningCells;
}

/**
 * 判定玩家是否處於「即將連線（聽牌）」狀態
 * 同時用於三人混戰銘牌紅圈預警與 AI 精確威脅判定
 */
export function hasImmediateThreat(state, player) {
  return state.alive[player] === true && getWinningMoves(state, player).length > 0;
}

/**
 * 棋譜編碼：落子格位 0..24 -> 'a'..'y'
 */
export function encodeMove(cell) {
  if (!Number.isInteger(cell) || cell < 0 || cell >= CONFIG.APP.cellCount) {
    throw new RangeError(`Invalid cell index: ${cell}`);
  }
  return String.fromCharCode(CONFIG.HISTORY_TOKENS.moveCharStart + cell);
}

/**
 * 棋譜編碼：淘汰事件 -> '0'..'2' (timeout) 或 '3'..'5' (resign)
 */
export function encodeElimination(player, reason = 'timeout') {
  const seatIdx = player - 1;
  const table = reason === 'resign'
    ? CONFIG.HISTORY_TOKENS.resignElimChars
    : CONFIG.HISTORY_TOKENS.timeoutElimChars;
  if (seatIdx < 0 || seatIdx >= table.length) {
    throw new RangeError(`Invalid player for elimination: ${player}`);
  }
  return table[seatIdx];
}

/**
 * 解碼單一棋譜字元
 */
export function decodeHistoryToken(ch) {
  if (typeof ch !== 'string' || ch.length !== 1) return null;
  const code = ch.charCodeAt(0);
  const start = CONFIG.HISTORY_TOKENS.moveCharStart;
  if (code >= start && code < start + CONFIG.APP.cellCount) {
    return { type: 'move', cell: code - start };
  }
  const tIdx = CONFIG.HISTORY_TOKENS.timeoutElimChars.indexOf(ch);
  if (tIdx >= 0) return { type: 'elimination', player: tIdx + 1, reason: 'timeout' };

  const rIdx = CONFIG.HISTORY_TOKENS.resignElimChars.indexOf(ch);
  if (rIdx >= 0) return { type: 'elimination', player: rIdx + 1, reason: 'resign' };

  return null;
}

/**
 * 完整重播並驗證壓縮棋譜字串 h
 * @param {string} modeId
 * @param {string} h
 * @param {{ recordTimeline?: boolean }} options
 */
export function replayHistory(modeId, h, options = {}) {
  if (typeof h !== 'string') {
    return { valid: false, errorAt: 0, state: null, deltas: [], timeline: [] };
  }

  let state = createInitialState(modeId);
  const deltas = [];
  const timeline = options.recordTimeline ? [state] : [];

  for (let i = 0; i < h.length; i++) {
    if (state.status !== 'playing') {
      return { valid: false, errorAt: i, state, deltas, timeline };
    }

    const token = decodeHistoryToken(h[i]);
    if (!token) {
      return { valid: false, errorAt: i, state, deltas, timeline };
    }

    const res = token.type === 'move'
      ? applyMove(state, token.cell)
      : applyElimination(state, token.player, token.reason);

    if (!res.valid) {
      return { valid: false, errorAt: i, state, deltas, timeline };
    }

    state = res.state;
    deltas.push(res.delta);
    if (options.recordTimeline) timeline.push(state);
  }

  return { valid: true, errorAt: -1, state, deltas, timeline };
}
