/**
 * 全 60 款預覽沙盒 — 第 1 批：環境與聽覺圖鑑 (js/catalog_env.js)
 * 版本：v3.5.0（8 大設計風格＋2 款融合風格、可變格線拓撲、棋盤 SVG 覆蓋層、明暗色系護欄）
 */

/* ==========================================================================
 * 一、 棋盤主題（10 款：涵蓋 8 大風格與 2 款融合限定風格）
 * ========================================================================== */
export const THEME_CATALOG = [
  /* 1. 黑金奢華風 (Luxury Gold) */
  {
    id: 'theme_hell_forge',
    slot: 'theme',
    rarity: 'epic',
    price: 500,
    name: '黑金王座',
    styleTag: '黑金奢華風',
    colorScheme: 'dark',
    desc: '霧面曜石與香檳金雙層細線鍛造，為強者加冕的奢華殿堂。',
    vars: {
      '--bg-app': '#08080a',
      '--bg-surface': '#121110',
      '--bg-cell': '#181614',
      '--bg-cell-hover': '#262118',
      '--accent': '#e5c158',
      '--p1-color': '#f5d061',
      '--p1-glow': 'rgba(245, 208, 97, 0.55)',
      '--p2-color': '#fb7185',
      '--p2-glow': 'rgba(251, 113, 133, 0.55)',
      '--p3-color': '#e2e8f0',
      '--p3-glow': 'rgba(226, 232, 240, 0.5)'
    },
    bgFx: 'radial-gradient(circle at 50% 0%, rgba(229,193,88,0.16), transparent 55%), repeating-linear-gradient(135deg, rgba(229,193,88,0.03) 0 1px, transparent 1px 14px)',
    grid: { gap: '5px', radius: '4px', wrapperPad: '9px' },
    themeCss: `
      :root[data-theme="theme_hell_forge"] .lobby-card,
      :root[data-theme="theme_hell_forge"] .seat-plaque {
        border-color: rgba(229, 193, 88, 0.28);
        box-shadow: inset 0 1px 0 rgba(254, 240, 138, 0.14);
      }
      :root[data-theme="theme_hell_forge"] .board-wrapper {
        background: linear-gradient(145deg, #14120f, #090807);
        border: 1.5px solid rgba(229, 193, 88, 0.65);
        border-radius: 8px;
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.85), inset 0 0 0 3px #090807, inset 0 0 0 4px rgba(229, 193, 88, 0.28);
      }
      :root[data-theme="theme_hell_forge"] .board-grid { gap: 5px; }
      :root[data-theme="theme_hell_forge"] .cell {
        border-radius: 4px;
        background: linear-gradient(160deg, #1d1a16 0%, #110f0d 100%);
        border: 1px solid rgba(229, 193, 88, 0.34);
        box-shadow: inset 0 0 0 2px #0c0b09, inset 0 1px 0 rgba(254, 240, 138, 0.16);
      }
      :root[data-theme="theme_hell_forge"] .cell:not(:disabled):hover {
        border-color: rgba(245, 208, 97, 0.78);
        background: linear-gradient(160deg, #2a241b 0%, #171410 100%);
      }
    `,
    boardOverlaySvg: `
      <g stroke="#e5c158" fill="none" opacity="0.55">
        <polygon points="50,47.6 52.4,50 50,52.4 47.6,50" stroke-width="0.6" fill="rgba(229,193,88,0.25)"/>
        <path d="M3.5 9 V3.5 H9 M96.5 9 V3.5 H91 M3.5 91 V96.5 H9 M96.5 91 V96.5 H91" stroke-width="0.9"/>
        <circle cx="3.5" cy="3.5" r="0.9" fill="#e5c158"/>
        <circle cx="96.5" cy="3.5" r="0.9" fill="#e5c158"/>
        <circle cx="3.5" cy="96.5" r="0.9" fill="#e5c158"/>
        <circle cx="96.5" cy="96.5" r="0.9" fill="#e5c158"/>
      </g>
    `
  },

  /* 2. 現代極簡風 (Modern Minimalism) */
  {
    id: 'theme_absolute_domain',
    slot: 'theme',
    rarity: 'common',
    price: 150,
    name: '純淨極簡',
    styleTag: '現代極簡風',
    colorScheme: 'light',
    desc: '捨棄一切裝飾與陰影，以純淨留白與極細建築網格專注對弈。',
    vars: {
      '--bg-app': '#f1f5f9',
      '--bg-surface': '#ffffff',
      '--bg-cell': '#ffffff',
      '--bg-cell-hover': '#e2e8f0',
      '--accent': '#0284c7',
      '--p1-color': '#0284c7',
      '--p1-glow': 'rgba(2, 132, 199, 0.25)',
      '--p2-color': '#e11d48',
      '--p2-glow': 'rgba(225, 29, 72, 0.25)',
      '--p3-color': '#d97706',
      '--p3-glow': 'rgba(217, 119, 6, 0.25)'
    },
    bgFx: 'none',
    grid: { gap: '0px', radius: '0px', wrapperPad: '0px' },
    themeCss: `
      :root[data-theme="theme_absolute_domain"] .lobby-card,
      :root[data-theme="theme_absolute_domain"] .seat-plaque,
      :root[data-theme="theme_absolute_domain"] .top-bar,
      :root[data-theme="theme_absolute_domain"] .bottom-nav {
        box-shadow: none;
        border-color: #cbd5e1;
      }
      :root[data-theme="theme_absolute_domain"] .board-wrapper {
        padding: 0;
        background: #ffffff;
        border: 1.5px solid #64748b;
        border-radius: 4px;
        box-shadow: none;
        overflow: hidden;
      }
      :root[data-theme="theme_absolute_domain"] .board-grid { gap: 0; }
      :root[data-theme="theme_absolute_domain"] .cell {
        border-radius: 0;
        background: #ffffff;
        border: 0.5px solid #cbd5e1;
      }
      :root[data-theme="theme_absolute_domain"] .cell:not(:disabled):hover {
        background: #f1f5f9;
      }
    `,
    boardOverlaySvg: `
      <g stroke="#94a3b8" stroke-width="0.6" opacity="0.7">
        <line x1="48.5" y1="50" x2="51.5" y2="50"/>
        <line x1="50" y1="48.5" x2="50" y2="51.5"/>
      </g>
    `
  },

  /* 3. 玻璃擬態風 (Glassmorphism) */
  {
    id: 'theme_everwinter',
    slot: 'theme',
    rarity: 'rare',
    price: 300,
    name: '極光晶玻',
    styleTag: '玻璃擬態風',
    colorScheme: 'dark',
    desc: '半透明毛玻璃棋格與白色高光描邊，層疊出通透的空間光影。',
    vars: {
      '--bg-app': '#0a101f',
      '--bg-surface': 'rgba(22, 33, 58, 0.72)',
      '--bg-cell': 'rgba(255, 255, 255, 0.08)',
      '--bg-cell-hover': 'rgba(255, 255, 255, 0.16)',
      '--accent': '#7dd3fc',
      '--p1-color': '#7dd3fc',
      '--p1-glow': 'rgba(125, 211, 252, 0.6)',
      '--p2-color': '#f472b6',
      '--p2-glow': 'rgba(244, 114, 182, 0.6)',
      '--p3-color': '#fde047',
      '--p3-glow': 'rgba(253, 224, 71, 0.55)'
    },
    bgFx: 'radial-gradient(circle at 18% 18%, rgba(56,189,248,0.28), transparent 42%), radial-gradient(circle at 82% 28%, rgba(168,85,247,0.24), transparent 44%), radial-gradient(circle at 48% 86%, rgba(244,114,182,0.22), transparent 46%)',
    grid: { gap: '7px', radius: '12px', wrapperPad: '10px' },
    themeCss: `
      :root[data-theme="theme_everwinter"] .top-bar,
      :root[data-theme="theme_everwinter"] .bottom-nav,
      :root[data-theme="theme_everwinter"] .lobby-card,
      :root[data-theme="theme_everwinter"] .seat-plaque {
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        border-color: rgba(255, 255, 255, 0.18);
      }
      :root[data-theme="theme_everwinter"] .board-wrapper {
        padding: 10px;
        background: linear-gradient(145deg, rgba(255,255,255,0.09), rgba(255,255,255,0.02));
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        border: 1px solid rgba(255, 255, 255, 0.28);
        border-radius: 18px;
        box-shadow: 0 18px 42px rgba(2, 6, 23, 0.6), inset 0 1px 0 rgba(255, 255, 255, 0.35);
      }
      :root[data-theme="theme_everwinter"] .board-grid { gap: 7px; }
      :root[data-theme="theme_everwinter"] .cell {
        border-radius: 12px;
        background: linear-gradient(135deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.04) 100%);
        border: 1px solid rgba(255, 255, 255, 0.2);
        border-top-color: rgba(255, 255, 255, 0.42);
        border-left-color: rgba(255, 255, 255, 0.34);
        box-shadow: 0 4px 12px rgba(2, 6, 23, 0.25);
      }
      :root[data-theme="theme_everwinter"] .cell:not(:disabled):hover {
        background: linear-gradient(135deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.08) 100%);
        border-color: rgba(125, 211, 252, 0.65);
      }
    `,
    boardOverlaySvg: `
      <defs>
        <linearGradient id="glassSheenGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.16"/>
          <stop offset="45%" stop-color="#ffffff" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <polygon points="2,2 62,2 2,62" fill="url(#glassSheenGrad)"/>
    `
  },

  /* 4. 全息科技風 (Holographic HUD) */
  {
    id: 'theme_neon_zone',
    slot: 'theme',
    rarity: 'rare',
    price: 300,
    name: '全息戰術儀',
    styleTag: '全息科技風',
    colorScheme: 'dark',
    desc: '透明投影雷達、L 型準星括號與 A1–E5 數據座標的操作介面。',
    vars: {
      '--bg-app': '#030a12',
      '--bg-surface': '#091624',
      '--bg-cell': 'rgba(0, 240, 255, 0.05)',
      '--bg-cell-hover': 'rgba(0, 240, 255, 0.14)',
      '--accent': '#00f0ff',
      '--p1-color': '#00f0ff',
      '--p1-glow': 'rgba(0, 240, 255, 0.65)',
      '--p2-color': '#ff4d8d',
      '--p2-glow': 'rgba(255, 77, 141, 0.65)',
      '--p3-color': '#fbbf24',
      '--p3-glow': 'rgba(251, 191, 36, 0.6)'
    },
    bgFx: 'radial-gradient(circle at 50% 50%, rgba(0,240,255,0.11), transparent 62%), repeating-linear-gradient(0deg, rgba(0,240,255,0.035) 0 1px, transparent 1px 4px)',
    grid: { gap: '5px', radius: '2px', wrapperPad: '14px 10px 10px 14px' },
    themeCss: `
      :root[data-theme="theme_neon_zone"] .lobby-card,
      :root[data-theme="theme_neon_zone"] .seat-plaque {
        border-radius: 4px;
        border-color: rgba(0, 240, 255, 0.32);
        box-shadow: inset 0 0 14px rgba(0, 240, 255, 0.06);
      }
      :root[data-theme="theme_neon_zone"] .board-wrapper {
        padding: 14px 10px 10px 14px;
        background: rgba(4, 15, 28, 0.92);
        border: 1.5px solid rgba(0, 240, 255, 0.55);
        border-radius: 4px;
        box-shadow: 0 0 24px rgba(0, 240, 255, 0.16), inset 0 0 20px rgba(0, 240, 255, 0.08);
      }
      :root[data-theme="theme_neon_zone"] .board-grid { gap: 5px; }
      :root[data-theme="theme_neon_zone"] .cell {
        border-radius: 2px;
        border: 1px solid rgba(0, 240, 255, 0.16);
        background-color: rgba(0, 240, 255, 0.04);
        background-image:
          linear-gradient(#00f0ff, #00f0ff), linear-gradient(#00f0ff, #00f0ff),
          linear-gradient(#00f0ff, #00f0ff), linear-gradient(#00f0ff, #00f0ff),
          linear-gradient(#00f0ff, #00f0ff), linear-gradient(#00f0ff, #00f0ff),
          linear-gradient(#00f0ff, #00f0ff), linear-gradient(#00f0ff, #00f0ff);
        background-size: 6px 1.2px, 1.2px 6px, 6px 1.2px, 1.2px 6px, 6px 1.2px, 1.2px 6px, 6px 1.2px, 1.2px 6px;
        background-position: 0 0, 0 0, 100% 0, 100% 0, 0 100%, 0 100%, 100% 100%, 100% 100%;
        background-repeat: no-repeat;
      }
      :root[data-theme="theme_neon_zone"] .cell:not(:disabled):hover {
        background-color: rgba(0, 240, 255, 0.14);
        border-color: rgba(0, 240, 255, 0.5);
      }
    `,
    boardOverlaySvg: `
      <g fill="#00f0ff" font-family="monospace" font-size="2.5" font-weight="700" opacity="0.7" text-anchor="middle">
        <text x="12" y="2.8">A</text><text x="31" y="2.8">B</text><text x="50" y="2.8">C</text><text x="69" y="2.8">D</text><text x="88" y="2.8">E</text>
        <text x="2.1" y="13">1</text><text x="2.1" y="32">2</text><text x="2.1" y="51">3</text><text x="2.1" y="70">4</text><text x="2.1" y="89">5</text>
      </g>
      <circle cx="51" cy="51" r="24" fill="none" stroke="#00f0ff" stroke-width="0.35" stroke-dasharray="2 2" opacity="0.35"/>
      <circle cx="51" cy="51" r="39" fill="none" stroke="#00f0ff" stroke-width="0.3" stroke-dasharray="1 3" opacity="0.25"/>
    `
  },

    /* 5. 木質桌遊風 (Wooden Boardgame) */
  {
    id: 'theme_emerald_realm',
    slot: 'theme',
    rarity: 'epic',
    price: 500,
    name: '檜木雅弈',
    styleTag: '木質桌遊風',
    colorScheme: 'dark',
    desc: '溫潤檜木紋理、細膩墨線棋盤與星位點，還原實體桌遊觸感。',
    vars: {
      '--bg-app': '#1a1009',
      '--bg-surface': '#26180e',
      '--bg-cell': '#332013',
      '--bg-cell-hover': '#452b1a',
      '--accent': '#f59e0b',
      '--p1-color': '#60a5fa',
      '--p1-glow': 'rgba(96, 165, 250, 0.45)',
      '--p2-color': '#fb7185',
      '--p2-glow': 'rgba(251, 113, 133, 0.45)',
      '--p3-color': '#fbbf24',
      '--p3-glow': 'rgba(251, 191, 36, 0.45)'
    },
    bgFx: 'radial-gradient(circle at 50% 18%, rgba(217,155,78,0.14), transparent 58%), repeating-linear-gradient(90deg, rgba(0,0,0,0.08) 0 2px, transparent 2px 18px)',
    grid: { gap: '0px', radius: '0px', wrapperPad: '8px' },
    preview: {
      frameBg: 'linear-gradient(160deg, #59371c, #3b2210)',
      boardBg: 'repeating-linear-gradient(4deg, rgba(110,60,20,0.06) 0 2px, transparent 2px 8px), linear-gradient(170deg, #dec092 0%, #cca36a 100%)',
      lineColor: 'rgba(66, 35, 12, 0.48)',
      p1Color: '#162d6b',
      p2Color: '#b91c1c',
      p3Color: '#065f46'
    },
    themeCss: `
      :root[data-theme="theme_emerald_realm"] .top-bar,
      :root[data-theme="theme_emerald_realm"] .bottom-nav,
      :root[data-theme="theme_emerald_realm"] .lobby-card,
      :root[data-theme="theme_emerald_realm"] .seat-plaque {
        border-color: rgba(222, 184, 135, 0.22);
      }
      :root[data-theme="theme_emerald_realm"] .board-wrapper {
        padding: 8px;
        background: linear-gradient(160deg, #5c391d, #3b2210);
        border: 1.5px solid #8c5a30;
        border-radius: 10px;
        box-shadow: 0 14px 32px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255, 236, 206, 0.28);
      }
      :root[data-theme="theme_emerald_realm"] .board-grid {
        gap: 0;
        border-radius: 3px;
        overflow: hidden;
        border: 1.2px solid rgba(58, 30, 10, 0.72);
        box-shadow: inset 0 2px 6px rgba(58, 30, 10, 0.28);
        background:
          repeating-linear-gradient(4deg, rgba(110, 60, 20, 0.06) 0 2px, transparent 2px 8px),
          linear-gradient(170deg, #dec092 0%, #cca36a 100%);
      }
      :root[data-theme="theme_emerald_realm"] .cell {
        border-radius: 0;
        background: transparent;
        border: 0.5px solid rgba(66, 35, 12, 0.42);
        box-shadow: none;
      }
      :root[data-theme="theme_emerald_realm"] .cell:not(:disabled):hover {
        background: rgba(255, 248, 231, 0.28);
      }
      :root[data-theme="theme_emerald_realm"] .cell.p1 { color: #162d6b; }
      :root[data-theme="theme_emerald_realm"] .cell.p2 { color: #b91c1c; }
      :root[data-theme="theme_emerald_realm"] .cell.p3 { color: #065f46; }
      :root[data-theme="theme_emerald_realm"] .cell .piece-slot {
        filter: drop-shadow(0 1.5px 1px rgba(45, 20, 4, 0.42));
      }
    `,
    boardOverlaySvg: `
      <g fill="#42230c" opacity="0.72">
        <circle cx="20" cy="20" r="0.95"/>
        <circle cx="80" cy="20" r="0.95"/>
        <circle cx="20" cy="80" r="0.95"/>
        <circle cx="80" cy="80" r="0.95"/>
        <circle cx="50" cy="50" r="0.85" opacity="0.5"/>
      </g>
    `
  },

  /* 6. 東方禪意風 (Zen Oriental) */
  {
    id: 'theme_yomi_shrine',
    slot: 'theme',
    rarity: 'rare',
    price: 300,
    name: '墨韻宣紙',
    styleTag: '東方禪意風',
    colorScheme: 'light',
    desc: '溫潤宣紙與濃墨縱橫線格，點綴朱砂印記與遠山留白意境。',
    vars: {
      '--bg-app': '#ebe4d5',
      '--bg-surface': '#f6f2e9',
      '--bg-cell': '#f7f3eb',
      '--bg-cell-hover': '#e6decb',
      '--accent': '#c83e37',
      '--p1-color': '#1c1917',
      '--p1-glow': 'rgba(28, 25, 23, 0.25)',
      '--p2-color': '#c83e37',
      '--p2-glow': 'rgba(200, 62, 55, 0.28)',
      '--p3-color': '#b45309',
      '--p3-glow': 'rgba(180, 83, 9, 0.25)'
    },
    bgFx: 'radial-gradient(ellipse at 80% 92%, rgba(41,37,36,0.09), transparent 52%), radial-gradient(ellipse at 18% 88%, rgba(41,37,36,0.07), transparent 48%), repeating-linear-gradient(45deg, rgba(120,113,108,0.03) 0 1px, transparent 1px 9px)',
    grid: { gap: '0px', radius: '0px', wrapperPad: '7px' },
    themeCss: `
      :root[data-theme="theme_yomi_shrine"] .lobby-card,
      :root[data-theme="theme_yomi_shrine"] .seat-plaque,
      :root[data-theme="theme_yomi_shrine"] .top-bar,
      :root[data-theme="theme_yomi_shrine"] .bottom-nav {
        border-color: rgba(41, 37, 36, 0.22);
        box-shadow: 0 2px 8px rgba(41, 37, 36, 0.05);
      }
      :root[data-theme="theme_yomi_shrine"] .board-wrapper {
        padding: 7px;
        background: #efe8d8;
        border: 2px solid #292524;
        border-radius: 3px;
        box-shadow: 0 10px 24px rgba(41, 37, 36, 0.16), inset 0 0 0 2px #efe8d8, inset 0 0 0 3px #57534e;
      }
      :root[data-theme="theme_yomi_shrine"] .board-grid { gap: 0; }
      :root[data-theme="theme_yomi_shrine"] .cell {
        border-radius: 0;
        background: rgba(250, 247, 240, 0.72);
        border: 0.65px solid rgba(41, 37, 36, 0.55);
      }
      :root[data-theme="theme_yomi_shrine"] .cell:not(:disabled):hover {
        background: rgba(200, 62, 55, 0.08);
      }
    `,
    boardOverlaySvg: `
      <g fill="#292524" opacity="0.75">
        <circle cx="50" cy="50" r="1"/>
        <circle cx="31.5" cy="31.5" r="0.8"/>
        <circle cx="68.5" cy="31.5" r="0.8"/>
        <circle cx="31.5" cy="68.5" r="0.8"/>
        <circle cx="68.5" cy="68.5" r="0.8"/>
      </g>
      <rect x="92.8" y="92.8" width="3.4" height="3.4" fill="none" stroke="#c83e37" stroke-width="0.6" opacity="0.8"/>
    `
  },

  /* 7. 哥德暗黑風 (Gothic Dark Fantasy) */
  {
    id: 'theme_blood_moon',
    slot: 'theme',
    rarity: 'epic',
    price: 500,
    name: '哥德聖堂',
    styleTag: '哥德暗黑風',
    colorScheme: 'dark',
    desc: '深淵黑紅與燻銀鑄鐵尖拱，在彩繪玫瑰窗下舉行莊嚴裁決。',
    vars: {
      '--bg-app': '#0b060a',
      '--bg-surface': '#190d16',
      '--bg-cell': '#22101c',
      '--bg-cell-hover': '#3a182e',
      '--accent': '#f43f5e',
      '--p1-color': '#fb7185',
      '--p1-glow': 'rgba(251, 113, 133, 0.6)',
      '--p2-color': '#cbd5e1',
      '--p2-glow': 'rgba(203, 213, 225, 0.5)',
      '--p3-color': '#c084fc',
      '--p3-glow': 'rgba(192, 132, 252, 0.6)'
    },
    bgFx: 'radial-gradient(circle at 50% 18%, rgba(190,18,60,0.22), transparent 52%), radial-gradient(circle at 50% 50%, transparent 45%, rgba(0,0,0,0.65) 100%)',
    grid: { gap: '5px', radius: '4px', wrapperPad: '9px' },
    themeCss: `
      :root[data-theme="theme_blood_moon"] .lobby-card,
      :root[data-theme="theme_blood_moon"] .seat-plaque {
        border-color: rgba(244, 63, 94, 0.3);
        box-shadow: inset 0 0 12px rgba(136, 19, 55, 0.16);
      }
      :root[data-theme="theme_blood_moon"] .board-wrapper {
        background: linear-gradient(180deg, #180b14, #0d060b);
        border: 1.5px solid rgba(244, 63, 94, 0.55);
        border-radius: 8px;
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.85), inset 0 0 18px rgba(159, 18, 57, 0.25);
      }
      :root[data-theme="theme_blood_moon"] .board-grid { gap: 5px; }
      :root[data-theme="theme_blood_moon"] .cell {
        border-radius: 4px;
        background: linear-gradient(180deg, #24111e 0%, #160a12 100%);
        border: 1px solid rgba(203, 213, 225, 0.26);
        box-shadow: inset 0 0 0 1.5px rgba(244, 63, 94, 0.14);
      }
      :root[data-theme="theme_blood_moon"] .cell:not(:disabled):hover {
        border-color: rgba(251, 113, 133, 0.68);
        background: #331528;
      }
    `,
    boardOverlaySvg: `
      <g stroke="#f43f5e" fill="none" opacity="0.48">
        <circle cx="50" cy="50" r="19" stroke-width="0.45"/>
        <circle cx="50" cy="50" r="13" stroke-width="0.35" stroke-dasharray="1.8 1.8"/>
        <polygon points="50,31 66.5,59.5 33.5,59.5" stroke-width="0.35"/>
        <polygon points="50,69 66.5,40.5 33.5,40.5" stroke-width="0.35"/>
        <path d="M2.5 11 Q2.5 2.5 11 2.5 M97.5 11 Q97.5 2.5 89 2.5 M2.5 89 Q2.5 97.5 11 97.5 M97.5 89 Q97.5 97.5 89 97.5" stroke-width="0.9"/>
      </g>
    `
  },

  /* 8. 幾何藝術風 (Geometric Art) */
  {
    id: 'theme_iron_arena',
    slot: 'theme',
    rarity: 'rare',
    price: 300,
    name: '包浩斯構成',
    styleTag: '幾何藝術風',
    colorScheme: 'dark',
    desc: '包浩斯不對稱色塊分割與結構黑線，打造高辨識現代藝術棋盤。',
    vars: {
      '--bg-app': '#10131a',
      '--bg-surface': '#191e29',
      '--bg-cell': '#1f2633',
      '--bg-cell-hover': '#2d3748',
      '--accent': '#f59e0b',
      '--p1-color': '#38bdf8',
      '--p1-glow': 'rgba(56, 189, 248, 0.55)',
      '--p2-color': '#fb7185',
      '--p2-glow': 'rgba(251, 113, 133, 0.55)',
      '--p3-color': '#facc15',
      '--p3-glow': 'rgba(250, 204, 21, 0.55)'
    },
    bgFx: 'linear-gradient(125deg, rgba(29,78,216,0.2) 0 26%, transparent 26% 74%, rgba(220,38,38,0.18) 74% 100%), radial-gradient(circle at 84% 16%, rgba(245,158,11,0.22) 0 14%, transparent 14.5%)',
    grid: { gap: '0px', radius: '0px', wrapperPad: '0px' },
    themeCss: `
      :root[data-theme="theme_iron_arena"] .board-wrapper {
        padding: 0;
        background: #0b0e14;
        border: 2.5px solid #e2e8f0;
        border-radius: 3px;
        overflow: hidden;
      }
      :root[data-theme="theme_iron_arena"] .board-grid { gap: 0; }
      :root[data-theme="theme_iron_arena"] .cell {
        border-radius: 0;
        border: 1.2px solid #0b0e14;
        background: #1e2533;
      }
      :root[data-theme="theme_iron_arena"] .cell:nth-child(1),
      :root[data-theme="theme_iron_arena"] .cell:nth-child(2),
      :root[data-theme="theme_iron_arena"] .cell:nth-child(6) {
        background: #1b2c4a;
      }
      :root[data-theme="theme_iron_arena"] .cell:nth-child(19),
      :root[data-theme="theme_iron_arena"] .cell:nth-child(20),
      :root[data-theme="theme_iron_arena"] .cell:nth-child(24),
      :root[data-theme="theme_iron_arena"] .cell:nth-child(25) {
        background: #3b1c24;
      }
      :root[data-theme="theme_iron_arena"] .cell:nth-child(5),
      :root[data-theme="theme_iron_arena"] .cell:nth-child(21) {
        background: #382c16;
      }
      :root[data-theme="theme_iron_arena"] .cell:not(:disabled):hover {
        filter: brightness(1.24);
      }
    `,
    boardOverlaySvg: `
      <g stroke="#e2e8f0" stroke-width="0.55" opacity="0.45">
        <line x1="40" y1="0" x2="40" y2="100"/>
        <line x1="0" y1="60" x2="100" y2="60"/>
      </g>
    `
  },

  /* 9. 融合風格 A：暗黑競技 × 全息科技 */
  {
    id: 'theme_abyssal_trench',
    slot: 'theme',
    rarity: 'epic',
    price: 500,
    name: '暗黑全息矩陣',
    styleTag: '暗黑競技 × 全息科技',
    colorScheme: 'dark',
    desc: '低眩光電競黑曜融合全息四角準星，兼顧專注度與科幻精度。',
    vars: {
      '--bg-app': '#070b12',
      '--bg-surface': '#0f1622',
      '--bg-cell': '#131c2b',
      '--bg-cell-hover': '#1c2a40',
      '--accent': '#38bdf8',
      '--p1-color': '#38bdf8',
      '--p1-glow': 'rgba(56, 189, 248, 0.6)',
      '--p2-color': '#fb7185',
      '--p2-glow': 'rgba(251, 113, 133, 0.6)',
      '--p3-color': '#34d399',
      '--p3-glow': 'rgba(52, 211, 153, 0.55)'
    },
    bgFx: 'radial-gradient(circle at 20% 80%, rgba(56,189,248,0.12), transparent 45%), radial-gradient(circle at 82% 18%, rgba(52,211,153,0.1), transparent 42%)',
    grid: { gap: '5px', radius: '4px', wrapperPad: '8px' },
    themeCss: `
      :root[data-theme="theme_abyssal_trench"] .board-wrapper {
        background: #0b111b;
        border: 1px solid rgba(56, 189, 248, 0.42);
      }
      :root[data-theme="theme_abyssal_trench"] .board-grid { gap: 5px; }
      :root[data-theme="theme_abyssal_trench"] .cell {
        border-radius: 4px;
        border: 1px solid rgba(56, 189, 248, 0.22);
        background-color: #121a28;
        background-image:
          linear-gradient(#38bdf8, #38bdf8), linear-gradient(#38bdf8, #38bdf8),
          linear-gradient(#38bdf8, #38bdf8), linear-gradient(#38bdf8, #38bdf8);
        background-size: 5px 1px, 1px 5px, 5px 1px, 1px 5px;
        background-position: 0 0, 0 0, 100% 100%, 100% 100%;
        background-repeat: no-repeat;
      }
    `,
    boardOverlaySvg: `
      <polygon points="50,47.5 52.5,50 50,52.5 47.5,50" fill="none" stroke="#38bdf8" stroke-width="0.45" opacity="0.55"/>
    `
  },

  /* 10. 融合風格 B：黑金奢華 × 哥德暗黑 */
  {
    id: 'theme_endless_cosmos',
    slot: 'theme',
    rarity: 'epic',
    price: 500,
    name: '黯金星穹聖殿',
    styleTag: '黑金奢華 × 哥德暗黑',
    colorScheme: 'dark',
    desc: '哥德尖拱與星象儀軌道鍛造於午夜星穹，香檳金輝映每步落子。',
    vars: {
      '--bg-app': '#070811',
      '--bg-surface': '#111324',
      '--bg-cell': '#15182e',
      '--bg-cell-hover': '#222747',
      '--accent': '#eab308',
      '--p1-color': '#60a5fa',
      '--p1-glow': 'rgba(96, 165, 250, 0.6)',
      '--p2-color': '#c084fc',
      '--p2-glow': 'rgba(192, 132, 252, 0.6)',
      '--p3-color': '#facc15',
      '--p3-glow': 'rgba(250, 204, 21, 0.6)'
    },
    bgFx: 'radial-gradient(1.5px 1.5px at 22% 28%, rgba(254,240,138,0.55), transparent), radial-gradient(1.5px 1.5px at 76% 22%, rgba(192,132,252,0.5), transparent), radial-gradient(2px 2px at 58% 80%, rgba(96,165,250,0.45), transparent), radial-gradient(circle at 50% 50%, rgba(234,179,8,0.1), transparent 64%)',
    grid: { gap: '5px', radius: '5px', wrapperPad: '9px' },
    themeCss: `
      :root[data-theme="theme_endless_cosmos"] .board-wrapper {
        background: linear-gradient(155deg, #111326, #070812);
        border: 1.5px solid rgba(234, 179, 8, 0.58);
        border-radius: 10px;
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.85), inset 0 0 18px rgba(192, 132, 252, 0.14);
      }
      :root[data-theme="theme_endless_cosmos"] .board-grid { gap: 5px; }
      :root[data-theme="theme_endless_cosmos"] .cell {
        border-radius: 5px;
        border: 1px solid rgba(234, 179, 8, 0.34);
        box-shadow: inset 0 0 0 2px rgba(7, 8, 17, 0.82), inset 0 0 8px rgba(192, 132, 252, 0.08);
      }
    `,
    boardOverlaySvg: `
      <g stroke="#eab308" fill="none" opacity="0.48">
        <circle cx="50" cy="50" r="21" stroke-width="0.4"/>
        <circle cx="50" cy="50" r="25" stroke-width="0.3" stroke-dasharray="1.5 2.5"/>
        <path d="M2.5 11 Q2.5 2.5 11 2.5 M97.5 11 Q97.5 2.5 89 2.5 M2.5 89 Q2.5 97.5 11 97.5 M97.5 89 Q97.5 97.5 89 97.5" stroke-width="0.85"/>
      </g>
    `
  }
];

/* ==========================================================================
 * 二、 名牌框（10 款）
 * ========================================================================== */
export const FRAME_CATALOG = [
  { id: 'frame_emperor',     slot: 'frame', rarity: 'epic',   price: 500, name: '帝王冠冕',   desc: '王冠不需要被授予，真正的王者會讓所有人看見。',         cssClass: 'f60-emperor' },
  { id: 'frame_cyber_term',  slot: 'frame', rarity: 'rare',   price: 300, name: '賽博終端',   desc: '你的身分已完成登入，現在開始接管這座競技場。',         cssClass: 'f60-cyber' },
  { id: 'frame_grimoire',    slot: 'frame', rarity: 'epic',   price: 500, name: '禁忌法典',   desc: '名字被刻進法典的那一刻，命運就已經改變。',             cssClass: 'f60-grimoire' },
  { id: 'frame_blood_order', slot: 'frame', rarity: 'rare',   price: 300, name: '血色軍令',   desc: '這不是一張名牌，而是你在戰場上的最高軍階。',           cssClass: 'f60-blood' },
  { id: 'frame_permafrost',  slot: 'frame', rarity: 'rare',   price: 300, name: '永凍聖域',   desc: '冰封一切喧囂，留下屬於強者的絕對冷靜。',               cssClass: 'f60-frost' },
  { id: 'frame_jade_core',   slot: 'frame', rarity: 'rare',   price: 300, name: '翡翠核心',   desc: '每一道綠色光芒，都是你不容忽視的存在證明。',           cssClass: 'f60-jade' },
  { id: 'frame_star_throne', slot: 'frame', rarity: 'epic',   price: 500, name: '星河王座',   desc: '讓你的名字成為星河之中，永遠無法忽略的座標。',         cssClass: 'f60-star' },
  { id: 'frame_sword_sigil', slot: 'frame', rarity: 'common', price: 150, name: '無雙劍銘',   desc: '不需繁複裝飾，真正的鋒芒只留給懂得欣賞的人。',         cssClass: 'f60-sword' },
  { id: 'frame_dragon_soul', slot: 'frame', rarity: 'epic',   price: 500, name: '龍魂印記',   desc: '龍魂刻印已經覺醒，你的名字將伴隨烈焰流傳。',           cssClass: 'f60-dragon' },
  { id: 'frame_phantom_obs', slot: 'frame', rarity: 'common', price: 150, name: '幻影觀測者', desc: '沒有人能看清你的全貌，卻沒有人能忽略你的存在。',       cssClass: 'f60-phantom' }
];

/* ==========================================================================
 * 三、 音效套件（10 款）
 * ========================================================================== */
export const AUDIO_CATALOG = [
  { id: 'audio_void_resonance', slot: 'audio', rarity: 'rare',   price: 300, name: '虛空共鳴', desc: '讓每一次落子都喚醒虛空，讓勝利成為宇宙的回音。' },
  { id: 'audio_mech_legion',    slot: 'audio', rarity: 'rare',   price: 300, name: '機械軍團', desc: '每一枚棋子，都是精密戰爭機器的一次運轉。' },
  { id: 'audio_forbidden_chant',slot: 'audio', rarity: 'epic',   price: 500, name: '禁忌詠唱', desc: '古老咒文再次響起，棋盤上的每一步都是魔法契約。' },
  { id: 'audio_shura_blade',    slot: 'audio', rarity: 'epic',   price: 500, name: '修羅刀鳴', desc: '刀鋒出鞘的聲音，就是對手最後的警告。' },
  { id: 'audio_star_echo',      slot: 'audio', rarity: 'rare',   price: 300, name: '星河迴響', desc: '讓星辰為你的每一次落子留下回聲。' },
  { id: 'audio_data_crash',     slot: 'audio', rarity: 'rare',   price: 300, name: '資料崩潰', desc: '系統錯誤，世界崩解，而你仍然掌握最後的控制權。' },
  { id: 'audio_hell_forge',     slot: 'audio', rarity: 'epic',   price: 500, name: '地獄熔音', desc: '每一次落子都是火焰，每一次勝利都是末日降臨。' },
  { id: 'audio_frost_chime',    slot: 'audio', rarity: 'epic',   price: 500, name: '永凍鐘鳴', desc: '冰晶碰撞的瞬間，連時間都將停止流動。' },
  { id: 'audio_abyss_whisper',  slot: 'audio', rarity: 'epic',   price: 500, name: '深淵低語', desc: '深淵從不回答問題，只會替勝者留下回音。' },
  { id: 'audio_absolute_tone',  slot: 'audio', rarity: 'common', price: 150, name: '絕對音律', desc: '真正的強者不需要喧囂，只需要一聲恰到好處的宣告。' }
];

/* ==========================================================================
 * 四、 名牌框與基礎主題護欄 CSS 樣式注入器
 * ========================================================================== */
let envStylesInjected = false;
let themeResetObserverBound = false;

export function injectEnvStyles() {
  if (envStylesInjected || typeof document === 'undefined') return;
  envStylesInjected = true;
  if (document.getElementById('catalog-env-styles')) return;

  const style = document.createElement('style');
  style.id = 'catalog-env-styles';
  style.textContent = `
    /* 淺色主題全域對比護欄 */
    :root[data-scheme="light"] {
      --text-primary: #0f172a;
      --text-muted: #475569;
      --border-subtle: rgba(15, 23, 42, 0.14);
    }
    :root[data-scheme="light"] .btn-primary,
    :root[data-scheme="light"] .mode-btn.active,
    :root[data-scheme="light"] .hub-tab-btn.active {
      color: #ffffff;
    }

    /* 棋盤格線與專屬 SVG 覆蓋層圖層順序 */
    #board-theme-overlay {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 2;
    }
    .cell .piece-slot,
    .cell .order-badge {
      position: relative;
      z-index: 3;
    }
    .cell.doomed {
      border: 1.5px dashed currentColor !important;
    }

    /* 商店迷你 3x3 實景主題預覽格 */
    .theme-mini-board {
      width: 112px;
      height: 112px;
      padding: 6px;
      border-radius: 10px;
      border: 1px solid var(--border-subtle);
      background: var(--bg-surface);
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      grid-template-rows: repeat(3, 1fr);
      gap: 4px;
      position: relative;
      overflow: hidden;
      flex-shrink: 0;
    }
    .theme-mini-cell {
      border-radius: 4px;
      background: var(--bg-cell);
      border: 1px solid var(--border-subtle);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .theme-mini-cell svg {
      width: 72%;
      height: 72%;
    }

    /* 名牌框 10 款樣式 */
    .f60-badge {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      padding: 4px 14px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 800;
      letter-spacing: 0.4px;
      overflow: hidden;
      white-space: nowrap;
      border: 1.5px solid rgba(255,255,255,0.2);
      background: #141a26;
      color: #f8fafc;
      isolation: isolate;
    }
    .f60-badge::after {
      content: "";
      position: absolute;
      inset: 0;
      pointer-events: none;
      z-index: 1;
    }
    @keyframes f60Sweep {
      0%   { transform: translateX(-140%) skewX(-22deg); }
      35%, 100% { transform: translateX(220%) skewX(-22deg); }
    }
    @keyframes f60Pulse {
      0%, 100% { opacity: 0.55; }
      50%      { opacity: 1; }
    }

    .f60-emperor {
      background: linear-gradient(180deg, #1b1509, #0c0904);
      border-color: #f59e0b;
      color: #fef3c7;
      box-shadow: 0 0 12px rgba(245, 158, 11, 0.45), inset 0 0 8px rgba(251, 191, 36, 0.25);
    }
    .f60-emperor::before { content: "♛"; color: #fbbf24; font-size: 12px; }
    .f60-emperor::after {
      width: 40%;
      background: linear-gradient(90deg, transparent, rgba(254, 240, 138, 0.48), transparent);
      animation: f60Sweep 3.8s infinite ease-in-out;
    }

    .f60-cyber {
      border-radius: 4px;
      background: linear-gradient(135deg, #061826, #0d2538);
      border-color: #00e5ff;
      color: #cffafe;
      box-shadow: 0 0 10px rgba(0, 229, 255, 0.4), inset 3px 0 0 #00e5ff;
    }
    .f60-cyber::before {
      content: "";
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #00e5ff;
      box-shadow: 0 0 6px #00e5ff;
      animation: f60Pulse 1.4s infinite;
    }
    .f60-cyber::after {
      width: 30%;
      background: linear-gradient(90deg, transparent, rgba(0, 229, 255, 0.32), transparent);
      animation: f60Sweep 3.2s infinite linear;
    }

    .f60-grimoire {
      border-radius: 8px;
      background: linear-gradient(135deg, #1d0c2e, #0f071a);
      border-color: #a855f7;
      color: #f3e8ff;
      box-shadow: 0 0 12px rgba(168, 85, 247, 0.5), inset 0 0 0 1px rgba(250, 204, 21, 0.45);
    }
    .f60-grimoire::before { content: "✦"; color: #facc15; font-size: 11px; animation: f60Pulse 2s infinite; }

    .f60-blood {
      border-radius: 6px;
      background: linear-gradient(90deg, #2b090e 0%, #140709 65%, #2b090e 100%);
      border-color: #ef4444;
      color: #fee2e2;
      box-shadow: 0 0 10px rgba(239, 68, 68, 0.45);
    }
    .f60-blood::before { content: "///"; color: #ef4444; font-size: 10px; letter-spacing: -1px; font-weight: 900; }

    .f60-frost {
      background: linear-gradient(135deg, rgba(186, 230, 253, 0.24), rgba(15, 36, 56, 0.92));
      border-color: #bae6fd;
      color: #e0f2fe;
      box-shadow: 0 0 12px rgba(125, 211, 252, 0.4), inset 0 1px 0 rgba(255,255,255,0.65);
    }
    .f60-frost::before { content: "❄"; color: #7dd3fc; font-size: 11px; }
    .f60-frost::after {
      width: 35%;
      background: linear-gradient(90deg, transparent, rgba(255,255,255,0.45), transparent);
      animation: f60Sweep 4.4s infinite ease-in-out;
    }

    .f60-jade {
      background: linear-gradient(135deg, #072018, #0f3829);
      border-color: #34d399;
      color: #d1fae5;
      box-shadow: 0 0 11px rgba(52, 211, 153, 0.45);
    }
    .f60-jade::before { content: "⬡"; color: #6ee7b7; font-size: 12px; animation: f60Pulse 2.8s infinite; }

    .f60-star {
      background:
        radial-gradient(1.5px 1.5px at 18% 28%, #fde68a, transparent),
        radial-gradient(1.5px 1.5px at 82% 72%, #93c5fd, transparent),
        radial-gradient(1.5px 1.5px at 65% 22%, #fff, transparent),
        linear-gradient(135deg, #090d24, #1b1740);
      border-color: #818cf8;
      color: #e0e7ff;
      box-shadow: 0 0 14px rgba(129, 140, 248, 0.5);
    }
    .f60-star::before { content: "✧"; color: #fde047; font-size: 12px; }

    .f60-sword {
      border-radius: 3px;
      background: linear-gradient(135deg, #111318, #242830);
      border-color: #cbd5e1;
      color: #f8fafc;
      box-shadow: inset 0 1px 0 rgba(255,255,255,0.4), 0 0 8px rgba(203, 213, 225, 0.3);
    }
    .f60-sword::before { content: "⚔"; color: #e2e8f0; font-size: 11px; }
    .f60-sword::after {
      width: 28%;
      background: linear-gradient(90deg, transparent, rgba(255,255,255,0.38), transparent);
      animation: f60Sweep 4.8s infinite ease-out;
    }

    .f60-dragon {
      border-radius: 8px;
      background: linear-gradient(180deg, #240909, #120404);
      border-color: #f97316;
      color: #ffedd5;
      box-shadow: 0 0 13px rgba(249, 115, 22, 0.5), inset 0 -2px 6px rgba(239, 68, 68, 0.55);
    }
    .f60-dragon::before { content: "🔥"; font-size: 11px; }

    .f60-phantom {
      background: linear-gradient(135deg, rgba(139, 92, 246, 0.24), rgba(14, 165, 233, 0.2), rgba(236, 72, 153, 0.22));
      border-color: rgba(216, 180, 254, 0.7);
      color: #f5f3ff;
      backdrop-filter: blur(6px);
      box-shadow: 0 0 12px rgba(167, 139, 250, 0.4);
    }
    .f60-phantom::after {
      width: 45%;
      background: linear-gradient(90deg, transparent, rgba(255,255,255,0.35), transparent);
      animation: f60Sweep 3.5s infinite linear;
    }
  `;
  document.head.appendChild(style);
}

function clearCustomThemeDecorations() {
  if (typeof document === 'undefined') return;
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.scheme;
  const dynStyle = document.getElementById('theme-dynamic-css');
  if (dynStyle) dynStyle.textContent = '';
  const overlay = document.getElementById('board-theme-overlay');
  if (overlay) overlay.innerHTML = '';
}

function ensureThemeResetWatcher() {
  if (themeResetObserverBound || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  themeResetObserverBound = true;
  const obs = new MutationObserver(() => {
    const bgApp = document.documentElement.style.getPropertyValue('--bg-app').trim().toLowerCase();
    if (bgApp === '#0c1018' && document.documentElement.dataset.theme) {
      clearCustomThemeDecorations();
    }
  });
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
}

export function renderFrameBadge(name, frameId) {
  injectEnvStyles();
  const item = FRAME_CATALOG.find(f => f.id === frameId);
  const cls = item ? `f60-badge ${item.cssClass}` : 'f60-badge';
  const safe = String(name || '旅人')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  return `<span class="${cls}">${safe}</span>`;
}

export function applyThemeVars(themeId, targetEl = document.documentElement) {
  injectEnvStyles();
  ensureThemeResetWatcher();

  const item = THEME_CATALOG.find(t => t.id === themeId);
  if (!item) {
    clearCustomThemeDecorations();
    return null;
  }

  for (const [k, v] of Object.entries(item.vars)) {
    targetEl.style.setProperty(k, v);
  }

  targetEl.dataset.theme = item.id;
  targetEl.dataset.scheme = item.colorScheme || 'dark';

  let dynStyle = document.getElementById('theme-dynamic-css');
  if (!dynStyle) {
    dynStyle = document.createElement('style');
    dynStyle.id = 'theme-dynamic-css';
    document.head.appendChild(dynStyle);
  }
  dynStyle.textContent = item.themeCss || '';

  const wrapper = document.getElementById('board-wrapper');
  if (wrapper) {
    let overlay = document.getElementById('board-theme-overlay');
    if (!overlay) {
      overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      overlay.setAttribute('id', 'board-theme-overlay');
      overlay.setAttribute('viewBox', '0 0 100 100');
      overlay.setAttribute('preserveAspectRatio', 'none');
      wrapper.appendChild(overlay);
    }
    overlay.innerHTML = item.boardOverlaySvg || '';
  }

  return item;
}

/**
 * 供商店「棋盤主題」分頁呼叫的 3x3 實景預覽棋盤 HTML
 */
export function renderThemePreviewBoard(themeId) {
  injectEnvStyles();
  const item = THEME_CATALOG.find(t => t.id === themeId);
  const v = item?.vars || {
    '--bg-surface': '#151c28',
    '--bg-cell': '#1b2434',
    '--p1-color': '#38bdf8',
    '--p2-color': '#fb7185',
    '--p3-color': '#fbbf24'
  };
  const g = item?.grid || { gap: '4px', radius: '6px' };
  const borderCol = item?.colorScheme === 'light' ? 'rgba(15,23,42,0.28)' : 'rgba(255,255,255,0.22)';
  const cellBg = v['--bg-cell'] || '#1b2434';
  const boardBg = v['--bg-surface'] || '#151c28';
  const fx = item?.bgFx && item.bgFx !== 'none' ? item.bgFx : 'none';

  const marks = {
    0: `<svg viewBox="0 0 60 60" style="color:${v['--p1-color']}"><path d="M15 15 L45 45 M45 15 L15 45" stroke="currentColor" stroke-width="6.5" stroke-linecap="round"/></svg>`,
    4: `<svg viewBox="0 0 60 60" style="color:${v['--p2-color']}"><circle cx="30" cy="30" r="16.5" fill="none" stroke="currentColor" stroke-width="6.5"/></svg>`,
    8: `<svg viewBox="0 0 60 60" style="color:${v['--p3-color']}"><polygon points="30,10 50,46 10,46" fill="none" stroke="currentColor" stroke-width="6" stroke-linejoin="round"/></svg>`,
    2: `<svg viewBox="0 0 60 60" style="color:${v['--p1-color']};opacity:0.65"><path d="M15 15 L45 45 M45 15 L15 45" stroke="currentColor" stroke-width="6.5" stroke-linecap="round"/></svg>`
  };

  const cellsHtml = Array.from({ length: 9 }, (_, idx) => {
    const doomedStyle = idx === 2 ? `border:1.5px dashed ${v['--p1-color']};` : `border:1px solid ${borderCol};`;
    return `<div class="theme-mini-cell" style="background:${cellBg};border-radius:${g.radius};${doomedStyle}">${marks[idx] || ''}</div>`;
  }).join('');

  return `
    <div class="theme-mini-board" style="background:${boardBg};background-image:${fx};gap:${g.gap};border-color:${borderCol};">
      ${cellsHtml}
    </div>
  `;
}

/* ==========================================================================
 * 五、 Web Audio API 10 套合成音效引擎（共用 AudioContext、零外檔）
 * ========================================================================== */
let sharedCtx = null;
let sharedNoise = null;

function getCtx() {
  if (typeof window === 'undefined') return null;
  if (!sharedCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    sharedCtx = new Ctx();
    const len = Math.floor(sharedCtx.sampleRate * 0.25);
    sharedNoise = sharedCtx.createBuffer(1, len, sharedCtx.sampleRate);
    const ch = sharedNoise.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
  }
  if (sharedCtx.state === 'suspended') sharedCtx.resume().catch(() => {});
  return sharedCtx;
}

function tone(ctx, { type = 'sine', f0 = 440, f1 = null, dur = 0.14, gain = 0.22, delay = 0, vol = 0.7, filter = null }) {
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(25, f0), t0);
  if (f1 !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(25, f1), t0 + dur);

  const peak = Math.max(0.001, gain * vol);
  g.gain.setValueAtTime(0.001, t0);
  g.gain.linearRampToValueAtTime(peak, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);

  if (filter) {
    const bq = ctx.createBiquadFilter();
    bq.type = filter.type || 'lowpass';
    bq.frequency.setValueAtTime(filter.freq || 1200, t0);
    bq.Q.setValueAtTime(filter.q || 1.2, t0);
    osc.connect(bq);
    bq.connect(g);
  } else {
    osc.connect(g);
  }
  g.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.03);
}

function noise(ctx, { filterType = 'bandpass', freq = 1400, q = 1.5, dur = 0.07, gain = 0.18, delay = 0, vol = 0.7 }) {
  if (!sharedNoise) return;
  const t0 = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = sharedNoise;
  const bq = ctx.createBiquadFilter();
  bq.type = filterType;
  bq.frequency.setValueAtTime(freq, t0);
  bq.Q.setValueAtTime(q, t0);

  const g = ctx.createGain();
  g.gain.setValueAtTime(Math.max(0.001, gain * vol), t0);
  g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);

  src.connect(bq);
  bq.connect(g);
  g.connect(ctx.destination);
  src.start(t0);
  src.stop(t0 + dur + 0.02);
}

export function playEnvAudio(packId, eventName = 'place', seatIdx = 0, vol = 0.7) {
  const ctx = getCtx();
  if (!ctx || vol <= 0) return;
  const s = ((Number(seatIdx) || 0) % 3 + 3) % 3;

  if (packId === 'audio_void_resonance') {
    const pFreqs = [440, 554.37, 659.25];
    if (eventName === 'place') {
      tone(ctx, { type: 'sine', f0: pFreqs[s], dur: 0.14, gain: 0.24, vol });
      tone(ctx, { type: 'sine', f0: pFreqs[s] * 2, dur: 0.1, gain: 0.07, delay: 0.02, vol });
    } else if (eventName === 'vanish') {
      tone(ctx, { type: 'sine', f0: 180, f1: 45, dur: 0.24, gain: 0.26, vol });
      noise(ctx, { filterType: 'bandpass', freq: 700, q: 1.4, dur: 0.12, gain: 0.1, vol });
    } else {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
        tone(ctx, { type: 'sine', f0: f, dur: 0.34, gain: 0.18, delay: i * 0.07, vol })
      );
      tone(ctx, { type: 'sine', f0: 130.8, dur: 0.55, gain: 0.22, delay: 0.22, vol });
    }
    return;
  }

  if (packId === 'audio_mech_legion') {
    const pFreqs = [300, 400, 500];
    if (eventName === 'place') {
      tone(ctx, { type: 'triangle', f0: pFreqs[s], f1: pFreqs[s] * 0.55, dur: 0.08, gain: 0.26, vol });
      noise(ctx, { filterType: 'highpass', freq: 2100, q: 1.2, dur: 0.04, gain: 0.2, vol });
    } else if (eventName === 'vanish') {
      noise(ctx, { filterType: 'highpass', freq: 2600, q: 2, dur: 0.05, gain: 0.18, delay: 0, vol });
      noise(ctx, { filterType: 'highpass', freq: 1900, q: 2, dur: 0.06, gain: 0.16, delay: 0.07, vol });
    } else {
      [260, 390, 520].forEach((f, i) =>
        tone(ctx, { type: 'triangle', f0: f, dur: 0.12, gain: 0.2, delay: i * 0.08, vol })
      );
      tone(ctx, { type: 'sawtooth', f0: 110, f1: 55, dur: 0.32, gain: 0.24, delay: 0.24, vol, filter: { type: 'lowpass', freq: 500 } });
      noise(ctx, { filterType: 'bandpass', freq: 900, q: 1, dur: 0.12, gain: 0.2, delay: 0.24, vol });
    }
    return;
  }

  if (packId === 'audio_forbidden_chant') {
    const pairs = [[293.66, 440], [329.63, 493.88], [392, 587.33]];
    if (eventName === 'place') {
      tone(ctx, { type: 'sine', f0: pairs[s][0], dur: 0.18, gain: 0.2, vol });
      tone(ctx, { type: 'triangle', f0: pairs[s][1], dur: 0.16, gain: 0.12, delay: 0.015, vol });
    } else if (eventName === 'vanish') {
      tone(ctx, { type: 'sine', f0: 260, f1: 95, dur: 0.24, gain: 0.22, vol });
      tone(ctx, { type: 'sine', f0: 1320, f1: 880, dur: 0.1, gain: 0.08, delay: 0.04, vol });
    } else {
      [440, 523.25, 659.25, 880].forEach((f, i) => {
        tone(ctx, { type: 'triangle', f0: f, dur: 0.42, gain: 0.16, delay: i * 0.09, vol });
        tone(ctx, { type: 'sine', f0: f, dur: 0.38, gain: 0.08, delay: i * 0.09 + 0.14, vol });
      });
    }
    return;
  }

  if (packId === 'audio_shura_blade') {
    const pFreqs = [920, 1100, 1280];
    if (eventName === 'place') {
      tone(ctx, { type: 'sine', f0: pFreqs[s], f1: pFreqs[s] * 1.45, dur: 0.075, gain: 0.18, vol });
      noise(ctx, { filterType: 'highpass', freq: 3200, q: 1.5, dur: 0.055, gain: 0.2, vol });
    } else if (eventName === 'vanish') {
      tone(ctx, { type: 'sawtooth', f0: 1400, f1: 280, dur: 0.14, gain: 0.15, vol, filter: { type: 'bandpass', freq: 1800, q: 2 } });
      noise(ctx, { filterType: 'bandpass', freq: 2800, q: 2.5, dur: 0.09, gain: 0.16, vol });
    } else {
      noise(ctx, { filterType: 'highpass', freq: 2400, q: 1.2, dur: 0.11, gain: 0.24, vol });
      tone(ctx, { type: 'sawtooth', f0: 1600, f1: 300, dur: 0.16, gain: 0.18, vol, filter: { type: 'lowpass', freq: 2200 } });
      [660, 523.25, 392].forEach((f, i) =>
        tone(ctx, { type: 'triangle', f0: f, dur: 0.28, gain: 0.17, delay: 0.14 + i * 0.1, vol })
      );
    }
    return;
  }

  if (packId === 'audio_star_echo') {
    const pFreqs = [523.25, 659.25, 783.99];
    if (eventName === 'place') {
      tone(ctx, { type: 'sine', f0: pFreqs[s], dur: 0.18, gain: 0.2, vol });
      tone(ctx, { type: 'sine', f0: pFreqs[s], dur: 0.16, gain: 0.08, delay: 0.11, vol });
    } else if (eventName === 'vanish') {
      tone(ctx, { type: 'sine', f0: 1046.5, f1: 523.25, dur: 0.2, gain: 0.15, vol });
      tone(ctx, { type: 'sine', f0: 783.99, f1: 392, dur: 0.2, gain: 0.08, delay: 0.12, vol });
    } else {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        tone(ctx, { type: 'sine', f0: f, dur: 0.34, gain: 0.17, delay: i * 0.075, vol });
        tone(ctx, { type: 'sine', f0: f * 1.5, dur: 0.28, gain: 0.07, delay: i * 0.075 + 0.13, vol });
      });
    }
    return;
  }

  if (packId === 'audio_data_crash') {
    const pFreqs = [360, 480, 620];
    if (eventName === 'place') {
      tone(ctx, { type: 'square', f0: pFreqs[s], dur: 0.04, gain: 0.13, vol });
      tone(ctx, { type: 'square', f0: pFreqs[s] * 1.5, dur: 0.05, gain: 0.12, delay: 0.04, vol });
    } else if (eventName === 'vanish') {
      [740, 290, 960, 180].forEach((f, i) =>
        tone(ctx, { type: 'square', f0: f, dur: 0.035, gain: 0.12, delay: i * 0.035, vol })
      );
      noise(ctx, { filterType: 'highpass', freq: 2500, q: 1, dur: 0.1, gain: 0.15, vol });
    } else {
      [820, 410, 980].forEach((f, i) =>
        tone(ctx, { type: 'square', f0: f, dur: 0.05, gain: 0.14, delay: i * 0.06, vol })
      );
      [220, 277.18, 329.63].forEach((f) =>
        tone(ctx, { type: 'triangle', f0: f, dur: 0.42, gain: 0.16, delay: 0.22, vol })
      );
    }
    return;
  }

  if (packId === 'audio_hell_forge') {
    const pFreqs = [140, 175, 210];
    if (eventName === 'place') {
      tone(ctx, { type: 'triangle', f0: pFreqs[s], f1: pFreqs[s] * 0.65, dur: 0.14, gain: 0.3, vol, filter: { type: 'lowpass', freq: 450 } });
      noise(ctx, { filterType: 'lowpass', freq: 500, q: 1, dur: 0.08, gain: 0.18, vol });
    } else if (eventName === 'vanish') {
      tone(ctx, { type: 'sawtooth', f0: 190, f1: 52, dur: 0.26, gain: 0.22, vol, filter: { type: 'lowpass', freq: 380 } });
      noise(ctx, { filterType: 'lowpass', freq: 600, q: 1.2, dur: 0.16, gain: 0.14, vol });
    } else {
      tone(ctx, { type: 'sawtooth', f0: 98, dur: 0.55, gain: 0.22, vol, filter: { type: 'lowpass', freq: 320 } });
      [293.66, 369.99, 440, 587.33].forEach((f, i) =>
        tone(ctx, { type: 'triangle', f0: f, dur: 0.34, gain: 0.16, delay: 0.08 + i * 0.08, vol })
      );
    }
    return;
  }

  if (packId === 'audio_frost_chime') {
    const pFreqs = [1046.5, 1318.5, 1567.98];
    if (eventName === 'place') {
      tone(ctx, { type: 'sine', f0: pFreqs[s], dur: 0.18, gain: 0.18, vol });
      tone(ctx, { type: 'triangle', f0: pFreqs[s] * 1.5, dur: 0.1, gain: 0.06, vol });
    } else if (eventName === 'vanish') {
      noise(ctx, { filterType: 'bandpass', freq: 3800, q: 3.5, dur: 0.09, gain: 0.22, vol });
      tone(ctx, { type: 'sine', f0: 2100, f1: 1200, dur: 0.11, gain: 0.1, delay: 0.02, vol });
    } else {
      [1046.5, 1318.5, 1567.98].forEach((f, i) => {
        tone(ctx, { type: 'sine', f0: f, dur: 0.45, gain: 0.15, delay: i * 0.08, vol });
        tone(ctx, { type: 'sine', f0: f, dur: 0.35, gain: 0.07, delay: i * 0.08 + 0.18, vol });
      });
    }
    return;
  }

  if (packId === 'audio_abyss_whisper') {
    const pFreqs = [165, 196, 220];
    if (eventName === 'place') {
      tone(ctx, { type: 'sine', f0: pFreqs[s], dur: 0.2, gain: 0.26, vol, filter: { type: 'lowpass', freq: 420 } });
      tone(ctx, { type: 'sine', f0: pFreqs[s] * 3, dur: 0.12, gain: 0.05, delay: 0.02, vol });
    } else if (eventName === 'vanish') {
      tone(ctx, { type: 'sine', f0: 150, f1: 42, dur: 0.3, gain: 0.26, vol, filter: { type: 'lowpass', freq: 260 } });
    } else {
      tone(ctx, { type: 'sine', f0: 82.4, dur: 0.65, gain: 0.26, vol });
      [246.94, 293.66, 369.99].forEach((f, i) =>
        tone(ctx, { type: 'sine', f0: f, dur: 0.4, gain: 0.14, delay: 0.12 + i * 0.12, vol })
      );
    }
    return;
  }

  const pFreqs = [440, 554.37, 659.25];
  if (eventName === 'place') {
    tone(ctx, { type: 'sine', f0: pFreqs[s], dur: 0.09, gain: 0.2, vol });
  } else if (eventName === 'vanish') {
    tone(ctx, { type: 'sine', f0: 280, f1: 120, dur: 0.14, gain: 0.16, vol });
  } else {
    [523.25, 659.25, 783.99].forEach((f) =>
      tone(ctx, { type: 'sine', f0: f, dur: 0.65, gain: 0.14, vol })
    );
  }
}
