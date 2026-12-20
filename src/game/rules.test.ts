import { describe, expect, it } from 'vitest';
import {
  applyBallInHand,
  buildInitialRack,
  createMatch,
  parseGameState,
  resolveShotOutcome,
  serializeGameState,
  type GameState,
} from './rules';
import { DEFAULT_TABLE_GEOMETRY, type BallFrame, type SimEvent, type SimResult } from '../physics/types';

function makeSim(
  balls: Array<{ id: number; x: number; y: number; pocketId?: number | null; offTable?: boolean }>,
  events: SimEvent[],
): SimResult {
  const finalBalls: BallFrame[] = balls.map((b) => ({
    id: b.id,
    pos: [b.x, b.y, DEFAULT_TABLE_GEOMETRY.ballRadius],
    vel: [0, 0, 0],
    omega: [0, 0, 0],
    regime: b.offTable ? 'off_table' : b.pocketId != null ? 'pocketed' : 'stationary',
    pocketId: b.offTable ? null : (b.pocketId ?? null),
  }));
  return {
    table: DEFAULT_TABLE_GEOMETRY,
    impact: {
      contactOffset: [0, 0, 0],
      contactNormal: [-1, 0, 0],
      strikeNormalAngleDeg: 0,
      miscueRatio: 0,
      miscued: false,
      squirtAngleDeg: 0,
      jumped: false,
      cueEnergyInJ: 1,
      rawBallSpeedMps: 2,
      rawBallOmega: [0, 0, 0],
      tipEnergyLossJ: 0.1,
      slateEnergyLossJ: 0,
    },
    events,
    energy: {
      cueKeIn: 1,
      initialPeIn: 0,
      tipLoss: 0.1,
      slateLoss: 0,
      ballBallLoss: 0,
      cushionLoss: 0,
      clothLoss: 0.9,
      pocketLoss: 0,
      finalEnergy: 0,
    },
    totalTime: 1,
    truncated: false,
    sampleHz: 120,
    ballIds: balls.map((b) => b.id),
    frames: [finalBalls],
    finalBalls,
  };
}

describe('buildInitialRack', () => {
  it('generates valid non-overlapping regulation racks for all American variants', () => {
    const r = DEFAULT_TABLE_GEOMETRY.ballRadius;
    for (const [variant, count] of [
      ['8-ball', 16],
      ['9-ball', 10],
      ['10-ball', 11],
      ['14.1', 16],
      ['one-pocket', 16],
      ['bank-pool', 10],
    ] as const) {
      const rack = buildInitialRack(variant);
      expect(rack).toHaveLength(count);
      for (let i = 0; i < rack.length; i++) {
        for (let j = i + 1; j < rack.length; j++) {
          expect(Math.hypot(rack[j].x - rack[i].x, rack[j].y - rack[i].y)).toBeGreaterThanOrEqual(
            2 * r - 2e-6,
          );
        }
      }
    }
  });
});

describe('8-ball rules', () => {
  it('assigns groups on a called pot, enforces rail check on assigned groups, and blocks open 8-first', () => {
    const s: GameState = { ...createMatch('8-ball', ['Alice', 'Bob']), isBreakShot: false, ballInHand: false, ballInHandKitchenOnly: false };
    const simAssign = makeSim(
      [
        { id: 0, x: -0.3, y: 0 },
        { id: 2, x: 1.27, y: 0.635, pocketId: 5 },
        { id: 8, x: 0.5, y: 0.1 },
        { id: 9, x: 0.3, y: -0.2 },
      ],
      [
        { time: 0.2, kind: 'ball_ball', ballA: 0, ballB: 2, pos: [0.4, 0, 0.028], energyLossJ: 0.05 },
        { time: 0.5, kind: 'pocket_drop', ballA: 2, ballB: null, pos: [1.27, 0.635, 0.028], energyLossJ: 0.1 },
      ],
    );
    // Uncalled pot on open table does NOT assign group
    expect(resolveShotOutcome(s, simAssign).state.groups).toEqual([null, null]);
    // Called pot assigns solids to Alice
    const out1 = resolveShotOutcome(s, simAssign, { ballId: 2, pocketId: 5 });
    expect(out1.foul).toBe(false);
    expect(out1.keepsTurn).toBe(true);
    expect(out1.state.groups).toEqual(['solids', 'stripes']);

    // C12: Assigned-group shot with NO rail after contact MUST foul
    const noRail = makeSim(out1.state.balls, [
      { time: 0.2, kind: 'ball_ball', ballA: 0, ballB: 2, pos: [0.4, 0, 0.028], energyLossJ: 0.02 },
    ]);
    const outNoRail = resolveShotOutcome({ ...out1.state, balls: [...out1.state.balls, { id: 2, x: 0.4, y: 0 }] }, noRail);
    expect(outNoRail.foul).toBe(true);

    // C14: Open-table hitting 8-ball first MUST foul
    const open8 = makeSim(s.balls, [
      { time: 0.2, kind: 'ball_ball', ballA: 0, ballB: 8, pos: [0.6, 0, 0.028], energyLossJ: 0.05 },
      { time: 0.4, kind: 'ball_cushion', ballA: 8, ballB: null, pos: [1.2, 0, 0.028], energyLossJ: 0.05 },
    ]);
    expect(resolveShotOutcome(s, open8).foul).toBe(true);
  });

  it('enforces called pocket on legal 8-ball shot and forfeits missing call or off-table 8-ball', () => {
    const base: GameState = {
      ...createMatch('8-ball', ['Alice', 'Bob']),
      isBreakShot: false,
      ballInHand: false,
      ballInHandKitchenOnly: false,
      groups: ['solids', 'stripes'],
      balls: [
        { id: 0, x: -0.3, y: 0 },
        { id: 8, x: 0.4, y: 0.1 },
        { id: 10, x: -0.8, y: -0.2 },
      ],
    };
    const sim8 = makeSim(
      [
        { id: 0, x: -0.1, y: 0 },
        { id: 8, x: 1.28, y: 0.64, pocketId: 5 },
        { id: 10, x: -0.8, y: -0.2 },
      ],
      [
        { time: 0.2, kind: 'ball_ball', ballA: 0, ballB: 8, pos: [0.4, 0.1, 0.028], energyLossJ: 0.05 },
        { time: 0.5, kind: 'pocket_drop', ballA: 8, ballB: null, pos: [1.28, 0.64, 0.028], energyLossJ: 0.1 },
      ],
    );
    expect(resolveShotOutcome(base, sim8, { pocketId: 5 }).state.winner).toBe(0);
    expect(resolveShotOutcome(base, sim8, { pocketId: 2 }).state.winner).toBe(1);
    expect(resolveShotOutcome(base, sim8).state.winner).toBe(1); // missing call forfeits

    // Off-table 8-ball loses immediately
    const off8 = makeSim(
      [
        { id: 0, x: -0.1, y: 0 },
        { id: 8, x: 2.0, y: 0.0, offTable: true },
        { id: 10, x: -0.8, y: -0.2 },
      ],
      [{ time: 0.2, kind: 'out_of_bounds', ballA: 8, ballB: null, pos: [2.0, 0, 0.1], energyLossJ: 0.5 }],
    );
    expect(resolveShotOutcome(base, off8).state.winner).toBe(1);
  });
});

describe('9-ball, 10-ball, 14.1, one-pocket, bank-pool & serialization', () => {
  it('enforces lowest-ball-first on 9-ball break and 3-foul loss', () => {
    const m = createMatch('9-ball');
    const badBreak = makeSim(m.balls, [
      { time: 0.2, kind: 'ball_ball', ballA: 0, ballB: 5, pos: [0.7, 0.1, 0.028], energyLossJ: 0.05 },
      { time: 0.4, kind: 'ball_cushion', ballA: 5, ballB: null, pos: [1.2, 0.3, 0.028], energyLossJ: 0.1 },
    ]);
    expect(resolveShotOutcome(m, badBreak).foul).toBe(true);

    let s: GameState = { ...m, isBreakShot: false, ballInHand: false, ballInHandKitchenOnly: false };
    for (let i = 0; i < 3; i++) {
      const res = resolveShotOutcome({ ...s, turn: 0 }, badBreak);
      s = res.state;
    }
    expect(s.winner).toBe(1);
  });

  it('prevents 14.1 re-rack overlap when CB sits on foot spot and handles 0 remaining OBs', () => {
    const m: GameState = {
      ...createMatch('14.1'),
      isBreakShot: false,
      ballInHand: false,
      ballInHandKitchenOnly: false,
      balls: [
        { id: 0, x: 0.635, y: 0 },
        { id: 1, x: -0.4, y: 0.2 },
      ],
    };
    const sim = makeSim(
      [
        { id: 0, x: 0.635, y: 0 },
        { id: 1, x: 1.28, y: 0.64, pocketId: 5 },
      ],
      [
        { time: 0.1, kind: 'ball_ball', ballA: 0, ballB: 1, pos: [0.6, 0, 0.028], energyLossJ: 0.05 },
        { time: 0.4, kind: 'pocket_drop', ballA: 1, ballB: null, pos: [1.28, 0.64, 0.028], energyLossJ: 0.1 },
      ],
    );
    const out = resolveShotOutcome(m, sim, { ballId: 1, pocketId: 5 });
    expect(out.state.balls).toHaveLength(16); // CB + full 15 re-rack!
    const r = DEFAULT_TABLE_GEOMETRY.ballRadius;
    for (let i = 0; i < out.state.balls.length; i++) {
      for (let j = i + 1; j < out.state.balls.length; j++) {
        expect(
          Math.hypot(
            out.state.balls[j].x - out.state.balls[i].x,
            out.state.balls[j].y - out.state.balls[i].y,
          ),
        ).toBeGreaterThanOrEqual(2 * r - 1e-4);
      }
    }
  });

  it('prevents one-pocket / bank-pool ball exhaustion via foul debt spotting', () => {
    const op: GameState = {
      ...createMatch('one-pocket'),
      isBreakShot: false,
      ballInHand: false,
      ballInHandKitchenOnly: false,
    };
    // Player 0 fouls with all 15 OBs on table -> score -1, foulDebt [1, 0]
    const scratchSim = makeSim(op.balls, []);
    const fouled = resolveShotOutcome(op, scratchSim);
    expect(fouled.state.scores[0]).toBe(-1);
    expect(fouled.state.foulDebt).toEqual([1, 0]);

    // Player 0 scores a ball in pocket 2 -> debt paid off by spotting ball back (all 15 OBs remain!)
    const scoreSim = makeSim(
      [...op.balls.filter((b) => b.id !== 3), { id: 3, x: 1.28, y: -0.64, pocketId: 2 }],
      [
        { time: 0.1, kind: 'ball_ball', ballA: 0, ballB: 3, pos: [0.6, 0, 0.028], energyLossJ: 0.02 },
        { time: 0.4, kind: 'pocket_drop', ballA: 3, ballB: null, pos: [1.28, -0.64, 0.028], energyLossJ: 0.1 },
      ],
    );
    const paid = resolveShotOutcome({ ...fouled.state, turn: 0 }, scoreSim);
    expect(paid.state.scores[0]).toBe(0);
    expect(paid.state.foulDebt[0]).toBe(0);
    expect(paid.state.balls.filter((b) => b.id !== 0)).toHaveLength(15);
  });

  it('enforces kitchen placement, called bank-pool pots, and strict parseGameState validation', () => {
    const m = createMatch('bank-pool');
    expect(applyBallInHand(m, 0.2, 0).ok).toBe(false);
    expect(applyBallInHand(m, -0.75, 0.1).ok).toBe(true);

    const playing: GameState = { ...m, isBreakShot: false, ballInHand: false, ballInHandKitchenOnly: false };
    const banked = makeSim(
      [
        { id: 0, x: -0.2, y: 0 },
        { id: 2, x: 1.28, y: 0.64, pocketId: 5 },
      ],
      [
        { time: 0.1, kind: 'ball_ball', ballA: 0, ballB: 2, pos: [0.4, 0, 0.028], energyLossJ: 0.02 },
        { time: 0.25, kind: 'ball_cushion', ballA: 2, ballB: null, pos: [0.6, -0.60, 0.028], energyLossJ: 0.08 },
        { time: 0.5, kind: 'pocket_drop', ballA: 2, ballB: null, pos: [1.28, 0.64, 0.028], energyLossJ: 0.1 },
      ],
    );
    expect(resolveShotOutcome(playing, banked, { ballId: 2, pocketId: 2 }).state.scores[0]).toBe(0);
    expect(resolveShotOutcome(playing, banked, { ballId: 2, pocketId: 5 }).state.scores[0]).toBe(1);

    expect(parseGameState(serializeGameState(m))?.schemaVersion).toBe(2);
    expect(parseGameState('{"schemaVersion":2,"config":{"variant":"8-ball"},"players":["A","B"],"turn":0,"balls":[{"id":0,"x":100,"y":0}]}')).toBeNull();
    expect(parseGameState('not-json')).toBeNull();

    // R2: Reject empty balls, identical groups, bad z; migrate v1; allow jaw-settled corner mouth ball
    const v2 = JSON.parse(serializeGameState(m)) as Record<string, unknown>;
    expect(parseGameState(JSON.stringify({ ...v2, balls: [] }))).toBeNull();
    expect(parseGameState(JSON.stringify({ ...v2, groups: ['solids', 'solids'] }))).toBeNull();
    expect(parseGameState(JSON.stringify({ ...v2, balls: [{ id: 0, x: 0, y: 0, z: 'bad' }] }))).toBeNull();
    expect(parseGameState(JSON.stringify({ ...v2, balls: [{ id: 0, x: 1.246162, y: 0.598314 }] }))).not.toBeNull();
    // R3-5 / R3-6: Reject negative cushion, zero pocket width, ball 15 in 9-ball, missing CB,
    // side-pocket drop center (0, 0.657), and z = 0.028525 (matching WASM strictly!).
    const tbl = v2.table as Record<string, number>;
    expect(parseGameState(JSON.stringify({ ...v2, table: { ...tbl, cushionNoseHeight: -0.01 } }))).toBeNull();
    expect(parseGameState(JSON.stringify({ ...v2, table: { ...tbl, sidePocketMouth: 0 } }))).toBeNull();
    expect(parseGameState(JSON.stringify({ ...v2, balls: [{ id: 0, x: 0, y: 0 }, { id: 15, x: 0.4, y: 0 }] }))).toBeNull();
    expect(parseGameState(JSON.stringify({ ...v2, balls: [{ id: 1, x: 0, y: 0 }] }))).toBeNull();
    expect(parseGameState(JSON.stringify({ ...v2, balls: [{ id: 0, x: 0, y: 0.657 }] }))).toBeNull();
    expect(parseGameState(JSON.stringify({ ...v2, balls: [{ id: 0, x: 0, y: 0, z: 0.028525 }] }))).toBeNull();
    const { foulDebt: _drop, ...v1Rest } = v2;
    expect(parseGameState(JSON.stringify({ ...v1Rest, schemaVersion: 1 }))?.foulDebt).toEqual([0, 0]);
  });

  it('fixes R2 multi-ball 14.1 scoring, 10-ball money call, 8-ball break foul, and foul-debt isolation', () => {
    // 14.1 WPA §7.7: calling 3-ball and pocketing 3 + 4 scores +2!
    const s141: GameState = {
      ...createMatch('14.1'),
      isBreakShot: false,
      ballInHand: false,
      ballInHandKitchenOnly: false,
    };
    const sim141 = makeSim(
      [
        ...s141.balls.filter((b) => b.id !== 3 && b.id !== 4),
        { id: 3, x: 1.28, y: 0.64, pocketId: 5 },
        { id: 4, x: 1.28, y: -0.64, pocketId: 2 },
      ],
      [
        { time: 0.1, kind: 'ball_ball', ballA: 0, ballB: 3, pos: [0.6, 0, 0.028], energyLossJ: 0.02 },
        { time: 0.3, kind: 'pocket_drop', ballA: 3, ballB: null, pos: [1.28, 0.64, 0.028], energyLossJ: 0.1 },
        { time: 0.4, kind: 'pocket_drop', ballA: 4, ballB: null, pos: [1.28, -0.64, 0.028], energyLossJ: 0.1 },
      ],
    );
    expect(resolveShotOutcome(s141, sim141, { ballId: 3, pocketId: 5 }).state.scores[0]).toBe(2);

    // 10-ball: calling 2-ball into pocket 5 while accidentally sinking 10 into pocket 5 spots 10, no win!
    const s10: GameState = {
      ...createMatch('10-ball'),
      isBreakShot: false,
      ballInHand: false,
      ballInHandKitchenOnly: false,
    };
    const sim10 = makeSim(
      [
        ...s10.balls.filter((b) => b.id !== 10),
        { id: 10, x: 1.28, y: 0.64, pocketId: 5 },
      ],
      [
        { time: 0.1, kind: 'ball_ball', ballA: 0, ballB: 1, pos: [0.6, 0, 0.028], energyLossJ: 0.02 },
        { time: 0.4, kind: 'pocket_drop', ballA: 10, ballB: null, pos: [1.28, 0.64, 0.028], energyLossJ: 0.1 },
      ],
    );
    const out10 = resolveShotOutcome(s10, sim10, { ballId: 2, pocketId: 5 });
    expect(out10.state.winner).toBeNull();
    expect(out10.state.balls.some((b) => b.id === 10)).toBe(true);

    // Legal winning 9-ball shot increments shooter score too
    const s9: GameState = {
      ...createMatch('9-ball'),
      isBreakShot: false,
      ballInHand: false,
      ballInHandKitchenOnly: false,
      balls: [
        { id: 0, x: -0.2, y: 0 },
        { id: 9, x: 0.4, y: 0 },
      ],
    };
    const win9 = makeSim(
      [
        { id: 0, x: 0.1, y: 0 },
        { id: 9, x: 1.28, y: 0.64, pocketId: 5 },
      ],
      [
        { time: 0.1, kind: 'ball_ball', ballA: 0, ballB: 9, pos: [0.4, 0, 0.028], energyLossJ: 0.02 },
        { time: 0.4, kind: 'pocket_drop', ballA: 9, ballB: null, pos: [1.28, 0.64, 0.028], energyLossJ: 0.1 },
      ],
    );
    const out9 = resolveShotOutcome(s9, win9);
    expect(out9.state.winner).toBe(0);
    expect(out9.state.scores[0]).toBe(1);

    // One-pocket foul with scores [0, 1] must NOT steal Player 1's already-scored ball!
    const op: GameState = {
      ...createMatch('one-pocket'),
      isBreakShot: false,
      ballInHand: false,
      ballInHandKitchenOnly: false,
      scores: [0, 1],
      balls: createMatch('one-pocket').balls.filter((b) => b.id !== 4),
    };
    const opFoul = resolveShotOutcome(op, makeSim(op.balls, []));
    expect(opFoul.state.scores).toEqual([-1, 1]);
    expect(opFoul.state.foulDebt).toEqual([1, 0]);
    expect(opFoul.state.balls.some((b) => b.id === 4)).toBe(false);
  });

  it('respawns a scratched cue ball on the head spot in the kitchen instead of behind the rack', () => {
    const start = createMatch('8-ball', ['Alice', 'Bob']);
    const sim = makeSim(
      [
        { id: 0, x: 0, y: 0.635, pocketId: 4 },
        ...start.balls.filter((b) => b.id !== 0),
      ],
      [],
    );
    const out = resolveShotOutcome(start, sim);
    expect(out.scratched).toBe(true);
    expect(out.foul).toBe(true);
    expect(out.state.ballInHand).toBe(true);
    expect(out.state.ballInHandKitchenOnly).toBe(true);
    const cb = out.state.balls.find((b) => b.id === 0)!;
    expect(cb.x).toBeLessThanOrEqual(-start.table.length * 0.25 + 1e-6);
    expect(cb.y).toBe(0);
  });

  it('ignores pocket-jaw rattles in Bank Pool while keeping legitimate rail bounces', () => {
    const base: GameState = {
      ...createMatch('bank-pool'),
      isBreakShot: false,
      ballInHand: false,
      ballInHandKitchenOnly: false,
    };
    const jawOnlySim = makeSim(
      [
        { id: 0, x: -0.2, y: 0 },
        { id: 2, x: 1.28, y: 0.64, pocketId: 5 },
      ],
      [
        { time: 0.1, kind: 'ball_ball', ballA: 0, ballB: 2, pos: [0.4, 0, 0.028], energyLossJ: 0.02 },
        { time: 0.4, kind: 'ball_cushion', ballA: 2, ballB: null, pos: [1.22, 0.61, 0.028], energyLossJ: 0.04, isJaw: true },
        { time: 0.5, kind: 'pocket_drop', ballA: 2, ballB: null, pos: [1.28, 0.64, 0.028], energyLossJ: 0.1 },
      ],
    );
    expect(resolveShotOutcome(base, jawOnlySim, { ballId: 2, pocketId: 5 }).state.scores[0]).toBe(0);

    const railPlusJaw = makeSim(
      [
        { id: 0, x: -0.2, y: 0 },
        { id: 2, x: 1.28, y: 0.64, pocketId: 5 },
      ],
      [
        { time: 0.1, kind: 'ball_ball', ballA: 0, ballB: 2, pos: [0.4, 0, 0.028], energyLossJ: 0.02 },
        { time: 0.25, kind: 'ball_cushion', ballA: 2, ballB: null, pos: [0.4, -0.60, 0.028], energyLossJ: 0.05, isJaw: false },
        { time: 0.45, kind: 'ball_cushion', ballA: 2, ballB: null, pos: [1.22, 0.61, 0.028], energyLossJ: 0.03, isJaw: true },
        { time: 0.5, kind: 'pocket_drop', ballA: 2, ballB: null, pos: [1.28, 0.64, 0.028], energyLossJ: 0.1 },
      ],
    );
    expect(resolveShotOutcome(base, railPlusJaw, { ballId: 2, pocketId: 5 }).state.scores[0]).toBe(1);
  });

  it('spots the 10-ball and keeps turn on a clean break pot, and formats foul text cleanly', () => {
    const start10 = createMatch('10-ball', ['Alice', 'Bob']);
    const cleanBreak10 = makeSim(
      [
        { id: 0, x: -0.4, y: 0.1 },
        ...start10.balls.filter((b) => b.id !== 0 && b.id !== 10),
        { id: 10, x: 1.28, y: 0.64, pocketId: 5 },
      ],
      [
        { time: 0.2, kind: 'ball_ball', ballA: 0, ballB: 1, pos: [0.635, 0, 0.028], energyLossJ: 0.1 },
        { time: 0.6, kind: 'pocket_drop', ballA: 10, ballB: null, pos: [1.28, 0.64, 0.028], energyLossJ: 0.1 },
      ],
    );
    const out10 = resolveShotOutcome(start10, cleanBreak10);
    expect(out10.foul).toBe(false);
    expect(out10.keepsTurn).toBe(true);
    expect(out10.state.winner).toBeNull();
    expect(out10.state.balls.some((b) => b.id === 10)).toBe(true);

    const scratch = resolveShotOutcome(
      start10,
      makeSim(
        [
          { id: 0, x: 0, y: 0.635, pocketId: 4 },
          ...start10.balls.filter((b) => b.id !== 0),
        ],
        [],
      ),
    );
    expect(scratch.state.lastSummary).toBe(
      'Foul: Scratch — cue ball pocketed. Bob gets ball-in-hand.',
    );
    expect(scratch.state.lastSummary).not.toMatch(/\.\./);

    const start8 = createMatch('8-ball', ['Alice', 'Bob']);
    const scratch8 = resolveShotOutcome(
      start8,
      makeSim(
        [
          { id: 0, x: 0, y: 0.635, pocketId: 4 },
          ...start8.balls.filter((b) => b.id !== 0),
        ],
        [],
      ),
    );
    expect(scratch8.state.lastSummary).toBe(
      'Foul: Scratch — cue ball pocketed. Bob gets ball-in-hand behind the head string (kitchen).',
    );
  });
});
