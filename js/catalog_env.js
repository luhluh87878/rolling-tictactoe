/**
 * 全 60 款預覽沙盒 — 第 1 批：環境與聽覺圖鑑 (js/catalog_env.js)
 * 收錄：棋盤主題 (10) ＋ 名牌框 (10) ＋ 音效套件 (10) ＝ 30 款
 */

/* ==========================================================================
 * 一、 棋盤主題（10 款）
 * ========================================================================== */
export const THEME_CATALOG = [
  {
    id: 'theme_neon_zone',
    slot: 'theme',
    rarity: 'rare',
    price: 300,
    name: '霓虹禁區',
    desc: '城市已經陷入永夜，而你的戰場才剛剛開始。',
    vars: {
      '--bg-app': '#080D1B',
      '--bg-surface': '#151A30',
      '--bg-cell': '#101A2A',
      '--bg-cell-hover': '#243A58',
      '--accent': '#00E5FF',
      '--p1-color': '#00E5FF',
      '--p1-glow': 'rgba(0, 229, 255, 0.6)',
      '--p2-color': '#C77DFF',
      '--p2-glow': 'rgba(199, 125, 255, 0.6)',
      '--p3-color': '#FF4D8D',
      '--p3-glow': 'rgba(255, 77, 141, 0.6)'
    },
    bgFx: 'radial-gradient(circle at 20% 15%, rgba(0,229,255,0.12), transparent 45%), radial-gradient(circle at 85% 85%, rgba(255,77,141,0.12), transparent 45%)'
  },
  {
    id: 'theme_yomi_shrine',
    slot: 'theme',
    rarity: 'rare',
    price: 300,
    name: '黃泉神殿',
    desc: '踏入黃泉神殿之人，只有勝者能帶著自己的名字離開。',
    vars: {
      '--bg-app': '#100C0B',
      '--bg-surface': '#211714',
      '--bg-cell': '#291B19',
      '--bg-cell-hover': '#49302B',
      '--accent': '#FFD166',
      '--p1-color': '#FF5545',
      '--p1-glow': 'rgba(255, 85, 69, 0.6)',
      '--p2-color': '#FFD166',
      '--p2-glow': 'rgba(255, 209, 102, 0.55)',
      '--p3-color': '#4DD9B0',
      '--p3-glow': 'rgba(77, 217, 176, 0.55)'
    },
    bgFx: 'repeating-linear-gradient(45deg, rgba(255,209,102,0.035) 0 2px, transparent 2px 18px)'
  },
  {
    id: 'theme_endless_cosmos',
    slot: 'theme',
    rarity: 'epic',
    price: 500,
    name: '無盡星域',
    desc: '這裡沒有邊界，只有等待你征服的無盡宇宙。',
    vars: {
      '--bg-app': '#070913',
      '--bg-surface': '#14192C',
      '--bg-cell': '#101426',
      '--bg-cell-hover': '#252F52',
      '--accent': '#56B4FF',
      '--p1-color': '#56B4FF',
      '--p1-glow': 'rgba(86, 180, 255, 0.6)',
      '--p2-color': '#C084FC',
      '--p2-glow': 'rgba(192, 132, 252, 0.6)',
      '--p3-color': '#FFD166',
      '--p3-glow': 'rgba(255, 209, 102, 0.6)'
    },
    bgFx: 'radial-gradient(1.5px 1.5px at 20% 30%, rgba(255,255,255,0.45), transparent), radial-gradient(1.5px 1.5px at 72% 24%, rgba(192,132,252,0.5), transparent), radial-gradient(2px 2px at 55% 78%, rgba(86,180,255,0.45), transparent), radial-gradient(circle at 50% 50%, rgba(86,180,255,0.1), transparent 65%)'
  },
  {
    id: 'theme_iron_arena',
    slot: 'theme',
    rarity: 'rare',
    price: 300,
    name: '鋼鐵戰域',
    desc: '這座鋼鐵競技場不相信命運，只承認最後的勝者。',
    vars: {
      '--bg-app': '#111416',
      '--bg-surface': '#1D2428',
      '--bg-cell': '#252C30',
      '--bg-cell-hover': '#39474F',
      '--accent': '#4CC9F0',
      '--p1-color': '#4CC9F0',
      '--p1-glow': 'rgba(76, 201, 240, 0.55)',
      '--p2-color': '#FF9F43',
      '--p2-glow': 'rgba(255, 159, 67, 0.55)',
      '--p3-color': '#A3D977',
      '--p3-glow': 'rgba(163, 217, 119, 0.55)'
    },
    bgFx: 'repeating-linear-gradient(-45deg, rgba(255,255,255,0.03) 0 6px, transparent 6px 14px)'
  },
  {
    id: 'theme_everwinter',
    slot: 'theme',
    rarity: 'rare',
    price: 300,
    name: '永冬王庭',
    desc: '在永遠不會融化的冰雪之中，只有意志能決定王座歸屬。',
    vars: {
      '--bg-app': '#091722',
      '--bg-surface': '#132633',
      '--bg-cell': '#1A3442',
      '--bg-cell-hover': '#285267',
      '--accent': '#70D6FF',
      '--p1-color': '#70D6FF',
      '--p1-glow': 'rgba(112, 214, 255, 0.6)',
      '--p2-color': '#80EDC7',
      '--p2-glow': 'rgba(128, 237, 199, 0.55)',
      '--p3-color': '#C4A1FF',
      '--p3-glow': 'rgba(196, 161, 255, 0.55)'
    },
    bgFx: 'linear-gradient(180deg, rgba(112,214,255,0.12) 0%, transparent 38%, rgba(128,237,199,0.06) 100%)'
  },
  {
    id: 'theme_blood_moon',
    slot: 'theme',
    rarity: 'epic',
    price: 500,
    name: '血月審判',
    desc: '血月升起的夜晚，所有棋子都將接受最終審判。',
    vars: {
      '--bg-app': '#13090F',
      '--bg-surface': '#24101C',
      '--bg-cell': '#301421',
      '--bg-cell-hover': '#54243A',
      '--accent': '#FF5263',
      '--p1-color': '#FF5263',
      '--p1-glow': 'rgba(255, 82, 99, 0.65)',
      '--p2-color': '#C8D5E8',
      '--p2-glow': 'rgba(200, 213, 232, 0.55)',
      '--p3-color': '#B58AFF',
      '--p3-glow': 'rgba(181, 138, 255, 0.6)'
    },
    bgFx: 'radial-gradient(circle at 86% 12%, rgba(255,40,70,0.28) 0%, rgba(180,20,50,0.1) 18%, transparent 42%)'
  },
  {
    id: 'theme_emerald_realm',
    slot: 'theme',
    rarity: 'epic',
    price: 500,
    name: '森羅秘境',
    desc: '萬物皆有秩序，而你將成為這座秘境唯一的主宰。',
    vars: {
      '--bg-app': '#081711',
      '--bg-surface': '#14251D',
      '--bg-cell': '#1B3025',
      '--bg-cell-hover': '#31563F',
      '--accent': '#4DDE9A',
      '--p1-color': '#4DDE9A',
      '--p1-glow': 'rgba(77, 222, 154, 0.6)',
      '--p2-color': '#FF8FAB',
      '--p2-glow': 'rgba(255, 143, 171, 0.55)',
      '--p3-color': '#F9C74F',
      '--p3-glow': 'rgba(249, 199, 79, 0.55)'
    },
    bgFx: 'radial-gradient(ellipse at 50% 0%, rgba(77,222,154,0.14), transparent 55%), radial-gradient(ellipse at 50% 100%, rgba(249,199,79,0.08), transparent 50%)'
  },
  {
    id: 'theme_absolute_domain',
    slot: 'theme',
    rarity: 'common',
    price: 150,
    name: '絕對領域',
    desc: '剝除所有多餘的干擾，讓勝負回歸最純粹的本質。',
    vars: {
      '--bg-app': '#080808',
      '--bg-surface': '#171717',
      '--bg-cell': '#202020',
      '--bg-cell-hover': '#393939',
      '--accent': '#F5F5F5',
      '--p1-color': '#F5F5F5',
      '--p1-glow': 'rgba(245, 245, 245, 0.5)',
      '--p2-color': '#AAB4C0',
      '--p2-glow': 'rgba(170, 180, 192, 0.5)',
      '--p3-color': '#FFB86B',
      '--p3-glow': 'rgba(255, 184, 107, 0.55)'
    },
    bgFx: 'none'
  },
  {
    id: 'theme_abyssal_trench',
    slot: 'theme',
    rarity: 'epic',
    price: 500,
    name: '深海禁淵',
    desc: '深海之下沒有光明，只有最深處的強者才能掌握方向。',
    vars: {
      '--bg-app': '#06141C',
      '--bg-surface': '#10242C',
      '--bg-cell': '#17303A',
      '--bg-cell-hover': '#24505B',
      '--accent': '#37E6D0',
      '--p1-color': '#37E6D0',
      '--p1-glow': 'rgba(55, 230, 208, 0.6)',
      '--p2-color': '#FF956B',
      '--p2-glow': 'rgba(255, 149, 107, 0.55)',
      '--p3-color': '#A78BFA',
      '--p3-glow': 'rgba(167, 139, 250, 0.6)'
    },
    bgFx: 'radial-gradient(circle at 25% 75%, rgba(55,230,208,0.14), transparent 45%), radial-gradient(circle at 80% 25%, rgba(167,139,250,0.1), transparent 40%)'
  },
  {
    id: 'theme_hell_forge',
    slot: 'theme',
    rarity: 'epic',
    price: 500,
    name: '地獄熔爐',
    desc: '在烈焰之中鍛造勝利，讓每一次落子都成為熔爐的宣判。',
    vars: {
      '--bg-app': '#120B08',
      '--bg-surface': '#24140E',
      '--bg-cell': '#321C13',
      '--bg-cell-hover': '#59301A',
      '--accent': '#FF8C42',
      '--p1-color': '#FF8C42',
      '--p1-glow': 'rgba(255, 140, 66, 0.65)',
      '--p2-color': '#FF4655',
      '--p2-glow': 'rgba(255, 70, 85, 0.65)',
      '--p3-color': '#FFE66D',
      '--p3-glow': 'rgba(255, 230, 109, 0.6)'
    },
    bgFx: 'linear-gradient(135deg, rgba(255,70,85,0.12) 0%, transparent 45%, rgba(255,140,66,0.14) 100%)'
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
 * 四、 名牌框 CSS 樣式注入器（確保不擠壓文字且相容窄版三人名牌）
 * ========================================================================== */
let envStylesInjected = false;

export function injectEnvStyles() {
  if (envStylesInjected || typeof document === 'undefined') return;
  envStylesInjected = true;
  if (document.getElementById('catalog-env-styles')) return;

  const style = document.createElement('style');
  style.id = 'catalog-env-styles';
  style.textContent = `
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

    /* 31. 帝王冠冕 */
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

    /* 32. 賽博終端 */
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

    /* 33. 禁忌法典 */
    .f60-grimoire {
      border-radius: 8px;
      background: linear-gradient(135deg, #1d0c2e, #0f071a);
      border-color: #a855f7;
      color: #f3e8ff;
      box-shadow: 0 0 12px rgba(168, 85, 247, 0.5), inset 0 0 0 1px rgba(250, 204, 21, 0.45);
    }
    .f60-grimoire::before { content: "✦"; color: #facc15; font-size: 11px; animation: f60Pulse 2s infinite; }

    /* 34. 血色軍令 */
    .f60-blood {
      border-radius: 6px;
      background: linear-gradient(90deg, #2b090e 0%, #140709 65%, #2b090e 100%);
      border-color: #ef4444;
      color: #fee2e2;
      box-shadow: 0 0 10px rgba(239, 68, 68, 0.45);
    }
    .f60-blood::before { content: "///"; color: #ef4444; font-size: 10px; letter-spacing: -1px; font-weight: 900; }

    /* 35. 永凍聖域 */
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

    /* 36. 翡翠核心 */
    .f60-jade {
      background: linear-gradient(135deg, #072018, #0f3829);
      border-color: #34d399;
      color: #d1fae5;
      box-shadow: 0 0 11px rgba(52, 211, 153, 0.45);
    }
    .f60-jade::before { content: "⬡"; color: #6ee7b7; font-size: 12px; animation: f60Pulse 2.8s infinite; }

    /* 37. 星河王座 */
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

    /* 38. 無雙劍銘 */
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

    /* 39. 龍魂印記 */
    .f60-dragon {
      border-radius: 8px;
      background: linear-gradient(180deg, #240909, #120404);
      border-color: #f97316;
      color: #ffedd5;
      box-shadow: 0 0 13px rgba(249, 115, 22, 0.5), inset 0 -2px 6px rgba(239, 68, 68, 0.55);
    }
    .f60-dragon::before { content: "🔥"; font-size: 11px; }

    /* 40. 幻影觀測者 */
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
  const item = THEME_CATALOG.find(t => t.id === themeId) || THEME_CATALOG[0];
  for (const [k, v] of Object.entries(item.vars)) {
    targetEl.style.setProperty(k, v);
  }
  return item;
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

  // 51. 虛空共鳴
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

  // 52. 機械軍團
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

  // 53. 禁忌詠唱
  if (packId === 'audio_forbidden_chant') {
    const pairs = [[293.66, 440], [329.63, 493.88], [392, 587.33]];
    if (eventName === 'place') {
      tone(ctx, { type: 'sine', f0: pairs[s][0], dur: 0.18, gain: 0.2, vol });
      tone(ctx, { type: 'triangle', f0: pairs[s][1], dur: 0.16, gain: 0.12, delay: 0.015, vol });
    } else if (eventName === 'vanish') {
      tone(ctx, { type: 'sine', f0: 260, f1: 95, dur: 0.24, gain: 0.22, vol });
      tone(ctx, { type: 'sine', f0: 1320, f1: 880, dur: 0.1, gain: 0.08, delay: 0.04, vol });
    } else {
      // A 小調琶音 + 雙層回聲模擬詠唱混響
      [440, 523.25, 659.25, 880].forEach((f, i) => {
        tone(ctx, { type: 'triangle', f0: f, dur: 0.42, gain: 0.16, delay: i * 0.09, vol });
        tone(ctx, { type: 'sine', f0: f, dur: 0.38, gain: 0.08, delay: i * 0.09 + 0.14, vol });
      });
    }
    return;
  }

  // 54. 修羅刀鳴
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

  // 55. 星河迴響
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

  // 56. 資料崩潰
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

  // 57. 地獄熔音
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

  // 58. 永凍鐘鳴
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

  // 59. 深淵低語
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

  // 60. 絕對音律（預設）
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
