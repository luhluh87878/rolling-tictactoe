/**
 * 管理者觀察中心 - 統一事件埋點與數據聚合引擎 (js/telemetry.js)
 * 版本：v1.1.0（對齊 Firebase Compat SDK 與 CONFIG.FIREBASE）
 * 職責：
 * 1. 單一事件寫入，同時衍生「個人資料（僅限已正式登入玩家）」與「全體統計（含匿名去重估計）」
 * 2. 管理員 UID 雙重驗證閘門（verifyAdminPermission）
 * 3. 支援即時接收覆盤評分，或背景呼叫 Worker 自動計算電腦評分
 */

import { getTierByScore } from './account.js';

export const ADMIN_UID = '9iYNXC2kZhRp6NV6PrKD7I9Hdr32';

const ANON_ID_KEY = 'rtt_anon_visitor_id_v1';
const LAST_VISIT_DATE_KEY = 'rtt_last_visit_date_v1';

let fbRef = null;
let sessionStartTime = Date.now();
let currentSessionId = null;
let presenceSetupDone = false;
const evaluatedHistoryKeys = new Set();

export function initTelemetry(fb) {
  if (fb && fb.auth && fb.db) {
    fbRef = fb;
  }
}

/* ==========================================================================
 * 一、 時間與身分識別輔助工具（台灣時間 UTC+8）
 * ========================================================================== */

function getTwDateParts(ts = Date.now()) {
  const tw = new Date(ts + 8 * 3600 * 1000);
  const yyyy = tw.getUTCFullYear();
  const mm = String(tw.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(tw.getUTCDate()).padStart(2, '0');
  const hh = String(tw.getUTCHours()).padStart(2, '0');
  return {
    dateKey: `${yyyy}-${mm}-${dd}`, dateHourKey: `${yyyy}-${mm}-${dd}_${hh}` }; }  function getAnonVisitorId() { try { let id = localStorage.getItem(ANON_ID_KEY); if (!id) { id = `anon_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`; localStorage.setItem(ANON_ID_KEY, id); } return id; } catch (_) { return `anon_mem_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function getCurrentActor() {
  const user = fbRef?.auth?.currentUser;
  const isSignedIn = Boolean(user && !user.isAnonymous);
  return {
    isSignedIn,
    uid: isSignedIn ? user.uid : null,
    displayName: isSignedIn ? (user.displayName || '旅人') : '匿名訪客',
    visitorKey: isSignedIn ? `u_${user.uid}` : getAnonVisitorId() }; }  export function isCurrentUserAdmin() { const user = fbRef?.auth?.currentUser; return Boolean(user && !user.isAnonymous && user.uid === ADMIN_UID); }  /** * 向伺服器驗證管理員權限（嘗試讀取受保護節點，伺服器放行才算通過） */ export async function verifyAdminPermission() { if (!fbRef?.db \vert{}\vert{} !isCurrentUserAdmin()) return false; try { await fbRef.db.ref('admin_center/daily/_probe').once('value'); return true; } catch (_) { return false; } }  /* ========================================================================== * 二、 網站流量、在線人數與留存基準（登入與匿名訪客皆計入全體統計） * ========================================================================== */  export async function initTelemetrySession() { if (!fbRef?.db \vert{}\vert{} presenceSetupDone) return; presenceSetupDone = true; sessionStartTime = Date.now();  const actor = getCurrentActor(); const { dateKey, dateHourKey } = getTwDateParts(sessionStartTime); currentSessionId = `${actor.visitorKey}_${sessionStartTime.toString(36)}`;  try { const presRef = fbRef.db.ref(`admin_center/presence/${currentSessionId}`);
    await presRef.set({
      visitorKey: actor.visitorKey,
      isSignedIn: actor.isSignedIn,
      uid: actor.uid,
      connectedAt: fbRef.ServerValue?.TIMESTAMP || Date.now()
    });
    presRef.onDisconnect().remove();
  } catch (_) {}

  let lastVisitDate = '';
  try { lastVisitDate = localStorage.getItem(LAST_VISIT_DATE_KEY) || ''; } catch (_) {}
  const isFirstEver = !lastVisitDate;
  const isNewToday = lastVisitDate !== dateKey;
  try { localStorage.setItem(LAST_VISIT_DATE_KEY, dateKey); } catch (_) {}

  fbRef.db.ref(`admin_center/daily/${dateKey}/traffic`).transaction((cur) => { const data = cur \vert{}\vert{} { uniqueVisitors: 0, signedInVisitors: 0, anonVisitors: 0, sessions: 0, newVisitors: 0, returningVisitors: 0, totalStayMs: 0, gameStartedSessions: 0 }; data.sessions = (data.sessions \vert{}\vert{} 0) + 1; if (isNewToday) { data.uniqueVisitors = (data.uniqueVisitors \vert{}\vert{} 0) + 1; if (actor.isSignedIn) data.signedInVisitors = (data.signedInVisitors \vert{}\vert{} 0) + 1; else data.anonVisitors = (data.anonVisitors \vert{}\vert{} 0) + 1;  if (isFirstEver) data.newVisitors = (data.newVisitors \vert{}\vert{} 0) + 1; else data.returningVisitors = (data.returningVisitors \vert{}\vert{} 0) + 1; } return data; }).catch(() => {});  fbRef.db.ref(`admin_center/hourly/${dateHourKey}`).transaction((cur) => {
    const data = cur || { visitors: 0, onlinePeak: 0, gamesStarted: 0, gamesCompleted: 0 };
    data.visitors = (data.visitors || 0) + 1;
    data.onlinePeak = Math.max(data.onlinePeak || 0, 1);
    return data;
  }).catch(() => {});

  if (actor.isSignedIn) {
    fbRef.db.ref(`admin_center/players/${actor.uid}/profile`).transaction((cur) => { const p = cur \vert{}\vert{} { uid: actor.uid, nickname: actor.displayName, firstSeenTs: sessionStartTime, firstSeenDate: dateKey, lastSeenTs: sessionStartTime, totalPlayMs: 0, activeDays: {} }; p.nickname = actor.displayName; p.lastSeenTs = sessionStartTime; if (!p.firstSeenTs) p.firstSeenTs = sessionStartTime; if (!p.firstSeenDate) p.firstSeenDate = dateKey; p.activeDays = p.activeDays \vert{}\vert{} {}; p.activeDays[dateKey] = (p.activeDays[dateKey] \vert{}\vert{} 0) + 1; return p; }).catch(() => {}); }  window.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { flushStayDuration(); } }); }  function flushStayDuration() { if (!fbRef?.db) return; const now = Date.now(); const deltaMs = Math.min(now - sessionStartTime, 4 * 3600 * 1000); if (deltaMs < 2000) return; sessionStartTime = now;  const actor = getCurrentActor(); const { dateKey } = getTwDateParts(now);  fbRef.db.ref(`admin_center/daily/${dateKey}/traffic/totalStayMs`).transaction((cur) => (cur || 0) + deltaMs).catch(() => {});
  if (actor.isSignedIn) {
    fbRef.db.ref(`admin_center/players/${actor.uid}/profile/totalPlayMs`).transaction((cur) => (cur \vert{}\vert{} 0) + deltaMs).catch(() => {}); } }  /** * 同步已登入玩家的最新暱稱、金幣、段位、造型收藏與任務進度（僅限已正式登入玩家） */ export function syncPlayerSnapshot(user) { if (!fbRef?.db \vert{}\vert{} !user) return; const actor = getCurrentActor(); if (!actor.isSignedIn) return;  const r1Score = user.ratings?.classic_1v1?.score ?? 1000; const r3Score = user.ratings?.ffa_3p?.score ?? 1000; const t1 = getTierByScore(r1Score)?.name \vert{}\vert{} '青銅'; const t3 = getTierByScore(r3Score)?.name \vert{}\vert{} '青銅';  const equipped = user.profile?.equipped \vert{}\vert{} {}; const owned = user.inventory \vert{}\vert{} user.ownedCosmetics \vert{}\vert{} {}; const completedTasksCount = user.achievements ? Object.values(user.achievements).filter((a) => a && a.claimed).length : 0;  fbRef.db.ref(`admin_center/players/${actor.uid}`).transaction((cur) => {
    const node = cur || {};
    node.profile = node.profile || {};
    node.profile.uid = actor.uid;
    node.profile.nickname = user.profile?.name || actor.displayName;
    node.profile.lastSeenTs = Date.now();
    node.profile.coins = user.wallet?.coins ?? 0;
    node.profile.equippedCosmetics = equipped;
    node.profile.ownedCosmetics = owned;
    node.profile.tasksCompleted = completedTasksCount;

    node.rank = node.rank || {};
    const prev1 = node.rank.classic_1v1 || {};
    node.rank.classic_1v1 = {
      currentTier: t1,
      currentScore: r1Score,
      peakTier: prev1.peakScore && prev1.peakScore > r1Score ? prev1.peakTier : t1,
      peakScore: Math.max(prev1.peakScore || 0, r1Score)
    };

    const prev3 = node.rank.ffa_3p || {};
    node.rank.ffa_3p = {
      currentTier: t3,
      currentScore: r3Score,
      peakTier: prev3.peakScore && prev3.peakScore > r3Score ? prev3.peakTier : t3,
      peakScore: Math.max(prev3.peakScore || 0, r3Score)
    };
    return node;
  }).catch(() => {});
}

/* ==========================================================================
 * 三、 對局事件與電腦評分（單一事件同時更新個人與全體統計）
 * ========================================================================== */

export function trackGameStart(modeId, aiProfile = null) {
  if (!fbRef?.db) return;
  const { dateKey, dateHourKey } = getTwDateParts();

  fbRef.db.ref(`admin_center/hourly/${dateHourKey}/gamesStarted`).transaction((cur) => (cur \vert{}\vert{} 0) + 1).catch(() => {}); fbRef.db.ref(`admin_center/daily/${dateKey}/gameplay/modes/${modeId}/started`).transaction((cur) => (cur \vert{}\vert{} 0) + 1).catch(() => {});  try { if (!sessionStorage.getItem('rtt_session_game_started')) { sessionStorage.setItem('rtt_session_game_started', '1'); fbRef.db.ref(`admin_center/daily/${dateKey}/traffic/gameStartedSessions`).transaction((cur) => (cur || 0) + 1).catch(() => {});
    }
  } catch (_) {}
}

export async function trackGameComplete(payload) {
  if (!fbRef?.db) return;
  const {
    modeId = 'classic_1v1',
    result = 'draw',
    durationMs = 0,
    totalPlies = 0,
    moveDurationsMs = [],
    aiProfile = null,
    aiAccuracy = null
  } = payload;

  const actor = getCurrentActor();
  const { dateKey, dateHourKey } = getTwDateParts(Date.now());

  const validMoves = moveDurationsMs.filter((ms) => typeof ms === 'number' && ms > 0 && ms < 120000);
  const sumMoveMs = validMoves.reduce((a, b) => a + b, 0);
  const moveCount = validMoves.length;

  fbRef.db.ref(`admin_center/hourly/${dateHourKey}/gamesCompleted`).transaction((cur) => (cur \vert{}\vert{} 0) + 1).catch(() => {});  fbRef.db.ref(`admin_center/daily/${dateKey}/gameplay`).transaction((cur) => {
    const g = cur || { modes: {}, ai: {} };
    g.modes = g.modes || {};
    const m = g.modes[modeId] || { started: 0, completed: 0, totalDurationMs: 0, totalPlies: 0 };
    m.completed = (m.completed || 0) + 1;
    m.totalDurationMs = (m.totalDurationMs || 0) + durationMs;
    m.totalPlies = (m.totalPlies || 0) + totalPlies;
    g.modes[modeId] = m;

    if (aiProfile) {
      g.ai = g.ai || {};
      const a = g.ai[aiProfile] || { games: 0, playerWins: 0 };
      a.games = (a.games || 0) + 1;
      if (result === 'win') a.playerWins = (a.playerWins || 0) + 1;
      g.ai[aiProfile] = a;
    }
    return g;
  }).catch(() => {});

  if (actor.isSignedIn) {
    fbRef.db.ref(`admin_center/players/${actor.uid}/stats`).transaction((cur) => { const s = cur \vert{}\vert{} { totalGames: 0, wins: 0, losses: 0, draws: 0, totalDurationMs: 0, totalPlies: 0, totalMoveMs: 0, totalMoveCount: 0, currentStreak: 0, maxStreak: 0, aiScoreSum: 0, aiScoreCount: 0, aiMaxScore: 0, byMode: {} };  s.totalGames += 1; s.totalDurationMs += durationMs; s.totalPlies += totalPlies; s.totalMoveMs += sumMoveMs; s.totalMoveCount += moveCount;  if (result === 'win') { s.wins += 1; s.currentStreak = (s.currentStreak \vert{}\vert{} 0) + 1; s.maxStreak = Math.max(s.maxStreak \vert{}\vert{} 0, s.currentStreak); } else if (result === 'loss') { s.losses += 1; s.currentStreak = 0; } else { s.draws += 1; }  s.byMode = s.byMode \vert{}\vert{} {}; const mStat = s.byMode[modeId] \vert{}\vert{} { games: 0, wins: 0, losses: 0, draws: 0 }; mStat.games += 1; if (result === 'win') mStat.wins += 1; else if (result === 'loss') mStat.losses += 1; else mStat.draws += 1; s.byMode[modeId] = mStat;  if (typeof aiAccuracy === 'number' && aiAccuracy >= 0) { s.aiScoreSum = (s.aiScoreSum \vert{}\vert{} 0) + aiAccuracy; s.aiScoreCount = (s.aiScoreCount \vert{}\vert{} 0) + 1; s.aiMaxScore = Math.max(s.aiMaxScore \vert{}\vert{} 0, aiAccuracy); }  return s; }).catch(() => {}); } }  /** * 取得／寫入電腦評分（雙模式支援 + 同局去重保護）： * 模式 A：玩家手動開啟覆盤時，直接把報告的 accuracy 傳入存檔 * 模式 B：傳入 worker 實例與棋譜 { modeId, h, targetPlayer }，在背景靜默算出電腦評分並寫入 */ export async function recordOrComputeAiScore({ accuracy = null, worker = null, gameData = null, dedupeKey = '' }) { if (!fbRef?.db) return null; const actor = getCurrentActor(); if (!actor.isSignedIn) return null;  const key = dedupeKey \vert{}\vert{} (gameData?.h ? `${gameData.modeId}_${gameData.targetPlayer}_${gameData.h}` : '');
  if (key && evaluatedHistoryKeys.has(key)) return null;

  let finalScore = accuracy;

  if (finalScore === null && worker && gameData?.h) {
    finalScore = await new Promise((resolve) => {
      const reqId = `tele_eval_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const timer = setTimeout(() => {
        worker.removeEventListener('message', onMsg);
        resolve(null);
      }, 20000);

      function onMsg(e) {
        const msg = e.data || {};
        if (msg.reqId !== reqId) return;
        if (msg.type === 'RESULT') {
          clearTimeout(timer);
          worker.removeEventListener('message', onMsg);
          resolve(msg.payload?.report?.valid ? msg.payload.report.accuracy : null);
        } else if (msg.type === 'ERROR') {
          clearTimeout(timer);
          worker.removeEventListener('message', onMsg);
          resolve(null);
        }
      }

      worker.addEventListener('message', onMsg);
      worker.postMessage({
        reqId,
        type: 'ANALYZE_GAME',
        payload: {
          modeId: gameData.modeId,
          h: gameData.h,
          targetPlayer: gameData.targetPlayer
        }
      });
    });
  }

  if (typeof finalScore !== 'number' || Number.isNaN(finalScore)) return null;
  if (key) evaluatedHistoryKeys.add(key);

  fbRef.db.ref(`admin_center/players/${actor.uid}/stats`).transaction((cur) => { const s = cur \vert{}\vert{} { aiScoreSum: 0, aiScoreCount: 0, aiMaxScore: 0 }; s.aiScoreSum = (s.aiScoreSum \vert{}\vert{} 0) + finalScore; s.aiScoreCount = (s.aiScoreCount \vert{}\vert{} 0) + 1; s.aiMaxScore = Math.max(s.aiMaxScore \vert{}\vert{} 0, finalScore); return s; }).catch(() => {});  return finalScore; }  /* ========================================================================== * 四、 段位移動、商店經濟、每日解謎與系統異常埋點 * ========================================================================== */  export function trackRankTransition({ modeId, oldTier, newTier, newScore }) { if (!fbRef?.db) return; const actor = getCurrentActor(); if (!actor.isSignedIn) return; const { dateKey } = getTwDateParts();  fbRef.db.ref(`admin_center/players/${actor.uid}/rank/${modeId}`).transaction((cur) => { const r = cur \vert{}\vert{} {}; const prevPeakScore = r.peakScore \vert{}\vert{} 0; return { currentTier: newTier, currentScore: newScore, peakTier: prevPeakScore > newScore ? r.peakTier : newTier, peakScore: Math.max(prevPeakScore, newScore), updatedAt: Date.now() }; }).catch(() => {});  if (oldTier && newTier && oldTier !== newTier) { const flowKey = `${oldTier}_to_${newTier}`; fbRef.db.ref(`admin_center/daily/${dateKey}/rankFlow/${modeId}/${flowKey}`).transaction((cur) => (cur || 0) + 1).catch(() => {});
  }
}

export function trackShopAction({ action, itemId, price = 0 }) {
  if (!fbRef?.db) return;
  const actor = getCurrentActor();
  const { dateKey } = getTwDateParts();

  if (action === 'preview') {
    fbRef.db.ref(`admin_center/daily/${dateKey}/shop/items/${itemId}/previews`).transaction((cur) => (cur || 0) + 1).catch(() => {});
    return;
  }

  if (action === 'purchase') {
    fbRef.db.ref(`admin_center/daily/${dateKey}/shop/items/${itemId}/purchases`).transaction((cur) => (cur || 0) + 1).catch(() => {});
    fbRef.db.ref(`admin_center/daily/${dateKey}/shop/totalSpend`).transaction((cur) => (cur \vert{}\vert{} 0) + price).catch(() => {});  if (actor.isSignedIn) { fbRef.db.ref(`admin_center/players/${actor.uid}/economy`).transaction((cur) => {
        const e = cur || { totalEarned: 0, totalSpent: 0, purchasedItems: {} };
        e.totalSpent = (e.totalSpent || 0) + price;
        e.purchasedItems = e.purchasedItems || {};
        e.purchasedItems[itemId] = (e.purchasedItems[itemId] || 0) + 1;
        return e;
      }).catch(() => {});
    }
  } else if (action === 'earn' && price > 0) {
    fbRef.db.ref(`admin_center/daily/${dateKey}/shop/totalEarned`).transaction((cur) => (cur \vert{}\vert{} 0) + price).catch(() => {}); if (actor.isSignedIn) { fbRef.db.ref(`admin_center/players/${actor.uid}/economy/totalEarned`).transaction((cur) => (cur || 0) + price).catch(() => {});
    }
  }
}

export function trackDailyPuzzle({ completed }) {
  if (!fbRef?.db) return;
  const actor = getCurrentActor();
  const { dateKey } = getTwDateParts();

  fbRef.db.ref(`admin_center/daily/${dateKey}/puzzle`).transaction((cur) => { const p = cur \vert{}\vert{} { attempts: 0, completions: 0 }; p.attempts = (p.attempts \vert{}\vert{} 0) + 1; if (completed) p.completions = (p.completions \vert{}\vert{} 0) + 1; return p; }).catch(() => {});  if (actor.isSignedIn) { fbRef.db.ref(`admin_center/players/${actor.uid}/puzzle`).transaction((cur) => {
      const p = cur || { attempts: 0, completions: 0 };
      p.attempts = (p.attempts || 0) + 1;
      if (completed) p.completions = (p.completions || 0) + 1;
      return p;
    }).catch(() => {});
  }
}

export function trackSystemAnomaly({ category, detail = '', modeId = '' }) {
  if (!fbRef?.db) return;
  const actor = getCurrentActor();
  const now = Date.now();
  const { dateKey } = getTwDateParts(now);

  fbRef.db.ref(`admin_center/daily/${dateKey}/system/${category}`).transaction((cur) => (cur || 0) + 1).catch(() => {});

  const evRef = fbRef.db.ref('admin_center/events').push();
  evRef.set({
    type: `sys_${category}`, ts: now, uid: actor.uid \vert{}\vert{} 'anon', modeId, detail: String(detail).slice(0, 300) }).catch(() => {}); } ```  ---  ### 2. 完整覆蓋：`js/app.js`  已完整整合所有埋點（對局開始/結算、落子耗時、背景與手動覆盤電腦評分、段位變化、金幣發放、每日解謎、斷線與重連異常），並在你本人帳號通過伺服器驗證後，在「檔案」分頁與頂部狀態列顯示專屬入口。  ```javascript /** * 部件八：主控制器與持久化 DOM 棋盤池 (js/app.js) * 版本：v3.9.1 * - 整合統一事件埋點引擎 (js/telemetry.js)，雙向衍生個人與全體營運統計 * - 支援自動與手動覆盤電腦評分寫入、落子耗時追蹤、系統異常監控 * - 僅針對管理員 UID (9iYNXC2kZhRp6NV6PrKD7I9Hdr32) 顯示觀察中心入口 */  /* 優先攔截 iOS Safari / WebKit 切換背景時拋出的 IndexedDB 良性時序警告 */ if (typeof window !== 'undefined') { window.addEventListener('unhandledrejection', (event) => { const msg = String(event?.reason?.message \vert{}\vert{} event?.reason \vert{}\vert{} ''); if (msg.includes('without an in-progress transaction')) { event.preventDefault(); event.stopImmediatePropagation(); console.warn('[Ignored WebKit IDB warning]', msg); } }, true); }  import { CONFIG, getTaiwanDateKey } from './config.js'; import { createInitialState, applyMove, applyElimination, getLegalMoves, getWinningMoves, getDoomedCell, hasImmediateThreat, isLegalMove } from './engine.js'; import { hydrateAndVerifyPuzzle, verifyPuzzleMove, findPuzzleHint } from './puzzle_solver.js'; import { initAccount, subscribeAccount, getCurrentUser, getTierByScore, previewMatchDelta, settleMatch, recordDailyPuzzleClear, claimAchievement, popToastQueue } from './account.js'; import { initNetwork, getServerNow, joinQueue, leaveQueue, createCustomRoom, joinCustomRoom, claimCustomSeat, restartCustomRoom, getLiveClocks, submitMove, claimTimeout, resign, offerDraw, respondDraw, detachRoomListeners, tryResumeRankedRoom } from './network.js'; import { resolveSeatAppearance, resolvePieceSVG, playVanishEffect, applyBoardTheme, renderWinLine, clearWinLine, renderIdentityBadge } from './cosmetics.js'; import { unlockAudio, setAudioPack, play as playSfx, getAudioSettings, setMuted } from './audio.js'; import { initHub, mountHub, unmountHub } from './hub.js'; import { initTelemetry, initTelemetrySession, verifyAdminPermission, syncPlayerSnapshot, trackGameStart, trackGameComplete, recordOrComputeAiScore, trackRankTransition, trackShopAction, trackDailyPuzzle, trackSystemAnomaly } from './telemetry.js';  const STORAGE_CLEAN_VIEW = 'fifo5x5_clean_view'; const APP_VER = CONFIG.APP.version;  let activeTab = 'play'; let lobbyModeId = 'classic_1v1'; let cleanView = false; try { cleanView = localStorage.getItem(STORAGE_CLEAN_VIEW) === '1'; } catch (_) {}  let aiWorker = null; let workerHealthy = false; let workerReqSeq = 0; let workerSessionId = `sess_${Date.now()}`;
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
let isAdminVerified = false;
let wasOnlineState = null;

/* ---------- 遙測對局追蹤器（記錄開局時間、回合數與人類思考落子耗時） ---------- */
const teleTracker = {
  active: false,
  modeId: 'classic_1v1',
  aiProfile: null,
  gameStartTs: 0,
  turnStartTs: 0,
  moveDurationsMs: [],
  localMoves: []
};

function beginMatchTracking(modeId, aiProfile = null, isMyTurnNow = true) {
  teleTracker.active = true;
  teleTracker.modeId = modeId;
  teleTracker.aiProfile = aiProfile;
  teleTracker.gameStartTs = Date.now();
  teleTracker.turnStartTs = isMyTurnNow ? Date.now() : 0;
  teleTracker.moveDurationsMs = [];
  teleTracker.localMoves = [];
  trackGameStart(modeId, aiProfile);
}

function markMyTurnStart() {
  if (teleTracker.active && teleTracker.turnStartTs === 0) {
    teleTracker.turnStartTs = Date.now();
  }
}

function recordMyMoveDuration() {
  if (teleTracker.active && teleTracker.turnStartTs > 0) {
    teleTracker.moveDurationsMs.push(Date.now() - teleTracker.turnStartTs);
    teleTracker.turnStartTs = 0;
  }
}

function finishMatchTracking({ modeId, result, totalPlies, aiProfile = null, hStr = '', myPlayer = 1 }) {
  if (!teleTracker.active) return;
  teleTracker.active = false;
  const durationMs = Math.max(0, Date.now() - teleTracker.gameStartTs);
  const effectiveMode = modeId || teleTracker.modeId;
  const effectiveAi = aiProfile || teleTracker.aiProfile;

  trackGameComplete({
    modeId: effectiveMode,
    result,
    durationMs,
    totalPlies,
    moveDurationsMs: teleTracker.moveDurationsMs,
    aiProfile: effectiveAi,
    aiAccuracy: null
  });

  // 若有完整棋譜字串且有效回合數 >= 4，在背景靜默呼叫 Worker 算出電腦評分並寫入後台
  if (hStr && totalPlies >= 4 && aiWorker && workerHealthy) {
    recordOrComputeAiScore({
      worker: aiWorker,
      gameData: {
        modeId: effectiveMode,
        h: hStr,
        targetPlayer: myPlayer
      }
    }).catch(() => {});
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
    txt.textContent = `AI 運算引擎異常（已切換簡易備援）：${detail \vert{}\vert{} '請重新整理頁面'}`; bar.classList.remove('hidden'); } }  async function copyTextToClipboard(text) { const str = String(text \vert{}\vert{} '').trim(); if (!str) return false; try { if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') { await navigator.clipboard.writeText(str); return true; } } catch (_) {} try { const ta = document.createElement('textarea'); ta.value = str; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok; } catch (_) { return false; } }  /* ---------- 同步更新頂部狀態列、主題音效與管理員個人快照 ---------- */ function syncUserChromeUI(user) { if (!user) return; applyBoardTheme(user.profile?.equipped?.theme \vert{}\vert{} 'theme_obsidian'); setAudioPack(user.profile?.equipped?.audio \vert{}\vert{} 'audio_crystal');  const topIdEl = document.getElementById('top-identity'); if (topIdEl) { topIdEl.innerHTML = renderIdentityBadge(user.profile?.name \vert{}\vert{} '旅人', user.profile?.equipped?.frame); } const coinsEl = document.getElementById('top-coins-val'); if (coinsEl) { coinsEl.textContent = String(user.wallet?.coins ?? 0); } updateLobbyTierCard(user); syncPlayerSnapshot(user);  for (const t of popToastQueue()) { showToast(String(t.text \vert{}\vert{} '')); } }  /* ========================================================================== * 貝氏先驗平滑勝率指派引擎（N0=12 虛擬場次 + 相鄰分數桶核加權 + 10\% 鄰近探針） * ========================================================================== */ const BAYESIAN_PRIOR_MATCHES = 12; const PROBE_EPSILON = 0.10;  function getConsecutiveLossesForMode(user, modeId) { const historyObj = user?.history; if (!historyObj \vert{}\vert{} typeof historyObj !== 'object') return 0; const records = Object.values(historyObj) .filter(r => r && r.mode === modeId) .sort((a, b) => (b.ts \vert{}\vert{} 0) - (a.ts \vert{}\vert{} 0)); let streak = 0; for (const rec of records) { if (rec.result === 'loss') streak += 1; else break; } return streak; }  function computePriorWinRate(modeId, aiLevel, score, cal) { const targetWr = modeId === 'ffa_3p' ? (1 / 3) : 0.50; const ratio = (1 - targetWr) / targetWr;  const lv4Mid = ((cal.lv4StartScore ?? 1100) + (cal.lv4FullScore ?? 1200)) / 2 + 110; const lv5Mid = ((cal.lv5StartScore ?? 1350) + (cal.lv5FullScore ?? 1450)) / 2 + 80; const lv3Mid = (cal.lv4StartScore ?? 1100) - 80;  const midMap = { lv3: lv3Mid, lv4: lv4Mid, lv5: lv5Mid }; const mid = midMap[aiLevel] ?? lv3Mid; const exponent = -(score - mid) / 140; return 1 / (1 + ratio * Math.exp(exponent)); }  function getPosteriorWinRate(modeId, aiLevel, score, cal) { const targetWr = modeId === 'ffa_3p' ? (1 / 3) : 0.50; const priorWr = computePriorWinRate(modeId, aiLevel, score, cal); const modeTelemetry = cloudAiWinrates[modeId]?.[aiLevel]; if (!modeTelemetry \vert{}\vert{} typeof modeTelemetry !== 'object') { return priorWr; }  const bucketSize = cal.scoreBucketSize \vert{}\vert{} 50; const centerBucket = Math.floor(Math.max(0, score) / bucketSize) * bucketSize; const kernel = [ { bucket: centerBucket - bucketSize, weight: 0.5 }, { bucket: centerBucket, weight: 1.0 }, { bucket: centerBucket + bucketSize, weight: 0.5 } ];  let weightedGames = 0; let weightedWins = 0;  for (const { bucket, weight } of kernel) { const rec = modeTelemetry[String(bucket)]; if (!rec \vert{}\vert{} typeof rec !== 'object') continue; const g = Math.max(0, Number(rec.games) \vert{}\vert{} 0); if (g <= 0) continue; const w = Math.max(0, Number(rec.wins) \vert{}\vert{} 0); const d = Math.max(0, Number(rec.draws) \vert{}\vert{} 0); const effWins = w + targetWr * d; weightedGames += weight * g; weightedWins += weight * effWins; }  return (weightedWins + BAYESIAN_PRIOR_MATCHES * priorWr) / (weightedGames + BAYESIAN_PRIOR_MATCHES); }  async function refreshAiWinratesCache(modeId) { const db = activeFirebase?.db; if (!db \vert{}\vert{} !modeId) return; try { const snap = await db.ref(`telemetry/ai_winrates/${modeId}`).once('value');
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
  const ref = db.ref(`telemetry/ai_winrates/${modeId}/${aiProfile}/${bucketKey}`); ref.transaction((cur) => { const base = cur && typeof cur === 'object' ? cur : { games: 0, wins: 0, draws: 0 }; return { games: (base.games \vert{}\vert{} 0) + 1, wins: (base.wins \vert{}\vert{} 0) + (isWin ? 1 : 0), draws: (base.draws \vert{}\vert{} 0) + (isDraw ? 1 : 0), updatedAt: activeFirebase?.ServerValue?.TIMESTAMP \vert{}\vert{} Date.now() }; }).catch(() => {}); }  /* ---------- 加密級隨機抽籤決定行動順序（1 ~ playerCount） ---------- */ function drawTurnOrderLottery(playerCount) { const order = Array.from({ length: playerCount }, (_, i) => i + 1); for (let i = order.length - 1; i > 0; i--) { let j = 0; if (window.crypto && typeof window.crypto.getRandomValues === 'function') { const buf = new Uint32Array(1); window.crypto.getRandomValues(buf); j = buf[0] \% (i + 1); } else { j = Math.floor(Math.random() * (i + 1)); } [order[i], order[j]] = [order[j], order[i]]; } return order; }  /* ---------- 主執行緒 AI 戰術備援 ---------- */ function computeFallbackAiMove(state) { const legal = getLegalMoves(state); if (!legal.length) return -1;  const myPlayer = state.turn; const myWins = getWinningMoves(state, myPlayer).filter(c => legal.includes(c)); if (myWins.length > 0) return myWins[0];  const aliveArr = Array.isArray(state.alive) ? state.alive : []; for (let p = 1; p < aliveArr.length; p++) { if (p === myPlayer \vert{}\vert{} !aliveArr[p]) continue; const oppWins = getWinningMoves(state, p).filter(c => legal.includes(c)); if (oppWins.length > 0) return oppWins[0]; }  const centerOrder = [ 12, 6, 7, 8, 11, 13, 16, 17, 18, 2, 10, 14, 22, 1, 3, 5, 9, 15, 19, 21, 23, 0, 4, 20, 24 ]; for (const c of centerOrder) { if (legal.includes(c)) return c; } return legal[0]; }  /* ---------- 持久化 25 格 DOM 棋盤池 ---------- */ const BoardPool = { container: null, winlineSvg: null, cells: [],  init(containerEl, winlineSvgEl, onCellClick) { this.container = containerEl; this.winlineSvg = winlineSvgEl; this.container.innerHTML = ''; this.cells = [];  const frag = document.createDocumentFragment(); for (let i = 0; i < CONFIG.APP.cellCount; i++) { const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'cell'; btn.dataset.cell = String(i);  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 60 60'); svg.setAttribute('class', 'piece-slot'); btn.appendChild(svg);  const badge = document.createElement('span'); badge.className = 'order-badge'; btn.appendChild(badge);  btn.addEventListener('click', () => onCellClick(i)); frag.appendChild(btn);  this.cells.push({ btn, svg, badge, owner: 0, pieceId: '', doomed: false, highlight: false }); } this.container.appendChild(frag); },  reset() { clearWinLine(this.winlineSvg); for (const c of this.cells) { c.btn.className = 'cell'; c.btn.disabled = false; c.btn.querySelectorAll('.vfx60-layer').forEach(n => n.remove()); c.svg.innerHTML = ''; c.badge.textContent = ''; c.owner = 0; c.pieceId = ''; c.doomed = false; c.highlight = false; } },  sync(state, appearances, { interactable = false, tutorialTarget = -1, hintCell = -1, showOrder = false, forceRedraw = false } = {}) { if (!state) return; const doomedSet = new Set(); if (state.status === 'playing') { for (let p = 1; p < state.alive.length; p++) { const d = getDoomedCell(state, p); if (d >= 0) doomedSet.add(d); } }  for (let i = 0; i < this.cells.length; i++) { const cache = this.cells[i]; const owner = state.board[i]; const app = owner > 0 ? appearances[owner - 1] : null; const pieceId = app ? app.pieceId : ''; const isDoomed = owner > 0 && doomedSet.has(i); const isHighlight = i === tutorialTarget \vert{}\vert{} i === hintCell;  if (forceRedraw \vert{}\vert{} cache.owner !== owner \vert{}\vert{} cache.pieceId !== pieceId) { cache.btn.classList.remove('p1', 'p2', 'p3', 'drop'); if (owner > 0) { cache.btn.classList.add(`p${owner}`);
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
      placedCache.btn.classList.add(`p${delta.player}`); placedCache.svg.innerHTML = resolvePieceSVG(app?.pieceId, delta.player - 1); void placedCache.btn.offsetWidth; placedCache.btn.classList.add('drop'); placedCache.owner = delta.player; placedCache.pieceId = app?.pieceId \vert{}\vert{} 'piece_default'; playSfx('place', { seatIdx: delta.player - 1 }); } else if (delta.type === 'elimination' && delta.clearedCells?.length) { const app = appearances[delta.player - 1]; playSfx('vanish'); for (const idx of delta.clearedCells) { const c = this.cells[idx]; c.badge.textContent = ''; tasks.push( playVanishEffect(c.btn, c.svg, app?.vanishId).then(() => { c.owner = 0; c.pieceId = ''; }) ); } }  if (tasks.length > 0) await Promise.all(tasks);  if (nextState.status === 'won' && nextState.winLine) { const winApp = appearances[nextState.winner - 1]; const wrapperEl = document.getElementById('board-wrapper') \vert{}\vert{} this.winlineSvg?.parentElement; renderWinLine(this.winlineSvg, nextState.winLine, nextState.winner, winApp?.lineId, wrapperEl); playSfx('win'); } inputLocked = false; } };  /* ---------- 全模式統一結算視窗 ---------- */ async function collectAndAutoClaimNewTrophies() { const user = getCurrentUser(); if (!user \vert{}\vert{} !user.achievements) return []; const claimedTrophies = []; for (const ach of CONFIG.ACHIEVEMENTS) { const rec = user.achievements[ach.id]; if (rec && !rec.claimed) { const res = await claimAchievement(ach.id, getServerNow()).catch(() => ({ ok: false })); if (res?.ok) { const coins = res.grantedCoins \vert{}\vert{} ach.rewardCoins; claimedTrophies.push({ desc: ach.desc, coins }); trackShopAction({ action: 'earn', itemId: `trophy_${ach.id}`, price: coins });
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
      <div style="font-size:22px;font-weight:800;color:${accentColor};letter-spacing:0.5px;">${escapeHtml(headline)}</div>${subline ? `<div style="font-size:12px;color:var(--text-muted);margin-top:4px;">${escapeHtml(subline)}</div>` : ''}
    </div>

    <div style="display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:12px;background:var(--bg-cell);font-size:13px;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="color:var(--text-muted);">天梯分數</span>
        <strong>${escapeHtml(scoreLine || '練習模式（不計排位分）')}</strong>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="color:var(--text-muted);">獲得時光幣</span>
        <strong style="color:var(--p3-color);">+${totalDisplayCoins} ◈${extraCoinsNote ? `<small style="font-weight:400;color:var(--text-muted);">(${escapeHtml(extraCoinsNote)})</small>` : ''}</strong>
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
    const resultStr = isWin ? 'win' : (isDraw ? 'draw' : 'loss');
    const modeLabel = CONFIG.MODES[session.modeId]?.label || '單機練習';
    const isAiFill = Boolean(session.isAiFill);
    const aiLabel = CONFIG.AI_PROFILES?.[session.aiProfile]?.label || session.aiProfile.toUpperCase();

    recordAiMatchTelemetry(session.modeId, session.aiProfile, isWin, isDraw);

    finishMatchTracking({
      modeId: isAiFill ? session.modeId : 'ai',
      result: resultStr,
      totalPlies: st.ply || 0,
      aiProfile: session.aiProfile,
      hStr: st.h || '',
      myPlayer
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
        trackShopAction({ action: 'earn', itemId: 'ai_fill_reward', price: aiFillCoins });
      }
    }

    showMatchSummaryModal({
      outcomeType: resultStr,
      headline: isWin ? '勝利！擊敗 AI 對手' : isDraw ? '雙方和局' : '惜敗，再試一局！',
      subline: `${modeLabel} ·${isAiFill ? `排位補位 (${aiLabel})` : aiLabel} · 第 ${myPlayer} 順位 · 共 ${st.ply} 手${extraReason ? `（${extraReason}）` : ''}`, scoreLine: isAiFill ? '排位補位（不增減排位分）' : '單機練習（不增減排位分）', coinsEarned: aiFillCoins, extraCoinsNote: isAiFill ? '排位補位完賽獎勵' : '線上排位可賺幣', trophies, replayLabel: isAiFill ? '重新排位配對' : '再戰一場', onReplay: isAiFill ? async () => { const m = session?.modeId \vert{}\vert{} lobbyModeId; exitCurrentSession(); await joinQueue(m); } : () => startLocalAiSession(session.modeId, session.aiProfile, session.mySeat) }); } else if (session.type === 'local_passplay') { const isDraw = st.status === 'draw'; const winnerName = !isDraw ? (session.seats[st.winner - 1]?.name \vert{}\vert{} `玩家 ${st.winner}`) : '';

    finishMatchTracking({
      modeId: 'custom_room',
      result: isDraw ? 'draw' : (st.winner === 1 ? 'win' : 'loss'),
      totalPlies: st.ply || 0,
      aiProfile: null,
      hStr: st.h || '',
      myPlayer: 1
    });

    showMatchSummaryModal({
      outcomeType: isDraw ? 'draw' : 'win',
      headline: isDraw ? '雙方和局' : `${winnerName} 獲勝！`, subline: `同機抽籤對戰 · 共 ${st.ply} 手${extraReason ? `（${extraReason}）` : ''}`, scoreLine: '同機模式（不增減排位分）', coinsEarned: 0, trophies, replayLabel: '重新抽籤開局', onReplay: () => startPassPlaySession(session.modeId) }); } else if (session.type === 'tutorial') { showMatchSummaryModal({ outcomeType: 'clear', headline: '新手教學完成！', subline: '你已經掌握棋子輪轉與連線規則，可以開始實戰了', scoreLine: '教學模式', coinsEarned: 0, trophies, replayLabel: '直接挑戰 AI', onReplay: () => startLocalAiSession(session.modeId, 'lv2', 0) }); } }  /* ---------- Worker 封裝（支援進度事件自動續期防逾時，失敗時顯性提示） ---------- */ function initWorker() { try { aiWorker = new Worker(`./js/worker.js?v=${APP_VER}`, { type: 'module' });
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
      const resp = await fetch(`./daily_puzzle.json?t=${Date.now()}`, { cache: 'no-store' }); if (resp.ok) { const json = await resp.json(); if (json?.dateKey === dateKey) { const hydrated = hydrateAndVerifyPuzzle(json, dateKey); if (hydrated) { cachedDailyPuzzle = hydrated; return cachedDailyPuzzle; } } } } catch (_) {}  await initialAuthPromise; const db = activeFirebase?.db \vert{}\vert{} null; if (db) { try { const snap = await db.ref(`daily_puzzles/${dateKey}`).once('value');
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
        const snap = await latestDb.ref(`daily_puzzles/${dateKey}`).once('value'); const existingValid = snap.exists() ? hydrateAndVerifyPuzzle(snap.val(), dateKey) : null; if (existingValid) { cachedDailyPuzzle = existingValid; return cachedDailyPuzzle; } await latestDb.ref(`daily_puzzles/${dateKey}`).set({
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
    const seatName = session.seats[timedOutSeat]?.name || `玩家 ${player}`; await triggerLocalMatchSummary(session.modeId === 'classic_1v1' ? `${seatName} 超時判負` : '對手超時淘汰');
    renderArenaControls();
    return;
  }

  session.lastClockTickAt = performance.now();
  session.timeoutHandling = false;

  showToast(`${session.seats[timedOutSeat]?.name \vert{}\vert{} `玩家 ${player}`} 超時淘汰！`); renderSeatPlaques(); updateArenaStatusText(); const isMyTurnNow = session.type === 'local_passplay' \vert{}\vert{} session.state.turn === session.mySeat + 1; if (isMyTurnNow) markMyTurnStart();  BoardPool.sync(session.state, session.appearances, { interactable: isMyTurnNow });  if (session.type === 'local_ai' && session.state.turn !== session.mySeat + 1) { inputLocked = true; setTimeout(() => triggerLocalAiTurnIfNeeded(), 300); } }  function swapLocalAiSeat(targetSeat) { if (!session \vert{}\vert{} session.type !== 'local_ai') return; const maxSeats = session.seats.length; if (targetSeat < 0 \vert{}\vert{} targetSeat >= maxSeats \vert{}\vert{} targetSeat === session.mySeat) return;  const hadMoves = session.state.ply > 0; playSfx('ui_click'); startLocalAiSession(session.modeId, session.aiProfile, targetSeat, { isAiFill: session.isAiFill });  if (maxSeats === 2) { showToast( targetSeat === 1 ? `已切換：電腦先手（你為後手 ○）${hadMoves ? ' · 已重新開局' : ''}`
        : `已切換：你先手（✕）${hadMoves ? ' · 已重新開局' : ''}` ); } else { showToast(`已切換為第 ${targetSeat + 1} 順位行動${hadMoves ? ' · 已重新開局' : ''}`); } }  function renderSeatPlaques() { const topEl = document.getElementById('plaques-top'); const botEl = document.getElementById('plaques-bottom'); if (!session \vert{}\vert{} !topEl \vert{}\vert{} !botEl) return;  const is3p = session.modeId === 'ffa_3p'; const state = session.state; const isLocalAi = session.type === 'local_ai';  const buildPlaqueHtml = (seatIdx) => { const seat = session.seats[seatIdx] \vert{}\vert{} { name: `空位 ${seatIdx + 1}` };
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
        ${swapHintHtml}${session.hasClock ? `<span class="plaque-clock" id="clock-seat-${seatIdx}">--:--</span>` : ''}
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
  teleTracker.active = false;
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
    el.textContent = `教學步驟 ${session.tutStep + 1} /${session.tutSteps.length}`;
  } else if (session.mySeat >= 0) {
    el.textContent = st.turn === session.mySeat + 1 ? '輪到你行動' : '等待對手行動…';
  } else {
    const curName = session.seats?.[st.turn - 1]?.name || `玩家 ${st.turn}`; el.textContent = `輪到 ${curName} 行動`;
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
      ${summaryBtnHtml}${isFinished && session.mySeat >= 0 ? `<button type="button" class="btn-primary btn-sm" id="btn-custom-restart">原地再戰</button>` : ''}
    `;
    el.querySelector('#btn-copy-room-code')?.addEventListener('click', async () => {
      playSfx('ui_click');
      const ok = await copyTextToClipboard(session.roomId);
      showToast(ok ? `已複製房號：${session.roomId}` : `房號為 ${session.roomId}，請手動複製`); }); el.querySelectorAll('[data-claim-seat]').forEach(b => { b.onclick = () => claimCustomSeat(Number(b.dataset.claimSeat)); }); el.querySelector('#btn-reopen-summary')?.addEventListener('click', () => showMatchSummaryModal(session.lastSummary)); el.querySelector('#btn-custom-restart')?.addEventListener('click', () => restartCustomRoom()); } else if (session.type === 'local_ai' \vert{}\vert{} session.type === 'local_passplay') { const restartLabel = session.type === 'local_passplay' ? '重新抽籤開局' : '重新開局'; el.innerHTML = `${summaryBtnHtml}<button type="button" class="btn-secondary btn-sm" id="btn-local-restart">${restartLabel}</button>`;
    el.querySelector('#btn-reopen-summary')?.addEventListener('click', () => showMatchSummaryModal(session.lastSummary));
    el.querySelector('#btn-local-restart').onclick = () => {
      if (session.type === 'local_ai') startLocalAiSession(session.modeId, session.aiProfile, session.mySeat, { isAiFill: session.isAiFill });
      else startPassPlaySession(session.modeId);
    };
  } else if (session.type === 'daily_puzzle') {
    const playing = session.state.status === 'playing';
    el.innerHTML = `
      ${summaryBtnHtml}${playing ? `<button type="button" class="btn-secondary btn-sm" id="btn-puzzle-hint">查看提示 (標出最佳步)</button>` : ''}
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
  beginMatchTracking(isAiFill ? modeId : 'ai', aiProfile, isPlayerFirst);

  enterArenaUI(isAiFill ? `${modeCfg.label} · 排位補位 (${aiProfile.toUpperCase()})` : `${modeCfg.label} · 單機 AI`); renderSeatPlaques(); renderArenaControls(); updateArenaStatusText(); BoardPool.sync(session.state, session.appearances, { interactable: isPlayerFirst, forceRedraw: true }); startClockLoop();  if (!isPlayerFirst) { inputLocked = true; setTimeout(() => triggerLocalAiTurnIfNeeded(), 350); } }  async function triggerLocalAiTurnIfNeeded() { if (!session \vert{}\vert{} session.type !== 'local_ai' \vert{}\vert{} session.state.status !== 'playing') return; if (session.state.turn === session.mySeat + 1) return;  inputLocked = true; updateArenaStatusText();  const currentSessionRef = session; const expectedTurn = currentSessionRef.state.turn; const expectedPly = currentSessionRef.state.ply; const profileCfg = CONFIG.AI_PROFILES?.[session.aiProfile] \vert{}\vert{} CONFIG.AI_PROFILES.lv2; const aiBudget = profileCfg.maxNodes > 0 ? 9000 : (profileCfg.timeBudgetMs \vert{}\vert{} 500); const timeoutLimit = Math.max(2000, aiBudget + 1000); const thinkStartAt = performance.now(); let chosenMove = -1;  try { const res = await sendWorkerRequest( 'AI_MOVE', { modeId: session.modeId, state: session.state, profileKey: session.aiProfile }, null, timeoutLimit ); chosenMove = res?.bestMove ?? -1; } catch (_) { chosenMove = computeFallbackAiMove(currentSessionRef.state); }  const activeSeat = expectedTurn - 1; const remainClock = currentSessionRef.localClocks?.[activeSeat] ?? 10000; const minDelay = remainClock > 5000 ? (profileCfg.thinkDelayMs?.[0] \vert{}\vert{} 280) : 80; const elapsedThink = performance.now() - thinkStartAt; if (elapsedThink < minDelay) { await new Promise((r) => setTimeout(r, minDelay - elapsedThink)); }  if ( !session \vert{}\vert{} session !== currentSessionRef \vert{}\vert{} session.state.status !== 'playing' \vert{}\vert{} session.state.turn !== expectedTurn \vert{}\vert{} session.state.ply !== expectedPly ) { inputLocked = false; return; }  if (chosenMove < 0 \vert{}\vert{} !isLegalMove(session.state, chosenMove)) { chosenMove = computeFallbackAiMove(session.state); }  if (chosenMove >= 0) { const moverSeat = session.state.turn - 1; const moveRes = applyMove(session.state, chosenMove); if (moveRes.valid) { commitLocalClockOnMove(moverSeat); session.state = moveRes.state; await BoardPool.playDeltaTransition(moveRes.delta, session.state, session.appearances); renderSeatPlaques(); updateArenaStatusText(); renderArenaControls();  const isMyTurnNow = session.state.turn === session.mySeat + 1; if (session.state.status === 'playing' && isMyTurnNow) { markMyTurnStart(); } BoardPool.sync(session.state, session.appearances, { interactable: isMyTurnNow });  if (session.state.status !== 'playing') { await triggerLocalMatchSummary(); renderArenaControls(); return; }  if (!isMyTurnNow) { inputLocked = true; setTimeout(() => triggerLocalAiTurnIfNeeded(), 260); } return; } } inputLocked = false; }  function startPassPlaySession(modeId) { const eq = getCurrentUser()?.profile?.equipped \vert{}\vert{} CONFIG.COSMETIC_SLOTS.defaults; const modeCfg = CONFIG.MODES[modeId]; const clockCfg = CONFIG.CLOCKS[modeCfg.clockKey]; const lotteryOrder = drawTurnOrderLottery(modeCfg.players); const rankTags = ['1st', '2nd', '3rd'];  const seats = lotteryOrder.map((playerNum, seatIdx) => ({ name: `玩家 ${playerNum} (${rankTags[seatIdx] \vert{}\vert{} `${seatIdx + 1}`})`, drawnPlayerNum: playerNum })); const appearances = Array.from({ length: modeCfg.players }, (_, i) => resolveSeatAppearance(i, eq, { isSelf: true, cleanView: false }));  session = { type: 'local_passplay', modeId, lotteryOrder, state: createInitialState(modeId), mySeat: -1, seats, appearances, hasClock: true, isLocalClock: true, localClocks: Array(modeCfg.players).fill(clockCfg.initialMs), lastClockTickAt: performance.now(), timeoutHandling: false };  beginMatchTracking('custom_room', null, true);  enterArenaUI(`${modeCfg.label} · 抽籤同機`);
  renderSeatPlaques();
  renderArenaControls();
  updateArenaStatusText();
  BoardPool.sync(session.state, session.appearances, { interactable: true, forceRedraw: true });
  startClockLoop();

  if (modeCfg.players === 2) {
    showToast(`🎲 抽籤結果：玩家 ${lotteryOrder[0]} 先手（✕），玩家 ${lotteryOrder[1]} 後手（○）`);
  } else {
    showToast(`🎲 抽籤順位：1st 玩家 ${lotteryOrder[0]} → 2nd 玩家 ${lotteryOrder[1]} → 3rd 玩家 ${lotteryOrder[2]}`); } }  async function startDailyPuzzleSession() { const btn = document.getElementById('btn-start-daily-puzzle'); if (btn) btn.disabled = true;  try { const puzzle = await ensureDailyPuzzleLoaded(); if (!puzzle) { showToast('今日題目正在雲端演算中，請稍候再試'); return; } const eq = getCurrentUser()?.profile?.equipped \vert{}\vert{} CONFIG.COSMETIC_SLOTS.defaults;  session = { type: 'daily_puzzle', modeId: 'classic_1v1', puzzle, initialState: puzzle.state, state: puzzle.state, remainPlies: puzzle.plies, hintCell: -1, usedHint: false, mySeat: 0, seats: [{ name: '挑戰者 (你)' }, { name: '殘局守關 AI' }], appearances: [ resolveSeatAppearance(0, eq, { isSelf: true, cleanView: false }), resolveSeatAppearance(1, eq, { isSelf: false, cleanView }) ], hasClock: false, startedAt: performance.now(), attempts: 1 };  switchTab('play', true); enterArenaUI(`每日殘局 · ${renderStarsText(puzzle.stars)}`);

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
    recordMyMoveDuration();
    inputLocked = true;
    const res = await submitMove(cell);
    inputLocked = false;
    if (!res.ok) showToast('落子無效或已超時');
    return;
  }

  if (session.type === 'local_passplay' || session.type === 'local_ai') {
    if (session.type === 'local_ai' && session.state.turn !== session.mySeat + 1) return;
    recordMyMoveDuration();
    const moverSeat = session.state.turn - 1;
    const moveRes = applyMove(session.state, cell);
    if (!moveRes.valid) return;
    commitLocalClockOnMove(moverSeat);
    session.state = moveRes.state;
    await BoardPool.playDeltaTransition(moveRes.delta, session.state, session.appearances);
    renderSeatPlaques();
    updateArenaStatusText();
    renderArenaControls();
    const nextIsMyTurn = session.type === 'local_passplay' || session.state.turn === session.mySeat + 1;
    if (session.state.status === 'playing' && nextIsMyTurn) {
      markMyTurnStart();
    }
    BoardPool.sync(session.state, session.appearances, { interactable: nextIsMyTurn });

    if (session.state.status !== 'playing') {
      await triggerLocalMatchSummary();
      renderArenaControls();
      return;
    }

    if (session.type === 'local_ai') {
      inputLocked = true;
      setTimeout(() => triggerLocalAiTurnIfNeeded(), 240);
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
        trackDailyPuzzle({ completed: false });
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
        const trophies = await collectAndAutoClaimNewTrophies();

        trackDailyPuzzle({ completed: true });
        if (rec.ok && rec.grantedCoins > 0) {
          trackShopAction({ action: 'earn', itemId: 'daily_puzzle', price: rec.grantedCoins });
        }

        BoardPool.sync(session.state, session.appearances, { interactable: false, showOrder: true });
        updateArenaStatusText();

        await new Promise(r => setTimeout(r, 850));
        showMatchSummaryModal({
          outcomeType: 'clear',
          headline: `${renderStarsText(session.puzzle.stars)} 殘局通關！`, subline: `【${session.puzzle.title}】${session.usedHint ? '已使用提示（不計入平均時間）' : `通關耗時 ${(clearMs / 1000).toFixed(1)} 秒`}`, scoreLine: rec.ok ? `解謎連勝：${rec.streak} 天` : '今日已完成解謎',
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
      <li><strong>基本目標</strong>：在 <strong>5×5 棋盤</strong>輪流
