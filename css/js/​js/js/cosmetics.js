/**
 * 部件六：七大幾何造型系統與渲染管線 (js/cosmetics.js)
 * 版本：v1.0.2
 * - 七大槽位：5 個同步實體層 (piece, vanish, line, frame, title) + 2 個本地環境層 (theme, audio)
 * - 座位索引防撞：每套 piece 原生提供 3 組獨立 SVG 輪廓 shapes[0..2] (viewBox="0 0 60 60", pathLength="100")
 * - 色票分離：棋子顏色一律繼承本地棋盤主題注入的 CSS Variables (--p1-color ~ --p3-color)
 * - 純淨競技視角 (Clean View) 與未知 ID 安全降級
 */

import { CONFIG } from './config.js';

const P = CONFIG.ECONOMY.prices;

/* ==========================================================================
 * 一、 七大槽位宣告式造型註冊表 (COSMETIC_REGISTRY)
 * ========================================================================== */

export const COSMETIC_REGISTRY = Object.freeze([
  // -------------------- 1. 棋子形態 (piece - 實體層) --------------------
  {
    id: 'piece_default',
    slot: 'piece',
    name: '極簡幾何',
    desc: '經典高對比幾何線條（X / O / △）',
    unlockType: 'free',
    price: 0,
    achievementId: null,
    spec: {
      strokeWidth: 4.8,
      shapes: [
        // 座位 0 (先手)
        '<path pathLength="100" d="M16 16 L44 44"/><path pathLength="100" d="M44 16 L16 44"/>',
        // 座位 1 (次手)
        '<circle pathLength="100" cx="30" cy="30" r="15"/>',
        // 座位 2 (三手)
        '<polygon pathLength="100" points="30,13 46,43 14,43"/>'
      ]
    }
  },
  {
    id: 'piece_origami',
    slot: 'piece',
    name: '摺紙稜面',
    desc: '低多邊形摺線與雙層幾何切面',
    unlockType: 'shop',
    price: P.piece.common,
    achievementId: null,
    spec: {
      strokeWidth: 4.0,
      shapes: [
        '<polygon pathLength="100" points="30,10 36,24 50,30 36,36 30,50 24,36 10,30 24,24"/>',
        '<polygon pathLength="100" points="30,12 45,21 45,39 30,48 15,39 15,21"/><polygon pathLength="100" points="30,20 39,30 30,40 21,30"/>',
        '<polygon pathLength="100" points="30,11 48,44 12,44"/><path pathLength="100" d="M30 11 L30 44"/>'
      ]
    }
  },
  {
    id: 'piece_chess',
    slot: 'piece',
    name: '抽象棋紋',
    desc: '取樣自西洋棋王冠、城堡與象的極簡線條',
    unlockType: 'shop',
    price: P.piece.rare,
    achievementId: null,
    spec: {
      strokeWidth: 4.2,
      shapes: [
        '<path pathLength="100" d="M16 44 L44 44 L42 22 L35 30 L30 16 L25 30 L18 22 Z"/>',
        '<path pathLength="100" d="M18 44 L42 44 M21 44 L21 20 L26 20 L26 25 L34 25 L34 20 L39 20 L39 44"/>',
        '<path pathLength="100" d="M18 44 L42 44 M30 14 C22 22 22 36 24 44 M30 14 C38 22 38 36 36 44 M26 28 L34 28"/>'
      ]
    }
  },
  {
    id: 'piece_orbital',
    slot: 'piece',
    name: '星軌共鳴',
    desc: '交錯雙環與光核構成的軌道圖騰',
    unlockType: 'shop',
    price: P.piece.epic,
    achievementId: null,
    spec: {
      strokeWidth: 3.8,
      shapes: [
        '<ellipse pathLength="100" cx="30" cy="30" rx="18" ry="8" transform="rotate(45 30 30)"/><ellipse pathLength="100" cx="30" cy="30" rx="18" ry="8" transform="rotate(-45 30 30)"/>',
        '<circle pathLength="100" cx="30" cy="30" r="16"/><circle pathLength="100" cx="30" cy="30" r="7"/>',
        '<polygon pathLength="100" points="30,11 47,42 13,42"/><circle pathLength="100" cx="30" cy="32" r="5"/>'
      ]
    }
  },

  // -------------------- 2. 消失特效 (vanish - 實體層) --------------------
  {
    id: 'vanish_default',
    slot: 'vanish',
    name: '微縮淡出',
    desc: '俐落縮小並淡出棋盤',
    unlockType: 'free',
    price: 0,
    achievementId: null,
    spec: { cssClass: 'vfx-default', durationMs: 320 }
  },
  {
    id: 'vanish_reverse',
    slot: 'vanish',
    name: '筆跡倒帶',
    desc: '沿著落子筆畫逆向收回消散',
    unlockType: 'shop',
    price: P.vanish.common,
    achievementId: null,
    spec: { cssClass: 'vfx-reverse', durationMs: 380 }
  },
  {
    id: 'vanish_fold',
    slot: 'vanish',
    name: '摺疊坍縮',
    desc: '沿水平軸壓縮成細線後熄滅',
    unlockType: 'shop',
    price: P.vanish.common,
    achievementId: null,
    spec: { cssClass: 'vfx-fold', durationMs: 360 }
  },
  {
    id: 'vanish_bokeh',
    slot: 'vanish',
    name: '光學散景',
    desc: '柔焦擴散如鏡頭失焦般消融',
    unlockType: 'shop',
    price: P.vanish.rare,
    achievementId: null,
    spec: { cssClass: 'vfx-bokeh', durationMs: 400 }
  },
  {
    id: 'vanish_singularity',
    slot: 'vanish',
    name: '引力收束',
    desc: '高速旋轉並坍縮至中心奇點',
    unlockType: 'shop',
    price: P.vanish.epic,
    achievementId: null,
    spec: { cssClass: 'vfx-singularity', durationMs: 420 }
  },

  // -------------------- 3. 勝利連線 (line - 實體層) --------------------
  {
    id: 'line_default',
    slot: 'line',
    name: '標準光束',
    desc: '單道俐落雷射貫穿連線',
    unlockType: 'free',
    price: 0,
    achievementId: null,
    spec: { style: 'solid', strokeWidth: 5 }
  },
  {
    id: 'line_dual',
    slot: 'line',
    name: '雙軌平行',
    desc: '兩道平行光束同步劃過棋盤',
    unlockType: 'shop',
    price: P.line.common,
    achievementId: null,
    spec: { style: 'dual', strokeWidth: 3.2, offsetPx: 4 }
  },
  {
    id: 'line_aurora',
    slot: 'line',
    name: '極光漸層',
    desc: '帶有流光漸層與外發光的寬幅光帶',
    unlockType: 'shop',
    price: P.line.rare,
    achievementId: null,
    spec: { style: 'aurora', strokeWidth: 7 }
  },
  {
    id: 'line_pulse',
    slot: 'line',
    name: '高壓脈衝',
    desc: '折線電流脈衝貫穿勝利格位',
    unlockType: 'shop',
    price: P.line.epic,
    achievementId: null,
    spec: { style: 'pulse', strokeWidth: 4 }
  },

  // -------------------- 4. 名牌框 (frame - 實體層) --------------------
  {
    id: 'frame_default',
    slot: 'frame',
    name: '素雅細框',
    desc: '低調乾淨的預設銘牌邊框',
    unlockType: 'free',
    price: 0,
    achievementId: null,
    spec: { cssClass: 'frame-default' }
  },
  {
    id: 'frame_rosegold',
    slot: 'frame',
    name: '玫瑰金絲',
    desc: '微金屬光澤的玫瑰金細邊框',
    unlockType: 'shop',
    price: P.frame.common,
    achievementId: null,
    spec: { cssClass: 'frame-rosegold' }
  },
  {
    id: 'frame_prism',
    slot: 'frame',
    name: '稜鏡光環',
    desc: '多角切面漸層流光銘牌框',
    unlockType: 'shop',
    price: P.frame.rare,
    achievementId: null,
    spec: { cssClass: 'frame-prism' }
  },

  // -------------------- 5. 稱號 (title - 實體層) --------------------
  {
    id: 'title_none',
    slot: 'title',
    name: '無稱號',
    desc: '不顯示額外稱號',
    unlockType: 'free',
    price: 0,
    achievementId: null,
    spec: { text: '' }
  },
  {
    id: 'title_novice',
    slot: 'title',
    name: '初露鋒芒',
    desc: '達成成就「初露鋒芒」解鎖',
    unlockType: 'achievement',
    price: 0,
    achievementId: 'ach_first_win',
    spec: { text: '初露鋒芒' }
  },
  {
    id: 'title_unstoppable',
    slot: 'title',
    name: '連勝破竹',
    desc: '達成成就「連勝破竹」解鎖',
    unlockType: 'achievement',
    price: 0,
    achievementId: 'ach_streak_5',
    spec: { text: '連勝破竹' }
  },
  {
    id: 'title_time_assassin',
    slot: 'title',
    name: '時間刺客',
    desc: '達成成就「時間刺客」解鎖',
    unlockType: 'achievement',
    price: 0,
    achievementId: 'ach_time_assassin',
    spec: { text: '時間刺客' }
  },
  {
    id: 'title_clutch',
    slot: 'title',
    name: '生死一瞬',
    desc: '達成成就「生死一瞬」解鎖',
    unlockType: 'achievement',
    price: 0,
    achievementId: 'ach_clutch_win',
    spec: { text: '生死一瞬' }
  },
  {
    id: 'title_flash',
    slot: 'title',
    name: '閃電三連',
    desc: '達成成就「閃電三連」解鎖',
    unlockType: 'achievement',
    price: 0,
    achievementId: 'ach_flash_3p',
    spec: { text: '閃電三連' }
  },
  {
    id: 'title_strategist',
    slot: 'title',
    name: '亂世漁翁',
    desc: '達成成就「亂世漁翁」解鎖',
    unlockType: 'achievement',
    price: 0,
    achievementId: 'ach_chaos_victor',
    spec: { text: '亂世漁翁' }
  },
  {
    id: 'title_flawless',
    slot: 'title',
    name: '無瑕勝局',
    desc: '達成成就「無瑕勝局」解鎖',
    unlockType: 'achievement',
    price: 0,
    achievementId: 'ach_flawless_1v1',
    spec: { text: '無瑕勝局' }
  },
  {
    id: 'title_solver',
    slot: 'title',
    name: '七日解題者',
    desc: '達成成就「七日解題者」解鎖',
    unlockType: 'achievement',
    price: 0,
    achievementId: 'ach_puzzle_streak_7',
    spec: { text: '七日解題者' }
  },
  {
    id: 'title_collector',
    slot: 'title',
    name: '幾何收藏家',
    desc: '達成成就「幾何收藏家」解鎖',
    unlockType: 'achievement',
    price: 0,
    achievementId: 'ach_collector_10',
    spec: { text: '幾何收藏家' }
  },

  // -------------------- 6. 棋盤主題 (theme - 本地環境層) --------------------
  {
    id: 'theme_obsidian',
    slot: 'theme',
    name: '深空黑曜',
    desc: '預設深色高對比競技主題',
    unlockType: 'free',
    price: 0,
    achievementId: null,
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
        '--p1-glow': 'rgba(56, 189, 248, 0.35)',
        '--p2-color': '#fb7185',
        '--p2-glow': 'rgba(251, 113, 133, 0.35)',
        '--p3-color': '#fbbf24',
        '--p3-glow': 'rgba(251, 191, 36, 0.35)',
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
    achievementId: null,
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
        '--p1-glow': 'rgba(29, 78, 216, 0.22)',
        '--p2-color': '#dc2626',
        '--p2-glow': 'rgba(220, 38, 38, 0.22)',
        '--p3-color': '#0f766e',
        '--p3-glow': 'rgba(15, 118, 110, 0.22)',
        '--danger': '#dc2626'
      }
    }
  },
  {
    id: 'theme_blueprint',
    slot: 'theme',
    name: '工程藍圖',
    desc: '深邃製圖藍底搭配高辨識度白、琥珀與翡翠線條',
    unlockType: 'shop',
    price: P.theme.rare,
    achievementId: null,
    spec: {
      vars: {
        '--bg-app': '#0a192f',
        '--bg-surface': '#112240',
        '--bg-cell': '#162d52',
        '--bg-cell-hover': '#1d3b6b',
        '--border-subtle': 'rgba(100, 255, 218, 0.15)',
        '--text-primary': '#e6f1ff',
        '--text-muted': '#8892b0',
        '--accent': '#64ffda',
        '--p1-color': '#64ffda',
        '--p1-glow': 'rgba(100, 255, 218, 0.32)',
        '--p2-color': '#ff9e64',
        '--p2-glow': 'rgba(255, 158, 100, 0.32)',
        '--p3-color': '#f472b6',
        '--p3-glow': 'rgba(244, 114, 182, 0.32)',
        '--danger': '#f87171'
      }
    }
  },

  // -------------------- 7. 聲學套件 (audio - 本地環境層) --------------------
  {
    id: 'audio_crystal',
    slot: 'audio',
    name: '玻璃晶體',
    desc: '清脆高頻泛音，預設純淨聲學套件',
    unlockType: 'free',
    price: 0,
    achievementId: null,
    spec: { packId: 'audio_crystal' }
  },
  {
    id: 'audio_wood',
    slot: 'audio',
    name: '原木棋枰',
    desc: '溫潤低頻瞬態與短噪音，模擬實木落子手感',
    unlockType: 'shop',
    price: P.audio.common,
    achievementId: null,
    spec: { packId: 'audio_wood' }
  },
  {
    id: 'audio_shutter',
    slot: 'audio',
    name: '機械快門',
    desc: '雙段俐落機械瞬態脈衝，節奏感鮮明',
    unlockType: 'shop',
    price: P.audio.rare,
    achievementId: null,
    spec: { packId: 'audio_shutter' }
  },
  {
    id: 'audio_analog',
    slot: 'audio',
    name: '類比合成器',
    desc: '柔和低通濾波掃頻與微降調尾韻',
    unlockType: 'shop',
    price: P.audio.epic,
    achievementId: null,
    spec: { packId: 'audio_analog' }
  }
]);

const ITEM_MAP = new Map(COSMETIC_REGISTRY.map(item => [item.id, item]));

/* ==========================================================================
 * 二、 查詢、安全降級與純淨競技視角
 * ========================================================================== */

export function getCosmeticItem(itemId) {
  return ITEM_MAP.get(itemId) || null;
}

export function getCosmeticsBySlot(slot) {
  return COSMETIC_REGISTRY.filter(item => item.slot === slot);
}

/**
 * 解析單一座位的最終呈現規格（套用純淨競技視角與未知 ID 安全降級）
 */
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
  const titleId = safeId('title', rawLoadout?.title);
  const titleText = ITEM_MAP.get(titleId)?.spec?.text || '';

  return { seatIdx, pieceId, vanishId, lineId, frameId, titleId, titleText };
}

/**
 * 依 AI 難度配發固定幾何造型組合
 */
export function getAiLoadout(profileKey = 'lv2') {
  const presets = {
    lv1: { piece: 'piece_default', vanish: 'vanish_default', line: 'line_default', frame: 'frame_default', title: 'title_none' },
    lv2: { piece: 'piece_origami', vanish: 'vanish_fold',    line: 'line_default', frame: 'frame_default', title: 'title_none' },
    lv3: { piece: 'piece_chess',   vanish: 'vanish_reverse', line: 'line_dual',    frame: 'frame_rosegold', title: 'title_novice' },
    lv4: { piece: 'piece_orbital', vanish: 'vanish_singularity', line: 'line_pulse', frame: 'frame_prism', title: 'title_flawless' }
  };
  return presets[profileKey] || presets.lv2;
}

/* ==========================================================================
 * 三、 SVG 棋子、消失特效、勝利光束與主題渲染函式
 * ========================================================================== */

/**
 * 依造型 ID 與座位索引 (0|1|2) 產出防撞 SVG 內部片段
 */
export function resolvePieceSVG(pieceId, seatIdx) {
  const item = ITEM_MAP.get(pieceId) || ITEM_MAP.get('piece_default');
  const idx = Math.max(0, Math.min(2, Number(seatIdx) || 0));
  const shapeMarkup = item.spec.shapes[idx] || item.spec.shapes[0];
  const sw = item.spec.strokeWidth || 4.5;
  return `<g fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${shapeMarkup}</g>`;
}

/**
 * 取得消失特效 CSS class 與基準時長
 */
export function getVanishSpec(vanishId) {
  const item = ITEM_MAP.get(vanishId) || ITEM_MAP.get('vanish_default');
  return item.spec;
}

/**
 * 將本地棋盤主題 CSS Variables 一次性寫入 :root
 */
export function applyBoardTheme(themeId) {
  if (typeof document === 'undefined') return;
  const item = ITEM_MAP.get(themeId) || ITEM_MAP.get('theme_obsidian');
  const root = document.documentElement;
  for (const [k, v] of Object.entries(item.spec.vars)) {
    root.style.setProperty(k, v);
  }
}

/**
 * 於棋盤上層 SVG 容器繪製勝者連線光束
 * @param {SVGSVGElement} svgLayer (viewBox="0 0 500 500")
 * @param {number[]} winLine 勝利格位陣列 (例如 [0, 6, 12, 18])
 * @param {number} winnerPlayer 1 | 2 | 3
 * @param {string} lineId
 */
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
    const nx = (-dy / len) * (spec.offsetPx || 4);
    const ny = (dx / len) * (spec.offsetPx || 4);
    markup = `
      <line class="win-beam" pathLength="100" x1="${p0.x + nx}" y1="${p0.y + ny}" x2="${p1.x + nx}" y2="${p1.y + ny}" stroke="${colorVar}" stroke-width="${spec.strokeWidth}" stroke-linecap="round"/>
      <line class="win-beam" pathLength="100" x1="${p0.x - nx}" y1="${p0.y - ny}" x2="${p1.x - nx}" y2="${p1.y - ny}" stroke="${colorVar}" stroke-width="${spec.strokeWidth}" stroke-linecap="round"/>
    `;
  } else if (spec.style === 'pulse') {
    const segments = 8;
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const pts = [`${p0.x},${p0.y}`];
    for (let i = 1; i < segments; i++) {
      const t = i / segments;
      const amp = (i % 2 === 0 ? 1 : -1) * 7;
      pts.push(`${(p0.x + dx * t + nx * amp).toFixed(1)},${(p0.y + dy * t + ny * amp).toFixed(1)}`);
    }
    pts.push(`${p1.x},${p1.y}`);
    markup = `<polyline class="win-beam" pathLength="100" points="${pts.join(' ')}" fill="none" stroke="${colorVar}" stroke-width="${spec.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>`;
  } else if (spec.style === 'aurora') {
    markup = `
      <line class="win-beam" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="${colorVar}" stroke-width="${spec.strokeWidth + 6}" stroke-opacity="0.28" stroke-linecap="round"/>
      <line class="win-beam" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="${colorVar}" stroke-width="${spec.strokeWidth}" stroke-linecap="round"/>
    `;
  } else {
    markup = `<line class="win-beam" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="${colorVar}" stroke-width="${spec.strokeWidth}" stroke-linecap="round"/>`;
  }

  svgLayer.innerHTML = markup;
}

export function clearWinLine(svgLayer) {
  if (svgLayer) svgLayer.innerHTML = '';
}

/**
 * 渲染統一的名牌框與稱號 HTML（供排行榜、個人檔案與對戰銘牌共用）
 */
export function renderIdentityBadge(name, frameId = 'frame_default', titleId = 'title_none') {
  const frameItem = ITEM_MAP.get(frameId) || ITEM_MAP.get('frame_default');
  const titleItem = ITEM_MAP.get(titleId) || ITEM_MAP.get('title_none');
  const safeName = escapeHtml(name || '旅人');
  const titleText = titleItem.spec.text;
  const titleHtml = titleText ? `<span class="id-title">${escapeHtml(titleText)}</span>` : '';

  return `<span class="id-badge ${frameItem.spec.cssClass}"><span class="id-name">${safeName}</span>${titleHtml}</span>`;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
