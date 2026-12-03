/**
 * 部件六：參數化 Web Audio 合成音效引擎 (js/audio.js)
 * 版本：v1.0.2
 * - 零外部音檔，純原生 Web Audio API 即時合成 + 觸覺震動 (navigator.vibrate)
 * - 首次互動自動解鎖 AudioContext，靜音與音量持久化於 localStorage
 * - 支援 4 套聲學套件與商店即時試聽 (previewPack)
 */

const STORAGE_KEY_MUTE = 'fifo5x5_audio_muted';
const STORAGE_KEY_VOL = 'fifo5x5_audio_volume';

let ctx = null;
let noiseBuffer = null;
let activePackId = 'audio_crystal';
let isMuted = false;
let masterVolume = 0.7;
let lastClockWarnAt = 0;

// 從 localStorage 還原使用者音訊偏好
try {
  isMuted = localStorage.getItem(STORAGE_KEY_MUTE) === '1';
  const savedVol = parseFloat(localStorage.getItem(STORAGE_KEY_VOL));
  if (!Number.isNaN(savedVol) && savedVol >= 0 && savedVol <= 1) {
    masterVolume = savedVol;
  }
} catch (_) {}

function ensureAudioContext() {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    ctx = new AudioCtx();
    // 預先生成 0.15 秒白噪音 Buffer 供木質與機械快門套件共用
    const len = Math.floor(ctx.sampleRate * 0.15);
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function vibrate(pattern) {
  if (!isMuted && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch (_) {}
  }
}

/* ==========================================================================
 * 公開控制介面
 * ========================================================================== */

export function unlockAudio() {
  ensureAudioContext();
}

export function setAudioPack(packId) {
  if (packId) activePackId = packId;
}

export function getAudioSettings() {
  return { muted: isMuted, volume: masterVolume, packId: activePackId };
}

export function setMuted(muted) {
  isMuted = Boolean(muted);
  try {
    localStorage.setItem(STORAGE_KEY_MUTE, isMuted ? '1' : '0');
  } catch (_) {}
}

export function setMasterVolume(vol) {
  masterVolume = Math.max(0, Math.min(1, Number(vol) || 0));
  try {
    localStorage.setItem(STORAGE_KEY_VOL, String(masterVolume));
  } catch (_) {}
}

/**
 * 語意化音效播放介面
 * @param {'place'|'vanish'|'clock_warn'|'win'|'blunder'|'match_found'|'ui_click'} eventName
 * @param {{ seatIdx?: number }} opts
 */
export function play(eventName, opts = {}) {
  if (isMuted || masterVolume <= 0) return;
  synthesizeEvent(activePackId, eventName, opts);
}

/**
 * 商店試聽指定聲學套件（不受當前已裝備套件限制）
 */
export function previewPack(packId, eventName = 'place') {
  if (isMuted || masterVolume <= 0) return;
  synthesizeEvent(packId || 'audio_crystal', eventName, { seatIdx: 0 });
}

/* ==========================================================================
 * 核心波形合成管線
 * ========================================================================== */

function playTone(audioCtx, { type = 'sine', freqStart = 440, freqEnd = null, duration = 0.12, gain = 0.25, delay = 0 }) {
  const t0 = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, t0);
  if (freqEnd !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + duration);
  }

  const peak = Math.max(0.001, gain * masterVolume);
  g.gain.setValueAtTime(0.001, t0);
  g.gain.linearRampToValueAtTime(peak, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0008, t0 + duration);

  osc.connect(g);
  g.connect(audioCtx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

function playNoiseBurst(audioCtx, { filterType = 'bandpass', freq = 1200, q = 2, duration = 0.05, gain = 0.2, delay = 0 }) {
  if (!noiseBuffer) return;
  const t0 = audioCtx.currentTime + delay;
  const src = audioCtx.createBufferSource();
  src.buffer = noiseBuffer;

  const filter = audioCtx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(freq, t0);
  filter.Q.setValueAtTime(q, t0);

  const g = audioCtx.createGain();
  const peak = Math.max(0.001, gain * masterVolume);
  g.gain.setValueAtTime(peak, t0);
  g.gain.exponentialRampToValueAtTime(0.0008, t0 + duration);

  src.connect(filter);
  filter.connect(g);
  g.connect(audioCtx.destination);
  src.start(t0);
  src.stop(t0 + duration + 0.01);
}

function synthesizeEvent(packId, eventName, opts = {}) {
  const audioCtx = ensureAudioContext();
  if (!audioCtx) return;

  const seatIdx = Number(opts.seatIdx) || 0;
  // 不同座位微調音高，三人局聽聲音即可分辨輪次
  const seatPitchRatio = seatIdx === 0 ? 1 : seatIdx === 1 ? 1.12 : 1.26;

  if (eventName === 'place') {
    vibrate(12);
    if (packId === 'audio_wood') {
      playTone(audioCtx, { type: 'sine', freqStart: 220 * seatPitchRatio, freqEnd: 95, duration: 0.09, gain: 0.35 });
      playNoiseBurst(audioCtx, { filterType: 'bandpass', freq: 950, q: 1.8, duration: 0.035, gain: 0.28 });
    } else if (packId === 'audio_shutter') {
      playNoiseBurst(audioCtx, { filterType: 'highpass', freq: 2400, q: 1, duration: 0.02, gain: 0.25, delay: 0 });
      playNoiseBurst(audioCtx, { filterType: 'highpass', freq: 1800, q: 1, duration: 0.025, gain: 0.22, delay: 0.025 });
      playTone(audioCtx, { type: 'square', freqStart: 520 * seatPitchRatio, freqEnd: 240, duration: 0.04, gain: 0.1 });
    } else if (packId === 'audio_analog') {
      playTone(audioCtx, { type: 'sawtooth', freqStart: 320 * seatPitchRatio, freqEnd: 280 * seatPitchRatio, duration: 0.14, gain: 0.14 });
      playTone(audioCtx, { type: 'triangle', freqStart: 640 * seatPitchRatio, freqEnd: 600 * seatPitchRatio, duration: 0.12, gain: 0.16 });
    } else {
      // audio_crystal (預設)
      playTone(audioCtx, { type: 'triangle', freqStart: 660 * seatPitchRatio, duration: 0.11, gain: 0.24 });
      playTone(audioCtx, { type: 'sine', freqStart: 1320 * seatPitchRatio, duration: 0.08, gain: 0.1 });
    }
    return;
  }

  if (eventName === 'vanish') {
    if (packId === 'audio_wood') {
      playNoiseBurst(audioCtx, { filterType: 'lowpass', freq: 650, q: 1, duration: 0.09, gain: 0.18 });
    } else if (packId === 'audio_shutter') {
      playTone(audioCtx, { type: 'sine', freqStart: 420, freqEnd: 160, duration: 0.08, gain: 0.14 });
    } else if (packId === 'audio_analog') {
      playTone(audioCtx, { type: 'triangle', freqStart: 380, freqEnd: 140, duration: 0.18, gain: 0.16 });
    } else {
      playTone(audioCtx, { type: 'sine', freqStart: 540, freqEnd: 260, duration: 0.13, gain: 0.14 });
    }
    return;
  }

  if (eventName === 'clock_warn') {
    const now = performance.now();
    if (now - lastClockWarnAt < 900) return;
    lastClockWarnAt = now;
    playTone(audioCtx, { type: 'sine', freqStart: 880, duration: 0.06, gain: 0.16 });
    return;
  }

  if (eventName === 'win') {
    vibrate([25, 40, 45]);
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5-E5-G5-C6
    notes.forEach((f, idx) => {
      playTone(audioCtx, { type: 'triangle', freqStart: f, duration: 0.28, gain: 0.2, delay: idx * 0.07 });
    });
    return;
  }

  if (eventName === 'blunder') {
    vibrate([30, 30, 30]);
    playTone(audioCtx, { type: 'sawtooth', freqStart: 210, freqEnd: 130, duration: 0.22, gain: 0.18 });
    return;
  }

  if (eventName === 'match_found') {
    vibrate([20, 30, 20]);
    playTone(audioCtx, { type: 'sine', freqStart: 587.33, duration: 0.14, gain: 0.22, delay: 0 });
    playTone(audioCtx, { type: 'sine', freqStart: 880, duration: 0.22, gain: 0.24, delay: 0.11 });
    return;
  }

  if (eventName === 'ui_click') {
    playTone(audioCtx, { type: 'sine', freqStart: 740, duration: 0.035, gain: 0.09 });
  }
}
