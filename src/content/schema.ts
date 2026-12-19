/**
 * Declarative schema for helium-biliards two-view lessons, Q&As, experiments,
 * drills, and interactive glossary entries (see docs/lesson-framework.md).
 */

export type ComprehensionLevel = 'plain' | 'practical' | 'technical';

export interface TriLevelText {
  plain: string;
  practical: string;
  technical: string;
}

export type ModuleKind = 'lesson' | 'qa' | 'experiment' | 'drill';

export type CameraPresetId =
  | 'behind-cue-contact'
  | 'behind-cue-follow'
  | 'overhead'
  | 'rail-low'
  | 'free';

export type OverlayKey = 'path' | 'geometry' | 'tangent' | 'vectors';

export interface OverlayFlags {
  showPath: boolean;
  showGeometry: boolean;
  showTangent: boolean;
  showVectors: boolean;
}

/**
 * Whitelist of interactive controls a lesson step may reveal (`D-020`).
 * Everything NOT listed is hidden during that lesson step to prevent overload.
 */
export type ControlId =
  | 'shoot'
  | 'playback'
  | 'slowmo'
  | 'offset'
  | 'aim'
  | 'elevation'
  | 'speed'
  | 'chalk'
  | 'cueWeight'
  | 'endMass';

export interface TablePresetBall {
  id: number;
  x: number;
  y: number;
  z?: number;
}

export interface CueShotConfig {
  aimDeg: number;
  elevationDeg: number;
  offsetA: number;
  offsetB: number;
  speedMps: number;
}

export interface EquipmentOverrides {
  cueMassKg?: number;
  endMassKg?: number;
  tipRadiusM?: number;
  tipCurvatureM?: number;
  chalkMuStatic?: number;
  chalkMuKinetic?: number;
  clothSlidingMu?: number;
  clothRollingMu?: number;
  clothSpinMu?: number;
  cushionHeightRatio?: number;
  gripFirmness?: number;
  bridgeLengthM?: number;
}

export interface TablePreset {
  id: string;
  label: string;
  balls: TablePresetBall[];
  cueBallId?: number;
  cue: CueShotConfig;
  overrides?: EquipmentOverrides;
  camera: CameraPresetId;
  overlays?: Partial<OverlayFlags>;
  playbackSpeed?: number;
}

export type LessonBlock =
  | { type: 'prose'; id: string; text: TriLevelText }
  | {
      type: 'callout';
      id: string;
      tone: 'note' | 'myth' | 'tip';
      title: string;
      text: TriLevelText;
    }
  | { type: 'equation'; id: string; label: string; formula: string; caption: TriLevelText }
  | { type: 'diagram'; id: string; diagramId: string; title: string; caption: TriLevelText };

export interface LessonStep {
  id: string;
  title: string;
  presetId: string;
  instruction: TriLevelText;
  camera?: CameraPresetId;
  autoShoot?: boolean;
  allowedControls: ControlId[];
  allowedOverlays: OverlayKey[];
}

export interface LessonModule {
  schemaVersion: 1;
  id: string;
  kind: ModuleKind;
  phase: 0 | 1 | 2 | 3 | 4 | 'qa';
  order: number;
  estimatedMinutes: number;
  title: string;
  question: string;
  summary: TriLevelText;
  /** View 1: Spacious Reading / Concept View (no live 3D table). */
  blocks: LessonBlock[];
  /** View 2: Scripted interactive table progression (full-viewport 3D table). */
  steps: LessonStep[];
  presets: TablePreset[];
  glossaryRefs: string[];
  relatedIds: string[];
  tags: string[];
  sourceNotes?: string[];
}

export type GlossaryDestination =
  | { type: 'lesson'; id: string; label: string }
  | { type: 'table'; lessonId: string; stepIndex?: number; label: string }
  | { type: 'sandbox'; presetId: string; label: string };

export interface GlossaryEntry {
  schemaVersion: 1;
  id: string;
  term: string;
  aliases: string[];
  symbol?: string;
  units?: string;
  summary: TriLevelText;
  destinations: GlossaryDestination[];
}
