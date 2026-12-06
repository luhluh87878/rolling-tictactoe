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
    dateKey: `${yyyy}-${mm}-${dd}`,
    dateHourKey: `${yyyy}-${mm}-${dd}_${hh}`
  };
}

function getAnonVisitorId() {
  try {
    let id = localStorage.getItem(ANON_ID_KEY);
    if (!id) {
      id = `anon_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(ANON_ID_KEY, id);
    }
    return id;
  } catch (_) {
    return `anon_mem_${Math.random().toString(36).slice(2, 10)}`;
  }
}

function getCurrentActor() {
  const user = fbRef?.auth?.currentUser;
  const isSignedIn = Boolean(user && !user.isAnonymous);
  return {
    isSignedIn,
    uid: isSignedIn ? user.uid : null,
    displayName: isSignedIn ? (user.displayName || '旅人') : '匿名訪客',
    visitorKey: isSignedIn ? `u_${user.uid}` : getAnonVisitorId()
  };
}

export function isCurrentUserAdmin() {
  const user = fbRef?.auth?.currentUser;
  return Boolean(user && !user.isAnonymous && user.uid === ADMIN_UID);
}

/**
 * 向伺服器驗證管理員權限（嘗試讀取受保護節點，伺服器放行才算通過）
 */
export async function verifyAdminPermission() {
  if (!fbRef?.db || !isCurrentUserAdmin()) return false;
  try {
    await fbRef.db.ref('admin_center/daily/_probe').once('value');
    return true;
  } catch (_) {
    return false;
  }
}

/* ==========================================================================
 * 二、 網站流量、在線人數與留存基準（登入與匿名訪客皆計入全體統計）
 * ========================================================================== */

export async function initTelemetrySession() {
  if (!fbRef?.db || presenceSetupDone) return;
  presenceSetupDone = true;
  sessionStartTime = Date.now();

  const actor = getCurrentActor();
  const { dateKey, dateHourKey } = getTwDateParts(sessionStartTime);
  currentSessionId = `${actor.visitorKey}_${sessionStartTime.toString(36)}`;

  try {
    const presRef = fbRef.db.ref(`admin_center/presence/${currentSessionId}`);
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

  fbRef.db.ref(`admin_center/daily/${dateKey}/traffic`).transaction((cur) => {
    const data = cur || {
      uniqueVisitors: 0,
      signedInVisitors: 0,
      anonVisitors: 0,
      sessions: 0,
      newVisitors: 0,
      returningVisitors: 0,
      totalStayMs: 0,
      gameStartedSessions: 0
    };
    data.sessions = (data.sessions || 0) + 1;
    if (isNewToday) {
      data.uniqueVisitors = (data.uniqueVisitors || 0) + 1;
      if (actor.isSignedIn) data.signedInVisitors = (data.signedInVisitors || 0) + 1;
      else data.anonVisitors = (data.anonVisitors || 0) + 1;

      if (isFirstEver) data.newVisitors = (data.newVisitors || 0) + 1;
      else data.returningVisitors = (data.returningVisitors || 0) + 1;
    }
    return data;
  }).catch(() => {});

  fbRef.db.ref(`admin_center/hourly/${dateHourKey}`).transaction((cur) => {
    const data = cur || { visitors: 0, onlinePeak: 0, gamesStarted: 0, gamesCompleted: 0 };
    data.visitors = (data.visitors || 0) + 1;
    data.onlinePeak = Math.max(data.onlinePeak || 0, 1);
    return data;
  }).catch(() => {});

  if (actor.isSignedIn) {
    fbRef.db.ref(`admin_center/players/${actor.uid}/profile`).transaction((cur) => {
      const p = cur || {
        uid: actor.uid,
        nickname: actor.displayName,
        firstSeenTs: sessionStartTime,
        firstSeenDate: dateKey,
        lastSeenTs: sessionStartTime,
        totalPlayMs: 0,
        activeDays: {}
      };
      p.nickname = actor.displayName;
      p.lastSeenTs = sessionStartTime;
      if (!p.firstSeenTs) p.firstSeenTs = sessionStartTime;
      if (!p.firstSeenDate) p.firstSeenDate = dateKey;
      p.activeDays = p.activeDays || {};
      p.activeDays[dateKey] = (p.activeDays[dateKey] || 0) + 1;
      return p;
    }).catch(() => {});
  }

  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushStayDuration();
    }
  });
}

function flushStayDuration() {
  if (!fbRef?.db) return;
  const now = Date.now();
  const deltaMs = Math.min(now - sessionStartTime, 4 * 3600 * 1000);
  if (deltaMs < 2000) return;
  sessionStartTime = now;

  const actor = getCurrentActor();
  const { dateKey } = getTwDateParts(now);

  fbRef.db.ref(`admin_center/daily/${dateKey}/traffic/totalStayMs`).transaction((cur) => (cur || 0) + deltaMs).catch(() => {});
  if (actor.isSignedIn) {
    fbRef.db.ref(`admin_center/players/${actor.uid}/profile/totalPlayMs`).transaction((cur) => (cur || 0) + deltaMs).catch(() => {});
  }
}

/**
 * 同步已登入玩家的最新暱稱、金幣、段位、造型收藏與任務進度（僅限已正式登入玩家）
 */
export function syncPlayerSnapshot(user) {
  if (!fbRef?.db || !user) return;
  const actor = getCurrentActor();
  if (!actor.isSignedIn) return;

  const r1Score = user.ratings?.classic_1v1?.score ?? 1000;
  const r3Score = user.ratings?.ffa_3p?.score ?? 1000;
  const t1 = getTierByScore(r1Score)?.name || '青銅';
  const t3 = getTierByScore(r3Score)?.name || '青銅';

  const equipped = user.profile?.equipped || {};
  const owned = user.inventory || user.ownedCosmetics || {};
  const completedTasksCount = user.achievements
    ? Object.values(user.achievements).filter((a) => a && a.claimed).length
    : 0;

  fbRef.db.ref(`admin_center/players/${actor.uid}`).transaction((cur) => {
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

  fbRef.db.ref(`admin_center/hourly/${dateHourKey}/gamesStarted`).transaction((cur) => (cur || 0) + 1).catch(() => {});
  fbRef.db.ref(`admin_center/daily/${dateKey}/gameplay/modes/${modeId}/started`).transaction((cur) => (cur || 0) + 1).catch(() => {});

  try {
    if (!sessionStorage.getItem('rtt_session_game_started')) {
      sessionStorage.setItem('rtt_session_game_started', '1');
      fbRef.db.ref(`admin_center/daily/${dateKey}/traffic/gameStartedSessions`).transaction((cur) => (cur || 0) + 1).catch(() => {});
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

  fbRef.db.ref(`admin_center/hourly/${dateHourKey}/gamesCompleted`).transaction((cur) => (cur || 0) + 1).catch(() => {});

  fbRef.db.ref(`admin_center/daily/${dateKey}/gameplay`).transaction((cur) => {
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
    fbRef.db.ref(`admin_center/players/${actor.uid}/stats`).transaction((cur) => {
      const s = cur || {
        totalGames: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        totalDurationMs: 0,
        totalPlies: 0,
        totalMoveMs: 0,
        totalMoveCount: 0,
        currentStreak: 0,
        maxStreak: 0,
        aiScoreSum: 0,
        aiScoreCount: 0,
        aiMaxScore: 0,
        byMode: {}
      };

      s.totalGames += 1;
      s.totalDurationMs += durationMs;
      s.totalPlies += totalPlies;
      s.totalMoveMs += sumMoveMs;
      s.totalMoveCount += moveCount;

      if (result === 'win') {
        s.wins += 1;
        s.currentStreak = (s.currentStreak || 0) + 1;
        s.maxStreak = Math.max(s.maxStreak || 0, s.currentStreak);
      } else if (result === 'loss') {
        s.losses += 1;
        s.currentStreak = 0;
      } else {
        s.draws += 1;
      }

      s.byMode = s.byMode || {};
      const mStat = s.byMode[modeId] || { games: 0, wins: 0, losses: 0, draws: 0 };
      mStat.games += 1;
      if (result === 'win') mStat.wins += 1;
      else if (result === 'loss') mStat.losses += 1;
      else mStat.draws += 1;
      s.byMode[modeId] = mStat;

      if (typeof aiAccuracy === 'number' && aiAccuracy >= 0) {
        s.aiScoreSum = (s.aiScoreSum || 0) + aiAccuracy;
        s.aiScoreCount = (s.aiScoreCount || 0) + 1;
        s.aiMaxScore = Math.max(s.aiMaxScore || 0, aiAccuracy);
      }

      return s;
    }).catch(() => {});
  }
}

/**
 * 取得／寫入電腦評分（雙模式支援 + 同局去重保護）：
 * 模式 A：玩家手動開啟覆盤時，直接把報告的 accuracy 傳入存檔
 * 模式 B：傳入 worker 實例與棋譜 { modeId, h, targetPlayer }，在背景靜默算出電腦評分並寫入
 */
export async function recordOrComputeAiScore({ accuracy = null, worker = null, gameData = null, dedupeKey = '' }) {
  if (!fbRef?.db) return null;
  const actor = getCurrentActor();
  if (!actor.isSignedIn) return null;

  const key = dedupeKey || (gameData?.h ? `${gameData.modeId}_${gameData.targetPlayer}_${gameData.h}` : '');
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

  fbRef.db.ref(`admin_center/players/${actor.uid}/stats`).transaction((cur) => {
    const s = cur || { aiScoreSum: 0, aiScoreCount: 0, aiMaxScore: 0 };
    s.aiScoreSum = (s.aiScoreSum || 0) + finalScore;
    s.aiScoreCount = (s.aiScoreCount || 0) + 1;
    s.aiMaxScore = Math.max(s.aiMaxScore || 0, finalScore);
    return s;
  }).catch(() => {});

  return finalScore;
}

/* ==========================================================================
 * 四、 段位移動、商店經濟、每日解謎與系統異常埋點
 * ========================================================================== */

export function trackRankTransition({ modeId, oldTier, newTier, newScore }) {
  if (!fbRef?.db) return;
  const actor = getCurrentActor();
  if (!actor.isSignedIn) return;
  const { dateKey } = getTwDateParts();

  fbRef.db.ref(`admin_center/players/${actor.uid}/rank/${modeId}`).transaction((cur) => {
    const r = cur || {};
    const prevPeakScore = r.peakScore || 0;
    return {
      currentTier: newTier,
      currentScore: newScore,
      peakTier: prevPeakScore > newScore ? r.peakTier : newTier,
      peakScore: Math.max(prevPeakScore, newScore),
      updatedAt: Date.now()
    };
  }).catch(() => {});

  if (oldTier && newTier && oldTier !== newTier) {
    const flowKey = `${oldTier}_to_${newTier}`;
    fbRef.db.ref(`admin_center/daily/${dateKey}/rankFlow/${modeId}/${flowKey}`).transaction((cur) => (cur || 0) + 1).catch(() => {});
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
    fbRef.db.ref(`admin_center/daily/${dateKey}/shop/totalSpend`).transaction((cur) => (cur || 0) + price).catch(() => {});

    if (actor.isSignedIn) {
      fbRef.db.ref(`admin_center/players/${actor.uid}/economy`).transaction((cur) => {
        const e = cur || { totalEarned: 0, totalSpent: 0, purchasedItems: {} };
        e.totalSpent = (e.totalSpent || 0) + price;
        e.purchasedItems = e.purchasedItems || {};
        e.purchasedItems[itemId] = (e.purchasedItems[itemId] || 0) + 1;
        return e;
      }).catch(() => {});
    }
  } else if (action === 'earn' && price > 0) {
    fbRef.db.ref(`admin_center/daily/${dateKey}/shop/totalEarned`).transaction((cur) => (cur || 0) + price).catch(() => {});
    if (actor.isSignedIn) {
      fbRef.db.ref(`admin_center/players/${actor.uid}/economy/totalEarned`).transaction((cur) => (cur || 0) + price).catch(() => {});
    }
  }
}

export function trackDailyPuzzle({ completed }) {
  if (!fbRef?.db) return;
  const actor = getCurrentActor();
  const { dateKey } = getTwDateParts();

  fbRef.db.ref(`admin_center/daily/${dateKey}/puzzle`).transaction((cur) => {
    const p = cur || { attempts: 0, completions: 0 };
    p.attempts = (p.attempts || 0) + 1;
    if (completed) p.completions = (p.completions || 0) + 1;
    return p;
  }).catch(() => {});

  if (actor.isSignedIn) {
    fbRef.db.ref(`admin_center/players/${actor.uid}/puzzle`).transaction((cur) => {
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
    type: `sys_${category}`,
    ts: now,
    uid: actor.uid || 'anon',
    modeId,
    detail: String(detail).slice(0, 300)
  }).catch(() => {});
}
