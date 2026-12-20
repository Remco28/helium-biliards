import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { dispatchShotAudio, playLabSfx } from '../audio/sfx';
import type { CueShotConfig, TablePresetBall } from '../content/schema';
import { openTable, type OnlineTable } from '../net/online';
import {
  formatTableCode,
  isTableCode,
  makeTableCode,
  tableFromHash,
  tableHash,
  type ShotMessage,
} from '../net/protocol';
import type { PhysicsClient } from '../physics/physicsClient';
import type { SimResult } from '../physics/types';
import {
  applyIncomingPlace,
  applyIncomingSync,
  buildPlaceMessage,
  buildShotMessage,
  buildSyncMessage,
  createSyncSession,
  getMySeat,
  handlePeerJoined,
  resolvePendingSync,
  validateIncomingShot,
  type MatchSyncState,
  type SeatRole,
} from './matchSync';
import {
  applyBallInHand,
  buildInitialRack,
  createMatch,
  defaultRulesFor,
  resolveShotOutcome,
  type CalledShot,
  type GameRulesConfig,
  type GameState,
  type GameVariant,
} from './rules';

export type PlayMode = 'local' | 'online';
export type PickMode = 'aim' | 'place' | 'call';
export type OnlineStatus =
  | 'idle'
  | 'connecting'
  | 'waiting'
  | 'connected'
  | 'duplicate-tab'
  | 'error';

export interface StampPayload {
  kind: 'ok' | 'mid' | 'bad';
  label: 'DEAD-ON' | 'GRAZED' | 'OFF-MARK' | 'MISCUE' | 'SCRATCH';
  detail: string;
}

export const VARIANT_OPTIONS: Array<{ id: GameVariant; label: string; short: string }> = [
  { id: '8-ball', label: '8-Ball', short: '8-BALL' },
  { id: '9-ball', label: '9-Ball', short: '9-BALL' },
  { id: '10-ball', label: '10-Ball', short: '10-BALL' },
  { id: '14.1', label: '14.1 Straight Pool', short: '14.1' },
  { id: 'one-pocket', label: 'One-Pocket', short: '1-POCKET' },
  { id: 'bank-pool', label: 'Bank Pool', short: 'BANK' },
];

export const DEFAULT_GAME_CUE: CueShotConfig = {
  aimDeg: 0,
  elevationDeg: 0,
  offsetA: 0,
  offsetB: 0,
  speedMps: 3.4,
};

interface PendingShotMeta {
  isRemote: boolean;
  called: CalledShot;
  cue: CueShotConfig;
  matchSnapshot: GameState;
}

function normalizeCodeInput(raw: string): string | null {
  const cleaned = raw.trim().replace(/^#?table=/i, '').replace(/-/g, '').toUpperCase();
  return isTableCode(cleaned) ? cleaned : null;
}

function clearTableHashFromUrl(): void {
  if (typeof window === 'undefined') return;
  if (tableFromHash(window.location.hash)) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
}

function setTableHashInUrl(code: string): void {
  if (typeof window === 'undefined') return;
  const next = tableHash(code);
  if (window.location.hash !== next) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search + next);
  }
}

interface UseFullGameControllerOptions {
  active: boolean;
  pauseOpen: boolean;
  physicsClientRef: MutableRefObject<PhysicsClient | null>;
  initialInviteCode: string | null;
  onFireStamp: (verdict: StampPayload) => void;
  onClearStamp: () => void;
}

export function useFullGameController({
  active,
  pauseOpen,
  physicsClientRef,
  initialInviteCode,
  onFireStamp,
  onClearStamp,
}: UseFullGameControllerOptions) {
  const [mode, setMode] = useState<PlayMode>(initialInviteCode ? 'online' : 'local');
  const [variant, setVariant] = useState<GameVariant>('8-ball');
  const [playerNames, setPlayerNames] = useState<[string, string]>(['Player 1', 'Player 2']);
  const [ruleOverrides, setRuleOverrides] = useState<GameRulesConfig>(() => defaultRulesFor('8-ball'));

  const [match, setMatch] = useState<GameState | null>(null);
  const [cue, setCue] = useState<CueShotConfig>(DEFAULT_GAME_CUE);
  const [pickMode, setPickMode] = useState<PickMode>('place');
  const [calledBallId, setCalledBallId] = useState<number | null>(null);
  const [calledPocketId, setCalledPocketId] = useState<number | null>(null);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [guidesEnabled, setGuidesEnabled] = useState<boolean>(false);
  const [showPathGuide, setShowPathGuide] = useState<boolean>(true);
  const [showGeoGuide, setShowGeoGuide] = useState<boolean>(true);
  const [showVecGuide, setShowVecGuide] = useState<boolean>(false);

  // Active shot animation vs post-shot optional replay.
  const [activeSim, setActiveSim] = useState<SimResult | null>(null);
  const [lastSim, setLastSim] = useState<SimResult | null>(null);
  const [lastCue, setLastCue] = useState<CueShotConfig | null>(null);
  const [isReplayingLast, setIsReplayingLast] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playTime, setPlayTime] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [strokePullback, setStrokePullback] = useState(0);
  const [shotBusy, setShotBusy] = useState(false);

  // Online P2P state.
  const [codeInput, setCodeInput] = useState<string>(
    initialInviteCode ? formatTableCode(initialInviteCode) : '',
  );
  const [onlineCode, setOnlineCode] = useState<string | null>(null);
  const [onlineStatus, setOnlineStatus] = useState<OnlineStatus>('idle');
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [memberCount, setMemberCount] = useState<number>(0);
  const [seatRole, setSeatRole] = useState<SeatRole>('unseated');
  const [driftNotice, setDriftNotice] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  const tableRef = useRef<OnlineTable | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const tabIdRef = useRef<string>(
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`,
  );
  const openedAtRef = useRef<number>(Date.now());
  const syncStateRef = useRef<MatchSyncState | null>(null);
  const matchRef = useRef<GameState | null>(null);
  const modeRef = useRef<PlayMode>(mode);
  const activeSimRef = useRef<SimResult | null>(null);
  const isReplayingRef = useRef(false);
  const pendingShotRef = useRef<PendingShotMeta | null>(null);
  const shotRunIdRef = useRef(0);
  const shootTimerRef = useRef<number | null>(null);
  const rafRef = useRef(0);
  const lastFrameTsRef = useRef(0);
  const audioTimeRef = useRef(0);
  const firedAudioRef = useRef<Set<number>>(new Set());
  const lastShotMetaRef = useRef<{ isBreakShot: boolean; cueSpeedMps: number }>({
    isBreakShot: false,
    cueSpeedMps: DEFAULT_GAME_CUE.speedMps,
  });
  const finalizeRef = useRef<((sim: SimResult) => void) | null>(null);
  const remoteShotRef = useRef<((shot: ShotMessage, from: string) => void) | null>(null);

  matchRef.current = match;
  modeRef.current = mode;
  activeSimRef.current = activeSim;
  isReplayingRef.current = isReplayingLast;

  const commitSyncState = useCallback((next: MatchSyncState | null) => {
    syncStateRef.current = next;
    setSeatRole(next ? getMySeat(next) : 'unseated');
    setDriftNotice(next?.lastDriftNotice ?? null);
    if (next?.match) setMatch(next.match);
  }, []);

  const clearTimers = useCallback(() => {
    if (shootTimerRef.current !== null) {
      window.clearTimeout(shootTimerRef.current);
      shootTimerRef.current = null;
    }
    cancelAnimationFrame(rafRef.current);
  }, []);

  const selectVariant = useCallback((nextVariant: GameVariant) => {
    setVariant(nextVariant);
    setRuleOverrides(defaultRulesFor(nextVariant));
    setPlaceError(null);
  }, []);

  const closeNetwork = useCallback(async () => {
    if (bcRef.current) {
      bcRef.current.close();
      bcRef.current = null;
    }
    const tbl = tableRef.current;
    tableRef.current = null;
    if (tbl) {
      try {
        await tbl.leave();
      } catch {
        // Ignore teardown errors on closed relays.
      }
    }
    syncStateRef.current = null;
    setSeatRole('unseated');
    setOnlineCode(null);
    setMemberCount(0);
  }, []);

  const leaveMatch = useCallback(() => {
    shotRunIdRef.current += 1;
    clearTimers();
    pendingShotRef.current = null;
    setActiveSim(null);
    setLastSim(null);
    setLastCue(null);
    setIsReplayingLast(false);
    setIsPlaying(false);
    setPlayTime(0);
    setStrokePullback(0);
    setShotBusy(false);
    setCalledBallId(null);
    setCalledPocketId(null);
    setPlaceError(null);
    setOnlineError(null);
    setDriftNotice(null);
    setOnlineStatus('idle');
    setMatch(null);
    onClearStamp();
    clearTableHashFromUrl();
    void closeNetwork();
  }, [clearTimers, closeNetwork, onClearStamp]);

  // Clean up relays and channels when leaving Full Game or unmounting.
  useEffect(() => {
    if (!active) {
      shotRunIdRef.current += 1;
      clearTimers();
      void closeNetwork();
    }
  }, [active, clearTimers, closeNetwork]);

  useEffect(() => {
    return () => {
      clearTimers();
      void closeNetwork();
    };
  }, [clearTimers, closeNetwork]);

  // Finalize an animated live match shot into the next authoritative GameState.
  const finalizeLiveShot = useCallback(
    (sim: SimResult) => {
      const meta = pendingShotRef.current;
      pendingShotRef.current = null;
      setActiveSim(null);
      setLastSim(sim);
      setIsPlaying(false);
      setPlayTime(0);
      setStrokePullback(0);
      setShotBusy(false);

      if (!meta) return;
      const outcome = resolveShotOutcome(meta.matchSnapshot, sim, meta.called);
      setLastCue(meta.cue);

      // Update local state (and P2P sync/reconciliation).
      let settled = outcome.state;
      if (modeRef.current === 'online' && syncStateRef.current) {
        if (!meta.isRemote) {
          const syncNow = syncStateRef.current;
          if (syncNow.seats) {
            const { nextState, sync } = buildSyncMessage(syncNow, outcome.state);
            commitSyncState(nextState);
            const tbl = tableRef.current;
            if (tbl) {
              void tbl.sendSync(sync).catch((err) => {
                setOnlineError(err instanceof Error ? err.message : 'Failed to sync state.');
              });
            }
          } else {
            commitSyncState({ ...syncNow, match: outcome.state });
          }
        } else {
          const reconciled = resolvePendingSync(syncStateRef.current, outcome.state);
          settled = reconciled.state.match ?? outcome.state;
          commitSyncState(reconciled.state);
        }
      } else {
        setMatch(outcome.state);
      }

      // Compute verdict readout (Chalk & Felt terminology, Round 6).
      const mySeat = syncStateRef.current ? getMySeat(syncStateRef.current) : null;
      if (settled.winner !== null) {
        const lostOnline =
          modeRef.current === 'online' && (mySeat === 0 || mySeat === 1) && settled.winner !== mySeat;
        onFireStamp({
          kind: lostOnline ? 'bad' : 'ok',
          label: lostOnline ? 'OFF-MARK' : 'DEAD-ON',
          detail: settled.winReason ?? `${settled.players[settled.winner]} wins!`,
        });
        playLabSfx(lostOnline ? 'stamp-bad' : 'stamp-ok');
      } else if (outcome.scratched) {
        onFireStamp({
          kind: 'bad',
          label: 'SCRATCH',
          detail: outcome.foulReason ?? 'Cue ball scratched — ball-in-hand.',
        });
        playLabSfx('stamp-bad');
      } else if (sim.impact.miscued) {
        onFireStamp({
          kind: 'bad',
          label: 'MISCUE',
          detail: 'Tip slipped off the cue ball.',
        });
        playLabSfx('stamp-bad');
      } else if (outcome.foul) {
        onFireStamp({
          kind: 'bad',
          label: 'OFF-MARK',
          detail: outcome.foulReason ?? 'Foul — incoming player has ball-in-hand.',
        });
        playLabSfx('stamp-bad');
      } else if (outcome.pocketedObjectBalls.length > 0) {
        onFireStamp({
          kind: 'ok',
          label: 'DEAD-ON',
          detail: `Pocketed #${outcome.pocketedObjectBalls.join(', #')}.`,
        });
        playLabSfx('stamp-ok');
      } else {
        onFireStamp({
          kind: 'mid',
          label: 'GRAZED',
          detail: settled.lastSummary,
        });
        playLabSfx('stamp-mid');
      }

      setCalledBallId(null);
      setCalledPocketId(null);
      setPlaceError(null);
      setPickMode(settled.ballInHand ? 'place' : 'aim');
    },
    [commitSyncState, onFireStamp],
  );

  finalizeRef.current = finalizeLiveShot;

  // Smooth playback loop for live match shots AND optional Replay Last (with real pool foley).
  useEffect(() => {
    if (!isPlaying || !activeSim || pauseOpen) {
      cancelAnimationFrame(rafRef.current);
      return;
    }
    lastFrameTsRef.current = performance.now();
    const speed = isReplayingRef.current ? playbackSpeed : 1.0;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastFrameTsRef.current) / 1000);
      lastFrameTsRef.current = now;
      const prevT = audioTimeRef.current;
      const nextT = Math.min(activeSim.totalTime, prevT + dt * speed);
      audioTimeRef.current = nextT;
      dispatchShotAudio(activeSim, prevT, nextT, firedAudioRef.current, {
        isBreakShot: lastShotMetaRef.current.isBreakShot,
        cueSpeedMps: lastShotMetaRef.current.cueSpeedMps,
        playbackSpeed: speed,
      });
      setPlayTime(nextT);
      if (nextT >= activeSim.totalTime) {
        setIsPlaying(false);
        if (!isReplayingRef.current) {
          window.setTimeout(() => finalizeRef.current?.(activeSim), 0);
        }
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [isPlaying, activeSim, pauseOpen, playbackSpeed]);

  const runAndAnimateShot = useCallback(
    async (
      matchSnapshot: GameState,
      shotCue: CueShotConfig,
      called: CalledShot,
      isRemote: boolean,
    ) => {
      const client = physicsClientRef.current;
      if (!client) {
        setOnlineError('Physics engine is still loading.');
        return;
      }
      const runId = ++shotRunIdRef.current;
      clearTimers();
      onClearStamp();
      setPlaceError(null);
      setIsReplayingLast(false);
      setActiveSim(null);
      setShotBusy(true);
      setPlayTime(0);

      try {
        const sim = await client.simulate({
          balls: matchSnapshot.balls,
          cueBallId: 0,
          shot: {
            aimRad: (shotCue.aimDeg * Math.PI) / 180,
            elevationRad: (shotCue.elevationDeg * Math.PI) / 180,
            offsetA: shotCue.offsetA,
            offsetB: shotCue.offsetB,
            cueSpeedMps: shotCue.speedMps,
          },
          sampleHz: 120,
        });
        if (shotRunIdRef.current !== runId) return;
        pendingShotRef.current = { isRemote, called, cue: shotCue, matchSnapshot };
        lastShotMetaRef.current = {
          isBreakShot: matchSnapshot.isBreakShot,
          cueSpeedMps: shotCue.speedMps,
        };
        audioTimeRef.current = 0;
        firedAudioRef.current.clear();
        setActiveSim(sim);
        setStrokePullback(0.075);
        shootTimerRef.current = window.setTimeout(() => {
          shootTimerRef.current = null;
          setStrokePullback(0);
          setPlayTime(0.001);
          setIsPlaying(true);
        }, 140);
      } catch (err) {
        if (shotRunIdRef.current !== runId) return;
        setShotBusy(false);
        setOnlineError(err instanceof Error ? err.message : String(err));
      }
    },
    [physicsClientRef, clearTimers, onClearStamp],
  );

  const handleRemoteShot = useCallback(
    (shot: ShotMessage, from: string) => {
      const syncNow = syncStateRef.current;
      if (!syncNow) return;

      // Flush any previous live shot cleanly before executing the next validated turn shot.
      if (activeSimRef.current && pendingShotRef.current) {
        finalizeRef.current?.(activeSimRef.current);
      }

      const latest = syncStateRef.current;
      if (!latest || !latest.match) return;
      const check = validateIncomingShot(latest, shot, from);
      if (!check.ok) {
        commitSyncState(check.state);
        return;
      }
      commitSyncState(check.state);

      const shotCue: CueShotConfig = {
        aimDeg: (shot.aimRad * 180) / Math.PI,
        elevationDeg: (shot.elevationRad * 180) / Math.PI,
        offsetA: shot.offsetA,
        offsetB: shot.offsetB,
        speedMps: shot.cueSpeedMps,
      };
      const called: CalledShot = {
        ...(shot.calledBallId !== null ? { ballId: shot.calledBallId } : {}),
        ...(shot.calledPocketId !== null ? { pocketId: shot.calledPocketId } : {}),
      };
      setCue(shotCue);
      void runAndAnimateShot(latest.match, shotCue, called, true);
    },
    [commitSyncState, runAndAnimateShot],
  );

  remoteShotRef.current = handleRemoteShot;

  // Compute seat authorization cleanly for both Local and Online modes.
  const isMyTurn = useMemo(() => {
    if (!match || match.winner !== null) return false;
    if (mode === 'local') return true;
    if (onlineStatus === 'duplicate-tab') return false;
    return seatRole === 0 || seatRole === 1 ? seatRole === match.turn : false;
  }, [match, mode, onlineStatus, seatRole]);

  const startLocalMatch = useCallback(() => {
    shotRunIdRef.current += 1;
    clearTimers();
    void closeNetwork();
    clearTableHashFromUrl();
    const p1 = playerNames[0].trim() || 'Player 1';
    const p2 = playerNames[1].trim() || 'Player 2';
    const next = createMatch(variant, [p1, p2], ruleOverrides);
    setMode('local');
    setMatch(next);
    setActiveSim(null);
    setLastSim(null);
    setLastCue(null);
    setIsReplayingLast(false);
    setCue(DEFAULT_GAME_CUE);
    setCalledBallId(null);
    setCalledPocketId(null);
    setPlaceError(null);
    setOnlineError(null);
    setOnlineStatus('idle');
    setPickMode('place');
    onClearStamp();
    playLabSfx('ui');
  }, [clearTimers, closeNetwork, playerNames, variant, ruleOverrides, onClearStamp]);

  const connectOnlineTable = useCallback(
    async (isHost: boolean, explicitCode?: string) => {
      const targetCode = isHost ? makeTableCode() : normalizeCodeInput(explicitCode ?? codeInput);
      if (!targetCode) {
        setOnlineError('Enter a valid 8-character table code (no 0/O or 1/I/L).');
        setOnlineStatus('error');
        return;
      }

      shotRunIdRef.current += 1;
      clearTimers();
      await closeNetwork();
      onClearStamp();

      setMode('online');
      setOnlineCode(targetCode);
      setCodeInput(formatTableCode(targetCode));
      setTableHashInUrl(targetCode);
      setOnlineError(null);
      setOnlineStatus('connecting');
      setActiveSim(null);
      setLastSim(null);
      setIsReplayingLast(false);
      setCalledBallId(null);
      setCalledPocketId(null);
      setPlaceError(null);
      setGuidesEnabled(false);

      // Same-browser duplicate-tab detection via BroadcastChannel (`online.ts` note).
      openedAtRef.current = Date.now();
      let isDuplicate = false;
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel(`helium-biliards/table-${targetCode}`);
        bcRef.current = bc;
        bc.onmessage = (ev: MessageEvent<{ kind?: string; tabId?: string; openedAt?: number }>) => {
          const msg = ev.data;
          if (!msg || !msg.tabId || msg.tabId === tabIdRef.current) return;
          if (msg.kind === 'ping') {
            bc.postMessage({
              kind: 'pong',
              tabId: tabIdRef.current,
              openedAt: openedAtRef.current,
            });
          }
          const otherOlder =
            (msg.openedAt ?? Infinity) < openedAtRef.current ||
            ((msg.openedAt ?? Infinity) === openedAtRef.current && msg.tabId < tabIdRef.current);
          if (otherOlder && !isDuplicate) {
            isDuplicate = true;
            setOnlineStatus('duplicate-tab');
            setOnlineError(
              'Another tab in this browser is already open at this table. Use a different browser or device for P2P.',
            );
            const cur = tableRef.current;
            tableRef.current = null;
            if (cur) void cur.leave();
          }
        };
        bc.postMessage({
          kind: 'ping',
          tabId: tabIdRef.current,
          openedAt: openedAtRef.current,
        });
        // Give sibling tabs a brief beat to respond before dialing public Nostr relays.
        await new Promise((r) => window.setTimeout(r, 90));
        if (isDuplicate) return;
      }

      const p1 = playerNames[0].trim() || 'Host';
      const initialMatch = isHost ? createMatch(variant, [p1, 'Opponent'], ruleOverrides) : null;
      if (isHost && initialMatch) {
        setMatch(initialMatch);
        setPickMode('place');
      } else {
        setMatch(null);
      }

      try {
        const tbl = await openTable(targetCode, {
          onSync: (sync, from) => {
            const cur = syncStateRef.current;
            if (!cur) return;
            const animatingNow = Boolean(activeSimRef.current && pendingShotRef.current);
            const res = applyIncomingSync(cur, sync, from, animatingNow);
            if (res.applied || res.deferred || res.state.lastRejected) {
              commitSyncState(res.state);
            }
            if (res.applied) {
              setOnlineStatus('connected');
              setCue(DEFAULT_GAME_CUE);
              if (res.state.match?.ballInHand) setPickMode('place');
              else setPickMode('aim');
            }
          },
          onShot: (shot, from) => {
            remoteShotRef.current?.(shot, from);
          },
          onPlace: (placement, from) => {
            const cur = syncStateRef.current;
            if (!cur) return;
            const res = applyIncomingPlace(cur, placement, from);
            if (res.applied || res.state.lastRejected) {
              commitSyncState(res.state);
            }
          },
          onJoin: (userId, peerId) => {
            const cur = syncStateRef.current;
            if (!cur) return;
            const { nextState, syncToSend } = handlePeerJoined(cur, userId);
            commitSyncState(nextState);
            if (nextState.seats) setOnlineStatus('connected');
            if (syncToSend && tableRef.current) {
              void tableRef.current.sendSync(syncToSend, peerId).catch(() => {});
              // Also broadcast when seats lock initially so every peer stays in sync.
              if (cur.seats === null && nextState.seats !== null) {
                void tableRef.current.sendSync(syncToSend).catch(() => {});
              }
            }
          },
          onMembers: (members) => {
            setMemberCount(members.length);
            if (members.length > 0) setOnlineStatus('connected');
          },
          onProblem: (message) => {
            setOnlineError(message);
            setOnlineStatus('error');
          },
        });
        if (isDuplicate) {
          await tbl.leave();
          return;
        }
        tableRef.current = tbl;
        const session = createSyncSession(targetCode, tbl.self, isHost, initialMatch);
        commitSyncState(session);
        setOnlineStatus(isHost ? 'waiting' : 'connecting');
        playLabSfx('ui');
      } catch (err) {
        setOnlineError(err instanceof Error ? err.message : 'Could not open P2P table.');
        setOnlineStatus('error');
      }
    },
    [
      codeInput,
      clearTimers,
      closeNetwork,
      onClearStamp,
      playerNames,
      variant,
      ruleOverrides,
      commitSyncState,
    ],
  );

  const rematch = useCallback(() => {
    const cur = matchRef.current;
    if (!cur) return;
    shotRunIdRef.current += 1;
    clearTimers();
    pendingShotRef.current = null;
    onClearStamp();
    setActiveSim(null);
    setLastSim(null);
    setLastCue(null);
    setIsReplayingLast(false);
    setShotBusy(false);
    setCalledBallId(null);
    setCalledPocketId(null);
    setPlaceError(null);
    setCue(DEFAULT_GAME_CUE);
    setPickMode('place');

    const fresh = createMatch(cur.config.variant, cur.players, cur.config, cur.table);
    if (modeRef.current === 'online' && syncStateRef.current) {
      const syncNow = syncStateRef.current;
      if (syncNow.seats && (getMySeat(syncNow) === 0 || getMySeat(syncNow) === 1)) {
        const { nextState, sync } = buildSyncMessage(syncNow, fresh);
        commitSyncState(nextState);
        if (tableRef.current) {
          void tableRef.current.sendSync(sync).catch(() => {});
        }
      }
    } else {
      setMatch(fresh);
    }
    playLabSfx('ui');
  }, [clearTimers, onClearStamp, commitSyncState]);

  const placeCueBall = useCallback(
    (x: number, y: number) => {
      const cur = matchRef.current;
      if (!cur || !isMyTurn || shotBusy || activeSimRef.current) return;
      if (modeRef.current === 'online' && syncStateRef.current) {
        const res = buildPlaceMessage(syncStateRef.current, x, y);
        if ('ok' in res) {
          setPlaceError(res.reason);
          return;
        }
        setPlaceError(null);
        commitSyncState(res.nextState);
        if (tableRef.current) {
          void tableRef.current.sendPlace(res.message).catch(() => {});
        }
      } else {
        const res = applyBallInHand(cur, x, y);
        if (!res.ok) {
          setPlaceError(res.reason);
          return;
        }
        setPlaceError(null);
        setMatch(res.state);
      }
      playLabSfx('ui');
    },
    [isMyTurn, shotBusy, commitSyncState],
  );

  const aimTowardSpot = useCallback(
    (x: number, y: number) => {
      const cur = matchRef.current;
      if (!cur || !isMyTurn || shotBusy || activeSimRef.current) return;
      const cb = cur.balls.find((b) => b.id === 0);
      if (!cb) return;
      const dx = x - cb.x;
      const dy = y - cb.y;
      if (Math.hypot(dx, dy) < 0.01) return;
      const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
      setCue((c) => ({ ...c, aimDeg: Number(deg.toFixed(2)) }));
    },
    [isMyTurn, shotBusy],
  );

  const shoot = useCallback(() => {
    const cur = matchRef.current;
    if (!cur || !isMyTurn || shotBusy || (activeSimRef.current && !isReplayingRef.current)) return;

    const called: CalledShot = {
      ...(calledBallId !== null ? { ballId: calledBallId } : {}),
      ...(calledPocketId !== null ? { pocketId: calledPocketId } : {}),
    };

    if (modeRef.current === 'online' && syncStateRef.current) {
      try {
        const { nextState, message } = buildShotMessage(syncStateRef.current, {
          aimRad: (cue.aimDeg * Math.PI) / 180,
          elevationRad: (cue.elevationDeg * Math.PI) / 180,
          offsetA: cue.offsetA,
          offsetB: cue.offsetB,
          cueSpeedMps: cue.speedMps,
          calledBallId,
          calledPocketId,
        });
        commitSyncState(nextState);
        if (tableRef.current) {
          void tableRef.current.sendShot(message).catch((err) => {
            setOnlineError(err instanceof Error ? err.message : 'Failed to send shot.');
          });
        }
      } catch (err) {
        setOnlineError(err instanceof Error ? err.message : 'Cannot shoot right now.');
        return;
      }
    }

    void runAndAnimateShot(cur, cue, called, false);
  }, [isMyTurn, shotBusy, calledBallId, calledPocketId, cue, commitSyncState, runAndAnimateShot]);

  const startReplayLast = useCallback(() => {
    if (!lastSim || shotBusy || (activeSimRef.current && !isReplayingRef.current)) return;
    clearTimers();
    audioTimeRef.current = 0;
    firedAudioRef.current.clear();
    setIsReplayingLast(true);
    setActiveSim(lastSim);
    setPlayTime(0.001);
    setIsPlaying(true);
  }, [lastSim, shotBusy, clearTimers]);

  const scrubPlayTime = useCallback((nextT: number) => {
    if (nextT < audioTimeRef.current) firedAudioRef.current.clear();
    audioTimeRef.current = nextT;
    setPlayTime(nextT);
  }, []);

  const stopReplayLast = useCallback(() => {
    clearTimers();
    setIsPlaying(false);
    setIsReplayingLast(false);
    setActiveSim(null);
    setPlayTime(0);
  }, [clearTimers]);

  const copyInviteLink = useCallback(async () => {
    if (!onlineCode || typeof window === 'undefined') return;
    const url = `${window.location.origin}${window.location.pathname}${tableHash(onlineCode)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      setOnlineError(`Copy this link manually: ${url}`);
    }
  }, [onlineCode]);

  const previewRackBalls: TablePresetBall[] = useMemo(() => buildInitialRack(variant), [variant]);

  const displayedBalls: TablePresetBall[] = useMemo(() => {
    if (isReplayingLast && lastSim && lastSim.frames.length > 0) {
      return lastSim.frames[0].map((b) => ({ id: b.id, x: b.pos[0], y: b.pos[1] }));
    }
    return match ? match.balls : previewRackBalls;
  }, [isReplayingLast, lastSim, match, previewRackBalls]);

  const displayedCue: CueShotConfig = isReplayingLast && lastCue ? lastCue : cue;
  const isAnimatingLive = Boolean(activeSim && !isReplayingLast);

  return {
    mode,
    setMode,
    variant,
    selectVariant,
    playerNames,
    setPlayerNames,
    ruleOverrides,
    setRuleOverrides,
    match,
    cue,
    setCue,
    displayedBalls,
    displayedCue,
    pickMode,
    setPickMode,
    calledBallId,
    setCalledBallId,
    calledPocketId,
    setCalledPocketId,
    placeError,
    guidesEnabled,
    setGuidesEnabled,
    showPathGuide,
    setShowPathGuide,
    showGeoGuide,
    setShowGeoGuide,
    showVecGuide,
    setShowVecGuide,
    activeSim,
    lastSim,
    isReplayingLast,
    isAnimatingLive,
    isPlaying,
    setIsPlaying,
    playTime,
    setPlayTime: scrubPlayTime,
    playbackSpeed,
    setPlaybackSpeed,
    strokePullback,
    shotBusy,
    isMyTurn,
    codeInput,
    setCodeInput,
    onlineCode,
    onlineStatus,
    onlineError,
    memberCount,
    seatRole,
    driftNotice,
    copiedLink,
    startLocalMatch,
    connectOnlineTable,
    leaveMatch,
    rematch,
    placeCueBall,
    aimTowardSpot,
    shoot,
    startReplayLast,
    stopReplayLast,
    copyInviteLink,
  };
}
