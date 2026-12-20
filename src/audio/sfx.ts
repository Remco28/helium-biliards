/**
 * Real-audio Web Audio SFX & physics-driven foley engine (Round 6 locked selections).
 * Loads 48 kHz mono WAV assets from `public/audio/` via Vite `BASE_URL` (GitHub Pages safe),
 * caches decoded `AudioBuffer`s, routes through a gentle DynamicsCompressor anti-clip limiter,
 * persists mute state in localStorage, and safely no-ops when audio is blocked or muted.
 */

import type { SimEvent, SimResult } from '../physics/types';

export type LabSfxKind = 'stamp-ok' | 'stamp-bad' | 'stamp-mid' | 'ui' | 'chalk';

export type AudioAssetKey =
  | 'ui'
  | 'ok'
  | 'mid'
  | 'bad'
  | 'cueSoft'
  | 'cueFirm'
  | 'miscue'
  | 'clackClean'
  | 'clackBright'
  | 'cushion'
  | 'pocket'
  | 'chalk'
  | 'rackBreak';

const MUTE_KEY = 'helium-biliards:sfx-muted';
const BASE = ((import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/').replace(
  /\/?$/,
  '/',
);

const SFX_URLS: Record<AudioAssetKey, string> = {
  ui: `${BASE}audio/ui_phenolic_tick.wav`,
  ok: `${BASE}audio/ok_v2_clack_and_bell.wav`,
  mid: `${BASE}audio/mid_pocket_rattle.wav`,
  bad: `${BASE}audio/bad_miscue_real.wav`,
  cueSoft: `${BASE}audio/cue_strike_soft.wav`,
  cueFirm: `${BASE}audio/cue_strike_firm.wav`,
  miscue: `${BASE}audio/miscue_slip.wav`,
  clackClean: `${BASE}audio/ball_clack_clean.wav`,
  clackBright: `${BASE}audio/ball_clack_bright.wav`,
  cushion: `${BASE}audio/cushion_thud.wav`,
  pocket: `${BASE}audio/pocket_drop_full.wav`,
  chalk: `${BASE}audio/chalk_brush.wav`,
  rackBreak: `${BASE}audio/rack_break.wav`,
};

const AUDIO_EVENT_KINDS = new Set<SimEvent['kind']>([
  'cue_impact',
  'ball_ball',
  'ball_cushion',
  'pocket_drop',
]);

let audioCtx: AudioContext | null = null;
let limiter: DynamicsCompressorNode | null = null;
let preloadStarted = false;
let clackToggle = false;
let lastClackWallMs = 0;

const bufferCache = new Map<AudioAssetKey, AudioBuffer>();
const loadPromises = new Map<AudioAssetKey, Promise<AudioBuffer | null>>();

export function getSfxMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSfxMuted(muted: boolean): void {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

function getAudioContext(): { ctx: AudioContext; out: AudioNode } | null {
  try {
    if (typeof window === 'undefined') return null;
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return null;
    if (!audioCtx) {
      audioCtx = new AudioCtor();
      limiter = audioCtx.createDynamicsCompressor();
      limiter.threshold.value = -10;
      limiter.knee.value = 12;
      limiter.ratio.value = 8;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.09;
      limiter.connect(audioCtx.destination);
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }
    return { ctx: audioCtx, out: limiter ?? audioCtx.destination };
  } catch {
    return null;
  }
}

function loadAsset(key: AudioAssetKey): Promise<AudioBuffer | null> {
  const cached = bufferCache.get(key);
  if (cached) return Promise.resolve(cached);
  const existing = loadPromises.get(key);
  if (existing) return existing;

  const p = (async () => {
    try {
      const target = getAudioContext();
      if (!target) return null;
      const res = await fetch(SFX_URLS[key]);
      if (!res.ok) return null;
      const raw = await res.arrayBuffer();
      const buf = await target.ctx.decodeAudioData(raw);
      bufferCache.set(key, buf);
      return buf;
    } catch {
      return null;
    }
  })();
  loadPromises.set(key, p);
  return p;
}

/** Lazily warm all 13 WAV buffers so first cue strikes and clacks have zero latency. */
export function preloadPoolAudio(): void {
  if (preloadStarted || typeof window === 'undefined') return;
  preloadStarted = true;
  if (!getAudioContext()) return;
  (Object.keys(SFX_URLS) as AudioAssetKey[]).forEach((k) => {
    void loadAsset(k);
  });
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function playBuffer(
  key: AudioAssetKey,
  opts: { gain?: number; rateJitter?: number; baseRate?: number; waitIfLoading?: boolean } = {},
): void {
  if (getSfxMuted()) return;
  const target = getAudioContext();
  if (!target) return;
  preloadPoolAudio();

  const trigger = (buf: AudioBuffer) => {
    try {
      const src = target.ctx.createBufferSource();
      src.buffer = buf;
      const jitter = opts.rateJitter ?? 0;
      const rateRand = jitter > 0 ? 1 + (Math.random() * 2 - 1) * jitter : 1;
      src.playbackRate.value = clamp((opts.baseRate ?? 1) * rateRand, 0.72, 1.35);

      const gainNode = target.ctx.createGain();
      gainNode.gain.value = clamp(opts.gain ?? 0.75, 0.02, 1.0);

      src.connect(gainNode);
      gainNode.connect(target.out);
      src.start();
    } catch {
      // Never interrupt interactions if audio fails.
    }
  };

  const cached = bufferCache.get(key);
  if (cached) {
    trigger(cached);
    return;
  }
  const pending = loadAsset(key);
  if (opts.waitIfLoading) {
    void pending.then((buf) => {
      if (buf && !getSfxMuted()) trigger(buf);
    });
  }
}

export function playLabSfx(kind: LabSfxKind): void {
  if (getSfxMuted()) return;
  if (kind === 'ui') {
    playBuffer('ui', { gain: 0.45, rateJitter: 0.025 });
  } else if (kind === 'stamp-ok') {
    playBuffer('ok', { gain: 0.7, waitIfLoading: true });
  } else if (kind === 'stamp-mid') {
    playBuffer('mid', { gain: 0.65, waitIfLoading: true });
  } else if (kind === 'stamp-bad') {
    playBuffer('bad', { gain: 0.62, waitIfLoading: true });
  } else if (kind === 'chalk') {
    playBuffer('chalk', { gain: 0.6, rateJitter: 0.03, waitIfLoading: true });
  }
}

export interface FoleyContext {
  miscued: boolean;
  isBreakShot?: boolean;
  cueSpeedMps?: number;
  playbackSpeed?: number;
  rackBreakPlayed?: boolean;
}

/** Play real recorded foley for a single physics contact event, scaled gently by sqrt(energyLossJ). */
export function playFoleyEvent(event: SimEvent, ctx: FoleyContext): void {
  if (getSfxMuted()) return;
  const speed = ctx.playbackSpeed ?? 1;
  // Lightly weight pitch during slow-mo without cartoonish tape-warp.
  const baseRate = speed >= 0.9 ? 1.0 : clamp(0.86 + speed * 0.14, 0.85, 1.0);
  const energySqrt = Math.sqrt(Math.max(0, event.energyLossJ));

  if (event.kind === 'cue_impact') {
    if (ctx.miscued) {
      playBuffer('miscue', { gain: 0.85, rateJitter: 0.02, baseRate, waitIfLoading: true });
      return;
    }
    const firm = (ctx.cueSpeedMps ?? 0) >= 2.2 || event.energyLossJ >= 0.18;
    const gain = clamp(0.45 + energySqrt * 0.48, 0.42, 0.95);
    playBuffer(firm ? 'cueFirm' : 'cueSoft', {
      gain,
      rateJitter: 0.03,
      baseRate,
      waitIfLoading: true,
    });
    return;
  }

  if (event.kind === 'ball_ball') {
    if (ctx.isBreakShot && !ctx.rackBreakPlayed) {
      playBuffer('rackBreak', { gain: 0.9, rateJitter: 0.02, baseRate });
      return;
    }
    const nowMs = performance.now();
    if (nowMs - lastClackWallMs < 14) return;
    lastClackWallMs = nowMs;

    clackToggle = !clackToggle;
    const key: AudioAssetKey = clackToggle ? 'clackClean' : 'clackBright';
    const gain = clamp(0.18 + energySqrt * 0.72, 0.14, 0.92);
    playBuffer(key, { gain, rateJitter: 0.04, baseRate });
    return;
  }

  if (event.kind === 'ball_cushion') {
    const gain = clamp(0.2 + energySqrt * 0.65, 0.15, 0.85);
    playBuffer('cushion', { gain, rateJitter: 0.04, baseRate });
    return;
  }

  if (event.kind === 'pocket_drop') {
    playBuffer('pocket', { gain: 0.78, rateJitter: 0.03, baseRate });
  }
}

/**
 * Pure event-crossing helper for shot playback & scrubbing.
 * Clears `fired` on rewind, suppresses burst audio on large manual scrubs (> 0.25s),
 * and ensures `cue_impact` at `t === 0` always fires once when playback starts.
 */
export function collectCrossedAudioEvents(
  events: readonly SimEvent[],
  prevTime: number,
  nextTime: number,
  fired: Set<number>,
): SimEvent[] {
  if (nextTime < prevTime - 1e-6) {
    fired.clear();
    return [];
  }
  if (nextTime <= prevTime + 1e-9) return [];

  const isJumpScrub = nextTime - prevTime > 0.25;
  const toPlay: SimEvent[] = [];

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!AUDIO_EVENT_KINDS.has(ev.kind)) continue;
    const atStart = prevTime <= 0.002 && ev.time <= 0.002;
    const crossed = atStart || (ev.time > prevTime && ev.time <= nextTime);
    if (!crossed || fired.has(i)) continue;
    fired.add(i);
    if (!isJumpScrub) toPlay.push(ev);
  }
  return toPlay;
}

/** Helper to fire all newly crossed events in a `SimResult` using a per-playback tracker set. */
export function dispatchShotAudio(
  sim: SimResult,
  prevTime: number,
  nextTime: number,
  fired: Set<number>,
  opts: { isBreakShot?: boolean; cueSpeedMps?: number; playbackSpeed?: number },
): void {
  const crossed = collectCrossedAudioEvents(sim.events, prevTime, nextTime, fired);
  if (crossed.length === 0) return;

  let rackBreakPlayed = fired.has(-1);
  for (const ev of crossed) {
    if (ev.kind === 'ball_ball' && opts.isBreakShot && !rackBreakPlayed) {
      playFoleyEvent(ev, {
        miscued: sim.impact.miscued,
        isBreakShot: true,
        cueSpeedMps: opts.cueSpeedMps,
        playbackSpeed: opts.playbackSpeed,
        rackBreakPlayed: false,
      });
      rackBreakPlayed = true;
      fired.add(-1);
    } else {
      playFoleyEvent(ev, {
        miscued: sim.impact.miscued,
        isBreakShot: opts.isBreakShot,
        cueSpeedMps: opts.cueSpeedMps,
        playbackSpeed: opts.playbackSpeed,
        rackBreakPlayed: true,
      });
    }
  }
}
