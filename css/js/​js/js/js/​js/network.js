/**
 * 部件五：即時對戰網路與雙軌配對層 (js/network.js)
 * 版本：v1.0.2
 * - .info/serverTimeOffset 零誤差時間校正 + 切頁/重連全自動狀態同步（無手動同步鈕）
 * - 排位臨時匹配：階梯冷卻檢查、動態分差擴大、5 秒租約撮合、全員 ready 握手開局、逾時可選 AI 補位
 * - 自訂房隔離：6 碼房號、預設觀戰、自由選座、原地再戰
 * - 全場公開棋鐘零流量插值 (getLiveClocks) + expectedHistoryLen 版本化超時仲裁
 * - 遠端棋譜雙向 replayHistory 攔截 + 終局無縫交棒部件四獨立冪等結算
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

const SESSION_KEY_RANKED = 'fifo5x5_active_ranked_room';

let fbDb = null;
let ServerValue = null;

let serverOffsetMs = 0;
let isConnected = false;

// 事件回呼（由部件八註冊）
let callbacks = {
  onConnectionChange: () => {},
  onQueueUpdate: () => {},
  onAiFillOffer: () => {},
  onRoomStateChange: () => {},
  onMatchSettled: () => {},
  onRoomError: () => {}
};

// 排隊狀態
let queueState = {
  active: false,
  modeId: null,
  joinedAt: 0,
  ref: null,
  scanTimer: null,
  aiOfferTimer: null,
  aiOffered: false
};

// 近期對手冷卻紀錄（記憶體維護）
const recentOpponents = [];

// 當前房間狀態
let activeRoom = {
  type: null,       // 'ranked' | 'custom'
  id: null,         // roomId 或 6 碼 roomCode
  modeId: null,
  ref: null,
  snapshot: null,
  mySeat: -1,       // 0..2，觀戰者為 -1
  settledLocal: false,
  readyTimer: null
};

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

/**
 * 初始化網路層並掛載全域時間校正與自動同步監聽
 */
export function initNetwork(firebaseServices, eventCallbacks = {}) {
  callbacks = { ...callbacks, ...eventCallbacks };

  if (!firebaseServices || !firebaseServices.db) {
    isConnected = false;
    callbacks.onConnectionChange(false);
    return;
  }

  fbDb = firebaseServices.db;
  ServerValue = firebaseServices.ServerValue || { TIMESTAMP: Date.now() };

  // 1. 伺服器時間偏差校正
  fbDb.ref('.info/serverTimeOffset').on('value', (snap) => {
    serverOffsetMs = Number(snap.val() || 0);
  });

  // 2. 連線狀態監控與恢復自動同步
  fbDb.ref('.info/connected').on('value', (snap) => {
    const connected = snap.val() === true;
    const wasDisconnected = !isConnected && connected;
    isConnected = connected;
    callbacks.onConnectionChange(connected);

    if (wasDisconnected && activeRoom.ref) {
      forceResyncActiveRoom();
    }
  });

  // 3. 手機/分頁切回前景時自動拉取最新房間快照並校正棋鐘
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && activeRoom.ref && isConnected) {
        forceResyncActiveRoom();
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
 * 二、 排位臨時匹配（租約撮合 + 全員 Ready 握手開局）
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

/**
 * 加入排位臨時匹配佇列
 */
export async function joinQueue(modeId) {
  const uid = getCurrentUid();
  const user = getCurrentUser();
  const modeCfg = CONFIG.MODES[modeId];

  if (!fbDb || !isConnected || !uid || !user || !modeCfg) {
    return { ok: false, reason: 'offline_or_unready' };
  }

  // 1. 階梯式排隊冷卻前置檢查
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
    aiOfferTimer: null,
    aiOffered: false
  };

  // 寫入排隊節點並綁定斷線自動移除
  await qRef.onDisconnect().remove();
  await qRef.set({
    score: myScore,
    name: user.profile?.name || '旅人',
    loadoutSnapshot: getLoadoutSnapshot(),
    joinedAt: ServerValue.TIMESTAMP,
    status: 'waiting',
    roomId: null,
    lockExpiresAt: 0
  });

  // 監聽自身排隊節點是否被撮合成功
  qRef.on('value', async (snap) => {
    if (!queueState.active || !snap.exists()) return;
    const val = snap.val();
    if (val.status === 'matched' && val.roomId) {
      const targetRoomId = val.roomId;
      const targetMode = queueState.modeId;
      await leaveQueue();
      await enterRankedRoom(targetRoomId, targetMode);
    }
  });

  // 定期掃描候選人並擴大配對分差
  queueState.scanTimer = setInterval(() => {
    scanAndClaimMatch(modeId, myScore);
  }, CONFIG.MATCHMAKING.scanIntervalMs);

  // 等待逾時提供 AI 補位選項
  queueState.aiOfferTimer = setTimeout(() => {
    if (queueState.active && !queueState.aiOffered) {
      queueState.aiOffered = true;
      callbacks.onAiFillOffer(modeId);
    }
  }, CONFIG.MATCHMAKING.aiOfferAfterMs);

  callbacks.onQueueUpdate({ active: true, modeId, elapsedMs: 0, range: CONFIG.MATCHMAKING.initialRange });
  return { ok: true };
}

/**
 * 退出排位配對佇列
 */
export async function leaveQueue() {
  if (queueState.scanTimer) clearInterval(queueState.scanTimer);
  if (queueState.aiOfferTimer) clearTimeout(queueState.aiOfferTimer);

  const ref = queueState.ref;
  queueState = {
    active: false,
    modeId: null,
    joinedAt: 0,
    ref: null,
    scanTimer: null,
    aiOfferTimer: null,
    aiOffered: false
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

/**
 * 動態分差掃描 + 5 秒租約原子撮合
 */
async function scanAndClaimMatch(modeId, myScore) {
  if (!queueState.active || !fbDb) return;

  const uid = getCurrentUid();
  const modeCfg = CONFIG.MODES[modeId];
  const mmCfg = CONFIG.MATCHMAKING;
  const now = getServerNow();
  const elapsedMs = Math.max(0, now - queueState.joinedAt);

  const steps = Math.floor(elapsedMs / mmCfg.expandIntervalMs);
  const currentRange = Math.min(mmCfg.maxRange, mmCfg.initialRange + steps * mmCfg.expandStep);

  callbacks.onQueueUpdate({ active: true, modeId, elapsedMs, range: currentRange });

  const poolSnap = await fbDb.ref(`matchmaking/${modeId}`).once('value');
  if (!poolSnap.exists() || !queueState.active) return;

  const pool = poolSnap.val();
  const candidates = [];

  for (const [candUid, data] of Object.entries(pool)) {
    if (!data) continue;
    // 允許篩選 waiting 狀態，或鎖定租約已過期的殘留節點
    const isAvailable =
      data.status === 'waiting' ||
      (data.status === 'matched' && data.lockExpiresAt > 0 && data.lockExpiresAt < now);

    if (!isAvailable) continue;
    if (Math.abs((data.score ?? 1000) - myScore) > currentRange) continue;

    // 過濾近期重複對手（超過 10 秒後放寬冷卻避免冷門時段死等）
    if (candUid !== uid && elapsedMs < 10_000 && recentOpponents.includes(candUid)) {
      continue;
    }

    candidates.push({ uid: candUid, ...data });
  }

  if (candidates.length < modeCfg.players) return;

  // 依分數接近程度挑出所需人數（包含自己）
  const me = candidates.find(c => c.uid === uid);
  if (!me) return;

  const others = candidates
    .filter(c => c.uid !== uid)
    .sort((a, b) => Math.abs(a.score - myScore) - Math.abs(b.score - myScore))
    .slice(0, modeCfg.players - 1);

  const group = [me, ...others];
  // 由字典序最小 UID 擔任撮合發起方，降低並發競爭
  group.sort((a, b) => (a.uid < b.uid ? -1 : 1));
  if (group[0].uid !== uid) return;

  const roomId = generateRoomId(modeId);
  const leaseUntil = getServerNow() + mmCfg.lockLeaseMs;
  const lockedUids = [];

  // 依序透過 Transaction 鎖定所有參與者（附帶 5 秒租約）
  for (const member of group) {
    const mRef = fbDb.ref(`matchmaking/${modeId}/${member.uid}`);
    const tx = await mRef.transaction((cur) => {
      if (!cur) return undefined;
      const canLock =
        cur.status === 'waiting' ||
        (cur.status === 'matched' && cur.lockExpiresAt > 0 && cur.lockExpiresAt < getServerNow());
      if (!canLock) return undefined;

      return {
        ...cur,
        status: 'matched',
        roomId,
        lockExpiresAt: leaseUntil
      };
    });

    if (!tx.committed) {
      // 中途失敗：釋放已鎖定節點（若仍屬本 roomId）
      for (const lUid of lockedUids) {
        fbDb.ref(`matchmaking/${modeId}/${lUid}`).transaction((cur) => {
          if (cur && cur.roomId === roomId) {
            return { ...cur, status: 'waiting', roomId: null, lockExpiresAt: 0 };
          }
          return undefined;
        });
      }
      return;
    }
    lockedUids.push(member.uid);
  }

  // 全員鎖定成功 -> 隨機洗牌決定先後手並建立排位房
  const shuffled = [...group].sort(() => Math.random() - 0.5);
  const clockCfg = CONFIG.CLOCKS[modeCfg.clockKey];
  const seats = {};
  shuffled.forEach((p, idx) => {
    seats[idx] = {
      uid: p.uid,
      name: p.name || '旅人',
      score: p.score ?? CONFIG.RATING.initialScore,
      timeLeftMs: clockCfg.initialMs,
      eliminated: false,
      ready: false,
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
      h: '', // Patch v1.0.2：強制初始化為空字串
      turn: 1,
      turnStartAt: 0,
      drawOfferBy: -1
    }
  });
}

/**
 * 進入排位房並執行 Ready 握手
 */
export async function enterRankedRoom(roomId, modeId) {
  detachRoomListeners();
  if (!fbDb) return;

  const uid = getCurrentUid();
  const roomRef = fbDb.ref(`rooms_ranked/${roomId}`);
  const snap = await roomRef.once('value');
  if (!snap.exists()) {
    callbacks.onRoomError('找不到該排位房間');
    return;
  }

  const data = snap.val();
  const seatsArr = Object.values(data.seats || {});
  const mySeat = seatsArr.findIndex(s => s && s.uid === uid);

  activeRoom = {
    type: 'ranked',
    id: roomId,
    modeId: data.meta?.mode || modeId,
    ref: roomRef,
    snapshot: data,
    mySeat,
    settledLocal: false,
    readyTimer: null
  };

  recordRecentOpponent(seatsArr.map(s => s?.uid));
  saveRankedSession(roomId, activeRoom.modeId);
  attachRoomListeners();

  // 若處於 waiting_ready 階段且自己在座位上，送出 ready 握手
  if (mySeat >= 0 && data.meta?.status === 'waiting_ready') {
    await markSeatReady(roomRef, mySeat);
  }
}

async function markSeatReady(roomRef, mySeat) {
  await roomRef.transaction((room) => {
    if (!room || !room.meta || room.meta.status !== 'waiting_ready') return room;
    if (!room.seats || !room.seats[mySeat]) return room;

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
    }
    return room;
  });

  // 若逾時仍有人未握手，自動流局取消不扣正常玩家分
  activeRoom.readyTimer = setTimeout(async () => {
    if (activeRoom.snapshot?.meta?.status === 'waiting_ready') {
      await roomRef.child('meta/status').transaction((st) => (st === 'waiting_ready' ? 'aborted' : st));
    }
  }, CONFIG.MATCHMAKING.readyTimeoutMs);
}

/* ==========================================================================
 * 三、 6 碼自訂房（自由選座、觀戰、原地再戰）
 * ========================================================================== */

function generateCustomRoomCode() {
  const chars = CONFIG.MATCHMAKING.customRoomCodeChars;
  const len = CONFIG.MATCHMAKING.customRoomCodeLength;
  let code = '';
  for (let i = 0; i < len; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export async function createCustomRoom(modeId = 'classic_1v1') {
  if (!fbDb || !isConnected) return { ok: false, reason: 'offline' };
  const uid = getCurrentUid();
  const modeCfg = CONFIG.MODES[modeId];
  if (!uid || !modeCfg) return { ok: false, reason: 'invalid' };

  const roomCode = generateCustomRoomCode();
  const roomRef = fbDb.ref(`rooms_custom/${roomCode}`);

  await roomRef.set({
    meta: {
      mode: modeId,
      ep: 1,
      hostUid: uid,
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

  await joinCustomRoom(roomCode);
  return { ok: true, roomCode };
}

export async function joinCustomRoom(rawCode) {
  if (!fbDb || !isConnected) return { ok: false, reason: 'offline' };
  const roomCode = String(rawCode || '').trim().toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(roomCode)) {
    return { ok: false, reason: 'invalid_code' };
  }

  detachRoomListeners();
  const roomRef = fbDb.ref(`rooms_custom/${roomCode}`);
  const snap = await roomRef.once('value');
  if (!snap.exists()) {
    return { ok: false, reason: 'not_found' };
  }

  const data = snap.val();
  activeRoom = {
    type: 'custom',
    id: roomCode,
    modeId: data.meta?.mode || 'classic_1v1',
    ref: roomRef,
    snapshot: data,
    mySeat: -1, // 預設以觀戰者進入
    settledLocal: false,
    readyTimer: null
  };

  attachRoomListeners();
  return { ok: true, roomCode };
}

export async function claimCustomSeat(seatIdx) {
  if (activeRoom.type !== 'custom' || !activeRoom.ref) return { ok: false };
  const uid = getCurrentUid();
  const user = getCurrentUser();
  const modeCfg = CONFIG.MODES[activeRoom.modeId];
  if (seatIdx < 0 || seatIdx >= modeCfg.players) return { ok: false };

  // 若原本已佔其他座位先釋放
  if (activeRoom.mySeat >= 0 && activeRoom.mySeat !== seatIdx) {
    await leaveCustomSeat();
  }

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

  await seatRef.onDisconnect().remove();
  activeRoom.mySeat = seatIdx;

  // 若所有座位皆已坐滿且尚未開局，自動開始對局
  await activeRoom.ref.transaction((room) => {
    if (!room || room.meta.status !== 'waiting') return room;
    let full = true;
    for (let i = 0; i < modeCfg.players; i++) {
      if (!room.seats || !room.seats[i] || !room.seats[i].uid) {
        full = false;
        break;
      }
    }
    if (full) {
      room.meta.status = 'playing';
      room.state.turnStartAt = ServerValue.TIMESTAMP;
    }
    return room;
  });

  return { ok: true };
}

export async function leaveCustomSeat() {
  if (activeRoom.type !== 'custom' || !activeRoom.ref || activeRoom.mySeat < 0) return;
  const seatRef = activeRoom.ref.child(`seats/${activeRoom.mySeat}`);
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

  await activeRoom.ref.transaction((room) => {
    if (!room) return room;
    room.meta.ep = (room.meta.ep || 1) + 1;
    room.meta.status = 'playing';
    room.meta.winner = 0;
    room.meta.endReason = null;

    for (let i = 0; i < modeCfg.players; i++) {
      if (room.seats && room.seats[i]) {
        room.seats[i].timeLeftMs = clockCfg.initialMs;
        room.seats[i].eliminated = false;
      }
    }

    room.state = {
      h: '',
      turn: 1,
      turnStartAt: ServerValue.TIMESTAMP,
      drawOfferBy: -1
    };
    return room;
  });
}

/* ==========================================================================
 * 四、 全場公開棋鐘零流量插值計算
 * ========================================================================== */

/**
 * 供部件八 requestAnimationFrame 每幀呼叫，回傳所有座位的即時剩餘毫秒數
 */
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

/**
 * 送出合法落子並於同一交易內結算費雪加秒棋鐘
 */
export async function submitMove(cell) {
  if (!activeRoom.ref || activeRoom.mySeat < 0) return { ok: false, reason: 'not_seated' };
  const mySeat = activeRoom.mySeat;
  const myPlayer = mySeat + 1;

  let failReason = null;

  const tx = await activeRoom.ref.transaction((room) => {
    if (!room || room.meta?.status !== 'playing') {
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

    // 結算費雪加秒棋鐘（無單步強制上限）
    const seat = room.seats[mySeat];
    const elapsedMs = room.state.turnStartAt > 0 ? Math.max(0, getServerNow() - room.state.turnStartAt) : 0;
    const remainBeforeInc = seat.timeLeftMs - elapsedMs;
    if (remainBeforeInc <= 0) {
      failReason = 'timeout';
      return undefined;
    }

    seat.timeLeftMs = Math.min(clockCfg.capMs, remainBeforeInc + clockCfg.incrementMs);

    // 追加恰好 1 個落子字元並驗證新狀態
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
}

/**
 * 協作超時仲裁（Patch v1.0.2：使用 expectedHistoryLen 嚴格防止與合法落子競態）
 */
export async function claimTimeout(targetSeat, expectedHistoryLen) {
  if (!activeRoom.ref) return { ok: false };
  const targetPlayer = targetSeat + 1;

  const tx = await activeRoom.ref.transaction((room) => {
    if (!room || room.meta?.status !== 'playing') return undefined;

    const modeId = room.meta.mode;
    const modeCfg = CONFIG.MODES[modeId];
    const clockCfg = CONFIG.CLOCKS[modeCfg.clockKey];
    const h = room.state?.h || '';

    // 嚴格比對歷史長度版本與當前回合方，防止遲到請求誤殺新回合
    if (h.length !== expectedHistoryLen) return undefined;
    if (room.state.turn !== targetPlayer) return undefined;

    const seat = room.seats?.[targetSeat];
    if (!seat || seat.eliminated) return undefined;

    const elapsedMs = room.state.turnStartAt > 0 ? Math.max(0, getServerNow() - room.state.turnStartAt) : 0;

    // 1. 首輪流局檢查（ply < players 且超過 abortMs）
    const rep = replayHistory(modeId, h);
    if (!rep.valid) return undefined;

    if (rep.state.ply < modeCfg.players && elapsedMs >= clockCfg.abortMs + clockCfg.timeoutGraceMs) {
      room.meta.status = 'aborted';
      room.meta.endReason = 'abort_timeout';
      return room;
    }

    // 2. 正常總時長歸零驗證（加上 500ms 網路寬限緩衝）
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

    // 三人混戰：超時淘汰清盤，若剩 2 人則無縫續戰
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

  // 若自己觸發首輪流局，記錄階梯式排隊冷卻
  if (tx.committed && tx.snapshot.val()?.meta?.status === 'aborted' && activeRoom.mySeat === targetSeat) {
    await recordAbortPenalty(getServerNow());
  }

  return { ok: tx.committed };
}

/**
 * 主動認輸
 */
export async function resign() {
  if (!activeRoom.ref || activeRoom.mySeat < 0) return { ok: false };
  const mySeat = activeRoom.mySeat;
  const myPlayer = mySeat + 1;

  const tx = await activeRoom.ref.transaction((room) => {
    if (!room || room.meta?.status !== 'playing') return undefined;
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

    // 三人局認輸：追加認輸淘汰字元 '3'..'5' 清盤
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
}

/**
 * 1v1 提和與回應提和
 */
export async function offerDraw() {
  if (!activeRoom.ref || activeRoom.mySeat < 0) return { ok: false };
  const modeCfg = CONFIG.MODES[activeRoom.modeId];
  if (!modeCfg.drawOfferAfter) return { ok: false };

  const tx = await activeRoom.ref.transaction((room) => {
    if (!room || room.meta?.status !== 'playing') return undefined;
    const rep = replayHistory(room.meta.mode, room.state?.h || '');
    if (!rep.valid || rep.state.ply < modeCfg.drawOfferAfter) return undefined;
    room.state.drawOfferBy = activeRoom.mySeat;
    return room;
  });
  return { ok: tx.committed };
}

export async function respondDraw(accept) {
  if (!activeRoom.ref || activeRoom.mySeat < 0) return { ok: false };
  const tx = await activeRoom.ref.transaction((room) => {
    if (!room || room.meta?.status !== 'playing') return undefined;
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
}

/* ==========================================================================
 * 六、 房間監聽、雙向防弊攔截、斷線重連與結算銜接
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
  const h = roomData.state?.h || '';

  // 客戶端雙向合法性攔截：驗證遠端棋譜是否符合 FIFO 規則
  const rep = replayHistory(modeId, h);
  if (!rep.valid) {
    clearRankedSession();
    callbacks.onRoomError('偵測到異常棋譜資料，已安全中止本局且不計分。');
    detachRoomListeners();
    return;
  }

  if (roomData.meta?.status === 'playing' && activeRoom.readyTimer) {
    clearTimeout(activeRoom.readyTimer);
    activeRoom.readyTimer = null;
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

  // 終局處理：觸發個人獨立冪等結算（部件四）
  if (
    roomData.meta?.status === 'finished' &&
    activeRoom.mySeat >= 0 &&
    !activeRoom.settledLocal
  ) {
    activeRoom.settledLocal = true;
    clearRankedSession();

    const liveClocks = getLiveClocks(roomData);
    const seatsArr = Object.values(roomData.seats || {});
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
  } else if (roomData.meta?.status === 'aborted') {
    clearRankedSession();
  }
}

export function detachRoomListeners() {
  if (activeRoom.readyTimer) clearTimeout(activeRoom.readyTimer);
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
    readyTimer: null
  };
}

function saveRankedSession(roomId, modeId) {
  try {
    sessionStorage.setItem(SESSION_KEY_RANKED, JSON.stringify({ roomId, modeId }));
  } catch (_) {}
}

function clearRankedSession() {
  try {
    sessionStorage.removeItem(SESSION_KEY_RANKED);
  } catch (_) {}
}

/**
 * 網頁重新整理或斷線重連後，檢查並無縫接回進行中的排位房
 */
export async function tryResumeRankedRoom() {
  if (!fbDb || !isConnected) return false;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY_RANKED);
    if (!raw) return false;
    const { roomId, modeId } = JSON.parse(raw);
    if (!roomId) return false;

    const snap = await fbDb.ref(`rooms_ranked/${roomId}/meta/status`).once('value');
    const st = snap.val();
    if (st === 'playing' || st === 'waiting_ready') {
      await enterRankedRoom(roomId, modeId);
      return true;
    }
    clearRankedSession();
  } catch (_) {}
  return false;
}

