import { describe, expect, it } from 'vitest';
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
    expect(tableFromHash('#table=0000-IIII')).toBeNull(); // look-alike digits/letters rejected
    expect(tableFromHash('#other=ABCD-EFGH')).toBeNull();
  });
});

describe('seats, Lamport stamps, and checksums', () => {
  it('assigns exactly two player seats and breaks ties deterministically', () => {
    expect(assignSeats(['host'])).toBeNull();
    expect(assignSeats(['host', 'guest', 'watcher'])).toEqual(['host', 'guest']);
    expect(isNewer({ seq: 2, from: 'a' }, { seq: 1, from: 'z' })).toBe(true);
    expect(isNewer({ seq: 2, from: 'b' }, { seq: 2, from: 'a' })).toBe(true);
    expect(isNewer({ seq: 2, from: 'a' }, { seq: 2, from: 'b' })).toBe(false);
  });

  it('produces order-independent deterministic checksums sensitive to >0.1 mm shifts', () => {
    const a = computeStateChecksum([
      { id: 1, x: 0.25, y: 0.1 },
      { id: 0, x: -0.5, y: 0 },
    ]);
    const b = computeStateChecksum([
      { id: 0, x: -0.5, y: 0 },
      { id: 1, x: 0.25, y: 0.1 },
    ]);
    const c = computeStateChecksum([
      { id: 0, x: -0.501, y: 0 },
      { id: 1, x: 0.25, y: 0.1 },
    ]);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('untrusted P2P message validation', () => {
  it('accepts valid shots and rejects impossible/malformed payloads', () => {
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
    expect(readShotMessage({ seq: 1, aimRad: NaN, elevationRad: 0, offsetA: 0, offsetB: 0, cueSpeedMps: 2 })).toBeNull();
    expect(readShotMessage({ seq: 1, aimRad: 0, elevationRad: 0, offsetA: 0.8, offsetB: 0.8, cueSpeedMps: 2 })).toBeNull();
    expect(readShotMessage({ seq: 1, aimRad: 0, elevationRad: 0, offsetA: 0, offsetB: 0, cueSpeedMps: 99 })).toBeNull();
    expect(readShotMessage({ seq: 1, aimRad: 0, elevationRad: 0, offsetA: 0, offsetB: 0, cueSpeedMps: 2, calledPocketId: 9 })).toBeNull();
  });

  it('bounds cue placements to the 9 ft slate bed and validates Sync envelopes', () => {
    expect(readCuePlacement({ seq: 1, x: -0.7, y: 0.2 })).not.toBeNull();
    expect(readCuePlacement({ seq: 1, x: 1.5, y: 0 })).toBeNull();
    expect(readSync({ seq: 3, seats: ['p1', 'p2'], match: '{}', checksum: 'deadbeef' })).not.toBeNull();
    expect(readSync({ seq: 3, seats: ['p1'], match: '{}', checksum: 'deadbeef' })).toBeNull();
    expect(readSync({ seq: 3, seats: ['p1', 'p2'], match: '{}', checksum: 'bad' })).toBeNull();
  });
});
