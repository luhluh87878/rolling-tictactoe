/**
 * 部件六：參數化 Web Audio 合成音效引擎 (js/audio.js)
 * 版本：v3.6.0（統一單一 AudioContext 與 NoiseBuffer 供全 10 套聲學套件共用，修復 iOS 首聲鎖定）
 */

import { AUDIO_CATALOG, playEnvAudio } from './catalog_env.js';

const NEW_AUDIO_IDS = new Set(AUDIO_CATALOG.map((a) => a.id));
const STORAGE_KEY_MUTE = 'fifo5x5_audio_muted';
const STORAGE_KEY_VOL = 'fifo5x5_audio_volume';

let ctx = null;
let noiseBuffer = null;
let activePackId = 'audio_crystal';
let isMuted = false;
let masterVolume = 0.7;
let lastClockWarnAt = 0;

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
    const len = Math.floor(ctx.sampleRate * 0.25);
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

export function play(eventName, opts = {}) {
  if (isMuted || masterVolume <= 0) return;
  synthesizeEvent(activePackId, eventName, opts);
}

export function previewPack(packId, eventName = 'place', seatIdx = 0) {
  if (isMuted || masterVolume <= 0) return;
  synthesizeEvent(packId || 'audio_crystal', eventName, { seatIdx });
}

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

function synthesizeEvent(packId, eventName, opts = {}) {
  const audioCtx = ensureAudioContext();
  if (!audioCtx) return;

  const seatIdx = Number(opts.seatIdx) || 0;

  // 新版 10 套聲學套件共用同一個 AudioContext 與 noiseBuffer
  if (NEW_AUDIO_IDS.has(packId) && (eventName === 'place' || eventName === 'vanish' || eventName === 'win')) {
    if (eventName === 'place') vibrate(12);
    else if (eventName === 'win') vibrate([25, 40, 45]);
    playEnvAudio(packId, eventName, seatIdx, masterVolume, audioCtx, noiseBuffer);
    return;
  }

  const seatPitchRatio = seatIdx === 0 ? 1 : seatIdx === 1 ? 1.12 : 1.26;

  if (eventName === 'place') {
    vibrate(12);
    playTone(audioCtx, { type: 'triangle', freqStart: 660 * seatPitchRatio, duration: 0.11, gain: 0.24 });
    playTone(audioCtx, { type: 'sine', freqStart: 1320 * seatPitchRatio, duration: 0.08, gain: 0.1 });
    return;
  }

  if (eventName === 'vanish') {
    playTone(audioCtx, { type: 'sine', freqStart: 540, freqEnd: 260, duration: 0.13, gain: 0.14 });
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
    const notes = [523.25, 659.25, 783.99, 1046.5];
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
