/**
 * 全 60 款預覽沙盒 — 第 2 批：10 款棋子形態 (js/catalog_pieces.js)
 * 收錄：10 款棋子 × 3 陣營 (X / O / △) ＝ 30 顆獨立 60x60 SVG 向量造型與待機動畫
 */

export const PIECE_CATALOG = [
  { id: 'piece_void_core',       slot: 'piece', rarity: 'epic',   price: 500, name: '虛空星核', desc: '將星辰的核心化為棋子，讓每一次落子都成為宇宙的宣告。' },
  { id: 'piece_unit_zero',       slot: 'piece', rarity: 'rare',   price: 300, name: '零號機甲', desc: '當機械意志甦醒，連棋盤也將成為它的戰場。' },
  { id: 'piece_forbidden_rune',  slot: 'piece', rarity: 'epic',   price: 500, name: '禁忌符文', desc: '每一道刻痕都是古老契約，每一枚棋子都是禁忌的證明。' },
  { id: 'piece_black_eclipse',   slot: 'piece', rarity: 'epic',   price: 500, name: '黑蝕日冕', desc: '日蝕降臨之時，光明與黑暗都將臣服於你的棋局。' },
  { id: 'piece_quantum_lattice', slot: 'piece', rarity: 'rare',   price: 300, name: '量子晶格', desc: '將不可觀測的量子結構，凝結成棋盤上的勝負符號。' },
  { id: 'piece_data_tyrant',     slot: 'piece', rarity: 'rare',   price: 300, name: '數據暴君', desc: '世界只是數據，而你是唯一能改寫規則的人。' },
  { id: 'piece_crimson_crown',   slot: 'piece', rarity: 'epic',   price: 500, name: '血色王權', desc: '王座從不等待勝者，王權只屬於最後站立的人。' },
  { id: 'piece_starfall_verdict',slot: 'piece', rarity: 'rare',   price: 300, name: '星隕裁決', desc: '以星辰為筆，以棋盤為宇宙，寫下最後的裁決。' },
  { id: 'piece_shura_blade',     slot: 'piece', rarity: 'epic',   price: 500, name: '修羅刀陣', desc: '刀鋒所指之處，便是這場棋局的終點。' },
  { id: 'piece_absolute_zero',   slot: 'piece', rarity: 'common', price: 150, name: '絕對零域', desc: '捨棄一切多餘的色彩，只留下最純粹的勝負意志。' }
];

let pieceStylesInjected = false;
let svgUidSeq = 0;

export function injectPieceStyles() {
  if (pieceStylesInjected || typeof document === 'undefined') return;
  pieceStylesInjected = true;
  if (document.getElementById('catalog-piece-styles')) return;

  const style = document.createElement('style');
  style.id = 'catalog-piece-styles';
  style.textContent = `
    .p60-spin {
      transform-origin: 30px 30px;
      animation: p60Spin 12s linear infinite;
    }
    .p60-spin-tri {
      transform-origin: 30px 34.5px;
      animation: p60Spin 10s linear infinite;
    }
    .p60-spin-rev {
      transform-origin: 30px 30px;
      animation: p60Spin 14s linear infinite reverse;
    }
    @keyframes p60Spin {
      from { transform: rotate(0deg); }
      to   { transform: rotate(360deg); }
    }

    .p60-pulse {
      transform-origin: 30px 30px;
      animation: p60Pulse 2.4s ease-in-out infinite;
    }
    .p60-pulse-tri {
      transform-origin: 30px 34.5px;
      animation: p60Pulse 2.4s ease-in-out infinite;
    }
    @keyframes p60Pulse {
      0%, 100% { opacity: 0.72; transform: scale(0.94); }
      50%      { opacity: 1;    transform: scale(1.1); }
    }

    .p60-blink {
      animation: p60Blink 1.8s ease-in-out infinite;
    }
    @keyframes p60Blink {
      0%, 100% { opacity: 0.45; }
      50%      { opacity: 1; }
    }

    .p60-rune-flow {
      stroke-dasharray: 7 4;
      animation: p60RuneFlow 2.6s linear infinite;
    }
    @keyframes p60RuneFlow {
      to { stroke-dashoffset: -22; }
    }

    .p60-glitch {
      animation: p60Glitch 3.2s steps(1, end) infinite;
    }
    @keyframes p60Glitch {
      0%, 88%, 100% { transform: translate(0, 0); }
      90%           { transform: translate(1.8px, -0.8px); }
      93%           { transform: translate(-1.8px, 0.8px); }
      96%           { transform: translate(0.8px, 0); }
    }

    .p60-sheen {
      animation: p60Sheen 3.4s ease-in-out infinite;
    }
    @keyframes p60Sheen {
      0%, 60%, 100% { opacity: 0.25; }
      75%           { opacity: 0.95; }
    }

    @media (prefers-reduced-motion: reduce) {
      .p60-spin, .p60-spin-tri, .p60-spin-rev,
      .p60-pulse, .p60-pulse-tri, .p60-blink,
      .p60-rune-flow, .p60-glitch, .p60-sheen {
        animation: none !important;
      }
    }
  `;
  document.head.appendChild(style);
}

/**
 * 渲染指定棋子形態的 60x60 SVG 內部向量碼
 * @param {string} pieceId
 * @param {number} seatIdx 0=X, 1=O, 2=△
 */
export function renderPiece60SVG(pieceId, seatIdx = 0) {
  injectPieceStyles();
  const seat = ((Number(seatIdx) || 0) % 3 + 3) % 3;
  const uid = `p60_${++svgUidSeq}`;

  /* ==================== 01. 虛空星核 ==================== */
  if (pieceId === 'piece_void_core') {
    if (seat === 0) {
      return `
        <defs>
          <radialGradient id="${uid}_g" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#ffffff"/>
            <stop offset="55%" stop-color="currentColor"/>
            <stop offset="100%" stop-color="currentColor" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <path d="M13 13 L47 47 M47 13 L13 47" stroke="currentColor" stroke-width="9.5" stroke-linecap="round" opacity="0.22"/>
        <polygon points="11,15 15,11 49,45 45,49" fill="currentColor" opacity="0.9"/>
        <polygon points="45,11 49,15 15,49 11,45" fill="currentColor" opacity="0.9"/>
        <path d="M14 14 L46 46 M46 14 L14 46" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" opacity="0.85"/>
        <g class="p60-pulse">
          <circle cx="30" cy="30" r="9" fill="url(#${uid}_g)"/>
          <polygon points="30,22 33,27 38,30 33,33 30,38 27,33 22,30 27,27" fill="#ffffff"/>
        </g>
      `;
    }
    if (seat === 1) {
      return `
        <circle cx="30" cy="30" r="18.5" fill="none" stroke="currentColor" stroke-width="4.5" opacity="0.9"/>
        <circle cx="30" cy="30" r="12.5" fill="none" stroke="currentColor" stroke-width="1.8" opacity="0.5"/>
        <g class="p60-spin">
          <circle cx="30" cy="11.5" r="2.6" fill="#ffffff"/>
          <circle cx="48.5" cy="30" r="2" fill="currentColor"/>
          <circle cx="30" cy="48.5" r="2.6" fill="#ffffff"/>
          <circle cx="11.5" cy="30" r="2" fill="currentColor"/>
        </g>
        <g class="p60-pulse">
          <circle cx="30" cy="30" r="4.5" fill="#ffffff"/>
          <circle cx="30" cy="30" r="7.5" fill="currentColor" opacity="0.35"/>
        </g>
      `;
    }
    return `
      <polygon points="30,8 52,47 8,47" fill="none" stroke="currentColor" stroke-width="7" stroke-linejoin="round" opacity="0.22"/>
      <polygon points="30,9 51,47 9,47" fill="none" stroke="currentColor" stroke-width="4.2" stroke-linejoin="round"/>
      <polygon points="30,15 46,43.5 14,43.5" fill="none" stroke="#ffffff" stroke-width="1.2" opacity="0.6" stroke-linejoin="round"/>
      <circle cx="30" cy="9" r="2.6" fill="#ffffff"/>
      <circle cx="51" cy="47" r="2.6" fill="#ffffff"/>
      <circle cx="9" cy="47" r="2.6" fill="#ffffff"/>
      <g class="p60-pulse-tri">
        <polygon points="30,28.5 32,32.5 36,34.5 32,36.5 30,40.5 28,36.5 24,34.5 28,32.5" fill="#ffffff"/>
      </g>
    `;
  }

  /* ==================== 02. 零號機甲 ==================== */
  if (pieceId === 'piece_unit_zero') {
    if (seat === 0) {
      return `
        <path d="M12 17 L17 12 L27 22 L22 27 Z M43 12 L48 17 L38 27 L33 22 Z M12 43 L22 33 L27 38 L17 48 Z M33 38 L38 33 L48 43 L43 48 Z"
          fill="currentColor" stroke="rgba(255,255,255,0.35)" stroke-width="1"/>
        <rect x="23" y="23" width="14" height="14" rx="2" fill="#0f172a" stroke="currentColor" stroke-width="2.2"/>
        <rect class="p60-blink" x="27" y="27" width="6" height="6" rx="1" fill="#ff3b5c"/>
        <path d="M30 8 V13 M30 47 V52 M8 30 H13 M47 30 H52" stroke="currentColor" stroke-width="2"/>
      `;
    }
    if (seat === 1) {
      return `
        <circle cx="30" cy="30" r="17.5" fill="none" stroke="currentColor" stroke-width="6.5" stroke-dasharray="22 5.5" stroke-dashoffset="2.7"/>
        <circle cx="30" cy="30" r="11" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="1.5"/>
        <path d="M30 9 V17 M30 43 V51 M9 30 H17 M43 30 H51" stroke="#0c1018" stroke-width="2.6"/>
        <circle class="p60-blink" cx="30" cy="30" r="4" fill="#ff3b5c"/>
      `;
    }
    return `
      <polygon points="30,9 51,47 9,47" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linejoin="miter"/>
      <path d="M22 47 L26 40 H34 L38 47" fill="none" stroke="rgba(255,255,255,0.5)" stroke-width="1.5"/>
      <polygon points="30,17 42,41 18,41" fill="none" stroke="currentColor" stroke-width="1.6" opacity="0.65"/>
      <circle class="p60-blink" cx="30" cy="14" r="2.6" fill="#ff3b5c"/>
      <rect x="27.5" y="32" width="5" height="5" fill="currentColor" opacity="0.85"/>
    `;
  }

  /* ==================== 03. 禁忌符文 ==================== */
  if (pieceId === 'piece_forbidden_rune') {
    if (seat === 0) {
      return `
        <path d="M13 13 L47 47 M47 13 L13 47" stroke="currentColor" stroke-width="7.5" stroke-linecap="butt" opacity="0.28"/>
        <path d="M14 14 L46 46 M46 14 L14 46" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
        <path class="p60-rune-flow" d="M14 14 L46 46 M46 14 L14 46" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/>
        <polygon points="30,18 42,30 30,42 18,30" fill="none" stroke="currentColor" stroke-width="1.8"/>
        <circle cx="30" cy="30" r="3" fill="#ffffff"/>
      `;
    }
    if (seat === 1) {
      return `
        <circle cx="30" cy="30" r="18" fill="none" stroke="currentColor" stroke-width="2" opacity="0.45"/>
        <circle class="p60-rune-flow" cx="30" cy="30" r="15.5" fill="none" stroke="currentColor" stroke-width="5.2"/>
        <circle cx="30" cy="30" r="10.5" fill="none" stroke="#ffffff" stroke-width="1.2" stroke-dasharray="3 4" opacity="0.75"/>
        <g class="p60-spin-rev">
          <path d="M30 22 L34 30 L30 38 L26 30 Z" fill="none" stroke="currentColor" stroke-width="1.6"/>
        </g>
      `;
    }
    return `
      <polygon points="30,9 51,47 9,47" fill="none" stroke="currentColor" stroke-width="5.2" stroke-linejoin="round" opacity="0.35"/>
      <polygon class="p60-rune-flow" points="30,9 51,47 9,47" fill="none" stroke="currentColor" stroke-width="4.2" stroke-linejoin="round"/>
      <circle cx="30" cy="34.5" r="7.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="4 3"/>
      <polygon points="30,29 34.5,37 25.5,37" fill="#ffffff" opacity="0.9"/>
    `;
  }

  /* ==================== 04. 黑蝕日冕 ==================== */
  if (pieceId === 'piece_black_eclipse') {
    if (seat === 0) {
      return `
        <g class="p60-spin">
          <path d="M30 8 L32 14 L28 14 Z M30 52 L32 46 L28 46 Z M8 30 L14 28 L14 32 Z M52 30 L46 28 L46 32 Z" fill="#fbbf24" opacity="0.9"/>
        </g>
        <path d="M13 13 L47 47 M47 13 L13 47" stroke="#fbbf24" stroke-width="8.5" stroke-linecap="round" opacity="0.35"/>
        <path d="M14 14 L46 46 M46 14 L14 46" stroke="currentColor" stroke-width="6.2" stroke-linecap="round"/>
        <path d="M15 15 L45 45 M45 15 L15 45" stroke="#090b10" stroke-width="2.6" stroke-linecap="round"/>
        <circle cx="30" cy="30" r="8.5" fill="#090b10" stroke="#fbbf24" stroke-width="2.2"/>
        <circle class="p60-pulse" cx="30" cy="30" r="3.2" fill="#fbbf24"/>
      `;
    }
    if (seat === 1) {
      return `
        <g class="p60-spin">
          <circle cx="30" cy="30" r="19" fill="none" stroke="#fbbf24" stroke-width="2.4" stroke-dasharray="6 4"/>
        </g>
        <circle cx="30" cy="30" r="16" fill="none" stroke="currentColor" stroke-width="5.5"/>
        <circle cx="30" cy="30" r="11" fill="#090b10" stroke="#fbbf24" stroke-width="2"/>
        <circle class="p60-pulse" cx="30" cy="30" r="4" fill="currentColor"/>
      `;
    }
    return `
      <polygon points="30,6 32.5,12 27.5,12" fill="#fbbf24"/>
      <polygon points="54,49 48,47 50.5,43" fill="#fbbf24"/>
      <polygon points="6,49 12,47 9.5,43" fill="#fbbf24"/>
      <polygon points="30,10 50,46 10,46" fill="#090b10" stroke="currentColor" stroke-width="5" stroke-linejoin="round"/>
      <polygon points="30,16 44.5,42.5 15.5,42.5" fill="none" stroke="#fbbf24" stroke-width="1.6" stroke-linejoin="round"/>
      <g class="p60-pulse-tri">
        <circle cx="30" cy="34.5" r="5" fill="#090b10" stroke="#fbbf24" stroke-width="2"/>
        <circle cx="30" cy="34.5" r="2" fill="#fbbf24"/>
      </g>
    `;
  }

    /* ==================== 05. 量子晶格 ==================== */
  if (pieceId === 'piece_quantum_lattice') {
    if (seat === 0) {
      return `
        <polygon points="30,11 49,30 30,49 11,30" fill="none" stroke="currentColor" stroke-width="1.1" stroke-dasharray="2.5 2.5" opacity="0.45"/>
        <polygon points="13.5,13.5 32.5,27.5 46.5,46.5 27.5,32.5" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>
        <polygon points="46.5,13.5 32.5,32.5 13.5,46.5 27.5,27.5" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>
        <path d="M16 16 L44 44 M44 16 L16 44" stroke="#ffffff" stroke-width="1" opacity="0.55"/>
        <circle cx="13.5" cy="13.5" r="2.1" fill="#ffffff" stroke="currentColor" stroke-width="1.3"/>
        <circle cx="46.5" cy="13.5" r="2.1" fill="#ffffff" stroke="currentColor" stroke-width="1.3"/>
        <circle cx="13.5" cy="46.5" r="2.1" fill="#ffffff" stroke="currentColor" stroke-width="1.3"/>
        <circle cx="46.5" cy="46.5" r="2.1" fill="#ffffff" stroke="currentColor" stroke-width="1.3"/>
        <circle class="p60-blink" cx="30" cy="30" r="2.8" fill="#ffffff" stroke="currentColor" stroke-width="1.4"/>
      `;
    }
    if (seat === 1) {
      return `
        <circle cx="30" cy="30" r="19.5" fill="none" stroke="currentColor" stroke-width="1.1" stroke-dasharray="2.5 2.5" opacity="0.45"/>
        <path fill-rule="evenodd" d="M30 13 L42 18 L47 30 L42 42 L30 47 L18 42 L13 30 L18 18 Z M30 18.8 L22.1 22.1 L18.8 30 L22.1 37.9 L30 41.2 L37.9 37.9 L41.2 30 L37.9 22.1 Z"
          fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="M42 18 L37.9 22.1 M42 42 L37.9 37.9 M18 42 L22.1 37.9 M18 18 L22.1 22.1" stroke="#ffffff" stroke-width="1.1" opacity="0.6"/>
        <circle cx="30" cy="13" r="2.1" fill="#ffffff" stroke="currentColor" stroke-width="1.3"/>
        <circle cx="47" cy="30" r="2.1" fill="#ffffff" stroke="currentColor" stroke-width="1.3"/>
        <circle cx="30" cy="47" r="2.1" fill="#ffffff" stroke="currentColor" stroke-width="1.3"/>
        <circle cx="13" cy="30" r="2.1" fill="#ffffff" stroke="currentColor" stroke-width="1.3"/>
        <circle class="p60-blink" cx="30" cy="30" r="2.2" fill="#ffffff" opacity="0.85"/>
      `;
    }
    return `
      <polygon points="30,7.5 52.5,47.5 7.5,47.5" fill="none" stroke="currentColor" stroke-width="1.1" stroke-dasharray="2.5 2.5" opacity="0.45"/>
      <path fill-rule="evenodd" d="M30 10.5 L50 45.5 L10 45.5 Z M30 19.5 L17.8 41 L42.2 41 Z"
        fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M30 10.5 L30 19.5 M50 45.5 L42.2 41 M10 45.5 L17.8 41" stroke="#ffffff" stroke-width="1.1" opacity="0.65"/>
      <polygon points="30,41 23.9,30.2 36.1,30.2" fill="none" stroke="currentColor" stroke-width="1.1" opacity="0.65"/>
      <circle cx="30" cy="10.5" r="2.1" fill="#ffffff" stroke="currentColor" stroke-width="1.3"/>
      <circle cx="50" cy="45.5" r="2.1" fill="#ffffff" stroke="currentColor" stroke-width="1.3"/>
      <circle cx="10" cy="45.5" r="2.1" fill="#ffffff" stroke="currentColor" stroke-width="1.3"/>
      <circle class="p60-blink" cx="30" cy="34.5" r="2.2" fill="#ffffff" opacity="0.9"/>
    `;
  }


  /* ==================== 06. 數據暴君 ==================== */
  if (pieceId === 'piece_data_tyrant') {
    if (seat === 0) {
      return `
        <g fill="currentColor">
          <rect x="12" y="12" width="7" height="7"/>
          <rect x="19" y="19" width="7" height="7"/>
          <rect x="26.5" y="26.5" width="7" height="7" fill="#ffffff"/>
          <rect x="34" y="34" width="7" height="7"/>
          <rect x="41" y="41" width="7" height="7"/>
          <rect x="41" y="12" width="7" height="7"/>
          <rect x="34" y="19" width="7" height="7"/>
          <rect x="19" y="34" width="7" height="7"/>
          <rect x="12" y="41" width="7" height="7"/>
        </g>
        <g class="p60-glitch" fill="#ffffff" opacity="0.7">
          <rect x="41" y="12" width="7" height="2.5"/>
          <rect x="12" y="41" width="7" height="2.5"/>
        </g>
      `;
    }
    if (seat === 1) {
      return `
        <g fill="currentColor">
          <rect x="23" y="10" width="14" height="5.5"/>
          <rect x="23" y="44.5" width="14" height="5.5"/>
          <rect x="10" y="23" width="5.5" height="14"/>
          <rect x="44.5" y="23" width="5.5" height="14"/>
          <rect x="15" y="15" width="6.5" height="6.5"/>
          <rect x="38.5" y="15" width="6.5" height="6.5"/>
          <rect x="15" y="38.5" width="6.5" height="6.5"/>
          <rect x="38.5" y="38.5" width="6.5" height="6.5"/>
        </g>
        <rect class="p60-glitch" x="26" y="26" width="8" height="8" fill="none" stroke="#ffffff" stroke-width="2"/>
      `;
    }
    return `
      <g fill="currentColor">
        <rect x="27" y="9" width="6" height="6"/>
        <rect x="22" y="16" width="6" height="6"/>
        <rect x="32" y="16" width="6" height="6"/>
        <rect x="17" y="24" width="6" height="6"/>
        <rect x="37" y="24" width="6" height="6"/>
        <rect x="12" y="32" width="6" height="6"/>
        <rect x="42" y="32" width="6" height="6"/>
        <rect x="9" y="41" width="42" height="5.5"/>
      </g>
      <rect class="p60-glitch" x="27.5" y="32" width="5" height="5" fill="#ffffff"/>
    `;
  }

  /* ==================== 07. 血色王權 ==================== */
  if (pieceId === 'piece_crimson_crown') {
    if (seat === 0) {
      return `
        <polygon points="11,11 19,14 49,44 46,49 44,49 14,19" fill="currentColor"/>
        <polygon points="49,11 46,19 16,49 11,46 11,44 41,14" fill="currentColor"/>
        <path d="M13 13 L47 47 M47 13 L13 47" stroke="rgba(255,255,255,0.5)" stroke-width="1.3"/>
        <polygon class="p60-pulse" points="30,23 36,30 30,37 24,30" fill="#ff2a55" stroke="#ffffff" stroke-width="1.3"/>
      `;
    }
    if (seat === 1) {
      return `
        <circle cx="30" cy="30" r="15.5" fill="none" stroke="currentColor" stroke-width="5.5"/>
        <path d="M30 8 L32.5 14 L27.5 14 Z M30 52 L32.5 46 L27.5 46 Z M8 30 L14 27.5 L14 32.5 Z M52 30 L46 27.5 L46 32.5 Z" fill="currentColor"/>
        <circle class="p60-blink" cx="30" cy="14.5" r="2.2" fill="#ffffff"/>
        <circle class="p60-blink" cx="30" cy="45.5" r="2.2" fill="#ffffff"/>
        <circle cx="30" cy="30" r="5" fill="none" stroke="#ff2a55" stroke-width="2"/>
      `;
    }
    return `
      <polygon points="30,10 51,46 9,46" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="round"/>
      <polygon points="21,41 24,30 30,36 36,30 39,41" fill="currentColor" opacity="0.9"/>
      <circle class="p60-blink" cx="30" cy="10" r="3" fill="#ff2a55" stroke="#ffffff" stroke-width="1"/>
      <circle class="p60-blink" cx="9" cy="46" r="2.5" fill="#ff2a55"/>
      <circle class="p60-blink" cx="51" cy="46" r="2.5" fill="#ff2a55"/>
    `;
  }

  /* ==================== 08. 星隕裁決 ==================== */
  if (pieceId === 'piece_starfall_verdict') {
    if (seat === 0) {
      return `
        <path d="M13 13 L47 47 M47 13 L13 47" stroke="currentColor" stroke-width="3.6" stroke-linecap="round"/>
        <path d="M13 13 L47 47 M47 13 L13 47" stroke="#ffffff" stroke-width="1.2" stroke-dasharray="4 5" opacity="0.8"/>
        <circle class="p60-blink" cx="15" cy="15" r="3.2" fill="#ffffff"/>
        <circle class="p60-blink" cx="45" cy="15" r="2.6" fill="currentColor"/>
        <circle class="p60-blink" cx="15" cy="45" r="2.6" fill="currentColor"/>
        <circle class="p60-blink" cx="45" cy="45" r="3.2" fill="#ffffff"/>
        <polygon points="30,24 32,28 36,30 32,32 30,36 28,32 24,30 28,28" fill="#ffffff"/>
      `;
    }
    if (seat === 1) {
      return `
        <polygon points="30,11 46,21 46,39 30,49 14,39 14,21" fill="none" stroke="currentColor" stroke-width="2.6"/>
        <circle cx="30" cy="30" r="18" fill="none" stroke="currentColor" stroke-width="1.2" stroke-dasharray="3 4" opacity="0.6"/>
        <g fill="#ffffff">
          <circle cx="30" cy="11" r="2.8"/>
          <circle cx="46" cy="21" r="2.2"/>
          <circle cx="46" cy="39" r="2.8"/>
          <circle cx="30" cy="49" r="2.2"/>
          <circle cx="14" cy="39" r="2.8"/>
          <circle cx="14" cy="21" r="2.2"/>
        </g>
      `;
    }
    return `
      <polygon points="30,10 50,46 10,46" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linejoin="round"/>
      <line x1="30" y1="10" x2="30" y2="34.5" stroke="currentColor" stroke-width="1.4" opacity="0.6"/>
      <line x1="50" y1="46" x2="30" y2="34.5" stroke="currentColor" stroke-width="1.4" opacity="0.6"/>
      <line x1="10" y1="46" x2="30" y2="34.5" stroke="currentColor" stroke-width="1.4" opacity="0.6"/>
      <circle class="p60-blink" cx="30" cy="10" r="3.4" fill="#ffffff"/>
      <circle class="p60-blink" cx="50" cy="46" r="3.4" fill="#ffffff"/>
      <circle class="p60-blink" cx="10" cy="46" r="3.4" fill="#ffffff"/>
      <circle cx="30" cy="34.5" r="2.6" fill="currentColor"/>
    `;
  }

  /* ==================== 09. 修羅刀陣 ==================== */
  if (pieceId === 'piece_shura_blade') {
    if (seat === 0) {
      return `
        <path d="M11 11 L43 39 L40 43 L11 15 Z" fill="currentColor"/>
        <path d="M49 11 L17 39 L20 43 L49 15 Z" fill="currentColor"/>
        <path d="M40 40 L48 48 M20 40 L12 48" stroke="#ef4444" stroke-width="4.2" stroke-linecap="round"/>
        <path d="M36 44 L44 36 M16 36 L24 44" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>
        <path class="p60-sheen" d="M12 12 L40 37 M48 12 L20 37" stroke="#ffffff" stroke-width="1.5"/>
      `;
    }
    if (seat === 1) {
      return `
        <g class="p60-spin">
          <path d="M30 10 A20 20 0 0 1 48 24 L42 26 A14 14 0 0 0 30 16 Z" fill="currentColor"/>
          <path d="M48 36 A20 20 0 0 1 30 50 L30 44 A14 14 0 0 0 42 34 Z" fill="currentColor"/>
          <path d="M12 36 A20 20 0 0 1 12 24 L18 26 A14 14 0 0 0 18 34 Z" fill="currentColor"/>
        </g>
        <circle cx="30" cy="30" r="12" fill="none" stroke="rgba(255,255,255,0.55)" stroke-width="1.8"/>
        <rect x="28" y="25" width="4" height="10" rx="1" fill="#ef4444"/>
      `;
    }
    return `
      <polygon points="30,8 48,38 43,40 30,17" fill="currentColor"/>
      <polygon points="51,47 16,47 18,42 44,42" fill="currentColor"/>
      <polygon points="9,47 26,16 30,19 16,44" fill="currentColor"/>
      <path class="p60-sheen" d="M30 10 L46 37 M49 45 L18 45 M11 45 L27 18" stroke="#ffffff" stroke-width="1.3"/>
      <circle cx="30" cy="34.5" r="3" fill="#ef4444"/>
    `;
  }

  /* ==================== 10. 絕對零域 ==================== */
  if (seat === 0) {
    return `
      <path d="M13 13 L47 47 M47 13 L13 47" stroke="currentColor" stroke-width="5.5" stroke-linecap="butt"/>
      <polygon class="p60-sheen" points="30,23 37,30 30,37 23,30" fill="#ffffff"/>
    `;
  }
  if (seat === 1) {
    return `
      <circle cx="30" cy="30" r="17.5" fill="none" stroke="currentColor" stroke-width="5"/>
      <circle class="p60-sheen" cx="30" cy="30" r="11" fill="none" stroke="#ffffff" stroke-width="1.8"/>
    `;
  }
  return `
    <polygon points="30,10 50,46 10,46" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="miter"/>
    <path class="p60-sheen" d="M25 18 L30 10 L35 18" fill="none" stroke="#ffffff" stroke-width="2.2"/>
  `;
}
