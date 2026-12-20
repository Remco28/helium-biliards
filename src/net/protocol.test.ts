import { describe, expect, it } from 'vitest';
import { createMatch } from '../game/rules';
import {
  assignSeats,
  computeStateChecksum,
  formatTableCode,
  isNewer,
  isTableCode,
  makeTableCode,
  readCuePlacement,
  readShotMessage,
  readSync,
  tableFromHash,
  tableHash,
} from './protocol';

describe('table codes & URL fragments', () => {
  it('generates valid unambiguous codes and parses invite hashes', () => {
    const code = makeTableCode();
    expect(isTableCode(code)).toBe(true);
    expect(formatTableCode(code)).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(tableFromHash(tableHash(code))).toBe(code);
    expect(tableFromHash('#table=0000-IIII')).toBeNull();
    expect(tableFromHash('#other=ABCD-EFGH')).toBeNull();
  });
});

describe('seats, bounded Lamport stamps, and full-state checksums', () => {
  it('assigns two unique player seats and rejects unsafe sequence jumps', () => {
    expect(assignSeats(['host'])).toBeNull();
    expect(assignSeats(['host', 'host'])).toBeNull();
    expect(assignSeats(['host', 'guest', 'watcher'])).toEqual(['host', 'guest']);
    expect(isNewer({ seq: 2, from: 'a' }, { seq: 1, from: 'z' })).toBe(true);
    expect(isNewer({ seq: 2, from: 'b' }, { seq: 2, from: 'a' })).toBe(true);
    expect(isNewer({ seq: 2, from: 'a' }, { seq: 2, from: 'b' })).toBe(false);
    expect(isNewer({ seq: 1e25, from: 'a' }, { seq: 1, from: 'b' })).toBe(false);
    expect(isNewer({ seq: 5000, from: 'a' }, { seq: 1, from: 'b' })).toBe(false);
  });

  it('produces full-state deterministic checksums sensitive to balls, turn, scores & foulDebt', () => {
    const base = createMatch('8-ball');
    const h0 = computeStateChecksum(base);
    expect(h0).toMatch(/^[0-9a-f]{8}$/);
    expect(computeStateChecksum({ ...base, turn: 1 })).not.toBe(h0);
    expect(computeStateChecksum({ ...base, scores: [1, 0] })).not.toBe(h0);
    expect(computeStateChecksum({ ...base, foulDebt: [1, 0] })).not.toBe(h0);
    expect(computeStateChecksum({ ...base, table: { ...base.table, ballRadius: 0.03 } })).not.toBe(h0);
    // R3-7: ball height z must affect checksum!
    const liftedBalls = base.balls.map((b, i) => (i === 0 ? { ...b, z: 0.15 } : b));
    expect(computeStateChecksum({ ...base, balls: liftedBalls })).not.toBe(h0);
    expect(computeStateChecksum({ ...base, balls: [...base.balls].reverse() })).toBe(h0);
  });
});

describe('untrusted P2P message validation', () => {
  it('accepts valid shots and rejects impossible/poisoned payloads', () => {
    expect(
      readShotMessage({
        seq: 1,
        aimRad: 0.3,
        elevationRad: 0.1,
        offsetA: 0.3,
        offsetB: -0.2,
        cueSpeedMps: 2.5,
        calledBallId: 8,
        calledPocketId: 5,
      }),
    ).not.toBeNull();
    expect(readShotMessage({ seq: 1e25, aimRad: 0, elevationRad: 0, offsetA: 0, offsetB: 0, cueSpeedMps: 2 })).toBeNull();
    expect(readShotMessage({ seq: 1, aimRad: NaN, elevationRad: 0, offsetA: 0, offsetB: 0, cueSpeedMps: 2 })).toBeNull();
    expect(readShotMessage({ seq: 1, aimRad: 0, elevationRad: 0, offsetA: 0.8, offsetB: 0.8, cueSpeedMps: 2 })).toBeNull();
    expect(readShotMessage({ seq: 1, aimRad: 0, elevationRad: 0, offsetA: 0, offsetB: 0, cueSpeedMps: 99 })).toBeNull();
    expect(readShotMessage({ seq: 1, aimRad: 0, elevationRad: 0, offsetA: 0, offsetB: 0, cueSpeedMps: 2, calledPocketId: 9 })).toBeNull();
  });

  it('bounds cue placements and rejects duplicate seats in Sync', () => {
    expect(readCuePlacement({ seq: 1, x: -0.7, y: 0.2 })).not.toBeNull();
    expect(readCuePlacement({ seq: 1, x: 1.5, y: 0 })).toBeNull();
    expect(readSync({ seq: 3, seats: ['p1', 'p2'], match: '{}', checksum: 'deadbeef' })).not.toBeNull();
    expect(readSync({ seq: 3, seats: ['p1', 'p1'], match: '{}', checksum: 'deadbeef' })).toBeNull();
    expect(readSync({ seq: 3, seats: ['p1', 'p2'], match: '{}', checksum: 'bad' })).toBeNull();
  });
});
