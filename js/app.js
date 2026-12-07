
/**
 * 部件八：主控制器與持久化 DOM 棋盤池 (js/app.js)
 * - Worker 載入或執行失敗時顯示明確錯誤提示條，杜絕靜默退化
 * - 新增好友房號一鍵複製與可選取樣式、iOS 輸入框屬性優化
 * - 整合管理者觀察中心統一事件埋點（流量、落子耗時、電腦評分、段位移動與系統異常）
 */

/* 優先攔截 iOS Safari / WebKit 切換背景時拋出的 IndexedDB 良性時序警告 */
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    const msg = String(event?.reason?.message || event?.reason || '');
    if (msg.includes('without an in-progress transaction')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      console.warn('[Ignored WebKit IDB warning]', msg);
    }
  }, true);
}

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
  hydrateAndVerifyPuzzle,
  verifyPuzzleMove,
  findPuzzleHint
} from './puzzle_solver.js';
import {
  initAccount,
  subscribeAccount,
  getCurrentUser,
  getTierByScore,
  previewMatchDelta,
  settleMatch,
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
import {
  initTelemetry,
  verifyAdminPermission,
  trackGameStart,
  trackGameComplete,
  recordOrComputeAiScore,
  trackRankTransition,
  trackShopAction,
  trackDailyPuzzle,
  trackSystemAnomaly,
  syncTelemetryNickname
} from './telemetry.js';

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

let activeFirebase = null;
let firebaseBound = false;
let firebaseReconnectPromise = null;
let resolveInitialAuth = null;
const initialAuthPromise = new Promise((resolve) => { resolveInitialAuth = resolve; });
let cloudAiThresholds = null;
const cloudAiWinrates = { classic_1v1: null, ffa_3p: null };

let cachedDailyPuzzle = null;
let generatingDailyPromise = null;

let session = null;
let inputLocked = false;
let clockRafId = null;
const lastClockStr = [];
let roomSyncProcessing = false;
let latestRoomPayload = null;
let lastOnlineState = true;

/* ---------- 觀察中心對局計時與防重複寫入追蹤器 ---------- */
const scoredHistoryKeys = new Set();
const teleMatch = {
  active: false,
  key: '',
  modeId: 'classic_1v1',
  aiProfile: null,
  gameStartTs: 0,
  turnStartTs: 0,
  turnPly: -1,
  moveDurationsMs: []
};

function beginTeleMatch(key, modeId, aiProfile = null, isMyTurnNow = false) {
  if (!key || teleMatch.key === key) return;
  teleMatch.active = true;
  teleMatch.key = key;
  teleMatch.modeId = modeId;
  teleMatch.aiProfile = aiProfile;
  teleMatch.gameStartTs = Date.now();
  teleMatch.turnStartTs = isMyTurnNow ? Date.now() : 0;
  teleMatch.turnPly = isMyTurnNow ? 0 : -1;
  teleMatch.moveDurationsMs = [];
  trackGameStart(modeId);
}

function markTeleTurnStart(ply) {
  if (!teleMatch.active) return;
  if (teleMatch.turnPly === ply && teleMatch.turnStartTs > 0) return;
  teleMatch.turnPly = ply;
  teleMatch.turnStartTs = Date.now();
}

function recordTeleMoveDuration() {
  if (!teleMatch.active || teleMatch.turnStartTs <= 0) return;
  const elapsed = Date.now() - teleMatch.turnStartTs;
  if (elapsed > 0 && elapsed < 120000) {
    teleMatch.moveDurationsMs.push(elapsed);
  }
  teleMatch.turnStartTs = 0;
  teleMatch.turnPly = -1;
}

function finalizeTeleMatch({ result, totalPlies = 0, engineModeId = 'classic_1v1', h = '', targetPlayer = 1 }) {
  if (!teleMatch.active) return;
  teleMatch.active = false;
  const durationMs = Math.max(0, Date.now() - teleMatch.gameStartTs);
  const modeId = teleMatch.modeId;
  const aiProfile = teleMatch.aiProfile;
  const moveDurationsMs = teleMatch.moveDurationsMs.slice();

  trackGameComplete({
    modeId,
    result,
    durationMs,
    totalPlies,
    moveDurationsMs,
    aiProfile,
    aiAccuracy: null
  }).catch(() => {});

  // 有效對局（至少 4 手且具備棋譜字串）於背景靜默呼叫 Worker 計算電腦評分
  if (totalPlies >= 4 && typeof h === 'string' && h.length >= 4 && aiWorker && workerHealthy) {
    const scoreKey = `${engineModeId}_${h}_${targetPlayer}`;
    if (!scoredHistoryKeys.has(scoreKey)) {
      scoredHistoryKeys.add(scoreKey);
      recordOrComputeAiScore({
        worker: aiWorker,
        gameData: { modeId: engineModeId, h, targetPlayer }
      }).catch(() => {});
    }
  }
}

function renderStarsText(stars) {
  const s = Math.max(1, Math.min(5, Number(stars) || 1));
  return '★'.repeat(s) + '☆'.repeat(5 - s);
}

function syncMuteIcon() {
  const muteBtn = document.getElementById('btn-top-mute');
  if (muteBtn) muteBtn.textContent = getAudioSettings().muted ? '🔇' : '🔊';
}

function showWorkerErrorBanner(detail) {
  const bar = document.getElementById('fatal-error-bar');
  const txt = document.getElementById('fatal-error-text');
  if (bar && txt) {
    txt.textContent = `AI 運算引擎異常（已切換簡易備援）：${detail || '請重新整理頁面'}`;
    bar.classList.remove('hidden');
  }
}

async function copyTextToClipboard(text) {
  const str = String(text || '').trim();
  if (!str) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(str);
      return true;
    }
  } catch (_) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (_) {
    return false;
  }
}

/* ---------- 同步更新頂部狀態列與主題音效 ---------- */
function syncUserChromeUI(user) {
  if (!user) return;
  syncTelemetryNickname(user.profile?.name);
  applyBoardTheme(user.profile?.equipped?.theme || 'theme_obsidian');
  setAudioPack(user.profile?.equipped?.audio || 'audio_crystal');

  const topIdEl = document.getElementById('top-identity');
  if (topIdEl) {
    topIdEl.innerHTML = renderIdentityBadge(user.profile?.name || '旅人', user.profile?.equipped?.frame);
  }
  const coinsEl = document.getElementById('top-coins-val');
  if (coinsEl) {
    coinsEl.textContent = String(user.wallet?.coins ?? 0);
  }
  updateLobbyTierCard(user);
  for (const t of popToastQueue()) {
    showToast(String(t.text || ''));
  }
}

/* ==========================================================================
 * 貝氏先驗平滑勝率指派引擎（N0=12 虛擬場次 + 相鄰分數桶核加權 + 10% 鄰近探針）
 * ========================================================================== */
const BAYESIAN_PRIOR_MATCHES = 12;
const PROBE_EPSILON = 0.10;

function getConsecutiveLossesForMode(user, modeId) {
  const historyObj = user?.history;
  if (!historyObj || typeof historyObj !== 'object') return 0;
  const records = Object.values(historyObj)
    .filter(r => r && r.mode === modeId)
    .sort((a, b) => (b.ts || 0) - (a.ts || 0));
  let streak = 0;
  for (const rec of records) {
    if (rec.result === 'loss') streak += 1;
    else break;
  }
  return streak;
}

function computePriorWinRate(modeId, aiLevel, score, cal) {
  const targetWr = modeId === 'ffa_3p' ? (1 / 3) : 0.50;
  const ratio = (1 - targetWr) / targetWr;

  const lv4Mid = ((cal.lv4StartScore ?? 1100) + (cal.lv4FullScore ?? 1200)) / 2 + 110;
  const lv5Mid = ((cal.lv5StartScore ?? 1350) + (cal.lv5FullScore ?? 1450)) / 2 + 80;
  const lv3Mid = (cal.lv4StartScore ?? 1100) - 80;

  const midMap = { lv3: lv3Mid, lv4: lv4Mid, lv5: lv5Mid };
  const mid = midMap[aiLevel] ?? lv3Mid;
  const exponent = -(score - mid) / 140;
  return 1 / (1 + ratio * Math.exp(exponent));
}

function getPosteriorWinRate(modeId, aiLevel, score, cal) {
  const targetWr = modeId === 'ffa_3p' ? (1 / 3) : 0.50;
  const priorWr = computePriorWinRate(modeId, aiLevel, score, cal);
  const modeTelemetry = cloudAiWinrates[modeId]?.[aiLevel];
  if (!modeTelemetry || typeof modeTelemetry !== 'object') {
    return priorWr;
  }

  const bucketSize = cal.scoreBucketSize || 50;
  const centerBucket = Math.floor(Math.max(0, score) / bucketSize) * bucketSize;
  const kernel = [
    { bucket: centerBucket - bucketSize, weight: 0.5 },
    { bucket: centerBucket, weight: 1.0 },
    { bucket: centerBucket + bucketSize, weight: 0.5 }
  ];

  let weightedGames = 0;
  let weightedWins = 0;

  for (const { bucket, weight } of kernel) {
    const rec = modeTelemetry[String(bucket)];
    if (!rec || typeof rec !== 'object') continue;
    const g = Math.max(0, Number(rec.games) || 0);
    if (g <= 0) continue;
    const w = Math.max(0, Number(rec.wins) || 0);
    const d = Math.max(0, Number(rec.draws) || 0);
    const effWins = w + targetWr * d;
    weightedGames += weight * g;
    weightedWins += weight * effWins;
  }

  return (weightedWins + BAYESIAN_PRIOR_MATCHES * priorWr) / (weightedGames + BAYESIAN_PRIOR_MATCHES);
}

async function refreshAiWinratesCache(modeId) {
  const db = activeFirebase?.db;
  if (!db || !modeId) return;
  try {
    const snap = await db.ref(`telemetry/ai_winrates/${modeId}`).once('value');
    if (snap.exists() && typeof snap.val() === 'object') {
      cloudAiWinrates[modeId] = snap.val();
    }
  } catch (_) {}
}

function pickDynamicAiFillLevel(modeId) {
  const user = getCurrentUser();
  const modeCfg = CONFIG.MODES[modeId] || CONFIG.MODES.classic_1v1;
  const score = user?.ratings?.[modeCfg.ratingKey]?.score ?? CONFIG.RATING.initialScore;
  const cal = {
    ...CONFIG.AI_FILL_CALIBRATION,
    ...(cloudAiThresholds && typeof cloudAiThresholds === 'object' ? cloudAiThresholds : {})
  };

  const targetWr = modeId === 'ffa_3p' ? (1 / 3) : 0.50;
  const wr3 = getPosteriorWinRate(modeId, 'lv3', score, cal);
  const wr4 = getPosteriorWinRate(modeId, 'lv4', score, cal);
  const wr5 = getPosteriorWinRate(modeId, 'lv5', score, cal);

  let level = 'lv3';
  if (wr3 <= targetWr + 0.03) {
    level = 'lv3';
  } else if (wr4 <= targetWr + 0.03) {
    if (wr4 >= targetWr - 0.04) {
      level = 'lv4';
    } else {
      const denom = Math.max(0.01, wr3 - wr4);
      const probLv4 = Math.max(0, Math.min(1, (wr3 - targetWr) / denom));
      level = Math.random() < probLv4 ? 'lv4' : 'lv3';
    }
  } else {
    if (wr5 >= targetWr - 0.04) {
      level = 'lv5';
    } else {
      const denom = Math.max(0.01, wr4 - wr5);
      const probLv5 = Math.max(0, Math.min(1, (wr4 - targetWr) / denom));
      level = Math.random() < probLv5 ? 'lv5' : 'lv4';
    }
  }

  const loseStreak = getConsecutiveLossesForMode(user, modeId);
  if (loseStreak >= 2) {
    if (level === 'lv5') level = 'lv4';
    else if (level === 'lv4') level = 'lv3';
    return level;
  }

  if (Math.random() < PROBE_EPSILON) {
    if (level === 'lv3') level = 'lv4';
    else if (level === 'lv4') level = 'lv5';
  }

  return level;
}

/* ---------- 50 分刻度 AI 勝率數線匿名統計埋點 ---------- */
function recordAiMatchTelemetry(modeId, aiProfile, isWin, isDraw) {
  const db = activeFirebase?.db;
  const user = getCurrentUser();
  const modeCfg = CONFIG.MODES[modeId];
  if (!user || !modeCfg || !aiProfile) return;

  const score = user.ratings?.[modeCfg.ratingKey]?.score ?? CONFIG.RATING.initialScore;
  const bucketSize = CONFIG.AI_FILL_CALIBRATION?.scoreBucketSize || 50;
  const scoreBucket = Math.floor(Math.max(0, score) / bucketSize) * bucketSize;
  const bucketKey = String(scoreBucket);

  cloudAiWinrates[modeId] = cloudAiWinrates[modeId] || {};
  cloudAiWinrates[modeId][aiProfile] = cloudAiWinrates[modeId][aiProfile] || {};
  const localRec = cloudAiWinrates[modeId][aiProfile][bucketKey] || { games: 0, wins: 0, draws: 0 };
  cloudAiWinrates[modeId][aiProfile][bucketKey] = {
    games: (localRec.games || 0) + 1,
    wins: (localRec.wins || 0) + (isWin ? 1 : 0),
    draws: (localRec.draws || 0) + (isDraw ? 1 : 0)
  };

  if (!db) return;
  const ref = db.ref(`telemetry/ai_winrates/${modeId}/${aiProfile}/${bucketKey}`);
  ref.transaction((cur) => {
    const base = cur && typeof cur === 'object' ? cur : { games: 0, wins: 0, draws: 0 };
    return {
      games: (base.games || 0) + 1,
      wins: (base.wins || 0) + (isWin ? 1 : 0),
      draws: (base.draws || 0) + (isDraw ? 1 : 0),
      updatedAt: activeFirebase?.ServerValue?.TIMESTAMP || Date.now()
    };
  }).catch(() => {});
}

/* ---------- 加密級隨機抽籤決定行動順序（1 ~ playerCount） ---------- */
function drawTurnOrderLottery(playerCount) {
  const order = Array.from({ length: playerCount }, (_, i) => i + 1);
  for (let i = order.length - 1; i > 0; i--) {
    let j = 0;
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      window.crypto.getRandomValues(buf);
      j = buf[0] % (i + 1);
    } else {
      j = Math.floor(Math.random() * (i + 1));
    }
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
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
    const myPlayer = (session.mySeat >= 0 ? session.mySeat : 0) + 1;
    const isWin = st.status === 'won' && st.winner === myPlayer;
    const isDraw = st.status === 'draw';
    const modeLabel = CONFIG.MODES[session.modeId]?.label || '單機練習';
    const isAiFill = Boolean(session.isAiFill);
    const aiLabel = CONFIG.AI_PROFILES?.[session.aiProfile]?.label || session.aiProfile.toUpperCase();

    recordAiMatchTelemetry(session.modeId, session.aiProfile, isWin, isDraw);
    finalizeTeleMatch({
      result: isWin ? 'win' : isDraw ? 'draw' : 'loss',
      totalPlies: st.ply || 0,
      engineModeId: session.modeId,
      h: st.h || '',
      targetPlayer: myPlayer
    });

    let aiFillCoins = 0;
    if (isAiFill) {
      const winnerCode = st.status === 'won' ? st.winner : 0;
      const matchId = `aifill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const settleRes = await settleMatch({
        matchId,
        modeId: session.modeId,
        matchType: 'ai_fill',
        h: '',
        mySeat: session.mySeat,
        seats: session.seats,
        winner: winnerCode,
        endReason: st.status === 'won' ? 'line' : 'draw',
        serverNowMs: getServerNow()
      }).catch(() => null);
      aiFillCoins = settleRes?.grantedCoins || 0;
      if (aiFillCoins > 0) {
        trackShopAction({ action: 'earn', itemId: 'ai_fill', price: aiFillCoins }).catch(() => {});
      }
    }

    showMatchSummaryModal({
      outcomeType: isWin ? 'win' : isDraw ? 'draw' : 'loss',
      headline: isWin ? '勝利！擊敗 AI 對手' : isDraw ? '雙方和局' : '惜敗，再試一局！',
      subline: `${modeLabel} · ${isAiFill ? `排位補位 (${aiLabel})` : aiLabel} · 第 ${myPlayer} 順位 · 共 ${st.ply} 手${extraReason ? `（${extraReason}）` : ''}`,
      scoreLine: isAiFill ? '排位補位（不增減排位分）' : '單機練習（不增減排位分）',
      coinsEarned: aiFillCoins,
      extraCoinsNote: isAiFill ? '排位補位完賽獎勵' : '線上排位可賺幣',
      trophies,
      replayLabel: isAiFill ? '重新排位配對' : '再戰一場',
      onReplay: isAiFill
        ? async () => { const m = session?.modeId || lobbyModeId; exitCurrentSession(); await joinQueue(m); }
        : () => startLocalAiSession(session.modeId, session.aiProfile, session.mySeat)
    });
  } else if (session.type === 'local_passplay') {
    const isDraw = st.status === 'draw';
    const winnerName = !isDraw ? (session.seats[st.winner - 1]?.name || `玩家 ${st.winner}`) : '';
    finalizeTeleMatch({
      result: isDraw ? 'draw' : 'win',
      totalPlies: st.ply || 0,
      engineModeId: session.modeId,
      h: st.h || '',
      targetPlayer: 1
    });
    showMatchSummaryModal({
      outcomeType: isDraw ? 'draw' : 'win',
      headline: isDraw ? '雙方和局' : `${winnerName} 獲勝！`,
      subline: `同機抽籤對戰 · 共 ${st.ply} 手${extraReason ? `（${extraReason}）` : ''}`,
      scoreLine: '同機模式（不增減排位分）',
      coinsEarned: 0,
      trophies,
      replayLabel: '重新抽籤開局',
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
      onReplay: () => startLocalAiSession(session.modeId, 'lv2', 0)
    });
  }
}

/* ---------- Worker 封裝（支援進度事件自動續期防逾時，失敗時顯性提示） ---------- */
function initWorker() {
  try {
    aiWorker = new Worker('./js/worker.js', { type: 'module' });
    workerHealthy = true;

    aiWorker.onerror = (err) => {
      const detail = err?.message || 'Worker 腳本載入或語法錯誤';
      console.error('[App] Worker runtime error:', err);
      workerHealthy = false;
      showWorkerErrorBanner(detail);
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
      if (type === 'PROGRESS') {
        if (entry.timer && entry.timeoutMs > 0) {
          clearTimeout(entry.timer);
          entry.timer = setTimeout(() => {
            pendingWorkerReqs.delete(reqId);
            entry.reject(new Error('worker_timeout'));
          }, entry.timeoutMs);
        }
        entry.onProgress?.(payload);
        return;
      }
      clearTimeout(entry.timer);
      pendingWorkerReqs.delete(reqId);
      if (type === 'ERROR') entry.reject(new Error(payload?.message || 'Worker error'));
      else entry.resolve(payload);
    };

    aiWorker.postMessage({ reqId: ++workerReqSeq, type: 'INIT', payload: { sessionId: workerSessionId } });
  } catch (err) {
    console.error('[App] Web Worker unavailable:', err);
    workerHealthy = false;
    showWorkerErrorBanner(err?.message || '瀏覽器不支援 Web Worker');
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
    pendingWorkerReqs.set(reqId, { resolve, reject, onProgress, timer, timeoutMs });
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

/* ---------- 三層每日殘局讀取（雲端 JSON -> Firebase 共享 -> 背景補算） ---------- */
async function ensureDailyPuzzleLoaded() {
  const dateKey = getTaiwanDateKey(getServerNow());
  if (cachedDailyPuzzle && cachedDailyPuzzle.dateKey === dateKey) return cachedDailyPuzzle;
  if (generatingDailyPromise) return generatingDailyPromise;

  generatingDailyPromise = (async () => {
    try {
      const resp = await fetch(`./daily_puzzle.json?t=${Date.now()}`, { cache: 'no-store' });
      if (resp.ok) {
        const json = await resp.json();
        if (json?.dateKey === dateKey) {
          const hydrated = hydrateAndVerifyPuzzle(json, dateKey);
          if (hydrated) {
            cachedDailyPuzzle = hydrated;
            return cachedDailyPuzzle;
          }
        }
      }
    } catch (_) {}

    await initialAuthPromise;
    const db = activeFirebase?.db || null;
    if (db) {
      try {
        const snap = await db.ref(`daily_puzzles/${dateKey}`).once('value');
        if (snap.exists()) {
          const hydrated = hydrateAndVerifyPuzzle(snap.val(), dateKey);
          if (hydrated) {
            cachedDailyPuzzle = hydrated;
            return cachedDailyPuzzle;
          }
        }
      } catch (_) {}
    }

    let generated = null;
    try {
      const res = await sendWorkerRequest('GENERATE_DAILY_PUZZLE', { dateKey }, null, 5000);
      if (res?.puzzle) {
        generated = hydrateAndVerifyPuzzle(res.puzzle, dateKey);
      }
    } catch (_) {}

    const latestDb = activeFirebase?.db || null;
    if (generated && latestDb && Array.isArray(generated.setupMoves) && generated.setupMoves.length > 0) {
      try {
        const snap = await latestDb.ref(`daily_puzzles/${dateKey}`).once('value');
        const existingValid = snap.exists() ? hydrateAndVerifyPuzzle(snap.val(), dateKey) : null;
        if (existingValid) {
          cachedDailyPuzzle = existingValid;
          return cachedDailyPuzzle;
        }
        await latestDb.ref(`daily_puzzles/${dateKey}`).set({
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
  } else if (session.type === 'local_ai') {
    markTeleTurnStart(session.state.ply);
  }
}

function swapLocalAiSeat(targetSeat) {
  if (!session || session.type !== 'local_ai') return;
  const maxSeats = session.seats.length;
  if (targetSeat < 0 || targetSeat >= maxSeats || targetSeat === session.mySeat) return;

  const hadMoves = session.state.ply > 0;
  playSfx('ui_click');
  startLocalAiSession(session.modeId, session.aiProfile, targetSeat, { isAiFill: session.isAiFill });

  if (maxSeats === 2) {
    showToast(
      targetSeat === 1
        ? `已切換：電腦先手（你為後手 ○）${hadMoves ? ' · 已重新開局' : ''}`
        : `已切換：你先手（✕）${hadMoves ? ' · 已重新開局' : ''}`
    );
  } else {
    showToast(`已切換為第 ${targetSeat + 1} 順位行動${hadMoves ? ' · 已重新開局' : ''}`);
  }
}

function renderSeatPlaques() {
  const topEl = document.getElementById('plaques-top');
  const botEl = document.getElementById('plaques-bottom');
  if (!session || !topEl || !botEl) return;

  const is3p = session.modeId === 'ffa_3p';
  const state = session.state;
  const isLocalAi = session.type === 'local_ai';

  const buildPlaqueHtml = (seatIdx) => {
    const seat = session.seats[seatIdx] || { name: `空位 ${seatIdx + 1}` };
    const app = session.appearances[seatIdx];
    const player = seatIdx + 1;
    const isTurn = state.status === 'playing' && state.turn === player;
    const isElim = !state.alive[player];
    const canSwapAiSeat = isLocalAi && seatIdx !== session.mySeat && state.status === 'playing';

    const isThreat =
      is3p &&
      state.status === 'playing' &&
      seatIdx !== session.mySeat &&
      hasImmediateThreat(state, player);

    const deltaObj = session.previewDeltas?.[seatIdx];
    const deltaText = deltaObj ? `勝 +${deltaObj.winDelta} / 負 ${deltaObj.lossDelta}` : (isElim ? '已出局' : '');

    const swapHintHtml = canSwapAiSeat
      ? `<span class="plaque-swap-hint">${is3p ? '⇄ 換順位' : '⇄ 換先後'}</span>`
      : '';

    const cls = [
      'seat-plaque',
      isTurn ? 'active-turn' : '',
      isElim ? 'eliminated' : '',
      isThreat ? 'threat-alert' : '',
      canSwapAiSeat ? 'clickable-swap' : ''
    ].filter(Boolean).join(' ');

    return `
      <div class="${cls}" data-plaque-seat="${seatIdx}" ${canSwapAiSeat ? 'role="button" tabindex="0" title="點擊切換先後手／行動順位"' : ''}>
        <svg class="plaque-symbol p${player}" viewBox="0 0 60 60">
          ${resolvePieceSVG(app?.pieceId || 'piece_default', seatIdx)}
        </svg>
        <div class="plaque-meta">
          <span class="plaque-name">${escapeHtml(seat.name || `玩家 ${player}`)}</span>
          ${deltaText ? `<span class="plaque-delta">${deltaText}</span>` : ''}
        </div>
        ${swapHintHtml}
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

  if (isLocalAi) {
    topEl.querySelectorAll('.seat-plaque.clickable-swap').forEach((el) => {
      el.addEventListener('click', () => {
        swapLocalAiSeat(Number(el.dataset.plaqueSeat));
      });
    });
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
  teleMatch.active = false;
  teleMatch.key = '';
  session = null;
  latestRoomPayload = null;
  roomSyncProcessing = false;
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
  if (st.status === 'won') {
    const winSeatName = session.seats?.[st.winner - 1]?.name;
    el.textContent = winSeatName ? `${winSeatName} 獲勝！` : `玩家 ${st.winner} 獲勝！`;
  } else if (st.status === 'draw') {
    el.textContent = '雙方和局';
  } else if (session.type === 'daily_puzzle') {
    const remainMoves = Math.max(1, Math.ceil(session.remainPlies / 2));
    el.textContent = `${session.puzzle.stepsToWin} 步必勝 · 剩 ${remainMoves} 手`;
  } else if (session.type === 'tutorial') {
    el.textContent = `教學步驟 ${session.tutStep + 1} / ${session.tutSteps.length}`;
  } else if (session.mySeat >= 0) {
    el.textContent = st.turn === session.mySeat + 1 ? '輪到你行動' : '等待對手行動…';
  } else {
    const curName = session.seats?.[st.turn - 1]?.name || `玩家 ${st.turn}`;
    el.textContent = `輪到 ${curName} 行動`;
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
    el.innerHTML = `
      <span class="arena-mode-badge room-code-selectable">房號：${escapeHtml(session.roomId)}</span>
      <button type="button" class="btn-secondary btn-xs" id="btn-copy-room-code">複製房號</button>
      ${seatBtns.join('')}
      ${summaryBtnHtml}
      ${isFinished && session.mySeat >= 0 ? `<button type="button" class="btn-primary btn-sm" id="btn-custom-restart">原地再戰</button>` : ''}
    `;
    el.querySelector('#btn-copy-room-code')?.addEventListener('click', async () => {
      playSfx('ui_click');
      const ok = await copyTextToClipboard(session.roomId);
      showToast(ok ? `已複製房號：${session.roomId}` : `房號為 ${session.roomId}，請手動複製`);
    });
    el.querySelectorAll('[data-claim-seat]').forEach(b => { b.onclick = () => claimCustomSeat(Number(b.dataset.claimSeat)); });
    el.querySelector('#btn-reopen-summary')?.addEventListener('click', () => showMatchSummaryModal(session.lastSummary));
    el.querySelector('#btn-custom-restart')?.addEventListener('click', () => restartCustomRoom());
  } else if (session.type === 'local_ai' || session.type === 'local_passplay') {
    const restartLabel = session.type === 'local_passplay' ? '重新抽籤開局' : '重新開局';
    el.innerHTML = `${summaryBtnHtml}<button type="button" class="btn-secondary btn-sm" id="btn-local-restart">${restartLabel}</button>`;
    el.querySelector('#btn-reopen-summary')?.addEventListener('click', () => showMatchSummaryModal(session.lastSummary));
    el.querySelector('#btn-local-restart').onclick = () => {
      if (session.type === 'local_ai') startLocalAiSession(session.modeId, session.aiProfile, session.mySeat, { isAiFill: session.isAiFill });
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
          hintCell = findPuzzleHint(session.state, session.remainPlies);
        }
        if (hintCell < 0) hintCell = findPuzzleHint(session.state, session.remainPlies);

        if (hintCell >= 0) {
          session.hintCell = hintCell;
          session.usedHint = true;
          inputLocked = false;
          playSfx('ui_click');
          showToast('已用高亮框標出當下必勝的最佳落點（本題不計入平均時間）');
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

function startLocalAiSession(modeId, aiProfile = 'lv2', preferredMySeat = 0, { isAiFill = false } = {}) {
  startNewWorkerSession();
  inputLocked = false;
  const user = getCurrentUser();
  const myLoadout = user?.profile?.equipped || CONFIG.COSMETIC_SLOTS.defaults;
  const modeCfg = CONFIG.MODES[modeId];
  const clockCfg = CONFIG.CLOCKS[modeCfg.clockKey];
  const mySeat = Math.max(0, Math.min(modeCfg.players - 1, preferredMySeat));

  const seats = [];
  const appearances = [];
  let aiIndex = 0;

  for (let i = 0; i < modeCfg.players; i++) {
    if (i === mySeat) {
      seats.push({ name: user?.profile?.name || '你' });
      appearances.push(resolveSeatAppearance(i, myLoadout, { isSelf: true, cleanView }));
    } else {
      aiIndex += 1;
      seats.push({
        name: modeCfg.players === 2
          ? `AI (${aiProfile.toUpperCase()})`
          : `AI #${aiIndex} (${aiProfile.toUpperCase()})`
      });
      appearances.push(resolveSeatAppearance(i, myLoadout, { isSelf: false, cleanView }));
    }
  }

  session = {
    type: 'local_ai',
    modeId,
    aiProfile,
    isAiFill,
    state: createInitialState(modeId),
    mySeat,
    seats,
    appearances,
    hasClock: true,
    isLocalClock: true,
    localClocks: Array(modeCfg.players).fill(clockCfg.initialMs),
    lastClockTickAt: performance.now(),
    timeoutHandling: false
  };

  const isPlayerFirst = session.state.turn === mySeat + 1;
  beginTeleMatch(`ai_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, 'ai', aiProfile, isPlayerFirst);

  enterArenaUI(isAiFill ? `${modeCfg.label} · 排位補位 (${aiProfile.toUpperCase()})` : `${modeCfg.label} · 單機 AI`);
  renderSeatPlaques();
  renderArenaControls();
  updateArenaStatusText();
  BoardPool.sync(session.state, session.appearances, { interactable: isPlayerFirst, forceRedraw: true });
  startClockLoop();

  if (!isPlayerFirst) {
    inputLocked = true;
    setTimeout(() => triggerLocalAiTurnIfNeeded(), 350);
  }
}

async function triggerLocalAiTurnIfNeeded() {
  if (!session || session.type !== 'local_ai' || session.state.status !== 'playing') return;
  if (session.state.turn === session.mySeat + 1) return;

  inputLocked = true;
  updateArenaStatusText();

  const currentSessionRef = session;
  const expectedTurn = currentSessionRef.state.turn;
  const expectedPly = currentSessionRef.state.ply;
  const profileCfg = CONFIG.AI_PROFILES?.[session.aiProfile] || CONFIG.AI_PROFILES.lv2;
  const aiBudget = profileCfg.maxNodes > 0 ? 9000 : (profileCfg.timeBudgetMs || 500);
  const timeoutLimit = Math.max(2000, aiBudget + 1000);
  const thinkStartAt = performance.now();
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

  const activeSeat = expectedTurn - 1;
  const remainClock = currentSessionRef.localClocks?.[activeSeat] ?? 10000;
  const minDelay = remainClock > 5000 ? (profileCfg.thinkDelayMs?.[0] || 280) : 80;
  const elapsedThink = performance.now() - thinkStartAt;
  if (elapsedThink < minDelay) {
    await new Promise((r) => setTimeout(r, minDelay - elapsedThink));
  }

  if (
    !session ||
    session !== currentSessionRef ||
    session.state.status !== 'playing' ||
    session.state.turn !== expectedTurn ||
    session.state.ply !== expectedPly
  ) {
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
      const isPlayerTurnNow = session.state.turn === session.mySeat + 1;
      BoardPool.sync(session.state, session.appearances, { interactable: isPlayerTurnNow });

      if (session.state.status !== 'playing') {
        await triggerLocalMatchSummary();
        renderArenaControls();
        return;
      }

      if (!isPlayerTurnNow) {
        inputLocked = true;
        setTimeout(() => triggerLocalAiTurnIfNeeded(), 260);
      } else {
        markTeleTurnStart(session.state.ply);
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
  const lotteryOrder = drawTurnOrderLottery(modeCfg.players);
  const rankTags = ['1st', '2nd', '3rd'];

  const seats = lotteryOrder.map((playerNum, seatIdx) => ({
    name: `玩家 ${playerNum} (${rankTags[seatIdx] || `${seatIdx + 1}`})`,
    drawnPlayerNum: playerNum
  }));
  const appearances = Array.from({ length: modeCfg.players }, (_, i) => resolveSeatAppearance(i, eq, { isSelf: true, cleanView: false }));

  session = {
    type: 'local_passplay',
    modeId,
    lotteryOrder,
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
  beginTeleMatch(`pp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, 'passplay', null, true);

  enterArenaUI(`${modeCfg.label} · 抽籤同機`);
  renderSeatPlaques();
  renderArenaControls();
  updateArenaStatusText();
  BoardPool.sync(session.state, session.appearances, { interactable: true, forceRedraw: true });
  startClockLoop();

  if (modeCfg.players === 2) {
    showToast(`🎲 抽籤結果：玩家 ${lotteryOrder[0]} 先手（✕），玩家 ${lotteryOrder[1]} 後手（○）`);
  } else {
    showToast(`🎲 抽籤順位：1st 玩家 ${lotteryOrder[0]} → 2nd 玩家 ${lotteryOrder[1]} → 3rd 玩家 ${lotteryOrder[2]}`);
  }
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
    if (res.ok) recordTeleMoveDuration();
    else showToast('落子無效或已超時');
    return;
  }

  if (session.type === 'local_passplay' || session.type === 'local_ai') {
    if (session.type === 'local_ai' && session.state.turn !== session.mySeat + 1) return;
    const moverSeat = session.state.turn - 1;
    const moveRes = applyMove(session.state, cell);
    if (!moveRes.valid) return;
    recordTeleMoveDuration();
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
      setTimeout(() => triggerLocalAiTurnIfNeeded(), 240);
    } else {
      markTeleTurnStart(session.state.ply);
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
        res = verifyPuzzleMove(session.state, cell, session.remainPlies);
      }

      if (!res || !res.validMove || res.blunder) {
        inputLocked = false;
        playSfx('blunder');
        session.attempts += 1;
        trackDailyPuzzle({ completed: false }).catch(() => {});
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
        const rec = await recordDailyPuzzleClear(clearMs, effectiveAttempts, getServerNow(), Boolean(session.usedHint));
        trackDailyPuzzle({ completed: true }).catch(() => {});
        if (rec?.ok && (rec.grantedCoins || 0) > 0) {
          trackShopAction({ action: 'earn', itemId: 'daily_puzzle', price: rec.grantedCoins }).catch(() => {});
        }
        const trophies = await collectAndAutoClaimNewTrophies();

        BoardPool.sync(session.state, session.appearances, { interactable: false, showOrder: true });
        updateArenaStatusText();

        await new Promise(r => setTimeout(r, 850));
        showMatchSummaryModal({
          outcomeType: 'clear',
          headline: `${renderStarsText(session.puzzle.stars)} 殘局通關！`,
          subline: `【${session.puzzle.title}】${session.usedHint ? '已使用提示（不計入平均時間）' : `通關耗時 ${(clearMs / 1000).toFixed(1)} 秒`}`,
          scoreLine: rec.ok ? `解謎連勝：${rec.streak} 天` : '今日已完成解謎',
          coinsEarned: rec.ok ? (rec.grantedCoins || 0) : 0,
          extraCoinsNote: rec.ok ? (!session.usedHint && effectiveAttempts === 1 ? '無失誤首通加成' : '通關獎勵') : '今日已領取',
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
      <h3>玩法說明與畫面圖例</h3>
      <button type="button" class="btn-ghost btn-xs" id="btn-close-modal">關閉</button>
    </div>
    <ul style="font-size:12px;color:var(--text-muted);padding-left:18px;line-height:1.65;margin-bottom:12px;">
      <li><strong>基本目標</strong>：在 <strong>5×5 棋盤</strong>輪流下在空格中，先將自己的棋子<strong>橫、直或斜連成一線</strong>即獲勝（若盤面重複循環過多次則判和局）。</li>
      <li><strong>輪轉消失規則</strong>：每人場上的棋子有數量上限；放滿後再下新一顆時，<strong>最舊的那顆棋子會先消失</strong>，且<strong>當回合不能立刻重下剛消失的那一格</strong>。</li>
      <li><strong>雙人對戰</strong>：每人場上最多留 <strong>4 顆</strong>棋子，先連成 <strong>4 顆</strong>獲勝（初始 40 秒，每步加 3 秒）。</li>
      <li><strong>三人混戰</strong>：每人場上最多留 <strong>3 顆</strong>棋子，先連成 <strong>3 顆</strong>獲勝（初始 30 秒，每步加 2 秒）；超時者棋子清空淘汰，剩下兩人繼續對決。</li>
      <li><strong>多種模式</strong>：支援線上排位、好友房對戰、單機 6 級 AI 練習（含 11 步零失誤宗師 Lv6），以及限定步數通關的每日殘局。</li>
    </ul>
    <h4 style="font-size:13px;margin-bottom:8px;">畫面提示圖例（點擊可重播動畫）</h4>
    <div class="legend-list" id="rule-legend-list">
      <div class="legend-row" data-demo="doomed">
        <div class="legend-demo cell p1 doomed" style="width:48px;height:48px;min-width:48px;flex-shrink:0;color:var(--p1-color);">
          <svg viewBox="0 0 60 60" class="piece-slot">${resolvePieceSVG('piece_default', 0)}</svg>
        </div>
        <div class="legend-text">
          <strong>虛線框（即將消失）</strong>
          <small>代表這顆是你場上最舊的棋子，你下一次落子時它就會消失，且當回合不能馬上重下這格。</small>
        </div>
      </div>
      <div class="legend-row" data-demo="vanish">
        <div class="legend-demo cell p2" id="demo-vanish-box" style="width:48px;height:48px;min-width:48px;flex-shrink:0;color:var(--p2-color);">
          <svg viewBox="0 0 60 60" class="piece-slot" id="demo-vanish-svg">${resolvePieceSVG('piece_default', 1)}</svg>
        </div>
        <div class="legend-text">
          <strong>棋子退場消失（點擊示範）</strong>
          <small>場上棋子達到上限、再下新一顆時，最舊的那顆棋子會自動退場消失。</small>
        </div>
      </div>
      <div class="legend-row" data-demo="threat">
        <div class="legend-demo seat-plaque threat-alert" style="width:48px;height:48px;min-width:48px;flex-shrink:0;padding:0;justify-content:center;align-items:center;">
          <svg viewBox="0 0 60 60" style="width:28px;height:28px;color:var(--p3-color);">${resolvePieceSVG('piece_default', 2)}</svg>
        </div>
        <div class="legend-text">
          <strong>三人局紅色警戒框</strong>
          <small>只會在三人混戰出現，提醒你這位對手下一手就要連成 3 顆獲勝了，記得優先阻擋他！</small>
        </div>
      </div>
      <div class="legend-row" data-demo="winbeam">
        <div class="legend-demo" style="width:48px;height:48px;min-width:48px;flex-shrink:0;padding:0;display:flex;align-items:center;justify-content:center;">
          <svg viewBox="0 0 48 48" style="width:48px;height:48px;display:block;">
            <g stroke="var(--p1-color)" stroke-width="2" stroke-linecap="round" opacity="0.45">
              <path d="M10 10L16 16M16 10L10 16"/>
              <path d="M21 21L27 27M27 21L21 27"/>
              <path d="M32 32L38 38M38 32L32 38"/>
            </g>
            <line id="demo-simple-line" x1="10" y1="10" x2="38" y2="38" stroke="var(--p1-color)" stroke-width="3.5" stroke-linecap="round" />
          </svg>
        </div>
        <div class="legend-text">
          <strong>勝利連線（點擊示範）</strong>
          <small>當你的棋子橫、直或斜連成規定數量時，會畫出連線並立即獲勝。</small>
        </div>
      </div>
    </div>
  `;

  openModal(html);

  const playSimpleWinLineDemo = () => {
    const line = document.getElementById('demo-simple-line');
    if (!line) return;
    line.style.strokeDasharray = '44';
    line.style.strokeDashoffset = '0';
    if (typeof line.animate === 'function') {
      line.animate(
        [
          { strokeDashoffset: 44, opacity: 0.3 },
          { strokeDashoffset: 0, opacity: 1 }
        ],
        { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
      );
    }
  };

  requestAnimationFrame(playSimpleWinLineDemo);

  document.getElementById('btn-close-modal').onclick = closeModal;
  document.querySelectorAll('#rule-legend-list [data-demo]').forEach((row) => {
    row.addEventListener('click', () => {
      const kind = row.dataset.demo;
      if (kind === 'vanish') {
        const box = document.getElementById('demo-vanish-box');
        const svg = document.getElementById('demo-vanish-svg');
        playSfx('vanish');
        playVanishEffect(box, svg, 'vanish_default', { keepPieceAfter: true });
      } else if (kind === 'winbeam') {
        playSimpleWinLineDemo();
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

function loadScriptOnce(src, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) existing.remove();
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    const timer = setTimeout(() => {
      s.remove();
      reject(new Error(`載入逾時: ${src.split('/').pop()}`));
    }, timeoutMs);
    s.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    s.onerror = () => {
      clearTimeout(timer);
      s.remove();
      reject(new Error(`網路無法下載: ${src.split('/').pop()}`));
    };
    document.head.appendChild(s);
  });
}

async function loadScriptWithRetry(src, retries = 2) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      await loadScriptOnce(src, 12000);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      }
    }
  }
  throw lastErr;
}

async function lazyInitFirebase() {
  if (!CONFIG.FIREBASE.apiKey || CONFIG.FIREBASE.apiKey === 'YOUR_API_KEY') return null;
  try {
    const base = 'https://www.gstatic.com/firebasejs/10.12.2';
    if (!window.firebase) {
      await loadScriptWithRetry(`${base}/firebase-app-compat.js`);
    }
    const subScripts = [];
    if (!window.firebase?.auth) subScripts.push(loadScriptWithRetry(`${base}/firebase-auth-compat.js`));
    if (!window.firebase?.database) subScripts.push(loadScriptWithRetry(`${base}/firebase-database-compat.js`));
    if (subScripts.length > 0) await Promise.all(subScripts);

    if (!window.firebase.apps.length) window.firebase.initializeApp(CONFIG.FIREBASE);
    window.__firebaseInitError = '';
    const svc = {
      auth: window.firebase.auth(),
      db: window.firebase.database(),
      GoogleAuthProvider: window.firebase.auth.GoogleAuthProvider,
      ServerValue: window.firebase.database.ServerValue
    };
    activeFirebase = svc;
    return svc;
  } catch (err) {
    window.__firebaseInitError = err?.message || 'Firebase 載入失敗';
    console.warn('[App] Firebase lazy load failed:', err);
    return null;
  }
}

async function processRoomStateQueue() {
  if (roomSyncProcessing) return;
  roomSyncProcessing = true;
  try {
    while (latestRoomPayload) {
      const payload = latestRoomPayload;
      latestRoomPayload = null;
      await applySingleRoomSnapshot(payload);
    }
  } finally {
    roomSyncProcessing = false;
  }
}

async function applySingleRoomSnapshot({ roomType, roomId, modeId, mySeat, roomData, engineState, deltas }) {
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

  if (roomData.meta?.status === 'playing') {
    const roundTag = roomData.meta?.round || 1;
    const matchKey = `${roomType}_${roomId}_${roundTag}`;
    const teleMode = roomType === 'ranked' ? modeId : 'custom_room';
    beginTeleMatch(matchKey, teleMode, null, canAct);
    if (canAct) {
      markTeleTurnStart(engineState.ply);
    }
  }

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
}

function injectAdminCenterButtonIfAuthorized() {
  verifyAdminPermission().then((isAdmin) => {
    if (!isAdmin) return;
    const topRight = document.querySelector('.top-bar .top-right');
    if (topRight && !document.getElementById('btn-admin-center')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'btn-admin-center';
      btn.className = 'icon-btn';
      btn.title = '管理者觀察中心';
      btn.textContent = '⚙';
      btn.onclick = () => {
        playSfx('ui_click');
        window.location.href = 'admin.html';
      };
      topRight.prepend(btn);
    }
  }).catch(() => {});
}

function bindFirebaseServices(fb, isReconnect = false) {
  if (!fb || firebaseBound) return;
  firebaseBound = true;
  activeFirebase = fb;

  // 啟動觀察中心統一事件埋點與管理員入口檢查
  initTelemetry(fb);
  injectAdminCenterButtonIfAuthorized();

  fb.db.ref('config/aiThresholds').once('value').then((snap) => {
    if (snap.exists() && typeof snap.val() === 'object') {
      cloudAiThresholds = snap.val();
    }
  }).catch(() => {});

  refreshAiWinratesCache('classic_1v1');
  refreshAiWinratesCache('ffa_3p');

  initNetwork(fb, {
    onConnectionChange: (online) => {
      document.getElementById('conn-dot').className = `conn-dot ${online ? 'online' : 'offline'}`;
      if (lastOnlineState && !online && session && (session.type === 'ranked_online' || session.type === 'custom_online') && session.state?.status === 'playing') {
        trackSystemAnomaly({ category: 'disconnect', modeId: session.modeId, detail: '對局中偵測到網路連線中斷' }).catch(() => {});
      } else if (!lastOnlineState && online && session && (session.type === 'ranked_online' || session.type === 'custom_online') && session.state?.status === 'playing') {
        trackSystemAnomaly({ category: 'reconnect_success', modeId: session.modeId }).catch(() => {});
      }
      lastOnlineState = online;
    },
    onQueueUpdate: (q) => {
      if (q.active) {
        const showAiBtn = Boolean(q.aiFillReady || document.getElementById('btn-accept-ai-fill'));
        openModal(`
          <h3 style="margin-bottom:8px;">配對對手中…</h3>
          <p style="font-size:13px;color:var(--text-muted);margin-bottom:12px;">模式：${CONFIG.MODES[q.modeId].label} · 搜尋分差 ±${q.range}</p>
          <div id="queue-ai-offer-slot">
            ${showAiBtn ? `<button type="button" class="btn-secondary btn-lg" id="btn-accept-ai-fill" style="margin-bottom:8px;">等待較久，改與 AI 對戰（完賽 20 幣）</button>` : ''}
          </div>
          <button type="button" class="btn-ghost btn-lg" id="btn-cancel-queue">取消配對</button>
        `);
        const aiBtn = document.getElementById('btn-accept-ai-fill');
        if (aiBtn) {
          aiBtn.onclick = async () => {
            await leaveQueue();
            closeModal();
            await refreshAiWinratesCache(q.modeId);
            const chosenLv = pickDynamicAiFillLevel(q.modeId);
            startLocalAiSession(q.modeId, chosenLv, 0, { isAiFill: true });
          };
        }
        document.getElementById('btn-cancel-queue').onclick = () => { leaveQueue(); closeModal(); };
      } else if (document.getElementById('btn-cancel-queue')) {
        closeModal();
      }
    },
    onAiFillOffer: (modeId) => {
      const slot = document.getElementById('queue-ai-offer-slot');
      if (!slot) return;
      slot.innerHTML = `<button type="button" class="btn-secondary btn-lg" id="btn-accept-ai-fill" style="margin-bottom:8px;">等待較久，改與 AI 對戰（完賽 20 幣）</button>`;
      document.getElementById('btn-accept-ai-fill').onclick = async () => {
        await leaveQueue();
        closeModal();
        await refreshAiWinratesCache(modeId);
        const chosenLv = pickDynamicAiFillLevel(modeId);
        startLocalAiSession(modeId, chosenLv, 0, { isAiFill: true });
      };
    },
    onRoomStateChange: (payload) => {
      latestRoomPayload = payload;
      processRoomStateQueue();
    },
    onMatchSettled: async (report) => {
      if (!report?.settled) return;
      const trophies = await collectAndAutoClaimNewTrophies();
      const modeId = session?.modeId || lobbyModeId;

      finalizeTeleMatch({
        result: report.result || 'draw',
        totalPlies: session?.state?.ply ?? 0,
        engineModeId: modeId,
        h: session?.roomData?.state?.h || session?.state?.h || '',
        targetPlayer: (session?.mySeat ?? 0) + 1
      });

      if ((report.grantedCoins || 0) > 0) {
        trackShopAction({ action: 'earn', itemId: report.matchType || 'match', price: report.grantedCoins }).catch(() => {});
      }

      if (report.matchType === 'ranked' && report.tierRes) {
        trackRankTransition({
          modeId,
          oldTier: report.tierRes.prevTier?.name || '',
          newTier: report.tierRes.nextTier?.name || '',
          newScore: report.tierRes.nextScore ?? CONFIG.RATING.initialScore,
          peakTier: report.tierRes.peakTier?.name || report.tierRes.nextTier?.name || ''
        }).catch(() => {});
      }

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
    onRoomError: (msg) => {
      trackSystemAnomaly({ category: 'cloud_sync_fail', modeId: session?.modeId || lobbyModeId, detail: msg }).catch(() => {});
      showToast(msg);
      exitCurrentSession();
    }
  });

  initHub(fb, {
    getServerNow,
    requestPostAnalysis: async ({ modeId, h, targetPlayer, onProgress }) => {
      const res = await sendWorkerRequest('ANALYZE_GAME', { modeId, h, targetPlayer }, onProgress, 25000);
      const report = res?.report;
      if (report?.valid && typeof report.accuracy === 'number' && typeof h === 'string') {
        const scoreKey = `${modeId}_${h}_${targetPlayer}`;
        if (!scoredHistoryKeys.has(scoreKey)) {
          scoredHistoryKeys.add(scoreKey);
          recordOrComputeAiScore({ accuracy: report.accuracy }).catch(() => {});
        }
      }
      return report;
    },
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

  if (isReconnect) {
    showToast('已重新連線至雲端帳號');
  }
  setTimeout(() => tryResumeRankedRoom(), 800);
}

async function tryReconnectFirebase() {
  if (firebaseBound) return true;
  if (firebaseReconnectPromise) return firebaseReconnectPromise;
  firebaseReconnectPromise = (async () => {
    const fb = await lazyInitFirebase();
    if (!fb) return false;
    const u = await initAccount(fb);
    syncUserChromeUI(u);
    bindFirebaseServices(fb, true);
    if (activeTab !== 'play' && activeTab !== 'puzzle') {
      switchTab(activeTab, true);
    }
    return true;
  })().finally(() => {
    firebaseReconnectPromise = null;
  });
  return firebaseReconnectPromise;
}

if (typeof window !== 'undefined') {
  window.__reconnectFirebase = tryReconnectFirebase;
}

function setupPwaInstall() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js')
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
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

  document.getElementById('btn-start-ai').onclick = () => startLocalAiSession(lobbyModeId, document.getElementById('select-ai-level').value, 0);
  document.getElementById('btn-start-passplay').onclick = () => startPassPlaySession(lobbyModeId);
  document.getElementById('btn-start-tutorial').onclick = () => startTutorialSession(lobbyModeId);
  document.getElementById('btn-start-daily-puzzle').onclick = () => startDailyPuzzleSession();

  document.getElementById('btn-start-ranked').onclick = async () => {
    if (!firebaseBound) await tryReconnectFirebase();
    const res = await joinQueue(lobbyModeId);
    if (!res.ok) {
      if (res.reason === 'cooldown') showToast(`排隊冷卻中，請於 ${res.remainSec} 秒後再試`);
      else showToast('目前為離線模式，請先確認網路連線');
    }
  };

    document.getElementById('btn-open-custom').onclick = async () => {
    if (!firebaseBound) await tryReconnectFirebase();
    openModal(`
      <h3 style="margin-bottom:10px;">好友房間碼對戰</h3>
      <button type="button" class="btn-primary btn-lg" id="btn-modal-create-room" style="margin-bottom:10px;">建立新房間 (${CONFIG.MODES[lobbyModeId].label})</button>
      <div style="display:flex;gap:6px;">
        <input type="text" id="input-room-code" maxlength="6" autocapitalize="characters" autocorrect="off" spellcheck="false" autocomplete="off" placeholder="輸入 6 位房號" style="flex:1;text-transform:uppercase;"/>
        <button type="button" class="btn-secondary" id="btn-modal-join-room">加入</button>
      </div>
    `);
    const createBtn = document.getElementById('btn-modal-create-room');
    createBtn.onclick = async () => {
      if (createBtn.disabled) return;
      createBtn.disabled = true;
      const origText = createBtn.textContent;
      createBtn.textContent = '建立房間中…';
      try {
        if (!firebaseBound) await tryReconnectFirebase();
        const r = await createCustomRoom(lobbyModeId);
        if (r?.ok && r.roomCode) {
          closeModal();
          const copied = await copyTextToClipboard(r.roomCode);
          showToast(copied ? `已建立房間：${r.roomCode}（已自動複製）` : `已建立房間：${r.roomCode}`);
        } else {
          const detail = r?.error || r?.reason || '請確認網路與登入狀態後再試';
          showToast(`無法取得房間碼：${detail}`);
        }
      } catch (err) {
        showToast(`建立房間失敗：${err?.message || '未知錯誤'}`);
      } finally {
        if (document.body.contains(createBtn)) {
          createBtn.disabled = false;
          createBtn.textContent = origText;
        }
      }
    };

    const joinBtn = document.getElementById('btn-modal-join-room');
    joinBtn.onclick = async () => {
      if (joinBtn.disabled) return;
      joinBtn.disabled = true;
      try {
        if (!firebaseBound) await tryReconnectFirebase();
        const r = await joinCustomRoom(document.getElementById('input-room-code').value);
        if (r?.ok) closeModal();
        else showToast(r?.error || '找不到該房間或房號格式錯誤');
      } finally {
        if (document.body.contains(joinBtn)) joinBtn.disabled = false;
      }
    };
  };

    document.getElementById('btn-modal-create-room').onclick = async () => {
      const r = await createCustomRoom(lobbyModeId);
      if (r.ok) {
        closeModal();
        const copied = await copyTextToClipboard(r.roomCode);
        showToast(copied ? `已建立房間：${r.roomCode}（已自動複製）` : `已建立房間：${r.roomCode}`);
      } else {
        showToast('離線狀態無法建立房間');
      }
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

  subscribeAccount((user) => {
    syncUserChromeUI(user);
    if (firebaseBound) injectAdminCenterButtonIfAuthorized();
  });

  const fb = await lazyInitFirebase();
  const initialUser = await initAccount(fb);
  syncUserChromeUI(initialUser);
  resolveInitialAuth(fb);

  if (fb) {
    bindFirebaseServices(fb, false);
  } else {
    initNetwork(null, {
      onConnectionChange: (online) => { document.getElementById('conn-dot').className = `conn-dot ${online ? 'online' : 'offline'}`; }
    });
    initHub(null, {
      getServerNow,
      requestPostAnalysis: ({ modeId, h, targetPlayer, onProgress }) =>
        sendWorkerRequest('ANALYZE_GAME', { modeId, h, targetPlayer }, onProgress, 25000).then(r => r?.report),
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

    window.addEventListener('online', () => { tryReconnectFirebase(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !firebaseBound) tryReconnectFirebase();
    });
    const retryTimer = setInterval(() => {
      if (firebaseBound) { clearInterval(retryTimer); return; }
      tryReconnectFirebase();
    }, 6000);
  }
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
