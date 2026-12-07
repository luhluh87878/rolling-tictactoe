/**
 * 部件七：多系統即時排行榜、社群商店與大師級完整棋盤覆盤中心 (js/hub.js)
 * 版本：v5.3.5
 * - 完整匯出 initHub / mountHub / unmountHub / getUnclaimedRewardCount
 * - 支援人機對戰（單機 AI 與排位補位 AI）雙方覆盤分頁顯示「你 vs AI」，並標註不計入平均評分
 * - 統一事件委派綁定覆盤抽屜所有互動按鈕，解決行動裝置觸控失效與重繪掉監聽問題
 */

import { CONFIG, getTaiwanDateKey } from './config.js';
import { replayHistory, getDoomedCell, getLegalMoves, getWinningMoves } from './engine.js';
import {
  subscribeAccount,
  getCurrentUid,
  getCurrentUser,
  getTierByScore,
  getDailyTasksForDate,
  buyCosmetic,
  equipCosmetic,
  claimTaskReward,
  claimAchievement,
  updateNickname,
  linkGoogleAccount,
  signInWithGoogleDirect,
  switchToExistingGoogleCredential,
  syncLeaderboards
} from './account.js';
import {
  COSMETIC_REGISTRY,
  getCosmeticItem,
  getCosmeticsBySlot,
  resolvePieceSVG,
  playVanishEffect,
  applyBoardTheme,
  renderWinLine,
  clearWinLine,
  renderIdentityBadge
} from './cosmetics.js';
import {
  THEME_CATALOG,
  renderThemePreviewBoard
} from './catalog_env.js';
import {
  play as playSfx,
  previewPack,
  getAudioSettings,
  setMuted,
  setMasterVolume
} from './audio.js';
import { trackShopAction } from './telemetry.js';

let fbDb = null;
let deps = {
  getServerNow: () => Date.now(),
  requestPostAnalysis: null,
  cancelPostAnalysis: () => {},
  getCleanView: () => false,
  onCleanViewChange: () => {},
  onBadgeCountChange: () => {},
  onToast: () => {}
};

let activeTab = null;
let mountEl = null;
let unsubscribeAccount = null;

const boardCache = new Map();
let activeBoardId = 'rank_1v1';
let lastRefreshClickAt = 0;
let lastCalibratedKey = '';

const SHOP_SLOTS = [
  { id: 'piece', label: '棋子' },
  { id: 'vanish', label: '消失特效' },
  { id: 'line', label: '勝利光束' },
  { id: 'frame', label: '名牌框' },
  { id: 'theme', label: '棋盤主題' },
  { id: 'audio', label: '音效' }
];
const RARITY_LABEL = { common: '普通', rare: '稀有', epic: '史詩' };

let activeShopSlot = 'piece';
let selectedShopItemId = 'piece_default';
let previewingThemeId = null;
let shopTxBusy = false;

let activeProfileSubTab = 'overview';
let dailyCountdownTimer = null;
let pendingGoogleConflict = null;
let authActionBusy = false;

function createEmptyBranchState() {
  return {
    active: false,
    type: null,
    step: 0,
    steps: [],
    outcome: '',
    depthReached: 0,
    estimated: false,
    depthNote: '',
    definition: '',
    inflectionStep: 1
  };
}

let replayState = {
  open: false,
  matchId: null,
  record: null,
  playerCount: 2,
  seatDisplayNames: {},
  timeline: [],
  deltas: [],
  step: 0,
  playing: false,
  playTimer: null,
  analyzing: false,
  analysisProgress: 0,
  analysisToken: 0,
  hasTriggeredAnalysis: false,
  analysisCache: {},
  targetPlayer: 1,
  commentaryExpanded: true,
  branch: createEmptyBranchState()
};

function isAiMatchRecord(record) {
  if (!record) return false;
  if (record.isAiMatch === true) return true;
  if (record.matchType === 'ai_fill' || record.matchType === 'local_ai') return true;
  const id = String(record.id || '');
  if (id.startsWith('aifill_') || id.startsWith('localai_')) return true;
  if (Array.isArray(record.oppNames) && record.oppNames.some((n) => /^AI\b/i.test(String(n || '').trim()))) {
    return true;
  }
  return false;
}

function getThemeStyleTag(themeId) {
  if (themeId === 'theme_obsidian') return '經典競技風';
  return THEME_CATALOG.find(t => t.id === themeId)?.styleTag || '';
}

export function initHub(firebaseServices, injectedDeps = {}) {
  fbDb = firebaseServices?.db || null;
  deps = { ...deps, ...injectedDeps };
  if (unsubscribeAccount) unsubscribeAccount();
  unsubscribeAccount = subscribeAccount((user) => {
    const badgeCount = getUnclaimedRewardCount(user, deps.getServerNow());
    deps.onBadgeCountChange(badgeCount);

    let identityChanged = false;
    if (user && fbDb) {
      const uid = getCurrentUid() || '';
      const boundFlag = user.profile?.isAnon === false ? 'google' : 'anon';
      const calibKey = `${uid}_${boundFlag}`;
      if (lastCalibratedKey !== calibKey) {
        lastCalibratedKey = calibKey;
        identityChanged = true;
        boardCache.clear();
        syncLeaderboards(user, Object.keys(CONFIG.LEADERBOARDS), deps.getServerNow()).catch(() => {});
      }
    }

    if (!activeTab || !mountEl) return;
    if (activeTab === 'profile' && (replayState.open || activeProfileSubTab === 'history')) return;
    if (activeTab === 'ranks' && !identityChanged) return;

    renderCurrentTab();
  });
}

export function getUnclaimedRewardCount(user, serverNowMs = Date.now()) {
  if (!user) return 0;
  let count = 0;
  const dateKey = getTaiwanDateKey(serverNowMs);
  const activeTasks = getDailyTasksForDate(dateKey);
  const dayTasks = user.daily?.[dateKey]?.tasks || {};
  for (const t of activeTasks) {
    const rec = dayTasks[t.id];
    if (rec && !rec.claimed && rec.progress >= t.targetCount) count++;
  }
  const achs = user.achievements || {};
  for (const ach of CONFIG.ACHIEVEMENTS) {
    const rec = achs[ach.id];
    if (rec && !rec.claimed) count++;
  }
  return count;
}

export function mountHub(tabId, containerEl) {
  if (activeTab === tabId && mountEl === containerEl) return;
  unmountHub();
  activeTab = tabId;
  mountEl = containerEl;
  renderCurrentTab();
}

export function unmountHub() {
  stopDailyCountdown();
  closeReplayDrawer(false);
  revertThemePreviewIfNeeded();
  activeTab = null;
  mountEl = null;
}

function renderCurrentTab() {
  if (!mountEl || !activeTab) return;
  if (activeTab === 'ranks') renderRanksView();
  else if (activeTab === 'shop') renderShopView();
  else if (activeTab === 'profile') renderProfileView();
}

/* ---------- 排行榜視圖 ---------- */
function getBoardEligibilityHint(boardId) {
  if (boardId === 'rank_1v1') return '需完成 5 場雙人線上排位賽';
  if (boardId === 'rank_3p') return '需完成 5 場三人線上排位賽';
  if (boardId === 'daily_puzzle') return '需通關至少 1 次每日殘局';
  if (boardId === 'winrate') return '需累積 15 場線上排位賽';
  if (boardId === 'streak') return '需在排位賽達成至少 2 連勝';
  if (boardId === 'wealth') return '需在商店收藏至少 1 件造型';
  return '累積戰績即可入榜';
}

async function fetchLeaderboardRows(boardId, forceRefresh = false) {
  const cached = boardCache.get(boardId);
  const now = Date.now();
  if (!forceRefresh && cached && now - cached.fetchedAt < CONFIG.HUB.cacheTtlMs) {
    return cached.rows;
  }
  if (!fbDb) return [];
  const snap = await fbDb
    .ref(`leaderboards/${boardId}`)
    .orderByChild('sortScore')
    .limitToLast(CONFIG.HUB.topLimit * 2)
    .once('value');
  const rows = [];
  if (snap.exists()) {
    snap.forEach((child) => {
      const val = child.val();
      if (!val || val.isGoogle !== true) return;
      if (boardId === 'wealth' && (val.ownedCount || 0) < (CONFIG.LEADERBOARDS.wealth.minOwned ?? 1)) {
        return;
      }
      rows.push({ uid: child.key, ...val });
    });
  }
  rows.sort((a, b) => {
    const diff = (b.sortScore || 0) - (a.sortScore || 0);
    if (diff !== 0) return diff;
    if (boardId === 'wealth') {
      if ((b.ownedCount || 0) !== (a.ownedCount || 0)) return (b.ownedCount || 0) - (a.ownedCount || 0);
      if ((b.coins || 0) !== (a.coins || 0)) return (b.coins || 0) - (a.coins || 0);
    }
    if (boardId === 'daily_puzzle') {
      if ((b.currentStreak || 0) !== (a.currentStreak || 0)) return (b.currentStreak || 0) - (a.currentStreak || 0);
      if ((b.totalSolved || 0) !== (a.totalSolved || 0)) return (b.totalSolved || 0) - (a.totalSolved || 0);
      if ((a.avgClearTimeMs || 0) !== (b.avgClearTimeMs || 0)) return (a.avgClearTimeMs || 0) - (b.avgClearTimeMs || 0);
    }
    if (boardId === 'winrate') {
      if ((b.games || 0) !== (a.games || 0)) return (b.games || 0) - (a.games || 0);
    }
    return (a.updatedAt || 0) - (b.updatedAt || 0);
  });
  const trimmed = rows.slice(0, CONFIG.HUB.topLimit);
  boardCache.set(boardId, { rows: trimmed, fetchedAt: now });
  return trimmed;
}

async function renderRanksView(forceRefresh = false) {
  if (!mountEl) return;
  const boards = Object.values(CONFIG.LEADERBOARDS);
  mountEl.innerHTML = `
    <div class="hub-view hub-ranks">
      <div class="hub-tabs-bar">
        ${boards.map(b => `
          <button class="hub-tab-btn ${b.id === activeBoardId ? 'active' : ''}" data-board="${b.id}">
            ${escapeHtml(b.label)}
          </button>
        `).join('')}
      </div>
      <div class="ranks-toolbar">
        <span class="ranks-meta">僅限 Google 綁定玩家 · 前 ${CONFIG.HUB.topLimit} 名</span>
        <button class="btn-ghost btn-sm" id="btn-ranks-refresh">重新整理</button>
      </div>
      <div class="ranks-list" id="ranks-list-body">
        <div class="hub-loading">載入即時榜單中…</div>
      </div>
      <div class="ranks-sticky-self" id="ranks-sticky-self"></div>
    </div>
  `;

  mountEl.querySelectorAll('[data-board]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      activeBoardId = btn.dataset.board;
      renderRanksView(false);
    });
  });

  mountEl.querySelector('#btn-ranks-refresh')?.addEventListener('click', async () => {
    const now = Date.now();
    const remain = CONFIG.HUB.refreshCooldownMs - (now - lastRefreshClickAt);
    if (remain > 0) {
      deps.onToast(`請稍候 ${Math.ceil(remain / 1000)} 秒再重新整理`);
      return;
    }
    playSfx('ui_click');
    lastRefreshClickAt = now;
    const u = getCurrentUser();
    if (u) await syncLeaderboards(u, Object.keys(CONFIG.LEADERBOARDS), deps.getServerNow()).catch(() => {});
    renderRanksView(true);
  });

  try {
    const rows = await fetchLeaderboardRows(activeBoardId, forceRefresh);
    if (activeTab !== 'ranks' || !mountEl) return;
    populateRanksList(activeBoardId, rows);
  } catch (_) {
    const body = mountEl?.querySelector('#ranks-list-body');
    if (body) body.innerHTML = `<div class="hub-empty">離線或無法取得排行榜資料</div>`;
  }
}

function populateRanksList(boardId, rows) {
  const listEl = mountEl?.querySelector('#ranks-list-body');
  const selfEl = mountEl?.querySelector('#ranks-sticky-self');
  if (!listEl || !selfEl) return;
  const myUid = getCurrentUid();
  const user = getCurrentUser();
  const totalCatalog = COSMETIC_REGISTRY.filter(c => c.unlockType === 'shop').length;

  if (rows.length === 0) {
    listEl.innerHTML = `<div class="hub-empty">尚無已綁定 Google 玩家達成入榜門檻</div>`;
  } else {
    listEl.innerHTML = rows.map((row, idx) => {
      const rank = idx + 1;
      const isMe = row.uid === myUid;
      const badge = renderIdentityBadge(row.name, row.frame);
      const metricsHtml = formatBoardMetrics(boardId, row, totalCatalog);
      return `
        <div class="rank-row ${isMe ? 'is-self' : ''}">
          <div class="rank-num">#${rank}</div>
          <div class="rank-player">${badge}</div>
          <div class="rank-metrics">${metricsHtml}</div>
        </div>
      `;
    }).join('');
  }
  selfEl.innerHTML = buildStickySelfBar(boardId, rows, myUid, user);
  selfEl.querySelector('#btn-rank-go-bind')?.addEventListener('click', () => {
    playSfx('ui_click');
    activeProfileSubTab = 'overview';
    const profileTabBtn = document.querySelector('[data-tab="profile"]');
    if (profileTabBtn) profileTabBtn.click();
    else mountHub('profile', mountEl);
  });
}

function formatBoardMetrics(boardId, row, totalCatalog) {
  if (boardId === 'rank_1v1' || boardId === 'rank_3p') {
    const tier = getTierByScore(row.sortScore || 0);
    return `<span class="metric-main">${row.sortScore} 分</span><span class="metric-sub">${tier.name} · ${row.wins || 0}勝 (${row.winRate || 0}%)</span>`;
  }
  if (boardId === 'daily_puzzle') {
    const avgSec = ((row.avgClearTimeMs || 0) / 1000).toFixed(1);
    return `<span class="metric-main">連解 ${row.currentStreak || 0} 天</span><span class="metric-sub">累計 ${row.totalSolved || 0} 題 · 均 ${avgSec}s</span>`;
  }
  if (boardId === 'winrate') {
    return `<span class="metric-main">${row.winRate || 0}%</span><span class="metric-sub">${row.games || 0}場 · 先${row.firstWinRate || 0}% / 後${row.secondWinRate || 0}%</span>`;
  }
  if (boardId === 'streak') {
    return `<span class="metric-main">最高 ${row.maxStreak || 0} 連勝</span><span class="metric-sub">${row.bestMode === 'ffa_3p' ? '三人' : '雙人'}</span>`;
  }
  const owned = row.ownedCount || 0;
  const coins = row.coins ?? row.totalEarned ?? 0;
  return `<span class="metric-main">造型 ${owned} / ${totalCatalog}</span><span class="metric-sub">持有 ${coins} 幣</span>`;
}

function buildStickySelfBar(boardId, rows, myUid, user) {
  if (!user) return `<div class="self-bar-inner">登入後顯示個人排名</div>`;
  if (user.profile?.isAnon !== false) {
    return `
      <div class="self-bar-inner">
        <span>未綁定 Google（不列入排行）</span>
        <button type="button" class="btn-primary btn-xs" id="btn-rank-go-bind">前往綁定</button>
      </div>
    `;
  }
  const myIdx = rows.findIndex(r => r.uid === myUid);
  if (myIdx >= 0) {
    return `<div class="self-bar-inner"><strong>我的排名：#${myIdx + 1}</strong><span>持續對戰衝刺榜首！</span></div>`;
  }
  return `<div class="self-bar-inner"><span>我的排名：尚未入榜</span><span>${getBoardEligibilityHint(boardId)}</span></div>`;
}

/* ---------- 商店視圖 ---------- */
function revertThemePreviewIfNeeded() {
  if (!previewingThemeId) return;
  previewingThemeId = null;
  applyBoardTheme(getCurrentUser()?.profile?.equipped?.theme || 'theme_obsidian');
}

function isItemOwned(user, item) {
  if (!item) return false;
  if (item.unlockType === 'free') return true;
  return Boolean(user?.wallet?.inventory?.[item.id]);
}

function renderShopView() {
  if (!mountEl) return;
  const user = getCurrentUser();
  const items = getCosmeticsBySlot(activeShopSlot);
  if (!items.some(i => i.id === selectedShopItemId)) {
    selectedShopItemId = items[0]?.id || 'piece_default';
  }
  const selectedItem = getCosmeticItem(selectedShopItemId) || items[0];
  const equippedId = user?.profile?.equipped?.[activeShopSlot] || CONFIG.COSMETIC_SLOTS.defaults[activeShopSlot];
  const coins = user?.wallet?.coins || 0;

  mountEl.innerHTML = `
    <div class="hub-view hub-shop">
      <div class="hub-tabs-bar">
        ${SHOP_SLOTS.map(s => `
          <button class="hub-tab-btn ${s.id === activeShopSlot ? 'active' : ''}" data-slot="${s.id}">
            ${s.label}
          </button>
        `).join('')}
      </div>
      <div class="shop-preview-card" id="shop-preview-stage"></div>
      <div class="shop-grid">
        ${items.map(item => {
          const owned = isItemOwned(user, item);
          const isEquipped = equippedId === item.id;
          const isSelected = selectedItem?.id === item.id;
          const rKey = item.rarity || 'common';
          const rarityHtml = item.unlockType === 'free'
            ? '<span class="rarity-tag common">預設</span>'
            : `<span class="rarity-tag ${rKey}">${RARITY_LABEL[rKey] || '普通'}</span>`;
          const styleTag = item.slot === 'theme' ? getThemeStyleTag(item.id) : '';
          const styleTagHtml = styleTag
            ? `<div style="font-size:10.5px;font-weight:700;color:var(--accent);">✦ ${escapeHtml(styleTag)}</div>`
            : '';
          const tag = isEquipped
            ? '<span class="shop-tag equipped">裝備中</span>'
            : owned
              ? '<span class="shop-tag owned">已擁有</span>'
              : `<span class="shop-tag price">${item.price} 幣</span>`;
          return `
            <button class="shop-item-card ${isSelected ? 'selected' : ''}" data-item="${item.id}">
              <div class="shop-item-head">
                <div class="shop-item-title">${escapeHtml(item.name)}</div>
                ${rarityHtml}
              </div>
              ${styleTagHtml}
              <div class="shop-item-desc">${escapeHtml(item.desc)}</div>
              <div>${tag}</div>
            </button>
          `;
        }).join('')}
      </div>
    </div>
  `;

  mountEl.querySelectorAll('[data-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      revertThemePreviewIfNeeded();
      activeShopSlot = btn.dataset.slot;
      selectedShopItemId = getCosmeticsBySlot(activeShopSlot)[0]?.id || '';
      renderShopView();
    });
  });

  mountEl.querySelectorAll('[data-item]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      selectedShopItemId = btn.dataset.item;
      trackShopAction({ action: 'preview', itemId: selectedShopItemId }).catch(() => {});
      renderShopView();
    });
  });

  renderShopPreviewStage(selectedItem, user, coins, equippedId);
}

function renderShopPreviewStage(item, user, coins, equippedId) {
  const stageEl = mountEl?.querySelector('#shop-preview-stage');
  if (!stageEl || !item) return;

  const owned = isItemOwned(user, item);
  const isEquipped = equippedId === item.id;
  let visualHtml = '';

  if (item.slot === 'piece') {
    visualHtml = `
      <div class="preview-pieces-row">
        ${[0, 1, 2].map(seatIdx => `
          <div class="preview-mini-cell p${seatIdx + 1}">
            <svg viewBox="0 0 60 60">${resolvePieceSVG(item.id, seatIdx)}</svg>
            <small>玩家 ${seatIdx + 1}</small>
          </div>
        `).join('')}
        <div class="preview-mini-cell p1 doomed">
          <svg viewBox="0 0 60 60">${resolvePieceSVG(item.id, 0)}</svg>
          <small>最舊虛線</small>
        </div>
      </div>
    `;
  } else if (item.slot === 'vanish') {
    const myPiece = user?.profile?.equipped?.piece || 'piece_default';
    visualHtml = `
      <div class="preview-vanish-box">
        <div class="preview-mini-cell p1" id="preview-vanish-cell">
          <svg viewBox="0 0 60 60" class="piece-slot">${resolvePieceSVG(myPiece, 0)}</svg>
        </div>
        <button class="btn-secondary btn-sm" id="btn-replay-vanish">重播消失特效</button>
      </div>
    `;
  } else if (item.slot === 'line') {
    visualHtml = `
      <div class="preview-line-box" style="flex-direction:column;">
        <div class="preview-line-stage" id="preview-line-stage">
          <div data-cell="0" style="position:absolute;left:14%;top:22%;width:10px;height:10px;"></div>
          <div data-cell="1" style="position:absolute;left:38%;top:40%;width:10px;height:10px;"></div>
          <div data-cell="2" style="position:absolute;left:62%;top:58%;width:10px;height:10px;"></div>
          <div data-cell="3" style="position:absolute;left:86%;top:76%;width:10px;height:10px;"></div>
          <svg class="winline-layer" id="preview-line-svg"></svg>
        </div>
        <button class="btn-secondary btn-sm" id="btn-replay-line">重播光束</button>
      </div>
    `;
  } else if (item.slot === 'frame') {
    visualHtml = `<div class="preview-identity-box" style="margin:12px 0;text-align:center;">${renderIdentityBadge(user?.profile?.name || '旅人', item.id)}</div>`;
  } else if (item.slot === 'theme') {
    const styleTag = getThemeStyleTag(item.id);
    visualHtml = `
      <div class="preview-theme-box" style="justify-content:space-between;gap:14px;">
        ${renderThemePreviewBoard(item.id)}
        <div style="display:flex;flex-direction:column;align-items:flex-start;gap:8px;flex:1;min-width:140px;">
          ${styleTag ? `<span style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:rgba(56,189,248,0.16);color:var(--accent);border:1px solid rgba(56,189,248,0.35);">✦ ${escapeHtml(styleTag)}</span>` : ''}
          <div style="font-size:11px;color:var(--text-muted);line-height:1.45;">
            預覽格線分隔、棋格材質與三色棋子對比度；點擊下方可即時套用全畫面預覽。
          </div>
          <button class="btn-secondary btn-sm" id="btn-toggle-theme-preview">
            ${previewingThemeId === item.id ? '還原目前主題' : '暫時套用預覽'}
          </button>
        </div>
      </div>
    `;
  } else if (item.slot === 'audio') {
    visualHtml = `
      <div class="preview-audio-box">
        <button class="btn-secondary btn-sm" data-audition="place" data-seat="0">P1 落子</button>
        <button class="btn-secondary btn-sm" data-audition="place" data-seat="1">P2 落子</button>
        <button class="btn-secondary btn-sm" data-audition="place" data-seat="2">P3 落子</button>
        <button class="btn-secondary btn-sm" data-audition="vanish" data-seat="0">試聽消失</button>
        <button class="btn-secondary btn-sm" data-audition="win" data-seat="0">試聽獲勝</button>
      </div>
    `;
  }

  let actionBtnHtml = '';
  if (isEquipped) {
    actionBtnHtml = `<button class="btn-primary" disabled>已裝備</button>`;
  } else if (owned) {
    actionBtnHtml = `<button class="btn-primary" id="btn-shop-action" data-act="equip">立即裝備</button>`;
  } else {
    const canAfford = coins >= item.price;
    actionBtnHtml = `
      <button class="btn-primary" id="btn-shop-action" data-act="buy" ${canAfford ? '' : 'disabled'}>
        ${canAfford ? `以 ${item.price} 時光幣購買` : `餘額不足（需 ${item.price} 幣）`}
      </button>
    `;
  }

  stageEl.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
      <div><h4>${escapeHtml(item.name)}</h4><p style="font-size:12px;color:var(--text-muted);">${escapeHtml(item.desc)}</p></div>
      <div style="font-size:12px;white-space:nowrap;">持有：<strong>${coins}</strong> 幣</div>
    </div>
    <div>${visualHtml}</div>
    <div style="text-align:center;">${actionBtnHtml}</div>
  `;

  stageEl.querySelector('#btn-replay-vanish')?.addEventListener('click', () => {
    const cell = stageEl.querySelector('#preview-vanish-cell');
    const svg = cell?.querySelector('svg');
    if (!cell || !svg) return;
    playSfx('vanish');
    playVanishEffect(cell, svg, item.id, { keepPieceAfter: true });
  });

  if (item.slot === 'line') {
    const stageBox = stageEl.querySelector('#preview-line-stage');
    const svg = stageEl.querySelector('#preview-line-svg');
    const replayBeam = () => {
      clearWinLine(svg);
      requestAnimationFrame(() => renderWinLine(svg, [0, 1, 2, 3], 1, item.id, stageBox));
    };
    replayBeam();
    stageEl.querySelector('#btn-replay-line')?.addEventListener('click', () => {
      playSfx('win');
      replayBeam();
    });
  }

  stageEl.querySelector('#btn-toggle-theme-preview')?.addEventListener('click', () => {
    playSfx('ui_click');
    if (previewingThemeId === item.id) revertThemePreviewIfNeeded();
    else { previewingThemeId = item.id; applyBoardTheme(item.id); }
    renderShopView();
  });

  stageEl.querySelectorAll('[data-audition]').forEach((btn) => {
    btn.addEventListener('click', () =>
      previewPack(item.spec.packId, btn.dataset.audition, Number(btn.dataset.seat || 0))
    );
  });

  const actBtn = stageEl.querySelector('#btn-shop-action');
  actBtn?.addEventListener('click', async () => {
    if (shopTxBusy) return;
    shopTxBusy = true;
    actBtn.disabled = true;
    try {
      if (actBtn.dataset.act === 'buy') {
        const res = await buyCosmetic(item.id, getCosmeticItem, deps.getServerNow());
        if (res.ok) {
          trackShopAction({ action: 'purchase', itemId: item.id, price: item.price }).catch(() => {});
          boardCache.delete('wealth');
          playSfx('win');
          deps.onToast(`成功購買【${item.name}】！`);
        } else {
          playSfx('blunder');
          deps.onToast(res.reason === 'insufficient_coins' ? '時光幣餘額不足' : '購買失敗，請稍後再試');
        }
      } else {
        const res = await equipCosmetic(item.slot, item.id, getCosmeticItem, deps.getServerNow());
        if (res.ok) {
          playSfx('ui_click');
          deps.onToast(`已裝備【${item.name}】`);
        } else {
          deps.onToast('裝備失敗，請確認已解鎖此造型');
        }
      }
    } finally {
      shopTxBusy = false;
      if (activeTab === 'shop') renderShopView();
    }
  });
}

/* ---------- 檔案、每日任務、純獎盃牆與歷史棋譜 ---------- */
function stopDailyCountdown() {
  if (dailyCountdownTimer) { clearInterval(dailyCountdownTimer); dailyCountdownTimer = null; }
}

function formatTimeUntilTaiwanMidnight(serverNowMs) {
  const twMs = serverNowMs + CONFIG.APP.timezoneOffsetHours * 3_600_000;
  const remainMs = 86_400_000 - (twMs % 86_400_000);
  const h = Math.floor(remainMs / 3_600_000);
  const m = Math.floor((remainMs % 3_600_000) / 60_000);
  const s = Math.floor((remainMs % 60_000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function renderProfileView() {
  if (!mountEl) return;
  stopDailyCountdown();
  const user = getCurrentUser();
  if (!user) {
    mountEl.innerHTML = `<div class="hub-loading">載入個人資料中…</div>`;
    return;
  }

  const subTabs = [
    { id: 'overview', label: '戰績設定' },
    { id: 'tasks', label: '每日任務' },
    { id: 'achievements', label: '🏆 獎盃牆' },
    { id: 'history', label: '歷史棋譜' }
  ];

  mountEl.innerHTML = `
    <div class="hub-view hub-profile">
      <div class="hub-tabs-bar">
        ${subTabs.map(t => `
          <button class="hub-tab-btn ${t.id === activeProfileSubTab ? 'active' : ''}" data-subtab="${t.id}">
            ${t.label}
          </button>
        `).join('')}
      </div>
      <div class="profile-body" id="profile-sub-body"></div>
      <div class="replay-drawer ${replayState.open ? 'open' : ''}" id="replay-drawer"></div>
    </div>
  `;

  mountEl.querySelectorAll('[data-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      activeProfileSubTab = btn.dataset.subtab;
      renderProfileView();
    });
  });

  const bodyEl = mountEl.querySelector('#profile-sub-body');
  if (activeProfileSubTab === 'overview') renderProfileOverview(bodyEl, user);
  else if (activeProfileSubTab === 'tasks') renderDailyTasksPanel(bodyEl, user);
  else if (activeProfileSubTab === 'achievements') renderAchievementsPanel(bodyEl, user);
  else if (activeProfileSubTab === 'history') renderHistoryPanel(bodyEl, user);

  if (replayState.open) {
    mountReplayDrawerShell();
    updateReplayDrawerUI();
  }
}

function renderProfileOverview(container, user) {
  const r1 = user.ratings?.r_1v1 || { score: 1000, games: 0, wins: 0, shield: 0, maxStreak: 0 };
  const r3 = user.ratings?.r_3p || { score: 1000, games: 0, wins: 0, shield: 0, maxStreak: 0 };
  const t1 = getTierByScore(r1.score);
  const t3 = getTierByScore(r3.score);
  const dp = user.stats?.dailyPuzzle || { currentStreak: 0, avgClearTimeMs: 0 };
  const st = user.stats || {};
  const firstWr = st.firstGames > 0 ? Math.round((st.firstWins / st.firstGames) * 100) : 0;
  const secondWr = st.secondGames > 0 ? Math.round((st.secondWins / st.secondGames) * 100) : 0;
  const audioSet = getAudioSettings();
  const cleanView = Boolean(deps.getCleanView());
  const isAnon = user.profile?.isAnon !== false;

  const conflictBanner = pendingGoogleConflict ? `
    <div style="margin-top:8px;padding:8px;border-radius:8px;background:var(--bg-cell);font-size:12px;">
      <p>此 Google 帳號已綁定既有紀錄，是否切換？</p>
      <div style="display:flex;gap:6px;margin-top:6px;">
        <button class="btn-primary btn-sm" id="btn-confirm-switch-google">切換帳號</button>
        <button class="btn-ghost btn-sm" id="btn-cancel-switch-google">保留訪客</button>
      </div>
    </div>
  ` : '';

  container.innerHTML = `
    <div class="profile-card">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        ${renderIdentityBadge(user.profile?.name, user.profile?.equipped?.frame)}
        <span style="font-size:11px;color:var(--text-muted);">${isAnon ? '匿名訪客' : 'Google 已綁定'}</span>
      </div>
      <div class="nickname-form">
        <input type="text" id="input-nickname" maxlength="16" autocomplete="off" value="${escapeHtml(user.profile?.name || '')}" placeholder="輸入 1~16 字暱稱"/>
        <button class="btn-secondary btn-sm" id="btn-save-nickname">更新暱稱</button>
      </div>
      ${isAnon ? `
        <div style="display:flex;gap:8px;margin-top:8px;">
          <button type="button" class="btn-primary btn-sm" id="btn-login-google" style="flex:1;">登入既有 Google</button>
          <button type="button" class="btn-secondary btn-sm" id="btn-link-google" style="flex:1;">綁定新 Google</button>
        </div>
      ` : ''}
      ${conflictBanner}
    </div>
    <div class="tier-cards-grid">
      <div class="tier-card">
        <div class="tier-head"><span>雙人天梯</span><strong style="color:var(${t1.colorVar})">${t1.name}</strong></div>
        <div class="tier-score">${r1.score} 分</div>
        <div class="tier-meta">場次 ${r1.games} · 勝率 ${r1.games ? Math.round((r1.wins / r1.games) * 100) : 0}%</div>
      </div>
      <div class="tier-card">
        <div class="tier-head"><span>三人混戰</span><strong style="color:var(${t3.colorVar})">${t3.name}</strong></div>
        <div class="tier-score">${r3.score} 分</div>
        <div class="tier-meta">場次 ${r3.games} · 勝率 ${r3.games ? Math.round((r3.wins / r3.games) * 100) : 0}%</div>
      </div>
    </div>
    <div class="profile-card stats-summary">
      <div><span>先手勝率</span><strong>${firstWr}%</strong></div>
      <div><span>後手勝率</span><strong>${secondWr}%</strong></div>
      <div><span>解謎連勝</span><strong>${dp.currentStreak} 天</strong></div>
      <div><span>平均通關</span><strong>${(dp.avgClearTimeMs / 1000).toFixed(1)}s</strong></div>
    </div>
    <div class="profile-card">
      <label class="setting-row">
        <span>純淨視角（隱藏對手特效與造型）</span>
        <input type="checkbox" id="chk-clean-view" ${cleanView ? 'checked' : ''}/>
      </label>
      <label class="setting-row">
        <span>靜音模式</span>
        <input type="checkbox" id="chk-audio-mute" ${audioSet.muted ? 'checked' : ''}/>
      </label>
      <label class="setting-row">
        <span>主音量 (${Math.round(audioSet.volume * 100)}%)</span>
        <input type="range" id="rng-audio-vol" min="0" max="1" step="0.05" value="${audioSet.volume}"/>
      </label>
    </div>
  `;

  container.querySelector('#btn-save-nickname')?.addEventListener('click', async () => {
    const res = await updateNickname(container.querySelector('#input-nickname')?.value, deps.getServerNow());
    if (res.ok) {
      boardCache.clear();
      playSfx('ui_click');
      deps.onToast('暱稱已更新');
    } else {
      deps.onToast('暱稱長度須為 1~16 字元');
    }
  });

  const loginBtn = container.querySelector('#btn-login-google');
  const linkBtn = container.querySelector('#btn-link-google');

  const setAuthBtnsDisabled = (disabled) => {
    if (loginBtn) loginBtn.disabled = disabled;
    if (linkBtn) linkBtn.disabled = disabled;
  };

  loginBtn?.addEventListener('click', async () => {
    if (authActionBusy) return;
    authActionBusy = true;
    setAuthBtnsDisabled(true);
    try {
      const res = await signInWithGoogleDirect();
      if (res.status === 'switched') {
        boardCache.clear();
        playSfx('win');
        deps.onToast('已登入 Google 帳號！');
        renderProfileView();
      } else if (res.status === 'redirecting') {
        deps.onToast('正在前往 Google 登入頁面…');
      } else {
        deps.onToast(res.message || 'Google 登入失敗');
      }
    } finally {
      authActionBusy = false;
      setAuthBtnsDisabled(false);
    }
  });

  linkBtn?.addEventListener('click', async () => {
    if (authActionBusy) return;
    authActionBusy = true;
    setAuthBtnsDisabled(true);
    try {
      const res = await linkGoogleAccount();
      if (res.status === 'linked') {
        boardCache.clear();
        playSfx('win');
        deps.onToast('Google 帳號綁定成功！');
        renderProfileView();
      } else if (res.status === 'conflict') {
        pendingGoogleConflict = res.credential;
        renderProfileView();
      } else if (res.status === 'redirecting') {
        deps.onToast('正在前往 Google 驗證頁面…');
      } else {
        deps.onToast(res.message || '綁定失敗');
      }
    } finally {
      authActionBusy = false;
      setAuthBtnsDisabled(false);
    }
  });

  container.querySelector('#btn-confirm-switch-google')?.addEventListener('click', async () => {
    if (authActionBusy) return;
    authActionBusy = true;
    const cred = pendingGoogleConflict;
    pendingGoogleConflict = null;
    try {
      const res = await switchToExistingGoogleCredential(cred);
      boardCache.clear();
      if (res.status === 'switched') {
        playSfx('win');
        deps.onToast('已切換至既有帳號');
        renderProfileView();
      } else if (res.status !== 'redirecting') {
        deps.onToast(res.message || '切換失敗');
      }
    } finally {
      authActionBusy = false;
    }
  });

  container.querySelector('#btn-cancel-switch-google')?.addEventListener('click', () => {
    pendingGoogleConflict = null;
    renderProfileView();
  });

  container.querySelector('#chk-clean-view')?.addEventListener('change', (e) => deps.onCleanViewChange(e.target.checked));
  container.querySelector('#chk-audio-mute')?.addEventListener('change', (e) => setMuted(e.target.checked));
  container.querySelector('#rng-audio-vol')?.addEventListener('input', (e) => setMasterVolume(parseFloat(e.target.value)));
}

function renderDailyTasksPanel(container, user) {
  const now = deps.getServerNow();
  const dateKey = getTaiwanDateKey(now);
  const activeTasks = getDailyTasksForDate(dateKey);
  const dayTasks = user.daily?.[dateKey]?.tasks || {};

  container.innerHTML = `
    <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted);margin-bottom:8px;">
      <span>今日任務（${dateKey}）</span>
      <span>重置倒數：<strong id="daily-reset-timer">${formatTimeUntilTaiwanMidnight(now)}</strong></span>
    </div>
    <div>
      ${activeTasks.map(t => {
        const rec = dayTasks[t.id] || { progress: 0, claimed: false };
        const pct = Math.min(100, Math.round((rec.progress / t.targetCount) * 100));
        const claimable = !rec.claimed && rec.progress >= t.targetCount;
        return `
          <div class="task-row">
            <div style="flex:1;">
              <div style="font-size:13px;font-weight:600;">${escapeHtml(t.label)}</div>
              <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
              <small style="color:var(--text-muted);">${rec.progress} / ${t.targetCount} · 獎勵 ${t.rewardCoins} 幣</small>
            </div>
            <button class="btn-sm ${claimable ? 'btn-primary' : 'btn-ghost'}" data-claim-task="${t.id}" ${claimable ? '' : 'disabled'}>
              ${rec.claimed ? '已領取' : claimable ? '領取' : '進行中'}
            </button>
          </div>
        `;
      }).join('')}
    </div>
  `;

  dailyCountdownTimer = setInterval(() => {
    const el = container.querySelector('#daily-reset-timer');
    if (el) el.textContent = formatTimeUntilTaiwanMidnight(deps.getServerNow());
  }, 1000);

  container.querySelectorAll('[data-claim-task]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await claimTaskReward(btn.dataset.claimTask, deps.getServerNow());
      if (res.ok) {
        boardCache.delete('wealth');
        playSfx('win');
        deps.onToast(`領取任務獎勵 +${res.grantedCoins} 時光幣`);
      }
    });
  });
}

function renderAchievementsPanel(container, user) {
  const userAchs = user.achievements || {};
  const unlockedList = CONFIG.ACHIEVEMENTS.filter(ach => Boolean(userAchs[ach.id]));

  if (unlockedList.length === 0) {
    container.innerHTML = `
      <div class="trophy-header">
        <span>🏆 已獲得獎盃</span>
        <strong>0 座</strong>
      </div>
      <div class="hub-empty">尚未獲得任何獎盃，快去對戰、連勝或挑戰每日解謎收集吧！</div>
    `;
    return;
  }

  container.innerHTML = `
    <div class="trophy-header">
      <span>🏆 已獲得獎盃</span>
      <strong>${unlockedList.length} 座</strong>
    </div>
    <div>
      ${unlockedList.map(ach => {
        const rec = userAchs[ach.id];
        const claimable = !rec.claimed;
        return `
          <div class="trophy-card">
            <span class="trophy-icon">🏆</span>
            <div class="trophy-main">
              <div>${escapeHtml(ach.desc)}</div>
              <div class="trophy-reward">獎勵 +${ach.rewardCoins} 時光幣</div>
            </div>
            <button class="btn-sm ${claimable ? 'btn-primary' : 'btn-ghost'}" data-claim-ach="${ach.id}" ${claimable ? '' : 'disabled'}>
              ${rec.claimed ? '已領取' : '領取'}
            </button>
          </div>
        `;
      }).join('')}
    </div>
  `;

  container.querySelectorAll('[data-claim-ach]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await claimAchievement(btn.dataset.claimAch, deps.getServerNow());
      if (res.ok) {
        boardCache.delete('wealth');
        playSfx('win');
        deps.onToast(`🏆 領取獎盃獎勵 +${res.grantedCoins} 時光幣`);
      }
    });
  });
}

function renderHistoryPanel(container, user) {
  const entries = Object.entries(user.history || {})
    .map(([id, rec]) => ({ id, ...rec }))
    .sort((a, b) => (b.ts || 0) - (a.ts || 0));

  if (entries.length === 0) {
    container.innerHTML = `<div class="hub-empty">尚無對戰紀錄，快去開啟第一場對局！</div>`;
    return;
  }

  container.innerHTML = entries.map(item => {
    const modeLabel = item.mode === 'ffa_3p' ? '三人' : '雙人';
    const resLabel = item.result === 'win' ? '勝' : item.result === 'draw' ? '和' : '負';
    const isAi = isAiMatchRecord(item);
    const deltaStr = isAi
      ? '練習'
      : (item.delta > 0 ? `+${item.delta}` : item.delta < 0 ? `${item.delta}` : '0');
    const dateStr = new Date(item.ts || Date.now()).toLocaleDateString('zh-TW');
    const oppText = Array.isArray(item.oppNames) ? item.oppNames.join(' / ') : '對手';
    return `
      <button type="button" class="history-row" data-replay-id="${escapeHtml(item.id)}">
        <strong>${resLabel}</strong>
        <div style="flex:1;">
          <div><strong>[${modeLabel}]</strong> vs ${escapeHtml(oppText)}</div>
          <small style="color:var(--text-muted);">${dateStr} · ${(item.h || '').length} 步${isAi ? ' · 點擊可雙向覆盤' : ''}</small>
        </div>
        <span>${deltaStr}</span>
      </button>
    `;
  }).join('');

  container.querySelectorAll('[data-replay-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      const rec = entries.find(e => e.id === btn.dataset.replayId);
      if (rec) openReplayDrawer(rec);
    });
  });
}

/* ==========================================================================
 * 歷史棋譜重播與宗師級完整棋盤覆盤抽屜（雙路線同步滑杆 + 簡潔順序標示 + 統一事件委派）
 * ========================================================================== */
const REPLAY_PLAYER_THEMES = {
  1: { name: '玩家 1', color: 'var(--p1-color)', bg: 'rgba(56, 189, 248, 0.13)', border: 'rgba(56, 189, 248, 0.55)' },
  2: { name: '玩家 2', color: 'var(--p2-color)', bg: 'rgba(251, 113, 133, 0.13)', border: 'rgba(251, 113, 133, 0.55)' },
  3: { name: '玩家 3', color: 'var(--p3-color)', bg: 'rgba(251, 191, 36, 0.13)', border: 'rgba(251, 191, 36, 0.55)' }
};
const SEAT_SYMBOLS = { 1: '✕', 2: '○', 3: '△' };
const COL_LABELS = ['A', 'B', 'C', 'D', 'E'];

function formatCellCoord(cell) {
  if (!Number.isInteger(cell) || cell < 0 || cell >= 25) return '';
  return `${COL_LABELS[cell % 5]}${Math.floor(cell / 5) + 1}`;
}

function parseCoordToCell(coordStr) {
  const clean = String(coordStr || '').trim().toUpperCase();
  if (clean.length < 2) return -1;
  const col = COL_LABELS.indexOf(clean[0]);
  const row = Number(clean.slice(1)) - 1;
  if (col < 0 || !Number.isInteger(row) || row < 0 || row >= 5) return -1;
  return row * 5 + col;
}

function computeStatePieceOrders(state) {
  if (!state) return new Array(25).fill(0);
  const orders = new Array(25).fill(0);
  const aliveArr = Array.isArray(state.alive) ? state.alive : [];
  const queuesArr = Array.isArray(state.queues) ? state.queues : [];
  for (let p = 1; p < aliveArr.length; p++) {
    if (!aliveArr[p]) continue;
    const q = Array.isArray(queuesArr[p]) ? queuesArr[p] : [];
    for (let idx = 0; idx < q.length; idx++) {
      orders[q[idx]] = idx + 1;
    }
  }
  return orders;
}

function computeStateThreats(state, targetPlayer) {
  if (!state || state.status !== 'playing') return { self: [], opp: [] };
  const legal = getLegalMoves(state);
  const aliveArr = Array.isArray(state.alive) ? state.alive : [];
  const selfSet = new Set();
  const oppSet = new Set();
  for (let p = 1; p < aliveArr.length; p++) {
    if (!aliveArr[p]) continue;
    const wins = getWinningMoves(state, p).filter(c => legal.includes(c));
    for (const c of wins) {
      if (p === targetPlayer) selfSet.add(c);
      else oppSet.add(c);
    }
  }
  return { self: Array.from(selfSet), opp: Array.from(oppSet) };
}

function renderInteractiveTokens(rawText) {
  const escaped = escapeHtml(rawText || '');
  return escaped
    .replace(/\{\{cell:([A-E][1-5])\|([^}]+)\}\}/g, (_, coord, label) => {
      return `<button type="button" class="token-cell-btn" data-pulse-coord="${coord}">${label}</button>`;
    })
    .replace(/\{\{step:(best|worst):(\d+)\|([^}]+)\}\}/g, (_, lineType, stepNum, label) => {
      return `<button type="button" class="token-step-btn" data-jump-line="${lineType}" data-jump-step="${stepNum}">${label}</button>`;
    });
}

function pulseBoardCell(coordStr) {
  const cellIdx = parseCoordToCell(coordStr);
  if (cellIdx < 0) return;
  const gridEl = mountEl?.querySelector('#replay-mini-grid');
  const cellEl = gridEl?.querySelector(`[data-rcell="${cellIdx}"]`);
  if (!cellEl) return;
  if (typeof cellEl.animate === 'function') {
    cellEl.animate(
      [
        { transform: 'scale(1)', boxShadow: '0 0 0 0 rgba(56, 189, 248, 0.9)' },
        { transform: 'scale(1.1)', boxShadow: '0 0 0 6px rgba(56, 189, 248, 0)' },
        { transform: 'scale(1)', boxShadow: '0 0 0 0 rgba(56, 189, 248, 0)' }
      ],
      { duration: 650, iterations: 2, easing: 'ease-out' }
    );
  }
}

function detectTargetPlayerFromRecord(record) {
  if (Number.isInteger(record.mySeat) && record.mySeat >= 0) {
    return record.mySeat + 1;
  }
  const user = getCurrentUser();
  const myName = user?.profile?.name || '';
  if (Array.isArray(record.seats) && myName) {
    const idx = record.seats.findIndex(s => s?.name === myName);
    if (idx >= 0) return idx + 1;
  }
  return 1;
}

function exitBranchPreview() {
  if (!replayState.branch?.active) return;
  stopReplayAuto();
  replayState.branch = createEmptyBranchState();
}

function enterBranchPreview(type, targetStep = 1, { syncStep = false, scrollToBoard = true } = {}) {
  if (!replayState.open || replayState.step <= 0) return;
  const report = replayState.analysisCache[replayState.targetPlayer];
  const moveAnalysis = report?.valid ? report.moves.find(m => m.ply === replayState.step) : null;
  const pv = type === 'best' ? moveAnalysis?.pvBest : moveAnalysis?.pvPlayed;
  if (!pv || !Array.isArray(pv.steps) || pv.steps.length === 0) return;

  stopReplayAuto();
  const rawStep = syncStep && replayState.branch.active ? replayState.branch.step : targetStep;
  const clampedStep = Math.max(0, Math.min(pv.steps.length, rawStep));

  if (syncStep && replayState.branch.active && rawStep > pv.steps.length) {
    deps.onToast(`此路線已於第 ${pv.steps.length} 步終局`);
  }

  replayState.branch = {
    active: true,
    type,
    step: clampedStep,
    steps: pv.steps,
    outcome: pv.outcome || '',
    depthReached: pv.depthReached || pv.steps.length,
    estimated: Boolean(pv.estimated),
    depthNote: pv.depthNote || `推演至第 ${pv.steps.length} 手`,
    definition: pv.definition || '',
    inflectionStep: pv.inflectionStep || 1
  };
  updateReplayDrawerUI();

  if (scrollToBoard) {
    const sheet = mountEl?.querySelector('#replay-drawer .drawer-sheet');
    if (sheet && typeof sheet.scrollTo === 'function') {
      sheet.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }
}

function openReplayDrawer(record) {
  closeReplayDrawer(false);
  const rep = replayHistory(record.mode, record.h || '', { recordTimeline: true });
  if (!rep.valid) { deps.onToast('該筆棋譜格式異常，無法重播'); return; }

  const playerCount = record.mode === 'ffa_3p' ? 3 : 2;
  const myPlayerNum = detectTargetPlayerFromRecord(record);
  const oppNames = Array.isArray(record.oppNames) ? record.oppNames : [];
  let oppCursor = 0;
  const seatDisplayNames = {};
  for (let p = 1; p <= playerCount; p++) {
    if (p === myPlayerNum) {
      seatDisplayNames[p] = `你 (P${p})`;
    } else {
      const oName = oppNames[oppCursor++] || `玩家 ${p}`;
      seatDisplayNames[p] = `${oName} (P${p})`;
    }
  }

  replayState = {
    open: true,
    matchId: record.id,
    record,
    playerCount,
    seatDisplayNames,
    timeline: rep.timeline,
    deltas: rep.deltas,
    step: 0,
    playing: false,
    playTimer: null,
    analyzing: false,
    analysisProgress: 0,
    analysisToken: 0,
    hasTriggeredAnalysis: false,
    analysisCache: {},
    targetPlayer: myPlayerNum,
    commentaryExpanded: true,
    branch: createEmptyBranchState()
  };

  mountReplayDrawerShell();
  updateReplayDrawerUI();
}

function closeReplayDrawer(rerender = true) {
  if (replayState.playTimer) clearInterval(replayState.playTimer);
  if (replayState.analyzing) deps.cancelPostAnalysis();
  replayState = {
    open: false, matchId: null, record: null, playerCount: 2, seatDisplayNames: {},
    timeline: [], deltas: [], step: 0,
    playing: false, playTimer: null, analyzing: false, analysisProgress: 0, analysisToken: 0,
    hasTriggeredAnalysis: false, analysisCache: {}, targetPlayer: 1,
    commentaryExpanded: true,
    branch: createEmptyBranchState()
  };
  if (rerender) {
    const drawer = mountEl?.querySelector('#replay-drawer');
    if (drawer) { drawer.classList.remove('open'); drawer.innerHTML = ''; }
  }
}

function setReplayActiveStep(n) {
  if (replayState.branch.active) {
    const maxB = replayState.branch.steps.length;
    replayState.branch.step = Math.max(0, Math.min(maxB, n));
  } else {
    const maxS = Math.max(0, replayState.timeline.length - 1);
    replayState.step = Math.max(0, Math.min(maxS, n));
  }
  updateReplayDrawerUI();
}

function toggleReplayAutoPlay() {
  if (replayState.branch.active) {
    const maxB = replayState.branch.steps.length;
    if (replayState.playing) {
      stopReplayAuto();
      updateReplayDrawerUI();
    } else {
      if (replayState.branch.step >= maxB) replayState.branch.step = 0;
      replayState.playing = true;
      replayState.playTimer = setInterval(() => {
        if (!replayState.branch.active || replayState.branch.step >= maxB) stopReplayAuto();
        else replayState.branch.step += 1;
        updateReplayDrawerUI();
      }, 950);
      updateReplayDrawerUI();
    }
    return;
  }

  const maxS = Math.max(0, replayState.timeline.length - 1);
  if (replayState.playing) {
    stopReplayAuto();
    updateReplayDrawerUI();
  } else {
    if (replayState.step >= maxS) replayState.step = 0;
    replayState.playing = true;
    replayState.playTimer = setInterval(() => {
      if (replayState.step >= maxS) stopReplayAuto();
      else replayState.step += 1;
      updateReplayDrawerUI();
    }, 800);
    updateReplayDrawerUI();
  }
}

function mountReplayDrawerShell() {
  const drawer = mountEl?.querySelector('#replay-drawer');
  if (!drawer || !replayState.open) return;
  drawer.classList.add('open');

  const maxStep = Math.max(0, replayState.timeline.length - 1);
  const tabsHtml = Array.from({ length: replayState.playerCount }, (_, idx) => {
    const p = idx + 1;
    const label = replayState.seatDisplayNames?.[p] || REPLAY_PLAYER_THEMES[p]?.name || `玩家 ${p}`;
    return `
      <button type="button" class="replay-seat-tab p${p}" data-seat-tab="${p}">
        <svg viewBox="0 0 60 60" class="replay-tab-icon">${resolvePieceSVG('piece_default', idx)}</svg>
        <span>${escapeHtml(label)}</span>
      </button>
    `;
  }).join('');

  drawer.innerHTML = `
    <div class="drawer-backdrop" id="replay-backdrop"></div>
    <div class="drawer-sheet replay-sheet-stable">
      <div class="replay-header-row">
        <h4 id="replay-title-text">棋譜重播與糾正（第 0 / ${maxStep} 手）</h4>
        <button type="button" class="btn-secondary btn-sm" id="btn-close-replay">✕ 關閉</button>
      </div>

      <div class="replay-seat-bar" id="replay-seat-bar">
        ${tabsHtml}
      </div>

      <div class="replay-branch-banner hidden" id="replay-branch-banner">
        <div style="display:flex;flex-direction:column;gap:2px;min-width:0;flex:1;">
          <span id="replay-branch-label">推演模式</span>
          <span id="replay-branch-depth" style="font-size:10.5px;opacity:0.88;"></span>
        </div>
        <button type="button" class="btn-secondary btn-xs" id="btn-exit-branch" style="flex-shrink:0;">↩ 返回實戰</button>
      </div>

      <div id="replay-route-switcher-slot"></div>

      <div class="replay-board-stage">
        <div class="replay-mini-grid" id="replay-mini-grid"></div>
        <div class="replay-loading-overlay hidden" id="replay-loading-overlay">
          <div class="replay-spinner" id="replay-spinner"></div>
          <div class="replay-loading-title" id="replay-loading-title">AI 宗師覆盤推演中…</div>
          <div class="replay-loading-pct" id="replay-loading-pct">0%</div>
          <div class="replay-loading-track">
            <div class="replay-loading-fill" id="replay-loading-fill" style="width:0%"></div>
          </div>
        </div>
      </div>

      <div id="replay-step-note-bar" style="font-size:11.5px;line-height:1.45;text-align:center;color:var(--text-primary);background:var(--bg-cell);border:1px solid var(--border-subtle);border-radius:8px;padding:6px 10px;">
        初始盤面（第 0 步）
      </div>

      <div class="replay-legend-strip" id="replay-legend-strip" style="flex-wrap:wrap;gap:6px 12px;">
        <span>角落 1~3 為落子順序（1 虛線＝下步消失）</span>
        <span><i class="legend-dot" style="background:#4ade80;"></i>我方聽牌</span>
        <span><i class="legend-dot dot-err"></i>敵方聽牌／失誤</span>
        <span><i class="legend-dot dot-best"></i>建議正解</span>
      </div>

      <div class="replay-scrubber-wrap">
        <input type="range" class="replay-slider" id="replay-slider" min="0" max="${maxStep}" value="0"/>
        <div class="replay-scrubber-marks" id="replay-scrubber-marks"></div>
      </div>

      <div class="replay-controls">
        <button type="button" class="btn-ghost btn-xs" id="rep-first" title="跳至起點">|&lt;</button>
        <button type="button" class="btn-ghost btn-sm" id="rep-prev">上一步</button>
        <button type="button" class="btn-primary btn-sm" id="rep-play">播放</button>
        <button type="button" class="btn-ghost btn-sm" id="rep-next">下一步</button>
        <button type="button" class="btn-ghost btn-xs" id="rep-last" title="跳至終局">&gt;|</button>
      </div>

      <div class="replay-analysis-panel" id="replay-analysis-panel"></div>
    </div>
  `;

  drawer.querySelector('#replay-slider').oninput = (e) => {
    stopReplayAuto();
    setReplayActiveStep(Number(e.target.value));
  };

  if (!drawer.dataset.delegated) {
    drawer.dataset.delegated = '1';
    drawer.addEventListener('click', (e) => {
      if (e.target.id === 'replay-backdrop') {
        if (!replayState.analyzing) closeReplayDrawer(true);
        return;
      }

      const btn = e.target.closest('button');
      if (!btn || !drawer.contains(btn)) return;

      if (btn.id === 'btn-close-replay') {
        closeReplayDrawer(true);
        return;
      }
      if (btn.id === 'btn-exit-branch') {
        playSfx('ui_click');
        exitBranchPreview();
        updateReplayDrawerUI();
        return;
      }
      if (btn.id === 'btn-run-analysis') {
        playSfx('ui_click');
        runReplayAnalysisForTarget();
        return;
      }
      if (btn.id === 'btn-toggle-commentary') {
        playSfx('ui_click');
        replayState.commentaryExpanded = !replayState.commentaryExpanded;
        updateReplayAnalysisPanel();
        return;
      }
      if (btn.id === 'btn-switch-route-best') {
        playSfx('ui_click');
        enterBranchPreview('best', 1, { syncStep: true, scrollToBoard: false });
        return;
      }
      if (btn.id === 'btn-switch-route-worst') {
        playSfx('ui_click');
        enterBranchPreview('played', 1, { syncStep: true, scrollToBoard: false });
        return;
      }
      if (btn.id === 'rep-first') {
        stopReplayAuto();
        setReplayActiveStep(0);
        return;
      }
      if (btn.id === 'rep-last') {
        stopReplayAuto();
        const maxN = replayState.branch.active
          ? replayState.branch.steps.length
          : Math.max(0, replayState.timeline.length - 1);
        setReplayActiveStep(maxN);
        return;
      }
      if (btn.id === 'rep-prev') {
        stopReplayAuto();
        const cur = replayState.branch.active ? replayState.branch.step : replayState.step;
        setReplayActiveStep(cur - 1);
        return;
      }
      if (btn.id === 'rep-next') {
        stopReplayAuto();
        const cur = replayState.branch.active ? replayState.branch.step : replayState.step;
        setReplayActiveStep(cur + 1);
        return;
      }
      if (btn.id === 'rep-play') {
        toggleReplayAutoPlay();
        return;
      }
      if (btn.dataset.seatTab) {
        const nextPlayer = Number(btn.dataset.seatTab);
        if (nextPlayer === replayState.targetPlayer) return;
        stopReplayAuto();
        exitBranchPreview();
        if (replayState.analyzing) {
          replayState.analysisToken += 1;
          replayState.analyzing = false;
          deps.cancelPostAnalysis();
        }
        replayState.targetPlayer = nextPlayer;
        if (replayState.hasTriggeredAnalysis && !replayState.analysisCache[nextPlayer]) {
          updateReplayDrawerUI();
          runReplayAnalysisForTarget();
        } else {
          const cached = replayState.analysisCache[nextPlayer];
          if (cached?.valid && replayState.step === 0) {
            const firstMistake = cached.moves.find(m => m.tag !== 'good');
            if (firstMistake) replayState.step = firstMistake.ply;
          }
          updateReplayDrawerUI();
        }
        return;
      }
      if (btn.dataset.pulseCoord) {
        playSfx('ui_click');
        pulseBoardCell(btn.dataset.pulseCoord);
        return;
      }
      if (btn.dataset.jumpLine) {
        playSfx('ui_click');
        const targetLine = btn.dataset.jumpLine === 'best' ? 'best' : 'played';
        const targetStep = Number(btn.dataset.jumpStep || 1);
        enterBranchPreview(targetLine, targetStep, { syncStep: false, scrollToBoard: true });
        return;
      }
      if (btn.dataset.jumpPly) {
        stopReplayAuto();
        exitBranchPreview();
        replayState.step = Number(btn.dataset.jumpPly);
        updateReplayDrawerUI();
        return;
      }
      if (btn.dataset.launchBranch) {
        playSfx('ui_click');
        const bType = btn.dataset.launchBranch;
        if (replayState.branch.active && replayState.branch.type === bType) {
          exitBranchPreview();
          updateReplayDrawerUI();
        } else {
          enterBranchPreview(bType, 1, { syncStep: false, scrollToBoard: true });
        }
        return;
      }
      if (btn.dataset.branchStep) {
        playSfx('ui_click');
        enterBranchPreview(btn.dataset.branchType, Number(btn.dataset.branchStep), { syncStep: false, scrollToBoard: true });
      }
    });
  }
}

async function runReplayAnalysisForTarget() {
  if (!deps.requestPostAnalysis || !replayState.open || replayState.analyzing) return;
  stopReplayAuto();
  exitBranchPreview();

  const targetP = replayState.targetPlayer;
  const token = ++replayState.analysisToken;
  replayState.hasTriggeredAnalysis = true;
  replayState.analyzing = true;
  replayState.analysisProgress = 0;
  updateReplayLoadingOverlay();
  updateReplayAnalysisPanel();

  try {
    const rec = replayState.record || {};
    const isAiMatch = isAiMatchRecord(rec);

    const res = await deps.requestPostAnalysis({
      modeId: rec.mode,
      h: rec.h || '',
      targetPlayer: targetP,
      isAiMatch,
      matchId: rec.id || '',
      onProgress: ({ current, total }) => {
        if (!replayState.open || replayState.analysisToken !== token) return;
        replayState.analysisProgress = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 100;
        updateReplayLoadingOverlay();
      }
    });

    if (!replayState.open || replayState.analysisToken !== token) return;
    replayState.analyzing = false;
    if (res && res.valid) {
      replayState.analysisCache[targetP] = res;
      const firstMistake = res.moves.find(m => m.tag !== 'good');
      if (firstMistake) replayState.step = firstMistake.ply;
    }
    updateReplayDrawerUI();
  } catch (err) {
    if (!replayState.open || replayState.analysisToken !== token) return;
    replayState.analyzing = false;
    const msg = String(err?.message || '');
    if (msg.includes('No healthy worker')) {
      deps.onToast('覆盤引擎未就緒，請重新整理頁面更新快取');
    } else {
      deps.onToast('覆盤分析逾時或已取消');
    }
    updateReplayDrawerUI();
  }
}

function updateReplayLoadingOverlay() {
  const drawer = mountEl?.querySelector('#replay-drawer');
  if (!drawer || !replayState.open) return;
  const overlay = drawer.querySelector('#replay-loading-overlay');
  if (!overlay) return;

  if (!replayState.analyzing) {
    overlay.classList.add('hidden');
    return;
  }

  const theme = REPLAY_PLAYER_THEMES[replayState.targetPlayer] || REPLAY_PLAYER_THEMES[1];
  const displaySubject = replayState.seatDisplayNames?.[replayState.targetPlayer] || theme.name;
  overlay.classList.remove('hidden');
  const titleEl = drawer.querySelector('#replay-loading-title');
  const pctEl = drawer.querySelector('#replay-loading-pct');
  const fillEl = drawer.querySelector('#replay-loading-fill');
  const spinEl = drawer.querySelector('#replay-spinner');

  if (titleEl) {
    titleEl.textContent = `AI 宗師正在深度推演 ${displaySubject}…`;
    titleEl.style.color = theme.color;
  }
  if (pctEl) pctEl.textContent = `${replayState.analysisProgress}%`;
  if (fillEl) {
    fillEl.style.width = `${replayState.analysisProgress}%`;
    fillEl.style.background = theme.color;
  }
  if (spinEl) spinEl.style.borderTopColor = theme.color;
}

function renderVariationRouteHtml(type, titleText, pvObj, branchState) {
  if (!pvObj || !Array.isArray(pvObj.steps) || pvObj.steps.length === 0) return '';
  const isBest = type === 'best';
  const isThisRouteActive = branchState.active && branchState.type === type;
  const is3p = replayState.playerCount === 3;
  const depthPillCls = pvObj.estimated ? 'pv-depth-pill is-estimated' : 'pv-depth-pill';
  const depthLabel = pvObj.estimated
    ? `推演 ${pvObj.depthReached || pvObj.steps.length} 步 [估計]`
    : `完整推演 ${pvObj.depthReached || pvObj.steps.length} 步`;

  const stepChipsHtml = pvObj.steps.map((s) => {
    const isCurrentChip = isThisRouteActive && branchState.step === s.step;
    const who = s.isSelf
      ? '我'
      : (is3p ? (SEAT_SYMBOLS[s.player] || '對') : '對');
    const ev = s.event ? `<small class="pv-ev-tag">${escapeHtml(s.event)}</small>` : '';
    return `
      <button type="button" class="pv-step-chip ${s.isSelf ? 'is-self' : 'is-opp'} ${isCurrentChip ? 'active' : ''}" data-branch-type="${type}" data-branch-step="${s.step}">
        <span>${s.step}.${who}${escapeHtml(s.coord)}</span>${ev}
      </button>
    `;
  }).join('<span class="pv-arrow">→</span>');

  return `
    <div class="pv-route-box ${isBest ? 'route-best' : 'route-played'} ${isThisRouteActive ? 'is-active' : ''}">
      <div class="pv-route-head">
        <span class="pv-route-title">${isBest ? '✅' : '❌'} ${escapeHtml(titleText)}</span>
        <div style="display:flex;align-items:center;gap:5px;">
          <span class="${depthPillCls}">${depthLabel}</span>
          <button type="button" class="btn-xs ${isThisRouteActive ? 'btn-primary' : 'btn-secondary'}" data-launch-branch="${type}">
            ${isThisRouteActive ? '檢視中' : '▶ 完整棋盤'}
          </button>
        </div>
      </div>
      ${pvObj.definition ? `<div class="pv-route-definition">${escapeHtml(pvObj.definition)}</div>` : ''}
      <div class="pv-steps-flow">${stepChipsHtml}</div>
      <div class="pv-outcome-row">
        <span class="pv-outcome-badge ${isBest ? 'out-best' : 'out-played'}">終局：${escapeHtml(pvObj.outcome || '')}</span>
      </div>
    </div>
  `;
}

function updateReplayAnalysisPanel() {
  const drawer = mountEl?.querySelector('#replay-drawer');
  if (!drawer || !replayState.open) return;
  const panel = drawer.querySelector('#replay-analysis-panel');
  if (!panel) return;

  const targetP = replayState.targetPlayer;
  const theme = REPLAY_PLAYER_THEMES[targetP] || REPLAY_PLAYER_THEMES[1];
  const displaySubject = replayState.seatDisplayNames?.[targetP] || theme.name;
  const isAiMatch = isAiMatchRecord(replayState.record);
  const report = replayState.analysisCache[targetP] || null;
  const curDelta = replayState.step > 0 ? replayState.deltas[replayState.step - 1] : null;

  panel.style.setProperty('--rp-color', theme.color);
  panel.style.setProperty('--rp-bg', theme.bg);
  panel.style.setProperty('--rp-border', theme.border);

  if (replayState.analyzing) {
    panel.innerHTML = `
      <div class="replay-panel-card is-themed replay-panel-center">
        <div style="font-size:12px;color:var(--text-muted);">正在以宗師級深度逐手檢視 <strong style="color:${theme.color};">${escapeHtml(displaySubject)}</strong> 的攻防與消失因果，請稍候…</div>
      </div>
    `;
    return;
  }

  if (!report || !report.valid) {
    panel.innerHTML = `
      <div class="replay-panel-card is-themed replay-panel-center" style="padding:16px 12px;">
        <button type="button" class="btn-primary replay-start-btn" id="btn-run-analysis" style="background:${theme.color};color:#0b1220;font-weight:800;min-height:44px;padding:10px 18px;width:100%;max-width:320px;">
          🔍 啟動 AI 宗師覆盤糾正（分析 ${escapeHtml(displaySubject)}）
        </button>
        <div style="font-size:11px;color:var(--text-muted);margin-top:8px;">
          預先算完雙路線 11 半手推演，可切換上方分頁分別糾正雙方每一步${isAiMatch ? '（人機對戰不計入平均評分）' : ''}
        </div>
      </div>
    `;
    return;
  }

  const tagMeta = {
    missed_win: { text: '大漏著·錯過必勝', color: 'var(--danger)' },
    blunder: { text: '大漏著 (??)', color: 'var(--danger)' },
    inaccuracy: { text: '緩手／失誤', color: 'var(--p3-color)' },
    slower_win: { text: '可更快勝', color: 'var(--accent)' },
    good: { text: '最佳／好手', color: '#4ade80' }
  };

  const detailBadgeMap = {
    BRILLIANT: { text: '妙手 (!!)', color: '#38bdf8' },
    GREAT: { text: '好手 (!)', color: '#4ade80' },
    BEST: { text: '最佳解', color: '#4ade80' },
    DOOMED_BEST: { text: '無解局｜最佳抵抗', color: '#94a3b8' },
    INACCURACY: { text: '緩手 (?!) ', color: 'var(--p3-color)' },
    MISTAKE: { text: '失誤 (?)', color: '#fb923c' },
    BLUNDER: { text: '大漏著 (??)', color: 'var(--danger)' }
  };

  const stepAnalysis = replayState.step > 0
    ? report.moves.find(m => m.ply === replayState.step) || null
    : null;

  let commentHtml = '';
  let structuredCommentaryHtml = '';
  let routesHtml = '';

  if (replayState.step === 0) {
    commentHtml = `<span style="color:var(--text-muted);">初始空盤 · 點擊下方問題手標籤或「下一步」檢視關鍵轉折</span>`;
  } else if (stepAnalysis) {
    const detailMeta = stepAnalysis.ratingDetail ? detailBadgeMap[stepAnalysis.ratingDetail] : null;
    const meta = detailMeta || tagMeta[stepAnalysis.tag] || tagMeta.good;
    const reasonText = stepAnalysis.reason ? ` — ${escapeHtml(stepAnalysis.reason)}` : '';
    const playedCoord = stepAnalysis.playedCoord || formatCellCoord(stepAnalysis.playedCell);
    const bestCoord = stepAnalysis.bestCoord || formatCellCoord(stepAnalysis.bestCell);
    const comm = stepAnalysis.commentary;

    if (comm && comm.headline) {
      const infTarget = comm.inflectionTarget;
      const jumpBtnHtml = (infTarget && (stepAnalysis.pvBest || stepAnalysis.pvPlayed))
        ? `<button type="button" class="btn-jump-inflection" data-jump-line="${infTarget.line}" data-jump-step="${infTarget.step}">⚡ 跳至第 ${infTarget.step} 步轉折</button>`
        : '';

      commentHtml = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
          <span style="color:${meta.color};font-weight:800;">第 ${stepAnalysis.ply} 手 · ${renderInteractiveTokens(comm.headline)}</span>
          <div style="display:flex;align-items:center;gap:5px;">
            ${jumpBtnHtml}
            <button type="button" class="btn-ghost btn-xs" id="btn-toggle-commentary">
              ${replayState.commentaryExpanded ? '收合解析 ▴' : '完整解析 ▾'}
            </button>
          </div>
        </div>
      `;

      if (replayState.commentaryExpanded) {
        structuredCommentaryHtml = `
          <div class="commentary-structured-box">
            <div class="commentary-row">
              <span class="commentary-tag-label">【當下影響】</span>
              <span>${renderInteractiveTokens(comm.immediateImpact)}</span>
            </div>
            <div class="commentary-row">
              <span class="commentary-tag-label">【深層推演因果】</span>
              <span>${renderInteractiveTokens(comm.deepConsequence)}</span>
            </div>
            <div class="commentary-row">
              <span class="commentary-tag-label">【修正建議】</span>
              <span>${renderInteractiveTokens(comm.actionableAdvice)}</span>
            </div>
            ${comm.confidenceBadge ? `<div style="font-size:10.5px;color:var(--text-muted);text-align:right;">${escapeHtml(comm.confidenceBadge)}</div>` : ''}
          </div>
        `;
      }
    } else if (stepAnalysis.tag !== 'good' && stepAnalysis.bestCell >= 0 && stepAnalysis.bestCell !== stepAnalysis.playedCell) {
      commentHtml = `
        <div style="color:${meta.color};font-weight:700;line-height:1.45;">第 ${stepAnalysis.ply} 手：${meta.text}${reasonText}</div>
        <div class="replay-comment-sub">實戰落子 <strong>${playedCoord}</strong> → AI 建議改下 <strong style="color:#4ade80;">${bestCoord}（解）</strong></div>
      `;
    } else {
      commentHtml = `
        <div style="color:${meta.color};font-weight:700;">第 ${stepAnalysis.ply} 手（${escapeHtml(displaySubject)}）：${meta.text}</div>
        <div class="replay-comment-sub" style="color:var(--text-muted);">實戰落點 ${playedCoord} · 與宗師級 11 步評估一致</div>
      `;
    }

    if (stepAnalysis.tag !== 'good' && stepAnalysis.bestCell >= 0 && stepAnalysis.bestCell !== stepAnalysis.playedCell) {
      routesHtml = `
        <div class="pv-routes-stack">
          ${renderVariationRouteHtml('best', `電腦最佳解（改下 ${bestCoord}）`, stepAnalysis.pvBest, replayState.branch)}
          ${renderVariationRouteHtml('played', stepAnalysis.pvPlayed?.label || `玩家最壞情況（實戰 ${playedCoord}）`, stepAnalysis.pvPlayed, replayState.branch)}
        </div>
      `;
    }
  } else if (curDelta && curDelta.type === 'move') {
    const moverTheme = REPLAY_PLAYER_THEMES[curDelta.player] || REPLAY_PLAYER_THEMES[1];
    const moverName = replayState.seatDisplayNames?.[curDelta.player] || moverTheme.name;
    commentHtml = `
      <div style="color:var(--text-muted);">第 ${replayState.step} 手為 <strong style="color:${moverTheme.color};">${escapeHtml(moverName)}</strong> 落子（${formatCellCoord(curDelta.placedCell)}）</div>
      <div class="replay-comment-sub" style="color:var(--text-muted);">點擊上方「${escapeHtml(moverName)}」分頁即可查看該方的評比</div>
    `;
  } else {
    commentHtml = `<span style="color:var(--text-muted);">第 ${replayState.step} 手：玩家淘汰事件</span>`;
  }

  const keyMistakes = report.moves.filter(m => m.tag !== 'good');
  const jumpHtml = keyMistakes.length > 0
    ? keyMistakes.map(m => {
        const isCurrent = m.ply === replayState.step;
        const badgeColor = m.tag === 'slower_win'
          ? 'var(--accent)'
          : m.tag === 'inaccuracy'
            ? 'var(--p3-color)'
            : 'var(--danger)';
        const shortLabel = m.tag === 'missed_win'
          ? '漏殺'
          : m.tag === 'blunder'
            ? '大漏著'
            : m.tag === 'slower_win'
              ? '可更快勝'
              : '緩手';
        return `
          <button type="button" class="replay-jump-pill ${isCurrent ? 'active' : ''}" data-jump-ply="${m.ply}" style="--pill-color:${badgeColor};">
            第${m.ply}手·${shortLabel}
          </button>
        `;
      }).join('')
    : `<span class="replay-perfect-note">✓ ${escapeHtml(displaySubject)} 本局無明顯失誤，發揮非常穩定！</span>`;

  const slowerPart = (report.slowerWins || 0) > 0 ? ` · 慢勝 ${report.slowerWins}` : '';
  const aiNoteHtml = isAiMatch
    ? `<div style="font-size:11px;color:var(--text-muted);width:100%;margin-top:2px;">※ 人機對戰覆盤（雙方皆可切換糾正，不計入平均評分與排位統計）</div>`
    : '';

  panel.innerHTML = `
    <div class="replay-panel-card is-themed">
      <div class="replay-summary-head">
        <span class="replay-player-pill" style="background:${theme.color};color:#0b1220;">${escapeHtml(displaySubject)} 評比</span>
        <span>精準度 <strong style="color:${theme.color};font-size:15px;">${report.accuracy}%</strong></span>
        <span style="color:var(--text-muted);font-size:11px;">失誤 ${report.blunders} · 漏殺 ${report.missedWins} · 緩手 ${report.inaccuracies || 0}${slowerPart}</span>
        ${aiNoteHtml}
      </div>
      <div class="replay-jump-strip">${jumpHtml}</div>
      <div class="replay-step-comment">${commentHtml}</div>
      ${structuredCommentaryHtml}
      ${routesHtml}
    </div>
  `;
}

function renderRouteTabSwitcher(moveAnalysis, branch) {
  const slot = mountEl?.querySelector('#replay-route-switcher-slot');
  if (!slot) return;

  if (!moveAnalysis || !moveAnalysis.pvBest || !moveAnalysis.pvPlayed) {
    slot.innerHTML = '';
    return;
  }

  const bestActive = branch.active && branch.type === 'best';
  const worstActive = branch.active && branch.type === 'played';
  const bestSub = `${moveAnalysis.pvBest.estimated ? '估計·' : ''}${moveAnalysis.pvBest.outcome || ''}`;
  const worstSub = `${moveAnalysis.pvPlayed.estimated ? '估計·' : ''}${moveAnalysis.pvPlayed.outcome || ''}`;

  slot.innerHTML = `
    <div class="pv-tab-switcher">
      <button type="button" class="pv-tab-btn tab-best ${bestActive ? 'active' : ''}" id="btn-switch-route-best">
        <span>✅ 電腦最佳解</span>
        <span class="pv-tab-sub">${escapeHtml(bestSub)}</span>
      </button>
      <button type="button" class="pv-tab-btn tab-worst ${worstActive ? 'active' : ''}" id="btn-switch-route-worst">
        <span>❌ 玩家最壞情況</span>
        <span class="pv-tab-sub">${escapeHtml(worstSub)}</span>
      </button>
    </div>
  `;
}

function updateScrubberMarks(branch, maxSliderStep) {
  const marksEl = mountEl?.querySelector('#replay-scrubber-marks');
  if (!marksEl) return;
  if (maxSliderStep <= 0) {
    marksEl.innerHTML = '';
    return;
  }

  const marks = [];
  if (branch.active) {
    for (const s of branch.steps) {
      const pct = (s.step / maxSliderStep) * 100;
      const evs = s.events || [];
      let cls = '';
      if (evs.includes('WIN_IN_1')) cls = 'mark-win';
      else if (evs.includes('OPP_WIN') || evs.includes('MISSED_BLOCK') || evs.includes('SELF_LINE_BREAK')) cls = 'mark-loss';
      else if (evs.includes('FORK_CREATED') || s.step === branch.inflectionStep) cls = 'mark-tactical';
      if (cls) {
        marks.push(`<span class="scrubber-mark ${cls}" style="left:${pct.toFixed(1)}%;"></span>`);
      }
    }
  } else {
    const report = replayState.analysisCache[replayState.targetPlayer];
    if (report?.valid) {
      for (const m of report.moves) {
        if (m.tag === 'good') continue;
        const pct = (m.ply / maxSliderStep) * 100;
        const cls = m.tag === 'inaccuracy' || m.tag === 'slower_win' ? 'mark-tactical' : 'mark-loss';
        marks.push(`<span class="scrubber-mark ${cls}" style="left:${pct.toFixed(1)}%;"></span>`);
      }
    }
  }
  marksEl.innerHTML = marks.join('');
}

function updateReplayDrawerUI() {
  const drawer = mountEl?.querySelector('#replay-drawer');
  if (!drawer || !replayState.open) return;

  const branch = replayState.branch;
  const maxStep = Math.max(0, replayState.timeline.length - 1);
  const report = replayState.analysisCache[replayState.targetPlayer] || null;
  const stepMoveAnalysis = report?.valid && replayState.step > 0
    ? report.moves.find(m => m.ply === replayState.step) || null
    : null;

  renderRouteTabSwitcher(stepMoveAnalysis, branch);

  let curState = replayState.timeline[replayState.step];
  let activeStepObj = null;
  if (branch.active) {
    if (branch.step === 0) {
      curState = replayState.timeline[Math.max(0, replayState.step - 1)];
    } else {
      activeStepObj = branch.steps[branch.step - 1] || null;
      curState = activeStepObj?.state || curState;
    }
  }

  const pieceOrders = activeStepObj?.orders || computeStatePieceOrders(curState);
  const threats = activeStepObj?.threats || computeStateThreats(curState, replayState.targetPlayer);
  const selfThreatSet = new Set(threats.self || []);
  const oppThreatSet = new Set(threats.opp || []);

  const doomedSet = new Set();
  if (curState.status === 'playing') {
    for (let p = 1; p <= replayState.playerCount; p++) {
      const d = getDoomedCell(curState, p);
      if (d >= 0) doomedSet.add(d);
    }
  }
  const winLineSet = new Set(curState.status === 'won' && Array.isArray(curState.winLine) ? curState.winLine : []);

  const titleEl = drawer.querySelector('#replay-title-text');
  if (titleEl) {
    if (branch.active) {
      const routeTitle = branch.type === 'best' ? '電腦最佳解' : '玩家最壞情況';
      titleEl.textContent = `推演【${routeTitle}】第 ${branch.step} / ${branch.steps.length} 步`;
    } else {
      titleEl.textContent = `棋譜重播與糾正（第 ${replayState.step} / ${maxStep} 手）`;
    }
  }

  const branchBanner = drawer.querySelector('#replay-branch-banner');
  const branchLabel = drawer.querySelector('#replay-branch-label');
  const branchDepthEl = drawer.querySelector('#replay-branch-depth');
  const exitBranchBtn = drawer.querySelector('#btn-exit-branch');
  if (branchBanner && branchLabel) {
    if (branch.active) {
      branchBanner.classList.remove('hidden', 'banner-best', 'banner-played');
      branchBanner.classList.add(branch.type === 'best' ? 'banner-best' : 'banner-played');
      branchLabel.textContent = branch.type === 'best'
        ? `✅ 電腦最佳解（第 ${branch.step}/${branch.steps.length} 步）`
        : `❌ 玩家最壞情況（第 ${branch.step}/${branch.steps.length} 步）`;
      if (branchDepthEl) {
        branchDepthEl.textContent = branch.depthNote || '';
      }
      if (exitBranchBtn) exitBranchBtn.textContent = `↩ 返回實戰（第 ${replayState.step} 手）`;
    } else {
      branchBanner.classList.add('hidden');
    }
  }

  const noteBar = drawer.querySelector('#replay-step-note-bar');
  if (noteBar) {
    if (branch.active) {
      if (branch.step === 0) {
        noteBar.textContent = `推演起點（第 ${replayState.step} 手落子前盤面）· 拖動滑杆或點擊播放檢視後續變化`;
      } else if (activeStepObj?.note) {
        noteBar.textContent = `第 ${branch.step} 步：${activeStepObj.note}`;
      } else {
        noteBar.textContent = `推演第 ${branch.step} 步`;
      }
    } else if (replayState.step === 0) {
      noteBar.textContent = '初始空盤（第 0 手）';
    } else {
      const d = replayState.deltas[replayState.step - 1];
      if (d?.type === 'move') {
        const moverLabel = replayState.seatDisplayNames?.[d.player] || `玩家 ${d.player}`;
        const expText = d.expiredCell >= 0 ? `；原 ${formatCellCoord(d.expiredCell)} 棋子達到上限消失` : '';
        noteBar.textContent = `實戰第 ${replayState.step} 手：${moverLabel} 落子 ${formatCellCoord(d.placedCell)}${expText}`;
      } else {
        noteBar.textContent = `實戰第 ${replayState.step} 手：玩家淘汰事件`;
      }
    }
  }

  const maxSliderStep = branch.active ? branch.steps.length : maxStep;
  const sliderEl = drawer.querySelector('#replay-slider');
  if (sliderEl) {
    sliderEl.min = '0';
    sliderEl.max = String(maxSliderStep);
    sliderEl.value = String(branch.active ? branch.step : replayState.step);
  }
  updateScrubberMarks(branch, maxSliderStep);

  const playBtn = drawer.querySelector('#rep-play');
  if (playBtn) playBtn.textContent = replayState.playing ? '暫停' : '播放';

  drawer.querySelectorAll('[data-seat-tab]').forEach((btn) => {
    const p = Number(btn.dataset.seatTab);
    const active = p === replayState.targetPlayer;
    const cached = replayState.analysisCache[p];
    btn.classList.toggle('active', active);
    const span = btn.querySelector('span');
    if (span) {
      const baseName = replayState.seatDisplayNames?.[p] || REPLAY_PLAYER_THEMES[p]?.name || `玩家 ${p}`;
      span.textContent = cached?.valid ? `${baseName} (${cached.accuracy}%)` : baseName;
    }
  });

  const gridEl = drawer.querySelector('#replay-mini-grid');
  if (gridEl) {
    gridEl.classList.toggle('is-branch-best', branch.active && branch.type === 'best');
    gridEl.classList.toggle('is-branch-played', branch.active && branch.type === 'played');

    if (branch.active) {
      const highlightCell = activeStepObj ? activeStepObj.cell : -1;
      const vanishedCell = activeStepObj ? (activeStepObj.expiredCell ?? -1) : -1;
      const prevBranchBoard = branch.step > 1
        ? branch.steps[branch.step - 2]?.state?.board
        : replayState.timeline[Math.max(0, replayState.step - 1)]?.board;
      const vanishedOwner = (vanishedCell >= 0 && prevBranchBoard) ? (prevBranchBoard[vanishedCell] || 0) : 0;

      const preGhostCell = branch.step === 0 && branch.type === 'best' && branch.steps[0]
        ? branch.steps[0].cell
        : -1;

      gridEl.innerHTML = Array.from({ length: 25 }, (_, i) => {
        const owner = curState.board[i];
        const ord = pieceOrders[i] || 0;
        const isCurrentStep = i === highlightCell;
        const isVanished = i === vanishedCell && owner === 0 && vanishedOwner > 0;
        const isPreGhost = i === preGhostCell && owner === 0;
        const isWin = winLineSet.has(i);
        const isSelfT = owner === 0 && selfThreatSet.has(i);
        const isOppT = owner === 0 && oppThreatSet.has(i);

        const cls = ['replay-cell'];
        if (owner) cls.push(`p${owner}`);
        else if (isVanished) cls.push(`p${vanishedOwner}`);
        if (doomedSet.has(i)) cls.push('doomed');
        if (isWin) cls.push('replay-cell-win');
        if (isVanished) cls.push('replay-cell-vanished');
        if (isSelfT && isOppT) cls.push('replay-cell-threat-both');
        else if (isSelfT) cls.push('replay-cell-threat-self');
        else if (isOppT) cls.push('replay-cell-threat-opp');

        if (isCurrentStep) cls.push(branch.type === 'best' ? 'replay-cell-best' : 'replay-cell-blunder');
        if (isPreGhost) cls.push('replay-cell-best');

        let pieceHtml = '';
        if (owner) {
          pieceHtml = `<svg viewBox="0 0 60 60">${resolvePieceSVG('piece_default', owner - 1)}</svg>`;
        } else if (isPreGhost) {
          pieceHtml = `<svg viewBox="0 0 60 60" class="replay-ghost-piece p${replayState.targetPlayer}">${resolvePieceSVG('piece_default', replayState.targetPlayer - 1)}</svg>`;
        } else if (isVanished) {
          pieceHtml = `<svg viewBox="0 0 60 60" class="replay-ghost-piece p${vanishedOwner}">${resolvePieceSVG('piece_default', vanishedOwner - 1)}</svg>`;
        }

        let badgeHtml = '';
        if (isPreGhost) {
          badgeHtml = `<span class="replay-cell-badge badge-best">解</span>`;
        } else if (isVanished) {
          badgeHtml = `<span class="replay-vanish-tag">消</span>`;
        }

        const orderHtml = owner > 0 && ord > 0
          ? `<span class="replay-order-num">${ord}</span>`
          : '';

        return `<div class="${cls.join(' ')}" data-rcell="${i}">${pieceHtml}${badgeHtml}${orderHtml}</div>`;
      }).join('');
    } else {
      const curDelta = replayState.step > 0 ? replayState.deltas[replayState.step - 1] : null;
      const newlyPlayedCell = curDelta?.type === 'move' ? curDelta.placedCell : -1;
      const vanishedCell = curDelta?.type === 'move' ? (curDelta.expiredCell ?? -1) : -1;
      const prevBoard = replayState.step > 0 ? replayState.timeline[replayState.step - 1]?.board : null;
      const vanishedOwner = (vanishedCell >= 0 && prevBoard) ? (prevBoard[vanishedCell] || 0) : 0;

      const isMistakeStep = Boolean(
        stepMoveAnalysis &&
        stepMoveAnalysis.tag !== 'good' &&
        stepMoveAnalysis.bestCell >= 0 &&
        stepMoveAnalysis.bestCell !== newlyPlayedCell
      );
      const suggestCell = isMistakeStep ? stepMoveAnalysis.bestCell : -1;

      gridEl.innerHTML = Array.from({ length: 25 }, (_, i) => {
        const owner = curState.board[i];
        const ord = pieceOrders[i] || 0;
        const isPlayed = i === newlyPlayedCell;
        const isBest = i === suggestCell;
        const isVanished = i === vanishedCell && owner === 0 && vanishedOwner > 0;
        const isWin = winLineSet.has(i);
        const isSelfT = owner === 0 && selfThreatSet.has(i);
        const isOppT = owner === 0 && oppThreatSet.has(i);

        const cls = ['replay-cell'];
        if (owner) cls.push(`p${owner}`);
        else if (isVanished) cls.push(`p${vanishedOwner}`);
        if (doomedSet.has(i)) cls.push('doomed');
        if (isWin) cls.push('replay-cell-win');
        if (isVanished) cls.push('replay-cell-vanished');
        if (isSelfT && isOppT) cls.push('replay-cell-threat-both');
        else if (isSelfT) cls.push('replay-cell-threat-self');
        else if (isOppT) cls.push('replay-cell-threat-opp');

        if (isPlayed) {
          if (isMistakeStep) {
            cls.push(stepMoveAnalysis.tag === 'inaccuracy' || stepMoveAnalysis.tag === 'slower_win' ? 'replay-cell-inacc' : 'replay-cell-blunder');
          } else {
            cls.push('replay-cell-new');
          }
        }
        if (isBest) cls.push('replay-cell-best');

        let pieceHtml = '';
        if (owner) {
          pieceHtml = `<svg viewBox="0 0 60 60">${resolvePieceSVG('piece_default', owner - 1)}</svg>`;
        } else if (isBest) {
          pieceHtml = `<svg viewBox="0 0 60 60" class="replay-ghost-piece p${replayState.targetPlayer}">${resolvePieceSVG('piece_default', replayState.targetPlayer - 1)}</svg>`;
        } else if (isVanished) {
          pieceHtml = `<svg viewBox="0 0 60 60" class="replay-ghost-piece p${vanishedOwner}">${resolvePieceSVG('piece_default', vanishedOwner - 1)}</svg>`;
        }

        let badgeHtml = '';
        if (isPlayed && isMistakeStep) {
          const txt = stepMoveAnalysis.tag === 'slower_win' ? '慢' : stepMoveAnalysis.tag === 'inaccuracy' ? '緩' : '誤';
          const bCls = stepMoveAnalysis.tag === 'inaccuracy' || stepMoveAnalysis.tag === 'slower_win' ? 'badge-inacc' : 'badge-err';
          badgeHtml = `<span class="replay-cell-badge ${bCls}">${txt}</span>`;
        } else if (isBest) {
          badgeHtml = `<span class="replay-cell-badge badge-best">解</span>`;
        } else if (isVanished) {
          badgeHtml = `<span class="replay-vanish-tag">消</span>`;
        }

        const orderHtml = owner > 0 && ord > 0
          ? `<span class="replay-order-num">${ord}</span>`
          : '';

        return `<div class="${cls.join(' ')}" data-rcell="${i}">${pieceHtml}${badgeHtml}${orderHtml}</div>`;
      }).join('');
    }
  }

  updateReplayLoadingOverlay();
  updateReplayAnalysisPanel();
}

function stopReplayAuto() {
  if (replayState.playTimer) clearInterval(replayState.playTimer);
  replayState.playTimer = null;
  replayState.playing = false;
}

function escapeHtml(str) {
  return String(str ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}
