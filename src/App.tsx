import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calculator,
  Compass,
  FlaskConical,
  Gamepad2,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react';
import { CueContactWidget } from './components/CueContactWidget';
import { EnergyLedgerBar } from './components/EnergyLedgerBar';
import { GlossaryPopover } from './components/GlossaryPopover';
import { LessonDiagram } from './components/LessonDiagrams';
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
import type {
  MotionRegime,
  PositionOptionResult,
  ShotCalcResult,
  SimResult,
  WallCalcResult,
  WallId,
} from './physics/types';
import { BilliardsViewport } from './scene/BilliardsViewport';

/**
 * Four clean full-screen views — NO permanent split pane (`D-017`, `D-018`).
 */
type AppView = 'menu' | 'reading' | 'lesson-table' | 'sandbox' | 'calculators';
type CalcMode = 'shot' | 'wall' | 'position';

const CALC_BALLS: TablePresetBall[] = [
  { id: 0, x: -0.58, y: -0.18 },
  { id: 1, x: 0.30, y: 0.14 },
  { id: 2, x: 0.55, y: -0.26 },
  { id: 3, x: -0.10, y: 0.34 },
];

const POCKET_NAMES: Record<number, string> = {
  0: 'Head-Right',
  1: 'Side-Right',
  2: 'Foot-Right',
  3: 'Head-Left',
  4: 'Side-Left',
  5: 'Foot-Left',
};

const CAMERA_OPTIONS: Array<{ id: CameraPresetId; label: string }> = [
  { id: 'behind-cue-contact', label: 'Contact' },
  { id: 'behind-cue-follow', label: 'Follow' },
  { id: 'overhead', label: 'Overhead' },
  { id: 'rail-low', label: 'Rail Low' },
  { id: 'free', label: 'Free' },
];

const LEVEL_OPTIONS: Array<{ id: ComprehensionLevel; label: string; tip: string }> = [
  { id: 'plain', label: 'Plain', tip: 'Everyday language and intuition (explanations only)' },
  { id: 'practical', label: 'Practical', tip: 'How it shows up at the table (explanations only)' },
  { id: 'technical', label: 'Technical', tip: 'Exact physics terms & equations (explanations only)' },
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

export function App() {
  const [view, setView] = useState<AppView>('menu');
  const [level, setLevel] = useState<ComprehensionLevel>('plain');
  const [activeLessonId, setActiveLessonId] = useState<string>(LESSONS[0]?.id ?? 'reading-arrows-and-angles');
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);

  // Live table & shot state.
  const [balls, setBalls] = useState<TablePresetBall[]>(() => LESSONS[0]?.presets[0]?.balls ?? DEFAULT_BALLS);
  const [cueBallId, setCueBallId] = useState<number>(0);
  const [cue, setCue] = useState<CueShotConfig>(() => LESSONS[0]?.presets[0]?.cue ?? DEFAULT_CUE);
  const [overrides, setOverrides] = useState<EquipmentOverrides>(
    () => LESSONS[0]?.presets[0]?.overrides ?? {},
  );
  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>(
    () => LESSONS[0]?.presets[0]?.camera ?? 'overhead',
  );
  const [overlays, setOverlays] = useState<OverlayFlags>({
    ...DEFAULT_OVERLAYS,
    ...(LESSONS[0]?.presets[0]?.overlays ?? {}),
  });

  // Simulation & playback state.
  const [simResult, setSimResult] = useState<SimResult | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playTime, setPlayTime] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(0.5);
  const [strokePullback, setStrokePullback] = useState(0);

  // Interactive glossary popover state.
  const [openGlossary, setOpenGlossary] = useState<GlossaryEntry | null>(null);

  // Interactive Calculators ("educational auto-aim", D-022) state.
  const [calcMode, setCalcMode] = useState<CalcMode>('shot');
  const [calcTargetBall, setCalcTargetBall] = useState<number>(1);
  const [calcPocketId, setCalcPocketId] = useState<number>(5);
  const [calcWall, setCalcWall] = useState<WallId>('top');
  const [calcTargetSpot, setCalcTargetSpot] = useState<{ x: number; y: number } | null>({ x: 0.25, y: 0.0 });
  const [shotSol, setShotSol] = useState<ShotCalcResult | null>(null);
  const [wallSol, setWallSol] = useState<WallCalcResult | null>(null);
  const [posOpts, setPosOpts] = useState<PositionOptionResult[] | null>(null);
  const [calcBusy, setCalcBusy] = useState(false);

  const clientRef = useRef<PhysicsClient | null>(null);
  const simSeqRef = useRef(0);
  const calcSeqRef = useRef(0);
  const autoShootPendingRef = useRef(false);
  const shootTimerRef = useRef<number | null>(null);
  const rafRef = useRef(0);
  const lastFrameTsRef = useRef(0);

  const clearShootTimer = useCallback(() => {
    if (shootTimerRef.current !== null) {
      window.clearTimeout(shootTimerRef.current);
      shootTimerRef.current = null;
    }
  }, []);

  const launchPlaybackWithPullback = useCallback(
    (delayMs = 110) => {
      clearShootTimer();
      setIsPlaying(false);
      setPlayTime(0);
      setStrokePullback(0.075);
      shootTimerRef.current = window.setTimeout(() => {
        shootTimerRef.current = null;
        setStrokePullback(0);
        setPlayTime(0.001);
        setIsPlaying(true);
      }, delayMs);
    },
    [clearShootTimer],
  );

  const showTable = view === 'lesson-table' || view === 'sandbox' || view === 'calculators';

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
    if (!showTable) return;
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
  }, [showTable, balls, cueBallId, cue, overrides, launchPlaybackWithPullback]);

  // Smooth playback loop.
  useEffect(() => {
    if (!isPlaying || !simResult) {
      cancelAnimationFrame(rafRef.current);
      return;
    }
    lastFrameTsRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastFrameTsRef.current) / 1000);
      lastFrameTsRef.current = now;
      setPlayTime((prev) => {
        const next = prev + dt * playbackSpeed;
        if (next >= simResult.totalTime) {
          setIsPlaying(false);
          return simResult.totalTime;
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [isPlaying, playbackSpeed, simResult]);

  const applyPreset = useCallback((preset: TablePreset, cameraOverride?: CameraPresetId, autoShoot = false) => {
    clearShootTimer();
    autoShootPendingRef.current = autoShoot;
    setIsPlaying(false);
    setPlayTime(0);
    setStrokePullback(0);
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
  }, [clearShootTimer]);

  const enterReading = useCallback((lesson: LessonModule) => {
    clearShootTimer();
    autoShootPendingRef.current = false;
    setIsPlaying(false);
    setPlayTime(0);
    setActiveLessonId(lesson.id);
    setStepIndex(0);
    setView('reading');
  }, [clearShootTimer]);

  const enterLessonTable = useCallback(
    (lesson: LessonModule, idx = 0) => {
      const safeIdx = Math.max(0, Math.min(lesson.steps.length - 1, idx));
      const step = lesson.steps[safeIdx];
      const preset = lesson.presets.find((p) => p.id === step?.presetId) ?? lesson.presets[0];
      setActiveLessonId(lesson.id);
      setStepIndex(safeIdx);
      setView('lesson-table');
      if (preset) {
        applyPreset(preset, step?.camera, Boolean(step?.autoShoot));
      }
    },
    [applyPreset],
  );

  const handleGlossaryNav = useCallback(
    (dest: GlossaryDestination) => {
      if (dest.type === 'lesson') {
        const found = LESSON_BY_ID.get(dest.id);
        if (found) enterReading(found);
      } else if (dest.type === 'table') {
        const found = LESSON_BY_ID.get(dest.lessonId);
        if (found) enterLessonTable(found, dest.stepIndex ?? 0);
      } else if (dest.type === 'sandbox') {
        const found = PRESET_BY_ID.get(dest.presetId);
        if (found) {
          applyPreset(found.preset);
          setView('sandbox');
          setDrawerOpen(true);
        }
      }
    },
    [enterReading, enterLessonTable, applyPreset],
  );

  const triggerShoot = () => {
    if (!simResult) return;
    launchPlaybackWithPullback(110);
  };

  const resetShot = useCallback(() => {
    clearShootTimer();
    autoShootPendingRef.current = false;
    setIsPlaying(false);
    setPlayTime(0);
    setStrokePullback(0);
  }, [clearShootTimer]);

  const invalidateCalcResults = useCallback(() => {
    calcSeqRef.current += 1;
    setShotSol(null);
    setWallSol(null);
    setPosOpts(null);
  }, []);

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
          if (opts[0]) {
            setCue((c) => ({
              ...c,
              offsetA: opts[0].offsetA,
              offsetB: opts[0].offsetB,
              speedMps: Number(opts[0].cueSpeedMps.toFixed(2)),
              elevationDeg: 0,
            }));
          }
        }
      } catch (err) {
        if (calcSeqRef.current !== seq) return;
        setSimError(err instanceof Error ? err.message : String(err));
      } finally {
        if (calcSeqRef.current === seq) setCalcBusy(false);
      }
    },
    [balls, cueBallId, cue.offsetA, cue.offsetB, cue.speedMps, cue.aimDeg, overrides, calcMode, calcTargetBall, calcPocketId, calcWall, calcTargetSpot, resetShot],
  );

  const resetCalculators = useCallback(() => {
    calcSeqRef.current += 1;
    resetShot();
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
    setSimError(null);
    setCalcBusy(false);
  }, [resetShot]);

  const openCalculators = useCallback(() => {
    resetCalculators();
    setOverlays({ showPath: true, showGeometry: true, showTangent: true, showVectors: true });
    setCameraPreset('overhead');
    setView('calculators');
    setDrawerOpen(false);
  }, [resetCalculators]);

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

  const currentRegime: MotionRegime = useMemo(() => {
    if (!simResult || simResult.frames.length === 0 || playTime <= 0.0005) return 'stationary';
    const idx = Math.min(
      simResult.frames.length - 1,
      Math.max(0, Math.floor(playTime * simResult.sampleHz)),
    );
    const cbIdx = simResult.ballIds.indexOf(cueBallId);
    return simResult.frames[idx]?.[cbIdx]?.regime ?? 'stationary';
  }, [simResult, playTime, cueBallId]);

  const phaseGroups = useMemo(() => {
    const groups: Array<{ title: string; subtitle: string; items: LessonModule[] }> = [
      {
        title: 'Start Here · Visual Basics',
        subtitle: 'No math background needed — learn the arrows, angles, and lines first.',
        items: LESSONS.filter((l) => l.phase === 0),
      },
      {
        title: 'Phase 1 · How a Ball Moves',
        subtitle: 'Build solid fundamentals before adding spin tricks or advanced shots.',
        items: LESSONS.filter((l) => l.phase === 1),
      },
      {
        title: 'Phase 2 · Cue, Hands, Tip & Chalk',
        subtitle: 'Coming next.',
        items: LESSONS.filter((l) => l.phase === 2),
      },
      {
        title: 'Q&A Explainers',
        subtitle: 'Bite-sized answers to interesting questions.',
        items: LESSONS.filter((l) => l.phase === 'qa'),
      },
    ];
    return groups.filter((g) => g.items.length > 0);
  }, []);

  return (
    <div className={`app-shell ${showTable ? 'mode-table' : 'mode-doc'}`}>
      {/* Compact Global Top Bar */}
      <header className="top-bar">
        <button type="button" className="brand-btn" onClick={() => setView('menu')}>
          <span className="brand-mark" />
          <span className="brand-name">helium-biliards</span>
        </button>

        <nav className="mode-tabs" aria-label="Primary modes">
          <button
            type="button"
            className={`mode-tab ${view === 'menu' || view === 'reading' || view === 'lesson-table' ? 'active' : ''}`}
            onClick={() => {
              resetShot();
              calcSeqRef.current += 1;
              setView('menu');
            }}
          >
            <BookOpen size={14} /> Lessons
          </button>
          <button
            type="button"
            className={`mode-tab ${view === 'sandbox' ? 'active' : ''}`}
            onClick={() => {
              resetShot();
              calcSeqRef.current += 1;
              setView('sandbox');
              setDrawerOpen(false);
            }}
          >
            <FlaskConical size={14} /> Sandbox
          </button>
          <button
            type="button"
            className={`mode-tab ${view === 'calculators' ? 'active' : ''}`}
            onClick={openCalculators}
          >
            <Calculator size={14} /> Calculators
          </button>
          <span className="mode-tab disabled" title="Full American games & P2P multiplayer arrive in Milestone 4">
            <Gamepad2 size={14} /> Play
          </span>
        </nav>

        <div className="level-switch" role="group" aria-label="Explanation comprehension level">
          <span className="level-label">Explanations</span>
          <div className="level-pills">
            {LEVEL_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                title={opt.tip}
                className={`level-btn ${level === opt.id ? 'active' : ''}`}
                onClick={() => setLevel(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* VIEW 1: DEDICATED LESSON MENU (No live table — clean, spacious, bite-sized) */}
      {view === 'menu' && (
        <main className="menu-page">
          <div className="menu-inner">
            <div className="menu-hero">
              <h1>Learn real pool physics, one bite-sized piece at a time.</h1>
              <p>
                Every lesson has two separate views: a calm visual guide with diagrams first, then a
                full-screen interactive 3D table with only the controls you need.
              </p>
            </div>

            {phaseGroups.map((group) => (
              <section key={group.title} className="menu-section">
                <div className="menu-section-head">
                  <h2>{group.title}</h2>
                  <span>{group.subtitle}</span>
                </div>
                <div className="menu-grid">
                  {group.items.map((item) => (
                    <article key={item.id} className="lesson-card">
                      <div className="card-top">
                        <span className={`kind-tag k-${item.kind}`}>{item.kind.toUpperCase()}</span>
                        <span className="card-meta">
                          ~{item.estimatedMinutes} min · {item.steps.length} steps
                        </span>
                      </div>
                      <h3>{item.title}</h3>
                      <p className="card-q">{item.question}</p>
                      <p className="card-summary">{item.summary[level]}</p>
                      <div className="card-actions">
                        <button type="button" className="btn-card primary" onClick={() => enterReading(item)}>
                          <BookOpen size={13} /> Read guide
                        </button>
                        <button type="button" className="btn-card" onClick={() => enterLessonTable(item, 0)}>
                          Table view <ArrowRight size={13} />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ))}

            <section className="menu-section">
              <div className="menu-section-head">
                <h2>Glossary</h2>
                <span>Click any term to see it explained in {level} mode with jump links.</span>
              </div>
              <div className="glossary-chips">
                {GLOSSARY.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className="glossary-chip"
                    onClick={() => setOpenGlossary(g)}
                  >
                    {g.term}
                  </button>
                ))}
              </div>
            </section>
          </div>
        </main>
      )}

      {/* VIEW 2: SPACIOUS LESSON READING VIEW (No live 3D table) */}
      {view === 'reading' && activeLesson && (
        <main className="reading-page">
          <article className="reading-inner">
            <div className="reading-nav">
              <button type="button" className="link-btn" onClick={() => setView('menu')}>
                <ArrowLeft size={14} /> All lessons
              </button>
              <button type="button" className="btn-primary" onClick={() => enterLessonTable(activeLesson, 0)}>
                Try it on the 3D table <ArrowRight size={14} />
              </button>
            </div>

            <div className="reading-header">
              <div className="card-top">
                <span className={`kind-tag k-${activeLesson.kind}`}>{activeLesson.kind.toUpperCase()}</span>
                <span className="card-meta">
                  ~{activeLesson.estimatedMinutes} min read · {activeLesson.steps.length} interactive steps
                </span>
              </div>
              <h1>{activeLesson.title}</h1>
              <p className="reading-question">{activeLesson.question}</p>
              <p className="reading-summary">{activeLesson.summary[level]}</p>
            </div>

            <div className="reading-blocks">
              {activeLesson.blocks.map((blk) => {
                if (blk.type === 'prose') {
                  return (
                    <p key={blk.id} className="reading-prose">
                      {blk.text[level]}
                    </p>
                  );
                }
                if (blk.type === 'callout') {
                  return (
                    <div key={blk.id} className={`block-callout tone-${blk.tone}`}>
                      <div className="callout-title">{blk.title}</div>
                      <p>{blk.text[level]}</p>
                    </div>
                  );
                }
                if (blk.type === 'equation') {
                  if (level !== 'technical') {
                    return (
                      <div key={blk.id} className="block-callout tone-tip">
                        <div className="callout-title">{blk.label}</div>
                        <p>{blk.caption[level]}</p>
                      </div>
                    );
                  }
                  return (
                    <div key={blk.id} className="block-equation">
                      <div className="eq-label">{blk.label}</div>
                      <code className="eq-formula">{blk.formula}</code>
                      <p className="eq-caption">{blk.caption[level]}</p>
                    </div>
                  );
                }
                if (blk.type === 'diagram') {
                  return (
                    <figure key={blk.id} className="reading-figure">
                      <div className="figure-title">{blk.title}</div>
                      <LessonDiagram diagramId={blk.diagramId} />
                      <figcaption>{blk.caption[level]}</figcaption>
                    </figure>
                  );
                }
                return null;
              })}
            </div>

            {activeLesson.glossaryRefs.length > 0 && (
              <div className="reading-glossary">
                <span className="strip-label">Key terms in this lesson</span>
                <div className="glossary-chips">
                  {activeLesson.glossaryRefs.map((gid) => {
                    const entry = GLOSSARY_BY_ID.get(gid);
                    if (!entry) return null;
                    return (
                      <button
                        key={gid}
                        type="button"
                        className="glossary-chip"
                        onClick={() => setOpenGlossary(entry)}
                      >
                        {entry.term}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="reading-footer">
              <div>
                <strong>Ready to see it move?</strong>
                <span>Jump to the full-screen 3D table with {activeLesson.steps.length} guided steps.</span>
              </div>
              <button type="button" className="btn-primary lg" onClick={() => enterLessonTable(activeLesson, 0)}>
                Open interactive table <ArrowRight size={15} />
              </button>
            </div>
          </article>
        </main>
      )}

      {/* VIEW 3 & 4: FULL-VIEWPORT 3D POOL TABLE (Zero split pane!) */}
      {showTable && (
        <>
          <main className="viewport-area">
            <BilliardsViewport
              initialBalls={balls}
              cueBallId={cueBallId}
              cue={cue}
              simResult={simResult}
              playTime={playTime}
              isPlaying={isPlaying}
              cameraPreset={cameraPreset}
              onUserOrbit={() => setCameraPreset('free')}
              overlays={overlays}
              strokePullback={strokePullback}
              onPickBall={
                view === 'calculators' && calcMode === 'shot'
                  ? (bid) => {
                      if (bid === cueBallId) return;
                      setCalcTargetBall(bid);
                      void runCalculator('shot', bid);
                    }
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
                  : undefined
              }
              onPickSpot={
                view === 'calculators' && calcMode === 'position'
                  ? (x, y) => {
                      const pt = { x, y };
                      setCalcTargetSpot(pt);
                      void runCalculator('position', undefined, undefined, undefined, pt);
                    }
                  : undefined
              }
              highlightBallId={view === 'calculators' && calcMode === 'shot' ? calcTargetBall : null}
              highlightPocketId={
                view === 'calculators' && (calcMode === 'shot' || calcMode === 'wall') ? calcPocketId : null
              }
              highlightWall={view === 'calculators' && calcMode === 'wall' ? calcWall : null}
              targetSpot={view === 'calculators' && calcMode === 'position' ? calcTargetSpot : null}
            />

            {/* Floating Top-Left: Breadcrumb + Camera Presets */}
            <div className="float-stack-tl">
              {view === 'lesson-table' && activeLesson && (
                <div className="float-bar">
                  <button type="button" className="float-btn" onClick={() => enterReading(activeLesson)}>
                    <ArrowLeft size={12} /> Reading
                  </button>
                  <button type="button" className="float-btn" onClick={() => setView('menu')}>
                    Lessons
                  </button>
                </div>
              )}
              <div className="float-bar">
                <Compass size={13} className="float-icon" />
                {CAMERA_OPTIONS.map((cam) => (
                  <button
                    key={cam.id}
                    type="button"
                    className={`float-btn ${cameraPreset === cam.id ? 'active' : ''}`}
                    onClick={() => setCameraPreset(cam.id)}
                  >
                    {cam.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Floating Top-Right: ONLY Allowed Overlays (plus Sandbox Controls Drawer Toggle) */}
            <div className="float-bar float-tr">
              {allowedOverlays.has('path') && (
                <button
                  type="button"
                  className={`float-btn ${overlays.showPath ? 'active teal' : ''}`}
                  onClick={() => setOverlays((o) => ({ ...o, showPath: !o.showPath }))}
                  title="Orange = sliding, Teal = rolling, Gold = airborne"
                >
                  Path
                </button>
              )}
              {allowedOverlays.has('geometry') && (
                <button
                  type="button"
                  className={`float-btn ${overlays.showGeometry ? 'active' : ''}`}
                  onClick={() => setOverlays((o) => ({ ...o, showGeometry: !o.showGeometry }))}
                >
                  Geometry
                </button>
              )}
              {allowedOverlays.has('tangent') && (
                <button
                  type="button"
                  className={`float-btn ${overlays.showTangent ? 'active' : ''}`}
                  onClick={() => setOverlays((o) => ({ ...o, showTangent: !o.showTangent }))}
                >
                  Tangent
                </button>
              )}
              {allowedOverlays.has('vectors') && (
                <button
                  type="button"
                  className={`float-btn ${overlays.showVectors ? 'active' : ''}`}
                  onClick={() => setOverlays((o) => ({ ...o, showVectors: !o.showVectors }))}
                >
                  Vectors
                </button>
              )}
              {view === 'sandbox' && (
                <button
                  type="button"
                  className={`float-btn drawer-toggle ${drawerOpen ? 'active' : ''}`}
                  onClick={() => setDrawerOpen((d) => !d)}
                >
                  <SlidersHorizontal size={12} /> Controls
                </button>
              )}
            </div>

            {simError && <div className="sim-error">{simError}</div>}

            {/* Floating Educational Auto-Aim Calculator Card (`D-022`) */}
            {view === 'calculators' && (
              <div className="step-card calc-card">
                <div className="step-card-head">
                  <div className="calc-tabs">
                    {(['shot', 'wall', 'position'] as CalcMode[]).map((cm) => (
                      <button
                        key={cm}
                        type="button"
                        className={`btn-step ${calcMode === cm ? 'next' : ''}`}
                        onClick={() => {
                          setCalcMode(cm);
                          resetShot();
                        }}
                      >
                        {cm === 'shot' ? 'Shot' : cm === 'wall' ? 'Wall' : 'Position'}
                      </button>
                    ))}
                  </div>
                  <div className="calc-tabs">
                    <button
                      type="button"
                      className="btn-step"
                      onClick={resetCalculators}
                      title="Reset table, aim, spin, and solved state"
                    >
                      <RotateCcw size={12} /> Reset
                    </button>
                    <button
                      type="button"
                      className="btn-step done"
                      disabled={calcBusy}
                      onClick={() => void runCalculator()}
                    >
                      {calcBusy ? 'Solving...' : 'Solve & Aim'}
                    </button>
                  </div>
                </div>

                {calcMode === 'shot' && (
                  <>
                    <p className="step-instruction">
                      Click any <strong>target ball (#{calcTargetBall})</strong> and any <strong>pocket ({POCKET_NAMES[calcPocketId]})</strong> on the table — then hit Shoot or tweak spin/speed!
                    </p>
                    {shotSol && (
                      <div className="calc-metrics">
                        <span>Geo aim: <code>{shotSol.geometricAimDeg.toFixed(1)}°</code></span>
                        <span>Physics aim: <code>{shotSol.physicsAimDeg.toFixed(1)}°</code></span>
                        <span>Adjust: <code>{shotSol.adjustmentDeg >= 0 ? '+' : ''}{shotSol.adjustmentDeg.toFixed(2)}°</code></span>
                        <span>Cut: <code>{shotSol.cutAngleDeg.toFixed(1)}°</code></span>
                        <span className={shotSol.pocketsBall ? 'badge-ok' : 'badge-warn'}>
                          {shotSol.pocketsBall ? 'MAKES IT' : `MISS ${(shotSol.missDistanceM * 100).toFixed(1)}cm`}
                        </span>
                      </div>
                    )}
                  </>
                )}

                {calcMode === 'wall' && (
                  <>
                    <p className="step-instruction">
                      Click any <strong>rail wall ({calcWall})</strong> and a <strong>pocket ({POCKET_NAMES[calcPocketId]})</strong> — drag Tip Contact to see how English shifts the bank angle!
                    </p>
                    {wallSol && (
                      <div className="calc-metrics">
                        <span>Mirror aim: <code>{wallSol.geometricAimDeg.toFixed(1)}°</code></span>
                        <span>Real aim: <code>{wallSol.physicsAimDeg.toFixed(1)}°</code></span>
                        <span>Adjust: <code>{wallSol.adjustmentDeg >= 0 ? '+' : ''}{wallSol.adjustmentDeg.toFixed(2)}°</code></span>
                        <span className={wallSol.pocketsBall ? 'badge-ok' : 'badge-warn'}>
                          {wallSol.pocketsBall ? 'MAKES IT' : `MISS ${(wallSol.missDistanceM * 100).toFixed(1)}cm`}
                        </span>
                      </div>
                    )}
                  </>
                )}

                {calcMode === 'position' && (
                  <>
                    <p className="step-instruction">
                      Click anywhere on the cloth where you want the cue ball to stop. Pick a route below and hit Shoot!
                    </p>
                    {posOpts && (
                      <div className="pos-grid">
                        {posOpts.map((opt) => (
                          <button
                            key={opt.style}
                            type="button"
                            className="btn-mini"
                            onClick={() => {
                              resetShot();
                              setCue((c) => ({
                                ...c,
                                aimDeg: opt.aimDeg,
                                offsetA: opt.offsetA,
                                offsetB: opt.offsetB,
                                speedMps: Number(opt.cueSpeedMps.toFixed(2)),
                              }));
                            }}
                          >
                            {opt.style} · {opt.cueSpeedMps.toFixed(1)}m/s (±{(opt.errorM * 100).toFixed(0)}cm)
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}

                <div className="step-inline-controls">
                  <label className="step-slider">
                    <span>Aim: <code>{cue.aimDeg.toFixed(1)}°</code></span>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={0.5}
                      value={cue.aimDeg}
                      onChange={(e) => {
                        resetShot();
                        invalidateCalcResults();
                        setCue((c) => ({ ...c, aimDeg: Number(e.target.value) }));
                      }}
                    />
                  </label>
                  <label className="step-slider">
                    <span>Speed: <code>{cue.speedMps.toFixed(2)} m/s</code></span>
                    <input
                      type="range"
                      min={0.5}
                      max={5.0}
                      step={0.05}
                      value={cue.speedMps}
                      onChange={(e) => {
                        resetShot();
                        invalidateCalcResults();
                        setCue((c) => ({ ...c, speedMps: Number(e.target.value) }));
                      }}
                    />
                  </label>
                </div>
              </div>
            )}

            {/* Floating Scripted Lesson Step Card (Compact — keeps the table wide open!) */}
            {view === 'lesson-table' && activeLesson && activeStep && (
              <div className="step-card">
                <div className="step-card-head">
                  <span className="step-counter">
                    Step {stepIndex + 1} of {activeLesson.steps.length}
                  </span>
                  <strong>{activeStep.title}</strong>
                  <div className="step-nav-btns">
                    <button
                      type="button"
                      className="btn-step"
                      disabled={stepIndex === 0}
                      onClick={() => enterLessonTable(activeLesson, stepIndex - 1)}
                    >
                      Back
                    </button>
                    {stepIndex < activeLesson.steps.length - 1 ? (
                      <button
                        type="button"
                        className="btn-step next"
                        onClick={() => enterLessonTable(activeLesson, stepIndex + 1)}
                      >
                        Next <ArrowRight size={12} />
                      </button>
                    ) : (
                      <button type="button" className="btn-step done" onClick={() => setView('menu')}>
                        Done
                      </button>
                    )}
                  </div>
                </div>
                <p className="step-instruction">{activeStep.instruction[level]}</p>

                {/* Strictly scoped inline mini-controls for THIS lesson step ONLY */}
                {(allowedControls.has('chalk') || allowedControls.has('speed')) && (
                  <div className="step-inline-controls">
                    {allowedControls.has('chalk') && (
                      <div className="quick-row">
                        <button
                          type="button"
                          className={`btn-mini ${(overrides.chalkMuStatic ?? 0.6) > 0.3 ? 'active' : ''}`}
                          onClick={() => {
                            resetShot();
                            setOverrides((o) => ({ ...o, chalkMuStatic: 0.6, chalkMuKinetic: 0.18 }));
                          }}
                        >
                          Fresh Chalk
                        </button>
                        <button
                          type="button"
                          className={`btn-mini danger ${(overrides.chalkMuStatic ?? 0.6) <= 0.3 ? 'active' : ''}`}
                          onClick={() => {
                            resetShot();
                            setOverrides((o) => ({ ...o, chalkMuStatic: 0.15, chalkMuKinetic: 0.08 }));
                          }}
                        >
                          Unchalked
                        </button>
                      </div>
                    )}
                    {allowedControls.has('speed') && (
                      <label className="step-slider">
                        <span>Cue speed: <code>{cue.speedMps.toFixed(2)} m/s</code></span>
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
                  </div>
                )}
              </div>
            )}

            {/* Interactive Cue Ball Contact Widget — hidden when Sandbox Drawer is open to prevent overlap! */}
            {allowedControls.has('offset') && !(view === 'sandbox' && drawerOpen) && (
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
              />
            )}

            {/* Collapsible General Sandbox Drawer */}
            {view === 'sandbox' && drawerOpen && (
              <aside className="sandbox-drawer">
                <div className="drawer-head">
                  <strong>Sandbox Controls</strong>
                  <button type="button" className="icon-btn" onClick={() => setDrawerOpen(false)} aria-label="Close controls">
                    <X size={15} />
                  </button>
                </div>

                <section className="control-section">
                  <div className="section-label">Cue Strike</div>
                  <SliderRow
                    label="Aim angle"
                    value={cue.aimDeg}
                    min={-180}
                    max={180}
                    step={0.5}
                    unit="°"
                    onChange={(v) => { resetShot(); setCue((c) => ({ ...c, aimDeg: v })); }}
                  />
                  <SliderRow
                    label="Cue elevation (lift butt)"
                    value={cue.elevationDeg}
                    min={0}
                    max={55}
                    step={0.5}
                    unit="°"
                    onChange={(v) => { resetShot(); setCue((c) => ({ ...c, elevationDeg: v })); }}
                  />
                  <SliderRow
                    label="Cue speed"
                    value={cue.speedMps}
                    min={0.3}
                    max={6.0}
                    step={0.05}
                    unit="m/s"
                    onChange={(v) => { resetShot(); setCue((c) => ({ ...c, speedMps: v })); }}
                  />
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
                    onChange={(v) => { resetShot(); setOverrides((o) => ({ ...o, chalkMuStatic: v })); }}
                  />
                  <div className="quick-row">
                    <button type="button" className="btn-mini" onClick={() => { resetShot(); setOverrides((o) => ({ ...o, chalkMuStatic: 0.65, chalkMuKinetic: 0.18 })); }}>
                      Fresh Chalk
                    </button>
                    <button type="button" className="btn-mini danger" onClick={() => { resetShot(); setOverrides((o) => ({ ...o, chalkMuStatic: 0.15, chalkMuKinetic: 0.08 })); }}>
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
                    onChange={(oz) => { resetShot(); setOverrides((o) => ({ ...o, cueMassKg: oz * 0.0283495 })); }}
                  />
                  <SliderRow
                    label="Shaft end-mass (squirt)"
                    value={(overrides.endMassKg ?? 0.018) * 1000}
                    min={6}
                    max={30}
                    step={1}
                    unit="g"
                    onChange={(g) => { resetShot(); setOverrides((o) => ({ ...o, endMassKg: g / 1000 })); }}
                  />
                  <div className="quick-row">
                    <button type="button" className="btn-mini" onClick={() => { resetShot(); setOverrides((o) => ({ ...o, endMassKg: 0.009 })); }}>
                      Low-Deflection
                    </button>
                    <button type="button" className="btn-mini" onClick={() => { resetShot(); setOverrides((o) => ({ ...o, endMassKg: 0.020 })); }}>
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
                    onChange={(mm) => { resetShot(); setOverrides((o) => ({ ...o, tipCurvatureM: mm / 1000 })); }}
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
                    onChange={(v) => { resetShot(); setOverrides((o) => ({ ...o, clothSlidingMu: v })); }}
                  />
                  <SliderRow
                    label="Cloth rolling μ_r"
                    value={overrides.clothRollingMu ?? 0.01}
                    min={0.005}
                    max={0.025}
                    step={0.001}
                    unit=""
                    onChange={(v) => { resetShot(); setOverrides((o) => ({ ...o, clothRollingMu: v })); }}
                  />
                  <SliderRow
                    label="Grip firmness (modeled)"
                    value={overrides.gripFirmness ?? 0.5}
                    min={0}
                    max={1}
                    step={0.05}
                    unit=""
                    onChange={(v) => { resetShot(); setOverrides((o) => ({ ...o, gripFirmness: v })); }}
                  />
                </section>
              </aside>
            )}
          </main>

          {/* Compact Bottom Playback Bar (only shows what's allowed!) */}
          <footer className="bottom-bar">
            <div className="playback-controls">
              <button type="button" className="btn-primary" onClick={triggerShoot} disabled={!simResult || simBusy}>
                <Zap size={14} /> Shoot
              </button>
              {allowedControls.has('playback') && (
                <>
                  <button
                    type="button"
                    className="icon-btn-box"
                    onClick={() => {
                      if (!simResult) return;
                      if (playTime >= simResult.totalTime - 0.005) {
                        setPlayTime(0.001);
                        setIsPlaying(true);
                      } else {
                        setIsPlaying((p) => !p);
                      }
                    }}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                  >
                    {isPlaying ? <Pause size={15} /> : <Play size={15} />}
                  </button>
                  <button type="button" className="icon-btn-box" onClick={resetShot} aria-label="Reset shot">
                    <RotateCcw size={14} />
                  </button>
                </>
              )}
              {allowedControls.has('slowmo') && (
                <div className="speed-pills">
                  {SPEED_OPTIONS.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      className={`speed-btn ${playbackSpeed === sp ? 'active' : ''}`}
                      onClick={() => setPlaybackSpeed(sp)}
                    >
                      {sp}×
                    </button>
                  ))}
                </div>
              )}
            </div>

            {allowedControls.has('playback') ? (
              <div className="scrubber-wrap">
                <span className="time-readout">
                  {playTime.toFixed(2)}s / {(simResult?.totalTime ?? 0).toFixed(2)}s
                </span>
                <div className="scrubber-track">
                  <input
                    type="range"
                    min={0}
                    max={simResult?.totalTime ?? 1}
                    step={0.005}
                    value={Math.min(playTime, simResult?.totalTime ?? 1)}
                    onChange={(e) => {
                      setIsPlaying(false);
                      setPlayTime(Number(e.target.value));
                    }}
                    aria-label="Shot timeline"
                  />
                </div>
              </div>
            ) : (
              <div />
            )}

            <div className="telemetry-right">
              <span className={`regime-pill r-${currentRegime}`}>{currentRegime}</span>
              {(view === 'sandbox' || view === 'calculators') && (
                <EnergyLedgerBar energy={simResult?.energy ?? null} />
              )}
            </div>
          </footer>
        </>
      )}

      {openGlossary && (
        <GlossaryPopover
          entry={openGlossary}
          level={level}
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
