import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Compass,
  Pause,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { dispatchShotAudio, getSfxMuted, playLabSfx, preloadPoolAudio, setSfxMuted } from './audio/sfx';
import { AimControl, SpeedControl } from './components/AimControl';
import { HeliumMini, HeliumTile } from './components/BrandMark';
import { CueContactWidget } from './components/CueContactWidget';
import { EnergyLedgerBar } from './components/EnergyLedgerBar';
import {
  FullGameBottomHud,
  FullGameMatchBug,
  FullGameTopLeft,
} from './components/FullGameHud';
import { GlossaryPopover } from './components/GlossaryPopover';
import { LessonDiagram } from './components/LessonDiagrams';
import { useFullGameController } from './game/useFullGameController';
import { tableFromHash } from './net/protocol';
import { GLOSSARY, GLOSSARY_BY_ID, LESSON_BY_ID, LESSONS, PRESET_BY_ID } from './content/loader';
import type {
  CameraPresetId,
  ComprehensionLevel,
  ControlId,
  CueShotConfig,
  EquipmentOverrides,
  GlossaryDestination,
  GlossaryEntry,
  LessonModule,
  OverlayFlags,
  OverlayKey,
  TablePreset,
  TablePresetBall,
} from './content/schema';
import { PhysicsClient } from './physics/physicsClient';
import {
  DEFAULT_TABLE_GEOMETRY,
  type MotionRegime,
  type PositionOptionResult,
  type ShotCalcResult,
  type SimResult,
  type WallCalcResult,
  type WallId,
} from './physics/types';
import { BilliardsViewport } from './scene/BilliardsViewport';

/**
 * Full-bleed console shell views (D-017, D-018, D-023, D-024):
 * Zero persistent 48 px website bar; zero permanent split pane.
 */
type AppView = 'hub' | 'codex' | 'lesson-table' | 'sandbox' | 'calculators' | 'full-game';
type CalcMode = 'shot' | 'wall' | 'position';

const CALC_BALLS: TablePresetBall[] = [
  { id: 0, x: -0.58, y: -0.18 },
  { id: 1, x: 0.3, y: 0.14 },
  { id: 2, x: 0.55, y: -0.26 },
  { id: 3, x: -0.1, y: 0.34 },
];

const POCKET_NAMES: Record<number, string> = {
  0: 'Head-Right',
  1: 'Side-Right',
  2: 'Foot-Right',
  3: 'Head-Left',
  4: 'Side-Left',
  5: 'Foot-Left',
};

const CAMERA_OPTIONS: Array<{ id: CameraPresetId; label: string; keyHint?: string }> = [
  { id: 'behind-cue-contact', label: 'Contact', keyHint: '2' },
  { id: 'behind-cue-follow', label: 'Follow', keyHint: '3' },
  { id: 'overhead', label: 'Overhead', keyHint: '1' },
  { id: 'rail-low', label: 'Rail Low' },
  { id: 'free', label: 'Free' },
];

const LEVEL_OPTIONS: Array<{ id: ComprehensionLevel; label: string; tip: string }> = [
  { id: 'plain', label: 'Plain', tip: 'Everyday language and intuition (explanations only)' },
  { id: 'practical', label: 'Prac', tip: 'How it shows up at the table (explanations only)' },
  { id: 'technical', label: 'Tech', tip: 'Exact physics terms & equations (explanations only)' },
];

const SPEED_OPTIONS = [0.1, 0.25, 0.5, 1.0];

const DEFAULT_BALLS: TablePresetBall[] = [
  { id: 0, x: -0.55, y: -0.028575 },
  { id: 1, x: 0.08, y: 0.0 },
];

const DEFAULT_CUE: CueShotConfig = {
  aimDeg: 0,
  elevationDeg: 0,
  offsetA: 0,
  offsetB: 0,
  speedMps: 1.75,
};

const DEFAULT_OVERLAYS: OverlayFlags = {
  showPath: true,
  showGeometry: true,
  showTangent: true,
  showVectors: true,
};

function buildEightBallRackBalls(): TablePresetBall[] {
  const R = DEFAULT_TABLE_GEOMETRY.ballRadius;
  const footX = DEFAULT_TABLE_GEOMETRY.length * 0.25;
  const gap = 1.003;
  const rowDx = R * Math.sqrt(3) * gap;
  const colDy = 2 * R * gap;
  const order = [1, 9, 2, 10, 8, 3, 11, 4, 12, 5, 13, 6, 14, 7, 15];
  const out: TablePresetBall[] = [{ id: 0, x: -DEFAULT_TABLE_GEOMETRY.length * 0.25, y: 0 }];
  let idx = 0;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col <= row; col++) {
      out.push({
        id: order[idx++],
        x: footX + row * rowDx,
        y: (col - row / 2) * colDy,
      });
    }
  }
  return out;
}

const HUB_RACK_BALLS = buildEightBallRackBalls();
const HUB_CUE: CueShotConfig = { aimDeg: 0, elevationDeg: 0, offsetA: 0, offsetB: 0, speedMps: 0 };
const HUB_OVERLAYS: OverlayFlags = {
  showPath: false,
  showGeometry: false,
  showTangent: false,
  showVectors: false,
};

interface ChapterGroup {
  key: string;
  title: string;
  items: LessonModule[];
}

export function App() {
  const [initialInviteCode] = useState<string | null>(() =>
    typeof window !== 'undefined' ? tableFromHash(window.location.hash) : null,
  );
  const [view, setView] = useState<AppView>(() => (initialInviteCode ? 'full-game' : 'hub'));
  const [level, setLevel] = useState<ComprehensionLevel>('plain');
  const [activeLessonId, setActiveLessonId] = useState<string>(
    LESSONS[0]?.id ?? 'reading-arrows-and-angles',
  );
  const [stepIndex, setStepIndex] = useState<number>(0);

  // Console UI chrome states.
  const [drawerOpen, setDrawerOpen] = useState<boolean>(true);
  const [tipExpanded, setTipExpanded] = useState<boolean>(false);
  const [pauseOpen, setPauseOpen] = useState<boolean>(false);
  const [pendingPauseLeave, setPendingPauseLeave] = useState<(() => void) | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState<boolean>(false);
  const [codexSearch, setCodexSearch] = useState<string>('');
  const [switcherSearch, setSwitcherSearch] = useState<string>('');
  const [collapsedChapters, setCollapsedChapters] = useState<Record<string, boolean>>({
    glossary: true,
  });
  const [sfxMuted, setSfxMutedState] = useState<boolean>(() => getSfxMuted());

  // Live table & shot state.
  const [balls, setBalls] = useState<TablePresetBall[]>(
    () => LESSONS[0]?.presets[0]?.balls ?? DEFAULT_BALLS,
  );
  const [cueBallId, setCueBallId] = useState<number>(0);
  const [cue, setCue] = useState<CueShotConfig>(() => LESSONS[0]?.presets[0]?.cue ?? DEFAULT_CUE);
  const [overrides, setOverrides] = useState<EquipmentOverrides>(
    () => LESSONS[0]?.presets[0]?.overrides ?? {},
  );
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>(() =>
    initialInviteCode ? 'overhead' : (LESSONS[0]?.presets[0]?.camera ?? 'overhead'),
  );
  const [overlays, setOverlays] = useState<OverlayFlags>({
    ...DEFAULT_OVERLAYS,
    ...(LESSONS[0]?.presets[0]?.overlays ?? {}),
  });

  // Simulation & post-shot replay state (timeline hidden until after shooting, R3 #3: A).
  const [simResult, setSimResult] = useState<SimResult | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [hasShot, setHasShot] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playTime, setPlayTime] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(0.5);
  const [strokePullback, setStrokePullback] = useState(0);

  // Interactive glossary slide-over sheet state.
  const [openGlossary, setOpenGlossary] = useState<GlossaryEntry | null>(null);

  // Interactive Calculators ("educational auto-aim", D-022) state.
  const [calcMode, setCalcMode] = useState<CalcMode>('shot');
  const [calcTargetBall, setCalcTargetBall] = useState<number>(1);
  const [calcPocketId, setCalcPocketId] = useState<number>(5);
  const [calcWall, setCalcWall] = useState<WallId>('top');
  const [calcTargetSpot, setCalcTargetSpot] = useState<{ x: number; y: number } | null>({
    x: 0.25,
    y: 0.0,
  });
  const [shotSol, setShotSol] = useState<ShotCalcResult | null>(null);
  const [wallSol, setWallSol] = useState<WallCalcResult | null>(null);
  const [posOpts, setPosOpts] = useState<PositionOptionResult[] | null>(null);
  const [selectedPosStyle, setSelectedPosStyle] = useState<string | null>(null);
  const [calcBusy, setCalcBusy] = useState(false);

  const clientRef = useRef<PhysicsClient | null>(null);
  const simSeqRef = useRef(0);
  const calcSeqRef = useRef(0);
  const autoShootPendingRef = useRef(false);
  const shootTimerRef = useRef<number | null>(null);
  const rafRef = useRef(0);
  const lastFrameTsRef = useRef(0);
  const settledAudioFiredRef = useRef(false);
  const audioTimeRef = useRef(0);
  const firedAudioRef = useRef<Set<number>>(new Set());
  const readerPaneRef = useRef<HTMLDivElement>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const wasModalOpenRef = useRef(false);

  // Restore focus cleanly when Pause or Quick Switcher closes (C5).
  useEffect(() => {
    const anyModal = pauseOpen || switcherOpen;
    if (anyModal && !wasModalOpenRef.current) {
      lastFocusedRef.current = document.activeElement as HTMLElement | null;
    } else if (!anyModal && wasModalOpenRef.current) {
      const prev = lastFocusedRef.current;
      lastFocusedRef.current = null;
      if (prev && prev.isConnected) {
        window.setTimeout(() => prev.focus(), 0);
      }
    }
    wasModalOpenRef.current = anyModal;
  }, [pauseOpen, switcherOpen]);

  // Warm decoded 48 kHz WAV buffers on first user gesture for zero-latency foley.
  useEffect(() => {
    const warm = () => preloadPoolAudio();
    window.addEventListener('pointerdown', warm, { once: true, passive: true });
    window.addEventListener('keydown', warm, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', warm);
      window.removeEventListener('keydown', warm);
    };
  }, []);

  const clearShootTimer = useCallback(() => {
    if (shootTimerRef.current !== null) {
      window.clearTimeout(shootTimerRef.current);
      shootTimerRef.current = null;
    }
  }, []);

  const toggleSfxMute = useCallback(() => {
    setSfxMutedState((prev) => {
      const next = !prev;
      setSfxMuted(next);
      if (!next) playLabSfx('ui');
      return next;
    });
  }, []);

  const resetShot = useCallback(() => {
    clearShootTimer();
    autoShootPendingRef.current = false;
    settledAudioFiredRef.current = false;
    audioTimeRef.current = 0;
    firedAudioRef.current.clear();
    setIsPlaying(false);
    setHasShot(false);
    setPlayTime(0);
    setStrokePullback(0);
  }, [clearShootTimer]);

  const launchPlaybackWithPullback = useCallback(
    (delayMs = 110) => {
      clearShootTimer();
      settledAudioFiredRef.current = false;
      audioTimeRef.current = 0;
      firedAudioRef.current.clear();
      setIsPlaying(false);
      setPlayTime(0);
      setStrokePullback(0.075);
      shootTimerRef.current = window.setTimeout(() => {
        shootTimerRef.current = null;
        setStrokePullback(0);
        setHasShot(true);
        setPlayTime(0.001);
        setIsPlaying(true);
      }, delayMs);
    },
    [clearShootTimer],
  );

  const showInteractiveTable =
    view === 'lesson-table' || view === 'sandbox' || view === 'calculators';

  // Build PhysicsClient worker once.
  useEffect(() => {
    const client = new PhysicsClient();
    clientRef.current = client;
    return () => {
      clearShootTimer();
      client.dispose();
      clientRef.current = null;
    };
  }, [clearShootTimer]);

  // Recompute simulation in Rust/WASM Web Worker whenever table state changes.
  useEffect(() => {
    if (!showInteractiveTable) return;
    const client = clientRef.current;
    if (!client) return;
    const seq = ++simSeqRef.current;
    setSimBusy(true);
    setSimError(null);

    const timer = window.setTimeout(() => {
      client
        .simulate({
          balls,
          cueBallId,
          shot: {
            aimRad: (cue.aimDeg * Math.PI) / 180,
            elevationRad: (cue.elevationDeg * Math.PI) / 180,
            offsetA: cue.offsetA,
            offsetB: cue.offsetB,
            cueSpeedMps: cue.speedMps,
          },
          overrides,
          sampleHz: 120,
        })
        .then((res) => {
          if (simSeqRef.current !== seq) return;
          setSimResult(res);
          setSimBusy(false);
          if (autoShootPendingRef.current) {
            autoShootPendingRef.current = false;
            launchPlaybackWithPullback(220);
          }
        })
        .catch((err) => {
          if (simSeqRef.current !== seq) return;
          autoShootPendingRef.current = false;
          setSimError(err instanceof Error ? err.message : String(err));
          setSimBusy(false);
        });
    }, 30);

    return () => window.clearTimeout(timer);
  }, [showInteractiveTable, balls, cueBallId, cue, overrides, launchPlaybackWithPullback]);

  // Play real Round 6 audio settlement cue without any floating verdict banner (D-021).
  const playOutcomeAudioForResult = useCallback(
    (res: SimResult) => {
      if (settledAudioFiredRef.current) return;
      settledAudioFiredRef.current = true;
      const lastRow = res.frames[res.frames.length - 1] ?? [];

      if (res.impact.miscued) {
        playLabSfx('stamp-bad');
        return;
      }

      if (view === 'calculators') {
        if (calcMode === 'shot') {
          const ob = lastRow.find((b) => b.id === calcTargetBall);
          if (ob?.pocketId === calcPocketId) playLabSfx('stamp-ok');
          else if (shotSol && shotSol.missDistanceM < 0.14) playLabSfx('stamp-mid');
          else playLabSfx('stamp-bad');
          return;
        }
        if (calcMode === 'wall') {
          const cb = lastRow.find((b) => b.id === cueBallId);
          if (cb?.pocketId === calcPocketId) playLabSfx('stamp-ok');
          else if (wallSol && wallSol.missDistanceM < 0.15) playLabSfx('stamp-mid');
          else playLabSfx('stamp-bad');
          return;
        }
        if (calcMode === 'position' && calcTargetSpot) {
          const cb = lastRow.find((b) => b.id === cueBallId);
          if (cb && cb.pocketId === null) {
            const errCm = Math.hypot(cb.pos[0] - calcTargetSpot.x, cb.pos[1] - calcTargetSpot.y) * 100;
            if (errCm <= 6) playLabSfx('stamp-ok');
            else if (errCm <= 15) playLabSfx('stamp-mid');
            else playLabSfx('stamp-bad');
          } else {
            playLabSfx('stamp-bad');
          }
          return;
        }
      }

      const cbOut = lastRow.some((b) => b.id === cueBallId && b.pocketId !== null);
      playLabSfx(cbOut ? 'stamp-bad' : 'stamp-ok');
    },
    [view, calcMode, calcTargetBall, calcPocketId, calcTargetSpot, cueBallId, shotSol, wallSol],
  );

  // Smooth playback loop with real physics-driven pool foley.
  useEffect(() => {
    if (!isPlaying || !simResult || pauseOpen) {
      cancelAnimationFrame(rafRef.current);
      return;
    }
    lastFrameTsRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastFrameTsRef.current) / 1000);
      lastFrameTsRef.current = now;
      const prevT = audioTimeRef.current;
      const nextT = Math.min(simResult.totalTime, prevT + dt * playbackSpeed);
      audioTimeRef.current = nextT;
      dispatchShotAudio(simResult, prevT, nextT, firedAudioRef.current, {
        cueSpeedMps: cue.speedMps,
        playbackSpeed,
      });
      setPlayTime(nextT);
      if (nextT >= simResult.totalTime) {
        setIsPlaying(false);
        playOutcomeAudioForResult(simResult);
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [isPlaying, playbackSpeed, simResult, pauseOpen, playOutcomeAudioForResult, cue.speedMps]);

  const applyPreset = useCallback(
    (preset: TablePreset, cameraOverride?: CameraPresetId, autoShoot = false) => {
      clearShootTimer();
      settledAudioFiredRef.current = false;
      autoShootPendingRef.current = autoShoot;
      setIsPlaying(false);
      setHasShot(false);
      setPlayTime(0);
      setStrokePullback(0);
      setSimResult(null);
      setBalls(preset.balls.map((b) => ({ ...b })));
      setCueBallId(preset.cueBallId ?? 0);
      setCue({ ...preset.cue });
      setOverrides({ ...(preset.overrides ?? {}) });
      setCameraPreset(cameraOverride ?? preset.camera);
      setOverlays({
        showPath: preset.overlays?.showPath ?? false,
        showGeometry: preset.overlays?.showGeometry ?? false,
        showTangent: preset.overlays?.showTangent ?? false,
        showVectors: preset.overlays?.showVectors ?? false,
      });
      setPlaybackSpeed(preset.playbackSpeed ?? 0.5);
    },
    [clearShootTimer],
  );

  const openCodex = useCallback(
    (lesson?: LessonModule) => {
      clearShootTimer();
      resetShot();
      setPauseOpen(false);
      setSwitcherOpen(false);
      if (lesson) {
        setActiveLessonId(lesson.id);
        setStepIndex(0);
      }
      setView('codex');
      playLabSfx('ui');
      window.setTimeout(() => readerPaneRef.current?.scrollTo({ top: 0 }), 0);
    },
    [clearShootTimer, resetShot],
  );

  const enterLessonTable = useCallback(
    (lesson: LessonModule, idx = 0) => {
      const safeIdx = Math.max(0, Math.min(lesson.steps.length - 1, idx));
      const step = lesson.steps[safeIdx];
      const preset = lesson.presets.find((p) => p.id === step?.presetId) ?? lesson.presets[0];
      setActiveLessonId(lesson.id);
      setStepIndex(safeIdx);
      setPauseOpen(false);
      setSwitcherOpen(false);
      setTipExpanded(false);
      setView('lesson-table');
      if (preset) {
        applyPreset(preset, step?.camera, Boolean(step?.autoShoot));
      }
      playLabSfx('ui');
    },
    [applyPreset],
  );

  const openSandbox = useCallback(() => {
    resetShot();
    calcSeqRef.current += 1;
    setSimResult(null);
    setSimError(null);
    setBalls(DEFAULT_BALLS.map((b) => ({ ...b })));
    setCueBallId(0);
    setCue({ ...DEFAULT_CUE });
    setOverrides({});
    setPlaybackSpeed(0.5);
    setPauseOpen(false);
    setPendingPauseLeave(null);
    setSwitcherOpen(false);
    setDrawerOpen(true);
    setOverlays({ ...DEFAULT_OVERLAYS });
    setView('sandbox');
    playLabSfx('ui');
  }, [resetShot]);

  const invalidateCalcResults = useCallback(() => {
    calcSeqRef.current += 1;
    setCalcBusy(false);
    setShotSol(null);
    setWallSol(null);
    setPosOpts(null);
    setSelectedPosStyle(null);
  }, []);

  const resetCalculators = useCallback(() => {
    calcSeqRef.current += 1;
    resetShot();
    setSimResult(null);
    setCalcMode('shot');
    setCalcTargetBall(1);
    setCalcPocketId(5);
    setCalcWall('top');
    setCalcTargetSpot({ x: 0.25, y: 0.0 });
    setBalls(CALC_BALLS.map((b) => ({ ...b })));
    setCueBallId(0);
    setCue({ aimDeg: 18, elevationDeg: 0, offsetA: 0, offsetB: 0, speedMps: 2.0 });
    setOverrides({});
    setShotSol(null);
    setWallSol(null);
    setPosOpts(null);
    setSelectedPosStyle(null);
    setSimError(null);
    setCalcBusy(false);
  }, [resetShot]);

  const openCalculators = useCallback(() => {
    resetCalculators();
    setOverlays({ ...DEFAULT_OVERLAYS });
    setCameraPreset('overhead');
    setTipExpanded(false);
    setPauseOpen(false);
    setSwitcherOpen(false);
    setView('calculators');
    playLabSfx('ui');
  }, [resetCalculators]);

  const game = useFullGameController({
    active: view === 'full-game',
    pauseOpen,
    physicsClientRef: clientRef,
    initialInviteCode,
  });

  const openFullGame = useCallback(() => {
    resetShot();
    setSimResult(null);
    setPauseOpen(false);
    setPendingPauseLeave(null);
    setSwitcherOpen(false);
    setTipExpanded(false);
    setCameraPreset('overhead');
    setView('full-game');
    playLabSfx('ui');
  }, [resetShot]);

  const handleGlossaryNav = useCallback(
    (dest: GlossaryDestination) => {
      if (dest.type === 'lesson') {
        const found = LESSON_BY_ID.get(dest.id);
        if (found) openCodex(found);
      } else if (dest.type === 'table') {
        const found = LESSON_BY_ID.get(dest.lessonId);
        if (found) enterLessonTable(found, dest.stepIndex ?? 0);
      } else if (dest.type === 'sandbox') {
        const found = PRESET_BY_ID.get(dest.presetId);
        if (found) {
          applyPreset(found.preset);
          setView('sandbox');
          setDrawerOpen(true);
          setPauseOpen(false);
          setSwitcherOpen(false);
        }
      }
    },
    [openCodex, enterLessonTable, applyPreset],
  );

  const triggerShoot = useCallback(() => {
    if (!simResult || simBusy) return;
    launchPlaybackWithPullback(110);
  }, [simResult, simBusy, launchPlaybackWithPullback]);

  const runCalculator = useCallback(
    async (
      modeOverride?: CalcMode,
      targetBallOverride?: number,
      pocketOverride?: number,
      wallOverride?: WallId,
      spotOverride?: { x: number; y: number } | null,
    ) => {
      const client = clientRef.current;
      if (!client) return;
      const cm = modeOverride ?? calcMode;
      const tb = targetBallOverride ?? calcTargetBall;
      const pk = pocketOverride ?? calcPocketId;
      const wl = wallOverride ?? calcWall;
      const sp = spotOverride !== undefined ? spotOverride : calcTargetSpot;

      const seq = ++calcSeqRef.current;
      setCalcBusy(true);
      setSimError(null);
      setSimResult(null);
      resetShot();
      try {
        if (cm === 'shot') {
          const res = await client.solveShot({
            balls,
            cueBallId,
            objectBallId: tb,
            pocketId: pk,
            offsetA: cue.offsetA,
            offsetB: cue.offsetB,
            cueSpeedMps: cue.speedMps,
            overrides,
          });
          if (calcSeqRef.current !== seq) return;
          setShotSol(res);
          setCue((c) => ({ ...c, aimDeg: Number(res.physicsAimDeg.toFixed(2)), elevationDeg: 0 }));
        } else if (cm === 'wall') {
          const res = await client.solveWallShot({
            balls,
            cueBallId,
            wall: wl,
            pocketId: pk,
            offsetA: cue.offsetA,
            offsetB: cue.offsetB,
            cueSpeedMps: cue.speedMps,
            overrides,
          });
          if (calcSeqRef.current !== seq) return;
          setWallSol(res);
          setCue((c) => ({ ...c, aimDeg: Number(res.physicsAimDeg.toFixed(2)), elevationDeg: 0 }));
        } else if (cm === 'position' && sp) {
          const opts = await client.solvePosition({
            balls,
            cueBallId,
            aimDeg: cue.aimDeg,
            targetX: sp.x,
            targetY: sp.y,
            overrides,
          });
          if (calcSeqRef.current !== seq) return;
          setPosOpts(opts);
          if (opts[0]?.reachable) {
            setSelectedPosStyle(opts[0].style);
            setCue((c) => ({
              ...c,
              offsetA: opts[0].offsetA,
              offsetB: opts[0].offsetB,
              speedMps: Number(opts[0].cueSpeedMps.toFixed(2)),
              elevationDeg: 0,
            }));
          } else {
            setSelectedPosStyle(null);
          }
        }
      } catch (err) {
        if (calcSeqRef.current !== seq) return;
        setSimError(err instanceof Error ? err.message : String(err));
      } finally {
        if (calcSeqRef.current === seq) setCalcBusy(false);
      }
    },
    [
      balls,
      cueBallId,
      cue.offsetA,
      cue.offsetB,
      cue.speedMps,
      cue.aimDeg,
      overrides,
      calcMode,
      calcTargetBall,
      calcPocketId,
      calcWall,
      calcTargetSpot,
      resetShot,
    ],
  );

  // Global keyboard shortcuts: ESC Pause/close, J Quick Lesson Switch, C Camera cycle, 1/2/3 Cameras, Space Shoot.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      const isRangeInput =
        target?.tagName === 'INPUT' && (target as HTMLInputElement).type === 'range';
      const isButtonLike =
        target?.tagName === 'BUTTON' ||
        target?.tagName === 'A' ||
        target?.getAttribute('role') === 'button';
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';

      if (e.key === 'Escape') {
        if (openGlossary) {
          setOpenGlossary(null);
          return;
        }
        if (switcherOpen) {
          setSwitcherOpen(false);
          return;
        }
        if (view !== 'hub') {
          setPendingPauseLeave(null);
          setPauseOpen((p) => !p);
          playLabSfx('ui');
        }
        return;
      }

      // C2: never hijack Space when a focused button/link owns native Space activation!
      if (
        e.code === 'Space' &&
        !isButtonLike &&
        (!inInput || isRangeInput) &&
        (showInteractiveTable || view === 'full-game') &&
        !pauseOpen &&
        !switcherOpen &&
        !openGlossary
      ) {
        e.preventDefault();
        if (view === 'full-game') game.shoot();
        else triggerShoot();
        return;
      }

      if (inInput) return;

      if ((e.key === 'j' || e.key === 'J') && (view === 'lesson-table' || pauseOpen)) {
        e.preventDefault();
        const activeOnlineMatch =
          view === 'full-game' &&
          game.mode === 'online' &&
          game.match !== null &&
          game.match.winner === null &&
          game.seatsLocked &&
          game.seatRole !== 'spectator';
        if (activeOnlineMatch) {
          setPauseOpen(true);
          setPendingPauseLeave(() => () => {
            setPauseOpen(false);
            setSwitcherOpen(true);
          });
          playLabSfx('ui');
          return;
        }
        setPauseOpen(false);
        setPendingPauseLeave(null);
        setSwitcherOpen((s) => !s);
        playLabSfx('ui');
        return;
      }

      if ((showInteractiveTable || view === 'full-game') && !pauseOpen && !switcherOpen && !openGlossary) {
        if (e.key === 'c' || e.key === 'C') {
          e.preventDefault();
          setCameraPreset((prev) => {
            const idx = CAMERA_OPTIONS.findIndex((o) => o.id === prev);
            return CAMERA_OPTIONS[(idx + 1) % CAMERA_OPTIONS.length].id;
          });
          return;
        }
        if (e.key === '1') {
          e.preventDefault();
          setCameraPreset('overhead');
          return;
        }
        if (e.key === '2') {
          e.preventDefault();
          setCameraPreset('behind-cue-contact');
          return;
        }
        if (e.key === '3') {
          e.preventDefault();
          setCameraPreset('behind-cue-follow');
          return;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    openGlossary,
    switcherOpen,
    view,
    pauseOpen,
    showInteractiveTable,
    triggerShoot,
    game.shoot,
    game.mode,
    game.match,
    game.seatsLocked,
    game.seatRole,
  ]);

  const activeLesson = LESSON_BY_ID.get(activeLessonId) ?? LESSONS[0];
  const activeStep = activeLesson?.steps[stepIndex] ?? activeLesson?.steps[0];

  const allowedControls: Set<ControlId> = useMemo(() => {
    if (view === 'sandbox' || view === 'calculators') {
      return new Set<ControlId>([
        'shoot',
        'playback',
        'slowmo',
        'offset',
        'aim',
        'elevation',
        'speed',
        'chalk',
        'cueWeight',
        'endMass',
      ]);
    }
    return new Set<ControlId>(activeStep?.allowedControls ?? ['shoot', 'playback']);
  }, [view, activeStep]);

  const allowedOverlays: Set<OverlayKey> = useMemo(() => {
    if (view === 'sandbox' || view === 'calculators') {
      return new Set<OverlayKey>(['path', 'geometry', 'tangent', 'vectors']);
    }
    return new Set<OverlayKey>(activeStep?.allowedOverlays ?? []);
  }, [view, activeStep]);

  // R3-9 fix: snap cleanly to last frame when playTime reaches totalTime - 1e-9.
  const currentRegime: MotionRegime = useMemo(() => {
    if (!simResult || simResult.frames.length === 0 || playTime <= 0.0005) return 'stationary';
    const maxIdx = simResult.frames.length - 1;
    const idx =
      playTime >= simResult.totalTime - 1e-9
        ? maxIdx
        : Math.min(maxIdx, Math.max(0, Math.floor(playTime * simResult.sampleHz)));
    const cbIdx = simResult.ballIds.indexOf(cueBallId);
    return simResult.frames[idx]?.[cbIdx]?.regime ?? 'stationary';
  }, [simResult, playTime, cueBallId]);

  // ALL chapters grouped (fixes earlier omission of Phase 3!).
  const allChapters: ChapterGroup[] = useMemo(() => {
    const defs: Array<{ key: string; title: string; filter: (l: LessonModule) => boolean }> = [
      { key: 'p0', title: 'CH 0 · Visual Basics', filter: (l) => l.phase === 0 },
      { key: 'p1', title: 'CH 1 · Motion & Geometry', filter: (l) => l.phase === 1 },
      { key: 'p2', title: 'CH 2 · Cue, Hands & Chalk', filter: (l) => l.phase === 2 },
      { key: 'p3', title: 'CH 3 · Squirt, Throw & Energy', filter: (l) => l.phase === 3 },
      { key: 'qa', title: 'Q&A · Lab Explainers', filter: (l) => l.phase === 'qa' },
    ];
    return defs
      .map((d) => ({ key: d.key, title: d.title, items: LESSONS.filter(d.filter) }))
      .filter((g) => g.items.length > 0);
  }, []);

  const filterChapters = useCallback(
    (query: string): ChapterGroup[] => {
      const q = query.trim().toLowerCase();
      if (!q) return allChapters;
      return allChapters
        .map((g) => ({
          ...g,
          items: g.items.filter(
            (l) =>
              l.title.toLowerCase().includes(q) ||
              l.question.toLowerCase().includes(q) ||
              l.tags.some((t) => t.toLowerCase().includes(q)),
          ),
        }))
        .filter((g) => g.items.length > 0);
    },
    [allChapters],
  );

  const codexChapters = useMemo(() => filterChapters(codexSearch), [filterChapters, codexSearch]);
  const switcherChapters = useMemo(
    () => filterChapters(switcherSearch),
    [filterChapters, switcherSearch],
  );

  const toggleChapter = (key: string) => {
    setCollapsedChapters((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderLevelToggle = (compact = false) => (
    <div
      className={`lvl-toggle ${compact ? 'sm' : ''}`}
      role="group"
      aria-label="Explanation comprehension level"
    >
      {LEVEL_OPTIONS.map((opt) => (
        <button
          key={opt.id}
          type="button"
          title={opt.tip}
          className={level === opt.id ? 'active' : ''}
          onClick={() => setLevel(opt.id)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );

  // Scoped mini controls inside Lesson Table step card (fixes BUGS.md #1 / P7!).
  const hasScopedStepSliders =
    allowedControls.has('chalk') ||
    allowedControls.has('speed') ||
    allowedControls.has('aim') ||
    allowedControls.has('elevation') ||
    allowedControls.has('cueWeight') ||
    allowedControls.has('endMass');

  const renderReplayBar = () => (
    <div className="scrub-bar">
      <button
        type="button"
        className="m-btn compact icon-only"
        onClick={() => {
          if (!simResult) return;
          if (playTime >= simResult.totalTime - 0.005) {
            settledAudioFiredRef.current = false;
            audioTimeRef.current = 0;
            firedAudioRef.current.clear();
            setPlayTime(0.001);
            setIsPlaying(true);
          } else {
            setIsPlaying((p) => !p);
          }
        }}
        aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
      >
        {isPlaying ? <Pause size={13} /> : <Play size={13} />}
      </button>
      <button
        type="button"
        className="m-btn compact icon-only"
        onClick={resetShot}
        aria-label="Reset shot"
        title="Reset shot to address"
      >
        <RotateCcw size={13} />
      </button>
      {allowedControls.has('slowmo') && (
        <div className="speed-sel" role="group" aria-label="Replay speed">
          {SPEED_OPTIONS.map((sp) => (
            <button
              key={sp}
              type="button"
              className={playbackSpeed === sp ? 'active' : ''}
              onClick={() => setPlaybackSpeed(sp)}
            >
              {sp}×
            </button>
          ))}
        </div>
      )}
      <div className="scrub-range-wrap">
        <input
          type="range"
          min={0}
          max={simResult?.totalTime ?? 1}
          step={0.005}
          value={Math.min(playTime, simResult?.totalTime ?? 1)}
          onChange={(e) => {
            const nextVal = Number(e.target.value);
            if (nextVal < audioTimeRef.current) firedAudioRef.current.clear();
            audioTimeRef.current = nextVal;
            setIsPlaying(false);
            setPlayTime(nextVal);
          }}
          aria-label="Shot timeline"
        />
      </div>
      <span className="scrub-time">
        {playTime.toFixed(2)}s / {(simResult?.totalTime ?? 0).toFixed(2)}s
      </span>
      <span className={`regime-pill r-${currentRegime}`}>{currentRegime}</span>
    </div>
  );

  return (
    <div className="app-shell arena-bg">
      {/* =================================================================
          VIEW 1: TITLE HUB (Over idling photorealistic 3D 9ft table)
          ================================================================= */}
      {view === 'hub' && (
        <>
          <div className="hub-viewport">
            <BilliardsViewport
              initialBalls={HUB_RACK_BALLS}
              cueBallId={0}
              cue={HUB_CUE}
              simResult={null}
              playTime={0}
              isPlaying={false}
              cameraPreset="rail-low"
              hubHero
              onUserOrbit={() => {}}
              overlays={HUB_OVERLAYS}
              strokePullback={0}
            />
          </div>

          <div className="hub-badge-tr">
            9 FT REGULATION · RUST/WASM LAB PHYSICS
          </div>

          <aside className="hub-panel blueprint-bg" aria-label="Main menu">
            <div className="hub-main">
              <div className="hub-lockup">
                <HeliumTile />
                <div>
                  <h1 className="hub-title">
                    Helium
                    <br />
                    Billiards
                  </h1>
                  <span className="hub-tag">SCIENCE RULES · LAB EDITION</span>
                </div>
              </div>

              <button type="button" className="hub-nav primary" onClick={() => openCodex()}>
                Lessons <small>CODEX · {LESSONS.length}</small>
              </button>
              <button type="button" className="hub-nav" onClick={openSandbox}>
                Sandbox <small>FREE LAB</small>
              </button>
              <button type="button" className="hub-nav" onClick={openCalculators}>
                Calculators <small>AUTO-AIM</small>
              </button>
              <button type="button" className="hub-nav" onClick={openFullGame}>
                Full Game <small>6 GAMES · P2P</small>
              </button>
            </div>

            <div className="hub-footer">
              <span>STATIC · DESKTOP ONLY</span>
              <button type="button" className="m-btn compact" onClick={toggleSfxMute}>
                {sfxMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                {sfxMuted ? 'SFX OFF' : 'SFX ON'}
              </button>
            </div>
          </aside>
        </>
      )}

      {/* =================================================================
          VIEW 2: IN-GAME CODEX (Blueprint Rail + Whiteboard Reader, D-018)
          ================================================================= */}
      {view === 'codex' && activeLesson && (
        <div className="codex-shell">
          <div className="hazard-bar" />

          <aside className="codex-rail blueprint-bg" aria-label="Lesson Codex Navigation">
            <div className="rail-top">
              <button type="button" className="m-btn compact" onClick={() => setView('hub')}>
                <span className="m-key">ESC</span> Hub
              </button>
              <HeliumMini />
            </div>

            <div className="rail-search-wrap">
              <Search size={13} className="rail-search-icon" />
              <input
                type="text"
                className="rail-search"
                value={codexSearch}
                onChange={(e) => setCodexSearch(e.target.value)}
                placeholder="Search experiments..."
                aria-label="Search lessons"
              />
              {codexSearch && (
                <button
                  type="button"
                  className="rail-search-clear"
                  onClick={() => setCodexSearch('')}
                  aria-label="Clear search"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <nav className="rail-tree">
              {codexChapters.map((group) => {
                const isCollapsed = !codexSearch && Boolean(collapsedChapters[group.key]);
                return (
                  <div key={group.key} className="rail-group">
                    <button
                      type="button"
                      className="rail-chapter-btn"
                      onClick={() => toggleChapter(group.key)}
                    >
                      <span>{group.title}</span>
                      {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                    </button>
                    {!isCollapsed &&
                      group.items.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`rail-lesson-btn ${item.id === activeLesson.id ? 'active' : ''}`}
                          onClick={() => {
                            setActiveLessonId(item.id);
                            setStepIndex(0);
                            playLabSfx('ui');
                            readerPaneRef.current?.scrollTo({ top: 0 });
                          }}
                        >
                          <span className="rail-lesson-num">
                            {item.phase === 'qa' ? `Q${item.order}` : String(item.order).padStart(2, '0')}
                          </span>
                          <span>{item.title}</span>
                        </button>
                      ))}
                  </div>
                );
              })}

              {codexChapters.length === 0 && (
                <div className="rail-meta-empty" style={{ padding: '12px 6px', fontSize: 12, color: '#a6d0f5' }}>
                  No lessons match &ldquo;{codexSearch}&rdquo;.
                </div>
              )}

              {/* Collapsible Glossary index at bottom of Codex rail */}
              <div className="rail-group" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className="rail-chapter-btn"
                  onClick={() => toggleChapter('glossary')}
                >
                  <span>Glossary ({GLOSSARY.length})</span>
                  {collapsedChapters.glossary ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </button>
                {!collapsedChapters.glossary && (
                  <div className="rail-glossary-chips">
                    {GLOSSARY.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        className="rail-glossary-chip"
                        onClick={() => {
                          setOpenGlossary(g);
                          playLabSfx('ui');
                        }}
                      >
                        {g.term}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </nav>
          </aside>

          <main className="codex-reader whiteboard-bg" ref={readerPaneRef}>
            <header className="reader-sticky-head">
              <div className="reader-sticky-title">
                <div className="reader-sticky-meta">
                  <span className={`kind-tag k-${activeLesson.kind}`}>
                    {activeLesson.kind.toUpperCase()}
                  </span>
                  <span className="reader-meta-txt">
                    ~{activeLesson.estimatedMinutes} min · {activeLesson.steps.length} table steps
                  </span>
                </div>
                <h1>{activeLesson.title}</h1>
              </div>
              <div className="reader-sticky-actions">
                {renderLevelToggle()}
                <button
                  type="button"
                  className="m-btn yellow"
                  onClick={() => enterLessonTable(activeLesson, 0)}
                >
                  Launch Table <ArrowRight size={14} />
                </button>
              </div>
            </header>

            <article className="reader-column">
              <p className="reader-question">{activeLesson.question}</p>
              <p className="reader-summary">{activeLesson.summary[level]}</p>

              {activeLesson.blocks.map((blk) => {
                if (blk.type === 'prose') {
                  return (
                    <p key={blk.id} className="reader-prose">
                      {blk.text[level]}
                    </p>
                  );
                }
                if (blk.type === 'callout') {
                  const defaultLabel =
                    blk.tone === 'myth' ? 'BUSTED MYTH:' : blk.tone === 'tip' ? 'CONSIDER THE FOLLOWING:' : 'LAB NOTE:';
                  return (
                    <div key={blk.id} className={`sticky-note tone-${blk.tone}`}>
                      <span
                        className="tape"
                        style={{ top: -7, left: 20, transform: 'rotate(-4deg)' }}
                      />
                      <div className="sticky-title">{blk.title || defaultLabel}</div>
                      <p>{blk.text[level]}</p>
                    </div>
                  );
                }
                if (blk.type === 'equation') {
                  if (level !== 'technical') {
                    return (
                      <div key={blk.id} className="sticky-note tone-tip">
                        <span
                          className="tape"
                          style={{ top: -7, right: 20, transform: 'rotate(5deg)' }}
                        />
                        <div className="sticky-title">{blk.label}</div>
                        <p>{blk.caption[level]}</p>
                      </div>
                    );
                  }
                  return (
                    <div key={blk.id} className="block-equation">
                      <span
                        className="tape"
                        style={{ top: -7, left: 18, transform: 'rotate(-5deg)' }}
                      />
                      <div className="eq-label">{blk.label}</div>
                      <code className="eq-formula">{blk.formula}</code>
                      <p className="eq-caption">{blk.caption[level]}</p>
                    </div>
                  );
                }
                if (blk.type === 'diagram') {
                  return (
                    <figure key={blk.id} className="reading-figure">
                      <span
                        className="tape"
                        style={{ top: -7, left: 24, transform: 'rotate(-7deg)' }}
                      />
                      <span
                        className="tape"
                        style={{ top: -7, right: 24, transform: 'rotate(6deg)' }}
                      />
                      <div className="figure-title">{blk.title}</div>
                      <LessonDiagram diagramId={blk.diagramId} />
                      <figcaption>{blk.caption[level]}</figcaption>
                    </figure>
                  );
                }
                return null;
              })}

              {activeLesson.glossaryRefs.length > 0 && (
                <div className="reader-glossary">
                  <span className="strip-label">Key terms in this experiment</span>
                  <div className="glossary-chips">
                    {activeLesson.glossaryRefs.map((gid) => {
                      const entry = GLOSSARY_BY_ID.get(gid);
                      if (!entry) return null;
                      return (
                        <button
                          key={gid}
                          type="button"
                          className="glossary-chip"
                          onClick={() => {
                            setOpenGlossary(entry);
                            playLabSfx('ui');
                          }}
                        >
                          {entry.term}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="reader-footer-cta">
                <div>
                  <strong>Ready to test it on the table?</strong>
                  <span>
                    {activeLesson.steps.length} guided 3D steps with scoped controls and live replay.
                  </span>
                </div>
                <button
                  type="button"
                  className="m-btn yellow"
                  onClick={() => enterLessonTable(activeLesson, 0)}
                >
                  Open Interactive Table <ArrowRight size={14} />
                </button>
              </div>
            </article>
          </main>
        </div>
      )}

      {/* =================================================================
          VIEWS 3–6: FULL-VIEWPORT 3D TABLE (Lesson Table, Sandbox, Calc, Game)
          ================================================================= */}
      {(showInteractiveTable || view === 'full-game') && (
        <div className="table-shell" inert={pauseOpen || switcherOpen}>
          <div className="hazard-bar" />

          <main className="viewport-area arena-bg">
            <BilliardsViewport
              initialBalls={view === 'full-game' ? game.displayedBalls : balls}
              cueBallId={view === 'full-game' ? 0 : cueBallId}
              cue={view === 'full-game' ? game.displayedCue : cue}
              equipmentOverrides={view === 'full-game' ? undefined : overrides}
              simResult={view === 'full-game' ? game.activeSim : simResult}
              playTime={view === 'full-game' ? game.playTime : playTime}
              isPlaying={view === 'full-game' ? game.isPlaying : isPlaying}
              cameraPreset={cameraPreset}
              onUserOrbit={() => setCameraPreset('free')}
              overlays={
                view === 'full-game'
                  ? {
                      showPath: game.guidesEnabled && game.showPathGuide,
                      showGeometry: game.guidesEnabled && game.showGeoGuide,
                      showTangent: false,
                      showVectors: game.guidesEnabled && game.showVecGuide,
                    }
                  : overlays
              }
              strokePullback={view === 'full-game' ? game.strokePullback : strokePullback}
              onPickBall={
                view === 'calculators' && calcMode === 'shot'
                  ? (bid) => {
                      if (bid === cueBallId) return;
                      setCalcTargetBall(bid);
                      void runCalculator('shot', bid);
                    }
                  : view === 'full-game' && game.match && game.isMyTurn && !game.shotBusy && !game.isAnimatingLive && !game.isReplayingLast
                    ? game.pickMode === 'call' && game.match.config.callShot && !game.match.isBreakShot
                      ? (bid) => {
                          if (bid !== 0) game.setCalledBallId(bid);
                        }
                      : game.pickMode === 'aim'
                        ? (bid) => {
                            if (bid === 0) return;
                            const target = game.match?.balls.find((b) => b.id === bid);
                            if (target) game.aimTowardSpot(target.x, target.y);
                          }
                        : undefined
                    : undefined
              }
              onPickWall={
                view === 'calculators' && calcMode === 'wall'
                  ? (wl) => {
                      setCalcWall(wl);
                      void runCalculator('wall', undefined, undefined, wl);
                    }
                  : undefined
              }
              onPickPocket={
                view === 'calculators' && (calcMode === 'shot' || calcMode === 'wall')
                  ? (pid) => {
                      setCalcPocketId(pid);
                      void runCalculator(calcMode, undefined, pid);
                    }
                  : view === 'full-game' &&
                      game.match &&
                      game.isMyTurn &&
                      !game.shotBusy &&
                      !game.isAnimatingLive &&
                      !game.isReplayingLast &&
                      game.pickMode === 'call' &&
                      game.match.config.callShot &&
                      !game.match.isBreakShot
                    ? (pid) => game.setCalledPocketId(pid)
                    : undefined
              }
              onPickSpot={
                view === 'calculators' && calcMode === 'position'
                  ? (x, y) => {
                      const pt = { x, y };
                      setCalcTargetSpot(pt);
                      void runCalculator('position', undefined, undefined, undefined, pt);
                    }
                  : view === 'full-game' && game.match && game.isMyTurn && !game.shotBusy && !game.isAnimatingLive && !game.isReplayingLast
                    ? game.pickMode === 'place' && game.match.ballInHand
                      ? (x, y) => game.placeCueBall(x, y)
                      : game.pickMode === 'aim'
                        ? (x, y) => game.aimTowardSpot(x, y)
                        : undefined
                    : undefined
              }
              allowEdgeSpotPick={view === 'full-game' && game.pickMode === 'aim'}
              canPullCue={
                view === 'full-game'
                  ? Boolean(
                      game.match &&
                        game.isMyTurn &&
                        !game.shotBusy &&
                        !game.isAnimatingLive &&
                        !game.isReplayingLast &&
                        game.onlineStatus !== 'duplicate-tab',
                    )
                  : allowedControls.has('speed') && allowedControls.has('shoot') && !hasShot && !simBusy
              }
              cueSpeedRange={
                view === 'full-game'
                  ? { min: 0.4, max: 5.5 }
                  : view === 'sandbox'
                    ? { min: 0.3, max: 6.0 }
                    : view === 'calculators'
                      ? { min: 0.5, max: 5.0 }
                      : { min: 0.6, max: 3.8 }
              }
              onPullCueSpeed={(speedMps) => {
                if (view === 'full-game') {
                  game.setCue((c) => ({ ...c, speedMps }));
                } else {
                  resetShot();
                  if (view === 'calculators') invalidateCalcResults();
                  setCue((c) => ({ ...c, speedMps }));
                }
              }}
              onPullCueShoot={(speedMps) => {
                if (view === 'full-game') {
                  game.shootAtSpeed(speedMps);
                } else {
                  resetShot();
                  if (view === 'calculators') invalidateCalcResults();
                  autoShootPendingRef.current = true;
                  setCue((c) => ({ ...c, speedMps }));
                }
              }}
              highlightBallId={
                view === 'calculators' && calcMode === 'shot'
                  ? calcTargetBall
                  : view === 'full-game' && game.match && !game.match.isBreakShot
                    ? game.calledBallId
                    : null
              }
              highlightPocketId={
                view === 'calculators' && (calcMode === 'shot' || calcMode === 'wall')
                  ? calcPocketId
                  : view === 'full-game' && game.match
                    ? game.calledPocketId !== null
                      ? game.calledPocketId
                      : game.match.config.variant === 'one-pocket'
                        ? game.match.targetPockets[game.match.turn]
                        : null
                    : null
              }
              highlightWall={view === 'calculators' && calcMode === 'wall' ? calcWall : null}
              targetSpot={view === 'calculators' && calcMode === 'position' ? calcTargetSpot : null}
            />

            {/* Top-Left Identity / Mode Pills (D-023) */}
            {view === 'full-game' ? (
              <FullGameTopLeft
                variant={game.variant}
                mode={game.mode}
                match={game.match}
                onlineCode={game.onlineCode}
                seatsLocked={game.seatsLocked}
                seatRole={game.seatRole}
                onPause={() => {
                  setPauseOpen(true);
                  playLabSfx('ui');
                }}
                onLeave={game.leaveMatch}
              />
            ) : (
            <div className="t-tl">
              <button
                type="button"
                className="m-btn compact"
                aria-label="Pause menu (Esc)"
                title="Pause menu (Esc)"
                onClick={() => {
                  setPauseOpen(true);
                  playLabSfx('ui');
                }}
              >
                <span className="m-key">ESC</span>
              </button>

              {view === 'lesson-table' && activeLesson && (
                <>
                  <div className="t-pill">
                    <HeliumMini compact />
                    <span>{activeLesson.title}</span>
                    <em>
                      {stepIndex + 1}/{activeLesson.steps.length}
                    </em>
                  </div>
                  <button
                    type="button"
                    className="m-btn compact"
                    onClick={() => {
                      setSwitcherOpen(true);
                      playLabSfx('ui');
                    }}
                  >
                    <span className="m-key">J</span> Switch
                  </button>
                  <button
                    type="button"
                    className="m-btn compact"
                    onClick={() => openCodex(activeLesson)}
                  >
                    <BookOpen size={12} /> Guide
                  </button>
                </>
              )}

              {view === 'sandbox' && (
                <div className="t-pill">
                  <HeliumMini compact />
                  <span>SANDBOX</span>
                  <em>FREE LAB</em>
                </div>
              )}

              {view === 'calculators' && (
                <>
                  <div className="t-pill">
                    <HeliumMini compact />
                    <span>AUTO-AIM</span>
                  </div>
                  <div className="hud-group" role="group" aria-label="Calculator mode">
                    {(['shot', 'wall', 'position'] as CalcMode[]).map((cm) => (
                      <button
                        key={cm}
                        type="button"
                        className={`hud-seg-btn ${calcMode === cm ? 'active' : ''}`}
                        onClick={() => {
                          if (cm === calcMode) return;
                          calcSeqRef.current += 1;
                          setCalcBusy(false);
                          setCalcMode(cm);
                          setSimResult(null);
                          setSelectedPosStyle(null);
                          setPosOpts(null);
                          if (cm === 'position') {
                            setWallSol(null);
                            if (shotSol) {
                              setCue((c) => ({
                                ...c,
                                aimDeg: Number(shotSol.physicsAimDeg.toFixed(2)),
                              }));
                            } else if (calcMode === 'wall' || wallSol) {
                              setCue((c) => ({ ...c, aimDeg: 18 }));
                            }
                          }
                          resetShot();
                          playLabSfx('ui');
                        }}
                      >
                        {cm === 'shot' ? 'Shot' : cm === 'wall' ? 'Wall' : 'Pos'}
                      </button>
                    ))}
                  </div>
                </>
              )}

            </div>
            )}

            {/* Full Game Slim Match Bug Top-Center (R2 #6: A) */}
            {view === 'full-game' && (
              <FullGameMatchBug
                match={game.match}
                variant={game.variant}
                mode={game.mode}
                seatRole={game.seatRole}
              />
            )}

            {/* Top-Right Camera Views (5) + Step-Scoped Overlays + Sandbox Drawer Toggle */}
            <div className="t-tr">
              <div className="t-row">
                <div className="hud-group" role="group" aria-label="Camera presets">
                  <span className="hud-icon-tag" title="Keys: 1 Overhead · 2 Contact · 3 Follow · C Cycle">
                    <Compass size={12} />
                  </span>
                  {CAMERA_OPTIONS.map((cam) => (
                    <button
                      key={cam.id}
                      type="button"
                      className={`hud-seg-btn ${cameraPreset === cam.id ? 'active' : ''}`}
                      onClick={() => setCameraPreset(cam.id)}
                      title={cam.keyHint ? `${cam.label} camera (key ${cam.keyHint})` : `${cam.label} camera`}
                    >
                      {cam.label}
                    </button>
                  ))}
                </div>
              </div>

              {view === 'full-game' ? (
                <div className="t-row">
                  <div className="hud-group" role="group" aria-label="Assisted guides">
                    <button
                      type="button"
                      className={`hud-seg-btn ${game.guidesEnabled ? 'active yellow-seg' : ''}`}
                      onClick={() => game.setGuidesEnabled((g) => !g)}
                      title="Real pool has no aim or path lines — toggle only for training assistance"
                    >
                      {game.guidesEnabled ? 'Guides (Assisted)' : 'Guides Off'}
                    </button>
                    {game.guidesEnabled && (
                      <>
                        <button
                          type="button"
                          className={`hud-seg-btn ${game.showGeoGuide ? 'active' : ''}`}
                          onClick={() => game.setShowGeoGuide((v) => !v)}
                        >
                          Aim
                        </button>
                        <button
                          type="button"
                          className={`hud-seg-btn ${game.showPathGuide ? 'active green' : ''}`}
                          onClick={() => game.setShowPathGuide((v) => !v)}
                        >
                          Trail
                        </button>
                        <button
                          type="button"
                          className={`hud-seg-btn ${game.showVecGuide ? 'active blue' : ''}`}
                          onClick={() => game.setShowVecGuide((v) => !v)}
                        >
                          Vec
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div className="t-row">
                  <div className="hud-group" role="group" aria-label="Overlay toggles">
                    {allowedOverlays.has('path') && (
                      <button
                        type="button"
                        className={`hud-seg-btn ${overlays.showPath ? 'active green' : ''}`}
                        onClick={() => setOverlays((o) => ({ ...o, showPath: !o.showPath }))}
                        title="Orange = sliding, Teal = rolling, Gold = airborne"
                      >
                        Path
                      </button>
                    )}
                    {allowedOverlays.has('geometry') && (
                      <button
                        type="button"
                        className={`hud-seg-btn ${overlays.showGeometry ? 'active' : ''}`}
                        onClick={() => setOverlays((o) => ({ ...o, showGeometry: !o.showGeometry }))}
                      >
                        Geo
                      </button>
                    )}
                    {allowedOverlays.has('tangent') && (
                      <button
                        type="button"
                        className={`hud-seg-btn ${overlays.showTangent ? 'active blue' : ''}`}
                        onClick={() => setOverlays((o) => ({ ...o, showTangent: !o.showTangent }))}
                      >
                        90° Tan
                      </button>
                    )}
                    {allowedOverlays.has('vectors') && (
                      <button
                        type="button"
                        className={`hud-seg-btn ${overlays.showVectors ? 'active blue' : ''}`}
                        onClick={() => setOverlays((o) => ({ ...o, showVectors: !o.showVectors }))}
                      >
                        Vec
                      </button>
                    )}
                  </div>

                  {view === 'sandbox' && (
                    <button
                      type="button"
                      className={`m-btn compact ${drawerOpen ? 'yellow' : ''}`}
                      onClick={() => setDrawerOpen((d) => !d)}
                    >
                      <SlidersHorizontal size={12} /> Controls
                    </button>
                  )}
                </div>
              )}
            </div>

            {simError && <div className="sim-error">{simError}</div>}

            {/* Floating Bottom Corners (R3 #3: A) */}
            {view !== 'full-game' ? (
              <div className="t-bot">
                {/* Bottom-Left: Sticky-Note Step Prompt or Calculator Hypothesis */}
                {view === 'lesson-table' && activeLesson && activeStep ? (
                  <div className="t-step-card">
                    <span
                      className="tape"
                      style={{ top: -7, left: 16, width: 38, height: 10, transform: 'rotate(-5deg)' }}
                    />
                    <div className="t-step-head">
                      <h2 className="t-step-title">
                        STEP {stepIndex + 1}: {activeStep.title}
                      </h2>
                      {renderLevelToggle(true)}
                    </div>
                    <p className="t-step-prose">{activeStep.instruction[level]}</p>

                    {hasScopedStepSliders && (
                      <div className="t-step-controls">
                        {allowedControls.has('chalk') && (
                          <div className="quick-row">
                            <button
                              type="button"
                              className={`btn-mini ${(overrides.chalkMuStatic ?? 0.6) > 0.3 ? 'active' : ''}`}
                              onClick={() => {
                                resetShot();
                                setSimResult(null);
                                playLabSfx('chalk');
                                setOverrides((o) => ({
                                  ...o,
                                  chalkMuStatic: 0.6,
                                  chalkMuKinetic: 0.18,
                                }));
                              }}
                            >
                              Fresh Chalk
                            </button>
                            <button
                              type="button"
                              className={`btn-mini danger ${(overrides.chalkMuStatic ?? 0.6) <= 0.3 ? 'active' : ''}`}
                              onClick={() => {
                                resetShot();
                                setSimResult(null);
                                setOverrides((o) => ({
                                  ...o,
                                  chalkMuStatic: 0.15,
                                  chalkMuKinetic: 0.08,
                                }));
                              }}
                            >
                              Unchalked
                            </button>
                          </div>
                        )}
                        {allowedControls.has('speed') && (
                          <label className="step-slider">
                            <span className="step-slider-row">
                              <span>Cue speed</span>
                              <span>{cue.speedMps.toFixed(2)} m/s</span>
                            </span>
                            <input
                              type="range"
                              min={0.6}
                              max={3.8}
                              step={0.05}
                              value={cue.speedMps}
                              onChange={(e) => {
                                resetShot();
                                setCue((c) => ({ ...c, speedMps: Number(e.target.value) }));
                              }}
                            />
                          </label>
                        )}
                        {allowedControls.has('aim') && (
                          <AimControl
                            label="Aim angle"
                            value={cue.aimDeg}
                            min={-30}
                            max={30}
                            wrap={false}
                            sliderStep={0.05}
                            onChange={(aimDeg) => {
                              resetShot();
                              setCue((c) => ({ ...c, aimDeg }));
                            }}
                          />
                        )}
                        {allowedControls.has('elevation') && (
                          <label className="step-slider">
                            <span className="step-slider-row">
                              <span>Cue elevation (lift butt)</span>
                              <span>{cue.elevationDeg.toFixed(1)}°</span>
                            </span>
                            <input
                              type="range"
                              min={0}
                              max={55}
                              step={0.5}
                              value={cue.elevationDeg}
                              onChange={(e) => {
                                resetShot();
                                setCue((c) => ({ ...c, elevationDeg: Number(e.target.value) }));
                              }}
                            />
                          </label>
                        )}
                        {allowedControls.has('cueWeight') && (
                          <label className="step-slider">
                            <span className="step-slider-row">
                              <span>Cue weight</span>
                              <span>{((overrides.cueMassKg ?? 0.539) / 0.0283495).toFixed(1)} oz</span>
                            </span>
                            <input
                              type="range"
                              min={14}
                              max={25}
                              step={0.5}
                              value={(overrides.cueMassKg ?? 0.539) / 0.0283495}
                              onChange={(e) => {
                                resetShot();
                                setOverrides((o) => ({
                                  ...o,
                                  cueMassKg: Number(e.target.value) * 0.0283495,
                                }));
                              }}
                            />
                          </label>
                        )}
                        {allowedControls.has('endMass') && (
                          <label className="step-slider">
                            <span className="step-slider-row">
                              <span>Shaft end-mass (squirt)</span>
                              <span>{((overrides.endMassKg ?? 0.018) * 1000).toFixed(0)} g</span>
                            </span>
                            <input
                              type="range"
                              min={6}
                              max={30}
                              step={1}
                              value={(overrides.endMassKg ?? 0.018) * 1000}
                              onChange={(e) => {
                                resetShot();
                                setOverrides((o) => ({
                                  ...o,
                                  endMassKg: Number(e.target.value) / 1000,
                                }));
                              }}
                            />
                          </label>
                        )}
                      </div>
                    )}

                    <div className="t-step-nav">
                      <button
                        type="button"
                        className="m-btn compact"
                        disabled={stepIndex === 0}
                        onClick={() => enterLessonTable(activeLesson, stepIndex - 1)}
                      >
                        <ArrowLeft size={12} /> Back
                      </button>
                      {stepIndex < activeLesson.steps.length - 1 ? (
                        <button
                          type="button"
                          className="m-btn compact blue"
                          onClick={() => enterLessonTable(activeLesson, stepIndex + 1)}
                        >
                          Next <ArrowRight size={12} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="m-btn compact green"
                          onClick={() => openCodex(activeLesson)}
                        >
                          Done · Codex
                        </button>
                      )}
                    </div>
                  </div>
                ) : view === 'calculators' ? (
                  <div className="t-step-card calc">
                    <span
                      className="tape"
                      style={{ top: -7, left: 16, width: 38, height: 10, transform: 'rotate(-4deg)' }}
                    />
                    <div className="t-step-head">
                      <h2 className="t-step-title">
                        {calcMode === 'shot'
                          ? `HYPOTHESIS: #${calcTargetBall} → ${POCKET_NAMES[calcPocketId]}`
                          : calcMode === 'wall'
                            ? `BANK: ${calcWall.toUpperCase()} RAIL → ${POCKET_NAMES[calcPocketId]}`
                            : 'POSITION: CLICK CLOTH SPOT'}
                      </h2>
                      <div style={{ display: 'inline-flex', gap: 5 }}>
                        <button type="button" className="m-btn compact" onClick={resetCalculators}>
                          <RotateCcw size={11} /> Reset
                        </button>
                        <button
                          type="button"
                          className="m-btn compact blue"
                          disabled={calcBusy}
                          onClick={() => void runCalculator()}
                        >
                          {calcBusy ? 'Solving...' : 'Solve & Aim'}
                        </button>
                      </div>
                    </div>

                    {calcMode === 'shot' && (
                      <>
                        <p className="t-step-prose">
                          Click any target ball (#{calcTargetBall}) and pocket ({POCKET_NAMES[calcPocketId]}), then Solve &amp; Aim and shoot to test it.
                        </p>
                        {shotSol && (
                          <div className="calc-metrics">
                            <span>Geo: {shotSol.geometricAimDeg.toFixed(2)}°</span>
                            <span>Real: {shotSol.physicsAimDeg.toFixed(2)}°</span>
                            <span>
                              Adj: {shotSol.adjustmentDeg >= 0 ? '+' : ''}
                              {shotSol.adjustmentDeg.toFixed(2)}°
                            </span>
                            <span>Cut: {shotSol.cutAngleDeg.toFixed(1)}°</span>
                            <span className={shotSol.pocketsBall ? 'badge-ok' : 'badge-warn'}>
                              {shotSol.pocketsBall
                                ? 'MAKES IT'
                                : `${(shotSol.missDistanceM * 100).toFixed(1)} cm off`}
                            </span>
                          </div>
                        )}
                      </>
                    )}

                    {calcMode === 'wall' && (
                      <>
                        <p className="t-step-prose">
                          Click any rail ({calcWall}) and pocket ({POCKET_NAMES[calcPocketId]}). Expand Tip Contact to watch English widen or tighten the bank!
                        </p>
                        {wallSol && (
                          <div className="calc-metrics">
                            <span>Mirror: {wallSol.geometricAimDeg.toFixed(2)}°</span>
                            <span>Real: {wallSol.physicsAimDeg.toFixed(2)}°</span>
                            <span>
                              Adj: {wallSol.adjustmentDeg >= 0 ? '+' : ''}
                              {wallSol.adjustmentDeg.toFixed(2)}°
                            </span>
                            <span className={wallSol.pocketsBall ? 'badge-ok' : 'badge-warn'}>
                              {wallSol.pocketsBall
                                ? 'MAKES IT'
                                : `${(wallSol.missDistanceM * 100).toFixed(1)} cm off`}
                            </span>
                          </div>
                        )}
                      </>
                    )}

                    {calcMode === 'position' && (
                      <>
                        <p className="t-step-prose">
                          Click anywhere on the cloth where you want the cue ball to stop, then pick a route below.
                        </p>
                        {posOpts && posOpts.length > 0 && !posOpts[0].reachable && (
                          <div className="calc-metrics">
                            <span className="badge-warn">
                              Target unreachable along this aim line (closest {(posOpts[0].errorM * 100).toFixed(1)} cm)
                            </span>
                          </div>
                        )}
                        {posOpts && (
                          <div className="pos-grid">
                            {posOpts.map((opt) => (
                              <button
                                key={opt.style}
                                type="button"
                                className={`btn-mini ${selectedPosStyle === opt.style ? 'active' : ''}`}
                                onClick={() => {
                                  resetShot();
                                  setSimResult(null);
                                  setSelectedPosStyle(opt.style);
                                  setCue((c) => ({
                                    ...c,
                                    aimDeg: opt.aimDeg,
                                    offsetA: opt.offsetA,
                                    offsetB: opt.offsetB,
                                    speedMps: Number(opt.cueSpeedMps.toFixed(2)),
                                  }));
                                }}
                              >
                                {opt.style} · {opt.cueSpeedMps.toFixed(1)}m/s (±
                                {(opt.errorM * 100).toFixed(1)}cm)
                              </button>
                            ))}
                          </div>
                        )}
                        {hasShot && !isPlaying && simResult && calcTargetSpot && (() => {
                          const lastRow = simResult.frames[simResult.frames.length - 1] ?? [];
                          const cb = lastRow.find((b) => b.id === cueBallId);
                          if (!cb || cb.pocketId !== null) {
                            return (
                              <div className="calc-metrics">
                                <span className="badge-err">Cue ball left the playing bed</span>
                              </div>
                            );
                          }
                          const errCm =
                            Math.hypot(cb.pos[0] - calcTargetSpot.x, cb.pos[1] - calcTargetSpot.y) *
                            100;
                          return (
                            <div className="calc-metrics">
                              <span className={errCm <= 6 ? 'badge-ok' : 'badge-warn'}>
                                {errCm.toFixed(1)} cm off target
                              </span>
                            </div>
                          );
                        })()}
                      </>
                    )}

                    <div className="t-step-controls">
                      <AimControl
                        label="Aim angle"
                        value={cue.aimDeg}
                        min={-180}
                        max={180}
                        wrap
                        sliderStep={0.05}
                        onChange={(aimDeg) => {
                          resetShot();
                          invalidateCalcResults();
                          setCue((c) => ({ ...c, aimDeg }));
                        }}
                      />
                      <div className="game-slider-split">
                        <SpeedControl
                          label="Speed"
                          value={cue.speedMps}
                          min={0.5}
                          max={5.0}
                          sliderStep={0.05}
                          onChange={(speedMps) => {
                            resetShot();
                            invalidateCalcResults();
                            setCue((c) => ({ ...c, speedMps }));
                          }}
                        />
                        <label className="step-slider">
                          <span className="step-slider-row">
                            <span>Lift</span>
                            <code>{cue.elevationDeg.toFixed(1)}°</code>
                          </span>
                          <input
                            type="range"
                            aria-label="Cue lift slider"
                            min={0}
                            max={45}
                            step={0.5}
                            value={cue.elevationDeg}
                            onChange={(e) => {
                              resetShot();
                              invalidateCalcResults();
                              setCue((c) => ({ ...c, elevationDeg: Number(e.target.value) }));
                            }}
                          />
                        </label>
                      </div>
                      {cue.elevationDeg > 0 && (
                        <span className="game-hint">Manual lift active · Solve &amp; Aim resets to flat cue (0°).</span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div style={{ width: 1 }} />
                )}

                {/* Bottom-Center: Hazard-framed SHOOT! + Post-Shot Replay Bar ONLY after shooting */}
                <div className="t-center">
                  {hasShot && allowedControls.has('playback') && renderReplayBar()}
                  <span className="hazard-trim">
                    <button
                      type="button"
                      className="m-btn yellow shoot-btn"
                      onClick={triggerShoot}
                      disabled={!simResult || simBusy}
                    >
                      <span className="m-key">SPACE</span>
                      <Zap size={15} />
                      {hasShot ? 'RE-SHOOT!' : 'SHOOT!'}
                    </button>
                  </span>
                </div>

                {/* Bottom-Right: Expandable Tip Contact Badge (NOT shown in Sandbox where it's embedded in drawer!) */}
                <div className="t-br">
                  {((view === 'calculators' && hasShot) ||
                    (view === 'lesson-table' && activeLesson?.id === 'energy-distribution' && hasShot)) && (
                    <EnergyLedgerBar energy={simResult?.energy ?? null} />
                  )}
                  {(view !== 'sandbox' || !drawerOpen) && allowedControls.has('offset') && (
                    <CueContactWidget
                      offsetA={cue.offsetA}
                      offsetB={cue.offsetB}
                      onChange={(a, b) => {
                        resetShot();
                        if (view === 'calculators') invalidateCalcResults();
                        setCue((c) => ({ ...c, offsetA: a, offsetB: b }));
                      }}
                      overrides={overrides}
                      impact={simResult?.impact ?? null}
                      expanded={tipExpanded}
                      onToggleExpand={() => {
                        setTipExpanded((e) => !e);
                        playLabSfx('ui');
                      }}
                    />
                  )}
                  {view === 'sandbox' && !drawerOpen && (
                    <button
                      type="button"
                      className="m-btn compact yellow"
                      onClick={() => setDrawerOpen(true)}
                    >
                      <SlidersHorizontal size={12} /> Open Lab Drawer
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <FullGameBottomHud
                mode={game.mode}
                setMode={game.setMode}
                variant={game.variant}
                onSelectVariant={game.selectVariant}
                playerNames={game.playerNames}
                setPlayerNames={game.setPlayerNames}
                ruleOverrides={game.ruleOverrides}
                setRuleOverrides={game.setRuleOverrides}
                match={game.match}
                cue={game.cue}
                setCue={game.setCue}
                pickMode={game.pickMode}
                setPickMode={game.setPickMode}
                calledBallId={game.calledBallId}
                setCalledBallId={game.setCalledBallId}
                calledPocketId={game.calledPocketId}
                setCalledPocketId={game.setCalledPocketId}
                placeError={game.placeError}
                activeSim={game.activeSim}
                lastSim={game.lastSim}
                isReplayingLast={game.isReplayingLast}
                isAnimatingLive={game.isAnimatingLive}
                isPlaying={game.isPlaying}
                setIsPlaying={game.setIsPlaying}
                playTime={game.playTime}
                setPlayTime={game.setPlayTime}
                playbackSpeed={game.playbackSpeed}
                setPlaybackSpeed={game.setPlaybackSpeed}
                shotBusy={game.shotBusy}
                isMyTurn={game.isMyTurn}
                codeInput={game.codeInput}
                setCodeInput={game.setCodeInput}
                onlineCode={game.onlineCode}
                onlineStatus={game.onlineStatus}
                onlineError={game.onlineError}
                lastRejected={game.lastRejected}
                memberCount={game.memberCount}
                seatsLocked={game.seatsLocked}
                opponentPresent={game.opponentPresent}
                pendingRebindPeerId={game.pendingRebindPeerId}
                onAcceptRebind={game.acceptRebindPeer}
                onIgnoreRebind={game.ignoreRebindPeer}
                seatRole={game.seatRole}
                driftNotice={game.driftNotice}
                copiedLink={game.copiedLink}
                tipExpanded={tipExpanded}
                onToggleTip={() => {
                  setTipExpanded((e) => !e);
                  playLabSfx('ui');
                }}
                onStartLocal={game.startLocalMatch}
                onConnectOnline={(isHost) => void game.connectOnlineTable(isHost)}
                onCopyInvite={() => void game.copyInviteLink()}
                onRematch={game.rematch}
                onLeave={game.leaveMatch}
                onShoot={game.shoot}
                onStartReplayLast={game.startReplayLast}
                onStopReplayLast={game.stopReplayLast}
              />
            )}

            {/* General Sandbox Right Collapsible Drawer (Tip Contact embedded permanently inside!) */}
            {view === 'sandbox' && drawerOpen && (
              <aside className="sandbox-drawer" aria-label="Sandbox Controls Drawer">
                <div className="drawer-head">
                  <span>Sandbox Lab Drawer</span>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setDrawerOpen(false)}
                    aria-label="Close drawer"
                  >
                    <X size={14} />
                  </button>
                </div>
                <div className="drawer-body">
                  {/* Embedded Tip Contact (fixes old hide/overlap bug, R3 #4: A!) */}
                  <CueContactWidget
                    embedded
                    offsetA={cue.offsetA}
                    offsetB={cue.offsetB}
                    onChange={(a, b) => {
                      resetShot();
                      setCue((c) => ({ ...c, offsetA: a, offsetB: b }));
                    }}
                    overrides={overrides}
                    impact={simResult?.impact ?? null}
                  />

                  <EnergyLedgerBar energy={simResult?.energy ?? null} />

                  <section className="control-section">
                    <div className="section-label-row">
                      <span className="section-label">Cue Strike</span>
                      <button
                        type="button"
                        className="btn-nudge"
                        disabled={
                          Math.abs(cue.offsetA) < 0.005 &&
                          Math.abs(cue.offsetB) < 0.005 &&
                          Math.abs(cue.elevationDeg) < 0.05
                        }
                        onClick={() => {
                          resetShot();
                          setCue((c) => ({ ...c, offsetA: 0, offsetB: 0, elevationDeg: 0 }));
                        }}
                        title="Reset tip contact to center and lift to 0° (keeps aim & speed)"
                      >
                        Reset tweaks
                      </button>
                    </div>
                    <AimControl
                      label="Aim angle"
                      value={cue.aimDeg}
                      min={-180}
                      max={180}
                      wrap
                      compact
                      sliderStep={0.05}
                      onChange={(aimDeg) => {
                        resetShot();
                        setCue((c) => ({ ...c, aimDeg }));
                      }}
                    />
                    <SliderRow
                      label="Cue elevation (lift butt)"
                      value={cue.elevationDeg}
                      min={0}
                      max={55}
                      step={0.5}
                      unit="°"
                      onChange={(v) => {
                        resetShot();
                        setCue((c) => ({ ...c, elevationDeg: v }));
                      }}
                    />
                    <SliderRow
                      label="Cue speed"
                      value={cue.speedMps}
                      min={0.3}
                      max={6.0}
                      step={0.05}
                      unit="m/s"
                      onChange={(v) => {
                        resetShot();
                        setCue((c) => ({ ...c, speedMps: v }));
                      }}
                    />
                    <span className="game-hint">Tip: drag 3D cue backward to pull &amp; shoot</span>
                  </section>

                  <section className="control-section">
                    <div className="section-label">Equipment &amp; Tip</div>
                    <SliderRow
                      label="Chalk friction (μ_t)"
                      value={overrides.chalkMuStatic ?? 0.6}
                      min={0.1}
                      max={0.8}
                      step={0.02}
                      unit=""
                      onChange={(v) => {
                        resetShot();
                        setOverrides((o) => ({ ...o, chalkMuStatic: v }));
                      }}
                    />
                    <div className="quick-row">
                      <button
                        type="button"
                        className={`btn-mini ${(overrides.chalkMuStatic ?? 0.6) > 0.3 ? 'active' : ''}`}
                        onClick={() => {
                          resetShot();
                          setSimResult(null);
                          playLabSfx('chalk');
                          setOverrides((o) => ({
                            ...o,
                            chalkMuStatic: 0.65,
                            chalkMuKinetic: 0.18,
                          }));
                        }}
                      >
                        Fresh Chalk
                      </button>
                      <button
                        type="button"
                        className={`btn-mini danger ${(overrides.chalkMuStatic ?? 0.6) <= 0.3 ? 'active' : ''}`}
                        onClick={() => {
                          resetShot();
                          setSimResult(null);
                          setOverrides((o) => ({
                            ...o,
                            chalkMuStatic: 0.15,
                            chalkMuKinetic: 0.08,
                          }));
                        }}
                      >
                        Unchalked
                      </button>
                    </div>
                    <SliderRow
                      label="Cue weight"
                      value={(overrides.cueMassKg ?? 0.539) / 0.0283495}
                      min={14}
                      max={25}
                      step={0.5}
                      unit="oz"
                      onChange={(oz) => {
                        resetShot();
                        setOverrides((o) => ({ ...o, cueMassKg: oz * 0.0283495 }));
                      }}
                    />
                    <SliderRow
                      label="Shaft end-mass (squirt)"
                      value={(overrides.endMassKg ?? 0.018) * 1000}
                      min={6}
                      max={30}
                      step={1}
                      unit="g"
                      onChange={(g) => {
                        resetShot();
                        setOverrides((o) => ({ ...o, endMassKg: g / 1000 }));
                      }}
                    />
                    <div className="quick-row">
                      <button
                        type="button"
                        className={`btn-mini ${(overrides.endMassKg ?? 0.018) < 0.014 ? 'active' : ''}`}
                        onClick={() => {
                          resetShot();
                          setSimResult(null);
                          setOverrides((o) => ({ ...o, endMassKg: 0.009 }));
                        }}
                      >
                        Low-Deflection
                      </button>
                      <button
                        type="button"
                        className={`btn-mini ${(overrides.endMassKg ?? 0.018) >= 0.014 ? 'active' : ''}`}
                        onClick={() => {
                          resetShot();
                          setSimResult(null);
                          setOverrides((o) => ({ ...o, endMassKg: 0.02 }));
                        }}
                      >
                        Std Maple
                      </button>
                    </div>
                    <SliderRow
                      label="Tip curvature radius"
                      value={(overrides.tipCurvatureM ?? 0.0105) * 1000}
                      min={8.5}
                      max={25}
                      step={0.5}
                      unit="mm"
                      onChange={(mm) => {
                        resetShot();
                        setOverrides((o) => ({ ...o, tipCurvatureM: mm / 1000 }));
                      }}
                    />
                  </section>

                  <section className="control-section">
                    <div className="section-label">Cloth &amp; Human Coupling</div>
                    <SliderRow
                      label="Cloth sliding μ_s"
                      value={overrides.clothSlidingMu ?? 0.2}
                      min={0.12}
                      max={0.32}
                      step={0.01}
                      unit=""
                      onChange={(v) => {
                        resetShot();
                        setOverrides((o) => ({ ...o, clothSlidingMu: v }));
                      }}
                    />
                    <SliderRow
                      label="Cloth rolling μ_r"
                      value={overrides.clothRollingMu ?? 0.01}
                      min={0.005}
                      max={0.025}
                      step={0.001}
                      unit=""
                      onChange={(v) => {
                        resetShot();
                        setOverrides((o) => ({ ...o, clothRollingMu: v }));
                      }}
                    />
                    <SliderRow
                      label="Grip firmness (modeled)"
                      value={overrides.gripFirmness ?? 0.5}
                      min={0}
                      max={1}
                      step={0.05}
                      unit=""
                      onChange={(v) => {
                        resetShot();
                        setOverrides((o) => ({ ...o, gripFirmness: v }));
                      }}
                    />
                  </section>
                </div>
              </aside>
            )}
          </main>
        </div>
      )}

      {/* =================================================================
          [ESC] PAUSE MODAL (R3 #6: B)
          ================================================================= */}
      {pauseOpen && (() => {
        const activeOnlineMatch =
          view === 'full-game' &&
          game.mode === 'online' &&
          game.match !== null &&
          game.match.winner === null &&
          game.seatsLocked &&
          game.seatRole !== 'spectator';
        const requestPauseNav = (action: () => void) => {
          if (activeOnlineMatch) {
            setPendingPauseLeave(() => action);
          } else {
            setPendingPauseLeave(null);
            action();
          }
        };
        const closePause = () => {
          setPendingPauseLeave(null);
          setPauseOpen(false);
        };
        return (
        <div className="modal-backdrop" onClick={closePause}>
          <div
            className="console-modal blueprint-bg"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="pause-modal-title"
          >
            <div className="hazard-bar" />
            <div className="modal-head">
              <h2 id="pause-modal-title">
                <HeliumMini compact /> Paused
              </h2>
              <button
                type="button"
                className="icon-btn"
                onClick={closePause}
                aria-label="Resume"
              >
                <X size={15} />
              </button>
            </div>
            <div className="modal-body">
              {pendingPauseLeave ? (
                <>
                  <p className="t-step-prose" style={{ color: '#f4f9ff', marginBottom: 8 }}>
                    Leave your live online match? You can keep your seat by resuming instead.
                  </p>
                  <button
                    type="button"
                    autoFocus
                    className="modal-nav-btn yellow"
                    onClick={() => {
                      const act = pendingPauseLeave;
                      setPendingPauseLeave(null);
                      game.leaveMatch();
                      act();
                    }}
                  >
                    Confirm Leave Match
                  </button>
                  <button
                    type="button"
                    className="modal-nav-btn"
                    onClick={() => setPendingPauseLeave(null)}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    autoFocus
                    className="modal-nav-btn yellow"
                    onClick={closePause}
                  >
                    Resume <span className="m-key">ESC</span>
                  </button>
                  <button
                    type="button"
                    className="modal-nav-btn"
                    onClick={() =>
                      requestPauseNav(() => {
                        setPauseOpen(false);
                        setSwitcherOpen(true);
                      })
                    }
                  >
                    Switch Lesson <span className="m-key">J</span>
                  </button>
                  <button
                    type="button"
                    className="modal-nav-btn"
                    onClick={() => requestPauseNav(() => openCodex(activeLesson))}
                  >
                    Codex Guide <BookOpen size={16} />
                  </button>
                  <button
                    type="button"
                    className="modal-nav-btn"
                    onClick={() => requestPauseNav(openSandbox)}
                  >
                    Sandbox Lab
                  </button>
                  <button
                    type="button"
                    className="modal-nav-btn"
                    onClick={() => requestPauseNav(openCalculators)}
                  >
                    Auto-Aim Calculators
                  </button>
                  <button
                    type="button"
                    className="modal-nav-btn"
                    onClick={() => (view === 'full-game' ? closePause() : openFullGame())}
                  >
                    Full Game (6 Rulesets · P2P)
                  </button>
                  <button
                    type="button"
                    className="modal-nav-btn"
                    onClick={() =>
                      requestPauseNav(() => {
                        resetShot();
                        setSimResult(null);
                        setPauseOpen(false);
                        setView('hub');
                      })
                    }
                  >
                    Title Hub
                  </button>
                  <button type="button" className="m-btn compact" onClick={toggleSfxMute} style={{ marginTop: 4 }}>
                    {sfxMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                    {sfxMuted ? 'Sound Effects: Muted' : 'Sound Effects: On'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
        );
      })()}

      {/* =================================================================
          [J] QUICK LESSON SWITCHER MODAL (R2 #4: D)
          ================================================================= */}
      {switcherOpen && (
        <div className="modal-backdrop" onClick={() => setSwitcherOpen(false)}>
          <div
            className="console-modal wide blueprint-bg"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="switcher-modal-title"
          >
            <div className="hazard-bar" />
            <div className="modal-head">
              <h2 id="switcher-modal-title">
                <HeliumMini compact /> Switch Lesson
              </h2>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSwitcherOpen(false)}
                aria-label="Close switcher"
              >
                <X size={15} />
              </button>
            </div>
            <div className="modal-body">
              <div className="rail-search-wrap">
                <Search size={13} className="rail-search-icon" />
                <input
                  type="text"
                  autoFocus
                  className="rail-search"
                  value={switcherSearch}
                  onChange={(e) => setSwitcherSearch(e.target.value)}
                  placeholder="Jump to lesson..."
                />
              </div>
              {switcherChapters.map((group) => (
                <div key={group.key} className="rail-group">
                  <div className="rail-chapter-btn" style={{ cursor: 'default' }}>
                    {group.title}
                  </div>
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`rail-lesson-btn ${item.id === activeLesson?.id ? 'active' : ''}`}
                      onClick={() => enterLessonTable(item, 0)}
                    >
                      <span className="rail-lesson-num">
                        {item.phase === 'qa' ? `Q${item.order}` : String(item.order).padStart(2, '0')}
                      </span>
                      <span>{item.title}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================
          GLOSSARY RIGHT SLIDE-OVER SHEET (R3 #6: B)
          ================================================================= */}
      {openGlossary && (
        <GlossaryPopover
          entry={openGlossary}
          level={level}
          onLevelChange={setLevel}
          onClose={() => setOpenGlossary(null)}
          onNavigate={handleGlossaryNav}
        />
      )}
    </div>
  );
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (v: number) => void;
}

function SliderRow({ label, value, min, max, step, unit, onChange }: SliderRowProps) {
  const digits = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return (
    <label className="slider-row">
      <span className="slider-head">
        <span>{label}</span>
        <code>
          {value.toFixed(digits)}
          {unit ? ` ${unit}` : ''}
        </code>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}
