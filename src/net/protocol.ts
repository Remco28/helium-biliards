/**
 * Serverless P2P protocol rules decoupled from `trystero` so every rule and
 * untrusted-message validator can be unit tested deterministically (`D-008`).
 * Mirrors the proven room-code + Lamport-stamp pattern from `~/Projects/crokinole`.
 */

import type { GameState } from '../game/rules';
import { DEFAULT_TABLE_GEOMETRY, type TableGeometry } from '../physics/types';

// Alphabet avoids look-alike characters (0/O, 1/I/L) so invite codes read cleanly aloud.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

export const MAX_SEQ = 1_000_000_000;
export const MAX_SEQ_JUMP = 1_000;

export function makeTableCode(
  random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n)),
): string {
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let code = '';
  while (code.length < CODE_LENGTH) {
    for (const byte of random(CODE_LENGTH)) {
      if (byte < limit && code.length < CODE_LENGTH) {
        code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
      }
    }
  }
  return code;
}

export const isTableCode = (value: string) => CODE_PATTERN.test(value);
export const formatTableCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
export const tableHash = (code: string) => `#table=${formatTableCode(code)}`;

export function tableFromHash(hash: string): string | null {
  const match = /^#?table=([A-Za-z0-9-]+)$/.exec(hash.trim());
  if (!match) return null;
  const code = match[1].replace(/-/g, '').toUpperCase();
  return isTableCode(code) ? code : null;
}

/** Assign the 2 active seats in arrival order (host first); extra peers spectate. */
export function assignSeats(members: readonly string[]): [string, string] | null {
  const unique = [...new Set(members)];
  if (unique.length < 2) return null;
  return [unique[0], unique[1]];
}

/** Lamport stamp: higher sequence wins; equal sequences break ties lexicographically. */
export interface Stamp {
  seq: number;
  from: string;
}
export const ZERO_STAMP: Stamp = { seq: 0, from: '' };
export const isNewer = (incoming: Stamp, local: Stamp, maxJump = MAX_SEQ_JUMP): boolean => {
  if (!Number.isSafeInteger(incoming.seq) || incoming.seq < 0 || incoming.seq > MAX_SEQ) return false;
  if (incoming.seq > local.seq + maxJump) return false;
  return incoming.seq > local.seq || (incoming.seq === local.seq && incoming.from > local.from);
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
// Bounded safe integer prevents sequence-poisoning (`1e25 + 1 === 1e25` or `MAX_SAFE_INTEGER` stick).
const natural = (v: unknown): v is number =>
  finite(v) && Number.isSafeInteger(v) && v >= 0 && v <= MAX_SEQ;
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const userId = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 200;

export const MAX_CUE_SPEED_MPS = 12;
export const MAX_ELEVATION_RAD = 1.48;
export const MAX_MATCH_LENGTH = 200_000;

export interface ShotMessage {
  seq: number;
  aimRad: number;
  elevationRad: number;
  offsetA: number;
  offsetB: number;
  cueSpeedMps: number;
  calledBallId: number | null;
  calledPocketId: number | null;
}

export function readShotMessage(v: unknown): ShotMessage | null {
  if (!record(v) || !natural(v.seq)) return null;
  if (!['aimRad', 'elevationRad', 'offsetA', 'offsetB', 'cueSpeedMps'].every((k) => finite(v[k]))) {
    return null;
  }
  const aimRad = v.aimRad as number;
  const elevationRad = v.elevationRad as number;
  const offsetA = v.offsetA as number;
  const offsetB = v.offsetB as number;
  const cueSpeedMps = v.cueSpeedMps as number;

  if (Math.abs(aimRad) > Math.PI * 4) return null;
  if (elevationRad < 0 || elevationRad > MAX_ELEVATION_RAD) return null;
  if (offsetA * offsetA + offsetB * offsetB > 1.0 + 1e-6) return null;
  if (cueSpeedMps <= 0 || cueSpeedMps > MAX_CUE_SPEED_MPS) return null;

  const calledBallId =
    v.calledBallId === null || v.calledBallId === undefined
      ? null
      : natural(v.calledBallId) && v.calledBallId >= 1 && v.calledBallId <= 15
        ? v.calledBallId
        : null;
  if (v.calledBallId !== null && v.calledBallId !== undefined && calledBallId === null) return null;

  const calledPocketId =
    v.calledPocketId === null || v.calledPocketId === undefined
      ? null
      : natural(v.calledPocketId) && v.calledPocketId >= 0 && v.calledPocketId <= 5
        ? v.calledPocketId
        : null;
  if (v.calledPocketId !== null && v.calledPocketId !== undefined && calledPocketId === null) return null;

  return { seq: v.seq, aimRad, elevationRad, offsetA, offsetB, cueSpeedMps, calledBallId, calledPocketId };
}

export interface CuePlacement {
  seq: number;
  x: number;
  y: number;
}

export function readCuePlacement(
  v: unknown,
  table: TableGeometry = DEFAULT_TABLE_GEOMETRY,
): CuePlacement | null {
  if (!record(v) || !natural(v.seq) || !finite(v.x) || !finite(v.y)) return null;
  const hx = table.length * 0.5 - table.ballRadius;
  const hy = table.width * 0.5 - table.ballRadius;
  if (Math.abs(v.x) > hx + 1e-4 || Math.abs(v.y) > hy + 1e-4) return null;
  return { seq: v.seq, x: v.x, y: v.y };
}

/**
 * Deterministic 32-bit FNV-1a checksum over the ENTIRE canonical `GameState`
 * (balls quantized to 0.1 mm, plus turn, scores, groups, foulDebt, consecutiveFouls,
 * winner, break/BIH flags, targetPockets, config, and shotNumber).
 * Note: detects accidental cross-browser drift, NOT malicious cryptographic tampering.
 */
export function computeStateChecksum(state: GameState): string {
  const ballsCanon = [...state.balls]
    .sort((a, b) => a.id - b.id)
    .map(
      (b) =>
        `${b.id}:${Math.round(b.x * 1e6)},${Math.round(b.y * 1e6)},${Math.round((b.z ?? state.table.ballRadius) * 1e6)}`,
    )
    .join('|');
  const payload = [
    `v${state.schemaVersion}`,
    state.config.variant,
    state.config.callShot ? 1 : 0,
    state.config.targetScore,
    state.config.kitchenOnBreakScratch ? 1 : 0,
    state.config.threeFoulRule ? 1 : 0,
    `${Math.round(state.table.length * 1e6)},${Math.round(state.table.width * 1e6)},${Math.round(state.table.ballRadius * 1e6)},${Math.round(state.table.cushionNoseHeight * 1e6)},${Math.round(state.table.cornerPocketMouth * 1e6)},${Math.round(state.table.sidePocketMouth * 1e6)},${Math.round(state.table.cornerDropRadius * 1e6)},${Math.round(state.table.sideDropRadius * 1e6)}`,
    state.turn,
    state.isBreakShot ? 1 : 0,
    state.shotNumber,
    `${state.groups[0] ?? '-'},${state.groups[1] ?? '-'}`,
    `${state.scores[0]},${state.scores[1]}`,
    `${state.consecutiveFouls[0]},${state.consecutiveFouls[1]}`,
    `${state.foulDebt[0]},${state.foulDebt[1]}`,
    state.ballInHand ? 1 : 0,
    state.ballInHandKitchenOnly ? 1 : 0,
    `${state.targetPockets[0]},${state.targetPockets[1]}`,
    state.winner ?? '-',
    ballsCanon,
  ].join(';');

  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Authoritative post-shot settled-state sync message preventing cross-browser drift. */
export interface Sync {
  seq: number;
  seats: [string, string];
  match: string;
  checksum: string;
}

export function readSync(v: unknown): Sync | null {
  if (!record(v) || !natural(v.seq)) return null;
  if (typeof v.match !== 'string' || v.match.length > MAX_MATCH_LENGTH) return null;
  if (
    !Array.isArray(v.seats) ||
    v.seats.length !== 2 ||
    !v.seats.every(userId) ||
    v.seats[0] === v.seats[1]
  ) {
    return null;
  }
  if (typeof v.checksum !== 'string' || !/^[0-9a-f]{8}$/.test(v.checksum)) return null;
  return {
    seq: v.seq,
    seats: [v.seats[0], v.seats[1]],
    match: v.match,
    checksum: v.checksum,
  };
}
