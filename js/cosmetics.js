/**
 * 部件六：幾何造型系統與炫酷特效渲染管線 (js/cosmetics.js)
 * 版本：v1.1.0（高辨識度棋子、炫酷霓虹光束、強化消失特效與名牌流光框）
 */

import { CONFIG } from './config.js';

const P = CONFIG.ECONOMY.prices;

export const COSMETIC_REGISTRY = Object.freeze([
  // -------------------- 1. 棋子形態 (piece) --------------------
  {
    id: 'piece_default',
    slot: 'piece',
    name: '極簡線條',
    desc: '經典高對比幾何（X / O / △）',
    unlockType: 'free',
    price: 0,
    spec: {
      strokeWidth: 5.0,
      shapes: [
        '<path pathLength="100" d="M15 15 L45 45"/><path pathLength="100" d="M45 15 L15 45"/>',
        '<circle pathLength="100" cx="30" cy="30" r="16"/>',
        '<polygon pathLength="100" points="30,12 47,44 13,44"/>'
      ]
    }
  },
  {
    id: 'piece_neon_core',
    slot: 'piece',
    name: '霓虹星核',
    desc: '雙層發光外框搭配實心能量核心',
    unlockType: 'shop',
    price: P.piece.common,
    spec: {
      strokeWidth: 3.6,
      glow: true,
      shapes: [
        '<polygon pathLength="100" points="30,8 37,23 52,30 37,37 30,52 23,37 8,30 23,23" fill="currentColor" fill-opacity="0.22"/><circle cx="30" cy="30" r="4" fill="currentColor"/>',
        '<circle pathLength="100" cx="30" cy="30" r="18" fill="currentColor" fill-opacity="0.16"/><circle pathLength="100" cx="30" cy="30" r="9"/><circle cx="30" cy="30" r="3" fill="currentColor"/>',
        '<polygon pathLength="100" points="30,9 50,45 10,45" fill="currentColor" fill-opacity="0.2"/><polygon pathLength="100" points="30,22 39,38 21,38"/>'
      ]
    }
  },
  {
    id: 'piece_cyber_hex',
    slot: 'piece',
    name: '賽博裝甲',
    desc: '銳利科技切角與機甲鎖定準星',
    unlockType: 'shop',
    price: P.piece.rare,
    spec: {
      strokeWidth: 4.0,
      glow: true,
      shapes: [
        '<path pathLength="100" d="M12 18 L18 12 L30 24 L42 12 L48 18 L36 30 L48 42 L42 48 L30 36 L18 48 L12 42 L24 30 Z" fill="currentColor" fill-opacity="0.25"/>',
        '<polygon pathLength="100" points="30,9 48,19 48,41 30,51 12,41 12,19" fill="currentColor" fill-opacity="0.2"/><path pathLength="100" d="M22 30 H38 M30 22 V38"/>',
        '<polygon pathLength="100" points="30,8 50,28 30,50 10,28" fill="currentColor" fill-opacity="0.25"/><circle cx="30" cy="29" r="5" fill="currentColor"/>'
      ]
    }
  },
  {
    id: 'piece_orbital',
    slot: 'piece',
    name: '星軌共鳴',
    desc: '交錯行星軌道與高能光環',
    unlockType: 'shop',
    price: P.piece.epic,
    spec: {
      strokeWidth: 3.4,
      glow: true,
      shapes: [
        '<ellipse pathLength="100" cx="30" cy="30" rx="20" ry="8" transform="rotate(45 30 30)"/><ellipse pathLength="100" cx="30" cy="30" rx="20" ry="8" transform="rotate(-45 30 30)"/><circle cx="30" cy="30" r="5" fill="currentColor"/>',
        '<circle pathLength="100" cx="30" cy="30" r="18" stroke-dasharray="14 6"/><circle pathLength="100" cx="30" cy="30" r="11" fill="currentColor" fill-opacity="0.28"/>',
        '<polygon pathLength="100" points="30,10 49,44 11,44" fill="currentColor" fill-opacity="0.18"/><circle pathLength="100" cx="30" cy="31" r="12"/>'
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
    price: P.vanish.common,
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
    id: 'line_dual',
    slot: 'line',
    name: '雙軌電漿',
    desc: '兩道高能平行光束加上中央白熱核心',
    unlockType: 'shop',
    price: P.line.common,
    spec: { style: 'dual', strokeWidth: 4.5, offsetPx: 8 }
  },
  {
    id: 'line_aurora',
    slot: 'line',
    name: '彩虹極光',
    desc: '多層霓虹發光寬幅彩虹流光帶',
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
    name: '鎏金光暈',
    desc: '金屬漸層外發光高質感銘牌框',
    unlockType: 'shop',
    price: P.frame.common,
    spec: { cssClass: 'frame-rosegold' }
  },
  {
    id: 'frame_prism',
    slot: 'frame',
    name: '霓虹流光',
    desc: '會流動變色的動態霓虹銘牌框',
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
    lv1: { piece: 'piece_default',   vanish: 'vanish_default',     line: 'line_default', frame: 'frame_default' },
    lv2: { piece: 'piece_neon_core', vanish: 'vanish_shockwave',   line: 'line_dual',    frame: 'frame_default' },
    lv3: { piece: 'piece_cyber_hex', vanish: 'vanish_glitch',      line: 'line_aurora',  frame: 'frame_rosegold' },
    lv4: { piece: 'piece_orbital',   vanish: 'vanish_singularity', line: 'line_pulse',   frame: 'frame_prism' }
  };
  return presets[profileKey] || presets.lv2;
}

export function resolvePieceSVG(pieceId, seatIdx) {
  const item = ITEM_MAP.get(pieceId) || ITEM_MAP.get('piece_default');
  const idx = Math.max(0, Math.min(2, Number(seatIdx) || 0));
  const shapeMarkup = item.spec.shapes[idx] || item.spec.shapes[0];
  const sw = item.spec.strokeWidth || 4.5;
  const glowStyle = item.spec.glow ? 'style="filter: drop-shadow(0 0 5px currentColor);"' : '';
  return `<g ${glowStyle} fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${shapeMarkup}</g>`;
}

export function getVanishSpec(vanishId) {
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

  if (spec.style === 'dual') {
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * (spec.offsetPx || 8);
    const ny = (dx / len) * (spec.offsetPx || 8);
    markup = `
      <line class="win-beam win-beam-glow" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="${colorVar}" stroke-width="18" stroke-opacity="0.25" stroke-linecap="round"/>
      <line class="win-beam" pathLength="100" x1="${p0.x + nx}" y1="${p0.y + ny}" x2="${p1.x + nx}" y2="${p1.y + ny}" stroke="${colorVar}" stroke-width="${spec.strokeWidth}" stroke-linecap="round"/>
      <line class="win-beam" pathLength="100" x1="${p0.x - nx}" y1="${p0.y - ny}" x2="${p1.x - nx}" y2="${p1.y - ny}" stroke="${colorVar}" stroke-width="${spec.strokeWidth}" stroke-linecap="round"/>
      <line class="win-beam" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round"/>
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
      <polyline class="win-beam win-beam-glow" pathLength="100" points="${pts1.join(' ')}" fill="none" stroke="${colorVar}" stroke-width="14" stroke-opacity="0.35" stroke-linecap="round" stroke-linejoin="round"/>
      <polyline class="win-beam" pathLength="100" points="${pts1.join(' ')}" fill="none" stroke="${colorVar}" stroke-width="${spec.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>
      <polyline class="win-beam" pathLength="100" points="${pts2.join(' ')}" fill="none" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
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
      <line class="win-beam win-beam-glow" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="url(#auroraGrad)" stroke-width="24" stroke-opacity="0.35" stroke-linecap="round"/>
      <line class="win-beam" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="url(#auroraGrad)" stroke-width="${spec.strokeWidth}" stroke-linecap="round"/>
      <line class="win-beam" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#ffffff" stroke-width="3" stroke-opacity="0.85" stroke-linecap="round"/>
    `;
  } else {
    markup = `
      <line class="win-beam win-beam-glow" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="${colorVar}" stroke-width="14" stroke-opacity="0.3" stroke-linecap="round"/>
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
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
