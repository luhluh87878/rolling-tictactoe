/**
 * 部件五：即時對戰網路與雙軌配對層 (js/network.js)
 * 版本：v3.6.4
 * - 修復剛連線時 isConnected 尚未轉 true 導致建房/加房誤判離線的問題
 * - 建房加入房號碰撞檢查、字元白名單過濾與完整 try/catch 錯誤回傳
 * - 為所有房間 transaction 補上異常防護，杜絕未捕捉非同步錯誤
 */

import { CONFIG } from './config.js';
import {
  replayHistory,
  encodeMove,
  encodeElimination,
  isLegalMove
} from './engine.js';
import {
  getCurrentUid,
  getCurrentUser,
  getLoadoutSnapshot,
  settleMatch,
  recordAbortPenalty
} from './account.js';
import { trackMatchmaking } from './telemetry.js';

const STORAGE_KEY_RANKED = 'fifo5x5_active_ranked_room';
const QUEUE_STALE_MS = 12_000;      // 超過 12 秒未更新心跳視為已關機/離線幽靈玩家
const QUEUE_HEARTBEAT_MS = 3_000;   // 每 3 秒發送一次排隊在線心跳
const SAFE_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let fbDb = null;
let ServerValue = null;
let serverOffsetMs = 0;
let isConnected = false;
let visibilityListenerBound = false;
let enteringRoomId = null;

let callbacks = {
  onConnectionChange: () => {},
  onQueueUpdate: () => {},
  onAiFillOffer: () => {},
  onRoomStateChange: () => {},
  onMatchSettled: () => {},
  onRoomError: () => {}
};

let queueState = {
  active: false,
  modeId: null,
  joinedAt: 0,
  ref: null,
  scanTimer: null,
  heartbeatTimer: null,
  aiOfferTimer: null,
  aiOffered: false,
  claiming: false
};

const recentOpponents = [];

let activeRoom = {
  type: null, // 'ranked' | 'custom'
  id: null,   // roomId 或 6 碼 roomCode
  modeId: null,
  ref: null,
  snapshot: null,
  mySeat: -1, // 0..2，觀戰者為 -1
  settledLocal: false,
  readyTimer: null,
  disconnectSeatRef: null
};

/* ---------- 加密級無偏頗 Fisher-Yates 洗牌抽籤 ---------- */
function fisherYatesShuffle(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    let j = 0;
    if (typeof window !== 'undefined' && window.crypto && typeof window.crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      window.crypto.getRandomValues(buf);
      j = buf[0] % (i + 1);
    } else {
      j = Math.floor(Math.random() * (i + 1));
    }
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function cancelCustomDisconnectHook() {
  if (!activeRoom.disconnectSeatRef) return;
  const ref = activeRoom.disconnectSeatRef;
  activeRoom.disconnectSeatRef = null;
  ref.onDisconnect().cancel().catch(() => {});
}

function formatDbError(err) {
  const raw = String(err?.code || err?.message || err || '');
  if (raw.includes('PERMISSION_DENIED') || raw.includes('permission_denied')) {
    return '資料庫權限不足（請確認已登入且規則已發布）';
  }
  return raw || '連線異常';
}

/* ==========================================================================
 * 一、 連線初始化、時間校正與全自動同步
 * ========================================================================== */

export function getServerNow() {
  return Date.now() + serverOffsetMs;
}

export function isNetworkConnected() {
  return isConnected;
}

export function getActiveRoom() {
  return activeRoom;
}

export function initNetwork(firebaseServices, eventCallbacks = {}) {
  callbacks = { ...callbacks, ...eventCallbacks };
  if (!firebaseServices || !firebaseServices.db) {
    isConnected = false;
    callbacks.onConnectionChange(false);
    return;
  }

  fbDb = firebaseServices.db;
  ServerValue = firebaseServices.ServerValue || { TIMESTAMP: Date.now() };

  fbDb.ref('.info/serverTimeOffset').on('value', (snap) => {
    serverOffsetMs = Number(snap.val() || 0);
  });

  fbDb.ref('.info/connected').on('value', (snap) => {
    const connected = snap.val() === true;
    const wasDisconnected = !isConnected && connected;
    isConnected = connected;
    callbacks.onConnectionChange(connected);
    if (wasDisconnected) {
      if (activeRoom.ref) forceResyncActiveRoom();
      else tryResumeRankedRoom();
    }
  });

  if (typeof document !== 'undefined' && !visibilityListenerBound) {
    visibilityListenerBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && fbDb) {
        if (activeRoom.ref) forceResyncActiveRoom();
        else if (!queueState.active) tryResumeRankedRoom();
      }
    });
  }
}

async function forceResyncActiveRoom() {
  if (!activeRoom.ref) return;
  try {
    const snap = await activeRoom.ref.once('value');
    if (snap.exists()) {
      handleRoomSnapshot(snap.val());
    }
  } catch (err) {
    console.warn('[Network] Auto-resync failed:', err);
  }
}

/* ==========================================================================
 * 二、 排位臨時匹配（心跳保鮮過濾幽靈 -> 先建房 -> 先鎖對手 -> 再鎖自己）
 * ========================================================================== */

function generateRoomId(modeId) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `rk_${modeId}_${Date.now()}_${rand}`;
}

function recordRecentOpponent(uids) {
  const myUid = getCurrentUid();
  for (const u of uids) {
    if (u && u !== myUid) {
      recentOpponents.unshift(u);
    }
  }
  const limit = CONFIG.MATCHMAKING.recentOpponentCooldown * 2;
  if (recentOpponents.length > limit) {
    recentOpponents.length = limit;
  }
}

async function rollbackMatch(modeId, roomId, lockedUids) {
  for (const lUid of lockedUids) {
    try {
      await fbDb.ref(`matchmaking/${modeId}/${lUid}`).transaction((cur) => {
        if (cur === null) return null;
        if (cur.roomId === roomId) {
          return { ...cur, status: 'waiting', roomId: null, lockExpiresAt: 0 };
        }
        return undefined;
      });
    } catch (_) {}
  }
  try {
    await fbDb.ref(`rooms_ranked/${roomId}`).remove();
  } catch (_) {}
}

export async function joinQueue(modeId) {
  const uid = getCurrentUid();
  const user = getCurrentUser();
  const modeCfg = CONFIG.MODES[modeId];
  if (!fbDb || !uid || !user || !modeCfg) {
    return { ok: false, reason: 'offline_or_unready' };
  }
  if (!isConnected && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, reason: 'offline_or_unready' };
  }

  const resumed = await tryResumeRankedRoom();
  if (resumed) {
    return { ok: true, resumed: true };
  }

  const cooldownUntil = user.penalty?.cooldownUntil || 0;
  const now = getServerNow();
  if (cooldownUntil > now) {
    return {
      ok: false,
      reason: 'cooldown',
      remainSec: Math.ceil((cooldownUntil - now) / 1000)
    };
  }

  await leaveQueue();

  const myScore = user.ratings?.[modeCfg.ratingKey]?.score ?? CONFIG.RATING.initialScore;
  const qRef = fbDb.ref(`matchmaking/${modeId}/${uid}`);
  queueState = {
    active: true,
    modeId,
    joinedAt: now,
    ref: qRef,
    scanTimer: null,
    heartbeatTimer: null,
    aiOfferTimer: null,
    aiOffered: false,
    claiming: false
  };

  try {
    await qRef.onDisconnect().remove();
    await qRef.set({
      score: myScore,
      name: user.profile?.name || '旅人',
      loadoutSnapshot: getLoadoutSnapshot(),
      joinedAt: ServerValue.TIMESTAMP,
      heartbeatAt: ServerValue.TIMESTAMP,
      status: 'waiting',
      roomId: null,
      lockExpiresAt: 0
    });
  } catch (err) {
    await leaveQueue();
    return { ok: false, reason: 'write_failed', error: formatDbError(err) };
  }

  queueState.heartbeatTimer = setInterval(() => {
    if (!queueState.active || queueState.claiming || !queueState.ref) return;
    queueState.ref.update({ heartbeatAt: ServerValue.TIMESTAMP }).catch(() => {});
  }, QUEUE_HEARTBEAT_MS);

  qRef.on('value', async (snap) => {
    if (!queueState.active || queueState.claiming || !snap.exists()) return;
    const val = snap.val();
    if (val.status === 'matched' && val.roomId) {
      const targetRoomId = val.roomId;
      const targetMode = queueState.modeId;
      await leaveQueue();
      await enterRankedRoom(targetRoomId, targetMode);
    }
  });

  setTimeout(() => scanAndClaimMatch(modeId, myScore), 300);
  queueState.scanTimer = setInterval(() => {
    scanAndClaimMatch(modeId, myScore);
  }, CONFIG.MATCHMAKING.scanIntervalMs);

  queueState.aiOfferTimer = setTimeout(() => {
    if (queueState.active && !queueState.aiOffered) {
      queueState.aiOffered = true;
      callbacks.onAiFillOffer(modeId);
    }
  }, CONFIG.MATCHMAKING.aiOfferAfterMs);

  callbacks.onQueueUpdate({
    active: true,
    modeId,
    elapsedMs: 0,
    range: CONFIG.MATCHMAKING.initialRange,
    aiFillReady: false
  });

  return { ok: true };
}

export async function leaveQueue() {
  if (queueState.scanTimer) clearInterval(queueState.scanTimer);
  if (queueState.heartbeatTimer) clearInterval(queueState.heartbeatTimer);
  if (queueState.aiOfferTimer) clearTimeout(queueState.aiOfferTimer);
  const ref = queueState.ref;
  queueState = {
    active: false,
    modeId: null,
    joinedAt: 0,
    ref: null,
    scanTimer: null,
    heartbeatTimer: null,
    aiOfferTimer: null,
    aiOffered: false,
    claiming: false
  };
  if (ref) {
    ref.off();
    try {
      await ref.onDisconnect().cancel();
      await ref.remove();
    } catch (_) {}
  }
  callbacks.onQueueUpdate({ active: false });
}

async function scanAndClaimMatch(modeId, myScore) {
  if (!queueState.active || queueState.claiming || !fbDb) return;
  const uid = getCurrentUid();
  const modeCfg = CONFIG.MODES[modeId];
  const mmCfg = CONFIG.MATCHMAKING;
  const now = getServerNow();
  const elapsedMs = Math.max(0, now - queueState.joinedAt);
  const steps = Math.floor(elapsedMs / mmCfg.expandIntervalMs);
  const currentRange = Math.min(mmCfg.maxRange, mmCfg.initialRange + steps * mmCfg.expandStep);

  callbacks.onQueueUpdate({
    active: true,
    modeId,
    elapsedMs,
    range: currentRange,
    aiFillReady: queueState.aiOffered
  });

  let poolSnap;
  try {
    poolSnap = await fbDb.ref(`matchmaking/${modeId}`).once('value');
  } catch (_) {
    return;
  }
  if (!poolSnap.exists() || !queueState.active || queueState.claiming) return;

  const pool = poolSnap.val();
  const selfNode = pool[uid];
  if (selfNode && selfNode.status === 'matched' && selfNode.roomId) {
    const targetRoomId = selfNode.roomId;
    await leaveQueue();
    await enterRankedRoom(targetRoomId, modeId);
    return;
  }

  const foundRoom = await findActiveRankedRoom();
  if (foundRoom && queueState.active) {
    await leaveQueue();
    await enterRankedRoom(foundRoom.roomId, foundRoom.modeId);
    return;
  }

  const candidates = [];
  for (const [candUid, data] of Object.entries(pool)) {
    if (!data) continue;

    if (candUid !== uid) {
      const lastBeat = Number(data.heartbeatAt || data.joinedAt || 0);
      if (!lastBeat || now - lastBeat > QUEUE_STALE_MS) {
        continue;
      }
    }

    const isAvailable =
      data.status === 'waiting' ||
      (data.status === 'matched' && data.lockExpiresAt > 0 && data.lockExpiresAt < now);
    if (!isAvailable) continue;
    if (Math.abs((data.score ?? 1000) - myScore) > currentRange) continue;
    if (candUid !== uid && elapsedMs < 5_000 && recentOpponents.includes(candUid)) {
      continue;
    }
    candidates.push({ uid: candUid, ...data });
  }

  if (candidates.length < modeCfg.players) return;
  const me = candidates.find(c => c.uid === uid);
  if (!me) return;

  const others = candidates
    .filter(c => c.uid !== uid)
    .sort((a, b) => Math.abs(a.score - myScore) - Math.abs(b.score - myScore))
    .slice(0, modeCfg.players - 1);

  const group = [me, ...others];
  group.sort((a, b) => (a.uid < b.uid ? -1 : 1));
  if (group[0].uid !== uid) return;

  queueState.claiming = true;
  const roomId = generateRoomId(modeId);
  const lockedUids = [];

  try {
    const shuffled = fisherYatesShuffle(group);
    const clockCfg = CONFIG.CLOCKS[modeCfg.clockKey];
    const seats = {};
    shuffled.forEach((p, idx) => {
      seats[idx] = {
        uid: p.uid,
        name: p.name || '旅人',
        score: p.score ?? CONFIG.RATING.initialScore,
        timeLeftMs: clockCfg.initialMs,
        eliminated: false,
        ready: p.uid === uid,
        loadoutSnapshot: p.loadoutSnapshot || CONFIG.COSMETIC_SLOTS.defaults
      };
    });

    await fbDb.ref(`rooms_ranked/${roomId}`).set({
      meta: {
        mode: modeId,
        createdAt: ServerValue.TIMESTAMP,
        status: 'waiting_ready',
        winner: 0,
        endReason: null,
        finishedAt: 0
      },
      seats,
      state: {
        h: '',
        turn: 1,
        turnStartAt: 0,
        drawOfferBy: -1
      }
    });

    const lockOrder = [...group.filter(m => m.uid !== uid), me];
    const leaseUntil = getServerNow() + mmCfg.lockLeaseMs;

    for (const member of lockOrder) {
      const mRef = fbDb.ref(`matchmaking/${modeId}/${member.uid}`);
      let abortedByBusy = false;
      const tx = await mRef.transaction((cur) => {
        if (cur === null) return null;
        const canLock =
          cur.status === 'waiting' ||
          (cur.status === 'matched' && cur.lockExpiresAt > 0 && cur.lockExpiresAt < getServerNow());
        if (!canLock) {
          abortedByBusy = true;
          return undefined;
        }
        return {
          ...cur,
          status: 'matched',
          roomId,
          lockExpiresAt: leaseUntil
        };
      });

      const snapVal = tx.snapshot?.val();
      const lockedOk = tx.committed && !abortedByBusy && snapVal && snapVal.roomId === roomId;
      if (!lockedOk) {
        await rollbackMatch(modeId, roomId, lockedUids);
        if (member.uid === uid && snapVal?.status === 'matched' && snapVal.roomId) {
          queueState.claiming = false;
          await leaveQueue();
          await enterRankedRoom(snapVal.roomId, modeId);
        }
        return;
      }
      lockedUids.push(member.uid);
    }

    queueState.claiming = false;
    await leaveQueue();
    await enterRankedRoom(roomId, modeId);
  } catch (err) {
    console.warn('[Network] Match claim failed:', err);
    await rollbackMatch(modeId, roomId, lockedUids);
    if (String(err?.code || err?.message || '').includes('PERMISSION_DENIED')) {
      await leaveQueue();
      callbacks.onRoomError('Firebase 資料庫權限不足，無法寫入配對節點');
    }
  } finally {
    queueState.claiming = false;
  }
}

export async function enterRankedRoom(roomId, modeId) {
  if (!roomId || !fbDb) return;
  if (enteringRoomId === roomId) return;
  if (activeRoom.type === 'ranked' && activeRoom.id === roomId && activeRoom.ref) {
    return;
  }

  enteringRoomId = roomId;
  try {
    detachRoomListeners();
    const uid = getCurrentUid();
    const roomRef = fbDb.ref(`rooms_ranked/${roomId}`);
    let snap = await roomRef.once('value');
    if (!snap.exists()) {
      await new Promise(r => setTimeout(r, 250));
      snap = await roomRef.once('value');
    }
    if (!snap.exists()) {
      clearRankedSession();
      return;
    }

    const data = snap.val();
    const st = data.meta?.status;
    if (st === 'aborted' || st === 'finished') {
      clearRankedSession();
      return;
    }

    const resolvedMode = data.meta?.mode || modeId;
    const modeCfg = CONFIG.MODES[resolvedMode] || CONFIG.MODES.classic_1v1;
    let mySeat = -1;
    const seatUids = [];
    for (let i = 0; i < modeCfg.players; i++) {
      const s = data.seats?.[i];
      if (s?.uid) {
        seatUids.push(s.uid);
        if (s.uid === uid) mySeat = i;
      }
    }

    activeRoom = {
      type: 'ranked',
      id: roomId,
      modeId: resolvedMode,
      ref: roomRef,
      snapshot: data,
      mySeat,
      settledLocal: false,
      readyTimer: null,
      disconnectSeatRef: null
    };

    recordRecentOpponent(seatUids);
    const waitMs = queueState.joinedAt > 0 ? Math.max(0, getServerNow() - queueState.joinedAt) : 0;
    if (waitMs > 0) {
      trackMatchmaking({ matched: true, waitMs }).catch(() => {});
    }

    saveRankedSession(roomId, activeRoom.modeId);
    attachRoomListeners();

    if (mySeat >= 0 && data.meta?.status === 'waiting_ready') {
      await markSeatReady(roomRef, mySeat);
    }
  } finally {
    if (enteringRoomId === roomId) enteringRoomId = null;
  }
}

async function markSeatReady(roomRef, mySeat) {
  try {
    await roomRef.transaction((room) => {
      if (room === null) return null;
      if (!room.meta || room.meta.status !== 'waiting_ready') return undefined;
      if (!room.seats || !room.seats[mySeat]) return undefined;
      const alreadyReady = Boolean(room.seats[mySeat].ready);
      room.seats[mySeat].ready = true;
      const modeCfg = CONFIG.MODES[room.meta.mode];
      let allReady = true;
      for (let i = 0; i < modeCfg.players; i++) {
        if (!room.seats[i] || !room.seats[i].ready) {
          allReady = false;
          break;
        }
      }
      if (allReady) {
        room.meta.status = 'playing';
        room.state.turnStartAt = ServerValue.TIMESTAMP;
        return room;
      }
      return alreadyReady ? undefined : room;
    });
  } catch (_) {}

  if (activeRoom.readyTimer) clearTimeout(activeRoom.readyTimer);
  activeRoom.readyTimer = setTimeout(async () => {
    if (activeRoom.snapshot?.meta?.status === 'waiting_ready') {
      try {
        await roomRef.child('meta/status').transaction((st) => (st === 'waiting_ready' ? 'aborted' : undefined));
      } catch (_) {}
    }
  }, CONFIG.MATCHMAKING.readyTimeoutMs);
}

/* ==========================================================================
 * 三、 6 碼自訂房（自由選座、開局與再戰抽籤決定先後手順序）
 * ========================================================================== */

function generateCustomRoomCode() {
  const rawChars = CONFIG.MATCHMAKING?.customRoomCodeChars || SAFE_CODE_CHARS;
  const chars = rawChars.replace(/[^A-HJ-NP-Z2-9]/g, '') || SAFE_CODE_CHARS;
  const len = CONFIG.MATCHMAKING?.customRoomCodeLength || 6;
  let code = '';
  for (let i = 0; i < len; i++) {
    let idx = 0;
    if (typeof window !== 'undefined' && window.crypto && typeof window.crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      window.crypto.getRandomValues(buf);
      idx = buf[0] % chars.length;
    } else {
      idx = Math.floor(Math.random() * chars.length);
    }
    code += chars[idx];
  }
  return code;
}

export async function createCustomRoom(modeId = 'classic_1v1') {
  if (!fbDb) return { ok: false, reason: 'offline', error: '尚未連線至伺服器' };
  if (!isConnected && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, reason: 'offline', error: '目前無網路連線' };
  }

  const uid = getCurrentUid();
  const modeCfg = CONFIG.MODES[modeId];
  if (!uid || !modeCfg) {
    return { ok: false, reason: 'invalid', error: '尚未完成帳號初始化，請稍候再試' };
  }

  try {
    let roomCode = '';
    let roomRef = null;

    // 最多嘗試 5 次產生不重複的 6 位房號（允許覆寫超過 2 小時的舊空房）
    for (let attempt = 0; attempt < 5; attempt++) {
      const cand = generateCustomRoomCode();
      const candRef = fbDb.ref(`rooms_custom/${cand}`);
      const existingSnap = await candRef.once('value');
      if (!existingSnap.exists()) {
        roomCode = cand;
        roomRef = candRef;
        break;
      }
      const oldCreatedAt = Number(existingSnap.val()?.meta?.createdAt || 0);
      if (oldCreatedAt > 0 && Date.now() - oldCreatedAt > 2 * 3600 * 1000) {
        roomCode = cand;
        roomRef = candRef;
        break;
      }
    }

    if (!roomCode || !roomRef) {
      return { ok: false, reason: 'code_collision', error: '房號分配忙碌，請再點擊一次' };
    }

    await roomRef.set({
      meta: {
        mode: modeId,
        ep: 1,
        hostUid: uid,
        createdAt: ServerValue.TIMESTAMP,
        status: 'waiting',
        winner: 0,
        endReason: null
      },
      seats: {},
      state: {
        h: '',
        turn: 1,
        turnStartAt: 0,
        drawOfferBy: -1
      }
    });

    const joinRes = await joinCustomRoom(roomCode);
    if (!joinRes.ok) {
      return joinRes;
    }
    return { ok: true, roomCode };
  } catch (err) {
    console.warn('[Network] createCustomRoom failed:', err);
    return { ok: false, reason: 'create_failed', error: formatDbError(err) };
  }
}

export async function joinCustomRoom(rawCode) {
  if (!fbDb) return { ok: false, reason: 'offline', error: '尚未連線至伺服器' };
  if (!isConnected && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, reason: 'offline', error: '目前無網路連線' };
  }

  const roomCode = String(rawCode || '').trim().toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(roomCode)) {
    return { ok: false, reason: 'invalid_code', error: '房號格式錯誤（需為 6 位英數字）' };
  }

  try {
    detachRoomListeners();
    const roomRef = fbDb.ref(`rooms_custom/${roomCode}`);
    const snap = await roomRef.once('value');
    if (!snap.exists()) {
      return { ok: false, reason: 'not_found', error: '找不到該房間，請確認房號是否正確' };
    }

    const data = snap.val();
    const uid = getCurrentUid();
    const modeCfg = CONFIG.MODES[data.meta?.mode || 'classic_1v1'] || CONFIG.MODES.classic_1v1;
    let mySeat = -1;
    for (let i = 0; i < modeCfg.players; i++) {
      if (data.seats?.[i]?.uid === uid) {
        mySeat = i;
        break;
      }
    }

    activeRoom = {
      type: 'custom',
      id: roomCode,
      modeId: data.meta?.mode || 'classic_1v1',
      ref: roomRef,
      snapshot: data,
      mySeat,
      settledLocal: false,
      readyTimer: null,
      disconnectSeatRef: null
    };
    attachRoomListeners();
    return { ok: true, roomCode };
  } catch (err) {
    console.warn('[Network] joinCustomRoom failed:', err);
    return { ok: false, reason: 'join_failed', error: formatDbError(err) };
  }
}

export async function claimCustomSeat(seatIdx) {
  if (activeRoom.type !== 'custom' || !activeRoom.ref) return { ok: false };
  const uid = getCurrentUid();
  const user = getCurrentUser();
  const modeCfg = CONFIG.MODES[activeRoom.modeId];
  if (seatIdx < 0 || seatIdx >= modeCfg.players) return { ok: false };

  if (activeRoom.mySeat >= 0 && activeRoom.mySeat !== seatIdx) {
    await leaveCustomSeat();
  }

  try {
    const clockCfg = CONFIG.CLOCKS[modeCfg.clockKey];
    const seatRef = activeRoom.ref.child(`seats/${seatIdx}`);
    const tx = await seatRef.transaction((cur) => {
      if (cur && cur.uid && cur.uid !== uid) return undefined;
      return {
        uid,
        name: user?.profile?.name || '旅人',
        timeLeftMs: clockCfg.initialMs,
        eliminated: false,
        loadoutSnapshot: getLoadoutSnapshot()
      };
    });
    if (!tx.committed) return { ok: false, reason: 'seat_taken' };

    cancelCustomDisconnectHook();
    await seatRef.onDisconnect().remove();
    activeRoom.disconnectSeatRef = seatRef;
    activeRoom.mySeat = seatIdx;

    const startTx = await activeRoom.ref.transaction((room) => {
      if (room === null) return null;
      if (room.meta.status !== 'waiting') return undefined;
      const seatedList = [];
      for (let i = 0; i < modeCfg.players; i++) {
        if (!room.seats || !room.seats[i] || !room.seats[i].uid) {
          return undefined;
        }
        seatedList.push(room.seats[i]);
      }
      const shuffled = fisherYatesShuffle(seatedList);
      room.seats = {};
      shuffled.forEach((s, idx) => {
        room.seats[idx] = s;
      });
      room.meta.status = 'playing';
      room.state.turnStartAt = ServerValue.TIMESTAMP;
      return room;
    });

    if (startTx.committed) {
      cancelCustomDisconnectHook();
    }

    return { ok: true };
  } catch (err) {
    console.warn('[Network] claimCustomSeat failed:', err);
    return { ok: false, reason: 'seat_error', error: formatDbError(err) };
  }
}

export async function leaveCustomSeat() {
  if (activeRoom.type !== 'custom' || !activeRoom.ref || activeRoom.mySeat < 0) return;
  const seatRef = activeRoom.ref.child(`seats/${activeRoom.mySeat}`);
  cancelCustomDisconnectHook();
  try {
    await seatRef.onDisconnect().cancel();
    await seatRef.remove();
  } catch (_) {}
  activeRoom.mySeat = -1;
}

export async function restartCustomRoom() {
  if (activeRoom.type !== 'custom' || !activeRoom.ref || activeRoom.mySeat < 0) return;
  const modeCfg = CONFIG.MODES[activeRoom.modeId];
  const clockCfg = CONFIG.CLOCKS[modeCfg.clockKey];
  cancelCustomDisconnectHook();

  try {
    await activeRoom.ref.transaction((room) => {
      if (room === null) return null;
      room.meta.ep = (room.meta.ep || 1) + 1;
      room.meta.status = 'playing';
      room.meta.winner = 0;
      room.meta.endReason = null;

      const occupied = [];
      for (let i = 0; i < modeCfg.players; i++) {
        if (room.seats && room.seats[i] && room.seats[i].uid) {
          occupied.push({
            ...room.seats[i],
            timeLeftMs: clockCfg.initialMs,
            eliminated: false
          });
        }
      }
      const shuffled = fisherYatesShuffle(occupied);
      room.seats = {};
      shuffled.forEach((s, idx) => {
        room.seats[idx] = s;
      });

      room.state = {
        h: '',
        turn: 1,
        turnStartAt: ServerValue.TIMESTAMP,
        drawOfferBy: -1
      };
      return room;
    });
  } catch (err) {
    console.warn('[Network] restartCustomRoom failed:', err);
  }
}

/* ==========================================================================
 * 四、 全場公開棋鐘零流量插值計算
 * ========================================================================== */

export function getLiveClocks(roomSnapshot = activeRoom.snapshot) {
  if (!roomSnapshot || !roomSnapshot.seats) return [];
  const modeCfg = CONFIG.MODES[roomSnapshot.meta?.mode || 'classic_1v1'];
  const isPlaying = roomSnapshot.meta?.status === 'playing';
  const activeSeat = (roomSnapshot.state?.turn || 1) - 1;
  const turnStartAt = roomSnapshot.state?.turnStartAt || 0;
  const now = getServerNow();

  const clocks = [];
  for (let i = 0; i < modeCfg.players; i++) {
    const seat = roomSnapshot.seats[i];
    if (!seat) {
      clocks.push(0);
      continue;
    }
    if (seat.eliminated) {
      clocks.push(0);
    } else if (isPlaying && i === activeSeat && turnStartAt > 0) {
      const elapsed = Math.max(0, now - turnStartAt);
      clocks.push(Math.max(0, seat.timeLeftMs - elapsed));
    } else {
      clocks.push(seat.timeLeftMs);
    }
  }
  return clocks;
}

/* ==========================================================================
 * 五、 對局動作原子交易（落子、版本化超時仲裁、認輸、提和）
 * ========================================================================== */

export async function submitMove(cell) {
  if (!activeRoom.ref || activeRoom.mySeat < 0) return { ok: false, reason: 'not_seated' };
  const mySeat = activeRoom.mySeat;
  const myPlayer = mySeat + 1;
  let failReason = null;

  try {
    const tx = await activeRoom.ref.transaction((room) => {
      if (room === null) return null;
      if (room.meta?.status !== 'playing') {
        failReason = 'not_playing';
        return undefined;
      }
      const modeId = room.meta.mode;
      const modeCfg = CONFIG.MODES[modeId];
      const clockCfg = CONFIG.CLOCKS[modeCfg.clockKey];
      const h = room.state?.h || '';
      const rep = replayHistory(modeId, h);
      if (!rep.valid || rep.state.status !== 'playing' || rep.state.turn !== myPlayer) {
        failReason = 'not_your_turn';
        return undefined;
      }
      if (!isLegalMove(rep.state, cell)) {
        failReason = 'illegal_move';
        return undefined;
      }

      const seat = room.seats[mySeat];
      const elapsedMs = room.state.turnStartAt > 0 ? Math.max(0, getServerNow() - room.state.turnStartAt) : 0;
      const remainBeforeInc = seat.timeLeftMs - elapsedMs;
      if (remainBeforeInc <= 0) {
        failReason = 'timeout';
        return undefined;
      }

      seat.timeLeftMs = Math.min(clockCfg.capMs, remainBeforeInc + clockCfg.incrementMs);
      const nextH = h + encodeMove(cell);
      const nextRep = replayHistory(modeId, nextH);
      if (!nextRep.valid) {
        failReason = 'invalid_transition';
        return undefined;
      }

      room.state.h = nextH;
      room.state.turn = nextRep.state.turn;
      room.state.turnStartAt = ServerValue.TIMESTAMP;
      room.state.drawOfferBy = -1;

      if (nextRep.state.status === 'won' || nextRep.state.status === 'draw') {
        room.meta.status = 'finished';
        room.meta.winner = nextRep.state.winner;
        room.meta.endReason = nextRep.state.endReason;
        room.meta.finishedAt = ServerValue.TIMESTAMP;
      }
      return room;
    });

    return tx.committed ? { ok: true } : { ok: false, reason: failReason || 'tx_aborted' };
  } catch (err) {
    return { ok: false, reason: 'tx_error', error: formatDbError(err) };
  }
}

export async function claimTimeout(targetSeat, expectedHistoryLen) {
  if (!activeRoom.ref) return { ok: false };
  const targetPlayer = targetSeat + 1;

  try {
    const tx = await activeRoom.ref.transaction((room) => {
      if (room === null) return null;
      if (room.meta?.status !== 'playing') return undefined;
      const modeId = room.meta.mode;
      const modeCfg = CONFIG.MODES[modeId];
      const clockCfg = CONFIG.CLOCKS[modeCfg.clockKey];
      const h = room.state?.h || '';
      if (h.length !== expectedHistoryLen) return undefined;
      if (room.state.turn !== targetPlayer) return undefined;

      const seat = room.seats?.[targetSeat];
      if (!seat || seat.eliminated) return undefined;

      const elapsedMs = room.state.turnStartAt > 0 ? Math.max(0, getServerNow() - room.state.turnStartAt) : 0;
      const rep = replayHistory(modeId, h);
      if (!rep.valid) return undefined;

      if (rep.state.ply < modeCfg.players && elapsedMs >= clockCfg.abortMs + clockCfg.timeoutGraceMs) {
        room.meta.status = 'aborted';
        room.meta.endReason = 'abort_timeout';
        return room;
      }
      if (elapsedMs < seat.timeLeftMs + clockCfg.timeoutGraceMs) {
        return undefined;
      }

      seat.timeLeftMs = 0;
      if (modeCfg.timeoutPolicy === 'forfeit') {
        room.meta.status = 'finished';
        room.meta.winner = targetPlayer === 1 ? 2 : 1;
        room.meta.endReason = 'timeout';
        room.meta.finishedAt = ServerValue.TIMESTAMP;
        return room;
      }

      seat.eliminated = true;
      const nextH = h + encodeElimination(targetPlayer, 'timeout');
      const nextRep = replayHistory(modeId, nextH);
      if (!nextRep.valid) return undefined;

      room.state.h = nextH;
      room.state.turn = nextRep.state.turn;
      room.state.turnStartAt = ServerValue.TIMESTAMP;
      if (nextRep.state.status === 'won') {
        room.meta.status = 'finished';
        room.meta.winner = nextRep.state.winner;
        room.meta.endReason = 'timeout';
        room.meta.finishedAt = ServerValue.TIMESTAMP;
      }
      return room;
    });

    if (tx.committed && tx.snapshot.val()?.meta?.status === 'aborted' && activeRoom.mySeat === targetSeat) {
      await recordAbortPenalty(getServerNow());
    }
    return { ok: tx.committed };
  } catch (_) {
    return { ok: false };
  }
}

export async function resign() {
  if (!activeRoom.ref || activeRoom.mySeat < 0) return { ok: false };
  const mySeat = activeRoom.mySeat;
  const myPlayer = mySeat + 1;

  try {
    const tx = await activeRoom.ref.transaction((room) => {
      if (room === null) return null;
      if (room.meta?.status !== 'playing') return undefined;
      const modeId = room.meta.mode;
      const modeCfg = CONFIG.MODES[modeId];
      const seat = room.seats?.[mySeat];
      if (!seat || seat.eliminated) return undefined;

      if (modeCfg.players === 2) {
        room.meta.status = 'finished';
        room.meta.winner = myPlayer === 1 ? 2 : 1;
        room.meta.endReason = 'resign';
        room.meta.finishedAt = ServerValue.TIMESTAMP;
        return room;
      }

      seat.eliminated = true;
      const h = room.state?.h || '';
      const nextH = h + encodeElimination(myPlayer, 'resign');
      const nextRep = replayHistory(modeId, nextH);
      if (!nextRep.valid) return undefined;

      room.state.h = nextH;
      room.state.turn = nextRep.state.turn;
      room.state.turnStartAt = ServerValue.TIMESTAMP;
      if (nextRep.state.status === 'won') {
        room.meta.status = 'finished';
        room.meta.winner = nextRep.state.winner;
        room.meta.endReason = 'resign';
        room.meta.finishedAt = ServerValue.TIMESTAMP;
      }
      return room;
    });

    return { ok: tx.committed };
  } catch (_) {
    return { ok: false };
  }
}

export async function offerDraw() {
  if (!activeRoom.ref || activeRoom.mySeat < 0) return { ok: false };
  const modeCfg = CONFIG.MODES[activeRoom.modeId];
  if (!modeCfg.drawOfferAfter) return { ok: false };

  try {
    const tx = await activeRoom.ref.transaction((room) => {
      if (room === null) return null;
      if (room.meta?.status !== 'playing') return undefined;
      const rep = replayHistory(room.meta.mode, room.state?.h || '');
      if (!rep.valid || rep.state.ply < modeCfg.drawOfferAfter) return undefined;
      room.state.drawOfferBy = activeRoom.mySeat;
      return room;
    });

    return { ok: tx.committed };
  } catch (_) {
    return { ok: false };
  }
}

export async function respondDraw(accept) {
  if (!activeRoom.ref || activeRoom.mySeat < 0) return { ok: false };
  try {
    const tx = await activeRoom.ref.transaction((room) => {
      if (room === null) return null;
      if (room.meta?.status !== 'playing') return undefined;
      if (room.state.drawOfferBy < 0 || room.state.drawOfferBy === activeRoom.mySeat) return undefined;
      if (accept) {
        room.meta.status = 'finished';
        room.meta.winner = 0;
        room.meta.endReason = 'agreement';
        room.meta.finishedAt = ServerValue.TIMESTAMP;
      }
      room.state.drawOfferBy = -1;
      return room;
    });

    return { ok: tx.committed };
  } catch (_) {
    return { ok: false };
  }
}

/* ==========================================================================
 * 六、 房間監聽、雙向防弊攔截、主動回溯重連與結算銜接
 * ========================================================================== */

function attachRoomListeners() {
  if (!activeRoom.ref) return;
  activeRoom.ref.on('value', (snap) => {
    if (!snap.exists()) return;
    handleRoomSnapshot(snap.val());
  });
}

async function handleRoomSnapshot(roomData) {
  activeRoom.snapshot = roomData;
  const modeId = roomData.meta?.mode || activeRoom.modeId;
  const modeCfg = CONFIG.MODES[modeId] || CONFIG.MODES.classic_1v1;
  const h = roomData.state?.h || '';

  if (activeRoom.type === 'custom') {
    if (roomData.meta?.status === 'playing') {
      cancelCustomDisconnectHook();
    }
    const uid = getCurrentUid();
    let resolvedSeat = -1;
    for (let i = 0; i < modeCfg.players; i++) {
      if (roomData.seats?.[i]?.uid === uid) {
        resolvedSeat = i;
        break;
      }
    }
    activeRoom.mySeat = resolvedSeat;
  }

  const rep = replayHistory(modeId, h);
  if (!rep.valid) {
    clearRankedSession();
    callbacks.onRoomError('偵測到異常棋譜資料，已安全中止本局且不計分。');
    detachRoomListeners();
    return;
  }

  if (roomData.meta?.status === 'playing') {
    activeRoom.settledLocal = false;
    if (activeRoom.readyTimer) {
      clearTimeout(activeRoom.readyTimer);
      activeRoom.readyTimer = null;
    }
  }

  if (roomData.meta?.status === 'aborted') {
    clearRankedSession();
    callbacks.onRoomError('對手連線逾時或已取消，本局已自動結束（不計分）');
    detachRoomListeners();
    return;
  }

  callbacks.onRoomStateChange({
    roomType: activeRoom.type,
    roomId: activeRoom.id,
    modeId,
    mySeat: activeRoom.mySeat,
    roomData,
    engineState: rep.state,
    deltas: rep.deltas
  });

  if (
    roomData.meta?.status === 'finished' &&
    activeRoom.mySeat >= 0 &&
    !activeRoom.settledLocal
  ) {
    activeRoom.settledLocal = true;
    clearRankedSession();
    const liveClocks = getLiveClocks(roomData);
    const seatsArr = Array.from({ length: modeCfg.players }, (_, i) => roomData.seats?.[i] || null);
    const report = await settleMatch({
      matchId: activeRoom.type === 'ranked' ? activeRoom.id : `${activeRoom.id}_ep${roomData.meta.ep || 1}`,
      modeId,
      matchType: activeRoom.type === 'ranked' ? 'ranked' : 'custom',
      h,
      mySeat: activeRoom.mySeat,
      seats: seatsArr,
      winner: roomData.meta.winner || 0,
      endReason: roomData.meta.endReason || 'line',
      myRemainingMs: liveClocks[activeRoom.mySeat] || 0,
      serverNowMs: getServerNow()
    });
    callbacks.onMatchSettled(report);
  }
}

export function detachRoomListeners() {
  if (activeRoom.readyTimer) clearTimeout(activeRoom.readyTimer);
  cancelCustomDisconnectHook();

  if (
    activeRoom.type === 'ranked' &&
    activeRoom.ref &&
    activeRoom.snapshot?.meta?.status === 'waiting_ready'
  ) {
    const refToAbort = activeRoom.ref;
    clearRankedSession();
    refToAbort
      .child('meta/status')
      .transaction((st) => (st === 'waiting_ready' ? 'aborted' : undefined))
      .catch(() => {});
  }
  if (activeRoom.ref) {
    activeRoom.ref.off();
  }
  activeRoom = {
    type: null,
    id: null,
    modeId: null,
    ref: null,
    snapshot: null,
    mySeat: -1,
    settledLocal: false,
    readyTimer: null,
    disconnectSeatRef: null
  };
}

function saveRankedSession(roomId, modeId) {
  try {
    localStorage.setItem(STORAGE_KEY_RANKED, JSON.stringify({ roomId, modeId }));
  } catch (_) {}
}

function clearRankedSession() {
  try {
    localStorage.removeItem(STORAGE_KEY_RANKED);
  } catch (_) {}
}

function isRoomResumable(meta, now) {
  if (!meta) return false;
  const st = meta.status;
  const ageMs = meta.createdAt ? Math.max(0, now - meta.createdAt) : 0;
  if (st === 'waiting_ready') {
    return ageMs <= CONFIG.MATCHMAKING.readyTimeoutMs + 3_000;
  }
  if (st === 'playing') {
    return ageMs <= 20 * 60 * 1000;
  }
  return false;
}

async function findActiveRankedRoom() {
  if (!fbDb || !isConnected || activeRoom.ref) return null;
  const uid = getCurrentUid();
  if (!uid) return null;
  const now = getServerNow();

  try {
    const raw = localStorage.getItem(STORAGE_KEY_RANKED);
    if (raw) {
      const { roomId, modeId } = JSON.parse(raw);
      if (roomId) {
        const snap = await fbDb.ref(`rooms_ranked/${roomId}/meta`).once('value');
        const meta = snap.val();
        if (isRoomResumable(meta, now)) {
          return { roomId, modeId: meta.mode || modeId };
        }
      }
      clearRankedSession();
    }

    const recentSnap = await fbDb
      .ref('rooms_ranked')
      .orderByChild('meta/createdAt')
      .limitToLast(10)
      .once('value');
    if (recentSnap.exists()) {
      const rooms = [];
      recentSnap.forEach((child) => {
        rooms.push({ id: child.key, ...child.val() });
      });
      rooms.sort((a, b) => (b.meta?.createdAt || 0) - (a.meta?.createdAt || 0));
      for (const r of rooms) {
        if (!isRoomResumable(r.meta, now)) continue;
        const seatsArr = Object.values(r.seats || {});
        const mySeatObj = seatsArr.find(s => s && s.uid === uid && !s.eliminated);
        if (mySeatObj) {
          return { roomId: r.id, modeId: r.meta.mode };
        }
      }
    }
  } catch (_) {
    clearRankedSession();
  }
  return null;
}

export async function tryResumeRankedRoom() {
  const found = await findActiveRankedRoom();
  if (!found) return false;
  await enterRankedRoom(found.roomId, found.modeId);
  return true;
}
