/**
 * 部件八：主控制器與持久化 DOM 棋盤池 (js/app.js)
 * 版本：v1.0.2
 * - 持久化 25 格 DOM 池與局部差量渲染 (BoardPool)
 * - 安全事件驅動動畫管線 (waitAnimation 過濾事件冒泡 + animationcancel + 清理監聽)
 * - 獨立 requestAnimationFrame 公開棋鐘（字串快取防無效重繪）
 * - 三人混戰「即將連線」紅圈預警 + 賽前預期加減分標示
 * - 統一會話調度：排位 / 自訂房 / 單機 AI / 同機雙人 / 每日一題 / 互動新手教學
 * - 常駐 ? 規則角落（含 6 種即時動畫圖例演示）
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

/* ==========================================================================
 * 一、 全域狀態與 DOM 參照
 * ========================================================================== */

let activeTab = 'play';
let lobbyModeId = 'classic_1v1';
let cleanView = false;
try { cleanView = localStorage.getItem(STORAGE_CLEAN_VIEW) === '1'; } catch (_) {}

// Worker 管理（遞增 reqId + sessionId 隔離）
let aiWorker = null;
let workerReqSeq = 0;
let workerSessionId = `sess_${Date.now()}`;
const pendingWorkerReqs = new Map(); // reqId -> { resolve, reject, onProgress }

// 每日難題題庫快取
let puzzleCatalog = [];

// 統一對局會話
let session = null; // { type, modeId, state, mySeat, seats, appearances, previewDeltas, ... }
let inputLocked = false;
let clockRafId = null;
const lastClockStr = [];

/* ==========================================================================
 * 二、 安全動畫等待原語 (Patch v1.0.2：過濾冒泡 + animationcancel + 清理)
 * ========================================================================== */

function waitAnimation(el, fallbackMs = 450) {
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
    const onEnd = (e) => {
      if (e.target !== el) return;
      cleanup();
    };
    const onCancel = (e) => {
      if (e.target !== el) return;
      cleanup();
    };
    el.addEventListener('animationend', onEnd);
    el.addEventListener('animationcancel', onCancel);
    const timer = setTimeout(cleanup, fallbackMs);
  });
}

/* ==========================================================================
 * 三、 持久化 25 格 DOM 棋盤池 (BoardPool)
 * ========================================================================== */

const BoardPool = {
  container: null,
  winlineSvg: null,
  cells: [],

  init(containerEl, winlineSvgEl, onCellClick) {
    this.container = containerEl;
    this.winlineSvg = winlineSvgEl;
    this.container.innerHTML = '';
    this.cells = [];

    const count = CONFIG.APP.cellCount;
    const frag = document.createDocumentFragment();

    for (let i = 0; i < count; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cell';
      btn.dataset.cell = String(i);

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 60 60');
      svg.setAttribute('class', 'piece-slot');
      btn.appendChild(svg);

      btn.addEventListener('click', () => onCellClick(i));
      frag.appendChild(btn);

      this.cells.push({
        btn,
        svg,
        owner: 0,
        pieceId: '',
        doomed: false,
        highlight: false
      });
    }

    this.container.appendChild(frag);
  },

  reset() {
    clearWinLine(this.winlineSvg);
    for (const c of this.cells) {
      c.btn.className = 'cell';
      c.btn.disabled = false;
      c.svg.innerHTML = '';
      c.owner = 0;
      c.pieceId = '';
      c.doomed = false;
      c.highlight = false;
    }
  },

  /**
   * 局部差量更新（每步僅觸動有變化的 1~3 格）
   */
  sync(state, appearances, { interactable = false, tutorialTarget = -1, forceRedraw = false } = {}) {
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

  /**
   * 事件驅動動畫管線（落子進場 + FIFO 過期消失 + 勝利光束）
   */
  async playDeltaTransition(delta, nextState, appearances) {
    if (!delta) return;
    inputLocked = true;

    const tasks = [];

    if (delta.type === 'move') {
      if (delta.expiredCell >= 0) {
        const expCache = this.cells[delta.expiredCell];
        const app = appearances[delta.player - 1];
        const vSpec = getVanishSpec(app?.vanishId);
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

    if (tasks.length > 0) {
      await Promise.all(tasks);
    }

    if (nextState.status === 'won' && nextState.winLine) {
      const winApp = appearances[nextState.winner - 1];
      renderWinLine(this.winlineSvg, nextState.winLine, nextState.winner, winApp?.lineId);
      playSfx('win');
    }

    inputLocked = false;
  }
};

/* ==========================================================================
 * 四、 Web Worker 通訊封裝
 * ========================================================================== */

function initWorker() {
  try {
    aiWorker = new Worker('./js/worker.js', { type: 'module' });
    aiWorker.onmessage = (e) => {
      const { reqId, type, payload } = e.data || {};
      const entry = pendingWorkerReqs.get(reqId);
      if (!entry) return;

      if (type === 'PROGRESS') {
        entry.onProgress?.(payload);
        return;
      }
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
  for (const [, entry] of pendingWorkerReqs) {
    entry.reject(new Error('cancelled'));
  }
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
  for (const [, entry] of pendingWorkerReqs) {
    entry.reject(new Error('cancelled'));
  }
  pendingWorkerReqs.clear();
}

/* ==========================================================================
 * 五、 全場公開棋鐘 (requestAnimationFrame) 與銘牌渲染
 * ========================================================================== */

function formatClockText(ms, warningMs) {
  const clamped = Math.max(0, ms);
  if (clamped < warningMs) {
    return (clamped / 1000).toFixed(1) + 's';
  }
  const totalSec = Math.ceil(clamped / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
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
    // 三人混戰「即將連線」紅色警戒光圈
    const isThreat = is3p && state.status === 'playing' && seatIdx !== session.mySeat && hasImmediateThreat(state, player);


    const deltaObj = session.previewDeltas?.[seatIdx];
    const deltaText = deltaObj
      ? `勝 +${deltaObj.winDelta} / 負 ${deltaObj.lossDelta}`
      : (isElim ? '已出局' : '');

    const cls = [
      'seat-plaque',
      isTurn ? 'active-turn' : '',
      isElim ? 'eliminated' : '',
      isThreat ? 'threat-alert' : ''
    ].filter(Boolean).join(' ');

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
    const oppSeat = 1 - mySeat;
    topEl.innerHTML = buildPlaqueHtml(oppSeat);
    botEl.innerHTML = buildPlaqueHtml(mySeat);
  }
  lastClockStr.length = 0;
}

function startClockLoop() {
  stopClockLoop();
  if (!session || !session.hasClock) return;

  const modeCfg = CONFIG.MODES[session.modeId];
  const clockCfg = CONFIG.CLOCKS[modeCfg.clockKey];

  const tick = () => {
    if (!session || !session.hasClock) return;

    const clocks = session.type === 'ranked_online' || session.type === 'custom_online'
      ? getLiveClocks(session.roomData)
      : getLocalClocks();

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
          if (isWarn && i === session.mySeat) {
            playSfx('clock_warn');
          }
        }
      }

      // 連線模式：偵測到當前行動方時間歸零時觸發版本化協作超時仲裁
      if (
        (session.type === 'ranked_online' || session.type === 'custom_online') &&
        session.roomData?.meta?.status === 'playing' &&
        i === activeSeat &&
        ms <= 0 &&
        !session.timeoutClaimedForLen?.has((session.roomData.state?.h || '').length)
      ) {
        const hLen = (session.roomData.state?.h || '').length;
        session.timeoutClaimedForLen = session.timeoutClaimedForLen || new Set();
        session.timeoutClaimedForLen.add(hLen);
        claimTimeout(activeSeat, hLen);
      }
    }

    clockRafId = requestAnimationFrame(tick);
  };

  clockRafId = requestAnimationFrame(tick);
}

function stopClockLoop() {
  if (clockRafId) {
    cancelAnimationFrame(clockRafId);
    clockRafId = null;
  }
}

function getLocalClocks() {
  return [180_000, 180_000, 150_000];
}

/* ==========================================================================
 * 六、 會話調度（連線 / AI / 同機 / 每日一題 / 新手教學）
 * ========================================================================== */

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
  const st = session.state;
  if (st.status === 'won') {
    el.textContent = `玩家 ${st.winner} 獲勝！`;
  } else if (st.status === 'draw') {
    el.textContent = '雙方和局';
  } else if (session.type === 'daily_puzzle') {
    el.textContent = '找出唯一強制必勝步';
  } else if (session.type === 'tutorial') {
    el.textContent = `教學步驟 ${session.tutStep + 1} / ${session.tutSteps.length}`;
  } else if (session.mySeat >= 0) {
    el.textContent = st.turn === session.mySeat + 1 ? '輪到你行動' : '等待對手行動…';
  } else {
    el.textContent = `觀戰中 · 輪到玩家 ${st.turn}`;
  }
}

function renderArenaControls() {
  const el = document.getElementById('arena-controls');
  if (!el || !session) return;

  if (session.type === 'ranked_online') {
    const drawOfferedByOpp =
      session.roomData?.state?.drawOfferBy >= 0 &&
      session.roomData.state.drawOfferBy !== session.mySeat;

    if (drawOfferedByOpp) {
      el.innerHTML = `
        <button class="btn-primary btn-sm" id="btn-accept-draw">接受提和</button>
        <button class="btn-ghost btn-sm" id="btn-decline-draw">拒絕提和</button>
      `;
      el.querySelector('#btn-accept-draw').onclick = () => respondDraw(true);
      el.querySelector('#btn-decline-draw').onclick = () => respondDraw(false);
    } else {
      const canOfferDraw = session.modeId === 'classic_1v1' && session.state.ply >= CONFIG.MODES.classic_1v1.drawOfferAfter;
      el.innerHTML = `
        ${canOfferDraw ? `<button class="btn-secondary btn-sm" id="btn-offer-draw">提議和局</button>` : ''}
        <button class="btn-ghost btn-sm" id="btn-resign">認輸</button>
      `;
      el.querySelector('#btn-offer-draw')?.addEventListener('click', () => offerDraw());
      el.querySelector('#btn-resign')?.addEventListener('click', () => resign());
    }
  } else if (session.type === 'custom_online') {
    const modeCfg = CONFIG.MODES[session.modeId];
    const seats = session.roomData?.seats || {};
    const seatBtns = [];
    for (let i = 0; i < modeCfg.players; i++) {
      if (!seats[i] || !seats[i].uid) {
        seatBtns.push(`<button class="btn-secondary btn-sm" data-claim-seat="${i}">入座 ${i + 1}</button>`);
      }
    }
    const isFinished = session.roomData?.meta?.status === 'finished';
    el.innerHTML = `
      <span class="arena-mode-badge">房號：${session.roomId}</span>
      ${seatBtns.join('')}
      ${isFinished && session.mySeat >= 0 ? `<button class="btn-primary btn-sm" id="btn-custom-restart">原地再戰</button>` : ''}
    `;
    el.querySelectorAll('[data-claim-seat]').forEach(b => {
      b.onclick = () => claimCustomSeat(Number(b.dataset.claimSeat));
    });
    el.querySelector('#btn-custom-restart')?.addEventListener('click', () => restartCustomRoom());
  } else if (session.type === 'local_ai' || session.type === 'local_passplay') {
    el.innerHTML = `<button class="btn-secondary btn-sm" id="btn-local-restart">重新開局</button>`;
    el.querySelector('#btn-local-restart').onclick = () => {
      if (session.type === 'local_ai') startLocalAiSession(session.modeId, session.aiProfile);
      else startPassPlaySession(session.modeId);
    };
  } else {
    el.innerHTML = '';
  }
}

/* ---------- 單機對戰 AI ---------- */
function startLocalAiSession(modeId, aiProfile = 'lv2') {
  startNewWorkerSession();
  const user = getCurrentUser();
  const myLoadout = user?.profile?.equipped || CONFIG.COSMETIC_SLOTS.defaults;
  const aiLoadout = getAiLoadout(aiProfile);
  const modeCfg = CONFIG.MODES[modeId];

  const seats = [{ name: user?.profile?.name || '你' }];
  const appearances = [resolveSeatAppearance(0, myLoadout, { isSelf: true, cleanView })];
  for (let i = 1; i < modeCfg.players; i++) {
    seats.push({ name: `AI (${aiProfile.toUpperCase()}) #${i}` });
    appearances.push(resolveSeatAppearance(i, aiLoadout, { isSelf: false, cleanView }));
  }

  session = {
    type: 'local_ai',
    modeId,
    aiProfile,
    state: createInitialState(modeId),
    mySeat: 0,
    seats,
    appearances,
    hasClock: false
  };

  enterArenaUI(`${modeCfg.label} · 單機 AI`);
  renderSeatPlaques();
  renderArenaControls();
  updateArenaStatusText();
  BoardPool.sync(session.state, session.appearances, { interactable: true, forceRedraw: true });
}

async function triggerLocalAiTurnIfNeeded() {
  if (!session || session.type !== 'local_ai' || session.state.status !== 'playing') return;
  if (session.state.turn === session.mySeat + 1) return;

  inputLocked = true;
  updateArenaStatusText();
  try {
    const res = await sendWorkerRequest('AI_MOVE', {
      modeId: session.modeId,
      state: session.state,
      profileKey: session.aiProfile
    });
    if (!session || session.type !== 'local_ai' || res.bestMove < 0) return;

    const moveRes = applyMove(session.state, res.bestMove);
    if (moveRes.valid) {
      session.state = moveRes.state;
      await BoardPool.playDeltaTransition(moveRes.delta, session.state, session.appearances);
      renderSeatPlaques();
      updateArenaStatusText();
      BoardPool.sync(session.state, session.appearances, {
        interactable: session.state.turn === session.mySeat + 1
      });
      if (session.state.status === 'playing' && session.state.turn !== session.mySeat + 1) {
        setTimeout(() => triggerLocalAiTurnIfNeeded(), 300);
      }
    }
  } catch (_) {
    inputLocked = false;
  }
}

/* ---------- 同機雙人 ---------- */
function startPassPlaySession(modeId) {
  const user = getCurrentUser();
  const eq = user?.profile?.equipped || CONFIG.COSMETIC_SLOTS.defaults;
  const modeCfg = CONFIG.MODES[modeId];

  const seats = Array.from({ length: modeCfg.players }, (_, i) => ({ name: `玩家 ${i + 1}` }));
  const appearances = Array.from({ length: modeCfg.players }, (_, i) =>
    resolveSeatAppearance(i, eq, { isSelf: true, cleanView: false })
  );

  session = {
    type: 'local_passplay',
    modeId,
    state: createInitialState(modeId),
    mySeat: 0,
    seats,
    appearances,
    hasClock: false
  };

  enterArenaUI(`${modeCfg.label} · 同機對戰`);
  renderSeatPlaques();
  renderArenaControls();
  updateArenaStatusText();
  BoardPool.sync(session.state, session.appearances, { interactable: true, forceRedraw: true });
}

/* ---------- 每日唯一難題 ---------- */
function buildStateFromPuzzle(puzzle) {
  let state = createInitialState('classic_1v1');
  const maxLen = Math.max(puzzle.a.length, puzzle.b.length);
  for (let i = 0; i < maxLen; i++) {
    if (i < puzzle.a.length) state = applyMove(state, puzzle.a[i]).state;
    if (i < puzzle.b.length) state = applyMove(state, puzzle.b[i]).state;
  }
  return state;
}

function startDailyPuzzleSession() {
  if (puzzleCatalog.length === 0) {
    showToast('題庫尚未載入完成');
    return;
  }
  startNewWorkerSession();
  const idx = getDailyPuzzleIndex(puzzleCatalog.length, getServerNow());
  const puzzle = puzzleCatalog[idx];
  const initState = buildStateFromPuzzle(puzzle);
  const eq = getCurrentUser()?.profile?.equipped || CONFIG.COSMETIC_SLOTS.defaults;

  session = {
    type: 'daily_puzzle',
    modeId: 'classic_1v1',
    puzzle,
    initialState: initState,
    state: initState,
    mySeat: 0,
    seats: [{ name: '挑戰者 (你)' }, { name: '殘局守關 AI' }],
    appearances: [
      resolveSeatAppearance(0, eq, { isSelf: true, cleanView: false }),
      resolveSeatAppearance(1, getAiLoadout('lv4'), { isSelf: false, cleanView })
    ],
    hasClock: false,
    startedAt: performance.now(),
    attempts: 1
  };

  switchTab('play', true);
  enterArenaUI(`每日難題 · ${puzzle.tag}`);
  const hintBar = document.getElementById('arena-hint-bar');
  hintBar.textContent = `題目【${puzzle.title}】：${puzzle.hint}`;
  hintBar.classList.remove('hidden');

  renderSeatPlaques();
  renderArenaControls();
  updateArenaStatusText();
  BoardPool.sync(session.state, session.appearances, { interactable: true, forceRedraw: true });
}

/* ---------- 互動式新手教學（複用主棋盤池） ---------- */
function startTutorialSession() {
  const eq = getCurrentUser()?.profile?.equipped || CONFIG.COSMETIC_SLOTS.defaults;
  const tutSteps = [
    { cell: 6,  text: '步驟 1/4：點擊高亮格落子。1v1 目標是在 5×5 棋盤連成 4 子。' },
    { cell: 12, text: '步驟 2/4：繼續延伸斜線（每方最多同時保留 4 顆棋子）。' },
    { cell: 18, text: '步驟 3/4：再落一子。注意當你場上達 4 顆時，最舊棋子會出現「靜態虛線框」。' },
    { cell: 24, text: '步驟 4/4：完成四子連線！記住：若下第 5 顆，虛線格會先消失且當回合禁下原位。' }
  ];

  session = {
    type: 'tutorial',
    modeId: 'classic_1v1',
    state: createInitialState('classic_1v1'),
    mySeat: 0,
    seats: [{ name: '學員 (你)' }, { name: '教學引導' }],
    appearances: [
      resolveSeatAppearance(0, eq, { isSelf: true, cleanView: false }),
      resolveSeatAppearance(1, CONFIG.COSMETIC_SLOTS.defaults, { isSelf: false, cleanView: false })
    ],
    hasClock: false,
    tutSteps,
    tutStep: 0
  };

  enterArenaUI('互動式新手教學');
  const hintBar = document.getElementById('arena-hint-bar');
  hintBar.textContent = tutSteps[0].text;
  hintBar.classList.remove('hidden');

  renderSeatPlaques();
  renderArenaControls();
  updateArenaStatusText();
  BoardPool.sync(session.state, session.appearances, {
    interactable: true,
    tutorialTarget: tutSteps[0].cell,
    forceRedraw: true
  });
}

/* ---------- 棋格點擊總派發 ---------- */
async function onBoardCellClick(cell) {
  if (!session || inputLocked || session.state.status !== 'playing') return;

  if (session.type === 'ranked_online' || session.type === 'custom_online') {
    if (session.mySeat < 0 || session.state.turn !== session.mySeat + 1) return;
    inputLocked = true;
    const res = await submitMove(cell);
    inputLocked = false;
    if (!res.ok) showToast('落子無效或已超時');
    return;
  }

  if (session.type === 'local_passplay' || session.type === 'local_ai') {
    const moveRes = applyMove(session.state, cell);
    if (!moveRes.valid) return;
    session.state = moveRes.state;
    await BoardPool.playDeltaTransition(moveRes.delta, session.state, session.appearances);
    renderSeatPlaques();
    updateArenaStatusText();
    BoardPool.sync(session.state, session.appearances, {
      interactable: session.type === 'local_passplay' || session.state.turn === session.mySeat + 1
    });
    if (session.type === 'local_ai') {
      setTimeout(() => triggerLocalAiTurnIfNeeded(), 260);
    }
    return;
  }

  if (session.type === 'daily_puzzle') {
    inputLocked = true;
    try {
      const res = await sendWorkerRequest('PUZZLE_STEP', {
        puzzleState: session.state,
        moveCell: cell
      });
      if (!res.validMove || res.blunder) {
        playSfx('blunder');
        session.attempts += 1;
        showToast('這步無法強制必勝，已重設本步請再試一次！');
        inputLocked = false;
        return;
      }

      const pMove = applyMove(session.state, cell);
      session.state = pMove.state;
      await BoardPool.playDeltaTransition(pMove.delta, session.state, session.appearances);

      if (res.solved) {
        const clearMs = Math.round(performance.now() - session.startedAt);
        const rec = await recordDailyPuzzleClear(clearMs, session.attempts, getServerNow());
        showToast(rec.ok
          ? `通關成功！耗時 ${(clearMs / 1000).toFixed(1)}s，獲得 +${rec.grantedCoins} 時光幣`
          : `通關成功！耗時 ${(clearMs / 1000).toFixed(1)}s`);
        BoardPool.sync(session.state, session.appearances, { interactable: false });
        updateArenaStatusText();
        return;
      }

      if (res.replyMove >= 0) {
        const dMove = applyMove(session.state, res.replyMove);
        session.state = dMove.state;
        await BoardPool.playDeltaTransition(dMove.delta, session.state, session.appearances);
      }

      renderSeatPlaques();
      BoardPool.sync(session.state, session.appearances, { interactable: true });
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
      showToast('新手教學完成！你已掌握 5×5 FIFO 核心規則');
      BoardPool.sync(session.state, session.appearances, { interactable: false });
      updateArenaStatusText();
      return;
    }

    // 教學 AI 自動於角落回應一子
    const dummyCells = [0, 4, 20];
    const oppCell = dummyCells[session.tutStep] ?? 1;
    const oMove = applyMove(session.state, oppCell);
    if (oMove.valid) {
      session.state = oMove.state;
      await BoardPool.playDeltaTransition(oMove.delta, session.state, session.appearances);
    }

    session.tutStep += 1;
    const nextStep = session.tutSteps[session.tutStep];
    document.getElementById('arena-hint-bar').textContent = nextStep.text;
    updateArenaStatusText();
    BoardPool.sync(session.state, session.appearances, {
      interactable: true,
      tutorialTarget: nextStep.cell
    });
  }
}

/* ==========================================================================
 * 七、 常駐規則小角落 (? 彈窗 + 6 組即時動畫圖例)
 * ========================================================================== */

function openRuleCornerModal() {
  playSfx('ui_click');
  const html = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <h3>規則速查與動畫圖例</h3>
      <button class="btn-ghost btn-xs" id="btn-close-modal">關閉</button>
    </div>
    <ul style="font-size:12px;color:var(--text-muted);padding-left:18px;line-height:1.6;margin-bottom:12px;">
      <li><strong>1v1 經典</strong>：5×5 棋盤、每人上限 4 顆、連 4 即勝。</li>
      <li><strong>三人混戰</strong>：5×5 棋盤、每人上限 3 顆、連 3 首勝即終局；超時者清空棋子，餘下兩人續戰。</li>
      <li><strong>FIFO 禁下原位</strong>：落第 N+1 顆時最舊子先消失，且當回合禁止重下該格。</li>
      <li><strong>公開棋鐘</strong>：純費雪加秒制，無單步強制截斷。</li>
    </ul>
    <h4 style="font-size:13px;">視覺與動畫圖例（點擊任一列可重播）</h4>
    <div class="legend-list" id="rule-legend-list">
      <div class="legend-row" data-demo="doomed">
        <div class="legend-demo cell p1 doomed" style="color:var(--p1-color);">
          <svg viewBox="0 0 60 60" class="piece-slot">${resolvePieceSVG('piece_default', 0)}</svg>
        </div>
        <div class="legend-text">
          <strong>靜態虛線框（瀕死預警）</strong>
          <small>場上達上限時標示最舊棋子；下一手落子前會先消失，且當回合禁下此格。</small>
        </div>
      </div>

      <div class="legend-row" data-demo="drop">
        <div class="legend-demo cell p1 drop" id="demo-drop" style="color:var(--p1-color);">
          <svg viewBox="0 0 60 60" class="piece-slot">${resolvePieceSVG('piece_default', 0)}</svg>
        </div>
        <div class="legend-text">
          <strong>落子進場動態</strong>
          <small>標示當回合最新落下的棋子位置。</small>
        </div>
      </div>

      <div class="legend-row" data-demo="vanish">
        <div class="legend-demo cell p2" style="color:var(--p2-color);">
          <svg viewBox="0 0 60 60" class="piece-slot" id="demo-vanish-svg">${resolvePieceSVG('piece_default', 1)}</svg>
        </div>
        <div class="legend-text">
          <strong>過期退場動態</strong>
          <small>超過場上數量上限時，最舊棋子在落子前退場消失（不計入連線）。</small>
        </div>
      </div>

      <div class="legend-row" data-demo="threat">
        <div class="legend-demo seat-plaque threat-alert" style="padding:4px;justify-content:center;">
          <svg viewBox="0 0 60 60" style="width:26px;height:26px;color:var(--p3-color);">${resolvePieceSVG('piece_default', 2)}</svg>
        </div>
        <div class="legend-text">
          <strong>三人局紅圈警覺</strong>
          <small>僅三人混戰出現，代表該玩家已聽牌（考量 FIFO 後下一手即可連三奪冠）。</small>
        </div>
      </div>

      <div class="legend-row" data-demo="clock">
        <div class="legend-demo" style="padding:2px;">
          <span class="plaque-clock clock-warn" style="font-size:11px;">12.4s</span>
        </div>
        <div class="legend-text">
          <strong>讀秒警告光圈</strong>
          <small>剩餘總時間低於預警門檻，切換為小數點後一位倒數，歸零即判負或淘汰。</small>
        </div>
      </div>

      <div class="legend-row" data-demo="winbeam">
        <div class="legend-demo" style="padding:2px;">
          <svg viewBox="0 0 500 500" id="demo-win-svg" style="width:100%;height:100%;"></svg>
        </div>
        <div class="legend-text">
          <strong>勝利連線光束</strong>
          <small>達成 1v1 連四或三人局連三，立即終局並依賽前標示結算分數。</small>
        </div>
      </div>
    </div>
  `;

  openModal(html);
  const winSvg = document.getElementById('demo-win-svg');
  renderWinLine(winSvg, [0, 6, 12, 18], 1, 'line_default');

  document.getElementById('btn-close-modal').onclick = closeModal;
  document.querySelectorAll('#rule-legend-list [data-demo]').forEach((row) => {
    row.addEventListener('click', () => {
      const kind = row.dataset.demo;
      if (kind === 'drop') {
        const el = document.getElementById('demo-drop');
        el.classList.remove('drop');
        void el.offsetWidth;
        el.classList.add('drop');
        playSfx('place', { seatIdx: 0 });
      } else if (kind === 'vanish') {
        const el = document.getElementById('demo-vanish-svg');
        el.classList.remove('vfx-default');
        void el.offsetWidth;
        el.classList.add('vfx-default');
        playSfx('vanish');
        setTimeout(() => el.classList.remove('vfx-default'), 450);
      } else if (kind === 'winbeam') {
        clearWinLine(winSvg);
        void winSvg.getBoundingClientRect();
        renderWinLine(winSvg, [0, 6, 12, 18], 1, 'line_default');
        playSfx('win');
      } else {
        playSfx('ui_click');
      }
    });
  });
}

/* ==========================================================================
 * 八、 模態視窗、Toast 通知與導覽切換
 * ========================================================================== */

function openModal(html) {
  const root = document.getElementById('modal-root');
  const card = document.getElementById('modal-card');
  card.innerHTML = html;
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
    if (!confirm('對局正在進行中，確定要離開目前棋盤嗎？')) return;
    exitCurrentSession();
  }

  activeTab = tabId;
  document.querySelectorAll('#bottom-nav .nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tabId);
  });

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

function renderDailyPuzzleLobbyCard() {
  const dateKey = getTaiwanDateKey(getServerNow());
  document.getElementById('puzzle-date-tag').textContent = dateKey;
  const box = document.getElementById('puzzle-card-meta');
  if (puzzleCatalog.length === 0) {
    box.textContent = '題庫載入中…';
    return;
  }
  const idx = getDailyPuzzleIndex(puzzleCatalog.length, getServerNow());
  const p = puzzleCatalog[idx];
  const user = getCurrentUser();
  const solved = Boolean(user?.daily?.[dateKey]?.puzzleSolved);
  const streak = user?.stats?.dailyPuzzle?.currentStreak || 0;
  box.innerHTML = `
    <div style="font-size:13px;margin:8px 0;">
      <div>今日題目：<strong>${escapeHtml(p.title)}</strong>（${escapeHtml(p.tag)}）</div>
      <div style="color:var(--text-muted);margin-top:4px;">狀態：${solved ? '今日已通關 ✓' : '尚未通關'} · 連續通關：${streak} 天</div>
    </div>
  `;
}

/* ==========================================================================
 * 九、 延遲載入 Firebase Compat SDK 與系統冷啟動管線
 * ========================================================================== */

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
  if (!CONFIG.FIREBASE.apiKey || CONFIG.FIREBASE.apiKey === 'YOUR_API_KEY') {
    return null; // 未填入金鑰時自動降級為離線單機模式
  }
  try {
    const base = 'https://www.gstatic.com/firebasejs/10.12.2';
    await loadScript(`${base}/firebase-app-compat.js`);
    await Promise.all([
      loadScript(`${base}/firebase-auth-compat.js`),
      loadScript(`${base}/firebase-database-compat.js`)
    ]);
    if (!window.firebase.apps.length) {
      window.firebase.initializeApp(CONFIG.FIREBASE);
    }
    return {
      auth: window.firebase.auth(),
      db: window.firebase.database(),
      GoogleAuthProvider: window.firebase.auth.GoogleAuthProvider,
      ServerValue: window.firebase.database.ServerValue
    };
  } catch (err) {
    console.warn('[App] Firebase lazy load failed, running offline:', err);
    return null;
  }
}

async function bootstrap() {
  // 1. 首次互動自動解鎖 Web Audio
  window.addEventListener('pointerdown', unlockAudio, { once: true });

  // 2. 初始化 25 格持久化 DOM 棋盤池
  BoardPool.init(
    document.getElementById('board-grid'),
    document.getElementById('winline-layer'),
    onBoardCellClick
  );

  // 3. 綁定導覽列與大廳按鈕事件
  document.querySelectorAll('#bottom-nav .nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      switchTab(btn.dataset.tab);
    });
  });

  document.getElementById('btn-top-coins').onclick = () => switchTab('shop');
  document.getElementById('btn-rule-corner').onclick = openRuleCornerModal;
  document.getElementById('modal-backdrop').onclick = closeModal;
  document.getElementById('btn-arena-exit').onclick = () => exitCurrentSession();

  const muteBtn = document.getElementById('btn-top-mute');
  const syncMuteIcon = () => { muteBtn.textContent = getAudioSettings().muted ? '🔇' : '🔊'; };
  syncMuteIcon();
  muteBtn.onclick = () => {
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

  document.getElementById('btn-start-ai').onclick = () => {
    const lv = document.getElementById('select-ai-level').value;
    startLocalAiSession(lobbyModeId, lv);
  };
  document.getElementById('btn-start-passplay').onclick = () => startPassPlaySession(lobbyModeId);
  document.getElementById('btn-start-tutorial').onclick = () => startTutorialSession();
  document.getElementById('btn-start-daily-puzzle').onclick = () => startDailyPuzzleSession();

  document.getElementById('btn-start-ranked').onclick = async () => {
    const res = await joinQueue(lobbyModeId);
    if (!res.ok) {
      if (res.reason === 'cooldown') showToast(`排隊冷卻中，請於 ${res.remainSec} 秒後再試`);
      else showToast('目前為離線模式，請先設定 Firebase 金鑰或使用單機練習');
    }
  };

  document.getElementById('btn-open-custom').onclick = () => {
    openModal(`
      <h3 style="margin-bottom:10px;">好友房間碼對戰</h3>
      <button class="btn-primary btn-lg" id="btn-modal-create-room" style="margin-bottom:10px;">建立新房間 (${CONFIG.MODES[lobbyModeId].label})</button>
      <div style="display:flex;gap:6px;">
        <input type="text" id="input-room-code" maxlength="6" placeholder="輸入 6 位房號" style="flex:1;text-transform:uppercase;"/>
        <button class="btn-secondary" id="btn-modal-join-room">加入</button>
      </div>
    `);
    document.getElementById('btn-modal-create-room').onclick = async () => {
      const r = await createCustomRoom(lobbyModeId);
      if (r.ok) { closeModal(); showToast(`已建立房間：${r.roomCode}`); }
      else showToast('離線狀態無法建立連線房間');
    };
    document.getElementById('btn-modal-join-room').onclick = async () => {
      const code = document.getElementById('input-room-code').value;
      const r = await joinCustomRoom(code);
      if (r.ok) closeModal();
      else showToast('找不到該房間或房號格式錯誤');
    };
  };

  // 4. 背景啟動 Web Worker 與預載每日難題題庫
  initWorker();
  fetch('./data/puzzles.json')
    .then(r => r.json())
    .then(data => {
      puzzleCatalog = Array.isArray(data?.puzzles) ? data.puzzles : [];
      if (activeTab === 'puzzle') renderDailyPuzzleLobbyCard();
    })
    .catch(() => {});

  // 5. 延遲載入 Firebase 並串接部件 4、5、7
  const fb = await lazyInitFirebase();
  await initAccount(fb);

  subscribeAccount((user) => {
    if (!user) return;
    applyBoardTheme(user.profile?.equipped?.theme || 'theme_obsidian');
    setAudioPack(user.profile?.equipped?.audio || 'audio_crystal');

    document.getElementById('top-identity').innerHTML = renderIdentityBadge(
      user.profile?.name,
      user.profile?.equipped?.frame,
      user.profile?.equipped?.title
    );
    document.getElementById('top-coins-val').textContent = String(user.wallet?.coins ?? 0);
    updateLobbyTierCard(user);

    for (const t of popToastQueue()) showToast(t.text);
  });

  initNetwork(fb, {
    onConnectionChange: (online) => {
      const dot = document.getElementById('conn-dot');
      dot.className = `conn-dot ${online ? 'online' : 'offline'}`;
    },
    onQueueUpdate: (q) => {
      if (q.active) {
        openModal(`
          <h3 style="margin-bottom:8px;">排位匹配中…</h3>
          <p style="font-size:13px;color:var(--text-muted);margin-bottom:12px;">
            模式：${CONFIG.MODES[q.modeId].label} · 搜尋分差 ±${q.range}
          </p>
          <div id="queue-ai-offer-slot"></div>
          <button class="btn-ghost btn-lg" id="btn-cancel-queue">取消排隊</button>
        `);
        document.getElementById('btn-cancel-queue').onclick = () => { leaveQueue(); closeModal(); };
      } else if (document.getElementById('btn-cancel-queue')) {
        closeModal();
      }
    },
    onAiFillOffer: (modeId) => {
      const slot = document.getElementById('queue-ai-offer-slot');
      if (!slot) return;
      slot.innerHTML = `<button class="btn-secondary btn-lg" id="btn-accept-ai-fill" style="margin-bottom:8px;">等待較久，改由對應段位 AI 補位</button>`;
      document.getElementById('btn-accept-ai-fill').onclick = async () => {
        await leaveQueue();
        closeModal();
        startLocalAiSession(modeId, 'lv3');
      };
    },
    onRoomStateChange: async ({ roomType, roomId, modeId, mySeat, roomData, engineState, deltas }) => {
      closeModal();
      const seatsArr = Object.values(roomData.seats || {});
      const appearances = seatsArr.map((s, idx) =>
        resolveSeatAppearance(idx, s?.loadoutSnapshot, { isSelf: idx === mySeat, cleanView })
      );

      const isFirstEnter = !session || session.roomId !== roomId;
      const prevLen = session?.lastDeltaCount ?? 0;

      session = {
        type: roomType === 'ranked' ? 'ranked_online' : 'custom_online',
        roomId,
        modeId,
        mySeat,
        roomData,
        state: engineState,
        seats: seatsArr,
        appearances,
        previewDeltas: roomType === 'ranked' ? previewMatchDelta(modeId, seatsArr) : null,
        hasClock: true,
        lastDeltaCount: deltas.length
      };

      if (isFirstEnter) {
        playSfx('match_found');
        enterArenaUI(`${CONFIG.MODES[modeId].label} · ${roomType === 'ranked' ? '排位賽' : '好友房'}`);
        BoardPool.sync(engineState, appearances, { interactable: mySeat >= 0 && engineState.turn === mySeat + 1, forceRedraw: true });
      } else if (deltas.length === prevLen + 1) {
        await BoardPool.playDeltaTransition(deltas[deltas.length - 1], engineState, appearances);
        BoardPool.sync(engineState, appearances, { interactable: mySeat >= 0 && engineState.turn === mySeat + 1 });
      } else {
        // 高延遲快進保護：一次落差超過 1 步直接同步最終狀態
        BoardPool.sync(engineState, appearances, { interactable: mySeat >= 0 && engineState.turn === mySeat + 1, forceRedraw: true });
      }

      renderSeatPlaques();
      renderArenaControls();
      updateArenaStatusText();
      startClockLoop();
    },
    onMatchSettled: (report) => {
      if (!report?.settled) return;
      const dStr = report.delta >= 0 ? `+${report.delta}` : `${report.delta}`;
      openModal(`
        <h3 style="margin-bottom:8px;">對局結算</h3>
        <p style="font-size:14px;margin-bottom:6px;">結果：<strong>${report.result === 'win' ? '勝利' : report.result === 'draw' ? '和局' : '落敗'}</strong></p>
        <p style="font-size:13px;color:var(--text-muted);margin-bottom:6px;">
          天梯分數：${report.tierRes.nextScore} 分（${dStr}）${report.tierRes.shieldTriggered ? ' · 已觸發掉段保護' : ''}
        </p>
        <p style="font-size:13px;color:var(--p3-color);margin-bottom:14px;">獲得時光幣：+${report.grantedCoins} ◈</p>
        <button class="btn-primary btn-lg" id="btn-close-settle">確認</button>
      `);
      document.getElementById('btn-close-settle').onclick = closeModal;
    },
    onRoomError: (msg) => {
      showToast(msg);
      exitCurrentSession();
    }
  });

  initHub(fb, {
    getServerNow,
    requestPostAnalysis: ({ modeId, h, targetPlayer, onProgress }) =>
      sendWorkerRequest('ANALYZE_GAME', { modeId, h, targetPlayer }, onProgress).then(r => r?.report),
    cancelPostAnalysis: cancelWorkerAll,
    getCleanView: () => cleanView,
    onCleanViewChange: (val) => {
      cleanView = Boolean(val);
      try { localStorage.setItem(STORAGE_CLEAN_VIEW, cleanView ? '1' : '0'); } catch (_) {}
      showToast(cleanView ? '已開啟純淨競技視角' : '已關閉純淨競技視角');
    },
    onBadgeCountChange: (count) => {
      const b = document.getElementById('nav-profile-badge');
      if (!b) return;
      b.textContent = String(count);
      b.classList.toggle('hidden', count <= 0);
    },
    onToast: showToast
  });

  // 嘗試無縫接回重整前進行中的排位房
  if (fb) {
    setTimeout(() => tryResumeRankedRoom(), 800);
  }
}

function updateLobbyTierCard(user) {
  const el = document.getElementById('lobby-tier-info');
  if (!el || !user) return;
  const rKey = CONFIG.MODES[lobbyModeId].ratingKey;
  const score = user.ratings?.[rKey]?.score ?? CONFIG.RATING.initialScore;
  const tier = getTierByScore(score);
  el.innerHTML = `
    <span>目前段位：<strong style="color:var(${tier.colorVar})">${tier.name}</strong></span>
    <span><strong>${score}</strong> 分</span>
  `;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

bootstrap();
