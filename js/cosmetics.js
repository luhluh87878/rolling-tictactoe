/**
 * 部件六：幾何造型系統與多風格特效渲染管線 (js/cosmetics.js)
 * 版本：v1.4.0（精準幾何邊界校準、多風格高質感造型、無越界保證）
 */

import { CONFIG } from './config.js';

const P = CONFIG.ECONOMY.prices;

export const COSMETIC_REGISTRY = Object.freeze([
  // -------------------- 1. 棋子形態 (piece) - 全部嚴格校準於 60x60 安全區內 --------------------
  {
    id: 'piece_default',
    slot: 'piece',
    name: '極簡線條',
    desc: '乾淨俐落的經典高對比幾何（X / O / △）',
    unlockType: 'free',
    price: 0,
    spec: {
      strokeWidth: 5.2,
      glow: false,
      shapes: [
        '<path pathLength="100" d="M15 15 L45 45"/><path pathLength="100" d="M45 15 L15 45"/>',
        '<circle pathLength="100" cx="30" cy="30" r="16"/>',
        '<polygon pathLength="100" points="30,12 47,44 13,44"/>'
      ]
    }
  },
  {
    id: 'piece_origami',
    slot: 'piece',
    name: '立體折紙',
    desc: '多面體折痕與分區明暗切面，呈現立體紙雕質感',
    unlockType: 'shop',
    price: P.piece.common,
    spec: {
      strokeWidth: 2.6,
      glow: false,
      shapes: [
        // X：四葉立體風車折面
        '<polygon points="30,30 14,14 23,11" fill="currentColor" fill-opacity="0.45"/><polygon points="30,30 14,14 11,23" fill="currentColor" fill-opacity="0.18"/><polygon points="30,30 46,14 49,23" fill="currentColor" fill-opacity="0.45"/><polygon points="30,30 46,14 37,11" fill="currentColor" fill-opacity="0.18"/><polygon points="30,30 46,46 37,49" fill="currentColor" fill-opacity="0.45"/><polygon points="30,30 46,46 49,37" fill="currentColor" fill-opacity="0.18"/><polygon points="30,30 14,46 11,37" fill="currentColor" fill-opacity="0.45"/><polygon points="30,30 14,46 23,49" fill="currentColor" fill-opacity="0.18"/>',
        // O：八角鑽石切面環
        '<polygon points="30,11 43,17 49,30 43,43 30,49 17,43 11,30 17,17" fill="currentColor" fill-opacity="0.22"/><polygon points="30,19 38,22 41,30 38,38 30,41 22,38 19,30 22,22" fill="var(--bg-cell)"/><path d="M30,11 V19 M43,17 L38,22 M49,30 H41 M43,43 L38,38 M30,49 V41 M17,43 L22,38 M11,30 H19 M17,17 L22,22"/>',
        // △：三角錐三面立體折痕（重心 30,33）
        '<polygon points="30,11 48,45 30,34" fill="currentColor" fill-opacity="0.48"/><polygon points="30,11 12,45 30,34" fill="currentColor" fill-opacity="0.22"/><polygon points="12,45 48,45 30,34" fill="currentColor" fill-opacity="0.1"/>'
      ]
    }
  },
  {
    id: 'piece_eclipse',
    slot: 'piece',
    name: '日蝕金環',
    desc: '粗實心建築結構搭配雙層偏心日蝕幾何',
    unlockType: 'shop',
    price: P.piece.common,
    spec: {
      strokeWidth: 3.8,
      glow: false,
      shapes: [
        // X：雙重交錯粗十字
        '<path pathLength="100" d="M14 14 L46 46 M46 14 L14 46" stroke-width="6.5"/><rect x="23" y="23" width="14" height="14" transform="rotate(45 30 30)" fill="var(--bg-cell)" stroke-width="3"/>',
        // O：日蝕偏心雙環
        '<circle pathLength="100" cx="30" cy="30" r="17" stroke-width="4.5"/><circle cx="33" cy="27" r="9" fill="currentColor" fill-opacity="0.35" stroke-width="2.5"/>',
        // △：雙層重疊實心三角（完全內含）
        '<polygon pathLength="100" points="30,11 48,45 12,45" fill="currentColor" fill-opacity="0.18"/><polygon points="30,22 41,42 19,42" fill="currentColor" fill-opacity="0.45" stroke="none"/>'
      ]
    }
  },
  {
    id: 'piece_neon_core',
    slot: 'piece',
    name: '霓虹星核',
    desc: '發光外框搭配實心能量核心',
    unlockType: 'shop',
    price: P.piece.common,
    spec: {
      strokeWidth: 3.4,
      glow: true,
      shapes: [
        '<polygon pathLength="100" points="30,10 36,24 50,30 36,36 30,50 24,36 10,30 24,24" fill="currentColor" fill-opacity="0.22"/><circle cx="30" cy="30" r="3.5" fill="currentColor"/>',
        '<circle pathLength="100" cx="30" cy="30" r="17" fill="currentColor" fill-opacity="0.16"/><circle pathLength="100" cx="30" cy="30" r="9"/><circle cx="30" cy="30" r="3" fill="currentColor"/>',
        '<polygon pathLength="100" points="30,11 48,45 12,45" fill="currentColor" fill-opacity="0.2"/><polygon pathLength="100" points="30,24 38,39 22,39"/>'
      ]
    }
  },
  {
    id: 'piece_cyber_hex',
    slot: 'piece',
    name: '賽博裝甲',
    desc: '銳利機甲切角與戰術準星',
    unlockType: 'shop',
    price: P.piece.rare,
    spec: {
      strokeWidth: 3.6,
      glow: false,
      shapes: [
        '<path pathLength="100" d="M13 18 L18 13 L30 25 L42 13 L47 18 L35 30 L47 42 L42 47 L30 35 L18 47 L13 42 L25 30 Z" fill="currentColor" fill-opacity="0.26"/>',
        '<polygon pathLength="100" points="30,10 47,20 47,40 30,50 13,40 13,20" fill="currentColor" fill-opacity="0.2"/><path pathLength="100" d="M22 30 H38 M30 22 V38"/>',
        '<polygon pathLength="100" points="30,11 48,45 12,45" fill="currentColor" fill-opacity="0.22"/><line x1="30" y1="22" x2="30" y2="39"/><line x1="22" y1="33" x2="38" y2="33"/>'
      ]
    }
  },
  {
    id: 'piece_runic',
    slot: 'piece',
    name: '神聖徽印',
    desc: '對稱古典紋章與雙重幾何結界',
    unlockType: 'shop',
    price: P.piece.rare,
    spec: {
      strokeWidth: 3.0,
      glow: false,
      shapes: [
        // X：紋章尖矛十字
        '<path pathLength="100" d="M14 14 L46 46 M46 14 L14 46" stroke-width="4.2"/><circle cx="14" cy="14" r="2.8" fill="currentColor"/><circle cx="46" cy="14" r="2.8" fill="currentColor"/><circle cx="14" cy="46" r="2.8" fill="currentColor"/><circle cx="46" cy="46" r="2.8" fill="currentColor"/>',
        // O：雙環羅盤印記
        '<circle pathLength="100" cx="30" cy="30" r="17" stroke-width="3.5"/><circle pathLength="100" cx="30" cy="30" r="12" stroke-dasharray="4 4"/><path d="M30 10 V16 M30 44 V50 M10 30 H16 M44 30 H50"/>',
        // △：三角結界（內含小三角與頂點圓珠）
        '<polygon pathLength="100" points="30,12 47,44 13,44" stroke-width="3.5"/><polygon points="30,22 39,39 21,39" fill="currentColor" fill-opacity="0.3"/><circle cx="30" cy="12" r="2.5" fill="currentColor"/>'
      ]
    }
  },
  {
    id: 'piece_orbital',
    slot: 'piece',
    name: '星軌共鳴',
    desc: '精準比例行星軌道與內切星環（完美貼合邊界）',
    unlockType: 'shop',
    price: P.piece.epic,
    spec: {
      strokeWidth: 3.2,
      glow: true,
      shapes: [
        // X：雙橢圓軌道 + 中心恆星
        '<ellipse pathLength="100" cx="30" cy="30" rx="19" ry="7.5" transform="rotate(45 30 30)"/><ellipse pathLength="100" cx="30" cy="30" rx="19" ry="7.5" transform="rotate(-45 30 30)"/><circle cx="30" cy="30" r="4.5" fill="currentColor"/>',
        // O：斷裂星環 + 實心行星
        '<circle pathLength="100" cx="30" cy="30" r="17" stroke-dasharray="16 6"/><circle cx="30" cy="30" r="9.5" fill="currentColor" fill-opacity="0.32"/>',
        // △：外三角 + 嚴格內切的小圓環（cy=34.5, r=7.5，完全在三角形內部不突出！）
        '<polygon pathLength="100" points="30,11 48,45 12,45" fill="currentColor" fill-opacity="0.16"/><circle pathLength="100" cx="30" cy="34.5" r="7.5"/><circle cx="30" cy="34.5" r="2.5" fill="currentColor"/>'
      ]
    }
  },

  // -------------------- 2. 消失特效 (vanish) --------------------
  {
    id: 'vanish_default',
    slot: 'vanish',
    name: '微縮淡出',
    desc: '俐落縮小並淡出棋盤',
    unlockType: 'free',
    price: 0,
    spec: { cssClass: 'vfx-default', durationMs: 320 }
  },
  {
    id: 'vanish_fold',
    slot: 'vanish',
    name: '空間折疊',
    desc: '如紙張般沿中軸對折壓扁後消失',
    unlockType: 'shop',
    price: P.vanish.common,
    spec: { cssClass: 'vfx-fold', durationMs: 380 }
  },
  {
    id: 'vanish_shockwave',
    slot: 'vanish',
    name: '超新星爆裂',
    desc: '瞬間膨脹閃光後震盪瓦解',
    unlockType: 'shop',
    price: P.vanish.common,
    spec: { cssClass: 'vfx-shockwave', durationMs: 420 }
  },
  {
    id: 'vanish_glitch',
    slot: 'vanish',
    name: '故障訊號',
    desc: '賽博錯位閃爍並撕裂消散',
    unlockType: 'shop',
    price: P.vanish.rare,
    spec: { cssClass: 'vfx-glitch', durationMs: 400 }
  },
  {
    id: 'vanish_bokeh',
    slot: 'vanish',
    name: '光學散景',
    desc: '柔焦過曝擴散如光暈融化',
    unlockType: 'shop',
    price: P.vanish.rare,
    spec: { cssClass: 'vfx-bokeh', durationMs: 420 }
  },
  {
    id: 'vanish_singularity',
    slot: 'vanish',
    name: '黑洞漩渦',
    desc: '高速旋轉扭曲並吸入奇點',
    unlockType: 'shop',
    price: P.vanish.epic,
    spec: { cssClass: 'vfx-singularity', durationMs: 460 }
  },

  // -------------------- 3. 勝利連線光束 (line) --------------------
  {
    id: 'line_default',
    slot: 'line',
    name: '標準光束',
    desc: '單道俐落雷射貫穿連線',
    unlockType: 'free',
    price: 0,
    spec: { style: 'solid', strokeWidth: 6 }
  },
  {
    id: 'line_ribbon',
    slot: 'line',
    name: '幾何緞帶',
    desc: '雙色立體緞帶與斜紋切邊（無發光純幾何風格）',
    unlockType: 'shop',
    price: P.line.common,
    spec: { style: 'ribbon', strokeWidth: 12 }
  },
  {
    id: 'line_dual',
    slot: 'line',
    name: '雙軌電漿',
    desc: '兩道平行光束加上中央白熱核心',
    unlockType: 'shop',
    price: P.line.common,
    spec: { style: 'dual', strokeWidth: 4.5, offsetPx: 8 }
  },
  {
    id: 'line_aurora',
    slot: 'line',
    name: '彩虹極光',
    desc: '多層寬幅漸層流光帶',
    unlockType: 'shop',
    price: P.line.rare,
    spec: { style: 'aurora', strokeWidth: 10 }
  },
  {
    id: 'line_pulse',
    slot: 'line',
    name: '高壓雷電',
    desc: '雙重鋸齒閃電電弧貫穿勝利格位',
    unlockType: 'shop',
    price: P.line.epic,
    spec: { style: 'pulse', strokeWidth: 5 }
  },

  // -------------------- 4. 名牌框 (frame) --------------------
  {
    id: 'frame_default',
    slot: 'frame',
    name: '素雅細框',
    desc: '低調乾淨的預設銘牌邊框',
    unlockType: 'free',
    price: 0,
    spec: { cssClass: 'frame-default' }
  },
  {
    id: 'frame_rosegold',
    slot: 'frame',
    name: '鎏金徽框',
    desc: '金屬漸層高質感銘牌框',
    unlockType: 'shop',
    price: P.frame.common,
    spec: { cssClass: 'frame-rosegold' }
  },
  {
    id: 'frame_prism',
    slot: 'frame',
    name: '流光稜鏡',
    desc: '動態流動變色銘牌框',
    unlockType: 'shop',
    price: P.frame.rare,
    spec: { cssClass: 'frame-prism' }
  },

  // -------------------- 5. 保留槽位 (title - 預設空白) --------------------
  {
    id: 'title_none',
    slot: 'title',
    name: '無',
    desc: '不顯示額外文字',
    unlockType: 'free',
    price: 0,
    spec: { text: '' }
  },

  // -------------------- 6. 棋盤主題 (theme) --------------------
  {
    id: 'theme_obsidian',
    slot: 'theme',
    name: '深空黑曜',
    desc: '預設深色高對比競技主題',
    unlockType: 'free',
    price: 0,
    spec: {
      vars: {
        '--bg-app': '#0c1018',
        '--bg-surface': '#151c28',
        '--bg-cell': '#1b2434',
        '--bg-cell-hover': '#233045',
        '--border-subtle': 'rgba(255, 255, 255, 0.09)',
        '--text-primary': '#f1f5f9',
        '--text-muted': '#94a3b8',
        '--accent': '#38bdf8',
        '--p1-color': '#38bdf8',
        '--p1-glow': 'rgba(56, 189, 248, 0.55)',
        '--p2-color': '#fb7185',
        '--p2-glow': 'rgba(251, 113, 133, 0.55)',
        '--p3-color': '#fbbf24',
        '--p3-glow': 'rgba(251, 191, 36, 0.55)',
        '--danger': '#ef4444'
      }
    }
  },
  {
    id: 'theme_washi',
    slot: 'theme',
    name: '和紙墨韻',
    desc: '溫潤淺色和紙底色搭配高反差印泥與靛藍',
    unlockType: 'shop',
    price: P.theme.common,
    spec: {
      vars: {
        '--bg-app': '#f5f1e8',
        '--bg-surface': '#ebe4d5',
        '--bg-cell': '#fbf9f4',
        '--bg-cell-hover': '#f0e9da',
        '--border-subtle': 'rgba(30, 41, 59, 0.14)',
        '--text-primary': '#1e293b',
        '--text-muted': '#64748b',
        '--accent': '#2563eb',
        '--p1-color': '#1d4ed8',
        '--p1-glow': 'rgba(29, 78, 216, 0.35)',
        '--p2-color': '#dc2626',
        '--p2-glow': 'rgba(220, 38, 38, 0.35)',
        '--p3-color': '#0f766e',
        '--p3-glow': 'rgba(15, 118, 110, 0.35)',
        '--danger': '#dc2626'
      }
    }
  },
  {
    id: 'theme_cyber',
    slot: 'theme',
    name: '霓虹賽博',
    desc: '極致深紫夜幕搭配螢光青、桃紅與電光黃',
    unlockType: 'shop',
    price: P.theme.rare,
    spec: {
      vars: {
        '--bg-app': '#090414',
        '--bg-surface': '#140a29',
        '--bg-cell': '#1e113d',
        '--bg-cell-hover': '#2b1957',
        '--border-subtle': 'rgba(0, 245, 212, 0.22)',
        '--text-primary': '#f8fafc',
        '--text-muted': '#a78bfa',
        '--accent': '#00f5d4',
        '--p1-color': '#00f5d4',
        '--p1-glow': 'rgba(0, 245, 212, 0.65)',
        '--p2-color': '#ff2a85',
        '--p2-glow': 'rgba(255, 42, 133, 0.65)',
        '--p3-color': '#fee440',
        '--p3-glow': 'rgba(254, 228, 64, 0.65)',
        '--danger': '#ff2a55'
      }
    }
  },

  // -------------------- 7. 聲學套件 (audio) --------------------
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
    desc: '溫潤低頻瞬態，模擬實木落子手感',
    unlockType: 'shop',
    price: P.audio.common,
    spec: { packId: 'audio_wood' }
  },
  {
    id: 'audio_shutter',
    slot: 'audio',
    name: '機械快門',
    desc: '雙段俐落機械脈衝，節奏感鮮明',
    unlockType: 'shop',
    price: P.audio.rare,
    spec: { packId: 'audio_shutter' }
  },
  {
    id: 'audio_analog',
    slot: 'audio',
    name: '類比合成器',
    desc: '柔和電子掃頻與微降調尾韻',
    unlockType: 'shop',
    price: P.audio.epic,
    spec: { packId: 'audio_analog' }
  }
]);

const ITEM_MAP = new Map(COSMETIC_REGISTRY.map(item => [item.id, item]));

export function getCosmeticItem(itemId) {
  return ITEM_MAP.get(itemId) || null;
}

export function getCosmeticsBySlot(slot) {
  return COSMETIC_REGISTRY.filter(item => item.slot === slot);
}

export function resolveSeatAppearance(seatIdx, rawLoadout = {}, { isSelf = false, cleanView = false } = {}) {
  const def = CONFIG.COSMETIC_SLOTS.defaults;
  const safeId = (slot, id) => {
    const item = ITEM_MAP.get(id);
    return item && item.slot === slot ? item.id : def[slot];
  };

  const forceMinimal = cleanView && !isSelf;
  const pieceId = forceMinimal ? def.piece : safeId('piece', rawLoadout?.piece);
  const vanishId = forceMinimal ? def.vanish : safeId('vanish', rawLoadout?.vanish);
  const lineId = forceMinimal ? def.line : safeId('line', rawLoadout?.line);
  const frameId = safeId('frame', rawLoadout?.frame);
  return { seatIdx, pieceId, vanishId, lineId, frameId, titleId: 'title_none', titleText: '' };
}

export function getAiLoadout(profileKey = 'lv2') {
  const presets = {
    lv1: { piece: 'piece_default', vanish: 'vanish_default', line: 'line_default', frame: 'frame_default' },
    lv2: { piece: 'piece_origami', vanish: 'vanish_fold',    line: 'line_ribbon',  frame: 'frame_default' },
    lv3: { piece: 'piece_eclipse', vanish: 'vanish_glitch',  line: 'line_dual',    frame: 'frame_rosegold' },
    lv4: { piece: 'piece_orbital', vanish: 'vanish_singularity', line: 'line_pulse', frame: 'frame_prism' }
  };
  return presets[profileKey] || presets.lv2;
}

export function resolvePieceSVG(pieceId, seatIdx) {
  const item = ITEM_MAP.get(pieceId) || ITEM_MAP.get('piece_default');
  const idx = Math.max(0, Math.min(2, Number(seatIdx) || 0));
  const shapeMarkup = item.spec.shapes[idx] || item.spec.shapes[0];
  const sw = item.spec.strokeWidth || 4.5;
  const glowStyle = item.spec.glow ? 'style="filter: drop-shadow(0 0 4px currentColor);"' : '';
  return `<g ${glowStyle} fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${shapeMarkup}</g>`;
}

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
      45%  { transform: scale(1.18, 0.06); opacity: 0.92; }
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


export function applyBoardTheme(themeId) {
  if (typeof document === 'undefined') return;
  const item = ITEM_MAP.get(themeId) || ITEM_MAP.get('theme_obsidian');
  const root = document.documentElement;
  for (const [k, v] of Object.entries(item.spec.vars)) {
    root.style.setProperty(k, v);
  }
}

export function renderWinLine(svgLayer, winLine, winnerPlayer, lineId = 'line_default') {
  if (!svgLayer || !Array.isArray(winLine) || winLine.length < 2) return;

  const item = ITEM_MAP.get(lineId) || ITEM_MAP.get('line_default');
  const spec = item.spec;
  const N = CONFIG.APP.boardSize;
  const cellCenter = (idx) => ({
    x: (idx % N) * 100 + 50,
    y: Math.floor(idx / N) * 100 + 50
  });

  const p0 = cellCenter(winLine[0]);
  const p1 = cellCenter(winLine[winLine.length - 1]);
  const colorVar = `var(--p${winnerPlayer}-color)`;

  let markup = '';

  if (spec.style === 'ribbon') {
    markup = `
      <line class="win-beam" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="${colorVar}" stroke-width="16" stroke-opacity="0.32" stroke-linecap="butt"/>
      <line class="win-beam" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="${colorVar}" stroke-width="7" stroke-linecap="butt"/>
      <line class="win-beam" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="var(--bg-app)" stroke-width="2" stroke-dasharray="10 8" stroke-linecap="butt"/>
    `;
  } else if (spec.style === 'dual') {
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * (spec.offsetPx || 8);
    const ny = (dx / len) * (spec.offsetPx || 8);
    markup = `
      <line class="win-beam" pathLength="100" x1="${p0.x + nx}" y1="${p0.y + ny}" x2="${p1.x + nx}" y2="${p1.y + ny}" stroke="${colorVar}" stroke-width="${spec.strokeWidth}" stroke-linecap="round"/>
      <line class="win-beam" pathLength="100" x1="${p0.x - nx}" y1="${p0.y - ny}" x2="${p1.x - nx}" y2="${p1.y - ny}" stroke="${colorVar}" stroke-width="${spec.strokeWidth}" stroke-linecap="round"/>
      <line class="win-beam" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>
    `;
  } else if (spec.style === 'pulse') {
    const segments = 10;
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const pts1 = [`${p0.x},${p0.y}`];
    const pts2 = [`${p0.x},${p0.y}`];
    for (let i = 1; i < segments; i++) {
      const t = i / segments;
      const amp = (i % 2 === 0 ? 1 : -1) * 14;
      pts1.push(`${(p0.x + dx * t + nx * amp).toFixed(1)},${(p0.y + dy * t + ny * amp).toFixed(1)}`);
      pts2.push(`${(p0.x + dx * t - nx * (amp * 0.65)).toFixed(1)},${(p0.y + dy * t - ny * (amp * 0.65)).toFixed(1)}`);
    }
    pts1.push(`${p1.x},${p1.y}`);
    pts2.push(`${p1.x},${p1.y}`);
    markup = `
      <polyline class="win-beam win-beam-glow" pathLength="100" points="${pts1.join(' ')}" fill="none" stroke="${colorVar}" stroke-width="14" stroke-opacity="0.32" stroke-linecap="round" stroke-linejoin="round"/>
      <polyline class="win-beam" pathLength="100" points="${pts1.join(' ')}" fill="none" stroke="${colorVar}" stroke-width="${spec.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>
      <polyline class="win-beam" pathLength="100" points="${pts2.join(' ')}" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    `;
  } else if (spec.style === 'aurora') {
    markup = `
      <defs>
        <linearGradient id="auroraGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#38bdf8"/>
          <stop offset="50%" stop-color="#f472b6"/>
          <stop offset="100%" stop-color="#fbbf24"/>
        </linearGradient>
      </defs>
      <line class="win-beam win-beam-glow" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="url(#auroraGrad)" stroke-width="22" stroke-opacity="0.32" stroke-linecap="round"/>
      <line class="win-beam" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="url(#auroraGrad)" stroke-width="${spec.strokeWidth}" stroke-linecap="round"/>
      <line class="win-beam" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#ffffff" stroke-width="2.5" stroke-opacity="0.85" stroke-linecap="round"/>
    `;
  } else {
    markup = `
      <line class="win-beam" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="${colorVar}" stroke-width="${spec.strokeWidth}" stroke-linecap="round"/>
    `;
  }

  svgLayer.innerHTML = markup;
}

export function clearWinLine(svgLayer) {
  if (svgLayer) svgLayer.innerHTML = '';
}

export function renderIdentityBadge(name, frameId = 'frame_default') {
  const frameItem = ITEM_MAP.get(frameId) || ITEM_MAP.get('frame_default');
  const safeName = escapeHtml(name || '旅人');
  return `<span class="id-badge ${frameItem.spec.cssClass}"><span class="id-name">${safeName}</span></span>`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
