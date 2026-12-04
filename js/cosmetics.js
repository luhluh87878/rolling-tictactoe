/**
 * 部件四：視覺造型註冊表、幾何校準與全 60 款特效渲染器 (js/cosmetics.js)
 * 版本：v3.2.0（橋接 60 款沙盒圖鑑、100~2000 幣定價、真實像素鎖定勝利連線、獨立消失疊加層）
 */

import {
  THEME_CATALOG,
  FRAME_CATALOG,
  AUDIO_CATALOG,
  injectEnvStyles,
  renderFrameBadge,
  applyThemeVars
} from './catalog_env.js';
import {
  PIECE_CATALOG,
  injectPieceStyles,
  renderPiece60SVG
} from './catalog_pieces.js';
import {
  VANISH_CATALOG,
  LINE_CATALOG,
  injectVfxStyles,
  playVanish60,
  renderWinLine60,
  clearWinLine60
} from './catalog_vfx.js';

/* ---------- 100 ~ 2000 時光幣階梯定價表 ---------- */
const PRICE_TABLE_100_2000 = {
  // 棋子 (Piece)
  piece_absolute_zero:   150,
  piece_quantum_lattice: 450,
  piece_data_tyrant:     550,
  piece_starfall_verdict:650,
  piece_unit_zero:       800,
  piece_forbidden_rune:  1200,
  piece_crimson_crown:   1400,
  piece_shura_blade:     1600,
  piece_void_core:       1800,
  piece_black_eclipse:   2000,

  // 消失特效 (Vanish)
  vanish_light_dust:     100,
  vanish_shadow_fade:    180,
  vanish_data_erase:     450,
  vanish_virtual_decon:  550,
  vanish_frost_shatter:  650,
  vanish_dim_slash:      850,
  vanish_seal_unravel:   1200,
  vanish_star_burst:     1500,
  vanish_void_devour:    1800,
  vanish_dim_banish:     2000,

  // 勝利連線 (Line)
  line_seven_prism:      200,
  line_zero_pierce:      500,
  line_meteor_fall:      650,
  line_time_freeze:      800,
  line_jade_vine:        1200,
  line_abyss_descent:    1400,
  line_dim_fault:        1600,
  line_divine_verdict:   1800,
  line_final_flash:      1900,
  line_thunder_rift:     2000,

  // 名牌框 (Frame)
  frame_sword_sigil:     100,
  frame_phantom_obs:     200,
  frame_jade_core:       450,
  frame_permafrost:      550,
  frame_blood_order:     650,
  frame_cyber_term:      800,
  frame_grimoire:        1200,
  frame_star_throne:     1500,
  frame_dragon_soul:     1800,
  frame_emperor:         2000,

  // 棋盤主題 (Theme)
  theme_absolute_domain: 150,
  theme_iron_arena:      500,
  theme_everwinter:      600,
  theme_yomi_shrine:     700,
  theme_neon_zone:       850,
  theme_emerald_realm:   1200,
  theme_abyssal_trench:  1400,
  theme_hell_forge:      1600,
  theme_endless_cosmos:  1800,
  theme_blood_moon:      2000,

  // 音效套件 (Audio)
  audio_absolute_tone:   100,
  audio_data_crash:      450,
  audio_star_echo:       550,
  audio_mech_legion:     650,
  audio_void_resonance:  800,
  audio_frost_chime:     1200,
  audio_abyss_whisper:   1400,
  audio_hell_forge:      1600,
  audio_forbidden_chant: 1800,
  audio_shura_blade:     2000
};

function resolvePrice(item) {
  if (PRICE_TABLE_100_2000[item.id] !== undefined) return PRICE_TABLE_100_2000[item.id];
  if (item.rarity === 'epic') return 1500;
  if (item.rarity === 'rare') return 600;
  return 150;
}

/* ---------- 基礎免費預設款（6 槽位各 1 款） ---------- */
const FREE_DEFAULTS = [
  {
    id: 'piece_default',
    slot: 'piece',
    rarity: 'common',
    name: '極簡線條',
    desc: '乾淨俐落的經典高對比幾何（X / O / △）',
    unlockType: 'free',
    price: 0,
    spec: { style: 'default' }
  },
  {
    id: 'vanish_default',
    slot: 'vanish',
    rarity: 'common',
    name: '經典微縮',
    desc: '棋子達上限時平滑縮小淡出',
    unlockType: 'free',
    price: 0,
    spec: { cssClass: 'vfx-default', durationMs: 340 }
  },
  {
    id: 'line_default',
    slot: 'line',
    rarity: 'common',
    name: '標準光束',
    desc: '簡潔俐落的純色勝利連線',
    unlockType: 'free',
    price: 0,
    spec: { style: 'default' }
  },
  {
    id: 'frame_default',
    slot: 'frame',
    rarity: 'common',
    name: '極簡框',
    desc: '低調沉穩的深色膠囊名牌',
    unlockType: 'free',
    price: 0,
    spec: { cssClass: '' }
  },
  {
    id: 'theme_obsidian',
    slot: 'theme',
    rarity: 'common',
    name: '深空黑曜',
    desc: '預設低眩光深藍黑曜競技配色',
    unlockType: 'free',
    price: 0,
    spec: {
      vars: {
        '--bg-app': '#0c1018',
        '--bg-surface': '#151c28',
        '--bg-cell': '#1b2434',
        '--bg-cell-hover': '#233045',
        '--accent': '#38bdf8',
        '--p1-color': '#38bdf8',
        '--p1-glow': 'rgba(56, 189, 248, 0.55)',
        '--p2-color': '#fb7185',
        '--p2-glow': 'rgba(251, 113, 133, 0.55)',
        '--p3-color': '#fbbf24',
        '--p3-glow': 'rgba(251, 191, 36, 0.55)'
      },
      bgFx: 'none'
    }
  },
  {
    id: 'audio_crystal',
    slot: 'audio',
    rarity: 'common',
    name: '玻璃晶體',
    desc: '清脆高頻泛音，預設純淨聲學套件',
    unlockType: 'free',
    price: 0,
    spec: { packId: 'audio_crystal' }
  }
];

/* ---------- 合併全 60 款商品至中央註冊表 ---------- */
const NEW_PIECE_IDS = new Set(PIECE_CATALOG.map(i => i.id));
const NEW_VANISH_IDS = new Set(VANISH_CATALOG.map(i => i.id));
const NEW_LINE_IDS = new Set(LINE_CATALOG.map(i => i.id));
const NEW_FRAME_IDS = new Set(FRAME_CATALOG.map(i => i.id));
const NEW_THEME_IDS = new Set(THEME_CATALOG.map(i => i.id));

const normalizedCatalog = [
  ...PIECE_CATALOG.map(i => ({
    id: i.id, slot: 'piece', rarity: i.rarity, name: i.name, desc: i.desc,
    unlockType: 'shop', price: resolvePrice(i), spec: { style: i.id }
  })),
  ...VANISH_CATALOG.map(i => ({
    id: i.id, slot: 'vanish', rarity: i.rarity, name: i.name, desc: i.desc,
    unlockType: 'shop', price: resolvePrice(i), spec: { isVfx60: true, durationMs: i.durationMs || 450, cssClass: '' }
  })),
  ...LINE_CATALOG.map(i => ({
    id: i.id, slot: 'line', rarity: i.rarity, name: i.name, desc: i.desc,
    unlockType: 'shop', price: resolvePrice(i), spec: { style: i.id }
  })),
  ...FRAME_CATALOG.map(i => ({
    id: i.id, slot: 'frame', rarity: i.rarity, name: i.name, desc: i.desc,
    unlockType: 'shop', price: resolvePrice(i), spec: { cssClass: i.cssClass }
  })),
  ...THEME_CATALOG.map(i => ({
    id: i.id, slot: 'theme', rarity: i.rarity, name: i.name, desc: i.desc,
    unlockType: 'shop', price: resolvePrice(i), spec: { vars: i.vars, bgFx: i.bgFx || 'none' }
  })),
  ...AUDIO_CATALOG.map(i => ({
    id: i.id, slot: 'audio', rarity: i.rarity, name: i.name, desc: i.desc,
    unlockType: 'shop', price: resolvePrice(i), spec: { packId: i.id }
  }))
];

export const COSMETIC_REGISTRY = [...FREE_DEFAULTS, ...normalizedCatalog];
export const COSMETIC_CATALOG = COSMETIC_REGISTRY;
export const ITEM_MAP = new Map(COSMETIC_REGISTRY.map((item) => [item.id, item]));

export function getCosmeticById(id) {
  return ITEM_MAP.get(id) || null;
}
export const getCosmeticItem = getCosmeticById;
export const getCosmetic = getCosmeticById;

export function getCosmeticsBySlot(slot) {
  return COSMETIC_REGISTRY.filter((item) => item.slot === slot);
}
export const getItemsBySlot = getCosmeticsBySlot;
export const getCatalogBySlot = getCosmeticsBySlot;

/* ---------- 消失特效規格與統一播放介面 ---------- */
export function getVanishSpec(vanishId) {
  injectVfxStyles();
  const item = ITEM_MAP.get(vanishId) || ITEM_MAP.get('vanish_default');
  return item.spec;
}

export function playVanishEffect(cellEl, svgEl, vanishId, { keepPieceAfter = false } = {}) {
  injectVfxStyles();
  if (NEW_VANISH_IDS.has(vanishId) && cellEl) {
    return playVanish60(cellEl, svgEl, vanishId, { speed: 1, keepPieceAfter });
  }
  const spec = getVanishSpec('vanish_default');
  if (!svgEl) return Promise.resolve();
  svgEl.classList.remove('vfx-default');
  void svgEl.getBoundingClientRect();
  svgEl.classList.add(spec.cssClass);
  return new Promise((resolve) => {
    setTimeout(() => {
      svgEl.classList.remove(spec.cssClass);
      if (!keepPieceAfter) svgEl.innerHTML = '';
      resolve();
    }, spec.durationMs + 80);
  });
}

/* ---------- 座位外觀解析（支援純淨視角還原） ---------- */
export function resolveSeatAppearance(seatIdx, loadout, { isSelf = false, cleanView = false } = {}) {
  if (!isSelf && cleanView) {
    return {
      pieceId: 'piece_default',
      vanishId: 'vanish_default',
      lineId: 'line_default',
      frameId: 'frame_default'
    };
  }
  const eq = loadout || {};
  return {
    pieceId: ITEM_MAP.has(eq.piece) ? eq.piece : 'piece_default',
    vanishId: ITEM_MAP.has(eq.vanish) ? eq.vanish : 'vanish_default',
    lineId: ITEM_MAP.has(eq.line) ? eq.line : 'line_default',
    frameId: ITEM_MAP.has(eq.frame) ? eq.frame : 'frame_default'
  };
}

/* ---------- 60x60 SVG 棋子幾何生成器 ---------- */
export function resolvePieceSVG(pieceId, seatIdx) {
  if (NEW_PIECE_IDS.has(pieceId)) {
    injectPieceStyles();
    return renderPiece60SVG(pieceId, seatIdx);
  }
  const seat = ((Number(seatIdx) || 0) % 3 + 3) % 3;
  if (seat === 0) {
    return `<path d="M15 15 L45 45 M45 15 L15 45" stroke="currentColor" stroke-width="6.5" stroke-linecap="round"/>`;
  }
  if (seat === 1) {
    return `<circle cx="30" cy="30" r="16.5" fill="none" stroke="currentColor" stroke-width="6.5"/>`;
  }
  return `<polygon points="30,10 50,46 10,46" fill="none" stroke="currentColor" stroke-width="6" stroke-linejoin="round"/>`;
}

/* ---------- 棋盤主題變數與背景光影層套用 ---------- */
export function applyBoardTheme(themeId) {
  if (typeof document === 'undefined') return;
  const bgFxEl = document.getElementById('theme-bg-fx');
  if (NEW_THEME_IDS.has(themeId)) {
    const t = applyThemeVars(themeId, document.documentElement);
    if (bgFxEl) bgFxEl.style.background = t.bgFx || 'none';
    return;
  }
  const item = ITEM_MAP.get(themeId) || ITEM_MAP.get('theme_obsidian');
  const vars = item?.spec?.vars || {};
  const root = document.documentElement;
  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v);
  }
  if (bgFxEl) bgFxEl.style.background = item?.spec?.bgFx || 'none';
}

/* ---------- 勝利連線光束渲染（全面改用真實 DOM 中心像素鎖定） ---------- */
export function clearWinLine(svgEl) {
  clearWinLine60(svgEl);
}

export function renderWinLine(svgEl, winLine, winner, lineId = 'line_default', boardWrapperEl = null) {
  if (!svgEl || !Array.isArray(winLine) || winLine.length < 2) return;
  const wrapper = boardWrapperEl || svgEl.parentElement;

  if (NEW_LINE_IDS.has(lineId) && wrapper) {
    renderWinLine60(svgEl, wrapper, winLine, winner, lineId, { speed: 1 });
    return;
  }

  // 預設光束也使用真實 DOM 中心像素，徹底根治偏左問題
  const box = wrapper ? wrapper.getBoundingClientRect() : { left: 0, top: 0, width: 500, height: 500 };
  const w = Math.max(1, box.width);
  const h = Math.max(1, box.height);
  svgEl.setAttribute('viewBox', `0 0 ${w.toFixed(1)} ${h.toFixed(1)}`);

  const getCenter = (idx) => {
    const cellEl = wrapper?.querySelector(`[data-cell="${idx}"]`);
    if (cellEl) {
      const r = cellEl.getBoundingClientRect();
      return { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 };
    }
    return { x: ((idx % 5) + 0.5) * (w / 5), y: (Math.floor(idx / 5) + 0.5) * (h / 5) };
  };

  const pStart = getCenter(winLine[0]);
  const pEnd = getCenter(winLine[winLine.length - 1]);
  const colorVar = winner === 1 ? 'var(--p1-color)' : winner === 2 ? 'var(--p2-color)' : 'var(--p3-color)';

  svgEl.innerHTML = `
    <line class="win-beam" pathLength="100" x1="${pStart.x}" y1="${pStart.y}" x2="${pEnd.x}" y2="${pEnd.y}"
      stroke="${colorVar}" stroke-width="10" stroke-linecap="round"/>
  `;
}

/* ---------- 玩家名牌框 HTML ---------- */
export function renderIdentityBadge(name, frameId = 'frame_default') {
  if (NEW_FRAME_IDS.has(frameId)) {
    injectEnvStyles();
    return renderFrameBadge(name, frameId);
  }
  const safeName = String(name || '旅人')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
  return `<span class="id-badge">${safeName}</span>`;
}
