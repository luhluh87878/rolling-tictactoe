/**
 * 部件四：帳號驗證、天梯結算與成就經濟 (js/account.js)
 * 版本：v3.6.5（支援單機 AI 練習純存歷史棋譜供雙向覆盤，不影響排位、戰績與平均評分）
 */

import {
  CONFIG,
  computeDailyPuzzleSortScore,
  computeWealthSortScore,
  getTaiwanDateKey
} from './config.js';
import {
  replayHistory,
  hasImmediateThreat
} from './engine.js';
import {
  COSMETIC_REGISTRY
} from './cosmetics.js';

let fbAuth = null;
let fbDb = null;
let GoogleProviderClass = null;

let currentUid = null;
let userRef = null;
let userData = null;

const listeners = new Set();
const toastQueue = [];
let lastCoinGrantLocalMs = 0;

function reportIntegrityAnomaly(reason, detail = '') {
  if (!fbDb || !currentUid || currentUid === 'local_offline_guest') return;
  try {
    fbDb.ref('admin_center/events').push({
      type: 'integrity_alert',
      uid: currentUid,
      detail: `[${reason}] ${String(detail || '').slice(0, 260)}`,
      ts: Date.now()
    }).catch(() => {});
  } catch (_) {}
}

/* 只承認目前 60 款商店正式商品，排除免費預設與舊版殘留鍵值 */
const VALID_SHOP_ITEM_IDS = new Set(
  COSMETIC_REGISTRY.filter(item => item.unlockType === 'shop').map(item => item.id)
);

export function sanitizeInventoryObject(rawInventory) {
  const clean = {};
  if (!rawInventory || typeof rawInventory !== 'object') return clean;
  for (const [k, v] of Object.entries(rawInventory)) {
    if (v === true && VALID_SHOP_ITEM_IDS.has(k)) {
      clean[k] = true;
    }
  }
  return clean;
}

export function countValidOwnedCosmetics(rawInventory) {
  return Object.keys(sanitizeInventoryObject(rawInventory)).length;
}

function hasDirtyInventoryKeys(rawInventory) {
  if (!rawInventory || typeof rawInventory !== 'object') return false;
  for (const [k, v] of Object.entries(rawInventory)) {
    if (v !== true || !VALID_SHOP_ITEM_IDS.has(k)) return true;
  }
  return false;
}

/* ==========================================================================
 * 一、 本地響應式快取 (AccountStore) 與基礎存取
 * ========================================================================== */

function notifyStore(changedKeys = ['*']) {
  for (const fn of listeners) {
    try {
      fn(userData, changedKeys);
    } catch (e) {
      console.error('[AccountStore] listener error:', e);
    }
  }
}

export function subscribeAccount(listener) {
  listeners.add(listener);
  if (userData) listener(userData, ['*']);
  return () => listeners.delete(listener);
}

export function getCurrentUid() {
  return currentUid;
}

export function getCurrentUser() {
  return userData;
}

export function isUserGoogleBound(user = userData) {
  if (!user || !currentUid || currentUid === 'local_offline_guest') return false;
  if (fbAuth?.currentUser) {
    return !fbAuth.currentUser.isAnonymous;
  }
  return user.profile?.isAnon === false;
}

export function popToastQueue() {
  return toastQueue.splice(0, toastQueue.length);
}

export function getLoadoutSnapshot() {
  const eq = userData?.profile?.equipped || CONFIG.COSMETIC_SLOTS.defaults;
  const snap = {};
  for (const slot of CONFIG.COSMETIC_SLOTS.entitySynced) {
    snap[slot] = eq[slot] || CONFIG.COSMETIC_SLOTS.defaults[slot];
  }
  return snap;
}

export function createDefaultUserNode(uid, isAnon = true) {
  const suffix = (uid || '0000').slice(-4).toUpperCase();
  const initScore = CONFIG.RATING.initialScore;
  const defaultRating = () => ({
    score: initScore,
    games: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    shield: 0,
    streak: 0,
    maxStreak: 0
  });

  return {
    profile: {
      name: `旅人#${suffix}`,
      isAnon,
      createdAt: Date.now(),
      equipped: { ...CONFIG.COSMETIC_SLOTS.defaults }
    },
    ratings: {
      r_1v1: defaultRating(),
      r_3p: defaultRating()
    },
    stats: {
      firstWins: 0,
      firstGames: 0,
      secondWins: 0,
      secondGames: 0,
      dailyPuzzle: {
        currentStreak: 0,
        maxStreak: 0,
        totalSolved: 0,
        totalClearTimeMs: 0,
        avgClearTimeMs: 0,
        lastSolvedDate: ''
      }
    },
    penalty: {
      abortCount: 0,
      cooldownUntil: 0,
      lastAbortAt: 0
    },
    wallet: {
      coins: CONFIG.ECONOMY.initialCoins,
      totalEarned: CONFIG.ECONOMY.initialCoins,
      inventory: {},
      customCoinDay: { date: '', earned: 0 }
    },
    daily: {},
    achievements: {},
    history: {},
    settledMatches: {}
  };
}

/* ==========================================================================
 * 二、 帳號生命週期與無痛登入綁定
 * ========================================================================== */

function buildGoogleProvider() {
  const provider = new GoogleProviderClass();
  if (typeof provider.setCustomParameters === 'function') {
    provider.setCustomParameters({ prompt: 'select_account' });
  }
  return provider;
}

function isPopupUnsupportedError(err) {
  const code = err?.code || '';
  return (
    code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    code === 'auth/web-storage-unsupported'
  );
}

/**
 * 確保指定 UID 在資料庫有完整節點（防止新 Google 帳號只寫到 profile/isAnon 而缺欄位）
 */
async function ensureUserNodeExists(uid, isAnonymous) {
  const ref = fbDb.ref(`users/${uid}`);
  const snap = await ref.once('value');
  if (!snap.exists() || !snap.child('profile/name').exists() || !snap.child('wallet').exists()) {
    const base = createDefaultUserNode(uid, isAnonymous);
    if (snap.exists()) {
      const existing = snap.val() || {};
      const merged = {
        ...base,
        ...existing,
        profile: {
          ...base.profile,
          ...(existing.profile || {}),
          isAnon: Boolean(isAnonymous),
          equipped: { ...base.profile.equipped, ...(existing.profile?.equipped || {}) }
        },
        ratings: {
          r_1v1: { ...base.ratings.r_1v1, ...(existing.ratings?.r_1v1 || {}) },
          r_3p: { ...base.ratings.r_3p, ...(existing.ratings?.r_3p || {}) }
        },
        wallet: {
          ...base.wallet,
          ...(existing.wallet || {}),
          inventory: sanitizeInventoryObject(existing.wallet?.inventory)
        }
      };
      await ref.set(merged);
      return merged;
    }
    await ref.set(base);
    return base;
  }

  if (!isAnonymous && snap.child('profile/isAnon').val() !== false) {
    await ref.child('profile/isAnon').set(false);
  }
  const val = snap.val();
  if (!isAnonymous && val.profile) val.profile.isAnon = false;
  return val;
}

export async function initAccount(firebaseServices = null) {
  if (!firebaseServices || !firebaseServices.auth || !firebaseServices.db) {
    currentUid = 'local_offline_guest';
    userData = createDefaultUserNode(currentUid, true);
    notifyStore(['*']);
    return userData;
  }

  fbAuth = firebaseServices.auth;
  fbDb = firebaseServices.db;
  GoogleProviderClass = firebaseServices.GoogleAuthProvider || null;

  if (typeof fbAuth.getRedirectResult === 'function') {
    try {
      const res = await fbAuth.getRedirectResult();
      if (res?.user && !res.user.isAnonymous) {
        await ensureUserNodeExists(res.user.uid, false);
        toastQueue.push({ type: 'auth', text: 'Google 帳號登入成功！' });
      }
    } catch (err) {
      if (err?.code === 'auth/credential-already-in-use') {
        const cred = err.credential || GoogleProviderClass?.credentialFromError?.(err);
        if (cred) {
          await fbAuth.signInWithCredential(cred).catch(() => {});
        }
      }
    }
  }

  return new Promise((resolve) => {
    let resolved = false;

    fbAuth.onAuthStateChanged(async (fbUser) => {
      if (!fbUser) {
        try {
          await fbAuth.signInAnonymously();
        } catch (err) {
          console.error('[Account] Anonymous sign-in failed:', err);
          if (!resolved) {
            currentUid = 'local_offline_guest';
            userData = createDefaultUserNode(currentUid, true);
            notifyStore(['*']);
            resolved = true;
            resolve(userData);
          }
        }
        return;
      }

      if (userRef) {
        userRef.off();
        userRef = null;
      }

      currentUid = fbUser.uid;
      if (fbUser.isAnonymous) {
        userData = createDefaultUserNode(currentUid, true);
        notifyStore(['*']);
        if (!resolved) {
          resolved = true;
          resolve(userData);
        }
        return;
      }

      userRef = fbDb.ref(`users/${currentUid}`);

      await ensureUserNodeExists(currentUid, false);

      userRef.on('value', (s) => {
        if (!s.exists()) return;
        const val = s.val();
        if (!fbUser.isAnonymous && val.profile) {
          val.profile.isAnon = false;
        }

        if (val.wallet && hasDirtyInventoryKeys(val.wallet.inventory)) {
          const cleanInv = sanitizeInventoryObject(val.wallet.inventory);
          val.wallet.inventory = cleanInv;
          userRef.child('wallet/inventory').set(cleanInv).catch(() => {});
          if (!fbUser.isAnonymous) {
            syncLeaderboards(val, ['wealth'], Date.now()).catch(() => {});
          }
        }

        userData = val;
        notifyStore(['*']);
        if (!resolved) {
          resolved = true;
          resolve(userData);
        }
      });
    });
  });
}

export async function signInWithGoogleDirect() {
  if (!fbAuth || !GoogleProviderClass) {
    if (typeof window !== 'undefined' && typeof window.__reconnectFirebase === 'function') {
      const ok = await window.__reconnectFirebase();
      if (ok && fbAuth && GoogleProviderClass) {
        return { status: 'error', message: '雲端已重新連線，請再點一次「登入既有 Google」' };
      }
    }
    const detail = (typeof window !== 'undefined' && window.__firebaseInitError) ? `（${window.__firebaseInitError}）` : '';
    return { status: 'error', message: `無法連線至雲端服務，請確認網路後重試${detail}` };
  }

  const provider = buildGoogleProvider();
  try {
    const res = await fbAuth.signInWithPopup(provider);
    const uid = res.user.uid;
    const fresh = await ensureUserNodeExists(uid, false);
    if (fresh.wallet) fresh.wallet.inventory = sanitizeInventoryObject(fresh.wallet.inventory);
    userData = fresh;
    notifyStore(['*']);
    await syncLeaderboards(fresh, Object.keys(CONFIG.LEADERBOARDS), Date.now());
    return { status: 'switched', uid };
  } catch (err) {
    if (isPopupUnsupportedError(err) && typeof fbAuth.signInWithRedirect === 'function') {
      await fbAuth.signInWithRedirect(provider);
      return { status: 'redirecting' };
    }
    return { status: 'error', message: err?.message || 'Google 登入失敗' };
  }
}

export async function linkGoogleAccount() {
  if (!fbAuth || !GoogleProviderClass) {
    if (typeof window !== 'undefined' && typeof window.__reconnectFirebase === 'function') {
      const ok = await window.__reconnectFirebase();
      if (ok && fbAuth && GoogleProviderClass) {
        return { status: 'error', message: '雲端已重新連線，請再點一次「綁定新 Google」' };
      }
    }
    const detail = (typeof window !== 'undefined' && window.__firebaseInitError) ? `（${window.__firebaseInitError}）` : '';
    return { status: 'error', message: `無法連線至雲端服務，請確認網路後重試${detail}` };
  }

  if (fbAuth.currentUser && !fbAuth.currentUser.isAnonymous) {
    const uid = fbAuth.currentUser.uid;
    await ensureUserNodeExists(uid, false);
    if (userData?.profile) userData.profile.isAnon = false;
    notifyStore(['profile']);
    if (userData) await syncLeaderboards(userData, Object.keys(CONFIG.LEADERBOARDS), Date.now());
    return { status: 'linked', uid };
  }

  if (!fbAuth.currentUser) {
    return signInWithGoogleDirect();
  }

  const provider = buildGoogleProvider();
  try {
    const result = await fbAuth.currentUser.linkWithPopup(provider);
    const uid = result.user.uid;
    await ensureUserNodeExists(uid, false);
    if (userData?.profile) {
      userData.profile.isAnon = false;
    }
    notifyStore(['profile']);
    if (userData) {
      await syncLeaderboards(userData, Object.keys(CONFIG.LEADERBOARDS), Date.now());
    }
    return { status: 'linked', uid };
  } catch (err) {
    if (err?.code === 'auth/credential-already-in-use') {
      const cred = err.credential || (GoogleProviderClass?.credentialFromError ? GoogleProviderClass.credentialFromError(err) : null);
      return { status: 'conflict', credential: cred };
    }
    if (isPopupUnsupportedError(err) && fbAuth.currentUser && typeof fbAuth.currentUser.linkWithRedirect === 'function') {
      await fbAuth.currentUser.linkWithRedirect(provider);
      return { status: 'redirecting' };
    }
    return { status: 'error', message: err?.message || '綁定失敗' };
  }
}

export async function switchToExistingGoogleCredential(credential) {
  if (!fbAuth || !GoogleProviderClass) {
    return { status: 'error', message: '尚未連線至雲端服務' };
  }
  if (!credential) {
    return signInWithGoogleDirect();
  }

  try {
    const res = await fbAuth.signInWithCredential(credential);
    const uid = res.user.uid;
    const fresh = await ensureUserNodeExists(uid, false);
    if (fresh.wallet) {
      fresh.wallet.inventory = sanitizeInventoryObject(fresh.wallet.inventory);
    }
    userData = fresh;
    notifyStore(['*']);
    await syncLeaderboards(fresh, Object.keys(CONFIG.LEADERBOARDS), Date.now());
    return { status: 'switched', uid };
  } catch (_) {
    return signInWithGoogleDirect();
  }
}

/* ==========================================================================
 * 三、 雙軌天梯、段位解析與賽前預期加減分試算（純函式）
 * ========================================================================== */

export function getTierByScore(score) {
  const tiers = CONFIG.RATING.tiers;
  let matched = tiers[0];
  for (const t of tiers) {
    if (score >= t.minScore) matched = t;
    else break;
  }
  return matched;
}

function getKFactor(modelCfg, games, score) {
  if (games < CONFIG.RATING.placementGames) return modelCfg.kFactors.placement;
  if (score >= modelCfg.highScoreThreshold) return modelCfg.kFactors.high;
  return modelCfg.kFactors.normal;
}

export function calcElo2pDelta(myScore, oppScore, myGames, result, currentStreak = 0) {
  const m = CONFIG.RATING.models.elo_2p;
  const k = getKFactor(m, myGames, myScore);
  const expected = 1 / (1 + 10 ** ((oppScore - myScore) / m.scale));
  const actual = result === 'win' ? 1 : result === 'draw' ? 0.5 : 0;
  let delta = Math.round(k * (actual - expected));

  if (
    result === 'win' &&
    myScore < CONFIG.RATING.winStreakMaxScore &&
    currentStreak + 1 >= CONFIG.RATING.winStreakMin
  ) {
    delta += CONFIG.RATING.winStreakBonus;
  }
  return delta;
}

export function calcSoftmax3pDelta(myScore, allScores, myGames, result) {
  if (result === 'draw') return 0;
  const m = CONFIG.RATING.models.softmax_3p;
  const k = getKFactor(m, myGames, myScore);

  const weights = allScores.map(s => 10 ** (s / m.scale));
  const sumW = weights.reduce((a, b) => a + b, 0);
  const myProb = (10 ** (myScore / m.scale)) / sumW;
  const actual = result === 'win' ? 1 : 0;

  return Math.round(k * (actual - myProb));
}

export function previewMatchDelta(modeId, seatsArray) {
  const modeCfg = CONFIG.MODES[modeId];
  if (!modeCfg || !Array.isArray(seatsArray)) return [];

  if (modeCfg.ratingModel === 'elo_2p' && seatsArray.length >= 2) {
    return [0, 1].map((idx) => {
      const me = seatsArray[idx] || { score: CONFIG.RATING.initialScore, games: 10, streak: 0 };
      const opp = seatsArray[1 - idx] || { score: CONFIG.RATING.initialScore };
      return {
        winDelta: calcElo2pDelta(me.score, opp.score, me.games ?? 10, 'win', me.streak ?? 0),
        lossDelta: calcElo2pDelta(me.score, opp.score, me.games ?? 10, 'loss', 0),
        drawDelta: calcElo2pDelta(me.score, opp.score, me.games ?? 10, 'draw', 0)
      };
    });
  }

  if (modeCfg.ratingModel === 'softmax_3p' && seatsArray.length >= 3) {
    const scores = seatsArray.slice(0, 3).map(s => s?.score ?? CONFIG.RATING.initialScore);
    return [0, 1, 2].map((idx) => {
      const me = seatsArray[idx] || { score: CONFIG.RATING.initialScore, games: 10 };
      return {
        winDelta: calcSoftmax3pDelta(me.score, scores, me.games ?? 10, 'win'),
        lossDelta: calcSoftmax3pDelta(me.score, scores, me.games ?? 10, 'loss'),
        drawDelta: 0
      };
    });
  }

  return [];
}

export function resolveTierChange(prevRatingObj, delta) {
  const prevScore = prevRatingObj.score;
  const prevTier = getTierByScore(prevScore);
  let nextScore = Math.max(CONFIG.RATING.floorScore, prevScore + delta);
  let nextShield = prevRatingObj.shield || 0;
  let shieldTriggered = false;
  let promoted = false;
  let milestoneCoins = 0;

  if (delta < 0 && nextScore < prevTier.minScore && nextShield > 0) {
    nextScore = prevTier.minScore;
    nextShield -= 1;
    shieldTriggered = true;
  }

  const nextTier = getTierByScore(nextScore);
  if (nextTier.minScore > prevTier.minScore) {
    promoted = true;
    nextShield = Math.max(nextShield, nextTier.shieldGames);
    milestoneCoins = nextTier.milestoneCoins || 0;
  }

  return {
    nextScore,
    nextShield,
    prevTier,
    nextTier,
    promoted,
    shieldTriggered,
    milestoneCoins
  };
}

/* ==========================================================================
 * 四、 每日任務抽樣與宣告式成就引擎
 * ========================================================================== */

export function getDailyTasksForDate(dateKey) {
  const pool = CONFIG.DAILY_TASKS.pool;
  const count = Math.min(CONFIG.DAILY_TASKS.dailyCount, pool.length);

  let hash = 2166136261;
  for (let i = 0; i < dateKey.length; i++) {
    hash ^= dateKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }

  const indices = pool.map((_, idx) => idx);
  const picked = [];
  for (let i = 0; i < count; i++) {
    hash = (Math.imul(hash, 1664525) + 1013904223) >>> 0;
    const pickIdx = hash % indices.length;
    picked.push(pool[indices.splice(pickIdx, 1)[0]]);
  }
  return picked;
}

function advanceDailyTasksInPlace(user, dateKey, eventTypes) {
  user.daily = user.daily || {};
  user.daily[dateKey] = user.daily[dateKey] || { puzzleSolved: false, tasks: {} };
  const dayTasks = user.daily[dateKey].tasks || {};
  user.daily[dateKey].tasks = dayTasks;

  const activeTasks = getDailyTasksForDate(dateKey);
  for (const task of activeTasks) {
    if (!eventTypes.includes(task.eventType)) continue;
    const rec = dayTasks[task.id] || { progress: 0, claimed: false };
    if (rec.progress < task.targetCount) {
      rec.progress = Math.min(task.targetCount, rec.progress + 1);
    }
    dayTasks[task.id] = rec;
  }
}

function evaluateAchievementsInPlace(user, triggerEvent, ctx) {
  user.achievements = user.achievements || {};
  const newlyUnlocked = [];

  for (const ach of CONFIG.ACHIEVEMENTS) {
    if (ach.triggerEvent !== triggerEvent) continue;
    if (user.achievements[ach.id]) continue;

    const c = ach.condition;
    let passed = false;

    switch (c.type) {
      case 'total_ranked_wins_gte': {
        const totalWins = (user.ratings?.r_1v1?.wins || 0) + (user.ratings?.r_3p?.wins || 0);
        passed = totalWins >= c.value;
        break;
      }
      case 'max_streak_gte': {
        const maxS = Math.max(user.ratings?.r_1v1?.maxStreak || 0, user.ratings?.r_3p?.maxStreak || 0);
        passed = maxS >= c.value;
        break;
      }
      case 'match_flag': {
        passed = Boolean(ctx?.flags?.[c.flag]);
        break;
      }
      case 'remaining_ms_lt': {
        passed = Boolean(ctx?.isWin && typeof ctx?.remainingMs === 'number' && ctx.remainingMs < c.value);
        break;
      }
      case 'puzzle_streak_gte': {
        passed = (user.stats?.dailyPuzzle?.currentStreak || 0) >= c.value;
        break;
      }
      case 'owned_cosmetics_gte': {
        passed = countValidOwnedCosmetics(user.wallet?.inventory) >= c.value;
        break;
      }
      default:
        break;
    }

    if (passed) {
      user.achievements[ach.id] = { unlockedAt: Date.now(), claimed: false };
      newlyUnlocked.push(ach);
    }
  }

  return newlyUnlocked;
}

function extractMatchFlags(modeId, h, myPlayer, isWin) {
  const flags = {
    hitOpponentExpiredWin: false,
    flashThreeWin: false,
    bothOpponentsThreatWin: false
  };
  if (!isWin || !h) return flags;

  const rep = replayHistory(modeId, h, { recordTimeline: true });
  if (!rep.valid || rep.deltas.length === 0) return flags;

  const lastDelta = rep.deltas[rep.deltas.length - 1];
  const stateBeforeLast = rep.timeline[rep.timeline.length - 2];

  if (lastDelta.type === 'move' && lastDelta.player === myPlayer) {
    if (lastDelta.hitOpponentExpired) {
      flags.hitOpponentExpiredWin = true;
    }
    if (modeId === 'ffa_3p') {
      const myMovesCount = rep.deltas.filter(d => d.type === 'move' && d.player === myPlayer).length;
      if (myMovesCount === 3) {
        flags.flashThreeWin = true;
      }
      if (stateBeforeLast) {
        const oppPlayers = [1, 2, 3].filter(p => p !== myPlayer);
        if (oppPlayers.every(op => hasImmediateThreat(stateBeforeLast, op))) {
          flags.bothOpponentsThreatWin = true;
        }
      }
    }
  }
  return flags;
}

function applyCoinGrantInPlace(user, amount, sourceTag, dateKey) {
  if (!amount || amount <= 0) return 0;
  user.wallet = user.wallet || { coins: 0, totalEarned: 0, inventory: {}, customCoinDay: { date: '', earned: 0 } };

  let actualAmount = Math.floor(amount);
  if (sourceTag === 'custom_match') {
    const dayRec = user.wallet.customCoinDay || { date: '', earned: 0 };
    const earnedToday = dayRec.date === dateKey ? (dayRec.earned || 0) : 0;
    const remainCap = Math.max(0, CONFIG.ECONOMY.rewards.customDailyCap - earnedToday);
    actualAmount = Math.min(actualAmount, remainCap);
    user.wallet.customCoinDay = { date: dateKey, earned: earnedToday + actualAmount };
  }

  actualAmount = Math.min(actualAmount, CONFIG.ECONOMY.maxSingleWriteDelta);
  if (actualAmount > 0) {
    user.wallet.coins = (user.wallet.coins || 0) + actualAmount;
    user.wallet.totalEarned = (user.wallet.totalEarned || 0) + actualAmount;
    user.lastMintAt = { '.sv': 'timestamp' };
    lastCoinGrantLocalMs = Date.now();
  }
  return actualAmount;
}

function trimObjectByTimestamp(obj, limit, tsField = 'ts') {
  const keys = Object.keys(obj || {});
  if (keys.length <= limit) return obj;
  keys.sort((a, b) => (obj[b]?.[tsField] || 0) - (obj[a]?.[tsField] || 0));
  const trimmed = {};
  for (let i = 0; i < limit; i++) {
    trimmed[keys[i]] = obj[keys[i]];
  }
  return trimmed;
}

/* ==========================================================================
 * 五、 個人獨立冪等結算 (Independent Idempotent Settlement)
 * ========================================================================== */

export async function settleMatch(payload) {
  const {
    matchId,
    modeId,
    matchType,
    h = '',
    mySeat,
    seats = [],
    winner = 0,
    endReason = 'line',
    myRemainingMs = 0,
    serverNowMs = Date.now()
  } = payload;

  const modeCfg = CONFIG.MODES[modeId];
  if (!modeCfg || !currentUid) return { settled: false, reason: 'invalid_context' };
  if (!Number.isInteger(mySeat) || mySeat < 0 || mySeat >= modeCfg.players) {
    reportIntegrityAnomaly('invalid_seat', `mode=${modeId}, seat=${mySeat}`);
    return { settled: false, reason: 'invalid_seat' };
  }
  if (matchType === 'ranked' && !String(matchId || '').startsWith('rk_')) {
    reportIntegrityAnomaly('forged_ranked_id', `matchId=${matchId}`);
    return { settled: false, reason: 'invalid_ranked_match_id' };
  }

  const myPlayer = mySeat + 1;
  const result = winner === 0 ? 'draw' : winner === myPlayer ? 'win' : 'loss';
  const dateKey = getTaiwanDateKey(serverNowMs);
  const flags = matchType !== 'local_ai'
    ? extractMatchFlags(modeId, h, myPlayer, result === 'win')
    : { hitOpponentExpiredWin: false, flashThreeWin: false, bothOpponentsThreatWin: false };

  if (h && endReason === 'line') {
    const rep = replayHistory(modeId, h);
    if (!rep.valid || rep.state.winner !== winner) {
      return { settled: false, reason: 'corrupted_aborted' };
    }
  }

  let report = null;

  const applySettlement = (user) => {
    if (!user) return user;
    user.settledMatches = user.settledMatches || {};
    if (user.settledMatches[matchId]) {
      return undefined;
    }

    const rKey = modeCfg.ratingKey;
    const prevR = user.ratings?.[rKey] || {
      score: CONFIG.RATING.initialScore,
      games: 0, wins: 0, losses: 0, draws: 0, shield: 0, streak: 0, maxStreak: 0
    };

    let delta = 0;
    let tierRes = {
      nextScore: prevR.score,
      nextShield: prevR.shield,
      prevTier: getTierByScore(prevR.score),
      nextTier: getTierByScore(prevR.score),
      promoted: false,
      shieldTriggered: false,
      milestoneCoins: 0
    };

    if (matchType === 'ranked') {
      if (modeCfg.ratingModel === 'elo_2p') {
        const oppScore = seats[1 - mySeat]?.score ?? CONFIG.RATING.initialScore;
        delta = calcElo2pDelta(prevR.score, oppScore, prevR.games, result, prevR.streak);
      } else {
        const allScores = seats.slice(0, 3).map(s => s?.score ?? CONFIG.RATING.initialScore);
        delta = calcSoftmax3pDelta(prevR.score, allScores, prevR.games, result);
      }

      tierRes = resolveTierChange(prevR, delta);
      const nextStreak = result === 'win' ? prevR.streak + 1 : 0;

      user.ratings = user.ratings || {};
      if (delta > 0) {
        user.lastMintAt = { '.sv': 'timestamp' };
      }

      user.ratings[rKey] = {
        score: tierRes.nextScore,
        games: prevR.games + 1,
        wins: prevR.wins + (result === 'win' ? 1 : 0),
        losses: prevR.losses + (result === 'loss' ? 1 : 0),
        draws: prevR.draws + (result === 'draw' ? 1 : 0),
        shield: tierRes.nextShield,
        streak: nextStreak,
        maxStreak: Math.max(prevR.maxStreak || 0, nextStreak)
      };

      user.stats = user.stats || {};
      if (mySeat === 0) {
        user.stats.firstGames = (user.stats.firstGames || 0) + 1;
        if (result === 'win') user.stats.firstWins = (user.stats.firstWins || 0) + 1;
      } else {
        user.stats.secondGames = (user.stats.secondGames || 0) + 1;
        if (result === 'win') user.stats.secondWins = (user.stats.secondWins || 0) + 1;
      }
    }

    const rw = CONFIG.ECONOMY.rewards;
    let rawCoins = 0;
    let sourceTag = 'ranked_match';

    if (matchType === 'ranked') {
      rawCoins += rw.rankedComplete;
      if (result === 'win') {
        rawCoins += modeId === 'ffa_3p' ? rw.rankedWin3p : rw.rankedWin1v1;
        const curStreak = user.ratings[rKey].streak;
        if (curStreak >= 2) {
          rawCoins += Math.min(rw.streakBonusCap, (curStreak - 1) * rw.streakBonusPerWin);
        }
      }
      rawCoins += tierRes.milestoneCoins;
    } else if (matchType === 'ai_fill') {
      sourceTag = 'ai_fill_match';
      rawCoins += rw.aiFillComplete + (result === 'win' ? rw.aiFillWin : 0);
    } else if (matchType === 'local_ai') {
      // 單機 AI 練習純存歷史棋譜供雙向覆盤，不發放時光幣、不計入排位或任務
      sourceTag = 'local_ai_practice';
      rawCoins = 0;
    } else {
      sourceTag = 'custom_match';
      rawCoins += rw.customComplete;
    }

    const grantedCoins = applyCoinGrantInPlace(user, rawCoins, sourceTag, dateKey);

    let unlockedAchievements = [];
    if (matchType !== 'local_ai') {
      const taskEvents = ['MATCH_FINISHED'];
      if (matchType === 'ranked' && modeId === 'classic_1v1' && result === 'win') taskEvents.push('MATCH_WIN_1V1');
      if (modeId === 'ffa_3p') taskEvents.push('MATCH_PLAY_3P');
      if (modeId === 'ffa_3p' && result === 'win') taskEvents.push('MATCH_WIN_3P');
      if (flags.hitOpponentExpiredWin) taskEvents.push('HIT_EXPIRED_WIN');
      advanceDailyTasksInPlace(user, dateKey, taskEvents);

      unlockedAchievements = evaluateAchievementsInPlace(user, 'MATCH_FINISHED', {
        isWin: result === 'win',
        remainingMs: myRemainingMs,
        flags
      });
    }

    const oppNames = seats
      .filter((_, idx) => idx !== mySeat)
      .map(s => s?.name || '對手');

    user.history = user.history || {};
    user.history[matchId] = {
      mode: modeId,
      matchType,
      isAiMatch: matchType === 'ai_fill' || matchType === 'local_ai',
      h,
      mySeat,
      result,
      delta: matchType === 'ranked' ? delta : 0,
      oppNames,
      ts: serverNowMs
    };
    user.history = trimObjectByTimestamp(user.history, CONFIG.APP.historyLimit, 'ts');

    user.settledMatches[matchId] = { settledAt: serverNowMs, result };
    user.settledMatches = trimObjectByTimestamp(
      user.settledMatches,
      CONFIG.APP.settledMatchesLimit,
      'settledAt'
    );

    report = {
      settled: true,
      matchId,
      matchType,
      result,
      delta,
      grantedCoins,
      tierRes,
      unlockedAchievements
    };

    return user;
  };

  if (fbDb && isUserGoogleBound() && currentUid !== 'local_offline_guest') {
    let tx;
    try {
      tx = await fbDb.ref(`users/${currentUid}`).transaction(applySettlement);
    } catch (err) {
      reportIntegrityAnomaly('settle_rule_rejected', `${matchId}: ${err?.message || 'denied'}`);
      return { settled: false, reason: 'rule_rejected' };
    }
    if (!tx.committed || !report) {
      return { settled: false, reason: 'already_settled' };
    }

    const updatedUser = tx.snapshot.val();
    if (matchType !== 'local_ai') {
      const boards = ['wealth'];
      if (matchType === 'ranked') {
        boards.push(modeId === 'ffa_3p' ? 'rank_3p' : 'rank_1v1', 'winrate', 'streak');
      }
      await syncLeaderboards(updatedUser, boards, serverNowMs);
    }
  } else {
    const nextLocal = applySettlement(structuredClone(userData));
    if (nextLocal) {
      userData = nextLocal;
      notifyStore(['*']);
    }
  }


  if (report?.tierRes?.promoted) {
    toastQueue.push({ type: 'tier_up', text: `恭喜晉升至【${report.tierRes.nextTier.name}】！` });
  }
  for (const ach of report?.unlockedAchievements || []) {
    toastQueue.push({ type: 'achievement', text: `🏆 獲得新獎盃：${ach.desc || ach.name || ''}` });
  }

  return report || { settled: false };
}

/* ==========================================================================
 * 六、 每日難題紀錄、階梯冷卻、商店交易與個人設定
 * ========================================================================== */

export async function recordDailyPuzzleClear(clearTimeMs, attempts = 1, serverNowMs = Date.now(), usedHint = false) {
  const dateKey = getTaiwanDateKey(serverNowMs);
  const yesterdayKey = getTaiwanDateKey(serverNowMs - 86_400_000);
  let grantedCoins = 0;
  let unlocked = [];
  let finalStreak = 1;

  const updater = (user) => {
    if (!user) return user;
    user.daily = user.daily || {};
    const dayRec = user.daily[dateKey] || {};
    if (dayRec.puzzleSolved) return undefined;

    user.daily[dateKey] = {
      ...dayRec,
      puzzleSolved: true,
      firstClearMs: Math.max(100, Math.floor(clearTimeMs)),
      attempts
    };

    user.stats = user.stats || {};
    const dp = user.stats.dailyPuzzle || {
      currentStreak: 0, maxStreak: 0, totalSolved: 0, totalClearTimeMs: 0, avgClearTimeMs: 0, lastSolvedDate: ''
    };

    const nextStreak = dp.lastSolvedDate === yesterdayKey ? dp.currentStreak + 1 : 1;
    finalStreak = nextStreak;
    const nextTotal = dp.totalSolved + 1;
    const validClearMs = usedHint ? 0 : Math.max(100, Math.floor(clearTimeMs));
    const nextTotalMs = (dp.totalClearTimeMs || 0) + validClearMs;
    const prevTimedCount = dp.timedSolved ?? (dp.totalClearTimeMs > 0 ? dp.totalSolved : 0);
    const nextTimedCount = prevTimedCount + (usedHint ? 0 : 1);

    user.stats.dailyPuzzle = {
      currentStreak: nextStreak,
      maxStreak: Math.max(dp.maxStreak || 0, nextStreak),
      totalSolved: nextTotal,
      timedSolved: nextTimedCount,
      totalClearTimeMs: nextTotalMs,
      avgClearTimeMs: nextTimedCount > 0 ? Math.round(nextTotalMs / nextTimedCount) : (dp.avgClearTimeMs || 0),
      lastSolvedDate: dateKey
    };

    const rw = CONFIG.ECONOMY.rewards;
    const reward = rw.dailyPuzzleClear + (attempts <= 1 ? rw.dailyPuzzleFlawlessBonus : 0);
    grantedCoins = applyCoinGrantInPlace(user, reward, 'daily_puzzle', dateKey);

    advanceDailyTasksInPlace(user, dateKey, ['DAILY_PUZZLE_CLEARED']);
    unlocked = evaluateAchievementsInPlace(user, 'DAILY_PUZZLE_CLEARED', {});
    return user;
  };

  if (fbDb && currentUid !== 'local_offline_guest') {
    try {
      const tx = await fbDb.ref(`users/${currentUid}`).transaction(updater);
      if (!tx.committed) return { ok: false, reason: 'already_solved_today' };
      await syncLeaderboards(tx.snapshot.val(), ['daily_puzzle', 'wealth'], serverNowMs);
    } catch (err) {
      return { ok: false, reason: 'tx_error', message: err?.message || '寫入失敗' };
    }
  } else {
    const nextLocal = updater(structuredClone(userData));
    if (!nextLocal) return { ok: false, reason: 'already_solved_today' };
    userData = nextLocal;
    notifyStore(['*']);
  }

  for (const ach of unlocked) {
    toastQueue.push({ type: 'achievement', text: `🏆 獲得新獎盃：${ach.desc || ach.name || ''}` });
  }
  return { ok: true, grantedCoins, unlocked, streak: finalStreak };
}

export async function recordAbortPenalty(serverNowMs = Date.now()) {
  const table = CONFIG.MATCHMAKING.abortCooldownsSec;
  let cooldownUntil = 0;

  const updater = (user) => {
    if (!user) return user;
    const prev = user.penalty || { abortCount: 0, cooldownUntil: 0, lastAbortAt: 0 };
    const isReset = serverNowMs - (prev.lastAbortAt || 0) > 86_400_000;
    const nextCount = isReset ? 1 : prev.abortCount + 1;
    const cdSec = table[Math.min(nextCount - 1, table.length - 1)];
    cooldownUntil = serverNowMs + cdSec * 1000;

    user.penalty = {
      abortCount: nextCount,
      cooldownUntil,
      lastAbortAt: serverNowMs
    };
    return user;
  };

  if (fbDb && currentUid !== 'local_offline_guest') {
    try {
      await fbDb.ref(`users/${currentUid}`).transaction(updater);
    } catch (_) {}
  } else {
    userData = updater(structuredClone(userData));
    notifyStore(['penalty']);
  }
  return { cooldownUntil };
}

export async function buyCosmetic(itemId, getCosmeticItemFn, serverNowMs = Date.now()) {
  const item = getCosmeticItemFn(itemId);
  if (!item || item.unlockType !== 'shop' || !VALID_SHOP_ITEM_IDS.has(itemId)) {
    return { ok: false, reason: 'not_purchasable' };
  }
  const price = Math.floor(Number(item.price));
  if (!Number.isFinite(price) || price <= 0) {
    reportIntegrityAnomaly('invalid_shop_price', `itemId=${itemId}, price=${item.price}`);
    return { ok: false, reason: 'invalid_price' };
  }

  let failReason = null;
  const updater = (user) => {
    if (!user) return user;
    user.wallet = user.wallet || { coins: 0, totalEarned: 0, inventory: {} };
    user.wallet.inventory = sanitizeInventoryObject(user.wallet.inventory);

    if (user.wallet.inventory[itemId]) {
      failReason = 'already_owned';
      return undefined;
    }
    const curCoins = Number(user.wallet.coins || 0);
    if (curCoins < price || curCoins - price > curCoins) {
      failReason = 'insufficient_coins';
      return undefined;
    }

    user.wallet.coins = curCoins - price;
    user.wallet.inventory[itemId] = true;
    evaluateAchievementsInPlace(user, 'COSMETIC_UNLOCKED', {});
    return user;
  };

  if (fbDb && currentUid !== 'local_offline_guest') {
    try {
      const tx = await fbDb.ref(`users/${currentUid}`).transaction(updater);
      if (!tx.committed) return { ok: false, reason: failReason || 'tx_aborted' };
      const updatedUser = tx.snapshot.val();
      await syncLeaderboards(updatedUser, ['wealth'], serverNowMs);
    } catch (err) {
      return { ok: false, reason: 'tx_error', message: err?.message || '購買寫入失敗' };
    }
  } else {
    const nextLocal = updater(structuredClone(userData));
    if (!nextLocal) return { ok: false, reason: failReason };
    userData = nextLocal;
    notifyStore(['wallet']);
  }

  return { ok: true };
}

export async function equipCosmetic(slot, itemId, getCosmeticItemFn, serverNowMs = Date.now()) {
  const allSlots = [
    ...CONFIG.COSMETIC_SLOTS.entitySynced,
    ...CONFIG.COSMETIC_SLOTS.environmentLocal
  ];
  if (!allSlots.includes(slot)) return { ok: false, reason: 'invalid_slot' };

  const item = getCosmeticItemFn(itemId);
  if (!item || item.slot !== slot) return { ok: false, reason: 'invalid_item' };

  const isOwned =
    item.unlockType === 'free' ||
    Boolean(userData?.wallet?.inventory?.[itemId]) ||
    (item.unlockType === 'achievement' && Boolean(userData?.achievements?.[item.achievementId]));

  if (!isOwned) return { ok: false, reason: 'not_unlocked' };

  if (userData?.profile?.equipped) {
    userData.profile.equipped[slot] = itemId;
  }

  if (fbDb && currentUid !== 'local_offline_guest') {
    try {
      await fbDb.ref(`users/${currentUid}/profile/equipped/${slot}`).set(itemId);
      if (slot === 'frame') {
        await syncLeaderboards(userData, Object.keys(CONFIG.LEADERBOARDS), serverNowMs);
      }
    } catch (_) {}
  } else {
    notifyStore(['profile']);
  }

  return { ok: true };
}

export async function claimTaskReward(taskId, serverNowMs = Date.now()) {
  if (Date.now() - lastCoinGrantLocalMs < 3100) {
    toastQueue.push({ type: 'info', text: '領取速度太快囉，請稍候 3 秒再領取下一項！' });
    return { ok: false, reason: 'cooldown_3s' };
  }

  const dateKey = getTaiwanDateKey(serverNowMs);
  const taskDef = CONFIG.DAILY_TASKS.pool.find(t => t.id === taskId);
  if (!taskDef) return { ok: false, reason: 'unknown_task' };

  let granted = 0;
  const updater = (user) => {
    const rec = user?.daily?.[dateKey]?.tasks?.[taskId];
    if (!rec || rec.claimed || rec.progress < taskDef.targetCount) return undefined;
    rec.claimed = true;
    granted = applyCoinGrantInPlace(user, taskDef.rewardCoins, 'daily_task', dateKey);
    return user;
  };

  if (fbDb && currentUid !== 'local_offline_guest') {
    try {
      const tx = await fbDb.ref(`users/${currentUid}`).transaction(updater);
      if (!tx.committed) return { ok: false, reason: 'cannot_claim' };
      await syncLeaderboards(tx.snapshot.val(), ['wealth'], serverNowMs);
    } catch (_) {
      return { ok: false, reason: 'tx_error' };
    }
  } else {
    const nextLocal = updater(structuredClone(userData));
    if (!nextLocal) return { ok: false, reason: 'cannot_claim' };
    userData = nextLocal;
    notifyStore(['daily', 'wallet']);
  }
  return { ok: true, grantedCoins: granted };
}

export async function claimAchievement(achId, serverNowMs = Date.now()) {
  if (Date.now() - lastCoinGrantLocalMs < 3100) {
    toastQueue.push({ type: 'info', text: '領取速度太快囉，請稍候 3 秒再領取下一座獎盃！' });
    return { ok: false, reason: 'cooldown_3s' };
  }

  const achDef = CONFIG.ACHIEVEMENTS.find(a => a.id === achId);
  if (!achDef) return { ok: false, reason: 'unknown_achievement' };

  let granted = 0;
  const updater = (user) => {
    const rec = user?.achievements?.[achId];
    if (!rec || rec.claimed) return undefined;
    rec.claimed = true;
    granted = applyCoinGrantInPlace(user, achDef.rewardCoins, 'achievement', getTaiwanDateKey(serverNowMs));
    return user;
  };

  if (fbDb && currentUid !== 'local_offline_guest') {
    try {
      const tx = await fbDb.ref(`users/${currentUid}`).transaction(updater);
      if (!tx.committed) return { ok: false, reason: 'cannot_claim' };
      await syncLeaderboards(tx.snapshot.val(), ['wealth'], serverNowMs);
    } catch (_) {
      return { ok: false, reason: 'tx_error' };
    }
  } else {
    const nextLocal = updater(structuredClone(userData));
    if (!nextLocal) return { ok: false, reason: 'cannot_claim' };
    userData = nextLocal;
    notifyStore(['achievements', 'wallet']);
  }
  return { ok: true, grantedCoins: granted };
}

export async function updateNickname(rawName, serverNowMs = Date.now()) {
  const clean = String(rawName || '').trim();
  if (clean.length < 1 || clean.length > 16) {
    return { ok: false, reason: 'invalid_length' };
  }

  if (fbDb && currentUid !== 'local_offline_guest') {
    try {
      await fbDb.ref(`users/${currentUid}/profile/name`).set(clean);
      if (userData) {
        userData.profile.name = clean;
        await syncLeaderboards(userData, Object.keys(CONFIG.LEADERBOARDS), serverNowMs);
      }
    } catch (_) {
      return { ok: false, reason: 'write_failed' };
    }
  } else if (userData) {
    userData.profile.name = clean;
    notifyStore(['profile']);
  }
  return { ok: true, name: clean };
}

/* ==========================================================================
 * 七、 六大即時排行榜單點同步器（僅限 Google 已綁定帳號）
 * ========================================================================== */

async function removeSelfFromLeaderboards(boardIds) {
  if (!fbDb || !currentUid || currentUid === 'local_offline_guest') return;
  await Promise.allSettled(
    boardIds.map(id => fbDb.ref(`leaderboards/${id}/${currentUid}`).remove())
  );
}

export async function syncLeaderboards(user, boardIds = [], serverNowMs = Date.now()) {
  if (!fbDb || !currentUid || currentUid === 'local_offline_guest' || !user) return;

  const targetBoards = boardIds.length > 0 ? boardIds : Object.keys(CONFIG.LEADERBOARDS);

  if (!isUserGoogleBound(user)) {
    await removeSelfFromLeaderboards(targetBoards);
    return;
  }

  const base = {
    name: user.profile?.name || '旅人',
    frame: user.profile?.equipped?.frame || 'frame_default',
    isGoogle: true,
    updatedAt: serverNowMs
  };

  const todayKey = getTaiwanDateKey(serverNowMs);
  const yesterdayKey = getTaiwanDateKey(serverNowMs - 86_400_000);
  const tasks = [];

  for (const id of targetBoards) {
    const cfg = CONFIG.LEADERBOARDS[id];
    if (!cfg) continue;
    const nodeRef = fbDb.ref(`leaderboards/${id}/${currentUid}`);

    if (id === 'rank_1v1') {
      const r = user.ratings?.r_1v1;
      if (r && r.games >= cfg.minGames) {
        tasks.push(nodeRef.set({
          ...base,
          sortScore: r.score,
          tierId: getTierByScore(r.score).id,
          wins: r.wins,
          games: r.games,
          winRate: r.games > 0 ? Math.round((r.wins / r.games) * 1000) / 10 : 0
        }));
      } else {
        tasks.push(nodeRef.remove());
      }
    } else if (id === 'rank_3p') {
      const r = user.ratings?.r_3p;
      if (r && r.games >= cfg.minGames) {
        tasks.push(nodeRef.set({
          ...base,
          sortScore: r.score,
          tierId: getTierByScore(r.score).id,
          wins: r.wins,
          games: r.games,
          winRate: r.games > 0 ? Math.round((r.wins / r.games) * 1000) / 10 : 0
        }));
      } else {
        tasks.push(nodeRef.remove());
      }
    } else if (id === 'daily_puzzle') {
      const dp = user.stats?.dailyPuzzle;
      if (dp && dp.totalSolved >= cfg.minSolved) {
        const effectiveStreak = (dp.lastSolvedDate === todayKey || dp.lastSolvedDate === yesterdayKey)
          ? (dp.currentStreak || 0)
          : 0;
        tasks.push(nodeRef.set({
          ...base,
          sortScore: computeDailyPuzzleSortScore(effectiveStreak, dp.totalSolved, dp.avgClearTimeMs),
          currentStreak: effectiveStreak,
          totalSolved: dp.totalSolved,
          avgClearTimeMs: dp.avgClearTimeMs
        }));
      } else {
        tasks.push(nodeRef.remove());
      }
    } else if (id === 'winrate') {
      const r1 = user.ratings?.r_1v1 || { games: 0, wins: 0 };
      const r3 = user.ratings?.r_3p || { games: 0, wins: 0 };
      const totalGames = (r1.games || 0) + (r3.games || 0);
      const totalWins = (r1.wins || 0) + (r3.wins || 0);
      if (totalGames >= cfg.minGames) {
        const bp = Math.round((totalWins / totalGames) * 10000);
        const st = user.stats || {};
        tasks.push(nodeRef.set({
          ...base,
          sortScore: bp,
          winRate: Math.round(bp / 10) / 10,
          games: totalGames,
          firstWinRate: st.firstGames > 0 ? Math.round((st.firstWins / st.firstGames) * 1000) / 10 : 0,
          secondWinRate: st.secondGames > 0 ? Math.round((st.secondWins / st.secondGames) * 1000) / 10 : 0
        }));
      } else {
        tasks.push(nodeRef.remove());
      }
    } else if (id === 'streak') {
      const s1 = user.ratings?.r_1v1?.maxStreak || 0;
      const s3 = user.ratings?.r_3p?.maxStreak || 0;
      const maxStreak = Math.max(s1, s3);
      if (maxStreak >= cfg.minStreak) {
        const bestMode = s1 >= s3 ? 'classic_1v1' : 'ffa_3p';
        const currentStreak = bestMode === 'classic_1v1'
          ? (user.ratings?.r_1v1?.streak || 0)
          : (user.ratings?.r_3p?.streak || 0);
        tasks.push(nodeRef.set({
          ...base,
          sortScore: maxStreak,
          maxStreak,
          currentStreak,
          bestMode
        }));
      } else {
        tasks.push(nodeRef.remove());
      }
    } else if (id === 'wealth') {
      const w = user.wallet || { coins: 0, totalEarned: 0, inventory: {} };
      const ownedCount = countValidOwnedCosmetics(w.inventory);
      const minOwned = cfg.minOwned ?? 1;
      if (ownedCount >= minOwned) {
        const coins = w.coins || 0;
        const totalEarned = w.totalEarned || coins;
        tasks.push(nodeRef.set({
          ...base,
          sortScore: computeWealthSortScore(ownedCount, coins, totalEarned),
          ownedCount,
          coins,
          totalEarned
        }));
      } else {
        tasks.push(nodeRef.remove());
      }
    }
  }

  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }
}
