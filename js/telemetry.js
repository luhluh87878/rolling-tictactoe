/**
 * 管理者觀察中心 - 統一事件埋點與數據聚合引擎 (js/telemetry.js)
 * 版本：v1.0.0
 * 職責：
 * 1. 單一事件寫入，同時衍生「個人資料（僅限已正式登入玩家）」與「全體統計（含匿名去重估計）」
 * 2. 管理員 UID 雙重驗證閘門（isAdminUser）
 * 3. 支援即時接收覆盤評分，或背景呼叫 Worker 自動計算電腦評分
 */

import { auth, db } from './firebase.js';
import {
  ref,
  get,
  set,
  push,
  update,
  runTransaction,
  onDisconnect,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';

// ⚠️ 請將此處替換為你在 Firebase Authentication 複製的 28 碼專屬管理員 UID
export const ADMIN_UID = '9iYNXC2kZhRp6NV6PrKD7I9Hdr32';

const ANON_ID_KEY = 'rtt_anon_visitor_id_v1';
const LAST_VISIT_DATE_KEY = 'rtt_last_visit_date_v1';

let sessionStartTime = Date.now();
let currentSessionId = null;
let presenceSetupDone = false;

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
    dateKey: `${yyyy}-${mm}-${dd}`,         // 例如 "2026-12-06"
    dateHourKey: `${yyyy}-${mm}-${dd}_${hh}` // 例如 "2026-12-06_20"
  };
}

function getAnonVisitorId() {
  let id = localStorage.getItem(ANON_ID_KEY);
  if (!id) {
    id = `anon_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(ANON_ID_KEY, id);
  }
  return id;
}

function getCurrentActor() {
  const user = auth?.currentUser;
  const isSignedIn = Boolean(user && !user.isAnonymous);
  return {
    isSignedIn,
    uid: isSignedIn ? user.uid : null,
    displayName: isSignedIn ? (user.displayName || '未命名玩家') : '匿名訪客',
    visitorKey: isSignedIn ? `u_${user.uid}` : getAnonVisitorId()
  };
}

/**
 * 檢查目前登入者是否為你本人（前端 UI 顯示判斷用，實際資料庫讀寫仍受 Security Rules 鎖死）
 */
export function isCurrentUserAdmin() {
  const user = auth?.currentUser;
  return Boolean(user && !user.isAnonymous && user.uid === ADMIN_UID);
}

/**
 * 向伺服器驗證管理員權限（嘗試讀取受保護節點，伺服器放行才算通過）
 */
export async function verifyAdminPermission() {
  if (!isCurrentUserAdmin()) return false;
  try {
    const probeRef = ref(db, 'admin_center/daily/_probe');
    await get(probeRef);
    return true;
  } catch (err) {
    return false;
  }
}

/* ==========================================================================
 * 二、 網站流量、在線人數與留存基準（登入與匿名訪客皆計入全體統計）
 * ========================================================================== */

export async function initTelemetrySession() {
  if (presenceSetupDone) return;
  presenceSetupDone = true;
  sessionStartTime = Date.now();

  const actor = getCurrentActor();
  const { dateKey, dateHourKey } = getTwDateParts(sessionStartTime);
  currentSessionId = `${actor.visitorKey}_${sessionStartTime.toString(36)}`;

  // 1. 即時在線狀態（關閉分頁或斷線自動清除）
  const presRef = ref(db, `admin_center/presence/${currentSessionId}`);
  await set(presRef, {
    visitorKey: actor.visitorKey,
    isSignedIn: actor.isSignedIn,
    uid: actor.uid,
    connectedAt: serverTimestamp()
  });
  onDisconnect(presRef).remove();

  // 2. 判斷是否為「首次造訪」與「今日不重複訪客」
  const lastVisitDate = localStorage.getItem(LAST_VISIT_DATE_KEY);
  const isFirstEver = !lastVisitDate;
  const isNewToday = lastVisitDate !== dateKey;
  localStorage.setItem(LAST_VISIT_DATE_KEY, dateKey);

  // 3. 累加每日全體流量指標
  const dailyRef = ref(db, `admin_center/daily/${dateKey}/traffic`);
  await runTransaction(dailyRef, (cur) => {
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
  });

  // 4. 累加每小時流量指標（訪客數與在線數）
  const hourlyRef = ref(db, `admin_center/hourly/${dateHourKey}`);
  await runTransaction(hourlyRef, (cur) => {
    const data = cur || { visitors: 0, onlinePeak: 0, gamesStarted: 0, gamesCompleted: 0 };
    data.visitors = (data.visitors || 0) + 1;
    data.onlinePeak = Math.max(data.onlinePeak || 0, 1);
    return data;
  });

  // 5. 若為已登入玩家，更新個人「首次遊玩、最近上線、活躍日期（供 D1/D7/D30 留存計算）」
  if (actor.isSignedIn) {
    const playerRef = ref(db, `admin_center/players/${actor.uid}/profile`);
    await runTransaction(playerRef, (cur) => {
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
    });
  }

  // 6. 離開頁面時結算停留時間
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushStayDuration();
    }
  });
}

function flushStayDuration() {
  const now = Date.now();
  const deltaMs = Math.min(now - sessionStartTime, 4 * 3600 * 1000); // 單次上限防掛機異常
  if (deltaMs < 2000) return;
  sessionStartTime = now;

  const actor = getCurrentActor();
  const { dateKey } = getTwDateParts(now);

  runTransaction(ref(db, `admin_center/daily/${dateKey}/traffic/totalStayMs`), (cur) => (cur || 0) + deltaMs);
  if (actor.isSignedIn) {
    runTransaction(ref(db, `admin_center/players/${actor.uid}/profile/totalPlayMs`), (cur) => (cur || 0) + deltaMs);
  }
}

/* ==========================================================================
 * 三、 對局事件與電腦評分（單一事件同時更新個人與全體統計）
 * ========================================================================== */

export function trackGameStart(modeId, aiProfile = null) {
  const actor = getCurrentActor();
  const { dateKey, dateHourKey } = getTwDateParts();

  runTransaction(ref(db, `admin_center/hourly/${dateHourKey}/gamesStarted`), (cur) => (cur || 0) + 1);
  runTransaction(ref(db, `admin_center/daily/${dateKey}/gameplay/modes/${modeId}/started`), (cur) => (cur || 0) + 1);

  if (!sessionStorage.getItem('rtt_session_game_started')) {
    sessionStorage.setItem('rtt_session_game_started', '1');
    runTransaction(ref(db, `admin_center/daily/${dateKey}/traffic/gameStartedSessions`), (cur) => (cur || 0) + 1);
  }
}

/**
 * 記錄完整對局結算
 * @param {Object} payload
 * @param {string} payload.modeId - 'classic_1v1' | 'ffa_3p' | 'custom_room' | 'ai'
 * @param {string} payload.result - 'win' | 'loss' | 'draw'
 * @param {number} payload.durationMs - 對局總耗時（毫秒）
 * @param {number} payload.totalPlies - 總回合數
 * @param {number[]} payload.moveDurationsMs - 該玩家每一步的思考耗時陣列（毫秒）
 * @param {string|null} payload.aiProfile - 若對戰電腦，傳入 'lv1'~'lv6'
 * @param {number|null} payload.aiAccuracy - 若已有電腦評分（0~100），可直接傳入；若為 null 可後續補算
 */
export async function trackGameComplete(payload) {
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
  const now = Date.now();
  const { dateKey, dateHourKey } = getTwDateParts(now);

  const validMoves = moveDurationsMs.filter((ms) => typeof ms === 'number' && ms > 0 && ms < 120000);
  const sumMoveMs = validMoves.reduce((a, b) => a + b, 0);
  const moveCount = validMoves.length;

  // 1. 更新每小時完成對局數
  await runTransaction(ref(db, `admin_center/hourly/${dateHourKey}/gamesCompleted`), (cur) => (cur || 0) + 1);

  // 2. 更新每日全體遊戲分析（模式使用率、AI 難度勝率、平均對局時間）
  const dailyGameRef = ref(db, `admin_center/daily/${dateKey}/gameplay`);
  await runTransaction(dailyGameRef, (cur) => {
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
  });

  // 3. 若為已登入玩家，更新個人戰績明細（含電腦評分累加）
  if (actor.isSignedIn) {
    const statsRef = ref(db, `admin_center/players/${actor.uid}/stats`);
    await runTransaction(statsRef, (cur) => {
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

      // 依雙人 / 三人分開累計勝率與場次
      s.byMode = s.byMode || {};
      const mStat = s.byMode[modeId] || { games: 0, wins: 0, losses: 0, draws: 0 };
      mStat.games += 1;
      if (result === 'win') mStat.wins += 1;
      else if (result === 'loss') mStat.losses += 1;
      else mStat.draws += 1;
      s.byMode[modeId] = mStat;

      // 若本次結算已帶入電腦評分，直接累計
      if (typeof aiAccuracy === 'number' && aiAccuracy >= 0) {
        s.aiScoreSum = (s.aiScoreSum || 0) + aiAccuracy;
        s.aiScoreCount = (s.aiScoreCount || 0) + 1;
        s.aiMaxScore = Math.max(s.aiMaxScore || 0, aiAccuracy);
      }

      return s;
    });
  }
}

/**
 * 取得／寫入電腦評分（雙模式支援）：
 * 模式 A：玩家手動開啟覆盤時，直接把報告的 accuracy 傳入存檔
 * 模式 B：傳入 worker 實例與棋譜 { modeId, h, targetPlayer }，在背景靜默算出電腦評分並寫入
 */
export async function recordOrComputeAiScore({ accuracy = null, worker = null, gameData = null }) {
  const actor = getCurrentActor();
  if (!actor.isSignedIn) return null; // 匿名訪客不建立個人資料

  let finalScore = accuracy;

  // 若未傳入現成分數，則透過背景 Worker 呼叫 ANALYZE_GAME 計算電腦評分
  if (finalScore === null && worker && gameData) {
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

  // 寫入該玩家的平均評分與最高評分
  const statsRef = ref(db, `admin_center/players/${actor.uid}/stats`);
  await runTransaction(statsRef, (cur) => {
    const s = cur || { aiScoreSum: 0, aiScoreCount: 0, aiMaxScore: 0 };
    s.aiScoreSum = (s.aiScoreSum || 0) + finalScore;
    s.aiScoreCount = (s.aiScoreCount || 0) + 1;
    s.aiMaxScore = Math.max(s.aiMaxScore || 0, finalScore);
    return s;
  });

  return finalScore;
}

/* ==========================================================================
 * 四、 段位移動、商店經濟、每日解謎與系統異常埋點
 * ========================================================================== */

export async function trackRankTransition({ modeId, oldTier, newTier, newScore, peakTier }) {
  const actor = getCurrentActor();
  if (!actor.isSignedIn) return;
  const { dateKey } = getTwDateParts();

  // 更新個人目前段位與歷史最高段位
  await update(ref(db, `admin_center/players/${actor.uid}/rank/${modeId}`), {
    currentTier: newTier,
    currentScore: newScore,
    peakTier: peakTier || newTier,
    updatedAt: Date.now()
  });

  // 若段位發生晉升或下降，記錄段位移動流向
  if (oldTier && newTier && oldTier !== newTier) {
    const flowKey = `${oldTier}_to_${newTier}`;
    await runTransaction(ref(db, `admin_center/daily/${dateKey}/rankFlow/${modeId}/${flowKey}`), (cur) => (cur || 0) + 1);
  }
}

export async function trackShopAction({ action, itemId, category, price = 0, reason = '' }) {
  const actor = getCurrentActor();
  const { dateKey } = getTwDateParts();

  if (action === 'preview') {
    await runTransaction(ref(db, `admin_center/daily/${dateKey}/shop/items/${itemId}/previews`), (cur) => (cur || 0) + 1);
    return;
  }

  if (action === 'purchase') {
    await runTransaction(ref(db, `admin_center/daily/${dateKey}/shop/items/${itemId}/purchases`), (cur) => (cur || 0) + 1);
    await runTransaction(ref(db, `admin_center/daily/${dateKey}/shop/totalSpend`), (cur) => (cur || 0) + price);

    if (actor.isSignedIn) {
      await runTransaction(ref(db, `admin_center/players/${actor.uid}/economy`), (cur) => {
        const e = cur || { totalEarned: 0, totalSpent: 0, purchasedItems: {} };
        e.totalSpent = (e.totalSpent || 0) + price;
        e.purchasedItems = e.purchasedItems || {};
        e.purchasedItems[itemId] = (e.purchasedItems[itemId] || 0) + 1;
        return e;
      });
    }
  } else if (action === 'earn') {
    await runTransaction(ref(db, `admin_center/daily/${dateKey}/shop/totalEarned`), (cur) => (cur || 0) + price);
    if (actor.isSignedIn) {
      await runTransaction(ref(db, `admin_center/players/${actor.uid}/economy/totalEarned`), (cur) => (cur || 0) + price);
    }
  }
}

export async function trackDailyPuzzle({ completed }) {
  const actor = getCurrentActor();
  const { dateKey } = getTwDateParts();

  await runTransaction(ref(db, `admin_center/daily/${dateKey}/puzzle`), (cur) => {
    const p = cur || { attempts: 0, completions: 0 };
    p.attempts = (p.attempts || 0) + 1;
    if (completed) p.completions = (p.completions || 0) + 1;
    return p;
  });

  if (actor.isSignedIn) {
    await runTransaction(ref(db, `admin_center/players/${actor.uid}/puzzle`), (cur) => {
      const p = cur || { attempts: 0, completions: 0 };
      p.attempts = (p.attempts || 0) + 1;
      if (completed) p.completions = (p.completions || 0) + 1;
      return p;
    });
  }
}

export async function trackSystemAnomaly({ category, detail = '', modeId = '' }) {
  // category: 'disconnect' | 'reconnect_success' | 'reconnect_fail' | 'cloud_sync_fail'
  const actor = getCurrentActor();
  const now = Date.now();
  const { dateKey } = getTwDateParts(now);

  await runTransaction(ref(db, `admin_center/daily/${dateKey}/system/${category}`), (cur) => (cur || 0) + 1);

  // 寫入原始異常事件供第 07 頁「系統紀錄」檢視
  const evRef = push(ref(db, 'admin_center/events'));
  await set(evRef, {
    type: `sys_${category}`,
    ts: now,
    uid: actor.uid || 'anon',
    modeId,
    detail: String(detail).slice(0, 300)
  });
}
