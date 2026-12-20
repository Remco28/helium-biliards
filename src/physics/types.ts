import type { EquipmentOverrides, TablePresetBall } from '../content/schema';

export type MotionRegime =
  | 'stationary'
  | 'spinning'
  | 'sliding'
  | 'rolling'
  | 'airborne'
  | 'pocketed'
  | 'off_table';

export type SimEventKind =
  | 'cue_impact'
  | 'ball_ball'
  | 'ball_cushion'
  | 'ball_slate'
  | 'regime_change'
  | 'pocket_drop'
  | 'out_of_bounds';

export interface SimRequest {
  balls: TablePresetBall[];
  cueBallId: number;
  shot: {
    aimRad: number;
    elevationRad: number;
    offsetA: number;
    offsetB: number;
    cueSpeedMps: number;
  };
  overrides?: EquipmentOverrides;
  sampleHz?: number;
}

export interface TableGeometry {
  length: number;
  width: number;
  ballRadius: number;
  cushionNoseHeight: number;
  cornerPocketMouth: number;
  sidePocketMouth: number;
  cornerDropRadius: number;
  sideDropRadius: number;
}

export interface ImpactReport {
  contactOffset: [number, number, number];
  contactNormal: [number, number, number];
  strikeNormalAngleDeg: number;
  miscueRatio: number;
  miscued: boolean;
  squirtAngleDeg: number;
  launchDeflectionDeg?: number;
  jumped: boolean;
  cueEnergyInJ: number;
  rawBallSpeedMps: number;
  rawBallOmega: [number, number, number];
  tipEnergyLossJ: number;
  slateEnergyLossJ: number;
}

export interface SimEvent {
  time: number;
  kind: SimEventKind;
  ballA: number;
  ballB: number | null;
  pos: [number, number, number];
  energyLossJ: number;
  isJaw?: boolean;
}

export interface BallFrame {
  id: number;
  pos: [number, number, number];
  vel: [number, number, number];
  omega: [number, number, number];
  regime: MotionRegime;
  pocketId: number | null;
}

export interface EnergyLedger {
  cueKeIn: number;
  initialPeIn: number;
  tipLoss: number;
  slateLoss: number;
  ballBallLoss: number;
  cushionLoss: number;
  clothLoss: number;
  pocketLoss: number;
  finalEnergy: number;
}

export interface SimResult {
  table: TableGeometry;
  impact: ImpactReport;
  events: SimEvent[];
  energy: EnergyLedger;
  totalTime: number;
  truncated: boolean;
  sampleHz: number;
  ballIds: number[];
  frames: BallFrame[][];
  finalBalls: BallFrame[];
}

export const DEFAULT_TABLE_GEOMETRY: TableGeometry = {
  length: 2.54,
  width: 1.27,
  ballRadius: 0.028575,
  cushionNoseHeight: 0.635 * 2 * 0.028575,
  cornerPocketMouth: 0.1143,
  sidePocketMouth: 0.127,
  cornerDropRadius: 0.064,
  sideDropRadius: 0.066,
};

export type WallId = 'head' | 'foot' | 'top' | 'bottom';

export interface ShotCalcRequest {
  balls: TablePresetBall[];
  cueBallId: number;
  objectBallId: number;
  pocketId: number;
  offsetA: number;
  offsetB: number;
  cueSpeedMps: number;
  overrides?: EquipmentOverrides;
}

export interface ShotCalcResult {
  ghostBall: [number, number, number];
  geometricAimDeg: number;
  cutAngleDeg: number;
  physicsAimDeg: number;
  adjustmentDeg: number;
  squirtDeg: number;
  missDistanceM: number;
  pocketsBall: boolean;
}

export interface WallCalcRequest {
  balls: TablePresetBall[];
  cueBallId: number;
  wall: WallId;
  pocketId: number;
  offsetA: number;
  offsetB: number;
  cueSpeedMps: number;
  overrides?: EquipmentOverrides;
}

export interface WallCalcResult {
  geometricRailPoint: [number, number, number];
  geometricAimDeg: number;
  physicsAimDeg: number;
  adjustmentDeg: number;
  missDistanceM: number;
  pocketsBall: boolean;
}

export interface PositionCalcRequest {
  balls: TablePresetBall[];
  cueBallId: number;
  aimDeg: number;
  targetX: number;
  targetY: number;
  overrides?: EquipmentOverrides;
}

export interface PositionOptionResult {
  style: string;
  aimDeg: number;
  offsetA: number;
  offsetB: number;
  cueSpeedMps: number;
  errorM: number;
  finalPos: [number, number, number];
  reachable: boolean;
}
