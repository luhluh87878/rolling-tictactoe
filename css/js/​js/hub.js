/**
 * 部件七：多系統即時排行榜與社群商店中心 (js/hub.js)
 * 版本：v1.0.2
 * - 按需掛載 (mount / unmount) 與局部響應訂閱，對戰期間零 DOM 開銷
 * - 六大即時榜單（單次索引查詢 + TTL 快取 + 每日難題真實數值同分次排序 + Sticky Self Bar）
 * - 七大槽位造型商店（即時 SVG / 主題 / 消失特效 / 光束 / 音效試聽預覽 + 防連點交易）
 * - 台灣時間每日任務倒數、分類成就館、Google 帳號綁定衝突處理與歷史棋譜重播抽屜
 */

import { CONFIG, getTaiwanDateKey } from './config.js';
import { replayHistory, getDoomedCell } from './engine.js';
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
  switchToExistingGoogleCredential,
  syncLeaderboards
} from './account.js';
import {
  COSMETIC_REGISTRY,
  getCosmeticItem,
  getCosmeticsBySlot,
  resolvePieceSVG,
  getVanishSpec,
  applyBoardTheme,
  renderWinLine,
  clearWinLine,
  renderIdentityBadge
} from './cosmetics.js';
import {
  play as playSfx,
  previewPack,
  getAudioSettings,
  setMuted,
  setMasterVolume
} from './audio.js';

let fbDb = null;
let deps = {
  getServerNow: () => Date.now(),
  requestPostAnalysis: null,   // ({ modeId, h, targetPlayer, onProgress }) => Promise<report>
  cancelPostAnalysis: () => {},
  getCleanView: () => false,
  onCleanViewChange: () => {},
  onBadgeCountChange: () => {},
  onToast: () => {}
};

// 視圖生命週期狀態
let activeTab = null;          // 'ranks' | 'shop' | 'profile' | null
let mountEl = null;
let unsubscribeAccount = null;

// 排行榜狀態與本地 TTL 快取
const boardCache = new Map();  // boardId -> { rows, fetchedAt }
let activeBoardId = 'rank_1v1';
let lastRefreshClickAt = 0;
let selfCalibrationDone = false;

// 商店狀態
const SHOP_SLOTS = [
  { id: 'piece',  label: '棋子' },
  { id: 'vanish', label: '消失' },
  { id: 'line',   label: '光束' },
  { id: 'frame',  label: '名牌' },
  { id: 'title',  label: '稱號' },
  { id: 'theme',  label: '主題' },
  { id: 'audio',  label: '音效' }
];
let activeShopSlot = 'piece';
let selectedShopItemId = 'piece_default';
let previewingThemeId = null;
let shopTxBusy = false;

// 檔案 / 任務 / 成就狀態
let activeProfileSubTab = 'overview'; // 'overview' | 'tasks' | 'achievements' | 'history'
let activeAchCategory = 'all';
let dailyCountdownTimer = null;
let pendingGoogleConflict = null;

// 重播抽屜狀態
let replayState = {
  open: false,
  matchId: null,
  record: null,
  timeline: [],
  deltas: [],
  step: 0,
  playing: false,
  playTimer: null,
  analyzing: false,
  analysisProgress: 0,
  analysisReport: null
};

/* ==========================================================================
 * 一、 初始化、生命週期與未領取獎勵紅點統計
 * ========================================================================== */

export function initHub(firebaseServices, injectedDeps = {}) {
  fbDb = firebaseServices?.db || null;
  deps = { ...deps, ...injectedDeps };

  if (unsubscribeAccount) unsubscribeAccount();
  unsubscribeAccount = subscribeAccount((user) => {
    const badgeCount = getUnclaimedRewardCount(user, deps.getServerNow());
    deps.onBadgeCountChange(badgeCount);

    // 首次登入進入大廳時，自動執行一次輕量自我榜單校準
    if (user && fbDb && !selfCalibrationDone) {
      selfCalibrationDone = true;
      syncLeaderboards(user, Object.keys(CONFIG.LEADERBOARDS), deps.getServerNow()).catch(() => {});
    }

    if (activeTab && mountEl) {
      renderCurrentTab();
    }
  });
}

/**
 * 計算當前未領取獎勵總數（每日任務 + 已解鎖成就），供底部導覽列紅點角標使用
 */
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

/**
 * 掛載指定 Hub 分頁 ('ranks' | 'shop' | 'profile')
 */
export function mountHub(tabId, containerEl) {
  if (activeTab === tabId && mountEl === containerEl) return;
  unmountHub();

  activeTab = tabId;
  mountEl = containerEl;
  renderCurrentTab();
}

/**
 * 卸載 Hub 分頁並清理計時器、主題預覽與背景分析任務
 */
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

/* ==========================================================================
 * 二、 六大即時排行榜視圖 (ranks)
 * ========================================================================== */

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
    .limitToLast(CONFIG.HUB.topLimit)
    .once('value');

  const rows = [];
  if (snap.exists()) {
    snap.forEach((child) => {
      rows.push({ uid: child.key, ...child.val() });
    });
  }

  // 反轉為降冪；針對 daily_puzzle 依 Patch v1.0.2 以未截斷真實欄位執行穩定次排序
  rows.sort((a, b) => {
    const diff = (b.sortScore || 0) - (a.sortScore || 0);
    if (diff !== 0) return diff;
    if (boardId === 'daily_puzzle') {
      if ((b.currentStreak || 0) !== (a.currentStreak || 0)) {
        return (b.currentStreak || 0) - (a.currentStreak || 0);
      }
      if ((b.totalSolved || 0) !== (a.totalSolved || 0)) {
        return (b.totalSolved || 0) - (a.totalSolved || 0);
      }
      if ((a.avgClearTimeMs || 0) !== (b.avgClearTimeMs || 0)) {
        return (a.avgClearTimeMs || 0) - (b.avgClearTimeMs || 0);
      }
    }
    return (a.updatedAt || 0) - (b.updatedAt || 0);
  });

  boardCache.set(boardId, { rows, fetchedAt: now });
  return rows;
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
        <span class="ranks-meta">即時前 ${CONFIG.HUB.topLimit} 名</span>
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

  const refreshBtn = mountEl.querySelector('#btn-ranks-refresh');
  refreshBtn?.addEventListener('click', () => {
    const now = Date.now();
    const remain = CONFIG.HUB.refreshCooldownMs - (now - lastRefreshClickAt);
    if (remain > 0) {
      deps.onToast(`請稍候 ${Math.ceil(remain / 1000)} 秒再重新整理`);
      return;
    }
    playSfx('ui_click');
    lastRefreshClickAt = now;
    renderRanksView(true);
  });

  try {
    const rows = await fetchLeaderboardRows(activeBoardId, forceRefresh);
    if (activeTab !== 'ranks' || !mountEl) return;
    populateRanksList(activeBoardId, rows);
  } catch (err) {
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
    listEl.innerHTML = `<div class="hub-empty">尚無玩家達成入榜門檻</div>`;
  } else {
    listEl.innerHTML = rows.map((row, idx) => {
      const rank = idx + 1;
      const isMe = row.uid === myUid;
      const badge = renderIdentityBadge(row.name, row.frame, row.title);
      const metricsHtml = formatBoardMetrics(boardId, row, totalCatalog);
      const gmBadge = (boardId === 'rank_1v1' || boardId === 'rank_3p') && rank <= 10
        ? '<span class="gm-crown">★</span>' : '';

      return `
        <div class="rank-row ${isMe ? 'is-self' : ''} ${rank <= 3 ? `top-${rank}` : ''}">
          <div class="rank-num">${gmBadge}#${rank}</div>
          <div class="rank-player">${badge}</div>
          <div class="rank-metrics">${metricsHtml}</div>
        </div>
      `;
    }).join('');
  }

  // 底部固定「我的排名列 (Sticky Self Bar)」
  selfEl.innerHTML = buildStickySelfBar(boardId, rows, myUid, user);
}

function formatBoardMetrics(boardId, row, totalCatalog) {
  if (boardId === 'rank_1v1' || boardId === 'rank_3p') {
    const tier = getTierByScore(row.sortScore || 0);
    return `
      <span class="metric-main">${row.sortScore} 分</span>
      <span class="metric-sub">${tier.name} · ${row.wins || 0}勝 (${row.winRate || 0}%)</span>
    `;
  }
  if (boardId === 'daily_puzzle') {
    const avgSec = ((row.avgClearTimeMs || 0) / 1000).toFixed(1);
    return `
      <span class="metric-main">連解 ${row.currentStreak || 0} 天</span>
      <span class="metric-sub">累計 ${row.totalSolved || 0} 題 · 均 ${avgSec}s</span>
    `;
  }
  if (boardId === 'winrate') {
    return `
      <span class="metric-main">${row.winRate || 0}%</span>
      <span class="metric-sub">${row.games || 0}場 · 先${row.firstWinRate || 0}% / 後${row.secondWinRate || 0}%</span>
    `;
  }
  if (boardId === 'streak') {
    const modeTag = row.bestMode === 'ffa_3p' ? '三人' : '1v1';
    const liveTag = (row.currentStreak || 0) > 0 ? ` · 連勝中(${row.currentStreak})` : '';
    return `
      <span class="metric-main">最高 ${row.maxStreak || 0} 連勝</span>
      <span class="metric-sub">${modeTag}${liveTag}</span>
    `;
  }
  if (boardId === 'wealth') {
    return `
      <span class="metric-main">${row.sortScore || 0} 幣</span>
      <span class="metric-sub">造型 ${row.ownedCount || 0} / ${totalCatalog}</span>
    `;
  }
  return '';
}

function buildStickySelfBar(boardId, rows, myUid, user) {
  if (!user) return `<div class="self-bar-inner">登入後顯示個人排名</div>`;

  const myIdx = rows.findIndex(r => r.uid === myUid);
  if (myIdx >= 0) {
    const rank = myIdx + 1;
    const myRow = rows[myIdx];
    const aboveRow = myIdx > 0 ? rows[myIdx - 1] : null;
    const gapText = aboveRow
      ? `距第 ${rank - 1} 名差 ${Math.max(0, (aboveRow.sortScore || 0) - (myRow.sortScore || 0))}`
      : '目前全服第一！';
    return `
      <div class="self-bar-inner in-board">
        <strong>我的排名：#${rank}</strong>
        <span>${gapText}</span>
      </div>
    `;
  }

  const cfg = CONFIG.LEADERBOARDS[boardId];
  if (boardId === 'rank_1v1' || boardId === 'rank_3p') {
    const r = user.ratings?.[boardId === 'rank_1v1' ? 'r_1v1' : 'r_3p'] || { games: 0, score: 1000 };
    if (r.games < cfg.minGames) {
      return `<div class="self-bar-inner">尚未入榜：還需完成 ${cfg.minGames - r.games} 場排位賽</div>`;
    }
    const cutoff = rows.length >= CONFIG.HUB.topLimit ? rows[rows.length - 1].sortScore : null;
    const gap = cutoff !== null ? `距前 ${CONFIG.HUB.topLimit} 名差 ${Math.max(0, cutoff - r.score)} 分` : '等待同步中';
    return `<div class="self-bar-inner"><span>前 ${CONFIG.HUB.topLimit} 名外（目前 ${r.score} 分）</span><span>${gap}</span></div>`;
  }

  if (boardId === 'daily_puzzle') {
    const dp = user.stats?.dailyPuzzle || { totalSolved: 0, currentStreak: 0 };
    if (dp.totalSolved < cfg.minSolved) {
      return `<div class="self-bar-inner">尚未入榜：完成今日每日難題即可入榜</div>`;
    }
    return `<div class="self-bar-inner"><span>前 ${CONFIG.HUB.topLimit} 名外</span><span>目前連解 ${dp.currentStreak} 天 · 累計 ${dp.totalSolved} 題</span></div>`;
  }

  if (boardId === 'winrate') {
    const g = (user.ratings?.r_1v1?.games || 0) + (user.ratings?.r_3p?.games || 0);
    if (g < cfg.minGames) {
      return `<div class="self-bar-inner">尚未入榜：還需完成 ${cfg.minGames - g} 場排位賽</div>`;
    }
  }

  if (boardId === 'streak') {
    const ms = Math.max(user.ratings?.r_1v1?.maxStreak || 0, user.ratings?.r_3p?.maxStreak || 0);
    if (ms < cfg.minStreak) {
      return `<div class="self-bar-inner">尚未入榜：達成 ${cfg.minStreak} 連勝即可入榜</div>`;
    }
  }

  return `<div class="self-bar-inner"><span>我的排名：前 ${CONFIG.HUB.topLimit} 名外</span><span>繼續累積戰績衝榜！</span></div>`;
}

/* ==========================================================================
 * 三、 七大槽位造型商店與即時互動預覽 (shop)
 * ========================================================================== */

function revertThemePreviewIfNeeded() {
  if (!previewingThemeId) return;
  previewingThemeId = null;
  const equippedTheme = getCurrentUser()?.profile?.equipped?.theme || CONFIG.COSMETIC_SLOTS.defaults.theme;
  applyBoardTheme(equippedTheme);
}

function isItemOwned(user, item) {
  if (!item) return false;
  if (item.unlockType === 'free') return true;
  if (item.unlockType === 'shop') return Boolean(user?.wallet?.inventory?.[item.id]);
  if (item.unlockType === 'achievement') return Boolean(user?.achievements?.[item.achievementId]);
  return false;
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
          const tag = isEquipped
            ? '<span class="shop-tag equipped">裝備中</span>'
            : owned
              ? '<span class="shop-tag owned">已擁有</span>'
              : item.unlockType === 'achievement'
                ? '<span class="shop-tag ach">成就限定</span>'
                : `<span class="shop-tag price">${item.price} 幣</span>`;

          return `
            <button class="shop-item-card ${isSelected ? 'selected' : ''} ${isEquipped ? 'is-equipped' : ''}" data-item="${item.id}">
              <div class="shop-item-title">${escapeHtml(item.name)}</div>
              <div class="shop-item-desc">${escapeHtml(item.desc)}</div>
              <div class="shop-item-footer">${tag}</div>
            </button>
          `;
        }).join('')}
      </div>
    </div>
  `;

  // 綁定分類切換
  mountEl.querySelectorAll('[data-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      revertThemePreviewIfNeeded();
      activeShopSlot = btn.dataset.slot;
      const first = getCosmeticsBySlot(activeShopSlot)[0];
      selectedShopItemId = first?.id || '';
      renderShopView();
    });
  });

  // 綁定商品選擇
  mountEl.querySelectorAll('[data-item]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      selectedShopItemId = btn.dataset.item;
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
            <small>座位 ${seatIdx + 1}</small>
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
          <svg viewBox="0 0 60 60">${resolvePieceSVG(myPiece, 0)}</svg>
        </div>
        <button class="btn-secondary btn-sm" id="btn-replay-vanish">重播消失特效</button>
      </div>
    `;
  } else if (item.slot === 'line') {
    visualHtml = `
      <div class="preview-line-box">
        <svg class="preview-mini-board-svg" id="preview-line-svg" viewBox="0 0 500 500"></svg>
        <button class="btn-secondary btn-sm" id="btn-replay-line">重播光束</button>
      </div>
    `;
  } else if (item.slot === 'frame' || item.slot === 'title') {
    const fId = item.slot === 'frame' ? item.id : (user?.profile?.equipped?.frame || 'frame_default');
    const tId = item.slot === 'title' ? item.id : (user?.profile?.equipped?.title || 'title_none');
    visualHtml = `
      <div class="preview-identity-box">
        ${renderIdentityBadge(user?.profile?.name || '旅人', fId, tId)}
      </div>
    `;
  } else if (item.slot === 'theme') {
    const v = item.spec.vars;
    const isPreviewing = previewingThemeId === item.id;
    visualHtml = `
      <div class="preview-theme-box">
        <div class="theme-swatches">
          <span class="swatch" style="background:${v['--bg-cell']}" title="棋格底色"></span>
          <span class="swatch" style="background:${v['--p1-color']}" title="玩家1"></span>
          <span class="swatch" style="background:${v['--p2-color']}" title="玩家2"></span>
          <span class="swatch" style="background:${v['--p3-color']}" title="玩家3"></span>
        </div>
        <button class="btn-secondary btn-sm" id="btn-toggle-theme-preview">
          ${isPreviewing ? '還原目前主題' : '暫時套用預覽'}
        </button>
      </div>
    `;
  } else if (item.slot === 'audio') {
    visualHtml = `
      <div class="preview-audio-box">
        <button class="btn-secondary btn-sm" data-audition="place">試聽落子</button>
        <button class="btn-secondary btn-sm" data-audition="vanish">試聽消失</button>
        <button class="btn-secondary btn-sm" data-audition="win">試聽獲勝</button>
      </div>
    `;
  }

  let actionBtnHtml = '';
  if (isEquipped) {
    actionBtnHtml = `<button class="btn-primary" disabled>已裝備</button>`;
  } else if (owned) {
    actionBtnHtml = `<button class="btn-primary" id="btn-shop-action" data-act="equip">立即裝備</button>`;
  } else if (item.unlockType === 'achievement') {
    actionBtnHtml = `<button class="btn-secondary" id="btn-shop-action" data-act="goto_ach">前往查看成就條件</button>`;
  } else {
    const canAfford = coins >= item.price;
    actionBtnHtml = `
      <button class="btn-primary" id="btn-shop-action" data-act="buy" ${canAfford ? '' : 'disabled'}>
        ${canAfford ? `以 ${item.price} 時光幣購買` : `餘額不足（需 ${item.price} 幣）`}
      </button>
    `;
  }

  stageEl.innerHTML = `
    <div class="preview-header">
      <div>
        <h4>${escapeHtml(item.name)}</h4>
        <p>${escapeHtml(item.desc)}</p>
      </div>
      <div class="preview-coins">持有：<strong>${coins}</strong> 幣</div>
    </div>
    <div class="preview-visual">${visualHtml}</div>
    <div class="preview-actions">${actionBtnHtml}</div>
  `;

  // 互動預覽事件綁定
  stageEl.querySelector('#btn-replay-vanish')?.addEventListener('click', () => {
    const cell = stageEl.querySelector('#preview-vanish-cell');
    if (!cell) return;
    const spec = getVanishSpec(item.id);
    cell.className = 'preview-mini-cell p1';
    void cell.offsetWidth;
    cell.classList.add(spec.cssClass);
    playSfx('vanish');
    setTimeout(() => { cell.className = 'preview-mini-cell p1'; }, spec.durationMs + 120);
  });

  if (item.slot === 'line') {
    const svg = stageEl.querySelector('#preview-line-svg');
    const replayBeam = () => {
      clearWinLine(svg);
      void svg.getBoundingClientRect();
      renderWinLine(svg, [0, 6, 12, 18], 1, item.id);
    };
    replayBeam();
    stageEl.querySelector('#btn-replay-line')?.addEventListener('click', () => {
      playSfx('win');
      replayBeam();
    });
  }

  stageEl.querySelector('#btn-toggle-theme-preview')?.addEventListener('click', () => {
    playSfx('ui_click');
    if (previewingThemeId === item.id) {
      revertThemePreviewIfNeeded();
    } else {
      previewingThemeId = item.id;
      applyBoardTheme(item.id);
    }
    renderShopView();
  });

  stageEl.querySelectorAll('[data-audition]').forEach((btn) => {
    btn.addEventListener('click', () => {
      previewPack(item.spec.packId, btn.dataset.audition);
    });
  });

  // 購買／裝備防連點處理
  const actBtn = stageEl.querySelector('#btn-shop-action');
  actBtn?.addEventListener('click', async () => {
    if (shopTxBusy) return;
    const act = actBtn.dataset.act;

    if (act === 'goto_ach') {
      playSfx('ui_click');
      activeProfileSubTab = 'achievements';
      mountHub('profile', mountEl);
      return;
    }

    shopTxBusy = true;
    actBtn.disabled = true;
    try {
      if (act === 'buy') {
        const res = await buyCosmetic(item.id, getCosmeticItem, deps.getServerNow());
        if (res.ok) {
          playSfx('win');
          deps.onToast(`成功購買【${item.name}】！`);
        } else {
          playSfx('blunder');
          deps.onToast('購買失敗，請確認餘額');
        }
      } else if (act === 'equip') {
        const res = await equipCosmetic(item.slot, item.id, getCosmeticItem, deps.getServerNow());
        if (res.ok) {
          playSfx('ui_click');
          if (item.slot === 'theme') previewingThemeId = null;
          deps.onToast(`已裝備【${item.name}】`);
        }
      }
    } finally {
      shopTxBusy = false;
      if (activeTab === 'shop') renderShopView();
    }
  });
}

/* ==========================================================================
 * 四、 個人檔案、每日任務、成就稱號與歷史棋譜重播 (profile)
 * ========================================================================== */

function stopDailyCountdown() {
  if (dailyCountdownTimer) {
    clearInterval(dailyCountdownTimer);
    dailyCountdownTimer = null;
  }
}

function formatTimeUntilTaiwanMidnight(serverNowMs) {
  const twMs = serverNowMs + CONFIG.APP.timezoneOffsetHours * 3_600_000;
  const msInDay = 86_400_000;
  const remainMs = msInDay - (twMs % msInDay);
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
    { id: 'overview',     label: '戰績設定' },
    { id: 'tasks',        label: '每日任務' },
    { id: 'achievements', label: '成就稱號' },
    { id: 'history',      label: '歷史棋譜' }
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
    renderReplayDrawerContent();
  }
}

function renderProfileOverview(container, user) {
  const r1 = user.ratings?.r_1v1 || { score: 1000, games: 0, wins: 0, shield: 0, maxStreak: 0 };
  const r3 = user.ratings?.r_3p || { score: 1000, games: 0, wins: 0, shield: 0, maxStreak: 0 };
  const t1 = getTierByScore(r1.score);
  const t3 = getTierByScore(r3.score);
  const dp = user.stats?.dailyPuzzle || { currentStreak: 0, maxStreak: 0, totalSolved: 0, avgClearTimeMs: 0 };
  const st = user.stats || {};
  const firstWr = st.firstGames > 0 ? Math.round((st.firstWins / st.firstGames) * 100) : 0;
  const secondWr = st.secondGames > 0 ? Math.round((st.secondWins / st.secondGames) * 100) : 0;
  const audioSet = getAudioSettings();
  const cleanView = Boolean(deps.getCleanView());
  const isAnon = user.profile?.isAnon !== false;

  const conflictBanner = pendingGoogleConflict ? `
    <div class="conflict-box">
      <p>此 Google 帳號已綁定既有紀錄。是否切換至該帳號？（目前訪客進度將不會合併）</p>
      <div class="conflict-actions">
        <button class="btn-primary btn-sm" id="btn-confirm-switch-google">切換至既有帳號</button>
        <button class="btn-ghost btn-sm" id="btn-cancel-switch-google">保留訪客</button>
      </div>
    </div>
  ` : '';

  container.innerHTML = `
    <div class="profile-card">
      <div class="identity-row">
        ${renderIdentityBadge(user.profile?.name, user.profile?.equipped?.frame, user.profile?.equipped?.title)}
        <span class="account-pill ${isAnon ? 'anon' : 'linked'}">${isAnon ? '匿名訪客' : 'Google 已綁定'}</span>
      </div>
      <div class="nickname-form">
        <input type="text" id="input-nickname" maxlength="16" value="${escapeHtml(user.profile?.name || '')}" placeholder="輸入 1~16 字暱稱"/>
        <button class="btn-secondary btn-sm" id="btn-save-nickname">更新暱稱</button>
        ${isAnon ? `<button class="btn-primary btn-sm" id="btn-link-google">綁定 Google</button>` : ''}
      </div>
      ${conflictBanner}
    </div>

    <div class="tier-cards-grid">
      <div class="tier-card">
        <div class="tier-head"><span>1v1 經典天梯</span><strong style="color:var(${t1.colorVar})">${t1.name}</strong></div>
        <div class="tier-score">${r1.score} 分</div>
        <div class="tier-meta">場次 ${r1.games} · 勝率 ${r1.games ? Math.round((r1.wins / r1.games) * 100) : 0}% · 最高連勝 ${r1.maxStreak || 0}</div>
        ${r1.shield > 0 ? `<div class="tier-shield">掉段保護剩餘 ${r1.shield} 場</div>` : ''}
      </div>
      <div class="tier-card">
        <div class="tier-head"><span>三人混戰天梯</span><strong style="color:var(${t3.colorVar})">${t3.name}</strong></div>
        <div class="tier-score">${r3.score} 分</div>
        <div class="tier-meta">場次 ${r3.games} · 奪冠率 ${r3.games ? Math.round((r3.wins / r3.games) * 100) : 0}% · 最高連勝 ${r3.maxStreak || 0}</div>
        ${r3.shield > 0 ? `<div class="tier-shield">掉段保護剩餘 ${r3.shield} 場</div>` : ''}
      </div>
    </div>

    <div class="profile-card stats-summary">
      <div><span>先手勝率</span><strong>${firstWr}%</strong></div>
      <div><span>後手勝率</span><strong>${secondWr}%</strong></div>
      <div><span>每日難題連解</span><strong>${dp.currentStreak} 天</strong></div>
      <div><span>平均首通</span><strong>${(dp.avgClearTimeMs / 1000).toFixed(1)}s</strong></div>
    </div>

    <div class="profile-card settings-card">
      <label class="setting-row">
        <span>純淨競技視角（隱藏對手棋子與消失特效）</span>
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
    const val = container.querySelector('#input-nickname')?.value;
    const res = await updateNickname(val, deps.getServerNow());
    if (res.ok) {
      playSfx('ui_click');
      deps.onToast('暱稱已更新並同步至排行榜');
    } else {
      deps.onToast('暱稱長度須為 1~16 字元');
    }
  });

  container.querySelector('#btn-link-google')?.addEventListener('click', async () => {
    const res = await linkGoogleAccount();
    if (res.status === 'linked') {
      playSfx('win');
      deps.onToast('Google 帳號綁定成功！');
    } else if (res.status === 'conflict') {
      pendingGoogleConflict = res.credential;
      renderProfileView();
    } else {
      deps.onToast(res.message || '綁定取消或失敗');
    }
  });

  container.querySelector('#btn-confirm-switch-google')?.addEventListener('click', async () => {
    const cred = pendingGoogleConflict;
    pendingGoogleConflict = null;
    const res = await switchToExistingGoogleCredential(cred);
    if (res.status === 'switched') deps.onToast('已切換至既有 Google 帳號');
    else deps.onToast(res.message || '切換失敗');
  });

  container.querySelector('#btn-cancel-switch-google')?.addEventListener('click', () => {
    pendingGoogleConflict = null;
    renderProfileView();
  });

  container.querySelector('#chk-clean-view')?.addEventListener('change', (e) => {
    deps.onCleanViewChange(e.target.checked);
  });

  container.querySelector('#chk-audio-mute')?.addEventListener('change', (e) => {
    setMuted(e.target.checked);
  });

  container.querySelector('#rng-audio-vol')?.addEventListener('input', (e) => {
    setMasterVolume(parseFloat(e.target.value));
  });
}

function renderDailyTasksPanel(container, user) {
  const now = deps.getServerNow();
  const dateKey = getTaiwanDateKey(now);
  const activeTasks = getDailyTasksForDate(dateKey);
  const dayTasks = user.daily?.[dateKey]?.tasks || {};

  // 已完成未領取置頂
  const sorted = [...activeTasks].sort((a, b) => {
    const ra = dayTasks[a.id] || { progress: 0, claimed: false };
    const rb = dayTasks[b.id] || { progress: 0, claimed: false };
    const ca = !ra.claimed && ra.progress >= a.targetCount ? 1 : 0;
    const cb = !rb.claimed && rb.progress >= b.targetCount ? 1 : 0;
    return cb - ca;
  });

  container.innerHTML = `
    <div class="tasks-header">
      <span>今日任務（${dateKey}）</span>
      <span>重置倒數：<strong id="daily-reset-timer">${formatTimeUntilTaiwanMidnight(now)}</strong></span>
    </div>
    <div class="tasks-list">
      ${sorted.map(t => {
        const rec = dayTasks[t.id] || { progress: 0, claimed: false };
        const pct = Math.min(100, Math.round((rec.progress / t.targetCount) * 100));
        const claimable = !rec.claimed && rec.progress >= t.targetCount;
        return `
          <div class="task-row ${claimable ? 'claimable' : ''}">
            <div class="task-info">
              <div class="task-label">${escapeHtml(t.label)}</div>
              <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
              <small>${rec.progress} / ${t.targetCount} · 獎勵 ${t.rewardCoins} 幣</small>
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
        playSfx('win');
        deps.onToast(`領取任務獎勵 +${res.grantedCoins} 時光幣`);
      }
    });
  });
}

function renderAchievementsPanel(container, user) {
  const cats = [
    { id: 'all', label: '全部' },
    { id: 'competitive', label: '競技' },
    { id: 'tactical', label: 'FIFO戰術' },
    { id: 'ffa_3p', label: '三人混戰' },
    { id: 'puzzle', label: '解謎' },
    { id: 'collection', label: '收藏' }
  ];

  const list = CONFIG.ACHIEVEMENTS.filter(a => activeAchCategory === 'all' || a.category === activeAchCategory);
  const userAchs = user.achievements || {};

  container.innerHTML = `
    <div class="ach-filter-bar">
      ${cats.map(c => `
        <button class="hub-chip ${c.id === activeAchCategory ? 'active' : ''}" data-ach-cat="${c.id}">${c.label}</button>
      `).join('')}
    </div>
    <div class="ach-list">
      ${list.map(ach => {
        const rec = userAchs[ach.id];
        const unlocked = Boolean(rec);
        const claimable = unlocked && !rec.claimed;
        const titleItem = getCosmeticItem(ach.unlockTitleId);
        return `
          <div class="ach-card ${unlocked ? 'unlocked' : 'locked'} ${claimable ? 'claimable' : ''}">
            <div class="ach-main">
              <div class="ach-title">${escapeHtml(ach.name)} <span class="ach-reward">+${ach.rewardCoins} 幣</span></div>
              <div class="ach-desc">${escapeHtml(ach.desc)}</div>
              ${titleItem ? `<small>解鎖稱號：【${escapeHtml(titleItem.name)}】</small>` : ''}
            </div>
            <button class="btn-sm ${claimable ? 'btn-primary' : 'btn-ghost'}" data-claim-ach="${ach.id}" ${claimable ? '' : 'disabled'}>
              ${!unlocked ? '未解鎖' : rec.claimed ? '已領取' : '領取'}
            </button>
          </div>
        `;
      }).join('')}
    </div>
  `;

  container.querySelectorAll('[data-ach-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      activeAchCategory = btn.dataset.achCat;
      renderProfileView();
    });
  });

  container.querySelectorAll('[data-claim-ach]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await claimAchievement(btn.dataset.claimAch, deps.getServerNow());
      if (res.ok) {
        playSfx('win');
        deps.onToast(`領取成就獎勵 +${res.grantedCoins} 時光幣`);
      }
    });
  });
}

function renderHistoryPanel(container, user) {
  const histObj = user.history || {};
  const entries = Object.entries(histObj)
    .map(([id, rec]) => ({ id, ...rec }))
    .sort((a, b) => (b.ts || 0) - (a.ts || 0));

  if (entries.length === 0) {
    container.innerHTML = `<div class="hub-empty">尚無對戰紀錄，快去開啟第一場對局！</div>`;
    return;
  }

  container.innerHTML = `
    <div class="history-list">
      ${entries.map(item => {
        const modeLabel = item.mode === 'ffa_3p' ? '三人' : '1v1';
        const resLabel = item.result === 'win' ? '勝' : item.result === 'draw' ? '和' : '負';
        const deltaStr = item.delta > 0 ? `+${item.delta}` : item.delta < 0 ? `${item.delta}` : '0';
        const dateStr = new Date(item.ts || Date.now()).toLocaleDateString('zh-TW');
        const oppText = Array.isArray(item.oppNames) ? item.oppNames.join(' / ') : '對手';
        return `
          <button class="history-row res-${item.result}" data-replay-id="${escapeHtml(item.id)}">
            <span class="hist-badge">${resLabel}</span>
            <div class="hist-info">
              <div><strong>[${modeLabel}]</strong> vs ${escapeHtml(oppText)}</div>
              <small>${dateStr} · ${(item.h || '').length} 事件</small>
            </div>
            <span class="hist-delta">${deltaStr}</span>
          </button>
        `;
      }).join('')}
    </div>
  `;

  container.querySelectorAll('[data-replay-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      const rec = entries.find(e => e.id === btn.dataset.replayId);
      if (rec) openReplayDrawer(rec);
    });
  });
}

/* ==========================================================================
 * 五、 歷史棋譜重播抽屜與按需精準度分析 (Replay Drawer)
 * ========================================================================== */

function openReplayDrawer(record) {
  closeReplayDrawer(false);
  const rep = replayHistory(record.mode, record.h || '', { recordTimeline: true });
  if (!rep.valid) {
    deps.onToast('該筆棋譜格式異常，無法重播');
    return;
  }

  replayState = {
    open: true,
    matchId: record.id,
    record,
    timeline: rep.timeline,
    deltas: rep.deltas,
    step: 0,
    playing: false,
    playTimer: null,
    analyzing: false,
    analysisProgress: 0,
    analysisReport: null
  };

  renderReplayDrawerContent();
}

function closeReplayDrawer(rerender = true) {
  if (replayState.playTimer) clearInterval(replayState.playTimer);
  if (replayState.analyzing) deps.cancelPostAnalysis();

  replayState = {
    open: false,
    matchId: null,
    record: null,
    timeline: [],
    deltas: [],
    step: 0,
    playing: false,
    playTimer: null,
    analyzing: false,
    analysisProgress: 0,
    analysisReport: null
  };

  if (rerender) {
    const drawer = mountEl?.querySelector('#replay-drawer');
    if (drawer) {
      drawer.classList.remove('open');
      drawer.innerHTML = '';
    }
  }
}

function renderReplayDrawerContent() {
  const drawer = mountEl?.querySelector('#replay-drawer');
  if (!drawer || !replayState.open) return;
  drawer.classList.add('open');

  const maxStep = Math.max(0, replayState.timeline.length - 1);
  const curState = replayState.timeline[replayState.step];
  const curDelta = replayState.step > 0 ? replayState.deltas[replayState.step - 1] : null;
  const doomedCell = curState.status === 'playing' ? getDoomedCell(curState, curState.turn) : -1;

  // 取得當前步的精準度評級（若已完成分析）
  const gradeInfo = replayState.analysisReport?.stepGrades?.find(g => g.plyIndex === replayState.step - 1);

  const cellsHtml = Array.from({ length: 25 }, (_, i) => {
    const owner = curState.board[i];
    const isLast = curDelta?.type === 'move' && curDelta.placedCell === i;
    const isDoomed = i === doomedCell;
    const isBestHint = gradeInfo && gradeInfo.grade === 'blunder' && gradeInfo.bestCell === i;
    const cls = [
      'replay-cell',
      owner ? `p${owner}` : '',
      isLast ? 'is-last' : '',
      isDoomed ? 'doomed' : '',
      isBestHint ? 'best-hint' : ''
    ].filter(Boolean).join(' ');
    const svg = owner ? `<svg viewBox="0 0 60 60">${resolvePieceSVG('piece_default', owner - 1)}</svg>` : '';
    return `<div class="${cls}">${svg}</div>`;
  }).join('');

  let stepNote = `第 ${replayState.step} / ${maxStep} 步`;
  if (curDelta?.type === 'elimination') {
    stepNote += ` · 玩家 ${curDelta.player} ${curDelta.reason === 'resign' ? '認輸' : '超時'}清盤`;
  } else if (curDelta?.expiredCell >= 0) {
    stepNote += ` · 過期消失格 #${curDelta.expiredCell + 1}`;
  }
  if (gradeInfo) {
    stepNote += ` · 評級：${gradeInfo.grade.toUpperCase()}`;
  }

  const canAnalyze = replayState.record.mode === 'classic_1v1' && typeof deps.requestPostAnalysis === 'function';
  const analysisHtml = canAnalyze ? `
    <div class="replay-analysis-bar">
      ${replayState.analysisReport?.supported ? `
        <span>本局精準度：<strong>${replayState.analysisReport.accuracy}%</strong> ${replayState.analysisReport.hasFatalBlunder ? '(含漏勺)' : '(無瑕)'}</span>
      ` : replayState.analyzing ? `
        <span>引擎分析中… ${replayState.analysisProgress}%</span>
      ` : `
        <button class="btn-secondary btn-sm" id="btn-start-analysis">啟動引擎精準度分析</button>
      `}
    </div>
  ` : '';

  drawer.innerHTML = `
    <div class="drawer-backdrop" id="replay-backdrop"></div>
    <div class="drawer-sheet">
      <div class="drawer-header">
        <h4>棋譜重播 (${replayState.record.mode === 'ffa_3p' ? '三人混戰' : '1v1'})</h4>
        <button class="btn-ghost btn-sm" id="btn-close-replay">關閉</button>
      </div>
      <div class="replay-note">${escapeHtml(stepNote)}</div>
      <div class="replay-mini-grid">${cellsHtml}</div>
      <input type="range" class="replay-slider" id="replay-slider" min="0" max="${maxStep}" value="${replayState.step}"/>
      <div class="replay-controls">
        <button class="btn-ghost btn-sm" id="rep-first">|&lt;</button>
        <button class="btn-ghost btn-sm" id="rep-prev">&lt;</button>
        <button class="btn-primary btn-sm" id="rep-play">${replayState.playing ? '暫停' : '播放'}</button>
        <button class="btn-ghost btn-sm" id="rep-next">&gt;</button>
        <button class="btn-ghost btn-sm" id="rep-last">&gt;|</button>
      </div>
      ${analysisHtml}
    </div>
  `;

  drawer.querySelector('#replay-backdrop')?.addEventListener('click', () => closeReplayDrawer(true));
  drawer.querySelector('#btn-close-replay')?.addEventListener('click', () => closeReplayDrawer(true));

  const setStep = (next) => {
    replayState.step = Math.max(0, Math.min(maxStep, next));
    renderReplayDrawerContent();
  };

  drawer.querySelector('#replay-slider')?.addEventListener('input', (e) => {
    stopReplayAuto();
    setStep(Number(e.target.value));
  });
  drawer.querySelector('#rep-first')?.addEventListener('click', () => { stopReplayAuto(); setStep(0); });
  drawer.querySelector('#rep-prev')?.addEventListener('click', () => { stopReplayAuto(); setStep(replayState.step - 1); });
  drawer.querySelector('#rep-next')?.addEventListener('click', () => { stopReplayAuto(); setStep(replayState.step + 1); });
  drawer.querySelector('#rep-last')?.addEventListener('click', () => { stopReplayAuto(); setStep(maxStep); });
  drawer.querySelector('#rep-play')?.addEventListener('click', () => {
    if (replayState.playing) {
      stopReplayAuto();
      renderReplayDrawerContent();
    } else {
      if (replayState.step >= maxStep) replayState.step = 0;
      replayState.playing = true;
      replayState.playTimer = setInterval(() => {
        if (replayState.step >= maxStep) {
          stopReplayAuto();
        } else {
          replayState.step += 1;
        }
        renderReplayDrawerContent();
      }, 650);
      renderReplayDrawerContent();
    }
  });

  drawer.querySelector('#btn-start-analysis')?.addEventListener('click', async () => {
    if (replayState.analyzing) return;
    replayState.analyzing = true;
    replayState.analysisProgress = 0;
    renderReplayDrawerContent();

    try {
      const report = await deps.requestPostAnalysis({
        modeId: replayState.record.mode,
        h: replayState.record.h || '',
        targetPlayer: 1,
        onProgress: ({ doneSteps, totalSteps }) => {
          replayState.analysisProgress = totalSteps > 0 ? Math.round((doneSteps / totalSteps) * 100) : 0;
          if (replayState.open) renderReplayDrawerContent();
        }
      });
      if (replayState.open) {
        replayState.analyzing = false;
        replayState.analysisReport = report;
        renderReplayDrawerContent();
      }
    } catch (_) {
      if (replayState.open) {
        replayState.analyzing = false;
        renderReplayDrawerContent();
      }
    }
  });
}

function stopReplayAuto() {
  if (replayState.playTimer) {
    clearInterval(replayState.playTimer);
    replayState.playTimer = null;
  }
  replayState.playing = false;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

