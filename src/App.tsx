import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Calculator,
  ChevronRight,
  Compass,
  FlaskConical,
  Gamepad2,
  Pause,
  Play,
  RotateCcw,
  Target,
  Zap,
} from 'lucide-react';
import { CueContactWidget } from './components/CueContactWidget';
import { EnergyLedgerBar } from './components/EnergyLedgerBar';
import { GlossaryPopover } from './components/GlossaryPopover';
import { GLOSSARY, GLOSSARY_BY_ID, LESSON_BY_ID, LESSONS, PRESET_BY_ID } from './content/loader';
import type {
  CameraPresetId,
  ComprehensionLevel,
  CueShotConfig,
  EquipmentOverrides,
  GlossaryDestination,
  GlossaryEntry,
  LessonModule,
  OverlayFlags,
  TablePreset,
  TablePresetBall,
} from './content/schema';
import { PhysicsClient } from './physics/physicsClient';
import type { MotionRegime, SimResult } from './physics/types';
import { BilliardsViewport } from './scene/BilliardsViewport';

type AppMode = 'learn' | 'sandbox';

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
  const [mode, setMode] = useState<AppMode>('learn');
  const [level, setLevel] = useState<ComprehensionLevel>('plain');
  const [activeLessonId, setActiveLessonId] = useState<string>(LESSONS[0]?.id ?? 'the-9ft-table');
  const [activePresetId, setActivePresetId] = useState<string>(
    LESSONS[0]?.presets[0]?.id ?? '',
  );

  // Live editable table & shot state (synced from lesson preset or edited freely in Sandbox).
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
  const [playbackSpeed, setPlaybackSpeed] = useState(
    () => LESSONS[0]?.presets[0]?.playbackSpeed ?? 0.5,
  );
  const [strokePullback, setStrokePullback] = useState(0);

  // Interactive glossary popover state.
  const [openGlossary, setOpenGlossary] = useState<GlossaryEntry | null>(null);

  const clientRef = useRef<PhysicsClient | null>(null);
  const simSeqRef = useRef(0);
  const rafRef = useRef(0);
  const lastFrameTsRef = useRef(0);

  useEffect(() => {
    const client = new PhysicsClient();
    clientRef.current = client;
    return () => {
      client.dispose();
      clientRef.current = null;
    };
  }, []);

  // Live physics simulation through Rust/WASM Web Worker whenever shot or equipment changes.
  useEffect(() => {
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
        })
        .catch((err) => {
          if (simSeqRef.current !== seq) return;
          setSimError(err instanceof Error ? err.message : String(err));
          setSimBusy(false);
        });
    }, 35);

    return () => window.clearTimeout(timer);
  }, [balls, cueBallId, cue, overrides]);

  // Smooth playback loop driven by requestAnimationFrame.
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

  const loadPreset = useCallback((preset: TablePreset, autoShoot = false) => {
    setIsPlaying(false);
    setPlayTime(0);
    setStrokePullback(0);
    setActivePresetId(preset.id);
    setBalls(preset.balls.map((b) => ({ ...b })));
    setCueBallId(preset.cueBallId ?? 0);
    setCue({ ...preset.cue });
    setOverrides({ ...(preset.overrides ?? {}) });
    setCameraPreset(preset.camera);
    if (preset.overlays) {
      setOverlays((prev) => ({ ...prev, ...preset.overlays }));
    }
    if (preset.playbackSpeed) {
      setPlaybackSpeed(preset.playbackSpeed);
    }
    if (autoShoot) {
      window.setTimeout(() => {
        setPlayTime(0);
        setIsPlaying(true);
      }, 120);
    }
  }, []);

  const openLesson = useCallback(
    (lesson: LessonModule) => {
      setMode('learn');
      setActiveLessonId(lesson.id);
      if (lesson.presets[0]) {
        loadPreset(lesson.presets[0], false);
      }
    },
    [loadPreset],
  );

  const handleGlossaryNav = useCallback(
    (dest: GlossaryDestination) => {
      if (dest.type === 'lesson') {
        const found = LESSON_BY_ID.get(dest.id);
        if (found) openLesson(found);
      } else if (dest.type === 'sandbox') {
        const found = PRESET_BY_ID.get(dest.presetId);
        if (found) {
          loadPreset(found.preset, false);
          setMode('sandbox');
        }
      }
    },
    [openLesson, loadPreset],
  );

  const triggerShoot = () => {
    if (!simResult) return;
    // Brief crisp visual pullback before releasing simulation playback.
    setIsPlaying(false);
    setPlayTime(0);
    setStrokePullback(0.08);
    window.setTimeout(() => {
      setStrokePullback(0);
      setPlayTime(0.001);
      setIsPlaying(true);
    }, 110);
  };

  const resetShot = () => {
    setIsPlaying(false);
    setPlayTime(0);
    setStrokePullback(0);
  };

  const activeLesson = LESSON_BY_ID.get(activeLessonId) ?? LESSONS[0];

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
    const groups: Array<{ label: string; items: LessonModule[] }> = [
      { label: 'Phase 1 · Ball Basics', items: LESSONS.filter((l) => l.phase === 1) },
      { label: 'Phase 2 · Cue & Contact', items: LESSONS.filter((l) => l.phase === 2) },
      { label: 'Phase 3 · Real Effects', items: LESSONS.filter((l) => l.phase === 3) },
      { label: 'Phase 4 · Equipment & Tools', items: LESSONS.filter((l) => l.phase === 4) },
      { label: 'Q&A Explainers', items: LESSONS.filter((l) => l.phase === 'qa') },
    ];
    return groups.filter((g) => g.items.length > 0);
  }, []);

  return (
    <div className="app-shell">
      {/* Global Top Dispatch Bar */}
      <header className="top-bar">
        <div className="brand">
          <span className="brand-mark" />
          <span className="brand-name">helium-biliards</span>
          <span className="brand-sub">9 ft lab simulator</span>
        </div>

        <nav className="mode-tabs" aria-label="Primary modes">
          <button
            type="button"
            className={`mode-tab ${mode === 'learn' ? 'active' : ''}`}
            onClick={() => setMode('learn')}
          >
            <BookOpen size={14} /> Learn
          </button>
          <button
            type="button"
            className={`mode-tab ${mode === 'sandbox' ? 'active' : ''}`}
            onClick={() => setMode('sandbox')}
          >
            <FlaskConical size={14} /> Sandbox
          </button>
          <span className="mode-tab disabled" title="Shot, Wall & Positioning calculators arrive in Milestone 3">
            <Calculator size={14} /> Calculators
          </span>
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

      {/* Main Desktop Workspace */}
      <div className="workspace">
        {/* Left Inspector Rail */}
        <aside className="sidebar">
          {mode === 'learn' && activeLesson ? (
            <>
              <div className="lesson-picker">
                {phaseGroups.map((group) => (
                  <div key={group.label} className="phase-group">
                    <div className="phase-title">{group.label}</div>
                    {group.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`lesson-nav-btn ${item.id === activeLesson.id ? 'active' : ''}`}
                        onClick={() => openLesson(item)}
                      >
                        <span className="lesson-kind-dot" data-kind={item.kind} />
                        <span className="lesson-nav-title">{item.title}</span>
                        <ChevronRight size={13} className="nav-chev" />
                      </button>
                    ))}
                  </div>
                ))}
              </div>

              <div className="lesson-content">
                <div className="lesson-meta-row">
                  <span className="kind-tag">{activeLesson.kind.toUpperCase()}</span>
                  <span className="level-chip">{level}</span>
                </div>
                <h1 className="lesson-title">{activeLesson.title}</h1>
                <p className="lesson-question">{activeLesson.question}</p>
                <p className="lesson-summary">{activeLesson.summary[level]}</p>

                <div className="lesson-blocks">
                  {activeLesson.blocks.map((blk) => {
                    if (blk.type === 'prose') {
                      return (
                        <p key={blk.id} className="block-prose">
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
                      return (
                        <div key={blk.id} className="block-equation">
                          <div className="eq-label">{blk.label}</div>
                          <code className="eq-formula">{blk.formula}</code>
                          <p className="eq-caption">{blk.caption[level]}</p>
                        </div>
                      );
                    }
                    if (blk.type === 'shot-trigger') {
                      const preset = activeLesson.presets.find((p) => p.id === blk.presetId);
                      return (
                        <div key={blk.id} className="block-action">
                          <button
                            type="button"
                            className="btn-primary full"
                            onClick={() => preset && loadPreset(preset, true)}
                          >
                            <Zap size={14} /> {blk.label}
                          </button>
                          <p className="action-caption">{blk.caption[level]}</p>
                        </div>
                      );
                    }
                    if (blk.type === 'compare-ab') {
                      const pA = activeLesson.presets.find((p) => p.id === blk.presetA);
                      const pB = activeLesson.presets.find((p) => p.id === blk.presetB);
                      return (
                        <div key={blk.id} className="block-compare">
                          <div className="compare-btns">
                            <button
                              type="button"
                              className={`btn-compare ${activePresetId === blk.presetA ? 'active' : ''}`}
                              onClick={() => pA && loadPreset(pA, true)}
                            >
                              A · {blk.labelA}
                            </button>
                            <button
                              type="button"
                              className={`btn-compare ${activePresetId === blk.presetB ? 'active' : ''}`}
                              onClick={() => pB && loadPreset(pB, true)}
                            >
                              B · {blk.labelB}
                            </button>
                          </div>
                          <p className="action-caption">{blk.caption[level]}</p>
                        </div>
                      );
                    }
                    return null;
                  })}
                </div>

                {activeLesson.glossaryRefs.length > 0 && (
                  <div className="glossary-strip">
                    <div className="strip-label">Interactive Glossary</div>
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
              </div>
            </>
          ) : (
            <div className="sandbox-panel">
              <div className="sandbox-head">
                <Target size={15} className="accent-icon" />
                <h2>Physics Lab Controls</h2>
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
                  onChange={(v) => {
                    resetShot();
                    setCue((c) => ({ ...c, aimDeg: v }));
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
                    className="btn-mini"
                    onClick={() => {
                      resetShot();
                      setOverrides((o) => ({ ...o, chalkMuStatic: 0.65, chalkMuKinetic: 0.18 }));
                    }}
                  >
                    Fresh Chalk
                  </button>
                  <button
                    type="button"
                    className="btn-mini danger"
                    onClick={() => {
                      resetShot();
                      setOverrides((o) => ({ ...o, chalkMuStatic: 0.15, chalkMuKinetic: 0.08 }));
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
                    className="btn-mini"
                    onClick={() => {
                      resetShot();
                      setOverrides((o) => ({ ...o, endMassKg: 0.009 }));
                    }}
                  >
                    Low-Deflection
                  </button>
                  <button
                    type="button"
                    className="btn-mini"
                    onClick={() => {
                      resetShot();
                      setOverrides((o) => ({ ...o, endMassKg: 0.020 }));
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

              <section className="control-section">
                <div className="section-label">All Glossary Terms</div>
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
          )}
        </aside>

        {/* Center-Right 3D Viewport */}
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
          />

          {/* Floating Camera Switcher */}
          <div className="float-bar float-tl">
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

          {/* Floating Overlay Toggles */}
          <div className="float-bar float-tr">
            <button
              type="button"
              className={`float-btn ${overlays.showPath ? 'active teal' : ''}`}
              onClick={() => setOverlays((o) => ({ ...o, showPath: !o.showPath }))}
              title="Orange = sliding, Teal = rolling, Gold = airborne"
            >
              Path
            </button>
            <button
              type="button"
              className={`float-btn ${overlays.showGeometry ? 'active' : ''}`}
              onClick={() => setOverlays((o) => ({ ...o, showGeometry: !o.showGeometry }))}
              title="Pure geometric aim line & ghost ball"
            >
              Geometry
            </button>
            <button
              type="button"
              className={`float-btn ${overlays.showTangent ? 'active' : ''}`}
              onClick={() => setOverlays((o) => ({ ...o, showTangent: !o.showTangent }))}
              title="90° stun tangent line"
            >
              Tangent
            </button>
            <button
              type="button"
              className={`float-btn ${overlays.showVectors ? 'active' : ''}`}
              onClick={() => setOverlays((o) => ({ ...o, showVectors: !o.showVectors }))}
              title="Live velocity & spin vectors"
            >
              Vectors
            </button>
          </div>

          {/* Floating Error Banner (if WASM returns error) */}
          {simError && <div className="sim-error">{simError}</div>}

          {/* Floating Interactive Cue Ball Contact Widget */}
          <CueContactWidget
            offsetA={cue.offsetA}
            offsetB={cue.offsetB}
            onChange={(a, b) => {
              resetShot();
              setCue((c) => ({ ...c, offsetA: a, offsetB: b }));
            }}
            overrides={overrides}
            impact={simResult?.impact ?? null}
          />

          {/* Compact Path Legend */}
          <div className="path-legend">
            <span><i style={{ background: '#f5821f' }} /> Sliding</span>
            <span><i style={{ background: '#2ec4b6' }} /> Rolling</span>
            <span><i style={{ background: '#facc15' }} /> Airborne</span>
            <span><i style={{ background: '#38bdf8' }} /> 90° Tangent</span>
          </div>
        </main>
      </div>

      {/* Bottom Playback & Telemetry Bar */}
      <footer className="bottom-bar">
        <div className="playback-controls">
          <button type="button" className="btn-primary" onClick={triggerShoot} disabled={!simResult || simBusy}>
            <Zap size={14} /> Shoot
          </button>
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
        </div>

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
            {simResult &&
              simResult.totalTime > 0 &&
              simResult.events
                .filter((ev) => ev.kind === 'ball_ball' || ev.kind === 'ball_cushion' || ev.kind === 'pocket_drop')
                .map((ev, idx) => (
                  <span
                    key={idx}
                    className={`event-tick kind-${ev.kind}`}
                    style={{ left: `${(ev.time / simResult.totalTime) * 100}%` }}
                    title={`${ev.kind} @ ${ev.time.toFixed(2)}s`}
                  />
                ))}
          </div>
        </div>

        <div className="telemetry-right">
          <span className={`regime-pill r-${currentRegime}`}>{currentRegime}</span>
          <EnergyLedgerBar energy={simResult?.energy ?? null} />
        </div>
      </footer>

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
