import { describe, expect, it } from 'vitest';
import { createMatch } from './rules';
import {
  applyIncomingPlace,
  applyIncomingSync,
  buildPlaceMessage,
  buildShotMessage,
  buildSyncMessage,
  canLocalAct,
  createSyncSession,
  getMySeat,
  handlePeerJoined,
  rebindOpponentSeat,
  resolvePendingSync,
  validateIncomingShot,
} from './matchSync';

describe('matchSync P2P controller state machine', () => {
  it('assigns host to seat 0 and first remote peer to seat 1, keeping a 3rd peer as spectator', () => {
    const initial = createMatch('8-ball', ['Host', 'Guest']);
    const host0 = createSyncSession('ABCD2345', 'host-id', true, initial);
    const { nextState: host1, syncToSend } = handlePeerJoined(host0, 'guest-id');

    expect(syncToSend).not.toBeNull();
    expect(host1.seats).toEqual(['host-id', 'guest-id']);
    expect(getMySeat(host1)).toBe(0);
    expect(canLocalAct(host1)).toBe(true);

    // Guest receives initial Sync
    const guest0 = createSyncSession('ABCD2345', 'guest-id', false, null);
    const guestJoined = applyIncomingSync(guest0, syncToSend!, 'host-id');
    expect(guestJoined.applied).toBe(true);
    expect(getMySeat(guestJoined.state)).toBe(1);
    expect(canLocalAct(guestJoined.state)).toBe(false);

    // Third peer joins — seats MUST stay locked to [host-id, guest-id]
    const { nextState: host2, syncToSend: specSync } = handlePeerJoined(host1, 'spectator-id');
    expect(host2.seats).toEqual(['host-id', 'guest-id']);
    expect(specSync?.seats).toEqual(['host-id', 'guest-id']);

    const spec0 = createSyncSession('ABCD2345', 'spectator-id', false, null);
    const specJoined = applyIncomingSync(spec0, specSync!, 'host-id');
    expect(specJoined.applied).toBe(true);
    expect(getMySeat(specJoined.state)).toBe('spectator');
    expect(canLocalAct(specJoined.state)).toBe(false);

    // Spectator trying to overwrite state via Sync is rejected
    const forged = { ...specSync!, seq: specSync!.seq + 1 };
    const specAttack = applyIncomingSync(host2, forged, 'spectator-id');
    expect(specAttack.applied).toBe(false);
    expect(specAttack.reason).toMatch(/seated player/i);
  });

  it('enforces strict turn ownership and rejects replayed/out-of-range shots and placements', () => {
    const initial = createMatch('9-ball', ['P1', 'P2']);
    const host0 = createSyncSession('ABCD2345', 'p1', true, initial);
    const { nextState: host1, syncToSend } = handlePeerJoined(host0, 'p2');
    const guest1 = applyIncomingSync(
      createSyncSession('ABCD2345', 'p2', false, null),
      syncToSend!,
      'p1',
    ).state;

    // Host sends legal ball-in-hand placement behind head string
    const placed = buildPlaceMessage(host1, -0.7, 0.2);
    expect('message' in placed).toBe(true);
    if (!('message' in placed)) return;

    // Guest receives it cleanly
    const guest2 = applyIncomingPlace(guest1, placed.message, 'p1');
    expect(guest2.applied).toBe(true);

    // Replayed placement must be rejected
    const replay = applyIncomingPlace(guest2.state, placed.message, 'p1');
    expect(replay.applied).toBe(false);

    // Out-of-turn guest shot must be rejected by host
    const forgedShot = {
      seq: placed.message.seq + 1,
      aimRad: 0,
      elevationRad: 0,
      offsetA: 0,
      offsetB: 0,
      cueSpeedMps: 3.0,
      calledBallId: null,
      calledPocketId: null,
    };
    const badTurn = validateIncomingShot(host1, forgedShot, 'p2');
    expect(badTurn.ok).toBe(false);

    // Host sends valid shot; guest validates it, then rejects replay and excessive seq jumps
    const hostShot = buildShotMessage(placed.nextState, {
      aimRad: 0,
      elevationRad: 0,
      offsetA: 0,
      offsetB: 0,
      cueSpeedMps: 3.5,
      calledBallId: null,
      calledPocketId: null,
    });
    const okShot = validateIncomingShot(guest2.state, hostShot.message, 'p1');
    expect(okShot.ok).toBe(true);
    if (!okShot.ok) return;

    const dupShot = validateIncomingShot(okShot.state, hostShot.message, 'p1');
    expect(dupShot.ok).toBe(false);

    const jumpShot = validateIncomingShot(okShot.state, { ...hostShot.message, seq: hostShot.message.seq + 5000 }, 'p1');
    expect(jumpShot.ok).toBe(false);

    // Attempting buildShotMessage on guest's side throws because it's P1's turn
    expect(() =>
      buildShotMessage(okShot.state, {
        aimRad: 0,
        elevationRad: 0,
        offsetA: 0,
        offsetB: 0,
        cueSpeedMps: 2,
        calledBallId: null,
        calledPocketId: null,
      }),
    ).toThrow(/not your turn/i);
  });

  it('defers authoritative Sync during animation and reconciles checksum drift afterwards', () => {
    const initial = createMatch('8-ball', ['P1', 'P2']);
    const host0 = createSyncSession('ABCD2345', 'p1', true, initial);
    const { nextState: host1, syncToSend } = handlePeerJoined(host0, 'p2');
    const guest1 = applyIncomingSync(
      createSyncSession('ABCD2345', 'p2', false, null),
      syncToSend!,
      'p1',
    ).state;

    // Host settles shot with turn passed to P2 and modified score
    const hostAuthoritative = {
      ...initial,
      turn: 1 as const,
      isBreakShot: false,
      shotNumber: 1,
      ballInHand: false,
      ballInHandKitchenOnly: false,
      scores: [1, 0] as [number, number],
      lastSummary: 'Host potted solid.',
    };
    const { sync: authSync } = buildSyncMessage(host1, hostAuthoritative);

    // Corrupted checksum inside Sync must be rejected
    const badSync = applyIncomingSync(guest1, { ...authSync, checksum: '00000000' }, 'p1', true);
    expect(badSync.applied).toBe(false);
    expect(badSync.deferred).toBe(false);

    // Valid Sync received mid-animation is deferred (does not snap match mid-shot)
    const deferred = applyIncomingSync(guest1, authSync, 'p1', true);
    expect(deferred.applied).toBe(false);
    expect(deferred.deferred).toBe(true);
    expect(deferred.state.match?.shotNumber).toBe(0);

    // Suppose guest's local simulation drifted slightly (scores [0, 0])
    const driftedLocal = { ...hostAuthoritative, scores: [0, 0] as [number, number] };
    const reconciled = resolvePendingSync(deferred.state, driftedLocal);
    expect(reconciled.reconciled).toBe(true);
    expect(reconciled.drifted).toBe(true);
    expect(reconciled.state.match?.scores).toEqual([1, 0]);
    expect(reconciled.state.lastDriftNotice).toMatch(/Synced table state/i);

    // When checksums match cleanly, drifted=false
    const deferredClean = applyIncomingSync(guest1, authSync, 'p1', true);
    const clean = resolvePendingSync(deferredClean.state, hostAuthoritative);
    expect(clean.reconciled).toBe(true);
    expect(clean.drifted).toBe(false);
    expect(clean.state.lastDriftNotice).toBeNull();
  });

  it('prevents mid-match seat reassignment from an already-seated peer', () => {
    const initial = createMatch('10-ball', ['P1', 'P2']);
    const host0 = createSyncSession('ABCD2345', 'p1', true, initial);
    const { nextState: host1, syncToSend } = handlePeerJoined(host0, 'p2');
    const badSeats = { ...syncToSend!, seq: syncToSend!.seq + 1, seats: ['p2', 'p1'] as [string, string] };
    const res = applyIncomingSync(host1, badSeats, 'p2');
    expect(res.applied).toBe(false);
    expect(res.reason).toMatch(/locked/i);
  });

  it('supports symmetric non-host catch-up reply, bootstrap seq > 1000, duplicate silent no-op, and rebind/regression guards', () => {
    const initial = createMatch('8-ball', ['P1', 'P2']);
    const host0 = createSyncSession('ABCD2345', 'p1', true, initial);
    const { nextState: host1, syncToSend } = handlePeerJoined(host0, 'p2');
    const guest1 = applyIncomingSync(
      createSyncSession('ABCD2345', 'p2', false, null),
      syncToSend!,
      'p1',
    ).state;

    // Non-host seated peer replies with current Sync on join without bumping seq
    const seqBefore = guest1.stamp.seq;
    const reply = handlePeerJoined(guest1, 'p1-reloaded');
    expect(reply.syncToSend).not.toBeNull();
    expect(reply.nextState.stamp.seq).toBe(seqBefore);
    expect(reply.syncToSend!.seats).toEqual(['p1', 'p2']);

    // Unseated peer bootstraps even when match seq > MAX_SEQ_JUMP (1000)
    const highSeqSync = { ...reply.syncToSend!, seq: 1500 };
    const bootstrapped = applyIncomingSync(
      createSyncSession('ABCD2345', 'p1', false, null),
      highSeqSync,
      'p2',
    );
    expect(bootstrapped.applied).toBe(true);
    expect(getMySeat(bootstrapped.state)).toBe(0);

    // Duplicate Sync with identical seats + checksum is a silent no-op (no lastRejected)
    const dup = applyIncomingSync(host1, syncToSend!, 'p2');
    expect(dup.applied).toBe(false);
    expect(dup.state.lastRejected).toBeNull();

    // Human-approved opponent seat rebind succeeds when old opponent is absent, fails if still present.
    // Note: Trystero omits `self` from `connectedMembers`, so never include receiver ID in the array.
    const rebound = rebindOpponentSeat(guest1, 'p1-new');
    expect(rebound.sync.seats).toEqual(['p1-new', 'p2']);
    const hostWithOppPresent = applyIncomingSync(
      host1,
      rebound.sync,
      'p2',
      false,
      ['p2', 'p1-new'],
    );
    expect(hostWithOppPresent.applied).toBe(false);
    expect(hostWithOppPresent.reason).toMatch(/locked/i);

    // Crafted seat-hijack where p2 tries to replace host p1's own seat MUST be rejected even though p1 is not in `connectedMembers`.
    const hijack = { ...rebound.sync, seats: ['sock', 'p2'] as [string, string] };
    const blockedHijack = applyIncomingSync(host1, hijack, 'p2', false, ['p2']);
    expect(blockedHijack.applied).toBe(false);
    expect(blockedHijack.reason).toMatch(/locked/i);

    const newHost = applyIncomingSync(
      createSyncSession('ABCD2345', 'p1-new', false, null),
      rebound.sync,
      'p2',
      false,
      ['p2'],
    );
    expect(newHost.applied).toBe(true);
    expect(getMySeat(newHost.state)).toBe(0);

    // Mid-game unilateral shotNumber regression is rejected while winner === null
    const shot5 = { ...initial, shotNumber: 5, isBreakShot: false };
    const hostAt5 = buildSyncMessage(host1, shot5).nextState;
    const regressedSync = buildSyncMessage(guest1, { ...initial, shotNumber: 0 }).sync;
    const blocked = applyIncomingSync(hostAt5, { ...regressedSync, seq: hostAt5.stamp.seq + 1 }, 'p2');
    expect(blocked.applied).toBe(false);
    expect(blocked.reason).toMatch(/reset|regression/i);
  });
});
