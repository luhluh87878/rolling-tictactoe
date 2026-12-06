/* ==========================================================================
 * 歷史棋譜重播與宗師級完整棋盤覆盤抽屜（雙路線同步滑杆 + 簡潔順序標示 + 四段互動評語）
 * ========================================================================== */
const REPLAY_PLAYER_THEMES = {
  1: { name: '玩家 1', color: 'var(--p1-color)', bg: 'rgba(56, 189, 248, 0.13)', border: 'rgba(56, 189, 248, 0.55)' },
  2: { name: '玩家 2', color: 'var(--p2-color)', bg: 'rgba(251, 113, 133, 0.13)', border: 'rgba(251, 113, 133, 0.55)' },
  3: { name: '玩家 3', color: 'var(--p3-color)', bg: 'rgba(251, 191, 36, 0.13)', border: 'rgba(251, 191, 36, 0.55)' }
};
const SEAT_SYMBOLS = { 1: '✕', 2: '○', 3: '△' };
const COL_LABELS = ['A', 'B', 'C', 'D', 'E'];

function formatCellCoord(cell) {
  if (!Number.isInteger(cell) || cell < 0 || cell >= 25) return '';
  return `${COL_LABELS[cell % 5]}${Math.floor(cell / 5) + 1}`;
}

function parseCoordToCell(coordStr) {
  const clean = String(coordStr || '').trim().toUpperCase();
  if (clean.length < 2) return -1;
  const col = COL_LABELS.indexOf(clean[0]);
  const row = Number(clean.slice(1)) - 1;
  if (col < 0 || !Number.isInteger(row) || row < 0 || row >= 5) return -1;
  return row * 5 + col;
}

function computeStatePieceOrders(state) {
  if (!state) return new Array(25).fill(0);
  const orders = new Array(25).fill(0);
  const aliveArr = Array.isArray(state.alive) ? state.alive : [];
  const queuesArr = Array.isArray(state.queues) ? state.queues : [];
  for (let p = 1; p < aliveArr.length; p++) {
    if (!aliveArr[p]) continue;
    const q = Array.isArray(queuesArr[p]) ? queuesArr[p] : [];
    for (let idx = 0; idx < q.length; idx++) {
      orders[q[idx]] = idx + 1;
    }
  }
  return orders;
}

function computeStateThreats(state, targetPlayer) {
  if (!state || state.status !== 'playing') return { self: [], opp: [] };
  const legal = getLegalMoves(state);
  const aliveArr = Array.isArray(state.alive) ? state.alive : [];
  const selfSet = new Set();
  const oppSet = new Set();
  for (let p = 1; p < aliveArr.length; p++) {
    if (!aliveArr[p]) continue;
    const wins = getWinningMoves(state, p).filter(c => legal.includes(c));
    for (const c of wins) {
      if (p === targetPlayer) selfSet.add(c);
      else oppSet.add(c);
    }
  }
  return { self: Array.from(selfSet), opp: Array.from(oppSet) };
}

function renderInteractiveTokens(rawText) {
  const escaped = escapeHtml(rawText || '');
  return escaped
    .replace(/\{\{cell:([A-E][1-5])\|([^}]+)\}\}/g, (_, coord, label) => {
      return `<button type="button" class="token-cell-btn" data-pulse-coord="${coord}">${label}</button>`;
    })
    .replace(/\{\{step:(best|worst):(\d+)\|([^}]+)\}\}/g, (_, lineType, stepNum, label) => {
      return `<button type="button" class="token-step-btn" data-jump-line="${lineType}" data-jump-step="${stepNum}">${label}</button>`;
    });
}

function pulseBoardCell(coordStr) {
  const cellIdx = parseCoordToCell(coordStr);
  if (cellIdx < 0) return;
  const gridEl = mountEl?.querySelector('#replay-mini-grid');
  const cellEl = gridEl?.querySelector(`[data-rcell="${cellIdx}"]`);
  if (!cellEl) return;
  if (typeof cellEl.animate === 'function') {
    cellEl.animate(
      [
        { transform: 'scale(1)', boxShadow: '0 0 0 0 rgba(56, 189, 248, 0.9)' },
        { transform: 'scale(1.1)', boxShadow: '0 0 0 6px rgba(56, 189, 248, 0)' },
        { transform: 'scale(1)', boxShadow: '0 0 0 0 rgba(56, 189, 248, 0)' }
      ],
      { duration: 650, iterations: 2, easing: 'ease-out' }
    );
  }
}

function detectTargetPlayerFromRecord(record) {
  if (Number.isInteger(record.mySeat) && record.mySeat >= 0) {
    return record.mySeat + 1;
  }
  const user = getCurrentUser();
  const myName = user?.profile?.name || '';
  if (Array.isArray(record.seats) && myName) {
    const idx = record.seats.findIndex(s => s?.name === myName);
    if (idx >= 0) return idx + 1;
  }
  return 1;
}

function exitBranchPreview() {
  if (!replayState.branch?.active) return;
  stopReplayAuto();
  replayState.branch = createEmptyBranchState();
}

function enterBranchPreview(type, targetStep = 1, { syncStep = false, scrollToBoard = true } = {}) {
  if (!replayState.open || replayState.step <= 0) return;
  const report = replayState.analysisCache[replayState.targetPlayer];
  const moveAnalysis = report?.valid ? report.moves.find(m => m.ply === replayState.step) : null;
  const pv = type === 'best' ? moveAnalysis?.pvBest : moveAnalysis?.pvPlayed;
  if (!pv || !Array.isArray(pv.steps) || pv.steps.length === 0) return;

  stopReplayAuto();
  const rawStep = syncStep && replayState.branch.active ? replayState.branch.step : targetStep;
  const clampedStep = Math.max(0, Math.min(pv.steps.length, rawStep));

  if (syncStep && replayState.branch.active && rawStep > pv.steps.length) {
    deps.onToast(`此路線已於第 ${pv.steps.length} 步終局`);
  }

  replayState.branch = {
    active: true,
    type,
    step: clampedStep,
    steps: pv.steps,
    outcome: pv.outcome || '',
    depthReached: pv.depthReached || pv.steps.length,
    estimated: Boolean(pv.estimated),
    depthNote: pv.depthNote || `推演至第 ${pv.steps.length} 手`,
    definition: pv.definition || '',
    inflectionStep: pv.inflectionStep || 1
  };
  updateReplayDrawerUI();

  if (scrollToBoard) {
    const sheet = mountEl?.querySelector('#replay-drawer .drawer-sheet');
    if (sheet && typeof sheet.scrollTo === 'function') {
      sheet.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }
}

function openReplayDrawer(record) {
  closeReplayDrawer(false);
  const rep = replayHistory(record.mode, record.h || '', { recordTimeline: true });
  if (!rep.valid) { deps.onToast('該筆棋譜格式異常，無法重播'); return; }

  const playerCount = record.mode === 'ffa_3p' ? 3 : 2;
  replayState = {
    open: true,
    matchId: record.id,
    record,
    playerCount,
    timeline: rep.timeline,
    deltas: rep.deltas,
    step: 0,
    playing: false,
    playTimer: null,
    analyzing: false,
    analysisProgress: 0,
    analysisToken: 0,
    hasTriggeredAnalysis: false,
    analysisCache: {},
    targetPlayer: detectTargetPlayerFromRecord(record),
    commentaryExpanded: true,
    branch: createEmptyBranchState()
  };

  mountReplayDrawerShell();
  updateReplayDrawerUI();
}

function closeReplayDrawer(rerender = true) {
  if (replayState.playTimer) clearInterval(replayState.playTimer);
  if (replayState.analyzing) deps.cancelPostAnalysis();
  replayState = {
    open: false, matchId: null, record: null, playerCount: 2, timeline: [], deltas: [], step: 0,
    playing: false, playTimer: null, analyzing: false, analysisProgress: 0, analysisToken: 0,
    hasTriggeredAnalysis: false, analysisCache: {}, targetPlayer: 1,
    commentaryExpanded: true,
    branch: createEmptyBranchState()
  };
  if (rerender) {
    const drawer = mountEl?.querySelector('#replay-drawer');
    if (drawer) { drawer.classList.remove('open'); drawer.innerHTML = ''; }
  }
}

function mountReplayDrawerShell() {
  const drawer = mountEl?.querySelector('#replay-drawer');
  if (!drawer || !replayState.open) return;
  drawer.classList.add('open');

  const maxStep = Math.max(0, replayState.timeline.length - 1);
  const tabsHtml = Array.from({ length: replayState.playerCount }, (_, idx) => {
    const p = idx + 1;
    const t = REPLAY_PLAYER_THEMES[p];
    return `
      <button type="button" class="replay-seat-tab p${p}" data-seat-tab="${p}" style="touch-action:manipulation;">
        <svg viewBox="0 0 60 60" class="replay-tab-icon">${resolvePieceSVG('piece_default', idx)}</svg>
        <span>${t.name}</span>
      </button>
    `;
  }).join('');

  drawer.innerHTML = `
    <div class="drawer-backdrop" id="replay-backdrop" style="z-index:1;"></div>
    <div class="drawer-sheet replay-sheet-stable" style="position:relative;z-index:2;padding-bottom:calc(76px + var(--safe-bottom));">
      <div class="replay-header-row">
        <h4 id="replay-title-text">棋譜重播與糾正（第 0 / ${maxStep} 手）</h4>
        <button type="button" class="btn-secondary btn-sm" id="btn-close-replay" style="touch-action:manipulation;">✕ 關閉</button>
      </div>

      <div class="replay-seat-bar" id="replay-seat-bar">
        ${tabsHtml}
      </div>

      <div class="replay-branch-banner hidden" id="replay-branch-banner">
        <div style="display:flex;flex-direction:column;gap:2px;min-width:0;flex:1;">
          <span id="replay-branch-label">推演模式</span>
          <span id="replay-branch-depth" style="font-size:10.5px;opacity:0.88;"></span>
        </div>
        <button type="button" class="btn-secondary btn-xs" id="btn-exit-branch" style="flex-shrink:0;touch-action:manipulation;">↩ 返回實戰</button>
      </div>

      <div id="replay-route-switcher-slot"></div>

      <div class="replay-board-stage">
        <div class="replay-mini-grid" id="replay-mini-grid"></div>
        <div class="replay-loading-overlay hidden" id="replay-loading-overlay">
          <div class="replay-spinner" id="replay-spinner"></div>
          <div class="replay-loading-title" id="replay-loading-title">AI 宗師覆盤推演中…</div>
          <div class="replay-loading-pct" id="replay-loading-pct">0%</div>
          <div class="replay-loading-track">
            <div class="replay-loading-fill" id="replay-loading-fill" style="width:0%"></div>
          </div>
        </div>
      </div>

      <div id="replay-step-note-bar" style="font-size:11.5px;line-height:1.45;text-align:center;color:var(--text-primary);background:var(--bg-cell);border:1px solid var(--border-subtle);border-radius:8px;padding:6px 10px;">
        初始盤面（第 0 步）
      </div>

      <div class="replay-legend-strip" id="replay-legend-strip" style="flex-wrap:wrap;gap:6px 12px;">
        <span>角落 1~3 為落子順序（1 虛線＝下步消失）</span>
        <span><i class="legend-dot" style="background:#4ade80;"></i>我方聽牌</span>
        <span><i class="legend-dot dot-err"></i>敵方聽牌／失誤</span>
        <span><i class="legend-dot dot-best"></i>建議正解</span>
      </div>

      <div class="replay-scrubber-wrap">
        <input type="range" class="replay-slider" id="replay-slider" min="0" max="${maxStep}" value="0"/>
        <div class="replay-scrubber-marks" id="replay-scrubber-marks"></div>
      </div>

      <div class="replay-controls">
        <button type="button" class="btn-ghost btn-xs" id="rep-first" title="跳至起點" style="touch-action:manipulation;">|&lt;</button>
        <button type="button" class="btn-ghost btn-sm" id="rep-prev" style="touch-action:manipulation;">上一步</button>
        <button type="button" class="btn-primary btn-sm" id="rep-play" style="touch-action:manipulation;">播放</button>
        <button type="button" class="btn-ghost btn-sm" id="rep-next" style="touch-action:manipulation;">下一步</button>
        <button type="button" class="btn-ghost btn-xs" id="rep-last" title="跳至終局" style="touch-action:manipulation;">&gt;|</button>
      </div>

      <div class="replay-analysis-panel" id="replay-analysis-panel"></div>
    </div>
  `;

  drawer.querySelector('.drawer-sheet').onclick = (e) => e.stopPropagation();
  drawer.querySelector('#replay-backdrop').onclick = () => {
    if (replayState.analyzing) return;
    closeReplayDrawer(true);
  };
  drawer.querySelector('#btn-close-replay').onclick = () => closeReplayDrawer(true);
  drawer.querySelector('#btn-exit-branch').onclick = () => {
    playSfx('ui_click');
    exitBranchPreview();
    updateReplayDrawerUI();
  };

  const setActiveStep = (n) => {
    if (replayState.branch.active) {
      const maxB = replayState.branch.steps.length;
      replayState.branch.step = Math.max(0, Math.min(maxB, n));
    } else {
      const maxS = Math.max(0, replayState.timeline.length - 1);
      replayState.step = Math.max(0, Math.min(maxS, n));
    }
    updateReplayDrawerUI();
  };

  drawer.querySelector('#replay-slider').oninput = (e) => {
    stopReplayAuto();
    setActiveStep(Number(e.target.value));
  };
  drawer.querySelector('#rep-first').onclick = () => {
    stopReplayAuto();
    setActiveStep(0);
  };
  drawer.querySelector('#rep-last').onclick = () => {
    stopReplayAuto();
    const maxN = replayState.branch.active
      ? replayState.branch.steps.length
      : Math.max(0, replayState.timeline.length - 1);
    setActiveStep(maxN);
  };
  drawer.querySelector('#rep-prev').onclick = () => {
    stopReplayAuto();
    const cur = replayState.branch.active ? replayState.branch.step : replayState.step;
    setActiveStep(cur - 1);
  };
  drawer.querySelector('#rep-next').onclick = () => {
    stopReplayAuto();
    const cur = replayState.branch.active ? replayState.branch.step : replayState.step;
    setActiveStep(cur + 1);
  };
  drawer.querySelector('#rep-play').onclick = () => {
    if (replayState.branch.active) {
      const maxB = replayState.branch.steps.length;
      if (replayState.playing) {
        stopReplayAuto();
        updateReplayDrawerUI();
      } else {
        if (replayState.branch.step >= maxB) replayState.branch.step = 0;
        replayState.playing = true;
        replayState.playTimer = setInterval(() => {
          if (!replayState.branch.active || replayState.branch.step >= maxB) stopReplayAuto();
          else replayState.branch.step += 1;
          updateReplayDrawerUI();
        }, 950);
        updateReplayDrawerUI();
      }
      return;
    }

    const maxS = Math.max(0, replayState.timeline.length - 1);
    if (replayState.playing) {
      stopReplayAuto();
      updateReplayDrawerUI();
    } else {
      if (replayState.step >= maxS) replayState.step = 0;
      replayState.playing = true;
      replayState.playTimer = setInterval(() => {
        if (replayState.step >= maxS) stopReplayAuto();
        else replayState.step += 1;
        updateReplayDrawerUI();
      }, 800);
      updateReplayDrawerUI();
    }
  };

  drawer.querySelectorAll('[data-seat-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextPlayer = Number(btn.dataset.seatTab);
      if (nextPlayer === replayState.targetPlayer) return;
      stopReplayAuto();
      exitBranchPreview();
      if (replayState.analyzing) {
        replayState.analysisToken += 1;
        replayState.analyzing = false;
        deps.cancelPostAnalysis();
      }
      replayState.targetPlayer = nextPlayer;
      if (replayState.hasTriggeredAnalysis && !replayState.analysisCache[nextPlayer]) {
        updateReplayDrawerUI();
        runReplayAnalysisForTarget();
      } else {
        const cached = replayState.analysisCache[nextPlayer];
        if (cached?.valid && replayState.step === 0) {
          const firstMistake = cached.moves.find(m => m.tag !== 'good');
          if (firstMistake) replayState.step = firstMistake.ply;
        }
        updateReplayDrawerUI();
      }
    });
  });
}

async function runReplayAnalysisForTarget() {
  if (!deps.requestPostAnalysis || !replayState.open || replayState.analyzing) return;
  stopReplayAuto();
  exitBranchPreview();

  const targetP = replayState.targetPlayer;
  const token = ++replayState.analysisToken;
  replayState.hasTriggeredAnalysis = true;
  replayState.analyzing = true;
  replayState.analysisProgress = 0;
  updateReplayLoadingOverlay();
  updateReplayAnalysisPanel();

  try {
    const res = await deps.requestPostAnalysis({
      modeId: replayState.record.mode,
      h: replayState.record.h || '',
      targetPlayer: targetP,
      onProgress: ({ current, total }) => {
        if (!replayState.open || replayState.analysisToken !== token) return;
        replayState.analysisProgress = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 100;
        updateReplayLoadingOverlay();
      }
    });

    if (!replayState.open || replayState.analysisToken !== token) return;
    replayState.analyzing = false;
    if (res && res.valid) {
      replayState.analysisCache[targetP] = res;
      const firstMistake = res.moves.find(m => m.tag !== 'good');
      if (firstMistake) replayState.step = firstMistake.ply;
    }
    updateReplayDrawerUI();
  } catch (err) {
    if (!replayState.open || replayState.analysisToken !== token) return;
    replayState.analyzing = false;
    const msg = String(err?.message || '');
    if (msg.includes('No healthy worker')) {
      deps.onToast('覆盤引擎未就緒，請重新整理頁面更新快取');
    } else {
      deps.onToast('覆盤分析逾時或已取消');
    }
    updateReplayDrawerUI();
  }
}

function updateReplayLoadingOverlay() {
  const drawer = mountEl?.querySelector('#replay-drawer');
  if (!drawer || !replayState.open) return;
  const overlay = drawer.querySelector('#replay-loading-overlay');
  if (!overlay) return;

  if (!replayState.analyzing) {
    overlay.classList.add('hidden');
    return;
  }

  const theme = REPLAY_PLAYER_THEMES[replayState.targetPlayer] || REPLAY_PLAYER_THEMES[1];
  overlay.classList.remove('hidden');
  const titleEl = drawer.querySelector('#replay-loading-title');
  const pctEl = drawer.querySelector('#replay-loading-pct');
  const fillEl = drawer.querySelector('#replay-loading-fill');
  const spinEl = drawer.querySelector('#replay-spinner');

  if (titleEl) {
    titleEl.textContent = `AI 宗師正在深度推演 ${theme.name}…`;
    titleEl.style.color = theme.color;
  }
  if (pctEl) pctEl.textContent = `${replayState.analysisProgress}%`;
  if (fillEl) {
    fillEl.style.width = `${replayState.analysisProgress}%`;
    fillEl.style.background = theme.color;
  }
  if (spinEl) spinEl.style.borderTopColor = theme.color;
}

function renderVariationRouteHtml(type, titleText, pvObj, branchState) {
  if (!pvObj || !Array.isArray(pvObj.steps) || pvObj.steps.length === 0) return '';
  const isBest = type === 'best';
  const isThisRouteActive = branchState.active && branchState.type === type;
  const is3p = replayState.playerCount === 3;
  const depthPillCls = pvObj.estimated ? 'pv-depth-pill is-estimated' : 'pv-depth-pill';
  const depthLabel = pvObj.estimated
    ? `推演 ${pvObj.depthReached || pvObj.steps.length} 步 [估計]`
    : `完整推演 ${pvObj.depthReached || pvObj.steps.length} 步`;

  const stepChipsHtml = pvObj.steps.map((s) => {
    const isCurrentChip = isThisRouteActive && branchState.step === s.step;
    const who = s.isSelf
      ? '我'
      : (is3p ? (SEAT_SYMBOLS[s.player] || '對') : '對');
    const ev = s.event ? `<small class="pv-ev-tag">${escapeHtml(s.event)}</small>` : '';
    return `
      <button type="button" class="pv-step-chip ${s.isSelf ? 'is-self' : 'is-opp'} ${isCurrentChip ? 'active' : ''}" data-branch-type="${type}" data-branch-step="${s.step}" style="touch-action:manipulation;">
        <span>${s.step}.${who}${escapeHtml(s.coord)}</span>${ev}
      </button>
    `;
  }).join('<span class="pv-arrow">→</span>');

  return `
    <div class="pv-route-box ${isBest ? 'route-best' : 'route-played'} ${isThisRouteActive ? 'is-active' : ''}">
      <div class="pv-route-head">
        <span class="pv-route-title">${isBest ? '✅' : '❌'} ${escapeHtml(titleText)}</span>
        <div style="display:flex;align-items:center;gap:5px;">
          <span class="${depthPillCls}">${depthLabel}</span>
          <button type="button" class="btn-xs ${isThisRouteActive ? 'btn-primary' : 'btn-secondary'}" data-launch-branch="${type}" style="touch-action:manipulation;">
            ${isThisRouteActive ? '檢視中' : '▶ 完整棋盤'}
          </button>
        </div>
      </div>
      ${pvObj.definition ? `<div class="pv-route-definition">${escapeHtml(pvObj.definition)}</div>` : ''}
      <div class="pv-steps-flow">${stepChipsHtml}</div>
      <div class="pv-outcome-row">
        <span class="pv-outcome-badge ${isBest ? 'out-best' : 'out-played'}">終局：${escapeHtml(pvObj.outcome || '')}</span>
      </div>
    </div>
  `;
}

function updateReplayAnalysisPanel() {
  const drawer = mountEl?.querySelector('#replay-drawer');
  if (!drawer || !replayState.open) return;
  const panel = drawer.querySelector('#replay-analysis-panel');
  if (!panel) return;

  const targetP = replayState.targetPlayer;
  const theme = REPLAY_PLAYER_THEMES[targetP] || REPLAY_PLAYER_THEMES[1];
  const report = replayState.analysisCache[targetP] || null;
  const curDelta = replayState.step > 0 ? replayState.deltas[replayState.step - 1] : null;

  panel.style.setProperty('--rp-color', theme.color);
  panel.style.setProperty('--rp-bg', theme.bg);
  panel.style.setProperty('--rp-border', theme.border);

  if (replayState.analyzing) {
    panel.innerHTML = `
      <div class="replay-panel-card is-themed replay-panel-center">
        <div style="font-size:12px;color:var(--text-muted);">正在以宗師級深度逐手檢視 <strong style="color:${theme.color};">${theme.name}</strong> 的攻防與消失因果，請稍候…</div>
      </div>
    `;
    return;
  }

  if (!report || !report.valid) {
    panel.innerHTML = `
      <div class="replay-panel-card is-themed replay-panel-center" style="padding:16px 12px;">
        <button type="button" class="btn-primary replay-start-btn" id="btn-run-analysis" style="background:${theme.color};color:#0b1220;font-weight:800;min-height:44px;padding:10px 18px;width:100%;max-width:320px;touch-action:manipulation;cursor:pointer;position:relative;z-index:5;">
          🔍 啟動 AI 宗師覆盤糾正（分析 ${theme.name}）
        </button>
        <div style="font-size:11px;color:var(--text-muted);margin-top:8px;">
          預先算完雙路線 11 半手推演，可切換「電腦最佳解」與「玩家最壞情況」逐步播放
        </div>
      </div>
    `;
    const runBtn = panel.querySelector('#btn-run-analysis');
    if (runBtn) {
      runBtn.onclick = (e) => {
        e.stopPropagation();
        playSfx('ui_click');
        runReplayAnalysisForTarget();
      };
    }
    return;
  }

  const tagMeta = {
    missed_win: { text: '大漏著·錯過必勝', color: 'var(--danger)' },
    blunder: { text: '大漏著 (??)', color: 'var(--danger)' },
    inaccuracy: { text: '緩手／失誤', color: 'var(--p3-color)' },
    slower_win: { text: '可更快勝', color: 'var(--accent)' },
    good: { text: '最佳／好手', color: '#4ade80' }
  };

  const detailBadgeMap = {
    BRILLIANT: { text: '妙手 (!!)', color: '#38bdf8' },
    GREAT: { text: '好手 (!)', color: '#4ade80' },
    BEST: { text: '最佳解', color: '#4ade80' },
    DOOMED_BEST: { text: '無解局｜最佳抵抗', color: '#94a3b8' },
    INACCURACY: { text: '緩手 (?!) ', color: 'var(--p3-color)' },
    MISTAKE: { text: '失誤 (?)', color: '#fb923c' },
    BLUNDER: { text: '大漏著 (??)', color: 'var(--danger)' }
  };

  const stepAnalysis = replayState.step > 0
    ? report.moves.find(m => m.ply === replayState.step) || null
    : null;

  let commentHtml = '';
  let structuredCommentaryHtml = '';
  let routesHtml = '';

  if (replayState.step === 0) {
    commentHtml = `<span style="color:var(--text-muted);">初始空盤 · 點擊下方問題手標籤或「下一步」檢視關鍵轉折</span>`;
  } else if (stepAnalysis) {
    const detailMeta = stepAnalysis.ratingDetail ? detailBadgeMap[stepAnalysis.ratingDetail] : null;
    const meta = detailMeta || tagMeta[stepAnalysis.tag] || tagMeta.good;
    const reasonText = stepAnalysis.reason ? ` — ${escapeHtml(stepAnalysis.reason)}` : '';
    const playedCoord = stepAnalysis.playedCoord || formatCellCoord(stepAnalysis.playedCell);
    const bestCoord = stepAnalysis.bestCoord || formatCellCoord(stepAnalysis.bestCell);
    const comm = stepAnalysis.commentary;

    if (comm && comm.headline) {
      const infTarget = comm.inflectionTarget;
      const jumpBtnHtml = (infTarget && (stepAnalysis.pvBest || stepAnalysis.pvPlayed))
        ? `<button type="button" class="btn-jump-inflection" data-jump-line="${infTarget.line}" data-jump-step="${infTarget.step}" style="touch-action:manipulation;">⚡ 跳至第 ${infTarget.step} 步轉折</button>`
        : '';

      commentHtml = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
          <span style="color:${meta.color};font-weight:800;">第 ${stepAnalysis.ply} 手 · ${renderInteractiveTokens(comm.headline)}</span>
          <div style="display:flex;align-items:center;gap:5px;">
            ${jumpBtnHtml}
            <button type="button" class="btn-ghost btn-xs" id="btn-toggle-commentary" style="touch-action:manipulation;">
              ${replayState.commentaryExpanded ? '收合解析 ▴' : '完整解析 ▾'}
            </button>
          </div>
        </div>
      `;

      if (replayState.commentaryExpanded) {
        structuredCommentaryHtml = `
          <div class="commentary-structured-box">
            <div class="commentary-row">
              <span class="commentary-tag-label">【當下影響】</span>
              <span>${renderInteractiveTokens(comm.immediateImpact)}</span>
            </div>
            <div class="commentary-row">
              <span class="commentary-tag-label">【深層推演因果】</span>
              <span>${renderInteractiveTokens(comm.deepConsequence)}</span>
            </div>
            <div class="commentary-row">
              <span class="commentary-tag-label">【修正建議】</span>
              <span>${renderInteractiveTokens(comm.actionableAdvice)}</span>
            </div>
            ${comm.confidenceBadge ? `<div style="font-size:10.5px;color:var(--text-muted);text-align:right;">${escapeHtml(comm.confidenceBadge)}</div>` : ''}
          </div>
        `;
      }
    } else if (stepAnalysis.tag !== 'good' && stepAnalysis.bestCell >= 0 && stepAnalysis.bestCell !== stepAnalysis.playedCell) {
      commentHtml = `
        <div style="color:${meta.color};font-weight:700;line-height:1.45;">第 ${stepAnalysis.ply} 手：${meta.text}${reasonText}</div>
        <div class="replay-comment-sub">實戰落子 <strong>${playedCoord}</strong> → AI 建議改下 <strong style="color:#4ade80;">${bestCoord}（解）</strong></div>
      `;
    } else {
      commentHtml = `
        <div style="color:${meta.color};font-weight:700;">第 ${stepAnalysis.ply} 手（${theme.name}）：${meta.text}</div>
        <div class="replay-comment-sub" style="color:var(--text-muted);">實戰落點 ${playedCoord} · 與宗師級 11 步評估一致</div>
      `;
    }

    if (stepAnalysis.tag !== 'good' && stepAnalysis.bestCell >= 0 && stepAnalysis.bestCell !== stepAnalysis.playedCell) {
      routesHtml = `
        <div class="pv-routes-stack">
          ${renderVariationRouteHtml('best', `電腦最佳解（改下 ${bestCoord}）`, stepAnalysis.pvBest, replayState.branch)}
          ${renderVariationRouteHtml('played', stepAnalysis.pvPlayed?.label || `玩家最壞情況（實戰 ${playedCoord}）`, stepAnalysis.pvPlayed, replayState.branch)}
        </div>
      `;
    }
  } else if (curDelta && curDelta.type === 'move') {
    const moverTheme = REPLAY_PLAYER_THEMES[curDelta.player] || REPLAY_PLAYER_THEMES[1];
    commentHtml = `
      <div style="color:var(--text-muted);">第 ${replayState.step} 手為 <strong style="color:${moverTheme.color};">${moverTheme.name}</strong> 落子（${formatCellCoord(curDelta.placedCell)}）</div>
      <div class="replay-comment-sub" style="color:var(--text-muted);">點擊上方「${moverTheme.name}」分頁即可查看該玩家的評比</div>
    `;
  } else {
    commentHtml = `<span style="color:var(--text-muted);">第 ${replayState.step} 手：玩家淘汰事件</span>`;
  }

  const keyMistakes = report.moves.filter(m => m.tag !== 'good');
  const jumpHtml = keyMistakes.length > 0
    ? keyMistakes.map(m => {
        const isCurrent = m.ply === replayState.step;
        const badgeColor = m.tag === 'slower_win'
          ? 'var(--accent)'
          : m.tag === 'inaccuracy'
            ? 'var(--p3-color)'
            : 'var(--danger)';
        const shortLabel = m.tag === 'missed_win'
          ? '漏殺'
          : m.tag === 'blunder'
            ? '大漏著'
            : m.tag === 'slower_win'
              ? '可更快勝'
              : '緩手';
        return `
          <button type="button" class="replay-jump-pill ${isCurrent ? 'active' : ''}" data-jump-ply="${m.ply}" style="--pill-color:${badgeColor};touch-action:manipulation;">
            第${m.ply}手·${shortLabel}
          </button>
        `;
      }).join('')
    : `<span class="replay-perfect-note">✓ ${theme.name} 本局無明顯失誤，發揮非常穩定！</span>`;

  const slowerPart = (report.slowerWins || 0) > 0 ? ` · 慢勝 ${report.slowerWins}` : '';
  panel.innerHTML = `
    <div class="replay-panel-card is-themed">
      <div class="replay-summary-head">
        <span class="replay-player-pill" style="background:${theme.color};color:#0b1220;">${theme.name} 評比</span>
        <span>精準度 <strong style="color:${theme.color};font-size:15px;">${report.accuracy}%</strong></span>
        <span style="color:var(--text-muted);font-size:11px;">失誤 ${report.blunders} · 漏殺 ${report.missedWins} · 緩手 ${report.inaccuracies || 0}${slowerPart}</span>
      </div>
      <div class="replay-jump-strip">${jumpHtml}</div>
      <div class="replay-step-comment">${commentHtml}</div>
      ${structuredCommentaryHtml}
      ${routesHtml}
    </div>
  `;

  panel.querySelector('#btn-toggle-commentary')?.addEventListener('click', () => {
    playSfx('ui_click');
    replayState.commentaryExpanded = !replayState.commentaryExpanded;
    updateReplayAnalysisPanel();
  });

  panel.querySelectorAll('[data-pulse-coord]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      pulseBoardCell(btn.dataset.pulseCoord);
    });
  });

  panel.querySelectorAll('[data-jump-line]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      const targetLine = btn.dataset.jumpLine === 'best' ? 'best' : 'played';
      const targetStep = Number(btn.dataset.jumpStep || 1);
      enterBranchPreview(targetLine, targetStep, { syncStep: false, scrollToBoard: true });
    });
  });

  panel.querySelectorAll('[data-jump-ply]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopReplayAuto();
      exitBranchPreview();
      replayState.step = Number(btn.dataset.jumpPly);
      updateReplayDrawerUI();
    });
  });

  panel.querySelectorAll('[data-launch-branch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      const bType = btn.dataset.launchBranch;
      if (replayState.branch.active && replayState.branch.type === bType) {
        exitBranchPreview();
        updateReplayDrawerUI();
      } else {
        enterBranchPreview(bType, 1, { syncStep: false, scrollToBoard: true });
      }
    });
  });

  panel.querySelectorAll('[data-branch-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      playSfx('ui_click');
      enterBranchPreview(btn.dataset.branchType, Number(btn.dataset.branchStep), { syncStep: false, scrollToBoard: true });
    });
  });
}

function renderRouteTabSwitcher(moveAnalysis, branch) {
  const slot = mountEl?.querySelector('#replay-route-switcher-slot');
  if (!slot) return;

  if (!moveAnalysis || !moveAnalysis.pvBest || !moveAnalysis.pvPlayed) {
    slot.innerHTML = '';
    return;
  }

  const bestActive = branch.active && branch.type === 'best';
  const worstActive = branch.active && branch.type === 'played';
  const bestSub = `${moveAnalysis.pvBest.estimated ? '估計·' : ''}${moveAnalysis.pvBest.outcome || ''}`;
  const worstSub = `${moveAnalysis.pvPlayed.estimated ? '估計·' : ''}${moveAnalysis.pvPlayed.outcome || ''}`;

  slot.innerHTML = `
    <div class="pv-tab-switcher">
      <button type="button" class="pv-tab-btn tab-best ${bestActive ? 'active' : ''}" id="btn-switch-route-best" style="touch-action:manipulation;">
        <span>✅ 電腦最佳解</span>
        <span class="pv-tab-sub">${escapeHtml(bestSub)}</span>
      </button>
      <button type="button" class="pv-tab-btn tab-worst ${worstActive ? 'active' : ''}" id="btn-switch-route-worst" style="touch-action:manipulation;">
        <span>❌ 玩家最壞情況</span>
        <span class="pv-tab-sub">${escapeHtml(worstSub)}</span>
      </button>
    </div>
  `;

  slot.querySelector('#btn-switch-route-best')?.addEventListener('click', () => {
    playSfx('ui_click');
    enterBranchPreview('best', 1, { syncStep: true, scrollToBoard: false });
  });
  slot.querySelector('#btn-switch-route-worst')?.addEventListener('click', () => {
    playSfx('ui_click');
    enterBranchPreview('played', 1, { syncStep: true, scrollToBoard: false });
  });
}

function updateScrubberMarks(branch, maxSliderStep) {
  const marksEl = mountEl?.querySelector('#replay-scrubber-marks');
  if (!marksEl) return;
  if (maxSliderStep <= 0) {
    marksEl.innerHTML = '';
    return;
  }

  const marks = [];
  if (branch.active) {
    for (const s of branch.steps) {
      const pct = (s.step / maxSliderStep) * 100;
      const evs = s.events || [];
      let cls = '';
      if (evs.includes('WIN_IN_1')) cls = 'mark-win';
      else if (evs.includes('OPP_WIN') || evs.includes('MISSED_BLOCK') || evs.includes('SELF_LINE_BREAK')) cls = 'mark-loss';
      else if (evs.includes('VANISH_DEFENSE') || evs.includes('FORK_CREATED') || s.step === branch.inflectionStep) cls = 'mark-tactical';
      if (cls) {
        marks.push(`<span class="scrubber-mark ${cls}" style="left:${pct.toFixed(1)}%;"></span>`);
      }
    }
  } else {
    const report = replayState.analysisCache[replayState.targetPlayer];
    if (report?.valid) {
      for (const m of report.moves) {
        if (m.tag === 'good') continue;
        const pct = (m.ply / maxSliderStep) * 100;
        const cls = m.tag === 'inaccuracy' || m.tag === 'slower_win' ? 'mark-tactical' : 'mark-loss';
        marks.push(`<span class="scrubber-mark ${cls}" style="left:${pct.toFixed(1)}%;"></span>`);
      }
    }
  }
  marksEl.innerHTML = marks.join('');
}

function updateReplayDrawerUI() {
  const drawer = mountEl?.querySelector('#replay-drawer');
  if (!drawer || !replayState.open) return;

  const branch = replayState.branch;
  const maxStep = Math.max(0, replayState.timeline.length - 1);
  const report = replayState.analysisCache[replayState.targetPlayer] || null;
  const stepMoveAnalysis = report?.valid && replayState.step > 0
    ? report.moves.find(m => m.ply === replayState.step) || null
    : null;

  renderRouteTabSwitcher(stepMoveAnalysis, branch);

  let curState = replayState.timeline[replayState.step];
  let activeStepObj = null;
  if (branch.active) {
    if (branch.step === 0) {
      curState = replayState.timeline[Math.max(0, replayState.step - 1)];
    } else {
      activeStepObj = branch.steps[branch.step - 1] || null;
      curState = activeStepObj?.state || curState;
    }
  }

  // 簡單標示順序（1 = 最舊、下一手會消失；2、3... 為後續順序）
  const pieceOrders = activeStepObj?.orders || computeStatePieceOrders(curState);
  const threats = activeStepObj?.threats || computeStateThreats(curState, replayState.targetPlayer);
  const selfThreatSet = new Set(threats.self || []);
  const oppThreatSet = new Set(threats.opp || []);

  const doomedSet = new Set();
  if (curState.status === 'playing') {
    for (let p = 1; p <= replayState.playerCount; p++) {
      const d = getDoomedCell(curState, p);
      if (d >= 0) doomedSet.add(d);
    }
  }
  const winLineSet = new Set(curState.status === 'won' && Array.isArray(curState.winLine) ? curState.winLine : []);

  const titleEl = drawer.querySelector('#replay-title-text');
  if (titleEl) {
    if (branch.active) {
      const routeTitle = branch.type === 'best' ? '電腦最佳解' : '玩家最壞情況';
      titleEl.textContent = `推演【${routeTitle}】第 ${branch.step} / ${branch.steps.length} 步`;
    } else {
      titleEl.textContent = `棋譜重播與糾正（第 ${replayState.step} / ${maxStep} 手）`;
    }
  }

  const branchBanner = drawer.querySelector('#replay-branch-banner');
  const branchLabel = drawer.querySelector('#replay-branch-label');
  const branchDepthEl = drawer.querySelector('#replay-branch-depth');
  const exitBranchBtn = drawer.querySelector('#btn-exit-branch');
  if (branchBanner && branchLabel) {
    if (branch.active) {
      branchBanner.classList.remove('hidden', 'banner-best', 'banner-played');
      branchBanner.classList.add(branch.type === 'best' ? 'banner-best' : 'banner-played');
      branchLabel.textContent = branch.type === 'best'
        ? `✅ 電腦最佳解（第 ${branch.step}/${branch.steps.length} 步）`
        : `❌ 玩家最壞情況（第 ${branch.step}/${branch.steps.length} 步）`;
      if (branchDepthEl) {
        branchDepthEl.textContent = branch.depthNote || '';
      }
      if (exitBranchBtn) exitBranchBtn.textContent = `↩ 返回實戰（第 ${replayState.step} 手）`;
    } else {
      branchBanner.classList.add('hidden');
    }
  }

  const noteBar = drawer.querySelector('#replay-step-note-bar');
  if (noteBar) {
    if (branch.active) {
      if (branch.step === 0) {
        noteBar.textContent = `推演起點（第 ${replayState.step} 手落子前盤面）· 拖動滑杆或點擊播放檢視後續變化`;
      } else if (activeStepObj?.note) {
        noteBar.textContent = `第 ${branch.step} 步：${activeStepObj.note}`;
      } else {
        noteBar.textContent = `推演第 ${branch.step} 步`;
      }
    } else if (replayState.step === 0) {
      noteBar.textContent = '初始空盤（第 0 手）';
    } else {
      const d = replayState.deltas[replayState.step - 1];
      if (d?.type === 'move') {
        const expText = d.expiredCell >= 0 ? `；原 ${formatCellCoord(d.expiredCell)} 棋子達到上限消失` : '';
        noteBar.textContent = `實戰第 ${replayState.step} 手：玩家 ${d.player} 落子 ${formatCellCoord(d.placedCell)}${expText}`;
      } else {
        noteBar.textContent = `實戰第 ${replayState.step} 手：玩家淘汰事件`;
      }
    }
  }

  const maxSliderStep = branch.active ? branch.steps.length : maxStep;
  const sliderEl = drawer.querySelector('#replay-slider');
  if (sliderEl) {
    sliderEl.min = '0';
    sliderEl.max = String(maxSliderStep);
    sliderEl.value = String(branch.active ? branch.step : replayState.step);
  }
  updateScrubberMarks(branch, maxSliderStep);

  const playBtn = drawer.querySelector('#rep-play');
  if (playBtn) playBtn.textContent = replayState.playing ? '暫停' : '播放';

  drawer.querySelectorAll('[data-seat-tab]').forEach((btn) => {
    const p = Number(btn.dataset.seatTab);
    const active = p === replayState.targetPlayer;
    const cached = replayState.analysisCache[p];
    btn.classList.toggle('active', active);
    const span = btn.querySelector('span');
    if (span) {
      const baseName = REPLAY_PLAYER_THEMES[p]?.name || `玩家 ${p}`;
      span.textContent = cached?.valid ? `${baseName} (${cached.accuracy}%)` : baseName;
    }
  });

  const gridEl = drawer.querySelector('#replay-mini-grid');
  if (gridEl) {
    gridEl.classList.toggle('is-branch-best', branch.active && branch.type === 'best');
    gridEl.classList.toggle('is-branch-played', branch.active && branch.type === 'played');

    if (branch.active) {
      const highlightCell = activeStepObj ? activeStepObj.cell : -1;
      const vanishedCell = activeStepObj ? (activeStepObj.expiredCell ?? -1) : -1;
      const preGhostCell = branch.step === 0 && branch.type === 'best' && branch.steps[0]
        ? branch.steps[0].cell
        : -1;

      gridEl.innerHTML = Array.from({ length: 25 }, (_, i) => {
        const owner = curState.board[i];
        const ord = pieceOrders[i] || 0;
        const isCurrentStep = i === highlightCell;
        const isVanished = i === vanishedCell && owner === 0;
        const isPreGhost = i === preGhostCell && owner === 0;
        const isWin = winLineSet.has(i);
        const isSelfT = owner === 0 && selfThreatSet.has(i);
        const isOppT = owner === 0 && oppThreatSet.has(i);

        const cls = ['replay-cell'];
        if (owner) cls.push(`p${owner}`);
        if (doomedSet.has(i)) cls.push('doomed');
        if (isWin) cls.push('replay-cell-win');
        if (isVanished) cls.push('replay-cell-vanished');
        if (isSelfT && isOppT) cls.push('replay-cell-threat-both');
        else if (isSelfT) cls.push('replay-cell-threat-self');
        else if (isOppT) cls.push('replay-cell-threat-opp');

        if (isCurrentStep) cls.push(branch.type === 'best' ? 'replay-cell-best' : 'replay-cell-blunder');
        if (isPreGhost) cls.push('replay-cell-best');

        let pieceHtml = '';
        if (owner) {
          pieceHtml = `<svg viewBox="0 0 60 60">${resolvePieceSVG('piece_default', owner - 1)}</svg>`;
        } else if (isPreGhost) {
          pieceHtml = `<svg viewBox="0 0 60 60" class="replay-ghost-piece p${replayState.targetPlayer}">${resolvePieceSVG('piece_default', replayState.targetPlayer - 1)}</svg>`;
        }

        let badgeHtml = '';
        if (isPreGhost) {
          badgeHtml = `<span class="replay-cell-badge badge-best">解</span>`;
        } else if (isVanished) {
          badgeHtml = `<span class="replay-vanish-tag">消</span>`;
        }

        // 簡潔純文字順序（1 = 最舊、下一手消失）
        const orderHtml = owner > 0 && ord > 0
          ? `<span class="replay-order-num">${ord}</span>`
          : '';

        return `<div class="${cls.join(' ')}" data-rcell="${i}">${pieceHtml}${badgeHtml}${orderHtml}</div>`;
      }).join('');
    } else {
      const curDelta = replayState.step > 0 ? replayState.deltas[replayState.step - 1] : null;
      const newlyPlayedCell = curDelta?.type === 'move' ? curDelta.placedCell : -1;
      const vanishedCell = curDelta?.type === 'move' ? (curDelta.expiredCell ?? -1) : -1;

      const isMistakeStep = Boolean(
        stepMoveAnalysis &&
        stepMoveAnalysis.tag !== 'good' &&
        stepMoveAnalysis.bestCell >= 0 &&
        stepMoveAnalysis.bestCell !== newlyPlayedCell
      );
      const suggestCell = isMistakeStep ? stepMoveAnalysis.bestCell : -1;

      gridEl.innerHTML = Array.from({ length: 25 }, (_, i) => {
        const owner = curState.board[i];
        const ord = pieceOrders[i] || 0;
        const isPlayed = i === newlyPlayedCell;
        const isBest = i === suggestCell;
        const isVanished = i === vanishedCell && owner === 0;
        const isWin = winLineSet.has(i);
        const isSelfT = owner === 0 && selfThreatSet.has(i);
        const isOppT = owner === 0 && oppThreatSet.has(i);

        const cls = ['replay-cell'];
        if (owner) cls.push(`p${owner}`);
        if (doomedSet.has(i)) cls.push('doomed');
        if (isWin) cls.push('replay-cell-win');
        if (isVanished) cls.push('replay-cell-vanished');
        if (isSelfT && isOppT) cls.push('replay-cell-threat-both');
        else if (isSelfT) cls.push('replay-cell-threat-self');
        else if (isOppT) cls.push('replay-cell-threat-opp');

        if (isPlayed) {
          if (isMistakeStep) {
            cls.push(stepMoveAnalysis.tag === 'inaccuracy' || stepMoveAnalysis.tag === 'slower_win' ? 'replay-cell-inacc' : 'replay-cell-blunder');
          } else {
            cls.push('replay-cell-new');
          }
        }
        if (isBest) cls.push('replay-cell-best');

        let pieceHtml = '';
        if (owner) {
          pieceHtml = `<svg viewBox="0 0 60 60">${resolvePieceSVG('piece_default', owner - 1)}</svg>`;
        } else if (isBest) {
          pieceHtml = `<svg viewBox="0 0 60 60" class="replay-ghost-piece p${replayState.targetPlayer}">${resolvePieceSVG('piece_default', replayState.targetPlayer - 1)}</svg>`;
        }

        let badgeHtml = '';
        if (isPlayed && isMistakeStep) {
          const txt = stepMoveAnalysis.tag === 'slower_win' ? '慢' : stepMoveAnalysis.tag === 'inaccuracy' ? '緩' : '誤';
          const bCls = stepMoveAnalysis.tag === 'inaccuracy' || stepMoveAnalysis.tag === 'slower_win' ? 'badge-inacc' : 'badge-err';
          badgeHtml = `<span class="replay-cell-badge ${bCls}">${txt}</span>`;
        } else if (isBest) {
          badgeHtml = `<span class="replay-cell-badge badge-best">解</span>`;
        } else if (isVanished) {
          badgeHtml = `<span class="replay-vanish-tag">消</span>`;
        }

        const orderHtml = owner > 0 && ord > 0
          ? `<span class="replay-order-num">${ord}</span>`
          : '';

        return `<div class="${cls.join(' ')}" data-rcell="${i}">${pieceHtml}${badgeHtml}${orderHtml}</div>`;
      }).join('');
    }
  }

  updateReplayLoadingOverlay();
  updateReplayAnalysisPanel();
}

function stopReplayAuto() {
  if (replayState.playTimer) clearInterval(replayState.playTimer);
  replayState.playTimer = null;
  replayState.playing = false;
}

function escapeHtml(str) {
  return String(str ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}
