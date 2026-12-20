/**
 * Pure, deterministic state machine for serverless P2P Full Game match sync (`D-008`, `docs/design.md` §9).
 * Enforces seat ownership, turn authorization, bounded Lamport replay rejection, spectator safety,
 * symmetric seated catch-up, mid-game rematch protection, human-approved seat rebind, and
 * authoritative post-shot checksum reconciliation — cleanly unit-testable without WebRTC.
 */

import {
  applyBallInHand,
  parseGameState,
  serializeGameState,
  type GameState,
} from './rules';
import {
  computeStateChecksum,
  isNewer,
  MAX_SEQ,
  ZERO_STAMP,
  type CuePlacement,
  type ShotMessage,
  type Stamp,
  type Sync,
} from '../net/protocol';

export interface MatchSyncState {
  code: string;
  myId: string;
  isHost: boolean;
  seats: [string, string] | null;
  stamp: Stamp;
  match: GameState | null;
  /** Validated authoritative Sync received mid-animation; reconciled cleanly when replay settles. */
  pendingSync: Sync | null;
  lastDriftNotice: string | null;
  lastRejected: string | null;
}

export type SeatRole = 0 | 1 | 'spectator' | 'unseated';

export function createSyncSession(
  code: string,
  myId: string,
  isHost: boolean,
  initialMatch: GameState | null,
): MatchSyncState {
  return {
    code,
    myId,
    isHost,
    seats: null,
    stamp: ZERO_STAMP,
    match: initialMatch,
    pendingSync: null,
    lastDriftNotice: null,
    lastRejected: null,
  };
}

export function getMySeat(state: MatchSyncState): SeatRole {
  if (!state.seats) return 'unseated';
  if (state.seats[0] === state.myId) return 0;
  if (state.seats[1] === state.myId) return 1;
  return 'spectator';
}

export function canLocalAct(state: MatchSyncState): boolean {
  if (!state.match || state.match.winner !== null) return false;
  const seat = getMySeat(state);
  return seat === 0 || seat === 1 ? seat === state.match.turn : false;
}

export function nextStamp(stamp: Stamp, myId: string): Stamp {
  return { seq: stamp.seq + 1, from: myId };
}

export function buildSyncMessage(
  state: MatchSyncState,
  matchOverride?: GameState,
  seatsOverride?: [string, string],
): { nextState: MatchSyncState; sync: Sync } {
  const match = matchOverride ?? state.match;
  const seats = seatsOverride ?? state.seats;
  if (!match || !seats) {
    throw new Error('Cannot build Sync message before seats and match are initialized.');
  }
  const stamp = nextStamp(state.stamp, state.myId);
  const serialized = serializeGameState(match);
  const sync: Sync = {
    seq: stamp.seq,
    seats: [seats[0], seats[1]],
    match: serialized,
    checksum: computeStateChecksum(match),
  };
  return {
    nextState: {
      ...state,
      seats: [seats[0], seats[1]],
      match,
      stamp,
      pendingSync: null,
      lastRejected: null,
    },
    sync,
  };
}

export function buildShotMessage(
  state: MatchSyncState,
  shot: Omit<ShotMessage, 'seq'>,
): { nextState: MatchSyncState; message: ShotMessage } {
  if (!canLocalAct(state)) {
    throw new Error('Cannot send shot when it is not your turn.');
  }
  const stamp = nextStamp(state.stamp, state.myId);
  return {
    nextState: { ...state, stamp, lastRejected: null },
    message: { seq: stamp.seq, ...shot },
  };
}

export function buildPlaceMessage(
  state: MatchSyncState,
  x: number,
  y: number,
): { nextState: MatchSyncState; message: CuePlacement; nextMatch: GameState } | { ok: false; reason: string } {
  if (!canLocalAct(state) || !state.match) {
    return { ok: false, reason: 'It is not your turn to place the cue ball.' };
  }
  const res = applyBallInHand(state.match, x, y);
  if (!res.ok) return res;
  const stamp = nextStamp(state.stamp, state.myId);
  return {
    nextState: { ...state, match: res.state, stamp, lastRejected: null },
    message: { seq: stamp.seq, x, y },
    nextMatch: res.state,
  };
}

/**
 * Symmetric catch-up (`SYNTHESIS.md` #1):
 * - Only `isHost` claims the initial two seats when `seats === null`.
 * - Once seats exist, ANY seated peer replies with their current `Sync` without bumping `seq`,
 *   so leaving/reloading/disconnecting either peer never permanently strands the match.
 * - Spectators never send `Sync`.
 */
export function handlePeerJoined(
  state: MatchSyncState,
  remoteUserId: string,
): { nextState: MatchSyncState; syncToSend: Sync | null } {
  if (!remoteUserId || remoteUserId === state.myId || !state.match) {
    return { nextState: state, syncToSend: null };
  }
  if (state.isHost && state.seats === null) {
    const built = buildSyncMessage(state, state.match, [state.myId, remoteUserId]);
    return { nextState: built.nextState, syncToSend: built.sync };
  }
  const role = getMySeat(state);
  if ((role === 0 || role === 1) && state.seats !== null) {
    const sync: Sync = {
      seq: Math.max(1, state.stamp.seq),
      seats: [state.seats[0], state.seats[1]],
      match: serializeGameState(state.match),
      checksum: computeStateChecksum(state.match),
    };
    return { nextState: state, syncToSend: sync };
  }
  return { nextState: state, syncToSend: null };
}

/**
 * Human-approved opponent seat rebind after a reload changes Trystero's ephemeral `userId`.
 * Preserves the approving player's own seat and match state verbatim.
 */
export function rebindOpponentSeat(
  state: MatchSyncState,
  newOpponentId: string,
): { nextState: MatchSyncState; sync: Sync } {
  const role = getMySeat(state);
  if ((role !== 0 && role !== 1) || !state.seats || !state.match) {
    throw new Error('Only a seated player can reassign the opponent seat.');
  }
  if (!newOpponentId || newOpponentId === state.myId) {
    throw new Error('Invalid opponent peer ID.');
  }
  const nextSeats: [string, string] =
    role === 0 ? [state.myId, newOpponentId] : [newOpponentId, state.myId];
  return buildSyncMessage(state, state.match, nextSeats);
}

export function applyIncomingSync(
  local: MatchSyncState,
  sync: Sync,
  from: string,
  isAnimating = false,
  connectedMembers?: readonly string[],
): { state: MatchSyncState; applied: boolean; deferred: boolean; reason?: string } {
  if (from === local.myId) {
    return { state: local, applied: false, deferred: false, reason: 'Ignored self Sync.' };
  }

  // Strictly reject spectators from overwriting an already-seated match.
  // Allow human-approved opponent seat rebind ONLY when sender keeps their own seat AND replaces an absent seat.
  let seatsChangedByRebind = false;
  if (local.seats !== null) {
    if (!local.seats.includes(from)) {
      return {
        state: { ...local, lastRejected: 'Ignored Sync from spectator.' },
        applied: false,
        deferred: false,
        reason: 'Sender is not a seated player.',
      };
    }
    const seatsDiffer = sync.seats[0] !== local.seats[0] || sync.seats[1] !== local.seats[1];
    if (seatsDiffer) {
      const senderIdx = local.seats[0] === from ? 0 : 1;
      const oppIdx = senderIdx === 0 ? 1 : 0;
      const senderKeptSeat = sync.seats[senderIdx] === from;
      const replacedId = local.seats[oppIdx];
      // Trystero omits `self` from `connectedMembers`, so never treat the receiver's own seat as absent.
      const oppAbsent =
        replacedId !== local.myId &&
        (!connectedMembers || !connectedMembers.includes(replacedId));
      const isMeRebound = sync.seats[oppIdx] === local.myId;
      if (!senderKeptSeat || (!oppAbsent && !isMeRebound)) {
        return {
          state: { ...local, lastRejected: 'Rejected unauthorized seat reassignment mid-match.' },
          applied: false,
          deferred: false,
          reason: 'Seats are already locked.',
        };
      }
      seatsChangedByRebind = true;
    }
  } else if (!sync.seats.includes(from)) {
    return {
      state: { ...local, lastRejected: 'Rejected invalid initial seats.' },
      applied: false,
      deferred: false,
      reason: 'Sender is not in claimed seats.',
    };
  }

  // Parse and verify checksum BEFORE sequence checks so identical catch-up Syncs are silent no-ops.
  const parsed = parseGameState(sync.match);
  if (!parsed) {
    return {
      state: { ...local, lastRejected: 'Rejected malformed GameState.' },
      applied: false,
      deferred: false,
      reason: 'Malformed GameState payload.',
    };
  }
  const computed = computeStateChecksum(parsed);
  if (computed !== sync.checksum) {
    return {
      state: { ...local, lastRejected: 'Rejected Sync with mismatched checksum.' },
      applied: false,
      deferred: false,
      reason: 'Checksum mismatch inside Sync payload.',
    };
  }

  // Silent no-op when both seated peers broadcast the exact same state on join/reconnect.
  if (
    local.match !== null &&
    local.seats !== null &&
    !seatsChangedByRebind &&
    computed === computeStateChecksum(local.match)
  ) {
    return {
      state: local.lastRejected ? { ...local, lastRejected: null } : local,
      applied: false,
      deferred: false,
    };
  }

  // Bootstrap exemption keyed on `local.seats === null` (reloaded guest / late spectator after >1,000 actions):
  // still requires bounded safe integer `0 <= seq <= MAX_SEQ` and verified checksum.
  const incomingStamp: Stamp = { seq: sync.seq, from };
  if (local.seats === null) {
    if (!Number.isSafeInteger(sync.seq) || sync.seq < 0 || sync.seq > MAX_SEQ) {
      return {
        state: { ...local, lastRejected: 'Rejected invalid Sync sequence number.' },
        applied: false,
        deferred: false,
        reason: 'Invalid sequence number.',
      };
    }
  } else if (!isNewer(incomingStamp, local.stamp)) {
    return {
      state: local,
      applied: false,
      deferred: false,
      reason: 'Stale sequence number.',
    };
  }

  // Block unilateral mid-game resets on receive (`P14`): shotNumber cannot regress while winner === null.
  if (
    local.match !== null &&
    local.match.winner === null &&
    parsed.shotNumber < local.match.shotNumber
  ) {
    return {
      state: { ...local, lastRejected: 'Blocked mid-game reset from opponent.' },
      applied: false,
      deferred: false,
      reason: 'Mid-game match reset rejected.',
    };
  }

  const seats: [string, string] =
    local.seats === null || seatsChangedByRebind
      ? [sync.seats[0], sync.seats[1]]
      : local.seats;

  if (isAnimating && local.match !== null && !seatsChangedByRebind) {
    return {
      state: {
        ...local,
        seats,
        stamp: incomingStamp,
        pendingSync: sync,
        lastRejected: null,
      },
      applied: false,
      deferred: true,
    };
  }

  return {
    state: {
      ...local,
      seats,
      match: parsed,
      stamp: incomingStamp,
      pendingSync: null,
      lastRejected: null,
    },
    applied: true,
    deferred: false,
  };
}

export function applyIncomingPlace(
  local: MatchSyncState,
  placement: CuePlacement,
  from: string,
): { state: MatchSyncState; applied: boolean; reason?: string } {
  if (!local.match || !local.seats) {
    return { state: local, applied: false, reason: 'Match not started.' };
  }
  const activeSeat = local.seats[local.match.turn];
  if (from !== activeSeat) {
    return {
      state: { ...local, lastRejected: 'Blocked out-of-turn placement.' },
      applied: false,
      reason: 'Sender is not the active player.',
    };
  }
  const incomingStamp: Stamp = { seq: placement.seq, from };
  if (!isNewer(incomingStamp, local.stamp)) {
    return {
      state: local,
      applied: false,
      reason: 'Stale or invalid sequence number.',
    };
  }
  const placed = applyBallInHand(local.match, placement.x, placement.y);
  if (!placed.ok) {
    return {
      state: { ...local, lastRejected: placed.reason },
      applied: false,
      reason: placed.reason,
    };
  }
  return {
    state: {
      ...local,
      match: placed.state,
      stamp: incomingStamp,
      lastRejected: null,
    },
    applied: true,
  };
}

export function validateIncomingShot(
  local: MatchSyncState,
  shot: ShotMessage,
  from: string,
): { state: MatchSyncState; ok: true } | { state: MatchSyncState; ok: false; reason: string } {
  if (!local.match || !local.seats) {
    return { state: local, ok: false, reason: 'Match not started.' };
  }
  if (local.match.winner !== null) {
    return { state: local, ok: false, reason: 'Match is already over.' };
  }
  const activeSeat = local.seats[local.match.turn];
  if (from !== activeSeat) {
    return {
      state: { ...local, lastRejected: 'Blocked out-of-turn shot.' },
      ok: false,
      reason: 'Sender is not the active player.',
    };
  }
  const incomingStamp: Stamp = { seq: shot.seq, from };
  if (!isNewer(incomingStamp, local.stamp)) {
    return {
      state: local,
      ok: false,
      reason: 'Stale or invalid sequence number.',
    };
  }
  return {
    state: {
      ...local,
      stamp: incomingStamp,
      lastRejected: null,
    },
    ok: true,
  };
}

/**
 * After a local shot finishes animating and `resolveShotOutcome` produces `settledLocal`,
 * reconcile against any validated `pendingSync` received from the shooter mid-animation.
 */
export function resolvePendingSync(
  local: MatchSyncState,
  settledLocal: GameState,
): { state: MatchSyncState; reconciled: boolean; drifted: boolean } {
  const pending = local.pendingSync;
  if (!pending) {
    return {
      state: { ...local, match: settledLocal },
      reconciled: false,
      drifted: false,
    };
  }
  const localHash = computeStateChecksum(settledLocal);
  if (localHash === pending.checksum) {
    return {
      state: {
        ...local,
        match: settledLocal,
        pendingSync: null,
        lastDriftNotice: null,
      },
      reconciled: true,
      drifted: false,
    };
  }
  const parsed = parseGameState(pending.match);
  if (!parsed) {
    return {
      state: { ...local, match: settledLocal, pendingSync: null },
      reconciled: false,
      drifted: false,
    };
  }
  return {
    state: {
      ...local,
      match: parsed,
      pendingSync: null,
      lastDriftNotice: `Synced table state with opponent (${localHash} → ${pending.checksum}).`,
    },
    reconciled: true,
    drifted: true,
  };
}
