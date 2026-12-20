/**
 * Configurable American billiards rules engine (`D-007`) consuming real `SimResult`s
 * from the Rust/WASM physics worker. Pure, immutable, JSON-serializable (`schemaVersion: 2`)
 * so it serves local pass-and-play AND authoritative serverless P2P match sync cleanly.
 */

import type { TablePresetBall } from '../content/schema';
import { DEFAULT_TABLE_GEOMETRY, type SimEvent, type SimResult, type TableGeometry } from '../physics/types';

export type GameVariant =
  | '8-ball'
  | '9-ball'
  | '10-ball'
  | '14.1'
  | 'one-pocket'
  | 'bank-pool';

export type BallGroup = 'solids' | 'stripes';

export interface CalledShot {
  ballId?: number;
  pocketId?: number;
}

export interface GameRulesConfig {
  variant: GameVariant;
  callShot: boolean;
  /** Target score for 14.1 (default 100), one-pocket (8), bank-pool (5). */
  targetScore: number;
  /** Kitchen-only ball-in-hand after break scratch (true in classic 8-ball bar/league). */
  kitchenOnBreakScratch: boolean;
  /** Enable WPA 3-consecutive-foul loss/penalty (9-ball, 10-ball, 14.1). */
  threeFoulRule: boolean;
}

export interface GameState {
  schemaVersion: 2;
  config: GameRulesConfig;
  table: TableGeometry;
  players: [string, string];
  turn: 0 | 1;
  isBreakShot: boolean;
  shotNumber: number;
  balls: TablePresetBall[];
  /** 8-ball group assignments once table closes (null while open). */
  groups: [BallGroup | null, BallGroup | null];
  /** Running scores (used by 14.1, one-pocket, bank-pool; ball count in others). */
  scores: [number, number];
  /** Consecutive fouls per player (for 3-foul rules). */
  consecutiveFouls: [number, number];
  /** Owed balls waiting to spot in one-pocket / bank-pool when a foul happens before any ball is pocketed. */
  foulDebt: [number, number];
  /** Ball-in-hand state for incoming player. */
  ballInHand: boolean;
  ballInHandKitchenOnly: boolean;
  /** One-pocket assigned corner pocket indices (foot corners: 2 and 5). */
  targetPockets: [number, number];
  winner: 0 | 1 | null;
  winReason: string | null;
  lastSummary: string;
}

export interface ShotOutcome {
  state: GameState;
  foul: boolean;
  foulReason: string | null;
  pocketedObjectBalls: number[];
  jumpedOffTableBalls: number[];
  scratched: boolean;
  firstHitBallId: number | null;
  cushionAfterContact: boolean;
  /** True if the same player keeps shooting (or won). */
  keepsTurn: boolean;
}

export const CUE_BALL_ID = 0;
export const EIGHT_BALL_ID = 8;
export const NINE_BALL_ID = 9;
export const TEN_BALL_ID = 10;

export function defaultRulesFor(variant: GameVariant): GameRulesConfig {
  switch (variant) {
    case '8-ball':
      return { variant, callShot: true, targetScore: 8, kitchenOnBreakScratch: true, threeFoulRule: false };
    case '9-ball':
      return { variant, callShot: false, targetScore: 9, kitchenOnBreakScratch: false, threeFoulRule: true };
    case '10-ball':
      return { variant, callShot: true, targetScore: 10, kitchenOnBreakScratch: false, threeFoulRule: true };
    case '14.1':
      return { variant, callShot: true, targetScore: 100, kitchenOnBreakScratch: true, threeFoulRule: true };
    case 'one-pocket':
      return { variant, callShot: false, targetScore: 8, kitchenOnBreakScratch: true, threeFoulRule: false };
    case 'bank-pool':
      return { variant, callShot: true, targetScore: 5, kitchenOnBreakScratch: true, threeFoulRule: false };
  }
}

export const isSolid = (id: number) => id >= 1 && id <= 7;
export const isStripe = (id: number) => id >= 9 && id <= 15;
export const ballGroupOf = (id: number): BallGroup | null =>
  isSolid(id) ? 'solids' : isStripe(id) ? 'stripes' : null;

const allObjectIdsFor = (variant: GameVariant): number[] =>
  variant === '9-ball' || variant === 'bank-pool'
    ? [1, 2, 3, 4, 5, 6, 7, 8, 9]
    : variant === '10-ball'
      ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
      : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

/** Quantize settled coordinates to 1 µm for checksum consistency; tight racks stay unrounded so balls never overlap. */
const q = (v: number) => Math.round(v * 1e6) / 1e6;

/** Generate regulation SI racks matching `crates/physics-core/src/racks.rs`. */
export function buildInitialRack(
  variant: GameVariant,
  table: TableGeometry = DEFAULT_TABLE_GEOMETRY,
  gapM = 0,
): TablePresetBall[] {
  const r = table.ballRadius;
  const pitch = 2 * r + Math.max(0, gapM);
  const dxRow = pitch * 0.5 * Math.sqrt(3);
  const footX = table.length * 0.25;
  const balls: TablePresetBall[] = [{ id: CUE_BALL_ID, x: -footX, y: 0 }];

  const pushTri = (ids: number[]) => {
    let idx = 0;
    for (let row = 0; row < 5; row++) {
      const count = row + 1;
      const x = footX + row * dxRow;
      const y0 = -0.5 * (count - 1) * pitch;
      for (let col = 0; col < count; col++) {
        balls.push({ id: ids[idx++], x, y: y0 + col * pitch });
      }
    }
  };

  if (variant === '9-ball' || variant === 'bank-pool') {
    const rows = [[1], [2, 3], [4, 9, 5], [6, 7], [8]];
    rows.forEach((ids, row) => {
      const x = footX + row * dxRow;
      const y0 = -0.5 * (ids.length - 1) * pitch;
      ids.forEach((id, col) => balls.push({ id, x, y: y0 + col * pitch }));
    });
  } else if (variant === '10-ball') {
    const rows = [[1], [4, 5], [6, 10, 7], [2, 8, 9, 3]];
    rows.forEach((ids, row) => {
      const x = footX + row * dxRow;
      const y0 = -0.5 * (ids.length - 1) * pitch;
      ids.forEach((id, col) => balls.push({ id, x, y: y0 + col * pitch }));
    });
  } else if (variant === '8-ball') {
    pushTri([1, 9, 2, 10, 8, 3, 11, 4, 12, 5, 6, 13, 7, 14, 15]);
  } else {
    pushTri([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  }

  return balls;
}

export function createMatch(
  variant: GameVariant,
  players: [string, string] = ['Player 1', 'Player 2'],
  overrides: Partial<GameRulesConfig> = {},
  table: TableGeometry = DEFAULT_TABLE_GEOMETRY,
): GameState {
  const config: GameRulesConfig = { ...defaultRulesFor(variant), ...overrides, variant };
  return {
    schemaVersion: 2,
    config,
    table,
    players,
    turn: 0,
    isBreakShot: true,
    shotNumber: 0,
    balls: buildInitialRack(variant, table),
    groups: [null, null],
    scores: [0, 0],
    consecutiveFouls: [0, 0],
    foulDebt: [0, 0],
    ballInHand: true,
    ballInHandKitchenOnly: true,
    targetPockets: [2, 5],
    winner: null,
    winReason: null,
    lastSummary: `${players[0]} to break (${variant}).`,
  };
}

const isClear = (balls: TablePresetBall[], ignoreId: number, x: number, y: number, r: number) =>
  balls.every((b) => b.id === ignoreId || Math.hypot(b.x - x, b.y - y) >= 2 * r - 1e-4);

/** Spot a ball strictly without overlap: walks head spot -> head rail for CB, foot spot -> foot rail for OBs, then full bed. */
function spotBall(
  balls: TablePresetBall[],
  id: number,
  table: TableGeometry,
  skipPoint?: { x: number; y: number },
): TablePresetBall[] {
  const r = table.ballRadius;
  const footX = table.length * 0.25;
  const hx = table.length * 0.5 - r;
  const hy = table.width * 0.5 - r;
  const step = 2 * r + 0.002;
  const allowed = (x: number, y: number) =>
    isClear(balls, id, x, y, r) &&
    (!skipPoint || Math.hypot(x - skipPoint.x, y - skipPoint.y) >= 2 * r - 1e-4);

  if (id === CUE_BALL_ID) {
    const headX = -footX;
    for (let x = headX; x >= -hx; x -= step) {
      if (allowed(x, 0)) {
        return [...balls.filter((b) => b.id !== id), { id, x: q(x), y: 0 }].sort((a, b) => a.id - b.id);
      }
    }
    // Search kitchen region (y rings behind head string) before spilling onto full bed.
    for (let gx = headX; gx >= -hx; gx -= step) {
      for (let ring = 1; ring * step <= hy; ring++) {
        for (const y of [ring * step, -ring * step]) {
          if (allowed(gx, y)) {
            return [...balls.filter((b) => b.id !== id), { id, x: q(gx), y: q(y) }].sort(
              (a, b) => a.id - b.id,
            );
          }
        }
      }
    }
  }

  for (let x = footX; x <= hx; x += step) {
    if (allowed(x, 0)) {
      return [...balls.filter((b) => b.id !== id), { id, x: q(x), y: 0 }].sort((a, b) => a.id - b.id);
    }
  }
  for (let x = footX - step; x >= -hx; x -= step) {
    if (allowed(x, 0)) {
      return [...balls.filter((b) => b.id !== id), { id, x: q(x), y: 0 }].sort((a, b) => a.id - b.id);
    }
  }
  // Full-bed deterministic fallback grid (guaranteed non-overlapping on a 9 ft table with <= 16 balls).
  for (let gx = footX; gx >= -hx; gx -= step) {
    for (let ring = 1; ring * step <= hy; ring++) {
      for (const y of [ring * step, -ring * step]) {
        if (allowed(gx, y)) {
          return [...balls.filter((b) => b.id !== id), { id, x: q(gx), y: q(y) }].sort(
            (a, b) => a.id - b.id,
          );
        }
      }
    }
  }
  for (let gx = footX + step; gx <= hx; gx += step) {
    for (let ring = 1; ring * step <= hy; ring++) {
      for (const y of [ring * step, -ring * step]) {
        if (allowed(gx, y)) {
          return [...balls.filter((b) => b.id !== id), { id, x: q(gx), y: q(y) }].sort(
            (a, b) => a.id - b.id,
          );
        }
      }
    }
  }
  throw new Error(`No free position on table to spot ball ${id}`);
}

/** Validate and place the cue ball during ball-in-hand (or break placement behind head string). */
export function applyBallInHand(
  state: GameState,
  x: number,
  y: number,
): { ok: true; state: GameState } | { ok: false; reason: string } {
  if (state.winner !== null) return { ok: false, reason: 'Match is already over.' };
  if (!state.ballInHand) return { ok: false, reason: 'Ball-in-hand is not active.' };
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, reason: 'Invalid position.' };

  const r = state.table.ballRadius;
  const hx = state.table.length * 0.5 - r;
  const hy = state.table.width * 0.5 - r;
  if (Math.abs(x) > hx || Math.abs(y) > hy) {
    return { ok: false, reason: 'Cue ball must stay inside the playing surface.' };
  }
  if (state.ballInHandKitchenOnly && x > -state.table.length * 0.25) {
    return { ok: false, reason: 'Cue ball must be placed behind the head string.' };
  }
  if (!isClear(state.balls, CUE_BALL_ID, x, y, r)) {
    return { ok: false, reason: 'Cue ball overlaps another ball.' };
  }

  const nextBalls = [
    ...state.balls.filter((b) => b.id !== CUE_BALL_ID),
    { id: CUE_BALL_ID, x: q(x), y: q(y) },
  ].sort((a, b) => a.id - b.id);
  return { ok: true, state: { ...state, balls: nextBalls } };
}

function firstCueBallContact(events: SimEvent[]): { time: number; ballId: number } | null {
  for (const e of events) {
    if (e.kind !== 'ball_ball') continue;
    if (e.ballA === CUE_BALL_ID && e.ballB !== null) return { time: e.time, ballId: e.ballB };
    if (e.ballB === CUE_BALL_ID) return { time: e.time, ballId: e.ballA };
  }
  return null;
}

function railContactCountAfter(events: SimEvent[], ballId: number, afterTime: number): number {
  let n = 0;
  for (const e of events) {
    if (e.kind === 'ball_cushion' && !e.isJaw && e.time >= afterTime && e.ballA === ballId) n++;
  }
  return n;
}

function anyRailAfterContact(events: SimEvent[], afterTime: number): boolean {
  return events.some((e) => e.kind === 'ball_cushion' && e.time >= afterTime);
}

function lowestObjectBallId(balls: TablePresetBall[]): number | null {
  let best: number | null = null;
  for (const b of balls) {
    if (b.id !== CUE_BALL_ID && (best === null || b.id < best)) best = b.id;
  }
  return best;
}

/** Re-rack 14.1 cleanly leaving the apex open when 1 object ball stays, avoiding overlaps with CB or kept ball. */
function rerack141(remaining: TablePresetBall[], table: TableGeometry): TablePresetBall[] {
  const r = table.ballRadius;
  const obsLeft = remaining.filter((b) => b.id !== CUE_BALL_ID);
  const keepCount = obsLeft.length > 0 ? 1 : 0;
  const kept = keepCount === 1 ? [obsLeft[0]] : [];
  const cb =
    remaining.find((b) => b.id === CUE_BALL_ID) ?? { id: CUE_BALL_ID, x: q(-table.length * 0.25), y: 0 };

  const usedIds = new Set<number>([CUE_BALL_ID, ...kept.map((b) => b.id)]);
  const rackIds = allObjectIdsFor('14.1').filter((id) => !usedIds.has(id));
  const template = buildInitialRack('14.1', table).filter((b) => b.id !== CUE_BALL_ID);
  // Leave apex spot (index 0) vacant when 1 ball remains on the table.
  const slots = keepCount === 1 ? template.slice(1) : template;

  let next: TablePresetBall[] = [cb, ...kept];
  const displaced: number[] = [];
  for (let i = 0; i < rackIds.length; i++) {
    const id = rackIds[i];
    const slot = slots[i];
    if (slot && isClear(next, id, slot.x, slot.y, r)) {
      next.push({ id, x: slot.x, y: slot.y });
    } else {
      displaced.push(id);
    }
  }
  const skipApex = keepCount === 1 ? { x: table.length * 0.25, y: 0 } : undefined;
  for (const id of displaced) {
    next = spotBall(next, id, table, skipApex);
  }
  return next.sort((a, b) => a.id - b.id);
}

/** Resolve one completed simulation shot under the active American ruleset. */
export function resolveShotOutcome(
  state: GameState,
  sim: SimResult,
  called: CalledShot = {},
): ShotOutcome {
  if (state.winner !== null) {
    return {
      state,
      foul: false,
      foulReason: null,
      pocketedObjectBalls: [],
      jumpedOffTableBalls: [],
      scratched: false,
      firstHitBallId: null,
      cushionAfterContact: false,
      keepsTurn: false,
    };
  }

  const p = state.turn;
  const opp: 0 | 1 = p === 0 ? 1 : 0;
  const cfg = state.config;
  const events = sim.events;

  const contact = firstCueBallContact(events);
  const firstHit = contact?.ballId ?? null;
  const cushionAfter = contact ? anyRailAfterContact(events, contact.time) : false;

  const pocketedByBall = new Map<number, number>();
  const offTableIds: number[] = [];
  for (const b of sim.finalBalls) {
    if (b.regime === 'off_table') {
      offTableIds.push(b.id);
    } else if (b.pocketId !== null) {
      pocketedByBall.set(b.id, b.pocketId);
    }
  }

  const scratched = pocketedByBall.has(CUE_BALL_ID) || offTableIds.includes(CUE_BALL_ID);
  const pocketedOBs = [...pocketedByBall.keys()].filter((id) => id !== CUE_BALL_ID);
  const jumpedOBs = offTableIds.filter((id) => id !== CUE_BALL_ID);

  let remaining: TablePresetBall[] = sim.finalBalls
    .filter((b) => b.regime !== 'off_table' && b.pocketId === null)
    .map((b) => ({ id: b.id, x: q(b.pos[0]), y: q(b.pos[1]) }))
    .sort((a, b) => a.id - b.id);

  // Jumped object balls always spot back on table (except 8-ball loss handled below).
  for (const id of jumpedOBs) {
    if (!(cfg.variant === '8-ball' && id === EIGHT_BALL_ID)) {
      remaining = spotBall(remaining, id, state.table);
    }
  }

  // Validate shot legality
  let foul = false;
  let foulReason: string | null = null;
  const preLowest = lowestObjectBallId(state.balls);

  if (scratched) {
    foul = true;
    foulReason = offTableIds.includes(CUE_BALL_ID)
      ? 'Cue ball jumped off the table'
      : 'Scratch — cue ball pocketed';
  } else if (jumpedOBs.length > 0) {
    foul = true;
    foulReason = `Object ball ${jumpedOBs.join(', ')} jumped off the table`;
  } else if (firstHit === null) {
    foul = true;
    foulReason = 'No object ball contacted';
  } else if ((cfg.variant === '9-ball' || cfg.variant === '10-ball') && firstHit !== preLowest) {
    foul = true;
    foulReason = `Must contact lowest ball (${preLowest}) first`;
  } else if (!state.isBreakShot && cfg.variant === '8-ball') {
    const myGroup = state.groups[p];
    if (myGroup === null) {
      if (firstHit === EIGHT_BALL_ID) {
        foul = true;
        foulReason = 'Cannot hit the 8-ball first on an open table';
      }
    } else {
      const hasGroupLeft = state.balls.some((b) => ballGroupOf(b.id) === myGroup);
      if (hasGroupLeft && ballGroupOf(firstHit) !== myGroup) {
        foul = true;
        foulReason = `Must hit a ${myGroup === 'solids' ? 'solid' : 'stripe'} ball first`;
      } else if (!hasGroupLeft && firstHit !== EIGHT_BALL_ID) {
        foul = true;
        foulReason = 'Must hit the 8-ball first';
      }
    }
  }

  // Break rail requirement (only when no OB pocketed and no prior foul)
  if (!foul && state.isBreakShot && pocketedOBs.length === 0) {
    const breakRails = new Set(
      events.filter((e) => e.kind === 'ball_cushion' && e.ballA !== CUE_BALL_ID).map((e) => e.ballA),
    );
    const minBreakRails =
      cfg.variant === '14.1' || cfg.variant === 'one-pocket' || cfg.variant === 'bank-pool' ? 2 : 4;
    if (breakRails.size < minBreakRails) {
      foul = true;
      foulReason = `Illegal break — fewer than ${minBreakRails} object balls reached cushions`;
    }
  }

  // Universal post-contact rail rule (applies to ALL assigned-group 8-ball shots too!)
  if (!foul && !state.isBreakShot && pocketedOBs.length === 0 && !cushionAfter) {
    foul = true;
    foulReason = 'No rail contacted after hitting an object ball';
  }

  const groups: [BallGroup | null, BallGroup | null] = [...state.groups] as [
    BallGroup | null,
    BallGroup | null,
  ];
  const scores: [number, number] = [...state.scores];
  const consecutiveFouls: [number, number] = [...state.consecutiveFouls];
  const foulDebt: [number, number] = [...state.foulDebt];
  let winner: 0 | 1 | null = null;
  let winReason: string | null = null;
  let keepsTurn = false;
  let nextSummary = '';

  consecutiveFouls[p] = foul ? consecutiveFouls[p] + 1 : 0;

  const isCallMatch = (ballId: number): boolean => {
    if (!cfg.callShot) return true;
    const actualPocket = pocketedByBall.get(ballId);
    if (actualPocket === undefined) return false;
    return called.ballId === ballId && called.pocketId === actualPocket;
  };

  // Variant-specific scoring, spotting, and win/loss rules
  if (cfg.variant === '8-ball') {
    const pocketed8 = pocketedOBs.includes(EIGHT_BALL_ID);
    const jumped8 = jumpedOBs.includes(EIGHT_BALL_ID);
    const myGroup = groups[p];
    const myRemainingBefore = myGroup
      ? state.balls.filter((b) => ballGroupOf(b.id) === myGroup).length
      : 7;

    if (jumped8) {
      winner = opp;
      winReason = `${state.players[p]} jumped the 8-ball off the table.`;
    } else if (pocketed8) {
      if (state.isBreakShot) {
        if (foul) {
          winner = opp;
          winReason = `${state.players[p]} fouled while pocketing the 8-ball on the break.`;
        } else {
          remaining = spotBall(remaining, EIGHT_BALL_ID, state.table);
          keepsTurn = true;
          nextSummary = `${state.players[p]} pocketed the 8-ball on the break (spotted).`;
        }
      } else if (foul || myGroup === null || myRemainingBefore > 0) {
        winner = opp;
        winReason = foul
          ? `${state.players[p]} fouled while pocketing the 8-ball.`
          : `${state.players[p]} pocketed the 8-ball early.`;
      } else if (cfg.callShot && (called.pocketId === undefined || pocketedByBall.get(EIGHT_BALL_ID) !== called.pocketId)) {
        winner = opp;
        winReason = `${state.players[p]} did not pocket the 8-ball in the called pocket.`;
      } else {
        winner = p;
        winReason = `${state.players[p]} legally pocketed the 8-ball!`;
      }
    } else if (!foul && pocketedOBs.length > 0) {
      const legalPots = state.isBreakShot || !cfg.callShot
        ? pocketedOBs
        : pocketedOBs.filter((id) => isCallMatch(id));

      if (!state.isBreakShot && groups[0] === null && legalPots.length > 0) {
        const firstGroup = ballGroupOf(legalPots[0]);
        if (firstGroup) {
          groups[p] = firstGroup;
          groups[opp] = firstGroup === 'solids' ? 'stripes' : 'solids';
        }
      }
      const myNewGroup = groups[p];
      keepsTurn = state.isBreakShot
        ? legalPots.length > 0
        : myNewGroup !== null && legalPots.some((id) => ballGroupOf(id) === myNewGroup);
      nextSummary = keepsTurn
        ? `${state.players[p]} pocketed ${legalPots.join(', ')} and continues.`
        : legalPots.length === 0
          ? `${state.players[p]} made an uncalled ball; turn passes.`
          : `${state.players[p]} pocketed opponent's ball; turn passes.`;
    }
    scores[0] = groups[0] ? 7 - remaining.filter((b) => ballGroupOf(b.id) === groups[0]).length : 0;
    scores[1] = groups[1] ? 7 - remaining.filter((b) => ballGroupOf(b.id) === groups[1]).length : 0;
  } else if (cfg.variant === '9-ball' || cfg.variant === '10-ball') {
    const moneyBall = cfg.variant === '9-ball' ? NINE_BALL_ID : TEN_BALL_ID;
    const pocketedMoney = pocketedOBs.includes(moneyBall);

    if (cfg.threeFoulRule && consecutiveFouls[p] >= 3) {
      winner = opp;
      winReason = `${state.players[p]} committed 3 consecutive fouls.`;
    } else if (pocketedMoney) {
      // WPA 10-ball rule: making the 10-ball on a clean break spots it and breaker continues (never an instant win).
      if (cfg.variant === '10-ball' && state.isBreakShot) {
        remaining = spotBall(remaining, moneyBall, state.table);
        keepsTurn = !foul;
        nextSummary = foul
          ? `${state.players[p]} fouled and pocketed the 10-ball on the break (spotted).`
          : `${state.players[p]} pocketed the 10-ball on the break (spotted) and continues.`;
      } else {
        const calledMoneyOk =
          state.isBreakShot ||
          !cfg.callShot ||
          (called.ballId === moneyBall && called.pocketId === pocketedByBall.get(moneyBall));
        if (foul || !calledMoneyOk) {
          remaining = spotBall(remaining, moneyBall, state.table);
          const otherCalled =
            !foul && cfg.callShot && pocketedOBs.some((id) => id !== moneyBall && isCallMatch(id));
          keepsTurn = otherCalled;
          nextSummary = foul
            ? `${state.players[p]} fouled and pocketed the ${moneyBall}-ball (spotted).`
            : otherCalled
              ? `${state.players[p]} made their called ball; uncalled ${moneyBall}-ball spotted.`
              : `${state.players[p]} pocketed the ${moneyBall}-ball uncalled (spotted).`;
        } else {
          winner = p;
          keepsTurn = true;
          winReason = `${state.players[p]} legally pocketed the ${moneyBall}-ball!`;
        }
      }
    } else if (!foul && pocketedOBs.length > 0) {
      const legalPots = state.isBreakShot || !cfg.callShot
        ? pocketedOBs
        : pocketedOBs.filter((id) => isCallMatch(id));
      keepsTurn = legalPots.length > 0;
      nextSummary = keepsTurn
        ? `${state.players[p]} pocketed ${legalPots.join(', ')} and continues.`
        : `${state.players[p]} made an uncalled ball; turn passes.`;
    }
    if (!foul && (keepsTurn || winner === p)) {
      const spotted = pocketedMoney && winner !== p ? 1 : 0;
      scores[p] += Math.max(0, pocketedOBs.length - spotted);
    }
  } else if (cfg.variant === '14.1') {
    if (foul) {
      scores[p] -= 1;
      for (const id of pocketedOBs) remaining = spotBall(remaining, id, state.table);
      if (cfg.threeFoulRule && consecutiveFouls[p] >= 3) {
        scores[p] -= 15;
        consecutiveFouls[p] = 0;
        nextSummary = `${state.players[p]} committed 3 consecutive fouls (-15 penalty)!`;
      }
    } else if (pocketedOBs.length > 0) {
      // WPA §7.7: once the called ball drops legally on a clean shot, ALL pocketed balls score +1!
      const madeCalled = !cfg.callShot || pocketedOBs.some((id) => isCallMatch(id));
      if (madeCalled) {
        scores[p] += pocketedOBs.length;
        keepsTurn = true;
        nextSummary = `${state.players[p]} runs +${pocketedOBs.length} (score ${scores[p]}).`;
        if (scores[p] >= cfg.targetScore) {
          winner = p;
          winReason = `${state.players[p]} reached ${cfg.targetScore} points!`;
        }
      } else {
        for (const id of pocketedOBs) remaining = spotBall(remaining, id, state.table);
        nextSummary = `${state.players[p]} pocketed an uncalled ball (spotted); turn passes.`;
      }
    }
    const obsLeft = remaining.filter((b) => b.id !== CUE_BALL_ID);
    if (winner === null && obsLeft.length <= 1) {
      remaining = rerack141(remaining, state.table);
    }
  } else if (cfg.variant === 'one-pocket' || cfg.variant === 'bank-pool') {
    // Only spot a previously scored ball immediately when the FOULING player actually has a positive
    // score — otherwise record foulDebt[p] so we never steal an opponent's already-scored ball!
    const chargeFoulBall = (playerIdx: 0 | 1) => {
      if (scores[playerIdx] > 0) {
        const onTable = new Set(remaining.map((b) => b.id));
        const pool = allObjectIdsFor(cfg.variant).filter((id) => !onTable.has(id));
        if (pool.length > 0) {
          remaining = spotBall(remaining, pool[0], state.table);
          scores[playerIdx] -= 1;
          return;
        }
      }
      scores[playerIdx] -= 1;
      foulDebt[playerIdx] += 1;
    };

    if (foul) {
      for (const id of pocketedOBs) remaining = spotBall(remaining, id, state.table);
      chargeFoulBall(p);
    } else if (pocketedOBs.length > 0 && contact) {
      let ownMade = 0;
      for (const id of pocketedOBs) {
        const actualPocket = pocketedByBall.get(id);
        if (cfg.variant === 'one-pocket') {
          if (actualPocket === state.targetPockets[p]) {
            if (foulDebt[p] > 0) {
              foulDebt[p] -= 1;
              remaining = spotBall(remaining, id, state.table);
            }
            scores[p] += 1;
            ownMade += 1;
          } else if (actualPocket === state.targetPockets[opp]) {
            if (foulDebt[opp] > 0) {
              foulDebt[opp] -= 1;
              remaining = spotBall(remaining, id, state.table);
            }
            scores[opp] += 1;
          } else {
            remaining = spotBall(remaining, id, state.table);
          }
        } else {
          // bank-pool
          const banks = railContactCountAfter(events, id, contact.time);
          const calledOk = !cfg.callShot || (called.ballId === id && called.pocketId === actualPocket);
          if (banks >= 1 && calledOk) {
            if (foulDebt[p] > 0) {
              foulDebt[p] -= 1;
              remaining = spotBall(remaining, id, state.table);
            }
            scores[p] += 1;
            ownMade += 1;
          } else {
            remaining = spotBall(remaining, id, state.table);
          }
        }
      }
      keepsTurn = ownMade > 0;
      if (scores[p] >= cfg.targetScore) {
        winner = p;
        winReason =
          cfg.variant === 'one-pocket'
            ? `${state.players[p]} reached ${cfg.targetScore} balls in their pocket!`
            : `${state.players[p]} banked ${cfg.targetScore} balls!`;
      } else if (scores[opp] >= cfg.targetScore) {
        winner = opp;
        winReason = `${state.players[opp]} reached ${cfg.targetScore} balls in their pocket!`;
      }
    }
  }

  // Ensure cue ball sits safely on table or is ready for ball-in-hand after a scratch.
  if (scratched && !remaining.some((b) => b.id === CUE_BALL_ID)) {
    remaining = spotBall(remaining, CUE_BALL_ID, state.table);
  }

  const nextTurn: 0 | 1 = winner !== null ? p : keepsTurn ? p : opp;
  const ballInHand = winner === null && foul;
  const ballInHandKitchenOnly =
    ballInHand && state.isBreakShot && scratched && cfg.kitchenOnBreakScratch;

  if (!nextSummary) {
    if (winner !== null) nextSummary = winReason ?? `${state.players[winner]} wins!`;
    else if (foul) {
      const reason = (foulReason ?? 'Foul').replace(/\.+$/, '');
      nextSummary = `Foul: ${reason}. ${state.players[nextTurn]} gets ball-in-hand${ballInHandKitchenOnly ? ' behind the head string (kitchen)' : ''}.`;
    } else nextSummary = `${state.players[nextTurn]}'s turn.`;
  }

  return {
    state: {
      ...state,
      turn: nextTurn,
      isBreakShot: false,
      shotNumber: state.shotNumber + 1,
      balls: remaining,
      groups,
      scores,
      consecutiveFouls,
      foulDebt,
      ballInHand,
      ballInHandKitchenOnly,
      winner,
      winReason,
      lastSummary: nextSummary,
    },
    foul,
    foulReason,
    pocketedObjectBalls: pocketedOBs,
    jumpedOffTableBalls: jumpedOBs,
    scratched,
    firstHitBallId: firstHit,
    cushionAfterContact: cushionAfter,
    keepsTurn,
  };
}

export function serializeGameState(state: GameState): string {
  return JSON.stringify(state);
}

const VALID_VARIANTS = new Set<GameVariant>([
  '8-ball',
  '9-ball',
  '10-ball',
  '14.1',
  'one-pocket',
  'bank-pool',
]);

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isIntPair = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && Number.isSafeInteger(v[0]) && Number.isSafeInteger(v[1]);
const isGroup = (v: unknown): v is BallGroup | null => v === null || v === 'solids' || v === 'stripes';

/** Strictly validate an untrusted serialized GameState (localStorage or P2P peer; migrates v1 -> v2). */
export function parseGameState(json: string): GameState | null {
  try {
    const raw = JSON.parse(json) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const s = raw as Record<string, unknown>;
    if (s.schemaVersion !== 1 && s.schemaVersion !== 2) return null;
    const foulDebtRaw = s.schemaVersion === 1 && s.foulDebt === undefined ? [0, 0] : s.foulDebt;

    const cfg = s.config as Record<string, unknown> | undefined;
    if (!cfg || !VALID_VARIANTS.has(cfg.variant as GameVariant)) return null;
    if (typeof cfg.callShot !== 'boolean' || typeof cfg.kitchenOnBreakScratch !== 'boolean' || typeof cfg.threeFoulRule !== 'boolean') return null;
    if (!Number.isSafeInteger(cfg.targetScore) || (cfg.targetScore as number) <= 0) return null;

    const tbl = s.table as Record<string, unknown> | undefined;
    if (
      !tbl ||
      !isFiniteNum(tbl.length) ||
      !isFiniteNum(tbl.width) ||
      !isFiniteNum(tbl.ballRadius) ||
      !isFiniteNum(tbl.cushionNoseHeight) ||
      !isFiniteNum(tbl.cornerPocketMouth) ||
      !isFiniteNum(tbl.sidePocketMouth) ||
      !isFiniteNum(tbl.cornerDropRadius) ||
      !isFiniteNum(tbl.sideDropRadius)
    ) {
      return null;
    }
    if (
      tbl.length <= 0.5 ||
      tbl.width <= 0.25 ||
      tbl.ballRadius <= 0.01 ||
      tbl.ballRadius >= 0.1 ||
      tbl.cushionNoseHeight <= 0 ||
      tbl.cushionNoseHeight >= 4 * tbl.ballRadius ||
      tbl.cornerPocketMouth <= 2 * tbl.ballRadius ||
      tbl.cornerPocketMouth >= tbl.width ||
      tbl.sidePocketMouth <= 2 * tbl.ballRadius ||
      tbl.sidePocketMouth >= tbl.length ||
      tbl.cornerDropRadius <= tbl.ballRadius ||
      tbl.cornerDropRadius >= 0.2 ||
      tbl.sideDropRadius <= tbl.ballRadius ||
      tbl.sideDropRadius >= 0.2
    ) {
      return null;
    }

    if (!Array.isArray(s.players) || s.players.length !== 2 || typeof s.players[0] !== 'string' || typeof s.players[1] !== 'string') return null;
    if (s.turn !== 0 && s.turn !== 1) return null;
    if (typeof s.isBreakShot !== 'boolean' || !Number.isSafeInteger(s.shotNumber) || (s.shotNumber as number) < 0) return null;
    if (!Array.isArray(s.groups) || s.groups.length !== 2 || !isGroup(s.groups[0]) || !isGroup(s.groups[1])) return null;
    if (s.groups[0] !== null && s.groups[0] === s.groups[1]) return null;
    if ((s.groups[0] === null) !== (s.groups[1] === null)) return null;
    if (!isIntPair(s.scores) || !isIntPair(s.consecutiveFouls) || !isIntPair(foulDebtRaw)) return null;
    if (s.consecutiveFouls[0] < 0 || s.consecutiveFouls[1] < 0 || foulDebtRaw[0] < 0 || foulDebtRaw[1] < 0) return null;
    if (typeof s.ballInHand !== 'boolean' || typeof s.ballInHandKitchenOnly !== 'boolean') return null;
    if (!isIntPair(s.targetPockets) || s.targetPockets[0] < 0 || s.targetPockets[0] > 5 || s.targetPockets[1] < 0 || s.targetPockets[1] > 5) return null;
    if (s.winner !== null && s.winner !== 0 && s.winner !== 1) return null;
    if (s.winReason !== null && typeof s.winReason !== 'string') return null;
    if (typeof s.lastSummary !== 'string') return null;

    if (!Array.isArray(s.balls) || s.balls.length === 0 || s.balls.length > 16) return null;
    const variant = cfg.variant as GameVariant;
    const maxBallId = variant === '9-ball' || variant === 'bank-pool' ? 9 : variant === '10-ball' ? 10 : 15;
    const r = tbl.ballRadius;
    const hx = tbl.length * 0.5;
    const hy = tbl.width * 0.5;
    const dc = tbl.cornerPocketMouth * Math.SQRT1_2;
    const sh = tbl.sidePocketMouth * 0.5;
    const co = 0.015;
    const so = 0.022;
    const pockets: Array<[number, number, number, boolean]> = [
      [-hx - co, -hy - co, tbl.cornerDropRadius, false],
      [0, -hy - so, tbl.sideDropRadius, true],
      [hx + co, -hy - co, tbl.cornerDropRadius, false],
      [-hx - co, hy + co, tbl.cornerDropRadius, false],
      [0, hy + so, tbl.sideDropRadius, true],
      [hx + co, hy + co, tbl.cornerDropRadius, false],
    ];
    const inDropPocket = (x: number, y: number): boolean => {
      for (const [cx, cy, pr, isSide] of pockets) {
        if (Math.hypot(x - cx, y - cy) <= pr) {
          const pastMouth = isSide
            ? Math.abs(y) >= hy - 0.002
            : Math.abs(x) + Math.abs(y) >= hx + hy - dc + 0.012;
          if (pastMouth) return true;
        }
      }
      return false;
    };
    const inMouthOrBed = (x: number, y: number): boolean => {
      if (Math.abs(x) <= hx - r + 1e-4 && Math.abs(y) <= hy - r + 1e-4) return true;
      // Unified rule matching Rust `is_valid_resting_ball_pos`: jaw-resting inside mouth, NOT past drop rim!
      if (Math.abs(x) > hx + 0.04 || Math.abs(y) > hy + 0.04) return false;
      const inCorner = Math.abs(x) > hx - dc && Math.abs(y) > hy - dc;
      const inSide = Math.abs(x) < sh && Math.abs(y) > hy - 1.5 * r;
      return (inCorner || inSide) && !inDropPocket(x, y);
    };
    const seen = new Set<number>();
    const checkedBalls: TablePresetBall[] = [];
    for (const b of s.balls) {
      if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
      const br = b as Record<string, unknown>;
      if (!Number.isInteger(br.id) || (br.id as number) < 0 || (br.id as number) > maxBallId) return null;
      if (seen.has(br.id as number)) return null;
      if (!isFiniteNum(br.x) || !isFiniteNum(br.y)) return null;
      if (br.z !== undefined && (!isFiniteNum(br.z) || br.z < r - 1e-6)) return null;
      if (!inMouthOrBed(br.x, br.y)) return null;
      seen.add(br.id as number);
      checkedBalls.push({ id: br.id as number, x: br.x, y: br.y, ...(br.z !== undefined ? { z: br.z } : {}) });
    }
    if (!seen.has(CUE_BALL_ID)) return null;
    for (let i = 0; i < checkedBalls.length; i++) {
      for (let j = i + 1; j < checkedBalls.length; j++) {
        const dz = (checkedBalls[j].z ?? r) - (checkedBalls[i].z ?? r);
        if (Math.hypot(checkedBalls[j].x - checkedBalls[i].x, checkedBalls[j].y - checkedBalls[i].y, dz) < 2 * r - 1e-4) {
          return null;
        }
      }
    }
    return {
      ...(raw as Omit<GameState, 'schemaVersion' | 'foulDebt'>),
      schemaVersion: 2,
      foulDebt: [foulDebtRaw[0], foulDebtRaw[1]],
    };
  } catch {
    return null;
  }
}
