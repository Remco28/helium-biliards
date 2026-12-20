import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { dispatchShotAudio, playLabSfx } from '../audio/sfx';
import type { CueShotConfig, TablePresetBall } from '../content/schema';
import { openTable, type OnlineTable } from '../net/online';
import {
  computeStateChecksum,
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
  rebindOpponentSeat,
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
  parseGameState,
  resolveShotOutcome,
  serializeGameState,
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

interface PersistedSession {
  code: string;
  isHost: boolean;
  seats: [string, string];
  stamp: { seq: number; from: string };
  matchJson: string;
}

const sessionKey = (code: string) => `helium-biliards:session:${code}`;

function saveSettledSession(sync: MatchSyncState): void {
  if (typeof window === 'undefined' || !sync.seats || !sync.match) return;
  try {
    const payload: PersistedSession = {
      code: sync.code,
      isHost: sync.isHost,
      seats: [sync.seats[0], sync.seats[1]],
      stamp: { seq: sync.stamp.seq, from: sync.stamp.from },
      matchJson: serializeGameState(sync.match),
    };
    window.sessionStorage.setItem(sessionKey(sync.code), JSON.stringify(payload));
  } catch {
    // Ignore private-mode storage restrictions.
  }
}

function loadSettledSession(code: string): PersistedSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(sessionKey(code));
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<PersistedSession>;
    if (
      p.code !== code ||
      !Array.isArray(p.seats) ||
      p.seats.length !== 2 ||
      typeof p.matchJson !== 'string' ||
      !p.stamp ||
      typeof p.stamp.seq !== 'number' ||
      typeof p.stamp.from !== 'string'
    ) {
      return null;
    }
    if (!parseGameState(p.matchJson)) return null;
    return p as PersistedSession;
  } catch {
    return null;
  }
}

function clearSettledSession(code: string | null): void {
  if (typeof window === 'undefined' || !code) return;
  try {
    window.sessionStorage.removeItem(sessionKey(code));
  } catch {
    // Ignore storage errors.
  }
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
}

export function useFullGameController({
  active,
  pauseOpen,
  physicsClientRef,
  initialInviteCode,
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
  const [lastRejected, setLastRejected] = useState<string | null>(null);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [seatsLocked, setSeatsLocked] = useState<boolean>(false);
  const [seatsPair, setSeatsPair] = useState<[string, string] | null>(null);
  const [seatRole, setSeatRole] = useState<SeatRole>('unseated');
  const [pendingRebindPeerId, setPendingRebindPeerId] = useState<string | null>(null);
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
  const membersRef = useRef<string[]>([]);
  const ignoredRebindIdsRef = useRef<Set<string>>(new Set());
  const onlineCodeRef = useRef<string | null>(null);
  const matchRef = useRef<GameState | null>(null);
  const modeRef = useRef<PlayMode>(mode);
  const activeSimRef = useRef<SimResult | null>(null);
  const isReplayingRef = useRef(false);
  const pendingShotRef = useRef<PendingShotMeta | null>(null);
  const shotRunIdRef = useRef(0);
  const connectRunIdRef = useRef(0);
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
  onlineCodeRef.current = onlineCode;

  const commitSyncState = useCallback((next: MatchSyncState | null, persist = false) => {
    syncStateRef.current = next;
    setSeatRole(next ? getMySeat(next) : 'unseated');
    setSeatsLocked(Boolean(next?.seats));
    setSeatsPair(next?.seats ? [next.seats[0], next.seats[1]] : null);
    setDriftNotice(next?.lastDriftNotice ?? null);
    setLastRejected(next?.lastRejected ?? null);
    if (next?.match) setMatch(next.match);
    if (persist && next) saveSettledSession(next);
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
    connectRunIdRef.current += 1;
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
    membersRef.current = [];
    setMemberIds([]);
    setSeatsLocked(false);
    setSeatsPair(null);
    setSeatRole('unseated');
    ignoredRebindIdsRef.current.clear();
    setPendingRebindPeerId(null);
    setOnlineCode(null);
  }, []);

  const leaveMatch = useCallback(() => {
    shotRunIdRef.current += 1;
    clearTimers();
    clearSettledSession(onlineCodeRef.current);
    pendingShotRef.current = null;
    setActiveSim(null);
    setLastSim(null);
    setLastCue(null);
    setIsReplayingLast(false);
    setIsPlaying(false);
    setPlayTime(0);
    setStrokePullback(0);
    setShotBusy(false);
    setCue(DEFAULT_GAME_CUE);
    setCalledBallId(null);
    setCalledPocketId(null);
    setPlaceError(null);
    setOnlineError(null);
    setLastRejected(null);
    setDriftNotice(null);
    setPendingRebindPeerId(null);
    setOnlineStatus('idle');
    setMatch(null);
    clearTableHashFromUrl();
    void closeNetwork();
  }, [clearTimers, closeNetwork]);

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

  // Clear stale placement error when leaving placement mode (G3).
  useEffect(() => {
    if (pickMode !== 'place') setPlaceError(null);
  }, [pickMode]);

  const opponentPresent = useMemo(() => {
    if (mode !== 'online') return true;
    if (!seatsPair) return false;
    if (seatRole !== 0 && seatRole !== 1) return false;
    const oppId = seatsPair[seatRole === 0 ? 1 : 0];
    return memberIds.includes(oppId);
  }, [mode, memberIds, seatsPair, seatRole]);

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

      let settled = outcome.state;
      if (modeRef.current === 'online' && syncStateRef.current) {
        if (!meta.isRemote) {
          const syncNow = syncStateRef.current;
          if (syncNow.seats) {
            const { nextState, sync } = buildSyncMessage(syncNow, outcome.state);
            commitSyncState(nextState, true);
            const tbl = tableRef.current;
            if (tbl) {
              void tbl.sendSync(sync).catch((err) => {
                setOnlineError(err instanceof Error ? err.message : 'Failed to sync state.');
              });
            }
          } else {
            commitSyncState({ ...syncNow, match: outcome.state }, false);
          }
        } else {
          const reconciled = resolvePendingSync(syncStateRef.current, outcome.state);
          settled = reconciled.state.match ?? outcome.state;
          commitSyncState(reconciled.state, true);
        }
      } else {
        setMatch(outcome.state);
      }

      // Round 6 audio outcome cue (no floating stamp/verdict banner; table + audio carry it).
      const mySeat = syncStateRef.current ? getMySeat(syncStateRef.current) : null;
      if (settled.winner !== null) {
        const lostOnline =
          modeRef.current === 'online' && (mySeat === 0 || mySeat === 1) && settled.winner !== mySeat;
        playLabSfx(lostOnline ? 'stamp-bad' : 'stamp-ok');
      } else if (outcome.scratched || sim.impact.miscued || outcome.foul) {
        playLabSfx('stamp-bad');
      } else if (outcome.pocketedObjectBalls.length > 0) {
        playLabSfx('stamp-ok');
      } else {
        playLabSfx('stamp-mid');
      }

      setCalledBallId(null);
      setCalledPocketId(null);
      setPlaceError(null);
      // Reset hard break power back to a comfortable medium shot for the next turn (G4).
      if (meta.matchSnapshot.isBreakShot && settled.winner === null) {
        setCue((c) => ({ ...c, speedMps: 2.0 }));
      }
      setPickMode(settled.ballInHand ? 'place' : 'aim');
    },
    [commitSyncState],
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
    [physicsClientRef, clearTimers],
  );

  const handleRemoteShot = useCallback(
    (shot: ShotMessage, from: string) => {
      const syncNow = syncStateRef.current;
      if (!syncNow) return;

      if (activeSimRef.current && pendingShotRef.current) {
        finalizeRef.current?.(activeSimRef.current);
      }

      const latest = syncStateRef.current;
      if (!latest || !latest.match) return;
      const check = validateIncomingShot(latest, shot, from);
      if (!check.ok) {
        commitSyncState(check.state, false);
        return;
      }
      // Deliberately do NOT persist `stamp` mid-shot (SYNTHESIS #1 avoids coin-flip split-brain on reload).
      commitSyncState(check.state, false);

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

  const isMyTurn = useMemo(() => {
    if (!match || match.winner !== null) return false;
    if (mode === 'local') return true;
    if (onlineStatus === 'duplicate-tab') return false;
    if (seatsLocked && !opponentPresent) return false;
    return seatRole === 0 || seatRole === 1 ? seatRole === match.turn : false;
  }, [match, mode, onlineStatus, seatRole, seatsLocked, opponentPresent]);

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
    setLastRejected(null);
    setOnlineStatus('idle');
    setPickMode('place');
    playLabSfx('ui');
  }, [clearTimers, closeNetwork, playerNames, variant, ruleOverrides]);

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
      const myConnectId = ++connectRunIdRef.current;

      setMode('online');
      setOnlineCode(targetCode);
      setCodeInput(formatTableCode(targetCode));
      setTableHashInUrl(targetCode);
      setOnlineError(null);
      setLastRejected(null);
      setPendingRebindPeerId(null);
      setOnlineStatus('connecting');
      setActiveSim(null);
      setLastSim(null);
      setIsReplayingLast(false);
      setCue(DEFAULT_GAME_CUE);
      setCalledBallId(null);
      setCalledPocketId(null);
      setPlaceError(null);
      setGuidesEnabled(false);

      // Same-browser duplicate-tab detection via BroadcastChannel.
      openedAtRef.current = Date.now();
      let isDuplicate = false;
      if (typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel(`helium-biliards/table-${targetCode}`);
        bcRef.current = bc;
        bc.onmessage = (ev: MessageEvent<{ kind?: string; tabId?: string; openedAt?: number }>) => {
          if (connectRunIdRef.current !== myConnectId) return;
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
        await new Promise((r) => window.setTimeout(r, 90));
        if (connectRunIdRef.current !== myConnectId || isDuplicate) return;
      }

      const saved = !isHost ? loadSettledSession(targetCode) : null;
      const savedMatch = saved ? parseGameState(saved.matchJson) : null;
      const p1 = playerNames[0].trim() || 'Host';
      // Only load initialMatch on the host immediately; guests wait until openTable verifies seat ownership (N4).
      const initialMatch = isHost
        ? createMatch(variant, [p1, 'Opponent'], ruleOverrides)
        : null;
      if (initialMatch) {
        setMatch(initialMatch);
        setPickMode(initialMatch.ballInHand ? 'place' : 'aim');
      } else {
        setMatch(null);
      }

      try {
        const tbl = await openTable(targetCode, {
          onSync: (sync, from) => {
            if (connectRunIdRef.current !== myConnectId) return;
            const cur = syncStateRef.current;
            if (!cur) return;
            const animatingNow = Boolean(activeSimRef.current && pendingShotRef.current);
            const res = applyIncomingSync(cur, sync, from, animatingNow, membersRef.current);
            if (res.applied || res.deferred || res.state.lastRejected !== cur.lastRejected) {
              commitSyncState(res.state, res.applied);
            }
            if (res.applied) {
              setOnlineStatus('connected');
              setPendingRebindPeerId(null);
              if (res.state.match?.ballInHand) setPickMode('place');
              else setPickMode('aim');
            }
          },
          onShot: (shot, from) => {
            if (connectRunIdRef.current !== myConnectId) return;
            remoteShotRef.current?.(shot, from);
          },
          onPlace: (placement, from) => {
            if (connectRunIdRef.current !== myConnectId) return;
            const cur = syncStateRef.current;
            if (!cur) return;
            const res = applyIncomingPlace(cur, placement, from);
            if (res.applied || res.state.lastRejected !== cur.lastRejected) {
              commitSyncState(res.state, res.applied);
            }
          },
          onJoin: (userId, peerId) => {
            if (connectRunIdRef.current !== myConnectId) return;
            const cur = syncStateRef.current;
            if (!cur) return;
            const { nextState, syncToSend } = handlePeerJoined(cur, userId);
            const newlyLocked = cur.seats === null && nextState.seats !== null;
            commitSyncState(nextState, newlyLocked);
            if (nextState.seats) setOnlineStatus('connected');
            if (syncToSend && tableRef.current) {
              void tableRef.current.sendSync(syncToSend, newlyLocked ? undefined : peerId).catch(() => {});
            }
            // If this seated player sees an unknown peer join while their opponent's old ID is absent
            // (e.g., opponent reloaded and got a new ephemeral peer ID), offer human-approved seat rebind!
            const role = getMySeat(nextState);
            if (
              (role === 0 || role === 1) &&
              nextState.seats &&
              !nextState.seats.includes(userId) &&
              !ignoredRebindIdsRef.current.has(userId)
            ) {
              const oppId = nextState.seats[role === 0 ? 1 : 0];
              if (!membersRef.current.includes(oppId)) {
                setPendingRebindPeerId(userId);
              }
            }
          },
          onMembers: (members) => {
            if (connectRunIdRef.current !== myConnectId) return;
            membersRef.current = members;
            setMemberIds(members);
            if (members.length > 0) setOnlineStatus('connected');
            // Re-evaluate seat rebind on membership changes too (handles reload where old connection drops AFTER new joins, N3).
            // Prefer the newest unseated peer not previously ignored so an older spectator isn't picked first.
            const cur = syncStateRef.current;
            const role = cur ? getMySeat(cur) : 'unseated';
            if (cur?.seats && (role === 0 || role === 1)) {
              const oppId = cur.seats[role === 0 ? 1 : 0];
              if (members.includes(oppId)) {
                setPendingRebindPeerId(null);
              } else {
                let candidate: string | null = null;
                for (let i = members.length - 1; i >= 0; i--) {
                  const id = members[i];
                  if (
                    id !== cur.seats[0] &&
                    id !== cur.seats[1] &&
                    !ignoredRebindIdsRef.current.has(id)
                  ) {
                    candidate = id;
                    break;
                  }
                }
                setPendingRebindPeerId(candidate);
              }
            }
          },
          onProblem: (message) => {
            if (connectRunIdRef.current !== myConnectId) return;
            setOnlineError(message);
            setOnlineStatus('error');
          },
        });
        if (connectRunIdRef.current !== myConnectId || isDuplicate) {
          await tbl.leave().catch(() => {});
          return;
        }
        tableRef.current = tbl;

        let session = createSyncSession(targetCode, tbl.self, isHost, initialMatch);
        // Restore settled session if Trystero kept our peer identity across reload.
        if (saved && savedMatch && saved.seats.includes(tbl.self)) {
          session = {
            ...session,
            isHost: saved.isHost,
            seats: saved.seats,
            stamp: saved.stamp,
            match: savedMatch,
          };
          commitSyncState(session, true);
          setPickMode(savedMatch.ballInHand ? 'place' : 'aim');
        } else {
          commitSyncState(session, false);
        }
        setOnlineStatus(isHost ? 'waiting' : 'connecting');
        playLabSfx('ui');
      } catch (err) {
        if (connectRunIdRef.current !== myConnectId) return;
        setOnlineError(err instanceof Error ? err.message : 'Could not open P2P table.');
        setOnlineStatus('error');
      }
    },
    [
      codeInput,
      clearTimers,
      closeNetwork,
      playerNames,
      variant,
      ruleOverrides,
      commitSyncState,
    ],
  );

  const acceptRebindPeer = useCallback(() => {
    const cur = syncStateRef.current;
    const pid = pendingRebindPeerId;
    if (!cur || !pid) return;
    try {
      const { nextState, sync } = rebindOpponentSeat(cur, pid);
      commitSyncState(nextState, true);
      setPendingRebindPeerId(null);
      if (tableRef.current) {
        void tableRef.current.sendSync(sync).catch(() => {});
      }
      playLabSfx('ui');
    } catch (err) {
      setOnlineError(err instanceof Error ? err.message : 'Could not reassign seat.');
    }
  }, [pendingRebindPeerId, commitSyncState]);

  const ignoreRebindPeer = useCallback(() => {
    if (pendingRebindPeerId) {
      ignoredRebindIdsRef.current.add(pendingRebindPeerId);
    }
    setPendingRebindPeerId(null);
  }, [pendingRebindPeerId]);

  const rematch = useCallback(() => {
    const cur = matchRef.current;
    if (!cur) return;
    // Block mid-game unilateral resets in online mode (`P14`).
    if (modeRef.current === 'online' && cur.winner === null) return;
    if (modeRef.current === 'online' && syncStateRef.current) {
      const role = getMySeat(syncStateRef.current);
      if (role !== 0 && role !== 1) return;
    }

    shotRunIdRef.current += 1;
    clearTimers();
    pendingShotRef.current = null;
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
      if (syncNow.seats) {
        const { nextState, sync } = buildSyncMessage(syncNow, fresh);
        commitSyncState(nextState, true);
        if (tableRef.current) {
          void tableRef.current.sendSync(sync).catch(() => {});
        }
      }
    } else {
      setMatch(fresh);
    }
    playLabSfx('ui');
  }, [clearTimers, commitSyncState]);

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
        commitSyncState(res.nextState, true);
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

  const shootWithCue = useCallback(
    (shotCue: CueShotConfig) => {
      const cur = matchRef.current;
      if (
        !cur ||
        !isMyTurn ||
        shotBusy ||
        onlineStatus === 'duplicate-tab' ||
        (activeSimRef.current && !isReplayingRef.current)
      ) {
        return;
      }

      const called: CalledShot = {
        ...(calledBallId !== null ? { ballId: calledBallId } : {}),
        ...(calledPocketId !== null ? { pocketId: calledPocketId } : {}),
      };

      if (modeRef.current === 'online' && syncStateRef.current) {
        try {
          const { nextState, message } = buildShotMessage(syncStateRef.current, {
            aimRad: (shotCue.aimDeg * Math.PI) / 180,
            elevationRad: (shotCue.elevationDeg * Math.PI) / 180,
            offsetA: shotCue.offsetA,
            offsetB: shotCue.offsetB,
            cueSpeedMps: shotCue.speedMps,
            calledBallId,
            calledPocketId,
          });
          // Do NOT persist stamp before shot settles (prevents reload mid-shot split-brain).
          commitSyncState(nextState, false);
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

      void runAndAnimateShot(cur, shotCue, called, false);
    },
    [isMyTurn, shotBusy, onlineStatus, calledBallId, calledPocketId, commitSyncState, runAndAnimateShot],
  );

  const shoot = useCallback(() => {
    shootWithCue(cue);
  }, [shootWithCue, cue]);

  const shootAtSpeed = useCallback(
    (speedMps: number) => {
      const clamped = Number(Math.min(5.5, Math.max(0.4, speedMps)).toFixed(2));
      const nextCue = { ...cue, speedMps: clamped };
      setCue(nextCue);
      shootWithCue(nextCue);
    },
    [cue, shootWithCue],
  );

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
  const checksumHint = match ? computeStateChecksum(match) : null;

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
    lastRejected,
    memberCount: memberIds.length,
    seatsLocked,
    opponentPresent,
    pendingRebindPeerId,
    acceptRebindPeer,
    ignoreRebindPeer,
    seatRole,
    driftNotice,
    copiedLink,
    checksumHint,
    startLocalMatch,
    connectOnlineTable,
    leaveMatch,
    rematch,
    placeCueBall,
    aimTowardSpot,
    shoot,
    shootAtSpeed,
    startReplayLast,
    stopReplayLast,
    copyInviteLink,
  };
}
