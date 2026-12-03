/**
 * 部件一：中央參數註冊表 (js/config.js)
 * 版本：v1.1.0（白話化介面、純獎盃無限成就、強化視覺造型）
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
    version: '1.1.0',
    boardSize: 5,
    cellCount: 25,
    historyLimit: 30,
    settledMatchesLimit: 100,
    timezoneOffsetHours: 8,
    epochDateUtcMs: Date.UTC(2026, 0, 1, 0, 0, 0)
  },

  /**
   * Firebase Web 專案設定（請保留你原本填好的 7 個金鑰）
   */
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
      initialMs: 180_000,
      incrementMs: 5_000,
      capMs: 300_000,
      warningMs: 20_000,
      abortMs: 30_000,
      timeoutGraceMs: 500
    },
    clock_3p: {
      initialMs: 150_000,
      incrementMs: 4_000,
      capMs: 240_000,
      warningMs: 15_000,
      abortMs: 30_000,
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
      { id: 'bronze',      name: '青銅', minScore: 0,    colorVar: '--tier-bronze',      shieldGames: 0, milestoneCoins: 0 },
      { id: 'silver',      name: '白銀', minScore: 1000, colorVar: '--tier-silver',      shieldGames: 2, milestoneCoins: 100 },
      { id: 'gold',        name: '黃金', minScore: 1200, colorVar: '--tier-gold',        shieldGames: 2, milestoneCoins: 200 },
      { id: 'platinum',    name: '鉑金', minScore: 1400, colorVar: '--tier-platinum',    shieldGames: 2, milestoneCoins: 350 },
      { id: 'diamond',     name: '鑽石', minScore: 1600, colorVar: '--tier-diamond',     shieldGames: 3, milestoneCoins: 500 },
      { id: 'master',      name: '大師', minScore: 1850, colorVar: '--tier-master',      shieldGames: 3, milestoneCoins: 800 },
      { id: 'grandmaster', name: '宗師', minScore: 2100, colorVar: '--tier-grandmaster', shieldGames: 0, milestoneCoins: 1200, topRankBadge: 10 }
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
    rank_3p:  { id: 'rank_3p',  label: '三人混戰', sortKey: 'sortScore', minGames: 5 },
    daily_puzzle: {
      id: 'daily_puzzle',
      label: '每日解謎',
      sortKey: 'sortScore',
      minSolved: 1,
      bounds: { maxStreak: 9999, maxSolved: 99999, maxAvgTimeMs: 999999 }
    },
    winrate: { id: 'winrate', label: '勝率榜', sortKey: 'sortScore', minGames: 15 },
    streak:  { id: 'streak',  label: '連勝榜', sortKey: 'sortScore', minStreak: 2 },
    wealth:  { id: 'wealth',  label: '收藏榜', sortKey: 'sortScore', minGames: 0 }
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
      aiFillComplete: 10,
      aiFillWin: 15,
      customComplete: 10,
      customDailyCap: 60,
      dailyPuzzleClear: 50,
      dailyPuzzleFlawlessBonus: 20
    },
    prices: {
      piece:  { common: 150, rare: 320, epic: 600 },
      vanish: { common: 180, rare: 360, epic: 650 },
      line:   { common: 150, rare: 300, epic: 550 },
      frame:  { common: 200, rare: 400, epic: 700 },
      theme:  { common: 220, rare: 420, epic: 750 },
      audio:  { common: 180, rare: 350, epic: 600 }
    }
  },

  DAILY_TASKS: {
    dailyCount: 3,
    pool: [
      { id: 'play_any_2',    eventType: 'MATCH_FINISHED',       targetCount: 2, rewardCoins: 30, label: '完成 2 場任意連線對局' },
      { id: 'win_1v1_1',     eventType: 'MATCH_WIN_1V1',        targetCount: 1, rewardCoins: 40, label: '贏得 1 場雙人排位賽' },
      { id: 'play_3p_1',     eventType: 'MATCH_PLAY_3P',        targetCount: 1, rewardCoins: 35, label: '完成 1 場三人混戰' },
      { id: 'win_3p_1',      eventType: 'MATCH_WIN_3P',         targetCount: 1, rewardCoins: 55, label: '在三人混戰中獲勝 1 次' },
      { id: 'daily_puzzle',  eventType: 'DAILY_PUZZLE_CLEARED', targetCount: 1, rewardCoins: 40, label: '解開今日每日解謎' },
      { id: 'vanish_kill_1', eventType: 'HIT_EXPIRED_WIN',      targetCount: 1, rewardCoins: 45, label: '趁對手棋子剛消失時佔領該格獲勝' }
    ]
  },

  /**
   * 純獎盃成就清單（無名稱、無稱號綁定，統一以 🏆 顯示，可隨時無限擴充）
   */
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
    entitySynced: ['piece', 'vanish', 'line', 'frame', 'title'],
    environmentLocal: ['theme', 'audio'],
    defaults: {
      piece: 'piece_default',
      vanish: 'vanish_default',
      line: 'line_default',
      frame: 'frame_default',
      title: 'title_none',
      theme: 'theme_obsidian',
      audio: 'audio_crystal'
    }
  },

  AI_PROFILES: {
    lv1: { id: 'lv1', label: '入門', maxDepth: 1, timeBudgetMs: 120, blunderRate: 0.75, thinkDelayMs: [280, 520] },
    lv2: { id: 'lv2', label: '初階', maxDepth: 2, timeBudgetMs: 220, blunderRate: 0.35, thinkDelayMs: [350, 700] },
    lv3: { id: 'lv3', label: '進階', maxDepth: 5, timeBudgetMs: 550, blunderRate: 0.12, thinkDelayMs: [450, 950] },
    lv4: { id: 'lv4', label: '大師', maxDepth: 9, timeBudgetMs: 1200, blunderRate: 0.0,  thinkDelayMs: [550, 1200] },
    precompute: { maxDepth: 8, timeBudgetMs: 900 },
    analysis:   { maxDepth: 7, timeBudgetMs: 450 }
  },

  HUB: {
    topLimit: 50,
    cacheTtlMs: 60_000,
    refreshCooldownMs: 10_000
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

export function getTaiwanDateKey(serverNowMs = Date.now()) {
  const twMs = serverNowMs + CONFIG.APP.timezoneOffsetHours * 3_600_000;
  const d = new Date(twMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getDailyPuzzleIndex(puzzleCount, serverNowMs = Date.now()) {
  if (!puzzleCount || puzzleCount <= 0) return 0;
  const twMs = serverNowMs + CONFIG.APP.timezoneOffsetHours * 3_600_000;
  const daysSinceEpoch = Math.floor((twMs - CONFIG.APP.epochDateUtcMs) / 86_400_000);
  return ((daysSinceEpoch % puzzleCount) + puzzleCount) % puzzleCount;
}

      ratingModel: 'softmax_3p'
    }
  },

  /**
   * 雙模式費雪加秒棋鐘（無單步強制上限）
   */
  CLOCKS: {
    clock_1v1: {
      initialMs: 180_000,       // 3 分鐘
      incrementMs: 5_000,       // 每步 +5 秒
      capMs: 300_000,           // 封頂 5 分鐘
      warningMs: 20_000,        // 剩餘 20 秒切換小數點讀秒與紅光警告
      abortMs: 30_000,          // 首輪 30 秒無人落子流局
      timeoutGraceMs: 500       // 網路抖動寬限緩衝
    },
    clock_3p: {
      initialMs: 150_000,       // 2 分 30 秒
      incrementMs: 4_000,       // 每步 +4 秒
      capMs: 240_000,           // 封頂 4 分鐘
      warningMs: 15_000,        // 剩餘 15 秒切換小數點讀秒
      abortMs: 30_000,
      timeoutGraceMs: 500
    }
  },

  /**
   * 天梯與段位參數
   */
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
      { id: 'bronze',      name: '青銅', minScore: 0,    colorVar: '--tier-bronze',      shieldGames: 0, milestoneCoins: 0 },
      { id: 'silver',      name: '白銀', minScore: 1000, colorVar: '--tier-silver',      shieldGames: 2, milestoneCoins: 100 },
      { id: 'gold',        name: '黃金', minScore: 1200, colorVar: '--tier-gold',        shieldGames: 2, milestoneCoins: 200 },
      { id: 'platinum',    name: '鉑金', minScore: 1400, colorVar: '--tier-platinum',    shieldGames: 2, milestoneCoins: 350 },
      { id: 'diamond',     name: '鑽石', minScore: 1600, colorVar: '--tier-diamond',     shieldGames: 3, milestoneCoins: 500 },
      { id: 'master',      name: '大師', minScore: 1850, colorVar: '--tier-master',      shieldGames: 3, milestoneCoins: 800 },
      { id: 'grandmaster', name: '宗師', minScore: 2100, colorVar: '--tier-grandmaster', shieldGames: 0, milestoneCoins: 1200, topRankBadge: 10 }
    ]
  },

  /**
   * 雙軌配對與階梯式冷卻參數
   */
  MATCHMAKING: {
    initialRange: 100,
    expandStep: 50,
    expandIntervalMs: 5_000,
    maxRange: 500,
    scanIntervalMs: 1_500,
    lockLeaseMs: 5_000,         // 跨節點撮合鎖定租約（5 秒）
    readyTimeoutMs: 12_000,     // 全員 ready 握手逾時
    aiOfferAfterMs: 20_000,     // 等待 20 秒後提供 AI 補位選項
    recentOpponentCooldown: 2,  // 避免連續遭遇同一對手場次
    abortCooldownsSec: [30, 180, 600, 1800], // 流局／拔線階梯式排隊冷卻（秒）
    customRoomCodeLength: 6,
    customRoomCodeChars: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // 排除 0/O/1/I
  },

  /**
   * 六大即時排行榜（無歷史榜）
   */
  LEADERBOARDS: {
    rank_1v1: {
      id: 'rank_1v1',
      label: '1v1 天梯',
      sortKey: 'sortScore',
      minGames: 5
    },
    rank_3p: {
      id: 'rank_3p',
      label: '三人混戰',
      sortKey: 'sortScore',
      minGames: 5
    },
    daily_puzzle: {
      id: 'daily_puzzle',
      label: '每日難題',
      sortKey: 'sortScore',
      minSolved: 1,
      bounds: {
        maxStreak: 9999,
        maxSolved: 99999,
        maxAvgTimeMs: 999999
      }
    },
    winrate: {
      id: 'winrate',
      label: '勝率大師',
      sortKey: 'sortScore',
      minGames: 15
    },
    streak: {
      id: 'streak',
      label: '最長連勝',
      sortKey: 'sortScore',
      minStreak: 2
    },
    wealth: {
      id: 'wealth',
      label: '富豪收藏',
      sortKey: 'sortScore',
      minGames: 0
    }
  },

  /**
   * 經濟與時光幣收支參數
   */
  ECONOMY: {
    initialCoins: 100,
    maxSingleWriteDelta: 2000,  // 對應 database.rules.json 單次寫入增幅上限
    rewards: {
      rankedComplete: 15,
      rankedWin1v1: 35,
      rankedWin3p: 55,
      streakBonusPerWin: 5,
      streakBonusCap: 25,
      aiFillComplete: 10,
      aiFillWin: 15,
      customComplete: 10,
      customDailyCap: 60,       // 自訂房每日時光幣領取上限
      dailyPuzzleClear: 50,
      dailyPuzzleFlawlessBonus: 20
    },
    prices: {
      piece:  { common: 150, rare: 320, epic: 600 },
      vanish: { common: 180, rare: 360, epic: 650 },
      line:   { common: 150, rare: 300, epic: 550 },
      frame:  { common: 200, rare: 400, epic: 700 },
      theme:  { common: 220, rare: 420, epic: 750 },
      audio:  { common: 180, rare: 350, epic: 600 }
    }
  },

  /**
   * 每日任務池（依台灣日期確定性抽取 3 項）
   */
  DAILY_TASKS: {
    dailyCount: 3,
    pool: [
      { id: 'play_any_2',    eventType: 'MATCH_FINISHED',       targetCount: 2, rewardCoins: 30, label: '完成 2 場任意連線對局' },
      { id: 'win_1v1_1',     eventType: 'MATCH_WIN_1V1',        targetCount: 1, rewardCoins: 40, label: '贏得 1 場 1v1 排位賽' },
      { id: 'play_3p_1',     eventType: 'MATCH_PLAY_3P',        targetCount: 1, rewardCoins: 35, label: '完成 1 場三人混戰' },
      { id: 'win_3p_1',      eventType: 'MATCH_WIN_3P',         targetCount: 1, rewardCoins: 55, label: '在三人混戰中奪冠 1 次' },
      { id: 'daily_puzzle',  eventType: 'DAILY_PUZZLE_CLEARED', targetCount: 1, rewardCoins: 40, label: '解開今日每日難題' },
      { id: 'vanish_kill_1', eventType: 'HIT_EXPIRED_WIN',      targetCount: 1, rewardCoins: 45, label: '利用對手棋子過期空位推進 1 次' }
    ]
  },

  /**
   * 宣告式成就與專屬稱號
   */
  ACHIEVEMENTS: [
    {
      id: 'ach_first_win',
      category: 'competitive',
      name: '初露鋒芒',
      desc: '贏得第 1 場排位賽勝利',
      triggerEvent: 'MATCH_FINISHED',
      condition: { type: 'total_ranked_wins_gte', value: 1 },
      rewardCoins: 60,
      unlockTitleId: 'title_novice'
    },
    {
      id: 'ach_streak_5',
      category: 'competitive',
      name: '連勝破竹',
      desc: '於真人排位賽達成 5 連勝',
      triggerEvent: 'MATCH_FINISHED',
      condition: { type: 'max_streak_gte', value: 5 },
      rewardCoins: 150,
      unlockTitleId: 'title_unstoppable'
    },
    {
      id: 'ach_time_assassin',
      category: 'tactical',
      name: '時間刺客',
      desc: '於對手最舊棋子剛消失的下一手落子該格並直接連線獲勝',
      triggerEvent: 'MATCH_FINISHED',
      condition: { type: 'match_flag', flag: 'hitOpponentExpiredWin' },
      rewardCoins: 120,
      unlockTitleId: 'title_time_assassin'
    },
    {
      id: 'ach_clutch_win',
      category: 'tactical',
      name: '生死一瞬',
      desc: '在剩餘時間少於 5 秒的情況下贏得排位賽',
      triggerEvent: 'MATCH_FINISHED',
      condition: { type: 'remaining_ms_lt', value: 5000 },
      rewardCoins: 120,
      unlockTitleId: 'title_clutch'
    },
    {
      id: 'ach_flash_3p',
      category: 'ffa_3p',
      name: '閃電三連',
      desc: '在三人混戰中以自己的第 3 顆落子直接連成三子奪冠',
      triggerEvent: 'MATCH_FINISHED',
      condition: { type: 'match_flag', flag: 'flashThreeWin' },
      rewardCoins: 150,
      unlockTitleId: 'title_flash'
    },
    {
      id: 'ach_chaos_victor',
      category: 'ffa_3p',
      name: '亂世漁翁',
      desc: '在兩名對手同時處於「即將連線」狀態時反殺奪冠',
      triggerEvent: 'MATCH_FINISHED',
      condition: { type: 'match_flag', flag: 'bothOpponentsThreatWin' },
      rewardCoins: 180,
      unlockTitleId: 'title_strategist'
    },
    {
      id: 'ach_flawless_1v1',
      category: 'tactical',
      name: '無瑕勝局',
      desc: '在 1v1 賽後引擎分析中零漏勺獲勝',
      triggerEvent: 'POST_ANALYSIS_DONE',
      condition: { type: 'match_flag', flag: 'flawlessWin' },
      rewardCoins: 160,
      unlockTitleId: 'title_flawless'
    },
    {
      id: 'ach_puzzle_streak_7',
      category: 'puzzle',
      name: '七日解題者',
      desc: '連續 7 天完成每日難題',
      triggerEvent: 'DAILY_PUZZLE_CLEARED',
      condition: { type: 'puzzle_streak_gte', value: 7 },
      rewardCoins: 200,
      unlockTitleId: 'title_solver'
    },
    {
      id: 'ach_collector_10',
      category: 'collection',
      name: '幾何收藏家',
      desc: '累計擁有 10 件商城造型',
      triggerEvent: 'COSMETIC_UNLOCKED',
      condition: { type: 'owned_cosmetics_gte', value: 10 },
      rewardCoins: 180,
      unlockTitleId: 'title_collector'
    }
  ],

  /**
   * 七大造型槽位（5 個同步實體層 + 2 個本地環境層）
   */
  COSMETIC_SLOTS: {
    entitySynced: ['piece', 'vanish', 'line', 'frame', 'title'],
    environmentLocal: ['theme', 'audio'],
    defaults: {
      piece: 'piece_default',
      vanish: 'vanish_default',
      line: 'line_default',
      frame: 'frame_default',
      title: 'title_none',
      theme: 'theme_obsidian',
      audio: 'audio_crystal'
    }
  },

  /**
   * 背景搜尋引擎 AI 難度配置
   */
  AI_PROFILES: {
    lv1: { id: 'lv1', label: '入門', maxDepth: 1, timeBudgetMs: 120, blunderRate: 0.75, thinkDelayMs: [280, 520] },
    lv2: { id: 'lv2', label: '初階', maxDepth: 2, timeBudgetMs: 220, blunderRate: 0.35, thinkDelayMs: [350, 700] },
    lv3: { id: 'lv3', label: '進階', maxDepth: 5, timeBudgetMs: 550, blunderRate: 0.12, thinkDelayMs: [450, 950] },
    lv4: { id: 'lv4', label: '大師', maxDepth: 9, timeBudgetMs: 1200, blunderRate: 0.0,  thinkDelayMs: [550, 1200] },
    precompute: { maxDepth: 8, timeBudgetMs: 900 },
    analysis:   { maxDepth: 7, timeBudgetMs: 450 }
  },

  /**
   * 排行榜與 Hub 快取設定
   */
  HUB: {
    topLimit: 50,
    cacheTtlMs: 60_000,
    refreshCooldownMs: 10_000
  }
};

export const CONFIG = deepFreeze(RAW_CONFIG);

/**
 * 計算每日難題排行榜有界複合排序鍵（Patch v1.0.2）
 * 在 (days <= 9999, solved <= 99999, avgTimeMs <= 999999) 域內絕無進位重疊；
 * 超界數據採飽和截斷，前端同分時以未截斷真實欄位執行次排序。
 */
export function computeDailyPuzzleSortScore(currentStreak, totalSolved, avgClearTimeMs) {
  const b = CONFIG.LEADERBOARDS.daily_puzzle.bounds;
  const days = Math.min(Math.max(0, Math.floor(currentStreak || 0)), b.maxStreak);
  const solved = Math.min(Math.max(0, Math.floor(totalSolved || 0)), b.maxSolved);
  const clampedAvg = Math.min(Math.max(0, Math.floor(avgClearTimeMs || 0)), b.maxAvgTimeMs);
  const speedBonus = b.maxAvgTimeMs - clampedAvg;
  return days * (10 ** 11) + solved * (10 ** 6) + speedBonus;
}

/**
 * 依伺服器校正時間戳產出台灣時間（UTC+8）日期鍵 "YYYY-MM-DD"
 */
export function getTaiwanDateKey(serverNowMs = Date.now()) {
  const twMs = serverNowMs + CONFIG.APP.timezoneOffsetHours * 3_600_000;
  const d = new Date(twMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * 依台灣日期計算每日難題的確定性題庫索引
 */
export function getDailyPuzzleIndex(puzzleCount, serverNowMs = Date.now()) {
  if (!puzzleCount || puzzleCount <= 0) return 0;
  const twMs = serverNowMs + CONFIG.APP.timezoneOffsetHours * 3_600_000;
  const daysSinceEpoch = Math.floor((twMs - CONFIG.APP.epochDateUtcMs) / 86_400_000);
  return ((daysSinceEpoch % puzzleCount) + puzzleCount) % puzzleCount;
}
