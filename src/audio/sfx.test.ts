import { describe, expect, it } from 'vitest';
import { collectCrossedAudioEvents } from './sfx';
import type { SimEvent } from '../physics/types';

const SAMPLE_EVENTS: SimEvent[] = [
  { time: 0.0, kind: 'cue_impact', ballA: 0, ballB: null, pos: [-0.6, 0, 0.028], energyLossJ: 0.1 },
  { time: 0.12, kind: 'regime_change', ballA: 0, ballB: null, pos: [-0.2, 0, 0.028], energyLossJ: 0 },
  { time: 0.35, kind: 'ball_ball', ballA: 0, ballB: 1, pos: [0.2, 0, 0.028], energyLossJ: 0.08 },
  { time: 0.72, kind: 'ball_cushion', ballA: 1, ballB: null, pos: [1.2, 0.1, 0.028], energyLossJ: 0.15 },
  { time: 1.05, kind: 'pocket_drop', ballA: 1, ballB: null, pos: [1.27, 0.635, 0.028], energyLossJ: 0.4 },
];

describe('collectCrossedAudioEvents', () => {
  it('fires cue_impact once at playback start, skips regime_change, and fires contacts in order', () => {
    const fired = new Set<number>();
    const first = collectCrossedAudioEvents(SAMPLE_EVENTS, 0.0, 0.016, fired);
    expect(first.map((e) => e.kind)).toEqual(['cue_impact']);

    // Advancing slightly never re-fires cue_impact
    expect(collectCrossedAudioEvents(SAMPLE_EVENTS, 0.016, 0.2, fired)).toEqual([]);

    // Crossing ball_ball and ball_cushion in realistic playback steps (<= 0.25s)
    const mid1 = collectCrossedAudioEvents(SAMPLE_EVENTS, 0.2, 0.4, fired);
    expect(mid1.map((e) => e.kind)).toEqual(['ball_ball']);
    const mid2 = collectCrossedAudioEvents(SAMPLE_EVENTS, 0.6, 0.8, fired);
    expect(mid2.map((e) => e.kind)).toEqual(['ball_cushion']);

    // Crossing pocket_drop
    const end = collectCrossedAudioEvents(SAMPLE_EVENTS, 0.95, 1.15, fired);
    expect(end.map((e) => e.kind)).toEqual(['pocket_drop']);
  });

  it('clears fired markers on rewind so replayed shots sound again', () => {
    const fired = new Set<number>();
    expect(collectCrossedAudioEvents(SAMPLE_EVENTS, 0.0, 0.05, fired)).toHaveLength(1);
    expect(collectCrossedAudioEvents(SAMPLE_EVENTS, 0.25, 0.4, fired)).toHaveLength(1);

    // Rewind back to start clears history cleanly
    expect(collectCrossedAudioEvents(SAMPLE_EVENTS, 0.4, 0.0, fired)).toEqual([]);
    expect(collectCrossedAudioEvents(SAMPLE_EVENTS, 0.0, 0.02, fired).map((e) => e.kind)).toEqual([
      'cue_impact',
    ]);
  });

  it('suppresses burst playback on large manual scrubs (> 0.25s) while marking them passed', () => {
    const fired = new Set<number>();
    expect(collectCrossedAudioEvents(SAMPLE_EVENTS, 0.0, 0.9, fired)).toEqual([]);
    // Only pocket_drop after 0.9s remains armed
    const after = collectCrossedAudioEvents(SAMPLE_EVENTS, 0.9, 1.1, fired);
    expect(after.map((e) => e.kind)).toEqual(['pocket_drop']);
  });
});
