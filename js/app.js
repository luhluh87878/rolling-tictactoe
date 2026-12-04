/**
 * 部件八：主控制器與持久化 DOM 棋盤池 (js/app.js)
 * 版本：v3.3.1（修正步數實測校準、統一 6 層靜默手搜尋門檻、優先同步雲端 daily_puzzle.json）
 */

import { CONFIG, getTaiwanDateKey } from './config.js';
import {
  createInitialState,
  applyMove,
  applyElimination,
  getLegalMoves,
  getWinningMoves,
  getDoomedCell,
  hasImmediateThreat,
  isLegalMove
} from './engine.js';
import {
  initAccount,
  subscribeAccount,
  getCurrentUser,
  getTierByScore,
  previewMatchDelta,
  recordDailyPuzzleClear,
  claimAchievement,
  popToastQueue
} from './account.js';
import {
  initNetwork,
  getServerNow,
  joinQueue,
  leaveQueue,
  createCustomRoom,
  joinCustomRoom,
  claimCustomSeat,
  restartCustomRoom,
  getLiveClocks,
  submitMove,
  claimTimeout,
  resign,
  offerDraw,
  respondDraw,
  detachRoomListeners,
  tryResumeRankedRoom
} from './network.js';
import {
  resolveSeatAppearance,
  resolvePieceSVG,
  playVanishEffect,
  applyBoardTheme,
  renderWinLine,
  clearWinLine,
  renderIdentityBadge
} from './cosmetics.js';
import {
  unlockAudio,
  setAudioPack,
  play as playSfx,
  getAudioSettings,
  setMuted
} from './audio.js';
import { initHub, mountHub, unmountHub } from './hub.js';

const STORAGE_CLEAN_VIEW = 'fifo5x5_clean_view';

let activeTab = 'play';
let lobbyModeId = 'classic_1v1';
let cleanView = false;
try { cleanView = localStorage.getItem(STORAGE_CLEAN_VIEW) === '1'; } catch (_) {}

let aiWorker = null;
let workerHealthy = false;
let workerReqSeq = 0;
let workerSessionId = `sess_${Date.now()}`;
const pendingWorkerReqs = new Map();

let resolveAuthReady = null;
const authReadyPromise = new Promise((resolve) => { resolveAuthReady = resolve; });

let cachedDailyPuzzle = null;
let generatingDailyPromise = null;

let session = null;
let inputLocked = false;
let clockRafId = null;
const lastClockStr = [];

function renderStarsText(stars) {
  const s = Math.max(1, Math.min(5, Number(stars) || 1));
  return '★'.repeat(s) + '☆'.repeat(5 - s);
}

function syncMuteIcon() {
  const muteBtn = document.getElementById('btn-top-mute');
  if (muteBtn) muteBtn.textContent = getAudioSettings().muted ? '🔇' : '🔊';
}

/* ---------- 主執行緒 AI 戰術備援 ---------- */
function computeFallbackAiMove(state) {
  const legal = getLegalMoves(state);
  if (!legal.length) return -1;

  const myPlayer = state.turn;
  const myWins = getWinningMoves(state, myPlayer).filter(c => legal.includes(c));
  if (myWins.length > 0) return myWins[0];

  const aliveArr = Array.isArray(state.alive) ? state.alive : [];
  for (let p = 1; p < aliveArr.length; p++) {
    if (p === myPlayer || !aliveArr[p]) continue;
    const oppWins = getWinningMoves(state, p).filter(c => legal.includes(c));
    if (oppWins.length > 0) return oppWins[0];
  }

  const centerOrder = [
    12, 6, 7, 8, 11, 13, 16, 17, 18,
    2, 10, 14, 22, 1, 3, 5, 9, 15, 19, 21, 23,
    0, 4, 20, 24
  ];
  for (const c of centerOrder) {
    if (legal.includes(c)) return c;
  }
  return legal[0];
}

/* ---------- 主執行緒精確殘局迫殺求解器（與雲端腳本及 Worker 完全同構） ---------- */
const PUZZLE_MATE = 100000;
const PUZZLE_CENTER_ORDER = [
  12, 6, 7, 8, 11, 13, 16, 17, 18,
  2, 10, 14, 22, 1, 3, 5, 9, 15, 19, 21, 23,
  0, 4, 20, 24
];
const PUZZLE_RANK_MAP = (() => {
  const m = new Uint8Array(25);
  for (let i = 0; i < PUZZLE_CENTER_ORDER.length; i++) m[PUZZLE_CENTER_ORDER[i]] = i;
  return m;
})();

function orderPuzzleMoves(moves) {
  return moves.slice().sort((a, b) => PUZZLE_RANK_MAP[a] - PUZZLE_RANK_MAP[b]);
}

function encodePuzzleKey(state) {
  return `${state.turn}|${state.queues[1].join(',')}|${state.queues[2].join(',')}`;
}

function puzzleMinimaxExact(state, remainPlies, alpha, beta, memo) {
  if (state.status === 'won') {
    return state.winner === 1 ? PUZZLE_MATE - state.ply : -PUZZLE_MATE + state.ply;
  }
  if (state.status === 'draw' || remainPlies <= 0) return 0;

  const memoKey = `${remainPlies}|${encodePuzzleKey(state)}`;
  const cached = memo.get(memoKey);
  if (cached !== undefined) return cached;

  const legal = getLegalMoves(state);
  if (!legal.length) return 0;

  if (state.turn === 1) {
    const win1 = getWinningMoves(state, 1).filter(c => legal.includes(c));
    if (win1.length > 0) {
      const val = PUZZLE_MATE - (state.ply + 1);
      memo.set(memoKey, val);
      return val;
    }
    if (remainPlies === 1) {
      memo.set(memoKey, 0);
      return 0;
    }

    const forcingMoves = [];
    const quietMoves = [];
    for (const c of orderPuzzleMoves(legal)) {
      const res = applyMove(state, c);
      if (!res.valid) continue;
      const threats = getWinningMoves(res.state, 1);
      if (threats.length > 0) {
        forcingMoves.push({ nextState: res.state, threatCount: threats.length });
      } else if (remainPlies <= 6) {
        quietMoves.push({ nextState: res.state });
      }
    }

    forcingMoves.sort((a, b) => b.threatCount - a.threatCount);
    const candidates = remainPlies <= 6 ? [...forcingMoves, ...quietMoves] : forcingMoves;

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
      const val = -PUZZLE_MATE + (state.ply + 1);
      memo.set(memoKey, val);
      return val;
    }

    const p1Threats = getWinningMoves(state, 1);
    if (p1Threats.length >= 2) {
      const val = PUZZLE_MATE - (state.ply + 2);
      memo.set(memoKey, val);
      return val;
    }

    const defenseCells = p1Threats.length === 1
      ? p1Threats.filter(c => legal.includes(c))
      : orderPuzzleMoves(legal);

    if (defenseCells.length === 0) {
      const val = PUZZLE_MATE - (state.ply + 2);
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

function solvePuzzleExactLocal(state, maxPlies = 13) {
  const legal = getLegalMoves(state);
  if (!legal.length) return { bestMove: -1, mateInPlies: null };
  const memo = new Map();
  let bestCell = -1;
  let bestScore = -Infinity;
  for (const cell of orderPuzzleMoves(legal)) {
    const res = applyMove(state, cell);
    if (!res.valid) continue;
    const sc = puzzleMinimaxExact(res.state, maxPlies - 1, -Infinity, Infinity, memo);
    if (sc > bestScore) {
      bestScore = sc;
      bestCell = cell;
    }
  }
  if (bestScore > PUZZLE_MATE - 200) {
    const winPly = PUZZLE_MATE - bestScore;
    return { bestMove: bestCell, mateInPlies: Math.max(1, winPly - state.ply) };
  }
  return { bestMove: -1, mateInPlies: null };
}

function evaluatePuzzleStepLocal(puzzleState, moveCell, maxRemainPlies) {
  const afterPlayer = applyMove(puzzleState, moveCell);
  if (!afterPlayer.valid) return { validMove: false, blunder: true, solved: false, replyMove: -1 };
  if (afterPlayer.state.status === 'won' && afterPlayer.state.winner === 1) {
    return { validMove: true, blunder: false, solved: true, replyMove: -1 };
  }
  if (afterPlayer.state.status === 'draw') {
    return { validMove: true, blunder: true, solved: false, replyMove: -1 };
  }

  const legalOpp = getLegalMoves(afterPlayer.state);
  if (!legalOpp.length) return { validMove: true, blunder: true, solved: false, replyMove: -1 };

  const oppWin = getWinningMoves(afterPlayer.state, 2).filter(c => legalOpp.includes(c));
  if (oppWin.length > 0) {
    return { validMove: true, blunder: true, solved: false, replyMove: -1 };
  }

  const p1Threats = getWinningMoves(afterPlayer.state, 1);
  const defenseCells = p1Threats.length === 1
    ? p1Threats.filter(c => legalOpp.includes(c))
    : orderPuzzleMoves(legalOpp);

  if (defenseCells.length === 0) {
    return { validMove: true, blunder: false, solved: false, replyMove: legalOpp[0] };
  }

  const memo = new Map();
  let worstScoreForPlayer = Infinity;
  let bestOppMove = defenseCells[0];

  for (const oppCell of defenseCells) {
    const afterOpp = applyMove(afterPlayer.state, oppCell);
    if (!afterOpp.valid) continue;
    const sc = puzzleMinimaxExact(afterOpp.state, Math.max(0, maxRemainPlies - 2), -Infinity, Infinity, memo);
    if (sc < worstScoreForPlayer) {
      worstScoreForPlayer = sc;
      bestOppMove = oppCell;
    }
  }

  const isForcedWin = worstScoreForPlayer > PUZZLE_MATE - 200;
  const pliesLeft = isForcedWin ? (PUZZLE_MATE - worstScoreForPlayer - afterPlayer.state.ply) : 999;
  if (!isForcedWin || pliesLeft > maxRemainPlies - 1) {
    return { validMove: true, blunder: true, solved: false, replyMove: -1 };
  }
  return { validMove: true, blunder: false, solved: false, replyMove: bestOppMove };
}

function findPuzzleHintLocal(puzzleState, maxRemainPlies) {
  const res = solvePuzzleExactLocal(puzzleState, Math.max(1, maxRemainPlies));
  return res.bestMove >= 0 ? res.bestMove : computeFallbackAiMove(puzzleState);
}

function hydratePuzzleFromMoves(raw, dateKey) {
  if (!raw || !Array.isArray(raw.setupMoves) || raw.setupMoves.length === 0) return null;
  let st = createInitialState('classic_1v1');
  for (const m of raw.setupMoves) {
    const res = applyMove(st, Number(m));
    if (!res.valid || res.state.status !== 'playing') return null;
    st = res.state;
  }
  // 以求解器現場實測真實最短必勝半手數，徹底杜絕灌水步數
  const exact = solvePuzzleExactLocal(st, 13);
  if (!exact.mateInPlies || exact.mateInPlies < 5) return null;

  const plies = exact.mateInPlies;
  const stepsToWin = Math.ceil(plies / 2);
  const stars = Math.max(1, Math.min(5, stepsToWin - 2));
  return {
    id: `daily_${dateKey}`,
    dateKey,
    title: String(raw.title || '每日輪轉殘局'),
    stars,
    stepsToWin,
    plies,
    bestFirstMove: exact.bestMove,
    setupMoves: raw.setupMoves.map(Number),
    state: st
  };
}

/* ---------- 持久化 25 格 DOM 棋盤池 ---------- */
const BoardPool = {
  container: null,
  winlineSvg: null,
  cells: [],

  init(containerEl, winlineSvgEl, onCellClick) {
    this.container = containerEl;
    this.winlineSvg = winlineSvgEl;
    this.container.innerHTML = '';
    this.cells = [];

    const frag = document.createDocumentFragment();
    for (let i = 0; i < CONFIG.APP.cellCount; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cell';
      btn.dataset.cell = String(i);

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 60 60');
      svg.setAttribute('class', 'piece-slot');
      btn.appendChild(svg);

      const badge = document.createElement('span');
      badge.className = 'order-badge';
      btn.appendChild(badge);

      btn.addEventListener('click', () => onCellClick(i));
      frag.appendChild(btn);

      this.cells.push({ btn, svg, badge, owner: 0, pieceId: '', doomed: false, highlight: false });
    }
    this.container.appendChild(frag);
  },

  reset() {
    clearWinLine(this.winlineSvg);
    for (const c of this.cells) {
      c.btn.className = 'cell';
      c.btn.disabled = false;
      c.btn.querySelectorAll('.vfx60-layer').forEach(n => n.remove());
      c.svg.innerHTML = '';
      c.badge.textContent = '';
      c.owner = 0;
      c.pieceId = '';
      c.doomed = false;
      c.highlight = false;
    }
  },

  sync(state, appearances, { interactable = false, tutorialTarget = -1, hintCell = -1, showOrder = false, forceRedraw = false } = {}) {
    if (!state) return;
    const doomedSet = new Set();
    if (state.status === 'playing') {
      for (let p = 1; p < state.alive.length; p++) {
        const d = getDoomedCell(state, p);
        if (d >= 0) doomedSet.add(d);
      }
    }

    for (let i = 0; i < this.cells.length; i++) {
      const cache = this.cells[i];
      const owner = state.board[i];
      const app = owner > 0 ? appearances[owner - 1] : null;
      const pieceId = app ? app.pieceId : '';
      const isDoomed = owner > 0 && doomedSet.has(i);
      const isHighlight = i === tutorialTarget || i === hintCell;

      if (forceRedraw || cache.owner !== owner || cache.pieceId !== pieceId) {
        cache.btn.classList.remove('p1', 'p2', 'p3', 'drop');
        if (owner > 0) {
          cache.btn.classList.add(`p${owner}`);
          cache.svg.innerHTML = resolvePieceSVG(pieceId, owner - 1);
        } else {
          cache.svg.innerHTML = '';
        }
        cache.owner = owner;
        cache.pieceId = pieceId;
      }

      if (showOrder && owner > 0) {
        const orderIdx = (state.queues[owner] || []).indexOf(i);
        cache.badge.textContent = orderIdx >= 0 ? String(orderIdx + 1) : '';
      } else {
        cache.badge.textContent = '';
      }

      if (cache.doomed !== isDoomed) {
        cache.btn.classList.toggle('doomed', isDoomed);
        cache.doomed = isDoomed;
      }
      if (cache.highlight !== isHighlight) {
        cache.btn.classList.toggle('tutorial-highlight', isHighlight);
        cache.highlight = isHighlight;
      }

      const canClick =
        interactable &&
        !inputLocked &&
        state.status === 'playing' &&
        (tutorialTarget >= 0 ? i === tutorialTarget : isLegalMove(state, i));
      cache.btn.disabled = !canClick;
    }
  },

  async playDeltaTransition(delta, nextState, appearances) {
    if (!delta) return;
    inputLocked = true;
    const tasks = [];

    if (delta.type === 'move') {
      if (delta.expiredCell >= 0) {
        const expCache = this.cells[delta.expiredCell];
        const app = appearances[delta.player - 1];
        expCache.badge.textContent = '';
        playSfx('vanish');
        tasks.push(
          playVanishEffect(expCache.btn, expCache.svg, app?.vanishId).then(() => {
            expCache.owner = 0;
            expCache.pieceId = '';
          })
        );
      }

      const placedCache = this.cells[delta.placedCell];
      const app = appearances[delta.player - 1];
      placedCache.btn.classList.remove('p1', 'p2', 'p3', 'drop');
      placedCache.btn.classList.add(`p${delta.player}`);
      placedCache.svg.innerHTML = resolvePieceSVG(app?.pieceId, delta.player - 1);
      void placedCache.btn.offsetWidth;
      placedCache.btn.classList.add('drop');
      placedCache.owner = delta.player;
      placedCache.pieceId = app?.pieceId || 'piece_default';
      playSfx('place', { seatIdx: delta.player - 1 });
    } else if (delta.type === 'elimination' && delta.clearedCells?.length) {
      const app = appearances[delta.player - 1];
      playSfx('vanish');
      for (const idx of delta.clearedCells) {
        const c = this.cells[idx];
        c.badge.textContent = '';
        tasks.push(
          playVanishEffect(c.btn, c.svg, app?.vanishId).then(() => {
            c.owner = 0;
            c.pieceId = '';
          })
        );
      }
    }

    if (tasks.length > 0) await Promise.all(tasks);

    if (nextState.status === 'won' && nextState.winLine) {
      const winApp = appearances[nextState.winner - 1];
      const wrapperEl = document.getElementById('board-wrapper') || this.winlineSvg?.parentElement;
      renderWinLine(this.winlineSvg, nextState.winLine, nextState.winner, winApp?.lineId, wrapperEl);
      playSfx('win');
    }
    inputLocked = false;
  }
};

/* ---------- 全模式統一結算視窗 ---------- */
async function collectAndAutoClaimNewTrophies() {
  const user = getCurrentUser();
  if (!user || !user.achievements) return [];
  const claimedTrophies = [];
  for (const ach of CONFIG.ACHIEVEMENTS) {
    const rec = user.achievements[ach.id];
    if (rec && !rec.claimed) {
      const res = await claimAchievement(ach.id, getServerNow()).catch(() => ({ ok: false }));
      if (res?.ok) {
        claimedTrophies.push({ desc: ach.desc, coins: res.grantedCoins || ach.rewardCoins });
      }
    }
  }
  return claimedTrophies;
}

function showMatchSummaryModal(summaryData) {
  if (!summaryData) return;
  if (session) session.lastSummary = summaryData;

  const {
    outcomeType = 'win',
    headline = '對局結束',
    subline = '',
    scoreLine = '',
    coinsEarned = 0,
    extraCoinsNote = '',
    trophies = [],
    replayLabel = '再來一局',
    onReplay = null,
    onExit = () => exitCurrentSession()
  } = summaryData;

  const accentColor =
    outcomeType === 'win' || outcomeType === 'clear'
      ? 'var(--accent)'
      : outcomeType === 'loss'
        ? 'var(--danger)'
        : 'var(--p3-color)';

  const totalTrophyCoins = trophies.reduce((sum, t) => sum + (t.coins || 0), 0);
  const totalDisplayCoins = (coinsEarned || 0) + totalTrophyCoins;

  const trophiesHtml = trophies.length > 0 ? `
    <div style="margin-top:10px;padding:10px;border-radius:10px;background:rgba(251,191,36,0.12);border:1px solid rgba(251,191,36,0.35);">
      <div style="font-size:12px;font-weight:700;color:var(--p3-color);margin-bottom:6px;">🏆 解鎖新獎盃（已自動領取獎勵）</div>
      ${trophies.map(t => `
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;margin-top:4px;gap:8px;">
          <span>${escapeHtml(t.desc)}</span>
          <strong style="color:var(--p3-color);flex-shrink:0;">+${t.coins} ◈</strong>
        </div>
      `).join('')}
    </div>
  ` : '';

  const html = `
    <div style="text-align:center;margin-bottom:12px;">
      <div style="font-size:22px;font-weight:800;color:${accentColor};letter-spacing:0.5px;">${escapeHtml(headline)}</div>
      ${subline ? `<div style="font-size:12px;color:var(--text-muted);margin-top:4px;">${escapeHtml(subline)}</div>` : ''}
    </div>

    <div style="display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:12px;background:var(--bg-cell);font-size:13px;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="color:var(--text-muted);">天梯分數</span>
        <strong>${escapeHtml(scoreLine || '練習模式（不計排位分）')}</strong>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="color:var(--text-muted);">獲得時光幣</span>
        <strong style="color:var(--p3-color);">+${totalDisplayCoins} ◈ ${extraCoinsNote ? `<small style="font-weight:400;color:var(--text-muted);">(${escapeHtml(extraCoinsNote)})</small>` : ''}</strong>
      </div>
    </div>

    ${trophiesHtml}

    <div style="display:flex;gap:8px;margin-top:14px;">
      <button type="button" class="btn-ghost" id="btn-summary-exit" style="flex:1;">返回大廳</button>
      ${onReplay ? `<button type="button" class="btn-primary" id="btn-summary-replay" style="flex:1.4;">${escapeHtml(replayLabel)}</button>` : ''}
    </div>
    <div style="text-align:center;margin-top:8px;">
      <button type="button" class="btn-ghost btn-xs" id="btn-summary-peek" style="border:none;">查看最終棋盤</button>
    </div>
  `;

  openModal(html);

  document.getElementById('btn-summary-exit').onclick = () => { closeModal(); onExit(); };
  document.getElementById('btn-summary-peek').onclick = () => { closeModal(); };
  if (onReplay) {
    document.getElementById('btn-summary-replay').onclick = () => { closeModal(); onReplay(); };
  }
}

async function triggerLocalMatchSummary(extraReason = '') {
  if (!session || session.summaryShown) return;
  session.summaryShown = true;
  stopClockLoop();

  await new Promise(r => setTimeout(r, 850));
  if (!session) return;

  const st = session.state;
  const trophies = await collectAndAutoClaimNewTrophies();

  if (session.type === 'local_ai') {
    const isWin = st.status === 'won' && st.winner === 1;
    const isDraw = st.status === 'draw';
    const modeLabel = CONFIG.MODES[session.modeId]?.label || '單機練習';
    showMatchSummaryModal({
      outcomeType: isWin ? 'win' : isDraw ? 'draw' : 'loss',
      headline: isWin ? '勝利！擊敗 AI 對手' : isDraw ? '雙方和局' : '惜敗，再試一局！',
      subline: `${modeLabel} · 難度 ${session.aiProfile.toUpperCase()} · 共 ${st.ply} 手${extraReason ? `（${extraReason}）` : ''}`,
      scoreLine: '單機練習（不增減排位分）',
      coinsEarned: 0,
      extraCoinsNote: '線上排位可賺幣',
      trophies,
      replayLabel: '再戰一場',
      onReplay: () => startLocalAiSession(session.modeId, session.aiProfile)
    });
  } else if (session.type === 'local_passplay') {
    const isDraw = st.status === 'draw';
    showMatchSummaryModal({
      outcomeType: isDraw ? 'draw' : 'win',
      headline: isDraw ? '雙方和局' : `玩家 ${st.winner} 獲勝！`,
      subline: `同機對戰 · 共 ${st.ply} 手${extraReason ? `（${extraReason}）` : ''}`,
      scoreLine: '同機模式（不增減排位分）',
      coinsEarned: 0,
      trophies,
      replayLabel: '再來一局',
      onReplay: () => startPassPlaySession(session.modeId)
    });
  } else if (session.type === 'tutorial') {
    showMatchSummaryModal({
      outcomeType: 'clear',
      headline: '新手教學完成！',
      subline: '你已經掌握棋子輪轉與連線規則，可以開始實戰了',
      scoreLine: '教學模式',
      coinsEarned: 0,
      trophies,
      replayLabel: '直接挑戰 AI',
      onReplay: () => startLocalAiSession(session.modeId, 'lv2')
    });
  }
}

/* ---------- Worker 封裝 ---------- */
function initWorker() {
  try {
    aiWorker = new Worker('./js/worker.js?v=3.3.1', { type: 'module' });
    workerHealthy = true;

    aiWorker.onerror = (err) => {
      console.warn('[App] Worker runtime error, switching to fallback AI:', err);
      workerHealthy = false;
      for (const [, entry] of pendingWorkerReqs) {
        clearTimeout(entry.timer);
        entry.reject(new Error('worker_error'));
      }
      pendingWorkerReqs.clear();
    };

    aiWorker.onmessage = (e) => {
      const { reqId, type, payload } = e.data || {};
      const entry = pendingWorkerReqs.get(reqId);
      if (!entry) return;
      if (type === 'PROGRESS') { entry.onProgress?.(payload); return; }
      clearTimeout(entry.timer);
      pendingWorkerReqs.delete(reqId);
      if (type === 'ERROR') entry.reject(new Error(payload?.message || 'Worker error'));
      else entry.resolve(payload);
    };

    aiWorker.postMessage({ reqId: ++workerReqSeq, type: 'INIT', payload: { sessionId: workerSessionId } });
  } catch (err) {
    console.warn('[App] Web Worker unavailable:', err);
    workerHealthy = false;
  }
}

function startNewWorkerSession() {
  workerSessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  for (const [, entry] of pendingWorkerReqs) {
    clearTimeout(entry.timer);
    entry.reject(new Error('cancelled'));
  }
  pendingWorkerReqs.clear();
  if (aiWorker && workerHealthy) {
    aiWorker.postMessage({ reqId: ++workerReqSeq, type: 'NEW_SESSION', payload: { sessionId: workerSessionId } });
  }
}

function sendWorkerRequest(type, payload, onProgress = null, timeoutMs = 4500) {
  if (!aiWorker || !workerHealthy) return Promise.reject(new Error('No healthy worker'));
  const reqId = ++workerReqSeq;
  return new Promise((resolve, reject) => {
    const timer = timeoutMs > 0
      ? setTimeout(() => {
          pendingWorkerReqs.delete(reqId);
          reject(new Error('worker_timeout'));
        }, timeoutMs)
      : null;
    pendingWorkerReqs.set(reqId, { resolve, reject, onProgress, timer });
    aiWorker.postMessage({ reqId, type, payload: { ...payload, sessionId: workerSessionId } });
  });
}

function cancelWorkerAll() {
  if (aiWorker && workerHealthy) {
    aiWorker.postMessage({ reqId: ++workerReqSeq, type: 'CANCEL', payload: {} });
  }
  for (const [, entry] of pendingWorkerReqs) {
    clearTimeout(entry.timer);
    entry.reject(new Error('cancelled'));
  }
  pendingWorkerReqs.clear();
}

/* ---------- 三層每日殘局讀取（雲端 JSON -> Firebase 共享 -> 背景補算並鎖定） ---------- */
async function ensureDailyPuzzleLoaded() {
  const dateKey = getTaiwanDateKey(getServerNow());
  if (cachedDailyPuzzle && cachedDailyPuzzle.dateKey === dateKey) return cachedDailyPuzzle;
  if (generatingDailyPromise) return generatingDailyPromise;

  generatingDailyPromise = (async () => {
    // 1. 優先讀取 GitHub Actions 凌晨產生的靜態題目檔
    try {
      const resp = await fetch(`./daily_puzzle.json?t=${Date.now()}`, { cache: 'no-store' });
      if (resp.ok) {
        const json = await resp.json();
        if (json?.dateKey === dateKey) {
          const hydrated = hydratePuzzleFromMoves(json, dateKey);
          if (hydrated) {
            cachedDailyPuzzle = hydrated;
            return cachedDailyPuzzle;
          }
        }
      }
    } catch (_) {}

    // 2. 等待 Firebase 登入就緒後，讀取全體玩家共享快取（若為舊版灌水題則自動忽略並重算）
    const fb = await authReadyPromise;
    const db = fb?.db || null;
    if (db) {
      try {
        const snap = await db.ref(`daily_puzzles/${dateKey}`).once('value');
        if (snap.exists()) {
          const hydrated = hydratePuzzleFromMoves(snap.val(), dateKey);
          if (hydrated) {
            cachedDailyPuzzle = hydrated;
            return cachedDailyPuzzle;
          }
        }
      } catch (_) {}
    }

    // 3. 跨日空檔補位：由第一位進入的玩家算出真實 >= 3 步殘局並寫入共享
    let generated = null;
    try {
      const res = await sendWorkerRequest('GENERATE_DAILY_PUZZLE', { dateKey }, null, 6000);
      if (res?.puzzle && res.puzzle.plies >= 5) {
        generated = hydratePuzzleFromMoves(res.puzzle, dateKey) || res.puzzle;
      }
    } catch (_) {}

    if (generated && db && Array.isArray(generated.setupMoves) && generated.setupMoves.length > 0) {
      try {
        const snap = await db.ref(`daily_puzzles/${dateKey}`).once('value');
        const existingValid = snap.exists() ? hydratePuzzleFromMoves(snap.val(), dateKey) : null;
        if (existingValid) {
          cachedDailyPuzzle = existingValid;
          return cachedDailyPuzzle;
        }
        await db.ref(`daily_puzzles/${dateKey}`).set({
          dateKey,
          title: generated.title,
          stars: generated.stars,
          stepsToWin: generated.stepsToWin,
          plies: generated.plies,
          bestFirstMove: generated.bestFirstMove,
          setupMoves: generated.setupMoves
        });
      } catch (_) {}
    }

    cachedDailyPuzzle = generated;
    return cachedDailyPuzzle;
  })().finally(() => {
    generatingDailyPromise = null;
  });

  return generatingDailyPromise;
}

/* ---------- 銘牌與全模式費雪加秒棋鐘 ---------- */
function formatClockText(ms, warningMs) {
  const clamped = Math.max(0, ms);
  if (clamped < warningMs) return (clamped / 1000).toFixed(1) + 's';
  const totalSec = Math.ceil(clamped / 1000);
  return `${String(Math.floor(totalSec / 60)).padStart(2, '0')}:${String(totalSec % 60).padStart(2, '0')}`;
}

function commitLocalClockOnMove(moverSeat) {
  if (!session || !session.isLocalClock) return;
  const clockCfg = CONFIG.CLOCKS[CONFIG.MODES[session.modeId].clockKey];
  const now = performance.now();
  const elapsed = Math.max(0, now - session.lastClockTickAt);
  const remain = Math.max(0, session.localClocks[moverSeat] - elapsed);
  session.localClocks[moverSeat] = Math.min(clockCfg.capMs, remain + clockCfg.incrementMs);
  session.lastClockTickAt = now;
}

async function handleLocalTimeout(timedOutSeat) {
  if (!session || !session.isLocalClock || session.state.status !== 'playing' || session.timeoutHandling) return;
  session.timeoutHandling = true;
  session.localClocks[timedOutSeat] = 0;

  const player = timedOutSeat + 1;
  const elimRes = applyElimination(session.state, player, 'timeout');
  if (!elimRes.valid) {
    session.timeoutHandling = false;
    return;
  }

  session.state = elimRes.state;
  await BoardPool.playDeltaTransition(elimRes.delta, session.state, session.appearances);

  if (session.state.status !== 'playing') {
    renderSeatPlaques();
    updateArenaStatusText();
    renderArenaControls();
    BoardPool.sync(session.state, session.appearances, { interactable: false });
    const seatName = session.seats[timedOutSeat]?.name || `玩家 ${player}`;
    await triggerLocalMatchSummary(session.modeId === 'classic_1v1' ? `${seatName} 超時判負` : '對手超時淘汰');
    renderArenaControls();
    return;
  }

  session.lastClockTickAt = performance.now();
  session.timeoutHandling = false;

  showToast(`${session.seats[timedOutSeat]?.name || `玩家 ${player}`} 超時淘汰！`);
  renderSeatPlaques();
  updateArenaStatusText();
  BoardPool.sync(session.state, session.appearances, {
    interactable: session.type === 'local_passplay' || session.state.turn === session.mySeat + 1
  });

  if (session.type === 'local_ai' && session.state.turn !== session.mySeat + 1) {
    inputLocked = true;
    setTimeout(() => triggerLocalAiTurnIfNeeded(), 300);
  }
}

function renderSeatPlaques() {
  const topEl = document.getElementById('plaques-top');
  const botEl = document.getElementById('plaques-bottom');
  if (!session || !topEl || !botEl) return;

  const is3p = session.modeId === 'ffa_3p';
  const state = session.state;

  const buildPlaqueHtml = (seatIdx) => {
    const seat = session.seats[seatIdx] || { name: `空位 ${seatIdx + 1}` };
    const app = session.appearances[seatIdx];
    const player = seatIdx + 1;
    const isTurn = state.status === 'playing' && state.turn === player;
    const isElim = !state.alive[player];

    const isThreat =
      is3p &&
      state.status === 'playing' &&
      seatIdx !== session.mySeat &&
      hasImmediateThreat(state, player);

    const deltaObj = session.previewDeltas?.[seatIdx];
    const deltaText = deltaObj ? `勝 +${deltaObj.winDelta} / 負 ${deltaObj.lossDelta}` : (isElim ? '已出局' : '');

    const cls = ['seat-plaque', isTurn ? 'active-turn' : '', isElim ? 'eliminated' : '', isThreat ? 'threat-alert' : '']
      .filter(Boolean).join(' ');

    return `
      <div class="${cls}" data-plaque-seat="${seatIdx}">
        <svg class="plaque-symbol p${player}" viewBox="0 0 60 60">
          ${resolvePieceSVG(app?.pieceId || 'piece_default', seatIdx)}
        </svg>
        <div class="plaque-meta">
          <span class="plaque-name">${escapeHtml(seat.name || `玩家 ${player}`)}</span>
          ${deltaText ? `<span class="plaque-delta">${deltaText}</span>` : ''}
        </div>
        ${session.hasClock ? `<span class="plaque-clock" id="clock-seat-${seatIdx}">--:--</span>` : ''}
      </div>
    `;
  };

  if (is3p) {
    topEl.innerHTML = [0, 1, 2].map(buildPlaqueHtml).join('');
    botEl.innerHTML = '';
  } else {
    const mySeat = session.mySeat >= 0 ? session.mySeat : 0;
    topEl.innerHTML = buildPlaqueHtml(1 - mySeat);
    botEl.innerHTML = buildPlaqueHtml(mySeat);
  }
  lastClockStr.length = 0;
}

function startClockLoop() {
  stopClockLoop();
  if (!session || !session.hasClock) return;
  const clockCfg = CONFIG.CLOCKS[CONFIG.MODES[session.modeId].clockKey];

  const tick = () => {
    if (!session || !session.hasClock) return;
    const activeSeat = (session.state?.turn || 1) - 1;
    let clocks = [];

    if (session.isLocalClock) {
      const elapsed = session.state?.status === 'playing' ? Math.max(0, performance.now() - session.lastClockTickAt) : 0;
      clocks = session.localClocks.map((ms, idx) =>
        idx === activeSeat && session.state?.status === 'playing' ? Math.max(0, ms - elapsed) : ms
      );
    } else {
      clocks = getLiveClocks(session.roomData);
    }

    for (let i = 0; i < clocks.length; i++) {
      const ms = clocks[i];
      const str = formatClockText(ms, clockCfg.warningMs);
      if (lastClockStr[i] !== str) {
        lastClockStr[i] = str;
        const el = document.getElementById(`clock-seat-${i}`);
        if (el) {
          el.textContent = str;
          const isWarn = session.state?.status === 'playing' && i === activeSeat && ms > 0 && ms < clockCfg.warningMs;
          el.classList.toggle('clock-warn', isWarn);
          if (isWarn && (session.mySeat < 0 || i === session.mySeat)) playSfx('clock_warn');
        }
      }

      if (session.state?.status === 'playing' && i === activeSeat && ms <= 0) {
        if (session.isLocalClock) {
          handleLocalTimeout(activeSeat);
        } else if (session.roomData?.meta?.status === 'playing') {
          const hLen = (session.roomData.state?.h || '').length;
          session.timeoutClaimedForLen = session.timeoutClaimedForLen || new Set();
          if (!session.timeoutClaimedForLen.has(hLen)) {
            session.timeoutClaimedForLen.add(hLen);
            claimTimeout(activeSeat, hLen);
          }
        }
      }
    }
    clockRafId = requestAnimationFrame(tick);
  };
  clockRafId = requestAnimationFrame(tick);
}

function stopClockLoop() {
  if (clockRafId) { cancelAnimationFrame(clockRafId); clockRafId = null; }
}

/* ---------- 會話管理 ---------- */
function enterArenaUI(modeLabel) {
  document.getElementById('play-lobby').classList.add('hidden');
  document.getElementById('game-arena').classList.remove('hidden');
  document.getElementById('arena-mode-badge').textContent = modeLabel;
  document.getElementById('bottom-nav').classList.add('dimmed');
  BoardPool.reset();
}

function exitCurrentSession() {
  stopClockLoop();
  cancelWorkerAll();
  detachRoomListeners();
  leaveQueue();
  session = null;
  inputLocked = false;
  document.getElementById('game-arena').classList.add('hidden');
  document.getElementById('play-lobby').classList.remove('hidden');
  document.getElementById('arena-hint-bar').classList.add('hidden');
  document.getElementById('bottom-nav').classList.remove('dimmed');
  BoardPool.reset();
}

function updateArenaStatusText() {
  const el = document.getElementById('arena-status-text');
  if (!el || !session) return;

  if (session.roomData?.meta?.status === 'waiting_ready') {
    el.textContent = '等待對手進入棋盤…';
    return;
  }
  if (session.roomData?.meta?.status === 'waiting') {
    el.textContent = '等待玩家入座…';
    return;
  }

  const st = session.state;
  if (st.status === 'won') el.textContent = `玩家 ${st.winner} 獲勝！`;
  else if (st.status === 'draw') el.textContent = '雙方和局';
  else if (session.type === 'daily_puzzle') {
    const remainMoves = Math.max(1, Math.ceil(session.remainPlies / 2));
    el.textContent = `${session.puzzle.stepsToWin} 步必勝 · 剩 ${remainMoves} 手`;
  } else if (session.type === 'tutorial') {
    el.textContent = `教學步驟 ${session.tutStep + 1} / ${session.tutSteps.length}`;
  } else if (session.mySeat >= 0) {
    el.textContent = st.turn === session.mySeat + 1 ? '輪到你行動' : '等待對手行動…';
  } else {
    el.textContent = `輪到玩家 ${st.turn} 行動`;
  }
}

function renderArenaControls() {
  const el = document.getElementById('arena-controls');
  if (!el || !session) return;

  const summaryBtnHtml = session.lastSummary
    ? `<button type="button" class="btn-ghost btn-sm" id="btn-reopen-summary">查看結算</button>`
    : '';

  if (session.type === 'ranked_online') {
    if (session.roomData?.meta?.status === 'waiting_ready') {
      el.innerHTML = `<button type="button" class="btn-ghost btn-sm" id="btn-cancel-waiting-room">取消等待並離開</button>`;
      el.querySelector('#btn-cancel-waiting-room')?.addEventListener('click', () => exitCurrentSession());
      return;
    }

    if (session.state.status !== 'playing') {
      el.innerHTML = `${summaryBtnHtml}<button type="button" class="btn-primary btn-sm" id="btn-ranked-again">再配對一局</button>`;
      el.querySelector('#btn-reopen-summary')?.addEventListener('click', () => showMatchSummaryModal(session.lastSummary));
      el.querySelector('#btn-ranked-again')?.addEventListener('click', async () => {
        const m = session.modeId;
        exitCurrentSession();
        await joinQueue(m);
      });
      return;
    }

    const drawOfferedByOpp = session.roomData?.state?.drawOfferBy >= 0 && session.roomData.state.drawOfferBy !== session.mySeat;
    if (drawOfferedByOpp) {
      el.innerHTML = `<button type="button" class="btn-primary btn-sm" id="btn-accept-draw">接受提和</button><button type="button" class="btn-ghost btn-sm" id="btn-decline-draw">拒絕提和</button>`;
      el.querySelector('#btn-accept-draw').onclick = () => respondDraw(true);
      el.querySelector('#btn-decline-draw').onclick = () => respondDraw(false);
    } else {
      const canOfferDraw = session.modeId === 'classic_1v1' && session.state.ply >= CONFIG.MODES.classic_1v1.drawOfferAfter;
      el.innerHTML = `${canOfferDraw ? `<button type="button" class="btn-secondary btn-sm" id="btn-offer-draw">提議和局</button>` : ''}<button type="button" class="btn-ghost btn-sm" id="btn-resign">認輸</button>`;
      el.querySelector('#btn-offer-draw')?.addEventListener('click', () => offerDraw());
      el.querySelector('#btn-resign')?.addEventListener('click', () => resign());
    }
  } else if (session.type === 'custom_online') {
    const modeCfg = CONFIG.MODES[session.modeId];
    const seats = session.roomData?.seats || {};
    const seatBtns = [];
    for (let i = 0; i < modeCfg.players; i++) {
      if (!seats[i] || !seats[i].uid) seatBtns.push(`<button type="button" class="btn-secondary btn-sm" data-claim-seat="${i}">入座 ${i + 1}</button>`);
    }
    const isFinished = session.roomData?.meta?.status === 'finished';
    el.innerHTML = `<span class="arena-mode-badge">房號：${session.roomId}</span>${seatBtns.join('')}${summaryBtnHtml}${isFinished && session.mySeat >= 0 ? `<button type="button" class="btn-primary btn-sm" id="btn-custom-restart">原地再戰</button>` : ''}`;
    el.querySelectorAll('[data-claim-seat]').forEach(b => { b.onclick = () => claimCustomSeat(Number(b.dataset.claimSeat)); });
    el.querySelector('#btn-reopen-summary')?.addEventListener('click', () => showMatchSummaryModal(session.lastSummary));
    el.querySelector('#btn-custom-restart')?.addEventListener('click', () => restartCustomRoom());
  } else if (session.type === 'local_ai' || session.type === 'local_passplay') {
    el.innerHTML = `${summaryBtnHtml}<button type="button" class="btn-secondary btn-sm" id="btn-local-restart">重新開局</button>`;
    el.querySelector('#btn-reopen-summary')?.addEventListener('click', () => showMatchSummaryModal(session.lastSummary));
    el.querySelector('#btn-local-restart').onclick = () => {
      if (session.type === 'local_ai') startLocalAiSession(session.modeId, session.aiProfile);
      else startPassPlaySession(session.modeId);
    };
  } else if (session.type === 'daily_puzzle') {
    const playing = session.state.status === 'playing';
    el.innerHTML = `
      ${summaryBtnHtml}
      ${playing ? `<button type="button" class="btn-secondary btn-sm" id="btn-puzzle-hint">查看提示 (標出最佳步)</button>` : ''}
      <button type="button" class="btn-ghost btn-sm" id="btn-puzzle-reset">重置本題</button>
    `;
    el.querySelector('#btn-reopen-summary')?.addEventListener('click', () => showMatchSummaryModal(session.lastSummary));
    el.querySelector('#btn-puzzle-hint')?.addEventListener('click', async () => {
      if (!session || session.type !== 'daily_puzzle' || inputLocked || session.state.status !== 'playing') return;
      inputLocked = true;
      try {
        let hintCell = -1;
        try {
          const res = await sendWorkerRequest('PUZZLE_HINT', {
            puzzleState: session.state,
            maxRemainPlies: session.remainPlies
          }, null, 1500);
          hintCell = res?.hintCell ?? -1;
        } catch (_) {
          hintCell = findPuzzleHintLocal(session.state, session.remainPlies);
        }
        if (hintCell < 0) hintCell = findPuzzleHintLocal(session.state, session.remainPlies);

        if (hintCell >= 0) {
          session.hintCell = hintCell;
          session.usedHint = true;
          playSfx('ui_click');
          showToast('已用高亮框標出當下必勝的最佳落點！');
          BoardPool.sync(session.state, session.appearances, {
            interactable: true,
            hintCell: session.hintCell,
            showOrder: true
          });
        }
      } finally {
        inputLocked = false;
      }
    });
    el.querySelector('#btn-puzzle-reset')?.addEventListener('click', () => startDailyPuzzleSession());
  } else {
    el.innerHTML = summaryBtnHtml;
    el.querySelector('#btn-reopen-summary')?.addEventListener('click', () => showMatchSummaryModal(session.lastSummary));
  }
}

function startLocalAiSession(modeId, aiProfile = 'lv2') {
  startNewWorkerSession();
  const user = getCurrentUser();
  const myLoadout = user?.profile?.equipped || CONFIG.COSMETIC_SLOTS.defaults;
  const modeCfg = CONFIG.MODES[modeId];
  const clockCfg = CONFIG.CLOCKS[modeCfg.clockKey];

  const seats = [{ name: user?.profile?.name || '你' }];
  const appearances = [resolveSeatAppearance(0, myLoadout, { isSelf: true, cleanView })];
  for (let i = 1; i < modeCfg.players; i++) {
    seats.push({ name: `AI (${aiProfile.toUpperCase()}) #${i}` });
    appearances.push(resolveSeatAppearance(i, myLoadout, { isSelf: false, cleanView }));
  }

  session = {
    type: 'local_ai',
    modeId,
    aiProfile,
    state: createInitialState(modeId),
    mySeat: 0,
    seats,
    appearances,
    hasClock: true,
    isLocalClock: true,
    localClocks: Array(modeCfg.players).fill(clockCfg.initialMs),
    lastClockTickAt: performance.now(),
    timeoutHandling: false
  };
  enterArenaUI(`${modeCfg.label} · 單機 AI`);
  renderSeatPlaques();
  renderArenaControls();
  updateArenaStatusText();
  BoardPool.sync(session.state, session.appearances, { interactable: true, forceRedraw: true });
  startClockLoop();
}

async function triggerLocalAiTurnIfNeeded() {
  if (!session || session.type !== 'local_ai' || session.state.status !== 'playing') return;
  if (session.state.turn === session.mySeat + 1) return;

  inputLocked = true;
  updateArenaStatusText();

  const currentSessionRef = session;
  const aiBudget = CONFIG.AI_PROFILES?.[session.aiProfile]?.timeBudgetMs || 500;
  const timeoutLimit = Math.max(1800, aiBudget + 900);
  let chosenMove = -1;

  try {
    const res = await sendWorkerRequest(
      'AI_MOVE',
      { modeId: session.modeId, state: session.state, profileKey: session.aiProfile },
      null,
      timeoutLimit
    );
    chosenMove = res?.bestMove ?? -1;
  } catch (_) {
    chosenMove = computeFallbackAiMove(currentSessionRef.state);
  }

  if (!session || session !== currentSessionRef || session.state.status !== 'playing') {
    inputLocked = false;
    return;
  }

  if (chosenMove < 0 || !isLegalMove(session.state, chosenMove)) {
    chosenMove = computeFallbackAiMove(session.state);
  }

  if (chosenMove >= 0) {
    const moverSeat = session.state.turn - 1;
    const moveRes = applyMove(session.state, chosenMove);
    if (moveRes.valid) {
      commitLocalClockOnMove(moverSeat);
      session.state = moveRes.state;
      await BoardPool.playDeltaTransition(moveRes.delta, session.state, session.appearances);
      renderSeatPlaques();
      updateArenaStatusText();
      renderArenaControls();
      BoardPool.sync(session.state, session.appearances, { interactable: session.state.turn === session.mySeat + 1 });

      if (session.state.status !== 'playing') {
        await triggerLocalMatchSummary();
        renderArenaControls();
        return;
      }

      if (session.state.turn !== session.mySeat + 1) {
        inputLocked = true;
        setTimeout(() => triggerLocalAiTurnIfNeeded(), 300);
      }
      return;
    }
  }
  inputLocked = false;
}

function startPassPlaySession(modeId) {
  const eq = getCurrentUser()?.profile?.equipped || CONFIG.COSMETIC_SLOTS.defaults;
  const modeCfg = CONFIG.MODES[modeId];
  const clockCfg = CONFIG.CLOCKS[modeCfg.clockKey];
  const seats = Array.from({ length: modeCfg.players }, (_, i) => ({ name: `玩家 ${i + 1}` }));
  const appearances = Array.from({ length: modeCfg.players }, (_, i) => resolveSeatAppearance(i, eq, { isSelf: true, cleanView: false }));

  session = {
    type: 'local_passplay',
    modeId,
    state: createInitialState(modeId),
    mySeat: -1,
    seats,
    appearances,
    hasClock: true,
    isLocalClock: true,
    localClocks: Array(modeCfg.players).fill(clockCfg.initialMs),
    lastClockTickAt: performance.now(),
    timeoutHandling: false
  };
  enterArenaUI(`${modeCfg.label} · 同機對戰`);
  renderSeatPlaques();
  renderArenaControls();
  updateArenaStatusText();
  BoardPool.sync(session.state, session.appearances, { interactable: true, forceRedraw: true });
  startClockLoop();
}

async function startDailyPuzzleSession() {
  const btn = document.getElementById('btn-start-daily-puzzle');
  if (btn) btn.disabled = true;

  try {
    const puzzle = await ensureDailyPuzzleLoaded();
    if (!puzzle) {
      showToast('今日題目正在雲端演算中，請稍候再試');
      return;
    }
    const eq = getCurrentUser()?.profile?.equipped || CONFIG.COSMETIC_SLOTS.defaults;

    session = {
      type: 'daily_puzzle',
      modeId: 'classic_1v1',
      puzzle,
      initialState: puzzle.state,
      state: puzzle.state,
      remainPlies: puzzle.plies,
      hintCell: -1,
      usedHint: false,
      mySeat: 0,
      seats: [{ name: '挑戰者 (你)' }, { name: '殘局守關 AI' }],
      appearances: [
        resolveSeatAppearance(0, eq, { isSelf: true, cleanView: false }),
        resolveSeatAppearance(1, eq, { isSelf: false, cleanView })
      ],
      hasClock: false,
      startedAt: performance.now(),
      attempts: 1
    };

    switchTab('play', true);
    enterArenaUI(`每日殘局 · ${renderStarsText(puzzle.stars)}`);

    const hintBar = document.getElementById('arena-hint-bar');
    hintBar.textContent = `【${puzzle.title}｜${puzzle.stepsToWin} 步必勝】棋子右上角 1~4 為落子順序（1 號虛線框下一手會消失）。`;
    hintBar.classList.remove('hidden');

    renderSeatPlaques();
    renderArenaControls();
    updateArenaStatusText();
    BoardPool.sync(session.state, session.appearances, { interactable: true, showOrder: true, forceRedraw: true });
  } finally {
    if (btn) btn.disabled = false;
  }
}

function startTutorialSession(modeId = 'classic_1v1') {
  const eq = getCurrentUser()?.profile?.equipped || CONFIG.COSMETIC_SLOTS.defaults;
  const is3p = modeId === 'ffa_3p';

  const tutSteps = is3p ? [
    { cell: 12, text: '三人教學 (1/3)：三人混戰在 5×5 棋盤進行，每人最多留 3 顆棋子，先連成 3 顆就獲勝！' },
    { cell: 13, text: '三人教學 (2/3)：再下一顆連成兩子！如果場上某位對手快要連成 3 顆，他的名牌會亮起紅色警戒圈。' },
    { cell: 14, text: '三人教學 (3/3)：完成三子連線奪冠！記住：下第 4 顆時最舊的虛線棋子會先消失喔。' }
  ] : [
    { cell: 6,  text: '雙人教學 (1/4)：點擊高亮格落子。雙人模式目標是連成 4 顆棋子。' },
    { cell: 12, text: '雙人教學 (2/4)：繼續延伸斜線（每人場上最多同時保留 4 顆棋子）。' },
    { cell: 18, text: '雙人教學 (3/4)：場上滿 4 顆時，最舊的棋子會出現「虛線框」，代表下一手它會消失。' },
    { cell: 24, text: '雙人教學 (4/4)：完成四子連線！記住：棋子剛消失的那一格，當回合不能馬上重下。' }
  ];

  const seats = is3p
    ? [{ name: '學員 (你)' }, { name: '教學對手 A' }, { name: '教學對手 B' }]
    : [{ name: '學員 (你)' }, { name: '教學對手' }];

  const appearances = seats.map((_, i) => resolveSeatAppearance(i, eq, { isSelf: i === 0, cleanView: false }));

  session = { type: 'tutorial', modeId, state: createInitialState(modeId), mySeat: 0, seats, appearances, hasClock: false, tutSteps, tutStep: 0 };
  enterArenaUI(is3p ? '三人混戰新手教學' : '雙人對戰新手教學');

  const hintBar = document.getElementById('arena-hint-bar');
  hintBar.textContent = tutSteps[0].text;
  hintBar.classList.remove('hidden');

  renderSeatPlaques();
  renderArenaControls();
  updateArenaStatusText();
  BoardPool.sync(session.state, session.appearances, { interactable: true, tutorialTarget: tutSteps[0].cell, forceRedraw: true });
}

async function onBoardCellClick(cell) {
  if (!session || inputLocked || session.state.status !== 'playing') return;

  if (session.type === 'ranked_online' || session.type === 'custom_online') {
    if (session.roomData?.meta?.status !== 'playing') return;
    if (session.mySeat < 0 || session.state.turn !== session.mySeat + 1) return;
    inputLocked = true;
    const res = await submitMove(cell);
    inputLocked = false;
    if (!res.ok) showToast('落子無效或已超時');
    return;
  }

  if (session.type === 'local_passplay' || session.type === 'local_ai') {
    if (session.type === 'local_ai' && session.state.turn !== session.mySeat + 1) return;
    const moverSeat = session.state.turn - 1;
    const moveRes = applyMove(session.state, cell);
    if (!moveRes.valid) return;
    commitLocalClockOnMove(moverSeat);
    session.state = moveRes.state;
    await BoardPool.playDeltaTransition(moveRes.delta, session.state, session.appearances);
    renderSeatPlaques();
    updateArenaStatusText();
    renderArenaControls();
    BoardPool.sync(session.state, session.appearances, { interactable: session.type === 'local_passplay' || session.state.turn === session.mySeat + 1 });

    if (session.state.status !== 'playing') {
      await triggerLocalMatchSummary();
      renderArenaControls();
      return;
    }

    if (session.type === 'local_ai') {
      inputLocked = true;
      setTimeout(() => triggerLocalAiTurnIfNeeded(), 260);
    }
    return;
  }

  if (session.type === 'daily_puzzle') {
    inputLocked = true;
    try {
      let res = null;
      try {
        res = await sendWorkerRequest('PUZZLE_STEP', {
          puzzleState: session.state,
          moveCell: cell,
          maxRemainPlies: session.remainPlies
        }, null, 1800);
      } catch (_) {
        res = evaluatePuzzleStepLocal(session.state, cell, session.remainPlies);
      }

      if (!res || !res.validMove || res.blunder) {
        playSfx('blunder');
        session.attempts += 1;
        showToast('這步無法在剩餘手數內必勝，再想想看（或點下方查看提示）！');
        BoardPool.sync(session.state, session.appearances, {
          interactable: true,
          hintCell: session.hintCell,
          showOrder: true
        });
        return;
      }

      session.hintCell = -1;
      const pMove = applyMove(session.state, cell);
      session.state = pMove.state;
      session.remainPlies -= 1;
      await BoardPool.playDeltaTransition(pMove.delta, session.state, session.appearances);

      if (res.solved || session.state.status === 'won') {
        const clearMs = Math.round(performance.now() - session.startedAt);
        const effectiveAttempts = session.usedHint ? Math.max(2, session.attempts) : session.attempts;
        const rec = await recordDailyPuzzleClear(clearMs, effectiveAttempts, getServerNow());
        const trophies = await collectAndAutoClaimNewTrophies();

        BoardPool.sync(session.state, session.appearances, { interactable: false, showOrder: true });
        updateArenaStatusText();

        await new Promise(r => setTimeout(r, 850));
        showMatchSummaryModal({
          outcomeType: 'clear',
          headline: `${renderStarsText(session.puzzle.stars)} 殘局通關！`,
          subline: `【${session.puzzle.title}】通關耗時 ${(clearMs / 1000).toFixed(1)} 秒`,
          scoreLine: rec.ok ? `解謎連勝：${rec.streak} 天` : '今日已完成解謎',
          coinsEarned: rec.ok ? (rec.grantedCoins || 0) : 0,
          extraCoinsNote: rec.ok ? (effectiveAttempts === 1 ? '無失誤首通加成' : '通關獎勵') : '今日已領取',
          trophies,
          replayLabel: '再玩一次本題',
          onReplay: () => startDailyPuzzleSession(),
          onExit: () => { exitCurrentSession(); switchTab('puzzle', true); }
        });
        renderArenaControls();
        return;
      }

      if (res.replyMove >= 0) {
        const dMove = applyMove(session.state, res.replyMove);
        if (dMove.valid) {
          session.state = dMove.state;
          session.remainPlies -= 1;
          await BoardPool.playDeltaTransition(dMove.delta, session.state, session.appearances);
        }
      }

      renderSeatPlaques();
      updateArenaStatusText();
      BoardPool.sync(session.state, session.appearances, { interactable: true, showOrder: true });
    } finally {
      inputLocked = false;
    }
    return;
  }

  if (session.type === 'tutorial') {
    const curStep = session.tutSteps[session.tutStep];
    if (cell !== curStep.cell) return;
    const pMove = applyMove(session.state, cell);
    session.state = pMove.state;
    await BoardPool.playDeltaTransition(pMove.delta, session.state, session.appearances);

    if (session.state.status === 'won') {
      BoardPool.sync(session.state, session.appearances, { interactable: false });
      updateArenaStatusText();
      await triggerLocalMatchSummary();
      renderArenaControls();
      return;
    }

    const dummyPool = session.modeId === 'ffa_3p' ? [0, 4, 20, 24] : [0, 4, 20];
    while (session.state.status === 'playing' && session.state.turn !== 1) {
      const oppCell = dummyPool.find(c => session.state.board[c] === 0) ?? 1;
      const oMove = applyMove(session.state, oppCell);
      if (oMove.valid) {
        session.state = oMove.state;
        await BoardPool.playDeltaTransition(oMove.delta, session.state, session.appearances);
      } else break;
    }

    session.tutStep += 1;
    const nextStep = session.tutSteps[session.tutStep];
    document.getElementById('arena-hint-bar').textContent = nextStep.text;
    renderSeatPlaques();
    updateArenaStatusText();
    BoardPool.sync(session.state, session.appearances, { interactable: true, tutorialTarget: nextStep.cell });
  }
}

/* ---------- 白話規則速查與互動動畫圖例彈窗 ---------- */
function openRuleCornerModal() {
  playSfx('ui_click');
  const html = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <h3>玩法說明與動畫圖例</h3>
      <button type="button" class="btn-ghost btn-xs" id="btn-close-modal">關閉</button>
    </div>
    <ul style="font-size:12px;color:var(--text-muted);padding-left:18px;line-height:1.65;margin-bottom:12px;">
      <li><strong>雙人對戰</strong>：每人場上最多留 <strong>4 顆棋子</strong>，連成 4 顆獲勝（初始 30 秒，每步 +2 秒）。</li>
      <li><strong>三人混戰</strong>：每人場上最多留 <strong>3 顆棋子</strong>，誰先連成 3 顆獲勝（初始 20 秒，每步 +1 秒）；超時者棋子清空淘汰，剩下兩人繼續打。</li>
      <li><strong>輪轉消失規則</strong>：場上棋子滿了之後，再下新一顆時「最舊的那顆」會先消失，而且當回合不能立刻重下剛消失的那一格。</li>
    </ul>
    <h4 style="font-size:13px;">畫面提示圖例（點擊可重播動畫）</h4>
    <div class="legend-list" id="rule-legend-list">
      <div class="legend-row" data-demo="doomed">
        <div class="legend-demo cell p1 doomed" style="color:var(--p1-color);">
          <svg viewBox="0 0 60 60" class="piece-slot">${resolvePieceSVG('piece_default', 0)}</svg>
        </div>
        <div class="legend-text">
          <strong>虛線框（即將消失）</strong>
          <small>代表這顆是你最舊的棋子，下一手落子前它就會消失，當回合不能重下這格。</small>
        </div>
      </div>
      <div class="legend-row" data-demo="vanish">
        <div class="legend-demo cell p2" id="demo-vanish-box" style="color:var(--p2-color);">
          <svg viewBox="0 0 60 60" class="piece-slot" id="demo-vanish-svg">${resolvePieceSVG('piece_black_eclipse', 1)}</svg>
        </div>
        <div class="legend-text">
          <strong>棋子退場特效（點擊演示星核爆裂）</strong>
          <small>超過數量上限時，最舊的棋子會自動退場消失（商店收錄 10 款炫酷退場特效）。</small>
        </div>
      </div>
      <div class="legend-row" data-demo="threat">
        <div class="legend-demo seat-plaque threat-alert" style="padding:4px;justify-content:center;">
          <svg viewBox="0 0 60 60" style="width:26px;height:26px;color:var(--p3-color);">${resolvePieceSVG('piece_default', 2)}</svg>
        </div>
        <div class="legend-text">
          <strong>三人局紅色警戒圈</strong>
          <small>只有三人混戰會出現，提醒你這位對手下一手就要連成三顆贏了，快去擋他！</small>
        </div>
      </div>
      <div class="legend-row" data-demo="winbeam">
        <div class="legend-demo" id="demo-win-box" style="position:relative;padding:2px;">
          <div data-cell="0" style="position:absolute;left:18%;top:18%;width:4px;height:4px;"></div>
          <div data-cell="1" style="position:absolute;left:82%;top:82%;width:4px;height:4px;"></div>
          <svg id="demo-win-svg" class="winline-layer"></svg>
        </div>
        <div class="legend-text">
          <strong>勝利連線光束（點擊演示天雷斷界）</strong>
          <small>成功連成一線立即獲勝（商店收錄天雷斷界、終焉一閃、神域裁決等 10 款必殺光束）。</small>
        </div>
      </div>
    </div>
  `;

  openModal(html);
  const winBox = document.getElementById('demo-win-box');
  const winSvg = document.getElementById('demo-win-svg');
  requestAnimationFrame(() => renderWinLine(winSvg, [0, 1], 1, 'line_thunder_rift', winBox));

  document.getElementById('btn-close-modal').onclick = closeModal;
  document.querySelectorAll('#rule-legend-list [data-demo]').forEach((row) => {
    row.addEventListener('click', () => {
      const kind = row.dataset.demo;
      if (kind === 'vanish') {
        const box = document.getElementById('demo-vanish-box');
        const svg = document.getElementById('demo-vanish-svg');
        playSfx('vanish');
        playVanishEffect(box, svg, 'vanish_star_burst', { keepPieceAfter: true });
      } else if (kind === 'winbeam') {
        clearWinLine(winSvg);
        requestAnimationFrame(() => renderWinLine(winSvg, [0, 1], 1, 'line_thunder_rift', winBox));
        playSfx('win');
      } else {
        playSfx('ui_click');
      }
    });
  });
}

function openModal(html) {
  const root = document.getElementById('modal-root');
  document.getElementById('modal-card').innerHTML = html;
  root.classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modal-root').classList.add('hidden');
  document.getElementById('modal-card').innerHTML = '';
}

function showToast(text) {
  const box = document.getElementById('toast-container');
  if (!box || !text) return;
  const item = document.createElement('div');
  item.className = 'toast-item';
  item.textContent = text;
  box.appendChild(item);
  setTimeout(() => item.remove(), 3200);
}

function switchTab(tabId, force = false) {
  if (!force && session && activeTab === 'play' && tabId !== 'play') {
    if (session.state?.status === 'playing') {
      if (!confirm('對局正在進行中，確定要離開目前棋盤嗎？')) return;
    }
    exitCurrentSession();
  }
  activeTab = tabId;
  syncMuteIcon();
  document.querySelectorAll('#bottom-nav .nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
  document.querySelectorAll('.stage-view').forEach(v => v.classList.remove('active'));

  if (tabId === 'play') {
    unmountHub();
    document.getElementById('view-play').classList.add('active');
  } else if (tabId === 'puzzle') {
    unmountHub();
    document.getElementById('view-puzzle').classList.add('active');
    renderDailyPuzzleLobbyCard();
  } else {
    const hubEl = document.getElementById('view-hub');
    hubEl.classList.add('active');
    mountHub(tabId, hubEl);
  }
}

async function renderDailyPuzzleLobbyCard() {
  const dateKey = getTaiwanDateKey(getServerNow());
  document.getElementById('puzzle-date-tag').textContent = dateKey;
  const box = document.getElementById('puzzle-card-meta');
  box.innerHTML = `<div style="font-size:13px;color:var(--text-muted);margin:8px 0;">正在載入今日殘局…</div>`;

  const p = await ensureDailyPuzzleLoaded();
  if (!p) {
    box.innerHTML = `<div style="font-size:13px;color:var(--text-muted);margin:8px 0;">今日殘局演算中，請稍候點擊重新整理。</div>`;
    return;
  }
  const user = getCurrentUser();
  const solved = Boolean(user?.daily?.[dateKey]?.puzzleSolved);
  const streak = user?.stats?.dailyPuzzle?.currentStreak || 0;
  box.innerHTML = `
    <div style="font-size:13px;margin:8px 0;line-height:1.6;">
      <div>今日題目：<strong>${escapeHtml(p.title)}</strong>（${p.stepsToWin} 步必勝）</div>
      <div>難度星級：<span style="color:var(--p3-color);letter-spacing:1px;">${renderStarsText(p.stars)}</span>（${p.stars} 星）</div>
      <div style="color:var(--text-muted);">狀態：${solved ? '今日已通關 ✓' : '尚未通關'} · 連續通關：${streak} 天</div>
    </div>
  `;
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = resolve;
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

async function lazyInitFirebase() {
  if (!CONFIG.FIREBASE.apiKey || CONFIG.FIREBASE.apiKey === 'YOUR_API_KEY') return null;
  try {
    const base = 'https://www.gstatic.com/firebasejs/10.12.2';
    await loadScript(`${base}/firebase-app-compat.js`);
    await Promise.all([
      loadScript(`${base}/firebase-auth-compat.js`),
      loadScript(`${base}/firebase-database-compat.js`)
    ]);
    if (!window.firebase.apps.length) window.firebase.initializeApp(CONFIG.FIREBASE);
    return {
      auth: window.firebase.auth(),
      db: window.firebase.database(),
      GoogleAuthProvider: window.firebase.auth.GoogleAuthProvider,
      ServerValue: window.firebase.database.ServerValue
    };
  } catch (err) {
    console.warn('[App] Firebase lazy load failed:', err);
    return null;
  }
}

function setupPwaInstall() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js?v=3.3.1').catch(() => {});
  }

  let deferredInstallPrompt = null;
  const installBtn = document.getElementById('btn-install-app');
  if (!installBtn) return;

  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);

  if (isStandalone) return;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installBtn.classList.remove('hidden');
  });

  if (isIos) installBtn.classList.remove('hidden');

  installBtn.onclick = async () => {
    playSfx('ui_click');
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        installBtn.classList.add('hidden');
        showToast('已開始安裝至桌面！');
      }
      deferredInstallPrompt = null;
    } else if (isIos) {
      openModal(`
        <h3 style="margin-bottom:8px;">安裝到 iPhone / iPad 桌面</h3>
        <ol style="font-size:13px;color:var(--text-muted);padding-left:18px;line-height:1.8;margin-bottom:14px;">
          <li>點擊 Safari 瀏覽器底部（或右上角）的 <strong>「分享 ⬆」</strong> 圖示。</li>
          <li>往下滑動選單，點擊 <strong>「加入主畫面」</strong> 即可建立全螢幕 App 圖示！</li>
        </ol>
        <button type="button" class="btn-primary btn-lg" id="btn-close-ios-guide">我知道了</button>
      `);
      document.getElementById('btn-close-ios-guide').onclick = closeModal;
    }
  };
}

async function bootstrap() {
  window.addEventListener('pointerdown', unlockAudio, { once: true });
  BoardPool.init(document.getElementById('board-grid'), document.getElementById('winline-layer'), onBoardCellClick);
  setupPwaInstall();

  document.querySelectorAll('#bottom-nav .nav-btn').forEach(btn => {
    btn.addEventListener('click', () => { playSfx('ui_click'); switchTab(btn.dataset.tab); });
  });

  document.getElementById('btn-top-coins').onclick = () => switchTab('shop');
  document.getElementById('btn-rule-corner').onclick = openRuleCornerModal;
  document.getElementById('modal-backdrop').onclick = closeModal;
  document.getElementById('btn-arena-exit').onclick = () => exitCurrentSession();

  syncMuteIcon();
  document.getElementById('btn-top-mute').onclick = () => {
    setMuted(!getAudioSettings().muted);
    syncMuteIcon();
  };

  document.querySelectorAll('#lobby-mode-switch .mode-btn').forEach(btn => {
    btn.onclick = () => {
      playSfx('ui_click');
      lobbyModeId = btn.dataset.mode;
      document.querySelectorAll('#lobby-mode-switch .mode-btn').forEach(b => b.classList.toggle('active', b === btn));
      updateLobbyTierCard(getCurrentUser());
    };
  });

  document.getElementById('btn-start-ai').onclick = () => startLocalAiSession(lobbyModeId, document.getElementById('select-ai-level').value);
  document.getElementById('btn-start-passplay').onclick = () => startPassPlaySession(lobbyModeId);
  document.getElementById('btn-start-tutorial').onclick = () => startTutorialSession(lobbyModeId);
  document.getElementById('btn-start-daily-puzzle').onclick = () => startDailyPuzzleSession();

  document.getElementById('btn-start-ranked').onclick = async () => {
    const res = await joinQueue(lobbyModeId);
    if (!res.ok) {
      if (res.reason === 'cooldown') showToast(`排隊冷卻中，請於 ${res.remainSec} 秒後再試`);
      else showToast('目前為離線模式，請先確認網路連線');
    }
  };

  document.getElementById('btn-open-custom').onclick = () => {
    openModal(`
      <h3 style="margin-bottom:10px;">好友房間碼對戰</h3>
      <button type="button" class="btn-primary btn-lg" id="btn-modal-create-room" style="margin-bottom:10px;">建立新房間 (${CONFIG.MODES[lobbyModeId].label})</button>
      <div style="display:flex;gap:6px;">
        <input type="text" id="input-room-code" maxlength="6" placeholder="輸入 6 位房號" style="flex:1;text-transform:uppercase;"/>
        <button type="button" class="btn-secondary" id="btn-modal-join-room">加入</button>
      </div>
    `);
    document.getElementById('btn-modal-create-room').onclick = async () => {
      const r = await createCustomRoom(lobbyModeId);
      if (r.ok) { closeModal(); showToast(`已建立房間：${r.roomCode}`); }
      else showToast('離線狀態無法建立房間');
    };
    document.getElementById('btn-modal-join-room').onclick = async () => {
      const r = await joinCustomRoom(document.getElementById('input-room-code').value);
      if (r.ok) closeModal();
      else showToast('找不到該房間或房號格式錯誤');
    };
  };

  initWorker();

  ensureDailyPuzzleLoaded().then(() => {
    if (activeTab === 'puzzle') renderDailyPuzzleLobbyCard();
  }).catch(() => {});

  const fb = await lazyInitFirebase();
  await initAccount(fb);
  resolveAuthReady(fb);

  subscribeAccount((user) => {
    if (!user) return;
    applyBoardTheme(user.profile?.equipped?.theme || 'theme_obsidian');
    setAudioPack(user.profile?.equipped?.audio || 'audio_crystal');
    document.getElementById('top-identity').innerHTML = renderIdentityBadge(user.profile?.name, user.profile?.equipped?.frame);
    document.getElementById('top-coins-val').textContent = String(user.wallet?.coins ?? 0);
    updateLobbyTierCard(user);
    for (const t of popToastQueue()) {
      showToast(String(t.text || ''));
    }
  });

  initNetwork(fb, {
    onConnectionChange: (online) => { document.getElementById('conn-dot').className = `conn-dot ${online ? 'online' : 'offline'}`; },
    onQueueUpdate: (q) => {
      if (q.active) {
        const showAiBtn = Boolean(q.aiFillReady || document.getElementById('btn-accept-ai-fill'));
        openModal(`
          <h3 style="margin-bottom:8px;">配對對手中…</h3>
          <p style="font-size:13px;color:var(--text-muted);margin-bottom:12px;">模式：${CONFIG.MODES[q.modeId].label} · 搜尋分差 ±${q.range}</p>
          <div id="queue-ai-offer-slot">
            ${showAiBtn ? `<button type="button" class="btn-secondary btn-lg" id="btn-accept-ai-fill" style="margin-bottom:8px;">等待較久，改與 AI 對戰</button>` : ''}
          </div>
          <button type="button" class="btn-ghost btn-lg" id="btn-cancel-queue">取消配對</button>
        `);
        const aiBtn = document.getElementById('btn-accept-ai-fill');
        if (aiBtn) {
          aiBtn.onclick = async () => { await leaveQueue(); closeModal(); startLocalAiSession(q.modeId, 'lv3'); };
        }
        document.getElementById('btn-cancel-queue').onclick = () => { leaveQueue(); closeModal(); };
      } else if (document.getElementById('btn-cancel-queue')) {
        closeModal();
      }
    },
    onAiFillOffer: (modeId) => {
      const slot = document.getElementById('queue-ai-offer-slot');
      if (!slot) return;
      slot.innerHTML = `<button type="button" class="btn-secondary btn-lg" id="btn-accept-ai-fill" style="margin-bottom:8px;">等待較久，改與 AI 對戰</button>`;
      document.getElementById('btn-accept-ai-fill').onclick = async () => { await leaveQueue(); closeModal(); startLocalAiSession(modeId, 'lv3'); };
    },
    onRoomStateChange: async ({ roomType, roomId, modeId, mySeat, roomData, engineState, deltas }) => {
      closeModal();
      const modeCfg = CONFIG.MODES[modeId];
      const seatsArr = Array.from({ length: modeCfg.players }, (_, i) => roomData.seats?.[i] || null);
      const appearances = seatsArr.map((s, idx) => resolveSeatAppearance(idx, s?.loadoutSnapshot, { isSelf: idx === mySeat, cleanView }));
      const isFirstEnter = !session || session.roomId !== roomId;
      const prevLen = session?.lastDeltaCount ?? 0;
      const canAct = roomData.meta?.status === 'playing' && mySeat >= 0 && engineState.turn === mySeat + 1;

      session = {
        type: roomType === 'ranked' ? 'ranked_online' : 'custom_online',
        roomId, modeId, mySeat, roomData, state: engineState, seats: seatsArr, appearances,
        previewDeltas: roomType === 'ranked' ? previewMatchDelta(modeId, seatsArr) : null,
        hasClock: true, isLocalClock: false, lastDeltaCount: deltas.length,
        summaryShown: isFirstEnter ? false : session?.summaryShown,
        lastSummary: isFirstEnter ? null : session?.lastSummary
      };

      if (isFirstEnter) {
        playSfx('match_found');
        enterArenaUI(`${modeCfg.label} · ${roomType === 'ranked' ? '排位賽' : '好友房'}`);
        BoardPool.sync(engineState, appearances, { interactable: canAct, forceRedraw: true });
      } else if (deltas.length === prevLen + 1) {
        await BoardPool.playDeltaTransition(deltas[deltas.length - 1], engineState, appearances);
        BoardPool.sync(engineState, appearances, { interactable: canAct });
      } else {
        BoardPool.sync(engineState, appearances, { interactable: canAct, forceRedraw: true });
      }

      renderSeatPlaques();
      renderArenaControls();
      updateArenaStatusText();
      startClockLoop();

      if (mySeat < 0 && engineState.status !== 'playing' && !session.summaryShown) {
        session.summaryShown = true;
        setTimeout(() => {
          const isDraw = engineState.status === 'draw';
          showMatchSummaryModal({
            outcomeType: isDraw ? 'draw' : 'win',
            headline: isDraw ? '雙方和局' : `玩家 ${engineState.winner} 獲勝！`,
            subline: `觀戰房號：${roomId} · 共 ${engineState.ply} 手`,
            scoreLine: '觀戰模式',
            coinsEarned: 0,
            replayLabel: null
          });
          renderArenaControls();
        }, 850);
      }
    },
    onMatchSettled: async (report) => {
      if (!report?.settled) return;
      const trophies = await collectAndAutoClaimNewTrophies();
      const modeId = session?.modeId || lobbyModeId;

      if (session) session.summaryShown = true;
      await new Promise(r => setTimeout(r, 850));

      if (report.matchType === 'custom') {
        showMatchSummaryModal({
          outcomeType: report.result,
          headline: report.result === 'win' ? '好友對戰獲勝！' : report.result === 'draw' ? '雙方和局' : '好友對戰落敗',
          subline: `房號：${session?.roomId || ''} · 共 ${session?.state?.ply ?? 0} 手`,
          scoreLine: '好友房（不增減排位分）',
          coinsEarned: report.grantedCoins || 0,
          trophies,
          replayLabel: (session?.mySeat ?? -1) >= 0 ? '原地再戰' : null,
          onReplay: (session?.mySeat ?? -1) >= 0 ? () => restartCustomRoom() : null
        });
      } else {
        const dStr = report.delta >= 0 ? `+${report.delta}` : `${report.delta}`;
        const tierName = report.tierRes?.nextTier?.name || '';
        const nextScore = report.tierRes?.nextScore ?? '';
        showMatchSummaryModal({
          outcomeType: report.result,
          headline: report.result === 'win' ? '排位賽勝利！' : report.result === 'draw' ? '雙方和局' : '排位賽落敗',
          subline: tierName ? `段位：${tierName}` : '',
          scoreLine: `${nextScore} 分（${dStr}）`,
          coinsEarned: report.grantedCoins || 0,
          trophies,
          replayLabel: '再配對一局',
          onReplay: async () => {
            exitCurrentSession();
            await joinQueue(modeId);
          }
        });
      }
      renderArenaControls();
    },
    onRoomError: (msg) => { showToast(msg); exitCurrentSession(); }
  });

  initHub(fb, {
    getServerNow,
    requestPostAnalysis: ({ modeId, h, targetPlayer, onProgress }) =>
      sendWorkerRequest('ANALYZE_GAME', { modeId, h, targetPlayer }, onProgress, 15000).then(r => r?.report),
    cancelPostAnalysis: cancelWorkerAll,
    getCleanView: () => cleanView,
    onCleanViewChange: (val) => {
      cleanView = Boolean(val);
      try { localStorage.setItem(STORAGE_CLEAN_VIEW, cleanView ? '1' : '0'); } catch (_) {}
      showToast(cleanView ? '已開啟純淨視角' : '已關閉純淨視角');
    },
    onBadgeCountChange: (count) => {
      const b = document.getElementById('nav-profile-badge');
      if (!b) return;
      b.textContent = String(count);
      b.classList.toggle('hidden', count <= 0);
    },
    onToast: showToast
  });

  if (fb) setTimeout(() => tryResumeRankedRoom(), 800);
}

function updateLobbyTierCard(user) {
  const el = document.getElementById('lobby-tier-info');
  if (!el || !user) return;
  const score = user.ratings?.[CONFIG.MODES[lobbyModeId].ratingKey]?.score ?? CONFIG.RATING.initialScore;
  const tier = getTierByScore(score);
  el.innerHTML = `<span>目前段位：<strong style="color:var(${tier.colorVar})">${tier.name}</strong></span><span><strong>${score}</strong> 分</span>`;
}

function escapeHtml(str) {
  return String(str ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

bootstrap();
