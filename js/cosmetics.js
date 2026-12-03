/**
 * 部件四：視覺造型註冊表、幾何邊界校準與特效渲染器 (js/cosmetics.js)
 * 版本：v3.0.1（補齊 getCosmeticItem 具名匯出別名、校準三角形內切圓幾何邊界、內嵌消失特效保底）
 */

export const COSMETIC_REGISTRY = [
  // ==================== 1. 棋子形態 (piece) ====================
  {
    id: 'piece_default',
    slot: 'piece',
    name: '極簡線條',
    desc: '乾淨俐落的經典高對比幾何（X / O / △）',
    unlockType: 'free',
    price: 0,
    spec: { style: 'default' }
  },
  {
    id: 'piece_origami',
    slot: 'piece',
    name: '立體折紙',
    desc: '多面體折痕與分區明暗切面，呈現立體紙雕質感',
    unlockType: 'coins',
    price: 150,
    spec: { style: 'origami' }
  },
  {
    id: 'piece_eclipse',
    slot: 'piece',
    name: '日蝕金環',
    desc: '粗實心建築結構搭配雙層偏心日蝕幾何',
    unlockType: 'coins',
    price: 150,
    spec: { style: 'eclipse' }
  },
  {
    id: 'piece_neon',
    slot: 'piece',
    name: '霓虹星核',
    desc: '雙層光暈外框搭配實心能量核心',
    unlockType: 'coins',
    price: 150,
    spec: { style: 'neon' }
  },
  {
    id: 'piece_cyber',
    slot: 'piece',
    name: '賽博裝甲',
    desc: '銳利機甲切角與戰術準星刻度',
    unlockType: 'coins',
    price: 320,
    spec: { style: 'cyber' }
  },
  {
    id: 'piece_sacred',
    slot: 'piece',
    name: '神聖徽印',
    desc: '對稱古典紋章與雙重幾何結界',
    unlockType: 'coins',
    price: 320,
    spec: { style: 'sacred' }
  },

  // ==================== 2. 消失特效 (vanish) ====================
  {
    id: 'vanish_default',
    slot: 'vanish',
    name: '經典微縮',
    desc: '棋子達上限時平滑縮小淡出',
    unlockType: 'free',
    price: 0,
    spec: { cssClass: 'vfx-default', durationMs: 340 }
  },
  {
    id: 'vanish_fold',
    slot: 'vanish',
    name: '空間折疊',
    desc: '沿水平軸線壓縮折疊後瞬間收束',
    unlockType: 'coins',
    price: 120,
    spec: { cssClass: 'vfx-fold', durationMs: 400 }
  },
  {
    id: 'vanish_shockwave',
    slot: 'vanish',
    name: '超新星爆裂',
    desc: '高能膨脹閃光後震盪擴散消散',
    unlockType: 'coins',
    price: 180,
    spec: { cssClass: 'vfx-shockwave', durationMs: 450 }
  },
  {
    id: 'vanish_glitch',
    slot: 'vanish',
    name: '故障訊號',
    desc: '數位錯位切變與訊號雜訊崩解',
    unlockType: 'coins',
    price: 220,
    spec: { cssClass: 'vfx-glitch', durationMs: 420 }
  },
  {
    id: 'vanish_bokeh',
    slot: 'vanish',
    name: '光學散景',
    desc: '大光圈失焦彌散成柔和光斑',
    unlockType: 'coins',
    price: 260,
    spec: { cssClass: 'vfx-bokeh', durationMs: 440 }
  },
  {
    id: 'vanish_singularity',
    slot: 'vanish',
    name: '黑洞漩渦',
    desc: '高速自旋坍縮吸入奇異點',
    unlockType: 'coins',
    price: 350,
    spec: { cssClass: 'vfx-singularity', durationMs: 480 }
  },

  // ==================== 3. 勝利連線光束 (line) ====================
  {
    id: 'line_default',
    slot: 'line',
    name: '標準光束',
    desc: '簡潔俐落的純色勝利連線',
    unlockType: 'free',
    price: 0,
    spec: { style: 'default' }
  },
  {
    id: 'line_ribbon',
    slot: 'line',
    name: '幾何緞帶',
    desc: '雙層摺紙緞帶搭配端點菱形徽記',
    unlockType: 'coins',
    price: 140,
    spec: { style: 'ribbon' }
  },
  {
    id: 'line_plasma',
    slot: 'line',
    name: '雙軌電漿',
    desc: '雙重平行導軌與高熱核心絲線',
    unlockType: 'coins',
    price: 200,
    spec: { style: 'plasma' }
  },
  {
    id: 'line_aurora',
    slot: 'line',
    name: '彩虹極光',
    desc: '多段光譜漸層與柔光外暈',
    unlockType: 'coins',
    price: 280,
    spec: { style: 'aurora' }
  },
  {
    id: 'line_lightning',
    slot: 'line',
    name: '高壓雷電',
    desc: '鋸齒狀高壓電弧貫穿連線格位',
    unlockType: 'coins',
    price: 340,
    spec: { style: 'lightning' }
  },

  // ==================== 4. 名牌框 (frame) ====================
  {
    id: 'frame_default',
    slot: 'frame',
    name: '極簡框',
    desc: '低調沉穩的深色膠囊名牌',
    unlockType: 'free',
    price: 0,
    spec: { cssClass: '' }
  },
  {
    id: 'frame_rosegold',
    slot: 'frame',
    name: '玫瑰金環',
    desc: '暖調玫瑰金金屬光澤邊框',
    unlockType: 'coins',
    price: 160,
    spec: { cssClass: 'frame-rosegold' }
  },
  {
    id: 'frame_prism',
    slot: 'frame',
    name: '稜鏡光譜',
    desc: '天藍與紫羅蘭雙色折射漸層框',
    unlockType: 'coins',
    price: 240,
    spec: { cssClass: 'frame-prism' }
  },
  {
    id: 'frame_eclipse',
    slot: 'frame',
    name: '日蝕曜金',
    desc: '黑曜底色鑲嵌日冕金邊',
    unlockType: 'coins',
    price: 300,
    spec: { cssClass: 'frame-eclipse' }
  },
  {
    id: 'frame_sacred',
    slot: 'frame',
    name: '翡翠聖紋',
    desc: '青碧色古典結界邊框',
    unlockType: 'coins',
    price: 300,
    spec: { cssClass: 'frame-sacred' }
  },

  // ==================== 5. 棋盤主題 (theme) ====================
  {
    id: 'theme_obsidian',
    slot: 'theme',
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
      }
    }
  },
  {
    id: 'theme_slate',
    slot: 'theme',
    name: '霧藍石板',
    desc: '冷調岩灰石板與冰藍高對比棋色',
    unlockType: 'coins',
    price: 180,
    spec: {
      vars: {
        '--bg-app': '#0f172a',
        '--bg-surface': '#1e293b',
        '--bg-cell': '#273549',
        '--bg-cell-hover': '#334155',
        '--accent': '#60a5fa',
        '--p1-color': '#60a5fa',
        '--p1-glow': 'rgba(96, 165, 250, 0.55)',
        '--p2-color': '#f472b6',
        '--p2-glow': 'rgba(244, 114, 182, 0.55)',
        '--p3-color': '#facc15',
        '--p3-glow': 'rgba(250, 204, 21, 0.55)'
      }
    }
  },
  {
    id: 'theme_jade',
    slot: 'theme',
    name: '幽谷翡翠',
    desc: '墨綠竹林質感搭配碧玉與琥珀棋子',
    unlockType: 'coins',
    price: 240,
    spec: {
      vars: {
        '--bg-app': '#091512',
        '--bg-surface': '#11241f',
        '--bg-cell': '#17312a',
        '--bg-cell-hover': '#1f4037',
        '--accent': '#2dd4bf',
        '--p1-color': '#2dd4bf',
        '--p1-glow': 'rgba(45, 212, 191, 0.55)',
        '--p2-color': '#fb923c',
        '--p2-glow': 'rgba(251, 146, 60, 0.55)',
        '--p3-color': '#fde047',
        '--p3-glow': 'rgba(253, 224, 71, 0.55)'
      }
    }
  },
  {
    id: 'theme_crimson',
    slot: 'theme',
    name: '緋紅競技',
    desc: '暗酒紅電競舞台與高飽和霓虹對比',
    unlockType: 'coins',
    price: 280,
    spec: {
      vars: {
        '--bg-app': '#160b10',
        '--bg-surface': '#24121a',
        '--bg-cell': '#301823',
        '--bg-cell-hover': '#3f202e',
        '--accent': '#fb7185',
        '--p1-color': '#38bdf8',
        '--p1-glow': 'rgba(56, 189, 248, 0.55)',
        '--p2-color': '#fb7185',
        '--p2-glow': 'rgba(251, 113, 133, 0.55)',
        '--p3-color': '#fbbf24',
        '--p3-glow': 'rgba(251, 191, 36, 0.55)'
      }
    }
  },
  {
    id: 'theme_blueprint',
    slot: 'theme',
    name: '建築藍圖',
    desc: '經典製圖深藍網格與製圖白金線條',
    unlockType: 'coins',
    price: 320,
    spec: {
      vars: {
        '--bg-app': '#081a2e',
        '--bg-surface': '#0e2744',
        '--bg-cell': '#143459',
        '--bg-cell-hover': '#1b4370',
        '--accent': '#7dd3fc',
        '--p1-color': '#e0f2fe',
        '--p1-glow': 'rgba(224, 242, 254, 0.55)',
        '--p2-color': '#fda4af',
        '--p2-glow': 'rgba(253, 164, 175, 0.55)',
        '--p3-color': '#fde047',
        '--p3-glow': 'rgba(253, 224, 71, 0.55)'
      }
    }
  },

  // ==================== 6. 聲學套件 (audio) ====================
  {
    id: 'audio_crystal',
    slot: 'audio',
    name: '玻璃晶體',
    desc: '清脆高頻泛音，預設純淨聲學套件',
    unlockType: 'free',
    price: 0,
    spec: { packId: 'audio_crystal' }
  },
  {
    id: 'audio_wood',
    slot: 'audio',
    name: '原木棋枰',
    desc: '溫潤木質共鳴與沉穩落子聲',
    unlockType: 'coins',
    price: 150,
    spec: { packId: 'audio_wood' }
  },
  {
    id: 'audio_shutter',
    slot: 'audio',
    name: '機械快門',
    desc: '清脆單眼快門與精密齒輪卡榫聲',
    unlockType: 'coins',
    price: 220,
    spec: { packId: 'audio_shutter' }
  },
  {
    id: 'audio_synth',
    slot: 'audio',
    name: '類比合成器',
    desc: '復古電子波形與和弦共振音效',
    unlockType: 'coins',
    price: 280,
    spec: { packId: 'audio_synth' }
  }
];

export const COSMETIC_CATALOG = COSMETIC_REGISTRY;
export const ITEM_MAP = new Map(COSMETIC_REGISTRY.map((item) => [item.id, item]));

export function getCosmeticById(id) {
  return ITEM_MAP.get(id) || null;
}

export const getCosmeticItem = getCosmeticById;
export const getCosmetic = getCosmeticById;

export function getItemsBySlot(slot) {
  return COSMETIC_REGISTRY.filter((item) => item.slot === slot);
}

export const getCatalogBySlot = getItemsBySlot;

/* ---------- 內嵌消失特效樣式保底（防止舊快取導致動畫遺失） ---------- */
let vfxStylesInjected = false;
function ensureVfxStylesInjected() {
  if (vfxStylesInjected || typeof document === 'undefined') return;
  vfxStylesInjected = true;
  if (document.getElementById('vfx-injected-styles')) return;
  const style = document.createElement('style');
  style.id = 'vfx-injected-styles';
  style.textContent = `
    .piece-slot { transform-origin: center; transform-box: fill-box; }
    .vfx-default { animation: vfxDefault 0.34s ease-in forwards !important; }
    @keyframes vfxDefault { to { transform: scale(0.45); opacity: 0; } }
    .vfx-fold { animation: vfxFold 0.4s cubic-bezier(0.4, 0, 0.2, 1) forwards !important; }
    @keyframes vfxFold {
      0%   { transform: scale(1, 1); opacity: 1; }
      45%  { transform: scale(1.18, 0.06); opacity: 0.92; filter: brightness(1.5); }
      100% { transform: scale(0, 0); opacity: 0; }
    }
    .vfx-shockwave { animation: vfxShockwave 0.45s cubic-bezier(0.16, 1, 0.3, 1) forwards !important; }
    @keyframes vfxShockwave {
      0%   { transform: scale(1); opacity: 1; filter: brightness(1); }
      35%  { transform: scale(1.55); opacity: 1; filter: brightness(2.6) drop-shadow(0 0 12px currentColor); }
      70%  { transform: scale(0.8); opacity: 0.7; filter: brightness(1.8); }
      100% { transform: scale(1.75); opacity: 0; filter: brightness(3); }
    }
    .vfx-glitch { animation: vfxGlitch 0.42s steps(2, end) forwards !important; }
    @keyframes vfxGlitch {
      0%   { transform: translate(0, 0) skewX(0deg); opacity: 1; }
      25%  { transform: translate(-7px, 2px) skewX(20deg); opacity: 0.85; }
      50%  { transform: translate(7px, -2px) skewX(-20deg); opacity: 0.7; }
      75%  { transform: translate(-4px, -1px) scale(0.8); opacity: 0.4; }
      100% { transform: translate(0, 0) scale(0.3); opacity: 0; }
    }
    .vfx-bokeh { animation: vfxBokeh 0.44s ease-out forwards !important; }
    @keyframes vfxBokeh {
      0%   { transform: scale(1); opacity: 1; filter: blur(0px); }
      100% { transform: scale(1.6); opacity: 0; filter: blur(6px) brightness(1.9); }
    }
    .vfx-singularity { animation: vfxSingularity 0.48s cubic-bezier(0.55, 0, 1, 0.45) forwards !important; }
    @keyframes vfxSingularity {
      0%   { transform: rotate(0deg) scale(1); opacity: 1; }
      50%  { transform: rotate(180deg) scale(0.75); opacity: 0.9; filter: brightness(1.7); }
      100% { transform: rotate(540deg) scale(0); opacity: 0; }
    }
  `;
  document.head.appendChild(style);
}

export function getVanishSpec(vanishId) {
  ensureVfxStylesInjected();
  const item = ITEM_MAP.get(vanishId) || ITEM_MAP.get('vanish_default');
  return item.spec;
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

/* ---------- 60x60 SVG 棋子幾何生成器（三角形內心 (30, 34.5) 嚴格內含校準） ---------- */
export function resolvePieceSVG(pieceId, seatIdx) {
  const item = ITEM_MAP.get(pieceId) || ITEM_MAP.get('piece_default');
  const style = item.spec?.style || 'default';
  const seat = ((Number(seatIdx) || 0) % 3 + 3) % 3;

  // 1. 極簡線條 (default)
  if (style === 'default') {
    if (seat === 0) {
      return `
        <path d="M15 15 L45 45 M45 15 L15 45" stroke="currentColor" stroke-width="6.5" stroke-linecap="round"/>
      `;
    }
    if (seat === 1) {
      return `
        <circle cx="30" cy="30" r="16.5" fill="none" stroke="currentColor" stroke-width="6.5"/>
      `;
    }
    return `
      <polygon points="30,10 50,46 10,46" fill="none" stroke="currentColor" stroke-width="6" stroke-linejoin="round"/>
    `;
  }

  // 2. 立體折紙 (origami)：分區明暗紙面與山谷折線，無泛光
  if (style === 'origami') {
    if (seat === 0) {
      return `
        <polygon points="12,17 17,12 30,25 25,30" fill="currentColor" opacity="0.92"/>
        <polygon points="43,12 48,17 35,30 30,25" fill="currentColor" opacity="0.62"/>
        <polygon points="12,43 25,30 30,35 17,48" fill="currentColor" opacity="0.58"/>
        <polygon points="30,35 35,30 48,43 43,48" fill="currentColor" opacity="0.88"/>
        <polygon points="30,24 36,30 30,36 24,30" fill="currentColor" opacity="0.35" stroke="currentColor" stroke-width="1.4"/>
        <path d="M14.5 14.5 L45.5 45.5 M45.5 14.5 L14.5 45.5" stroke="rgba(255,255,255,0.45)" stroke-width="1.2"/>
      `;
    }
    if (seat === 1) {
      return `
        <polygon points="30,10 44,16 39,22 30,18" fill="currentColor" opacity="0.92"/>
        <polygon points="44,16 50,30 42,30 39,22" fill="currentColor" opacity="0.58"/>
        <polygon points="50,30 44,44 39,38 42,30" fill="currentColor" opacity="0.86"/>
        <polygon points="44,44 30,50 30,42 39,38" fill="currentColor" opacity="0.52"/>
        <polygon points="30,50 16,44 21,38 30,42" fill="currentColor" opacity="0.88"/>
        <polygon points="16,44 10,30 18,30 21,38" fill="currentColor" opacity="0.55"/>
        <polygon points="10,30 16,16 21,22 18,30" fill="currentColor" opacity="0.84"/>
        <polygon points="16,16 30,10 30,18 21,22" fill="currentColor" opacity="0.64"/>
        <polygon points="30,10 44,16 50,30 44,44 30,50 16,44 10,30 16,16" fill="none" stroke="rgba(255,255,255,0.38)" stroke-width="1.2"/>
      `;
    }
    // 三角形三面紙雕金字塔，交匯於內心 (30, 34.5)
    return `
      <polygon points="30,9 30,34.5 9,47" fill="currentColor" opacity="0.92"/>
      <polygon points="30,9 51,47 30,34.5" fill="currentColor" opacity="0.62"/>
      <polygon points="9,47 30,34.5 51,47" fill="currentColor" opacity="0.38"/>
      <polygon points="30,9 51,47 9,47" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
      <path d="M30 9 L30 34.5 M51 47 L30 34.5 M9 47 L30 34.5" stroke="rgba(255,255,255,0.48)" stroke-width="1.3"/>
    `;
  }

  // 3. 日蝕金環 (eclipse)：建築厚實輪廓 + 偏心日蝕環 + 嚴格內含核心
  if (style === 'eclipse') {
    if (seat === 0) {
      return `
        <path d="M14 14 L46 46 M46 14 L14 46" stroke="currentColor" stroke-width="6.5" stroke-linecap="butt"/>
        <circle cx="31.5" cy="28.5" r="11" fill="none" stroke="currentColor" stroke-width="2" opacity="0.85"/>
        <circle cx="30" cy="30" r="3.5" fill="currentColor"/>
      `;
    }
    if (seat === 1) {
      return `
        <circle cx="30" cy="30" r="17" fill="none" stroke="currentColor" stroke-width="5.5"/>
        <circle cx="32.5" cy="27.5" r="9.5" fill="none" stroke="currentColor" stroke-width="2" opacity="0.85"/>
        <circle cx="33.5" cy="26.5" r="3.5" fill="currentColor"/>
      `;
    }
    // 外三角 (30,9)-(51,47)-(9,47) 內心在 (30,34.5)，內環半徑 6.2 絕對不超出邊界
    return `
      <polygon points="30,9 51,47 9,47" fill="none" stroke="currentColor" stroke-width="5.2" stroke-linejoin="round"/>
      <circle cx="30" cy="34.5" r="6.2" fill="none" stroke="currentColor" stroke-width="1.9" opacity="0.9"/>
      <circle cx="31.4" cy="33.4" r="2.3" fill="currentColor"/>
    `;
  }

  // 4. 霓虹星核 (neon)：雙層光暈外框 + 實心能量核心
  if (style === 'neon') {
    if (seat === 0) {
      return `
        <path d="M14 14 L46 46 M46 14 L14 46" stroke="currentColor" stroke-width="9" stroke-linecap="round" opacity="0.24"/>
        <path d="M15 15 L45 45 M45 15 L15 45" stroke="currentColor" stroke-width="3.6" stroke-linecap="round"/>
        <polygon points="30,23 37,30 30,37 23,30" fill="currentColor"/>
      `;
    }
    if (seat === 1) {
      return `
        <circle cx="30" cy="30" r="17.5" fill="none" stroke="currentColor" stroke-width="3.5"/>
        <circle cx="30" cy="30" r="12" fill="none" stroke="currentColor" stroke-width="2" opacity="0.35"/>
        <circle cx="30" cy="30" r="6.2" fill="currentColor"/>
      `;
    }
    // 能量核心嚴格置於三角形內心 (30, 34.5)，半徑 4.8
    return `
      <polygon points="30,9 51,47 9,47" fill="none" stroke="currentColor" stroke-width="4.2" stroke-linejoin="round"/>
      <polygon points="30,16 45,43 15,43" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.38" stroke-linejoin="round"/>
      <circle cx="30" cy="34.5" r="4.8" fill="currentColor"/>
    `;
  }

  // 5. 賽博裝甲 (cyber)：機甲切角與戰術準星
  if (style === 'cyber') {
    if (seat === 0) {
      return `
        <path d="M13 18 L18 13 L30 25 L42 13 L47 18 L35 30 L47 42 L42 47 L30 35 L18 47 L13 42 L25 30 Z" fill="none" stroke="currentColor" stroke-width="3"/>
        <rect x="27" y="27" width="6" height="6" fill="currentColor"/>
        <path d="M30 8 V14 M30 46 V52 M8 30 H14 M46 30 H52" stroke="currentColor" stroke-width="2"/>
      `;
    }
    if (seat === 1) {
      return `
        <polygon points="22,11 38,11 49,22 49,38 38,49 22,49 11,38 11,22" fill="none" stroke="currentColor" stroke-width="4.5"/>
        <circle cx="30" cy="30" r="9.5" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="6 4"/>
        <path d="M30 7 V15 M30 45 V53 M7 30 H15 M45 30 H53" stroke="currentColor" stroke-width="2.4"/>
      `;
    }
    return `
      <polygon points="30,9 51,47 9,47" fill="none" stroke="currentColor" stroke-width="4.8" stroke-linejoin="miter"/>
      <path d="M22 39 L30 25 L38 39" fill="none" stroke="currentColor" stroke-width="2" opacity="0.85"/>
      <circle cx="30" cy="35" r="3.4" fill="none" stroke="currentColor" stroke-width="1.8"/>
      <path d="M30 29 V41 M24 35 H36" stroke="currentColor" stroke-width="1.5"/>
    `;
  }

  // 6. 神聖徽印 (sacred)：雙重幾何結界與對稱紋章
  if (seat === 0) {
    return `
      <path d="M15 15 L45 45 M45 15 L15 45" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>
      <polygon points="30,11 49,30 30,49 11,30" fill="none" stroke="currentColor" stroke-width="2.2"/>
      <circle cx="30" cy="11" r="2.4" fill="currentColor"/>
      <circle cx="49" cy="30" r="2.4" fill="currentColor"/>
      <circle cx="30" cy="49" r="2.4" fill="currentColor"/>
      <circle cx="11" cy="30" r="2.4" fill="currentColor"/>
    `;
  }
  if (seat === 1) {
    return `
      <circle cx="30" cy="30" r="17.5" fill="none" stroke="currentColor" stroke-width="3.6"/>
      <circle cx="30" cy="30" r="11.5" fill="none" stroke="currentColor" stroke-width="1.8"/>
      <polygon points="30,18 33,27 42,30 33,33 30,42 27,33 18,30 27,27" fill="currentColor"/>
    `;
  }
  // 雙重神聖三角 + 嚴格內含於內心 (30, 34.5) 的小徽印圓環 (r=4.2)
  return `
    <polygon points="30,8 52,47 8,47" fill="none" stroke="currentColor" stroke-width="3.8" stroke-linejoin="round"/>
    <polygon points="30,17 44,42 16,42" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    <circle cx="30" cy="34.5" r="4.2" fill="none" stroke="currentColor" stroke-width="1.8"/>
    <circle cx="30" cy="34.5" r="1.6" fill="currentColor"/>
  `;
}

/* ---------- 棋盤主題變數套用 ---------- */
export function applyBoardTheme(themeId) {
  if (typeof document === 'undefined') return;
  const item = ITEM_MAP.get(themeId) || ITEM_MAP.get('theme_obsidian');
  const vars = item?.spec?.vars || {};
  const root = document.documentElement;
  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v);
  }
}

/* ---------- 勝利連線光束渲染 (500x500 SVG) ---------- */
function cellToCoord(cellIdx) {
  const col = cellIdx % 5;
  const row = Math.floor(cellIdx / 5);
  return { x: col * 100 + 50, y: row * 100 + 50 };
}

export function clearWinLine(svgEl) {
  if (svgEl) svgEl.innerHTML = '';
}

export function renderWinLine(svgEl, winLine, winner, lineId = 'line_default') {
  if (!svgEl || !Array.isArray(winLine) || winLine.length < 2) return;
  const pStart = cellToCoord(winLine[0]);
  const pEnd = cellToCoord(winLine[winLine.length - 1]);
  const colorVar = winner === 1 ? 'var(--p1-color)' : winner === 2 ? 'var(--p2-color)' : 'var(--p3-color)';
  const item = ITEM_MAP.get(lineId) || ITEM_MAP.get('line_default');
  const style = item.spec?.style || 'default';

  if (style === 'ribbon') {
    svgEl.innerHTML = `
      <line class="win-beam" pathLength="100" x1="${pStart.x}" y1="${pStart.y}" x2="${pEnd.x}" y2="${pEnd.y}"
        stroke="${colorVar}" stroke-width="24" stroke-linecap="round" opacity="0.28"/>
      <line class="win-beam" pathLength="100" x1="${pStart.x}" y1="${pStart.y}" x2="${pEnd.x}" y2="${pEnd.y}"
        stroke="${colorVar}" stroke-width="8" stroke-linecap="round"/>
      <polygon points="${pStart.x},${pStart.y - 14} ${pStart.x + 14},${pStart.y} ${pStart.x},${pStart.y + 14} ${pStart.x - 14},${pStart.y}" fill="${colorVar}"/>
      <polygon points="${pEnd.x},${pEnd.y - 14} ${pEnd.x + 14},${pEnd.y} ${pEnd.x},${pEnd.y + 14} ${pEnd.x - 14},${pEnd.y}" fill="${colorVar}"/>
    `;
    return;
  }

  if (style === 'plasma') {
    const dx = pEnd.x - pStart.x;
    const dy = pEnd.y - pStart.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * 9;
    const ny = (dx / len) * 9;
    svgEl.innerHTML = `
      <line class="win-beam" pathLength="100" x1="${pStart.x + nx}" y1="${pStart.y + ny}" x2="${pEnd.x + nx}" y2="${pEnd.y + ny}"
        stroke="${colorVar}" stroke-width="4" stroke-linecap="round" opacity="0.85"/>
      <line class="win-beam" pathLength="100" x1="${pStart.x - nx}" y1="${pStart.y - ny}" x2="${pEnd.x - nx}" y2="${pEnd.y - ny}"
        stroke="${colorVar}" stroke-width="4" stroke-linecap="round" opacity="0.85"/>
      <line class="win-beam" pathLength="100" x1="${pStart.x}" y1="${pStart.y}" x2="${pEnd.x}" y2="${pEnd.y}"
        stroke="#ffffff" stroke-width="5" stroke-linecap="round"/>
    `;
    return;
  }

  if (style === 'aurora') {
    const gradId = `aurora_grad_${Date.now()}`;
    svgEl.innerHTML = `
      <defs>
        <linearGradient id="${gradId}" x1="${pStart.x}" y1="${pStart.y}" x2="${pEnd.x}" y2="${pEnd.y}" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8"/>
          <stop offset="50%" stop-color="#c084fc"/>
          <stop offset="100%" stop-color="#fbbf24"/>
        </linearGradient>
      </defs>
      <line class="win-beam" pathLength="100" x1="${pStart.x}" y1="${pStart.y}" x2="${pEnd.x}" y2="${pEnd.y}"
        stroke="url(#${gradId})" stroke-width="26" stroke-linecap="round" opacity="0.32"/>
      <line class="win-beam" pathLength="100" x1="${pStart.x}" y1="${pStart.y}" x2="${pEnd.x}" y2="${pEnd.y}"
        stroke="url(#${gradId})" stroke-width="11" stroke-linecap="round"/>
    `;
    return;
  }

  if (style === 'lightning') {
    const dx = pEnd.x - pStart.x;
    const dy = pEnd.y - pStart.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const steps = 8;
    const pts = [`${pStart.x},${pStart.y}`];
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const offset = (i % 2 === 0 ? 1 : -1) * 14;
      pts.push(`${(pStart.x + dx * t + nx * offset).toFixed(1)},${(pStart.y + dy * t + ny * offset).toFixed(1)}`);
    }
    pts.push(`${pEnd.x},${pEnd.y}`);
    const polyPts = pts.join(' ');
    svgEl.innerHTML = `
      <polyline class="win-beam" pathLength="100" points="${polyPts}" fill="none"
        stroke="${colorVar}" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" opacity="0.32"/>
      <polyline class="win-beam" pathLength="100" points="${polyPts}" fill="none"
        stroke="${colorVar}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
      <polyline class="win-beam" pathLength="100" points="${polyPts}" fill="none"
        stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    `;
    return;
  }

  svgEl.innerHTML = `
    <line class="win-beam" pathLength="100" x1="${pStart.x}" y1="${pStart.y}" x2="${pEnd.x}" y2="${pEnd.y}"
      stroke="${colorVar}" stroke-width="12" stroke-linecap="round"/>
  `;
}

/* ---------- 頂部玩家名牌框 HTML ---------- */
export function renderIdentityBadge(name, frameId = 'frame_default') {
  const item = ITEM_MAP.get(frameId) || ITEM_MAP.get('frame_default');
  const cls = item?.spec?.cssClass ? `id-badge ${item.spec.cssClass}` : 'id-badge';
  const safeName = String(name || '旅人')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
  return `<span class="${cls}">${safeName}</span>`;
}
