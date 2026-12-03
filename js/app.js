/**
 * 部件八：主控制器與持久化 DOM 棋盤池 (js/app.js)
 * 版本：v1.1.0（白話規則、解謎順序標號 1~4、三人教學、三人對戰隱藏自己紅圈）
 */

import { CONFIG, getTaiwanDateKey, getDailyPuzzleIndex } from './config.js';
import {
  createInitialState,
  applyMove,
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
  getAiLoadout,
  resolvePieceSVG,
  getVanishSpec,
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
let workerReqSeq = 0;
let workerSessionId = `sess_${Date.now()}`;
const pendingWorkerReqs = new Map();

let puzzleCatalog = [];
let session = null;
let inputLocked = false;
let clockRafId = null;
const lastClockStr = [];

function waitAnimation(el, fallbackMs = 480) {
  if (!el) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      el.removeEventListener('animationend', onEnd);
      el.removeEventListener('animationcancel', onCancel);
      resolve();
    };
    const onEnd = (e) => { if (e.target === el) cleanup(); };
    const onCancel = (e) => { if (e.target === el) cleanup(); };
    el.addEventListener('animationend', onEnd);
    el.addEventListener('animationcancel', onCancel);
    const timer = setTimeout(cleanup, fallbackMs);
  });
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
      c.svg.innerHTML = '';
      c.badge.textContent = '';
      c.owner = 0;
      c.pieceId = '';
      c.doomed = false;
      c.highlight = false;
    }
  },

  sync(state, appearances, { interactable = false, tutorialTarget = -1, showOrder = false, forceRedraw = false } = {}) {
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
      const isHighlight = i === tutorialTarget;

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

      // 解謎模式：顯示每顆棋子的落子順序 (1 = 最舊、下一手會消失)
      if (showOrder && owner > 0) {
        const orderIdx = state.queues[owner].indexOf(i);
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
        const vSpec = getVanishSpec(app?.vanishId);
        expCache.badge.textContent = '';
        expCache.svg.classList.add(vSpec.cssClass);
        playSfx('vanish');
        tasks.push(
          waitAnimation(expCache.svg, vSpec.durationMs + 100).then(() => {
            expCache.svg.classList.remove(vSpec.cssClass);
            expCache.svg.innerHTML = '';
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
      const vSpec = getVanishSpec(app?.vanishId);
      playSfx('vanish');
      for (const idx of delta.clearedCells) {
        const c = this.cells[idx];
        c.svg.classList.add(vSpec.cssClass);
        tasks.push(
          waitAnimation(c.svg, vSpec.durationMs + 100).then(() => {
            c.svg.classList.remove(vSpec.cssClass);
            c.svg.innerHTML = '';
            c.owner = 0;
            c.pieceId = '';
          })
        );
      }
    }

    if (tasks.length > 0) await Promise.all(tasks);

    if (nextState.status === 'won' && nextState.winLine) {
      const winApp = appearances[nextState.winner - 1];
      renderWinLine(this.winlineSvg, nextState.winLine, nextState.winner, winApp?.lineId);
      playSfx('win');
    }
    inputLocked = false;
  }
};

/* ---------- Worker 封裝 ---------- */
function initWorker() {
  try {
    aiWorker = new Worker('./js/worker.js', { type: 'module' });
    aiWorker.onmessage = (e) => {
      const { reqId, type, payload } = e.data || {};
      const entry = pendingWorkerReqs.get(reqId);
      if (!entry) return;
      if (type === 'PROGRESS') { entry.onProgress?.(payload); return; }
      pendingWorkerReqs.delete(reqId);
      if (type === 'ERROR') entry.reject(new Error(payload?.message || 'Worker error'));
      else entry.resolve(payload);
    };
    aiWorker.postMessage({ reqId: ++workerReqSeq, type: 'INIT', payload: { sessionId: workerSessionId } });
  } catch (err) {
    console.warn('[App] Web Worker unavailable:', err);
  }
}

function startNewWorkerSession() {
  workerSessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  for (const [, entry] of pendingWorkerReqs) entry.reject(new Error('cancelled'));
  pendingWorkerReqs.clear();
  aiWorker?.postMessage({ reqId: ++workerReqSeq, type: 'NEW_SESSION', payload: { sessionId: workerSessionId } });
}

function sendWorkerRequest(type, payload, onProgress = null) {
  if (!aiWorker) return Promise.reject(new Error('No worker'));
  const reqId = ++workerReqSeq;
  return new Promise((resolve, reject) => {
    pendingWorkerReqs.set(reqId, { resolve, reject, onProgress });
    aiWorker.postMessage({ reqId, type, payload: { ...payload, sessionId: workerSessionId } });
  });
}

function cancelWorkerAll() {
  aiWorker?.postMessage({ reqId: ++workerReqSeq, type: 'CANCEL', payload: {} });
  for (const [, entry] of pendingWorkerReqs) entry.reject(new Error('cancelled'));
  pendingWorkerReqs.clear();
}

/* ---------- 銘牌與棋鐘 ---------- */
function formatClockText(ms, warningMs) {
  const clamped = Math.max(0, ms);
  if (clamped < warningMs) return (clamped / 1000).toFixed(1) + 's';
  const totalSec = Math.ceil(clamped / 1000);
  return `${String(Math.floor(totalSec / 60)).padStart(2, '0')}:${String(totalSec % 60).padStart(2, '0')}`;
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

    // 三人混戰：只對「對手」顯示紅色聽牌警戒圈，隱藏自己以免劇透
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
    const clocks = getLiveClocks(session.roomData);
    const activeSeat = (session.state?.turn || 1) - 1;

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
          if (isWarn && i === session.mySeat) playSfx('clock_warn');
        }
      }

      if (
        (session.type === 'ranked_online' || session.type === 'custom_online') &&
        session.roomData?.meta?.status === 'playing' &&
        i === activeSeat && ms <= 0
      ) {
        const hLen = (session.roomData.state?.h || '').length;
        session.timeoutClaimedForLen = session.timeoutClaimedForLen || new Set();
        if (!session.timeoutClaimedForLen.has(hLen)) {
          session.timeoutClaimedForLen.add(hLen);
          claimTimeout(activeSeat, hLen);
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
  document.getElementById('play-lobby
