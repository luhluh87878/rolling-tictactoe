/**
 * 部件一：中央參數註冊表 (js/config.js)
 * 版本：v3.8.0（Lv1~Lv6 六級難度、11 半手確定性節點預算、大師同級覆盤深度與勝率校準區間）
 */

export function deepFreeze(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val !== null && typeof val === 'object' && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }
  return obj;
}

const RAW_CONFIG = {
  APP: {
    version: '3.8.0',
    boardSize: 5,
    cellCount: 25,
    historyLimit: 30,
    settledMatchesLimit: 100,
    timezoneOffsetHours: 8
  },
  FIREBASE: {
    apiKey: 'AIzaSyDZ6uGhzuCd_CW7WPd1B26PGiPEs667wa4',
    authDomain: 'rolling-tictactoe.firebaseapp.com',
    databaseURL: 'https://rolling-tictactoe-default-rtdb.asia-southeast1.firebasedatabase.app',
    projectId: 'rolling-tictactoe',
    storageBucket: 'rolling-tictactoe.firebasestorage.app',
    messagingSenderId: '947551071754',
    appId: '1:947551071754:web:5ac8eb77f63589b187f9f3'
  },
  HISTORY_TOKENS: {
    moveCharStart: 97,
    timeoutElimChars: ['0', '1', '2'],
    resignElimChars: ['3', '4', '5']
  },
  MODES: {
    classic_1v1: {
      id: 'classic_1v1',
      label: '雙人對戰 (連4勝)',
      boardSize: 5,
      winLength: 4,
      maxPieces: 4,
      players: 2,
      forbidExpiredSquare: true,
      winEndsGame: true,
      timeoutPolicy: 'forfeit',
      drawMoveLimit: 120,
      drawRepetition: 3,
      drawOfferAfter: 16,
      clockKey: 'clock_1v1',
      ratingKey: 'r_1v1',
      ratingModel: 'elo_2p'
    },
    ffa_3p: {
      id: 'ffa_3p',
      label: '三人混戰 (連3勝)',
      boardSize: 5,
      winLength: 3,
      maxPieces: 3,
      players: 3,
      forbidExpiredSquare: true,
      winEndsGame: true,
      timeoutPolicy: 'eliminate_clear',
      drawMoveLimit: 90,
      drawRepetition: 0,
      drawOfferAfter: 0,
      clockKey: 'clock_3p',
      ratingKey: 'r_3p',
      ratingModel: 'softmax_3p'
    }
  },
  CLOCKS: {
    clock_1v1: {
      initialMs: 30_000,
      incrementMs: 2_000,
      capMs: 30_000,
      warningMs: 10_000,
      abortMs: 20_000,
      timeoutGraceMs: 500
    },
    clock_3p: {
      initialMs: 20_000,
      incrementMs: 1_000,
      capMs: 20_000,
      warningMs: 5_000,
      abortMs: 15_000,
      timeoutGraceMs: 500
    }
  },
  RATING: {
    initialScore: 1000,
    floorScore: 100,
    placementGames: 5,
    winStreakMin: 3,
    winStreakBonus: 5,
    winStreakMaxScore: 1400,
    models: {
      elo_2p: {
        scale: 400,
        kFactors: { placement: 40, normal: 24, high: 16 },
        highScoreThreshold: 1800
      },
      softmax_3p: {
        scale: 400,
        kFactors: { placement: 48, normal: 30, high: 20 },
        highScoreThreshold: 1800
      }
    },
    tiers: [
      { id: 'bronze', name: '青銅', minScore: 0, colorVar: '--tier-bronze', shieldGames: 0, milestoneCoins: 0 },
      { id: 'silver', name: '白銀', minScore: 1000, colorVar: '--tier-silver', shieldGames: 2, milestoneCoins: 100 },
      { id: 'gold', name: '黃金', minScore: 1200, colorVar: '--tier-gold', shieldGames: 2, milestoneCoins: 200 },
      { id: 'platinum', name: '鉑金', minScore: 1400, colorVar: '--tier-platinum', shieldGames: 2, milestoneCoins: 350 },
      { id: 'diamond', name: '鑽石', minScore: 1600, colorVar: '--tier-diamond', shieldGames: 3, milestoneCoins: 500 },
      { id: 'master', name: '大師', minScore: 1850, colorVar: '--tier-master', shieldGames: 3, milestoneCoins: 800 },
      { id: 'grandmaster', name: '宗師', minScore: 2100, colorVar: '--tier-grandmaster', shieldGames: 0, milestoneCoins: 1200 }
    ]
  },
  MATCHMAKING: {
    initialRange: 100,
    expandStep: 50,
    expandIntervalMs: 5_000,
    maxRange: 500,
    scanIntervalMs: 1_500,
    lockLeaseMs: 5_000,
    readyTimeoutMs: 12_000,
    aiOfferAfterMs: 20_000,
    recentOpponentCooldown: 2,
    abortCooldownsSec: [30, 180, 600, 1800],
    customRoomCodeLength: 6,
    customRoomCodeChars: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  },
  LEADERBOARDS: {
    rank_1v1: { id: 'rank_1v1', label: '雙人天梯', sortKey: 'sortScore', minGames: 5 },
    rank_3p: { id: 'rank_3p', label: '三人混戰', sortKey: 'sortScore', minGames: 5 },
    daily_puzzle: {
      id: 'daily_puzzle',
      label: '每日解謎',
      sortKey: 'sortScore',
      minSolved: 1,
      bounds: { maxStreak: 9999, maxSolved: 99999, maxAvgTimeMs: 999999 }
    },
    winrate: { id: 'winrate', label: '勝率榜', sortKey: 'sortScore', minGames: 15 },
    streak: { id: 'streak', label: '連勝榜', sortKey: 'sortScore', minStreak: 2 },
    wealth: { id: 'wealth', label: '收藏榜', sortKey: 'sortScore', minOwned: 1 }
  },
  ECONOMY: {
    initialCoins: 100,
    maxSingleWriteDelta: 2000,
    rewards: {
      rankedComplete: 15,
      rankedWin1v1: 35,
      rankedWin3p: 55,
      streakBonusPerWin: 5,
      streakBonusCap: 25,
      aiFillComplete: 20,
      aiFillWin: 0,
      customComplete: 10,
      customDailyCap: 60,
      dailyPuzzleClear: 50,
      dailyPuzzleFlawlessBonus: 20
    }
  },
  DAILY_TASKS: {
    dailyCount: 3,
    pool: [
      { id: 'play_any_2', eventType: 'MATCH_FINISHED', targetCount: 2, rewardCoins: 30, label: '完成 2 場任意連線對局' },
      { id: 'win_1v1_1', eventType: 'MATCH_WIN_1V1', targetCount: 1, rewardCoins: 40, label: '贏得 1 場雙人排位賽' },
      { id: 'play_3p_1', eventType: 'MATCH_PLAY_3P', targetCount: 1, rewardCoins: 35, label: '完成 1 場三人混戰' },
      { id: 'win_3p_1', eventType: 'MATCH_WIN_3P', targetCount: 1, rewardCoins: 55, label: '在三人混戰中獲勝 1 次' },
      { id: 'daily_puzzle', eventType: 'DAILY_PUZZLE_CLEARED', targetCount: 1, rewardCoins: 40, label: '解開今日每日解謎' },
      { id: 'vanish_kill_1', eventType: 'HIT_EXPIRED_WIN', targetCount: 1, rewardCoins: 45, label: '趁對手棋子剛消失時佔領該格獲勝' }
    ]
  },
  ACHIEVEMENTS: [
    {
      id: 'ach_first_win',
      category: 'competitive',
      desc: '贏得第 1 場排位賽勝利',
      triggerEvent: 'MATCH_FINISHED',
      condition: { type: 'total_ranked_wins_gte', value: 1 },
      rewardCoins: 60
    },
    {
      id: 'ach_streak_5',
      category: 'competitive',
      desc: '在排位賽中達成 5 連勝',
      triggerEvent: 'MATCH_FINISHED',
      condition: { type: 'max_streak_gte', value: 5 },
      rewardCoins: 150
    },
    {
      id: 'ach_time_assassin',
      category: 'tactical',
      desc: '在對手最舊棋子剛消失的下一手，立刻佔領該格並連線獲勝',
      triggerEvent: 'MATCH_FINISHED',
      condition: { type: 'match_flag', flag: 'hitOpponentExpiredWin' },
      rewardCoins: 120
    },
    {
      id: 'ach_clutch_win',
      category: 'tactical',
      desc: '在剩餘時間不到 5 秒時贏得排位賽',
      triggerEvent: 'MATCH_FINISHED',
      condition: { type: 'remaining_ms_lt', value: 5000 },
      rewardCoins: 120
    },
    {
      id: 'ach_flash_3p',
      category: 'ffa_3p',
      desc: '在三人混戰中只下 3 顆棋子就連成一線獲勝',
      triggerEvent: 'MATCH_FINISHED',
      condition: { type: 'match_flag', flag: 'flashThreeWin' },
      rewardCoins: 150
    },
    {
      id: 'ach_chaos_victor',
      category: 'ffa_3p',
      desc: '在兩名對手同時快要連線時反殺獲勝',
      triggerEvent: 'MATCH_FINISHED',
      condition: { type: 'match_flag', flag: 'bothOpponentsThreatWin' },
      rewardCoins: 180
    },
    {
      id: 'ach_puzzle_streak_7',
      category: 'puzzle',
      desc: '連續 7 天完成每日解謎',
      triggerEvent: 'DAILY_PUZZLE_CLEARED',
      condition: { type: 'puzzle_streak_gte', value: 7 },
      rewardCoins: 200
    },
    {
      id: 'ach_collector_5',
      category: 'collection',
      desc: '在商店收集滿 5 件造型或特效',
      triggerEvent: 'COSMETIC_UNLOCKED',
      condition: { type: 'owned_cosmetics_gte', value: 5 },
      rewardCoins: 150
    }
  ],
  COSMETIC_SLOTS: {
    entitySynced: ['piece', 'vanish', 'line', 'frame'],
    environmentLocal: ['theme', 'audio'],
    defaults: {
      piece: 'piece_default',
      vanish: 'vanish_default',
      line: 'line_default',
      frame: 'frame_default',
      theme: 'theme_obsidian',
      audio: 'audio_crystal'
    }
  },
  AI_PROFILES: {
    lv1: { id: 'lv1', label: '入門 (Lv1)', maxDepth: 1, maxDepth3p: 1, timeBudgetMs: 120, blunderRate: 0.65, mustBlockImmediate: false, thinkDelayMs: [280, 480] },
    lv2: { id: 'lv2', label: '初階 (Lv2)', maxDepth: 2, maxDepth3p: 2, timeBudgetMs: 220, blunderRate: 0.28, mustBlockImmediate: false, thinkDelayMs: [320, 560] },
    lv3: { id: 'lv3', label: '進階 (Lv3)', maxDepth: 4, maxDepth3p: 3, timeBudgetMs: 450, blunderRate: 0.06, mustBlockImmediate: true, thinkDelayMs: [380, 680] },
    lv4: { id: 'lv4', label: '專家 (Lv4)', maxDepth: 6, maxDepth3p: 4, timeBudgetMs: 700, blunderRate: 0.0, mustBlockImmediate: true, thinkDelayMs: [420, 780] },
    lv5: { id: 'lv5', label: '大師 (Lv5)', maxDepth: 9, maxDepth3p: 5, timeBudgetMs: 1100, blunderRate: 0.0, mustBlockImmediate: true, thinkDelayMs: [480, 880] },
    lv6: {
      id: 'lv6',
      label: '宗師 (Lv6)',
      maxDepth: 11,
      maxDepth3p: 11,
      maxNodes: 24000,
      timeBudgetMs: 0,
      blunderRate: 0.0,
      mustBlockImmediate: true,
      useParanoid3p: true,
      strictTacticalPruning: true,
      quiescenceDepth: 4,
      thinkDelayMs: [520, 920]
    },
    precompute: { maxDepth: 8, maxDepth3p: 4, timeBudgetMs: 900 },
    // 賽後校正與推演裁判：與最高級電腦 Lv6 宗師採用同級 11 半手確定性節點算力
    analysis: {
      maxDepth: 11,
      maxDepth3p: 11,
      maxNodes: 28000,
      timeBudgetMs: 0,
      useParanoid3p: true,
      strictTacticalPruning: true,
      quiescenceDepth: 3
    }
  },
  // 排位賽 AI 補位分段動態門檻（含 100 分平滑過渡帶，支援雲端 config/aiThresholds 覆寫）
  AI_FILL_CALIBRATION: {
    scoreBucketSize: 50,
    lv4StartScore: 1100, // 1100 以下 100% Lv3；1100~1200 平滑過渡至 Lv4
    lv4FullScore: 1200,
    lv5StartScore: 1350, // 1350~1450 平滑過渡至 Lv5；1450 以上 100% Lv5
    lv5FullScore: 1450
  },
  HUB: {
    topLimit: 50,
    cacheTtlMs: 30_000,
    refreshCooldownMs: 8_000
  }
};

export const CONFIG = deepFreeze(RAW_CONFIG);

export function computeDailyPuzzleSortScore(currentStreak, totalSolved, avgClearTimeMs) {
  const b = CONFIG.LEADERBOARDS.daily_puzzle.bounds;
  const days = Math.min(Math.max(0, Math.floor(currentStreak || 0)), b.maxStreak);
  const solved = Math.min(Math.max(0, Math.floor(totalSolved || 0)), b.maxSolved);
  const clampedAvg = Math.min(Math.max(0, Math.floor(avgClearTimeMs || 0)), b.maxAvgTimeMs);
  const speedBonus = b.maxAvgTimeMs - clampedAvg;
  return days * (10 ** 11) + solved * (10 ** 6) + speedBonus;
}

export function computeWealthSortScore(ownedCount, coins, totalEarned) {
  const owned = Math.max(0, Math.floor(ownedCount || 0));
  const coinTieBreaker = Math.min(999_999, Math.max(0, Math.floor(totalEarned || coins || 0)));
  return owned * 1_000_000 + coinTieBreaker;
}

export function getTaiwanDateKey(serverNowMs = Date.now()) {
  const twMs = serverNowMs + CONFIG.APP.timezoneOffsetHours * 3_600_000;
  const d = new Date(twMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
