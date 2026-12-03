/**
 * 全 60 款預覽沙盒 — 第 3 批：消失特效與真實像素鎖定勝利連線 (js/catalog_vfx.js)
 * 收錄：消失特效 (10) ＋ 勝利連線 (10) ＝ 20 款
 */

/* ==========================================================================
 * 一、 消失特效註冊表（10 款）
 * ========================================================================== */
export const VANISH_CATALOG = [
  { id: 'vanish_void_devour',    slot: 'vanish', rarity: 'epic',   price: 500, durationMs: 450, name: '虛空吞噬', desc: '連存在本身，也無法逃離虛空的引力。' },
  { id: 'vanish_star_burst',     slot: 'vanish', rarity: 'epic',   price: 500, durationMs: 420, name: '星核爆裂', desc: '最後的能量不會消失，只會以爆裂的方式宣告終結。' },
  { id: 'vanish_data_erase',     slot: 'vanish', rarity: 'rare',   price: 300, durationMs: 450, name: '數據抹除', desc: '你的存在，已從這個世界的資料庫中永久刪除。' },
  { id: 'vanish_seal_unravel',   slot: 'vanish', rarity: 'epic',   price: 500, durationMs: 500, name: '封印解體', desc: '封印解除，棋子的使命也在此刻畫下句點。' },
  { id: 'vanish_frost_shatter',  slot: 'vanish', rarity: 'rare',   price: 300, durationMs: 500, name: '永凍崩裂', desc: '時間停止的瞬間，連存在也將化為冰晶。' },
  { id: 'vanish_dim_banish',     slot: 'vanish', rarity: 'epic',   price: 500, durationMs: 500, name: '次元放逐', desc: '不必摧毀敵人，只需要將它逐出這個次元。' },
  { id: 'vanish_dim_slash',      slot: 'vanish', rarity: 'rare',   price: 300, durationMs: 380, name: '次元斬裂', desc: '刀刃未至，次元已裂；你的棋子只剩一道殘影。' },
  { id: 'vanish_light_dust',     slot: 'vanish', rarity: 'common', price: 150, durationMs: 500, name: '光塵歸寂', desc: '萬物終將歸於光塵，而你的傳說仍留在棋盤之上。' },
  { id: 'vanish_virtual_decon',  slot: 'vanish', rarity: 'rare',   price: 300, durationMs: 450, name: '虛擬解構', desc: '將一切拆解回最初的結構，讓虛擬世界重新歸零。' },
  { id: 'vanish_shadow_fade',    slot: 'vanish', rarity: 'common', price: 150, durationMs: 500, name: '暗影殘滅', desc: '當黑暗退去，棋盤上再也找不到你的痕跡。' }
];

/* ==========================================================================
 * 二、 勝利連線註冊表（10 款）
 * ========================================================================== */
export const LINE_CATALOG = [
  { id: 'line_thunder_rift',  slot: 'line', rarity: 'epic',   price: 500, name: '天雷斷界', desc: '雷霆貫穿棋盤，勝負早已在天雷落下的瞬間決定。' },
  { id: 'line_final_flash',   slot: 'line', rarity: 'epic',   price: 500, name: '終焉一閃', desc: '一刀定勝負，連時間都來不及見證你的敗北。' },
  { id: 'line_divine_verdict',slot: 'line', rarity: 'epic',   price: 500, name: '神域裁決', desc: '神諭已經降下，這場棋局將以你的名字終結。' },
  { id: 'line_dim_fault',     slot: 'line', rarity: 'epic',   price: 500, name: '次元斷層', desc: '你的勝利不是跨越距離，而是直接切開了空間。' },
  { id: 'line_zero_pierce',   slot: 'line', rarity: 'rare',   price: 300, name: '零度貫星', desc: '以絕對零度凝結勝負，再以一道光束貫穿星辰。' },
  { id: 'line_meteor_fall',   slot: 'line', rarity: 'rare',   price: 300, name: '星火墜落', desc: '勝利如隕星墜落，所有阻擋都將化為灰燼。' },
  { id: 'line_time_freeze',   slot: 'line', rarity: 'rare',   price: 300, name: '時間禁區', desc: '當時間停止流動，只有你的勝利仍在繼續。' },
  { id: 'line_jade_vine',     slot: 'line', rarity: 'epic',   price: 500, name: '翠獄封神', desc: '勝利的藤蔓已經蔓延，整座棋盤都成為你的領地。' },
  { id: 'line_abyss_descent', slot: 'line', rarity: 'epic',   price: 500, name: '深淵降臨', desc: '深淵的門已經開啟，這場勝利將成為你的獻祭儀式。' },
  { id: 'line_seven_prism',   slot: 'line', rarity: 'common', price: 150, name: '七曜終章', desc: '七色光芒交會之處，就是這場對局的最終答案。' }
];

let vfxStylesInjected = false;
let vfxUid = 0;

export function injectVfxStyles() {
  if (vfxStylesInjected || typeof document === 'undefined') return;
  vfxStylesInjected = true;
  if (document.getElementById('catalog-vfx-styles')) return;

  const style = document.createElement('style');
  style.id = 'catalog-vfx-styles';
  style.textContent = `
    .vfx60-layer {
      position: absolute;
      inset: 0;
      pointer-events: none;
      overflow: visible;
      z-index: 6;
    }
    .vfx60-layer svg {
      width: 100%;
      height: 100%;
      overflow: visible;
    }

    /* 棋子本體退場動態（與 SVG 內部待機動畫完全隔離） */
    .v60-piece-void    { animation: v60PieceVoid var(--vfx-dur, 450ms) cubic-bezier(0.55, 0, 1, 0.45) forwards !important; }
    .v60-piece-burst   { animation: v60PieceBurst var(--vfx-dur, 420ms) ease-out forwards !important; }
    .v60-piece-erase   { animation: v60PieceErase var(--vfx-dur, 450ms) steps(3, end) forwards !important; }
    .v60-piece-seal    { animation: v60PieceSeal var(--vfx-dur, 500ms) ease-in-out forwards !important; }
    .v60-piece-frost   { animation: v60PieceFrost var(--vfx-dur, 500ms) ease-out forwards !important; }
    .v60-piece-banish  { animation: v60PieceBanish var(--vfx-dur, 500ms) cubic-bezier(0.45, 0, 0.85, 0.4) forwards !important; }
    .v60-piece-slash   { animation: v60PieceSlash var(--vfx-dur, 380ms) ease-out forwards !important; }
    .v60-piece-dust    { animation: v60PieceDust var(--vfx-dur, 500ms) ease-out forwards !important; }
    .v60-piece-decon   { animation: v60PieceDecon var(--vfx-dur, 450ms) linear forwards !important; }
    .v60-piece-shadow  { animation: v60PieceShadow var(--vfx-dur, 500ms) ease-out forwards !important; }

    @keyframes v60PieceVoid {
      0%   { transform: scale(1) rotate(0deg); opacity: 1; }
      55%  { transform: scale(0.65) rotate(220deg); opacity: 0.9; filter: brightness(1.6); }
      100% { transform: scale(0) rotate(540deg); opacity: 0; }
    }
    @keyframes v60PieceBurst {
      0%   { transform: scale(1); opacity: 1; }
      25%  { transform: scale(1.32); opacity: 1; filter: brightness(2.8); }
      100% { transform: scale(1.65); opacity: 0; filter: brightness(3); }
    }
    @keyframes v60PieceErase {
      0%   { transform: translate(0, 0) skewX(0); opacity: 1; filter: drop-shadow(-3px 0 #00e5ff) drop-shadow(3px 0 #ff2a55); }
      35%  { transform: translate(-6px, 0) skewX(24deg); opacity: 0.85; filter: drop-shadow(-6px 0 #00e5ff) drop-shadow(6px 0 #ff2a55); }
      70%  { transform: translate(6px, 0) skewX(-20deg) scaleY(0.4); opacity: 0.45; }
      100% { transform: translate(0, 0) scaleY(0); opacity: 0; }
    }
    @keyframes v60PieceSeal {
      0%   { transform: scale(1); opacity: 1; filter: brightness(1); }
      40%  { transform: scale(1.08); opacity: 0.9; filter: brightness(2) drop-shadow(0 0 8px #fbbf24); }
      100% { transform: scale(0.5); opacity: 0; }
    }
    @keyframes v60PieceFrost {
      0%   { transform: scale(1); opacity: 1; filter: brightness(1); }
      35%  { transform: scale(1.06); opacity: 1; filter: hue-rotate(-15deg) brightness(2.2) drop-shadow(0 0 10px #7dd3fc); }
      100% { transform: scale(1.35); opacity: 0; filter: blur(3px) brightness(2.6); }
    }
    @keyframes v60PieceBanish {
      0%   { transform: translateY(0) scale(1, 1); opacity: 1; }
      45%  { transform: translateY(8px) scale(0.75, 1.25); opacity: 0.9; }
      100% { transform: translateY(24px) scale(0.15, 0.05); opacity: 0; }
    }
    @keyframes v60PieceSlash {
      0%   { transform: scale(1); opacity: 1; }
      30%  { transform: scale(1.05); opacity: 0.95; filter: brightness(2); }
      100% { transform: scale(0.85); opacity: 0; }
    }
    @keyframes v60PieceDust {
      0%   { transform: translateY(0); opacity: 1; clip-path: inset(0 0 0 0); }
      100% { transform: translateY(-10px); opacity: 0; clip-path: inset(0 0 100% 0); }
    }
    @keyframes v60PieceDecon {
      0%   { opacity: 1; clip-path: inset(0 0 0 0); }
      75%  { opacity: 0.85; clip-path: inset(100% 0 0 0); }
      100% { opacity: 0; clip-path: inset(100% 0 0 0); }
    }
    @keyframes v60PieceShadow {
      0%   { opacity: 1; filter: brightness(1); transform: translateY(0); }
      35%  { opacity: 0.9; filter: brightness(0.1) drop-shadow(0 0 8px #7e22ce); transform: translateY(-2px); }
      100% { opacity: 0; filter: brightness(0) blur(5px); transform: translateY(-16px) scale(1.2); }
    }

    /* 疊加層微動畫 */
    @keyframes v60RingExpand {
      0%   { transform: scale(0.2); opacity: 0.95; }
      100% { transform: scale(1.55); opacity: 0; }
    }
    @keyframes v60Portal {
      0%   { transform: scaleX(0.1) scaleY(0.1); opacity: 0; }
      25%  { transform: scaleX(1.1) scaleY(1); opacity: 1; }
      78%  { transform: scaleX(1) scaleY(0.95); opacity: 0.95; }
      100% { transform: scaleX(0) scaleY(0); opacity: 0; }
    }
    @keyframes v60SlashBeam {
      0%   { stroke-dashoffset: 100; opacity: 1; }
      45%  { stroke-dashoffset: 0; opacity: 1; }
      100% { stroke-dashoffset: 0; opacity: 0; }
    }
    @keyframes v60ParticleFly {
      0%   { transform: translate(0, 0) scale(1); opacity: 1; }
      100% { transform: translate(var(--dx, 0px), var(--dy, -24px)) scale(0.2); opacity: 0; }
    }
    @keyframes v60Scanline {
      0%   { transform: translateY(0); opacity: 1; }
      85%  { transform: translateY(54px); opacity: 0.95; }
      100% { transform: translateY(58px); opacity: 0; }
    }
    @keyframes v60RuneOut {
      0%   { transform: scale(0.55) rotate(0deg); opacity: 1; }
      100% { transform: scale(1.45) rotate(-140deg); opacity: 0; }
    }
    @keyframes v60Smoke {
      0%   { transform: translate(0, 0) scale(0.5); opacity: 0.85; }
      100% { transform: translate(var(--dx, 0px), var(--dy, -22px)) scale(1.7); opacity: 0; }
    }

    /* 勝利連線共用動畫 */
    .l60-draw {
      stroke-dasharray: 100;
      stroke-dashoffset: 100;
      animation: l60Draw var(--line-dur, 360ms) cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }
    @keyframes l60Draw {
      to { stroke-dashoffset: 0; }
    }
    .l60-flow {
      stroke-dasharray: 10 12;
      animation: l60Flow 0.7s linear infinite;
    }
    @keyframes l60Flow {
      to { stroke-dashoffset: -44; }
    }
    .l60-burst {
      transform-box: fill-box;
      transform-origin: center;
      animation: l60Burst var(--line-dur, 480ms) ease-out forwards;
    }
    @keyframes l60Burst {
      0%   { transform: scale(0.2); opacity: 1; }
      70%  { transform: scale(1.25); opacity: 0.85; }
      100% { transform: scale(1.6); opacity: 0; }
    }
    .l60-spin {
      transform-box: fill-box;
      transform-origin: center;
      animation: l60Spin 3s linear infinite;
    }
    @keyframes l60Spin {
      from { transform: rotate(0deg); }
      to   { transform: rotate(360deg); }
    }
  `;
  document.head.appendChild(style);
}

/* ==========================================================================
 * 三、 消失特效播放引擎（獨立疊加層 ＋ 慢動作倍速控制）
 * ========================================================================== */
const PIECE_CLASS_MAP = {
  vanish_void_devour:   'v60-piece-void',
  vanish_star_burst:    'v60-piece-burst',
  vanish_data_erase:    'v60-piece-erase',
  vanish_seal_unravel:  'v60-piece-seal',
  vanish_frost_shatter: 'v60-piece-frost',
  vanish_dim_banish:    'v60-piece-banish',
  vanish_dim_slash:     'v60-piece-slash',
  vanish_light_dust:    'v60-piece-dust',
  vanish_virtual_decon: 'v60-piece-decon',
  vanish_shadow_fade:   'v60-piece-shadow'
};

function buildVanishOverlaySVG(vanishId, durMs) {
  const d = `${durMs}ms`;

  // 11. 虛空吞噬
  if (vanishId === 'vanish_void_devour') {
    return `
      <svg viewBox="0 0 60 60">
        <circle cx="30" cy="30" r="20" fill="none" stroke="#a855f7" stroke-width="3"
          style="transform-origin:30px 30px;animation:v60RingExpand ${d} ease-out reverse forwards;"/>
        <circle cx="30" cy="30" r="8" fill="#05030a" stroke="#c084fc" stroke-width="2"
          style="transform-origin:30px 30px;animation:v60RingExpand ${d} ease-in forwards;"/>
      </svg>
    `;
  }

  // 12. 星核爆裂
  if (vanishId === 'vanish_star_burst') {
    const shards = [
      [0, -24], [17, -17], [24, 0], [17, 17],
      [0, 24], [-17, 17], [-24, 0], [-17, -17]
    ].map(([dx, dy]) => `
      <polygon points="30,27 33,30 30,33 27,30" fill="#fb923c"
        style="--dx:${dx}px;--dy:${dy}px;transform-origin:30px 30px;animation:v60ParticleFly ${d} ease-out forwards;"/>
    `).join('');
    return `
      <svg viewBox="0 0 60 60">
        <circle cx="30" cy="30" r="18" fill="none" stroke="#ff5722" stroke-width="3.5"
          style="transform-origin:30px 30px;animation:v60RingExpand ${d} ease-out forwards;"/>
        <circle cx="30" cy="30" r="9" fill="#ffffff"
          style="transform-origin:30px 30px;animation:v60RingExpand ${d} ease-out forwards;"/>
        ${shards}
      </svg>
    `;
  }

  // 13. 數據抹除
  if (vanishId === 'vanish_data_erase') {
    return `
      <svg viewBox="0 0 60 60">
        <rect x="6" y="14" width="48" height="4" fill="#00e5ff" style="--dx:-16px;--dy:0px;animation:v60ParticleFly ${d} steps(3,end) forwards;"/>
        <rect x="6" y="28" width="48" height="5" fill="#ff2a55" style="--dx:18px;--dy:0px;animation:v60ParticleFly ${d} steps(3,end) forwards;"/>
        <rect x="6" y="42" width="48" height="4" fill="#ffffff" style="--dx:-12px;--dy:0px;animation:v60ParticleFly ${d} steps(3,end) forwards;"/>
      </svg>
    `;
  }

  // 14. 封印解體
  if (vanishId === 'vanish_seal_unravel') {
    return `
      <svg viewBox="0 0 60 60">
        <g style="transform-origin:30px 30px;animation:v60RuneOut ${d} ease-out forwards;">
          <circle cx="30" cy="30" r="20" fill="none" stroke="#fbbf24" stroke-width="2.2" stroke-dasharray="6 4"/>
          <polygon points="30,11 46,39 14,39" fill="none" stroke="#fde047" stroke-width="1.4" opacity="0.85"/>
          <polygon points="30,49 46,21 14,21" fill="none" stroke="#fde047" stroke-width="1.4" opacity="0.85"/>
        </g>
      </svg>
    `;
  }

  // 15. 永凍崩裂
  if (vanishId === 'vanish_frost_shatter') {
    const ice = [
      [-18, -14], [18, -16], [20, 12], [-16, 18], [0, -22], [2, 22]
    ].map(([dx, dy]) => `
      <polygon points="30,25 34,30 30,35 26,30" fill="#bae6fd" stroke="#38bdf8" stroke-width="1"
        style="--dx:${dx}px;--dy:${dy}px;transform-origin:30px 30px;animation:v60ParticleFly ${d} ease-out forwards;"/>
    `).join('');
    return `
      <svg viewBox="0 0 60 60">
        <path d="M14 18 L30 30 L48 16 M30 30 L22 48 M30 30 L44 44" stroke="#e0f2fe" stroke-width="2"
          style="animation:v60RingExpand ${d} ease-out forwards;transform-origin:30px 30px;"/>
        ${ice}
      </svg>
    `;
  }

  // 16. 次元放逐
  if (vanishId === 'vanish_dim_banish') {
    return `
      <svg viewBox="0 0 60 60">
        <g style="transform-origin:30px 50px;animation:v60Portal ${d} ease-in-out forwards;">
          <ellipse cx="30" cy="50" rx="22" ry="6.5" fill="#1e0a3c" stroke="#c084fc" stroke-width="2.5"/>
          <ellipse cx="30" cy="50" rx="14" ry="3.5" fill="#a855f7" opacity="0.7"/>
        </g>
      </svg>
    `;
  }

  // 17. 次元斬裂
  if (vanishId === 'vanish_dim_slash') {
    return `
      <svg viewBox="0 0 60 60">
        <line x1="6" y1="52" x2="54" y2="8" pathLength="100" stroke="#ff2a55" stroke-width="8" stroke-linecap="round" opacity="0.5"
          style="stroke-dasharray:100;animation:v60SlashBeam ${d} ease-out forwards;"/>
        <line x1="6" y1="52" x2="54" y2="8" pathLength="100" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round"
          style="stroke-dasharray:100;animation:v60SlashBeam ${d} ease-out forwards;"/>
      </svg>
    `;
  }

  // 18. 光塵歸寂
  if (vanishId === 'vanish_light_dust') {
    const dots = [
      [16, 42, -4, -28], [22, 36, 3, -32], [28, 44, -2, -36], [34, 38, 5, -30],
      [40, 42, 6, -26],  [20, 26, -6, -24], [32, 24, 4, -28], [44, 32, 2, -26],
      [25, 32, -3, -34], [37, 28, 3, -30]
    ].map(([cx, cy, dx, dy]) => `
      <circle cx="${cx}" cy="${cy}" r="2.2" fill="currentColor"
        style="--dx:${dx}px;--dy:${dy}px;animation:v60ParticleFly ${d} ease-out forwards;"/>
    `).join('');
    return `<svg viewBox="0 0 60 60">${dots}</svg>`;
  }

  // 19. 虛擬解構
  if (vanishId === 'vanish_virtual_decon') {
    return `
      <svg viewBox="0 0 60 60">
        <g opacity="0.55" style="animation:v60RingExpand ${d} linear forwards;transform-origin:30px 30px;">
          <path d="M12 12 H48 M12 24 H48 M12 36 H48 M12 48 H48 M12 12 V48 M24 12 V48 M36 12 V48 M48 12 V48"
            stroke="#00e5ff" stroke-width="1"/>
        </g>
        <line x1="6" y1="4" x2="54" y2="4" stroke="#00e5ff" stroke-width="3"
          style="filter:drop-shadow(0 0 6px #00e5ff);animation:v60Scanline ${d} linear forwards;"/>
      </svg>
    `;
  }

  // 20. 暗影殘滅
  return `
    <svg viewBox="0 0 60 60">
      <circle cx="22" cy="34" r="9" fill="#3b0764" opacity="0.85" style="--dx:-12px;--dy:-22px;transform-origin:22px 34px;filter:blur(2px);animation:v60Smoke ${d} ease-out forwards;"/>
      <circle cx="38" cy="34" r="9" fill="#581c87" opacity="0.85" style="--dx:12px;--dy:-20px;transform-origin:38px 34px;filter:blur(2px);animation:v60Smoke ${d} ease-out forwards;"/>
      <circle cx="30" cy="28" r="10" fill="#1e1b4b" opacity="0.9" style="--dx:0px;--dy:-26px;transform-origin:30px 28px;filter:blur(3px);animation:v60Smoke ${d} ease-out forwards;"/>
    </svg>
  `;
}

/**
 * 播放指定消失特效（支援原速與慢動作倍速）
 * @param {HTMLElement} cellEl 棋盤格容器（需 position: relative）
 * @param {SVGElement} svgEl 棋子本體 SVG
 * @param {string} vanishId
 * @param {{ speed?: number, keepPieceAfter?: boolean }} opts
 */
export function playVanish60(cellEl, svgEl, vanishId, { speed = 1, keepPieceAfter = false } = {}) {
  injectVfxStyles();
  const item = VANISH_CATALOG.find(v => v.id === vanishId) || VANISH_CATALOG[0];
  const baseDur = item.durationMs || 450;
  const actualDur = Math.round(baseDur / Math.max(0.15, speed));
  const cls = PIECE_CLASS_MAP[item.id] || 'v60-piece-void';

  // 清除殘留疊加層
  cellEl.querySelectorAll('.vfx60-layer').forEach(n => n.remove());

  const overlay = document.createElement('div');
  overlay.className = 'vfx60-layer';
  overlay.innerHTML = buildVanishOverlaySVG(item.id, actualDur);
  cellEl.appendChild(overlay);

  if (svgEl) {
    svgEl.style.setProperty('--vfx-dur', `${actualDur}ms`);
    svgEl.classList.remove(...Object.values(PIECE_CLASS_MAP));
    void svgEl.getBoundingClientRect();
    svgEl.classList.add(cls);
  }

  return new Promise((resolve) => {
    setTimeout(() => {
      overlay.remove();
      if (svgEl) {
        svgEl.classList.remove(cls);
        if (!keepPieceAfter) svgEl.innerHTML = '';
      }
      resolve();
    }, actualDur + 60);
  });
}

/* ==========================================================================
 * 四、 勝利連線渲染器（真實 DOM 中心像素鎖定，零偏移！）
 * ========================================================================== */
export function clearWinLine60(svgEl) {
  if (svgEl) svgEl.innerHTML = '';
}

/**
 * @param {SVGElement} svgEl 覆蓋於棋盤上方的 SVG 圖層
 * @param {HTMLElement} boardWrapperEl 與 svgEl 同範圍的基準容器
 * @param {number[]} cellIndices 勝利連線的格位索引陣列（例如 [5, 6, 7, 8]）
 * @param {number} winner 1 | 2 | 3
 * @param {string} lineId
 * @param {{ speed?: number }} opts
 */
export function renderWinLine60(svgEl, boardWrapperEl, cellIndices, winner, lineId, { speed = 1 } = {}) {
  injectVfxStyles();
  if (!svgEl || !boardWrapperEl || !Array.isArray(cellIndices) || cellIndices.length < 2) return;

  const box = boardWrapperEl.getBoundingClientRect();
  const w = Math.max(1, box.width);
  const h = Math.max(1, box.height);
  svgEl.setAttribute('viewBox', `0 0 ${w.toFixed(1)} ${h.toFixed(1)}`);

  // 直接讀取每顆勝利棋子格在畫面上的真實像素中心座標
  const pts = cellIndices.map((idx) => {
    const cellEl = boardWrapperEl.querySelector(`[data-cell="${idx}"]`);
    if (cellEl) {
      const r = cellEl.getBoundingClientRect();
      return {
        x: r.left - box.left + r.width / 2,
        y: r.top - box.top + r.height / 2
      };
    }
    const col = idx % 5;
    const row = Math.floor(idx / 5);
    return { x: (col + 0.5) * (w / 5), y: (row + 0.5) * (h / 5) };
  });

  const p0 = pts[0];
  const p1 = pts[pts.length - 1];
  const mx = (p0.x + p1.x) / 2;
  const my = (p0.y + p1.y) / 2;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;

  const colorVar = winner === 1 ? 'var(--p1-color)' : winner === 2 ? 'var(--p2-color)' : 'var(--p3-color)';
  const dur = `${Math.round(380 / Math.max(0.15, speed))}ms`;
  const uid = `l60_${++vfxUid}`;
  svgEl.style.setProperty('--line-dur', dur);

  // 21. 天雷斷界
  if (lineId === 'line_thunder_rift') {
    const buildBolt = (amp, segs, phase) => {
      const arr = [`${p0.x.toFixed(1)},${p0.y.toFixed(1)}`];
      for (let i = 1; i < segs; i++) {
        const t = i / segs;
        const off = ((i + phase) % 2 === 0 ? 1 : -1) * amp * (0.65 + (i % 3) * 0.25);
        arr.push(`${(p0.x + dx * t + nx * off).toFixed(1)},${(p0.y + dy * t + ny * off).toFixed(1)}`);
      }
      arr.push(`${p1.x.toFixed(1)},${p1.y.toFixed(1)}`);
      return arr.join(' ');
    };
    const mainBolt = buildBolt(11, 10, 0);
    const sideBolt = buildBolt(18, 8, 1);
    svgEl.innerHTML = `
      <polyline class="l60-draw" pathLength="100" points="${mainBolt}" fill="none" stroke="#38bdf8" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" opacity="0.35"/>
      <polyline class="l60-draw" pathLength="100" points="${sideBolt}" fill="none" stroke="#7dd3fc" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>
      <polyline class="l60-draw" pathLength="100" points="${mainBolt}" fill="none" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
      <circle class="l60-burst" cx="${p1.x}" cy="${p1.y}" r="22" fill="none" stroke="#38bdf8" stroke-width="4"/>
      <circle cx="${p0.x}" cy="${p0.y}" r="7" fill="#ffffff"/>
      <circle cx="${p1.x}" cy="${p1.y}" r="8" fill="#ffffff"/>
    `;
    return;
  }

  // 22. 終焉一閃
  if (lineId === 'line_final_flash') {
    const ext = 16;
    const sx = p0.x - (dx / len) * ext;
    const sy = p0.y - (dy / len) * ext;
    const ex = p1.x + (dx / len) * ext;
    const ey = p1.y + (dy / len) * ext;
    const blade = `${sx},${sy} ${mx + nx * 12},${my + ny * 12} ${ex},${ey} ${mx - nx * 12},${my - ny * 12}`;
    svgEl.innerHTML = `
      <polygon points="${blade}" fill="#ef4444" opacity="0.55" style="filter:drop-shadow(0 0 10px #ef4444);"/>
      <line class="l60-draw" pathLength="100" x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="#ff2a55" stroke-width="10" stroke-linecap="round" opacity="0.7"/>
      <line class="l60-draw" pathLength="100" x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round"/>
      <circle class="l60-burst" cx="${ex}" cy="${ey}" r="16" fill="none" stroke="#ffffff" stroke-width="2.5"/>
    `;
    return;
  }

  // 23. 神域裁決
  if (lineId === 'line_divine_verdict') {
    const circleAt = (p) => `
      <g class="l60-spin" style="transform-origin:${p.x}px ${p.y}px;">
        <circle cx="${p.x}" cy="${p.y}" r="18" fill="none" stroke="#fbbf24" stroke-width="2" stroke-dasharray="5 4"/>
        <circle cx="${p.x}" cy="${p.y}" r="12" fill="none" stroke="#fef08a" stroke-width="1.3"/>
      </g>
    `;
    svgEl.innerHTML = `
      <line class="l60-draw" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#fbbf24" stroke-width="22" stroke-linecap="round" opacity="0.28"/>
      <line class="l60-draw" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#fde047" stroke-width="8" stroke-linecap="round"/>
      <line class="l60-flow" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>
      ${circleAt(p0)}${circleAt(p1)}
    `;
    return;
  }

  // 24. 次元斷層
  if (lineId === 'line_dim_fault') {
    const topPts = [];
    const botPts = [];
    const segs = 9;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const wOff = Math.sin(t * Math.PI) * 11 + (i % 2 === 0 ? 3 : -2);
      const bx = p0.x + dx * t;
      const by = p0.y + dy * t;
      topPts.push(`${(bx + nx * wOff).toFixed(1)},${(by + ny * wOff).toFixed(1)}`);
      botPts.unshift(`${(bx - nx * wOff).toFixed(1)},${(by - ny * wOff).toFixed(1)}`);
    }
    const riftPoly = [...topPts, ...botPts].join(' ');
    svgEl.innerHTML = `
      <polygon points="${riftPoly}" fill="#05020a" stroke="#c084fc" stroke-width="3.5" stroke-linejoin="round" style="filter:drop-shadow(0 0 9px #a855f7);"/>
      <line class="l60-draw" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#f3e8ff" stroke-width="1.8" stroke-dasharray="6 6"/>
    `;
    return;
  }

  // 25. 零度貫星
  if (lineId === 'line_zero_pierce') {
    svgEl.innerHTML = `
      <line class="l60-draw" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#38bdf8" stroke-width="20" stroke-linecap="round" opacity="0.32"/>
      <line class="l60-draw" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#7dd3fc" stroke-width="9" stroke-linecap="round"/>
      <line class="l60-draw" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#ffffff" stroke-width="3.8" stroke-linecap="round"/>
      <circle class="l60-burst" cx="${p1.x}" cy="${p1.y}" r="24" fill="none" stroke="#bae6fd" stroke-width="3"/>
      <circle class="l60-burst" cx="${p1.x}" cy="${p1.y}" r="14" fill="none" stroke="#ffffff" stroke-width="2"/>
    `;
    return;
  }

  // 26. 星火墜落
  if (lineId === 'line_meteor_fall') {
    const sparks = pts.map((p, i) => `
      <circle cx="${p.x + nx * (i % 2 ? 9 : -9)}" cy="${p.y + ny * (i % 2 ? 9 : -9)}" r="3.5" fill="#fde047"/>
    `).join('');
    svgEl.innerHTML = `
      <defs>
        <linearGradient id="${uid}_m" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#ef4444" stop-opacity="0.3"/>
          <stop offset="65%" stop-color="#f97316"/>
          <stop offset="100%" stop-color="#fef08a"/>
        </linearGradient>
      </defs>
      <line class="l60-draw" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="url(#${uid}_m)" stroke-width="18" stroke-linecap="round" opacity="0.45"/>
      <line class="l60-draw" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="url(#${uid}_m)" stroke-width="7.5" stroke-linecap="round"/>
      ${sparks}
      <circle class="l60-burst" cx="${p1.x}" cy="${p1.y}" r="24" fill="none" stroke="#fb923c" stroke-width="4.5"/>
      <circle cx="${p1.x}" cy="${p1.y}" r="8" fill="#ffffff"/>
    `;
    return;
  }

  // 27. 時間禁區
  if (lineId === 'line_time_freeze') {
    const ticks = [];
    for (let i = 1; i < 12; i++) {
      const t = i / 12;
      const tx = p0.x + dx * t;
      const ty = p0.y + dy * t;
      const hTick = i % 3 === 0 ? 10 : 5;
      ticks.push(`<line x1="${tx - nx * hTick}" y1="${ty - ny * hTick}" x2="${tx + nx * hTick}" y2="${ty + ny * hTick}" stroke="#e2e8f0" stroke-width="1.6" opacity="0.8"/>`);
    }
    svgEl.innerHTML = `
      <line class="l60-draw" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#cbd5e1" stroke-width="4" stroke-linecap="round"/>
      ${ticks.join('')}
      <g opacity="0.9">
        <circle cx="${mx}" cy="${my}" r="22" fill="rgba(15,23,42,0.55)" stroke="#f8fafc" stroke-width="2.2"/>
        <circle cx="${mx}" cy="${my}" r="16" fill="none" stroke="#94a3b8" stroke-width="1.2" stroke-dasharray="2 4"/>
        <line x1="${mx}" y1="${my}" x2="${mx}" y2="${my - 12}" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>
        <line x1="${mx}" y1="${my}" x2="${mx + 9}" y2="${my + 4}" stroke="#38bdf8" stroke-width="2" stroke-linecap="round"/>
      </g>
    `;
    return;
  }

  // 28. 翠獄封神
  if (lineId === 'line_jade_vine') {
    const wave1 = [];
    const wave2 = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const off = Math.sin(t * Math.PI * 4) * 9;
      wave1.push(`${(p0.x + dx * t + nx * off).toFixed(1)},${(p0.y + dy * t + ny * off).toFixed(1)}`);
      wave2.push(`${(p0.x + dx * t - nx * off).toFixed(1)},${(p0.y + dy * t - ny * off).toFixed(1)}`);
    }
    const flowers = pts.map(p => `
      <g>
        <circle cx="${p.x}" cy="${p.y}" r="11" fill="none" stroke="#34d399" stroke-width="2" stroke-dasharray="4 3"/>
        <circle cx="${p.x}" cy="${p.y}" r="4.5" fill="#a7f3d0"/>
      </g>
    `).join('');
    svgEl.innerHTML = `
      <polyline class="l60-draw" pathLength="100" points="${wave1.join(' ')}" fill="none" stroke="#10b981" stroke-width="5" stroke-linecap="round"/>
      <polyline class="l60-draw" pathLength="100" points="${wave2.join(' ')}" fill="none" stroke="#6ee7b7" stroke-width="3" stroke-linecap="round" opacity="0.85"/>
      ${flowers}
    `;
    return;
  }

  // 29. 深淵降臨
  if (lineId === 'line_abyss_descent') {
    const sigils = pts.map(p => `
      <polygon points="${p.x},${p.y - 13} ${p.x + 13},${p.y} ${p.x},${p.y + 13} ${p.x - 13},${p.y}"
        fill="rgba(127,29,29,0.45)" stroke="#ef4444" stroke-width="2"/>
    `).join('');
    svgEl.innerHTML = `
      <g class="l60-spin" style="transform-origin:${mx}px ${my}px;">
        <circle cx="${mx}" cy="${my}" r="26" fill="rgba(69,10,10,0.4)" stroke="#dc2626" stroke-width="2.2" stroke-dasharray="7 5"/>
      </g>
      <line class="l60-draw" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#991b1b" stroke-width="18" stroke-linecap="round" opacity="0.55"/>
      <line class="l60-draw" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#180507" stroke-width="8" stroke-linecap="round"/>
      <line class="l60-flow" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#f87171" stroke-width="3.5" stroke-linecap="round"/>
      ${sigils}
    `;
    return;
  }

  // 30. 七曜終章（預設彩虹稜鏡）
  svgEl.innerHTML = `
    <defs>
      <linearGradient id="${uid}_r" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" gradientUnits="userSpaceOnUse">
        <stop offset="0%"   stop-color="#ef4444"/>
        <stop offset="20%"  stop-color="#f97316"/>
        <stop offset="40%"  stop-color="#facc15"/>
        <stop offset="60%"  stop-color="#22c55e"/>
        <stop offset="80%"  stop-color="#38bdf8"/>
        <stop offset="100%" stop-color="#c084fc"/>
      </linearGradient>
    </defs>
    <line class="l60-draw" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="url(#${uid}_r)" stroke-width="20" stroke-linecap="round" opacity="0.34"/>
    <line class="l60-draw" pathLength="100" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="url(#${uid}_r)" stroke-width="9" stroke-linecap="round"/>
    <line class="l60-flow" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>
    <circle class="l60-burst" cx="${p1.x}" cy="${p1.y}" r="22" fill="none" stroke="url(#${uid}_r)" stroke-width="4"/>
  `;
}
