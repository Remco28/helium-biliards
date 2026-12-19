import type { EquipmentOverrides, TablePresetBall } from '../content/schema';

export type MotionRegime =
  | 'stationary'
  | 'spinning'
  | 'sliding'
  | 'rolling'
  | 'airborne'
  | 'pocketed';

export type SimEventKind =
  | 'cue_impact'
  | 'ball_ball'
  | 'ball_cushion'
  | 'ball_slate'
  | 'regime_change'
  | 'pocket_drop';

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
  tipLoss: number;
  slateLoss: number;
  ballBallLoss: number;
  cushionLoss: number;
  clothLoss: number;
  finalEnergy: number;
}

export interface SimResult {
  table: TableGeometry;
  impact: ImpactReport;
  events: SimEvent[];
  energy: EnergyLedger;
  totalTime: number;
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
