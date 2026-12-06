/**
 * 管理者觀察中心 - 統一事件埋點與數據聚合引擎 (js/telemetry.js)
 * 版本：v1.2.0 (Firebase Compat SDK 適配版)
 * 職責：
 * 1. 透過 initTelemetry(fb) 接收 app.js 的 Firebase 實例，避免重複載入 SDK
 * 2. 單一事件寫入，同時衍生「個人資料（僅限已正式登入玩家）」與「全體統計（含匿名去重估計）」
 * 3. 自動同步遊戲內真實暱稱，並支援即時接收覆盤評分或背景呼叫 Worker 自動計算電腦評分
 */

export const ADMIN_UID = '9iYNXC2kZhRp6NV6PrKD7I9Hdr32';

const ANON_ID_KEY = 'rtt_anon_visitor_id_v1';
const LAST_VISIT_DATE_KEY = 'rtt_last_visit_date_v1';

let fbRef = null;
let sessionStartTime = Date.now();
let currentSessionId = null;
let lastTrackedUid = null;
let visibilityBound = false;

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
 * 二、 初始化與流量、在線人數、留存基準追蹤
 * ========================================================================== */

export function initTelemetry(fb) {
  if (!fb || !fb.db || !fb.auth) return;
  fbRef = fb;

  fb.auth.onAuthStateChanged((user) => {
    if (!user) return;
    const actorKey = user.isAnonymous ? 'anon' : user.uid;
    if (lastTrackedUid === actorKey) return;
    lastTrackedUid = actorKey;
    startOrRefreshSession().catch(() => {});
  });

  if (!visibilityBound && typeof document !== 'undefined') {
    visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushStayDuration();
      }
    });
  }
}

async function startOrRefreshSession() {
  if (!fbRef?.db) return;
  const db = fbRef.db;
  const actor = getCurrentActor();
  sessionStartTime = Date.now();
  const { dateKey, dateHourKey } = getTwDateParts(sessionStartTime);

  // 若先前有舊的匿名在線節點，先清除再建立新工作階段
  if (currentSessionId) {
    db.ref(`admin_center/presence/${currentSessionId}`).remove().catch(() => {});
  }
  currentSessionId = `${actor.visitorKey}_${sessionStartTime.toString(36)}`;

  // 1. 即時在線狀態（關閉分頁或斷線自動清除）
  const presRef = db.ref(`admin_center/presence/${currentSessionId}`);
  await presRef.set({
    visitorKey: actor.visitorKey,
    isSignedIn: actor.isSignedIn,
    uid: actor.uid,
    connectedAt: fbRef.ServerValue?.TIMESTAMP || Date.now()
  });
  presRef.onDisconnect().remove();

  // 2. 判斷是否為「首次造訪」與「今日不重複訪客」
  let isFirstEver = false;
  let isNewToday = true;
  try {
    const lastVisitDate = localStorage.getItem(LAST_VISIT_DATE_KEY);
    isFirstEver = !lastVisitDate;
    isNewToday = lastVisitDate !== dateKey;
    localStorage.setItem(LAST_VISIT_DATE_KEY, dateKey);
  } catch (_) {}

  // 3. 累加每日全體流量指標
  await db.ref(`admin_center/daily/${dateKey}/traffic`).transaction((cur) => {
    const data = (cur && typeof cur === 'object') ? cur : {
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
  });

  // 4. 累加每小時流量指標
  await db.ref(`admin_center/hourly/${dateHourKey}`).transaction((cur) => {
    const data = (cur && typeof cur === 'object') ? cur : {
      visitors: 0,
      onlinePeak: 0,
      gamesStarted: 0,
      gamesCompleted: 0
    };
    data.visitors = (data.visitors || 0) + 1;
    data.onlinePeak = Math.max(data.onlinePeak || 0, 1);
    return data;
  });

  // 5. 若為已登入玩家，優先讀取遊戲內真實暱稱並更新個人檔案
  if (actor.isSignedIn) {
    let resolvedName = actor.displayName;
    try {
      const nameSnap = await db.ref(`users/${actor.uid}/profile/name`).once('value');
      if (nameSnap.exists() && nameSnap.val()) {
        resolvedName = String(nameSnap.val());
      }
    } catch (_) {}

    await db.ref(`admin_center/players/${actor.uid}/profile`).transaction((cur) => {
      const p = (cur && typeof cur === 'object') ? cur : {
        uid: actor.uid,
        nickname: resolvedName,
        firstSeenTs: sessionStartTime,
        firstSeenDate: dateKey,
        lastSeenTs: sessionStartTime,
        totalPlayMs: 0,
        activeDays: {}
      };
      if (resolvedName && resolvedName !== '旅人') {
        p.nickname = resolvedName;
      } else if (!p.nickname) {
        p.nickname = resolvedName || '旅人';
      }
      p.lastSeenTs = sessionStartTime;
      if (!p.firstSeenTs) p.firstSeenTs = sessionStartTime;
      if (!p.firstSeenDate) p.firstSeenDate = dateKey;
      p.activeDays = p.activeDays || {};
      p.activeDays[dateKey] = (p.activeDays[dateKey] || 0) + 1;
      return p;
    });
  }
}

function flushStayDuration() {
  if (!fbRef?.db) return;
  const now = Date.now();
  const deltaMs = Math.min(now - sessionStartTime, 4 * 3600 * 1000);
  if (deltaMs < 2000) return;
  sessionStartTime = now;

  const actor = getCurrentActor();
  const { dateKey } = getTwDateParts(now);

  fbRef.db.ref(`admin_center/daily/${dateKey}/traffic/totalStayMs`)
    .transaction((cur) => (cur || 0) + deltaMs).catch(() => {});

  if (actor.isSignedIn) {
    fbRef.db.ref(`admin_center/players/${actor.uid}/profile/totalPlayMs`)
      .transaction((cur) => (cur || 0) + deltaMs).catch(() => {});
  }
}

/* ==========================================================================
 * 三、 對局事件與電腦評分（單一事件同時更新個人與全體統計）
 * ========================================================================== */

export function trackGameStart(modeId) {
  if (!fbRef?.db) return;
  const { dateKey, dateHourKey } = getTwDateParts();

  fbRef.db.ref(`admin_center/hourly/${dateHourKey}/gamesStarted`)
    .transaction((cur) => (cur || 0) + 1).catch(() => {});
  fbRef.db.ref(`admin_center/daily/${dateKey}/gameplay/modes/${modeId}/started`)
    .transaction((cur) => (cur || 0) + 1).catch(() => {});

  try {
    if (!sessionStorage.getItem('rtt_session_game_started')) {
      sessionStorage.setItem('rtt_session_game_started', '1');
      fbRef.db.ref(`admin_center/daily/${dateKey}/traffic/gameStartedSessions`)
        .transaction((cur) => (cur || 0) + 1).catch(() => {});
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

  const db = fbRef.db;
  const actor = getCurrentActor();
  const { dateKey, dateHourKey } = getTwDateParts();

  const validMoves = moveDurationsMs.filter((ms) => typeof ms === 'number' && ms > 0 && ms < 120000);
  const sumMoveMs = validMoves.reduce((a, b) => a + b, 0);
  const moveCount = validMoves.length;

  // 1. 更新每小時完成對局數
  await db.ref(`admin_center/hourly/${dateHourKey}/gamesCompleted`)
    .transaction((cur) => (cur || 0) + 1).catch(() => {});

  // 2. 更新每日全體遊戲分析
  await db.ref(`admin_center/daily/${dateKey}/gameplay`).transaction((cur) => {
    const g = (cur && typeof cur === 'object') ? cur : { modes: {}, ai: {} };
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

  // 3. 若為已登入玩家，更新個人戰績明細
  if (actor.isSignedIn) {
    await db.ref(`admin_center/players/${actor.uid}/stats`).transaction((cur) => {
      const s = (cur && typeof cur === 'object') ? cur : {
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
 * 取得／寫入電腦評分（支援直接傳入覆盤分數，或背景呼叫 Worker 自動分析棋譜）
 */
export async function recordOrComputeAiScore({ accuracy = null, worker = null, gameData = null }) {
  if (!fbRef?.db) return null;
  const actor = getCurrentActor();
  if (!actor.isSignedIn) return null;

  let finalScore = accuracy;

  if (finalScore === null && worker && gameData?.h) {
    finalScore = await new Promise((resolve) => {
      const reqId = `tele_eval_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const timer = setTimeout(() => {
        worker.removeEventListener('message', onMsg);
        resolve(null);
      }, 15000);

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

  await fbRef.db.ref(`admin_center/players/${actor.uid}/stats`).transaction((cur) => {
    const s = (cur && typeof cur === 'object') ? cur : { aiScoreSum: 0, aiScoreCount: 0, aiMaxScore: 0 };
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

export async function trackRankTransition({ modeId, oldTier, newTier, newScore, peakTier }) {
  if (!fbRef?.db) return;
  const actor = getCurrentActor();
  if (!actor.isSignedIn) return;
  const { dateKey } = getTwDateParts();

  await fbRef.db.ref(`admin_center/players/${actor.uid}/rank/${modeId}`).update({
    currentTier: newTier,
    currentScore: newScore,
    peakTier: peakTier || newTier,
    updatedAt: Date.now()
  }).catch(() => {});

  if (oldTier && newTier && oldTier !== newTier) {
    const flowKey = `${oldTier}_to_${newTier}`;
    await fbRef.db.ref(`admin_center/daily/${dateKey}/rankFlow/${modeId}/${flowKey}`)
      .transaction((cur) => (cur || 0) + 1).catch(() => {});
  }
}

export async function trackShopAction({ action, itemId, price = 0 }) {
  if (!fbRef?.db) return;
  const db = fbRef.db;
  const actor = getCurrentActor();
  const { dateKey } = getTwDateParts();

  if (action === 'preview') {
    await db.ref(`admin_center/daily/${dateKey}/shop/items/${itemId}/previews`)
      .transaction((cur) => (cur || 0) + 1).catch(() => {});
    return;
  }

  if (action === 'purchase') {
    await db.ref(`admin_center/daily/${dateKey}/shop/items/${itemId}/purchases`)
      .transaction((cur) => (cur || 0) + 1).catch(() => {});
    await db.ref(`admin_center/daily/${dateKey}/shop/totalSpend`)
      .transaction((cur) => (cur || 0) + price).catch(() => {});

    if (actor.isSignedIn) {
      await db.ref(`admin_center/players/${actor.uid}/economy`).transaction((cur) => {
        const e = (cur && typeof cur === 'object') ? cur : { totalEarned: 0, totalSpent: 0, purchasedItems: {} };
        e.totalSpent = (e.totalSpent || 0) + price;
        e.purchasedItems = e.purchasedItems || {};
        e.purchasedItems[itemId] = (e.purchasedItems[itemId] || 0) + 1;
        return e;
      }).catch(() => {});
    }
  } else if (action === 'earn') {
    await db.ref(`admin_center/daily/${dateKey}/shop/totalEarned`)
      .transaction((cur) => (cur || 0) + price).catch(() => {});
    if (actor.isSignedIn) {
      await db.ref(`admin_center/players/${actor.uid}/economy/totalEarned`)
        .transaction((cur) => (cur || 0) + price).catch(() => {});
    }
  }
}

export async function trackDailyPuzzle({ completed }) {
  if (!fbRef?.db) return;
  const db = fbRef.db;
  const actor = getCurrentActor();
  const { dateKey } = getTwDateParts();

  await db.ref(`admin_center/daily/${dateKey}/puzzle`).transaction((cur) => {
    const p = (cur && typeof cur === 'object') ? cur : { attempts: 0, completions: 0 };
    p.attempts = (p.attempts || 0) + 1;
    if (completed) p.completions = (p.completions || 0) + 1;
    return p;
  }).catch(() => {});

  if (actor.isSignedIn) {
    await db.ref(`admin_center/players/${actor.uid}/puzzle`).transaction((cur) => {
      const p = (cur && typeof cur === 'object') ? cur : { attempts: 0, completions: 0 };
      p.attempts = (p.attempts || 0) + 1;
      if (completed) p.completions = (p.completions || 0) + 1;
      return p;
    }).catch(() => {});
  }
}

export async function trackSystemAnomaly({ category, detail = '', modeId = '' }) {
  if (!fbRef?.db) return;
  const db = fbRef.db;
  const actor = getCurrentActor();
  const now = Date.now();
  const { dateKey } = getTwDateParts(now);

  await db.ref(`admin_center/daily/${dateKey}/system/${category}`)
    .transaction((cur) => (cur || 0) + 1).catch(() => {});

  const evRef = db.ref('admin_center/events').push();
  await evRef.set({
    type: `sys_${category}`,
    ts: now,
    uid: actor.uid || 'anon',
    modeId,
    detail: String(detail).slice(0, 300)
  }).catch(() => {});
}

export function syncTelemetryNickname(nickname) {
  if (!fbRef?.db) return;
  const actor = getCurrentActor();
  const clean = String(nickname || '').trim();
  if (!actor.isSignedIn || !clean || clean === '旅人') return;
  fbRef.db.ref(`admin_center/players/${actor.uid}/profile/nickname`).set(clean).catch(() => {});
}
export async function trackMatchmaking({ matched = true, waitMs = 0 }) {
  if (!fbRef?.db) return;
  const { dateKey } = getTwDateParts();
  await fbRef.db.ref(`admin_center/daily/${dateKey}/matchmaking`).transaction((cur) => {
    const m = (cur && typeof cur === 'object') ? cur : { requests: 0, matched: 0, totalWaitMs: 0 };
    m.requests = (m.requests || 0) + 1;
    if (matched) m.matched = (m.matched || 0) + 1;
    m.totalWaitMs = (m.totalWaitMs || 0) + Math.min(waitMs, 300000);
    return m;
  }).catch(() => {});
}

