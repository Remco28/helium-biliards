/**
 * Configurable American billiards rules engine (`D-007`) consuming real `SimResult`s
 * from the Rust/WASM physics worker. Pure, immutable, JSON-serializable so it serves
 * local pass-and-play AND authoritative serverless P2P match sync cleanly.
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
  schemaVersion: 1;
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
    // 14.1 & one-pocket standard 15-ball triangle.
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
    schemaVersion: 1,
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
    ballInHand: true,
    ballInHandKitchenOnly: true,
    targetPockets: [2, 5],
    winner: null,
    winReason: null,
    lastSummary: `${players[0]} to break (${variant}).`,
  };
}

/** Spot a ball back near the foot spot (walking toward the foot rail if occupied). */
function spotBall(balls: TablePresetBall[], id: number, table: TableGeometry): TablePresetBall[] {
  const r = table.ballRadius;
  const footX = table.length * 0.25;
  const maxX = table.length * 0.5 - r;
  const step = 2 * r + 0.002;
  let x = footX;
  const y = 0;
  while (x <= maxX) {
    const clear = balls.every((b) => b.id === id || Math.hypot(b.x - x, b.y - y) >= 2 * r - 1e-4);
    if (clear) {
      return [...balls.filter((b) => b.id !== id), { id, x, y }].sort((a, b) => a.id - b.id);
    }
    x += step;
  }
  return [...balls.filter((b) => b.id !== id), { id, x: 0, y: 0 }].sort((a, b) => a.id - b.id);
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
  const overlaps = state.balls.some(
    (b) => b.id !== CUE_BALL_ID && Math.hypot(b.x - x, b.y - y) < 2 * r - 1e-4,
  );
  if (overlaps) return { ok: false, reason: 'Cue ball overlaps another ball.' };

  const nextBalls = [...state.balls.filter((b) => b.id !== CUE_BALL_ID), { id: CUE_BALL_ID, x, y }].sort(
    (a, b) => a.id - b.id,
  );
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
    if (e.kind === 'ball_cushion' && e.time >= afterTime && e.ballA === ballId) n++;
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

function pocketEventFor(events: SimEvent[], ballId: number): SimEvent | undefined {
  return events.find((e) => e.kind === 'pocket_drop' && e.ballA === ballId);
}

function pocketIdFromPos(pos: [number, number, number], table: TableGeometry): number | null {
  const hx = table.length * 0.5;
  const hy = table.width * 0.5;
  const co = 0.015;
  const so = 0.022;
  const centers: Array<[number, number, number]> = [
    [0, -hx - co, -hy - co],
    [1, 0, -hy - so],
    [2, hx + co, -hy - co],
    [3, -hx - co, hy + co],
    [4, 0, hy + so],
    [5, hx + co, hy + co],
  ];
  let bestId: number | null = null;
  let bestD = Infinity;
  for (const [id, cx, cy] of centers) {
    const d = Math.hypot(pos[0] - cx, pos[1] - cy);
    if (d < bestD) {
      bestD = d;
      bestId = id;
    }
  }
  return bestD <= 0.16 ? bestId : null;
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

  const pocketedIds = sim.finalBalls.filter((b) => b.pocketId !== null).map((b) => b.id);
  const scratched = pocketedIds.includes(CUE_BALL_ID);
  const pocketedOBs = pocketedIds.filter((id) => id !== CUE_BALL_ID);

  let remaining: TablePresetBall[] = sim.finalBalls
    .filter((b) => b.pocketId === null)
    .map((b) => ({ id: b.id, x: b.pos[0], y: b.pos[1] }))
    .sort((a, b) => a.id - b.id);

  // Validate shot legality
  let foul = false;
  let foulReason: string | null = null;
  const preLowest = lowestObjectBallId(state.balls);

  if (scratched) {
    foul = true;
    foulReason = 'Scratch (cue ball pocketed).';
  } else if (firstHit === null) {
    foul = true;
    foulReason = 'No object ball contacted.';
  } else if (!state.isBreakShot && (cfg.variant === '9-ball' || cfg.variant === '10-ball') && firstHit !== preLowest) {
    foul = true;
    foulReason = `Must contact lowest ball (${preLowest}) first.`;
  } else if (!state.isBreakShot && cfg.variant === '8-ball' && state.groups[p] !== null) {
    const myGroup = state.groups[p];
    const hasGroupLeft = state.balls.some((b) => ballGroupOf(b.id) === myGroup);
    if (hasGroupLeft && ballGroupOf(firstHit) !== myGroup) {
      foul = true;
      foulReason = `Must hit a ${myGroup === 'solids' ? 'solid' : 'stripe'} ball first.`;
    } else if (!hasGroupLeft && firstHit !== EIGHT_BALL_ID) {
      foul = true;
      foulReason = 'Must hit the 8-ball first.';
    }
  } else if (state.isBreakShot && pocketedOBs.length === 0) {
    const breakRails = new Set(
      events.filter((e) => e.kind === 'ball_cushion' && e.ballA !== CUE_BALL_ID).map((e) => e.ballA),
    );
    if (breakRails.size < (cfg.variant === '14.1' ? 2 : 4)) {
      foul = true;
      foulReason = 'Illegal break (insufficient object balls driven to cushions).';
    }
  } else if (pocketedOBs.length === 0 && !cushionAfter) {
    foul = true;
    foulReason = 'No rail contacted after hitting an object ball.';
  }

  let groups: [BallGroup | null, BallGroup | null] = [...state.groups] as [BallGroup | null, BallGroup | null];
  const scores: [number, number] = [...state.scores];
  const consecutiveFouls: [number, number] = [...state.consecutiveFouls];
  let winner: 0 | 1 | null = null;
  let winReason: string | null = null;
  let keepsTurn = false;
  let nextSummary = '';

  if (foul) {
    consecutiveFouls[p] += 1;
  } else {
    consecutiveFouls[p] = 0;
  }

  // Variant-specific scoring, spotting, and win/loss rules
  if (cfg.variant === '8-ball') {
    const pocketed8 = pocketedOBs.includes(EIGHT_BALL_ID);
    const myGroup = groups[p];
    const myRemainingBefore = myGroup
      ? state.balls.filter((b) => ballGroupOf(b.id) === myGroup).length
      : 7;

    if (pocketed8) {
      if (state.isBreakShot) {
        if (scratched) {
          winner = opp;
          winReason = `${state.players[p]} scratched while pocketing the 8-ball on the break.`;
        } else {
          // WPA option: spot the 8-ball and keep shooting.
          remaining = spotBall(remaining, EIGHT_BALL_ID, state.table);
          keepsTurn = true;
          nextSummary = `${state.players[p]} pocketed the 8-ball on the break (spotted).`;
        }
      } else if (foul || myGroup === null || myRemainingBefore > 0) {
        winner = opp;
        winReason = foul
          ? `${state.players[p]} fouled while pocketing the 8-ball.`
          : `${state.players[p]} pocketed the 8-ball early.`;
      } else {
        const eightEv = pocketEventFor(events, EIGHT_BALL_ID);
        const actualPocket = eightEv ? pocketIdFromPos(eightEv.pos, state.table) : null;
        const missedCall =
          cfg.callShot &&
          called.pocketId !== undefined &&
          actualPocket !== null &&
          actualPocket !== called.pocketId;
        if (missedCall) {
          winner = opp;
          winReason = `${state.players[p]} missed the called pocket on the 8-ball.`;
        } else {
          winner = p;
          winReason = `${state.players[p]} legally pocketed the 8-ball!`;
        }
      }
    } else if (!foul && pocketedOBs.length > 0) {
      if (!state.isBreakShot && groups[0] === null) {
        const firstGroup = ballGroupOf(pocketedOBs[0]);
        if (firstGroup) {
          groups[p] = firstGroup;
          groups[opp] = firstGroup === 'solids' ? 'stripes' : 'solids';
        }
      }
      const myNewGroup = groups[p];
      keepsTurn = state.isBreakShot
        ? pocketedOBs.length > 0
        : myNewGroup === null || pocketedOBs.some((id) => ballGroupOf(id) === myNewGroup);
      nextSummary = keepsTurn
        ? `${state.players[p]} pocketed ${pocketedOBs.join(', ')} and continues.`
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
      if (foul) {
        remaining = spotBall(remaining, moneyBall, state.table);
        nextSummary = `${state.players[p]} fouled and pocketed the ${moneyBall}-ball (spotted).`;
      } else {
        winner = p;
        winReason = `${state.players[p]} legally pocketed the ${moneyBall}-ball!`;
      }
    } else if (!foul && pocketedOBs.length > 0) {
      keepsTurn = true;
      nextSummary = `${state.players[p]} pocketed ${pocketedOBs.join(', ')} and continues.`;
    }
    scores[p] += !foul ? pocketedOBs.length : 0;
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
      scores[p] += pocketedOBs.length;
      keepsTurn = true;
      nextSummary = `${state.players[p]} runs +${pocketedOBs.length} (score ${scores[p]}).`;
      if (scores[p] >= cfg.targetScore) {
        winner = p;
        winReason = `${state.players[p]} reached ${cfg.targetScore} points!`;
      }
    }
    // Re-rack 14 balls when only 1 object ball remains (keeps break ball + CB).
    const obsLeft = remaining.filter((b) => b.id !== CUE_BALL_ID);
    if (winner === null && obsLeft.length <= 1) {
      const keep = obsLeft[0];
      const fresh = buildInitialRack('14.1', state.table).filter(
        (b) => b.id !== CUE_BALL_ID && b.id !== keep?.id,
      );
      const cb = remaining.find((b) => b.id === CUE_BALL_ID) ?? { id: CUE_BALL_ID, x: -state.table.length * 0.25, y: 0 };
      remaining = [cb, ...(keep ? [keep] : []), ...fresh.slice(0, 14)].sort((a, b) => a.id - b.id);
    }
  } else if (cfg.variant === 'one-pocket') {
    if (foul) {
      scores[p] -= 1;
      for (const id of pocketedOBs) remaining = spotBall(remaining, id, state.table);
    } else if (pocketedOBs.length > 0) {
      let ownMade = 0;
      for (const id of pocketedOBs) {
        const ev = pocketEventFor(events, id);
        if (!ev) continue;
        const actualPocket = pocketIdFromPos(ev.pos, state.table);
        if (actualPocket === state.targetPockets[p]) {
          scores[p] += 1;
          ownMade += 1;
        } else if (actualPocket === state.targetPockets[opp]) {
          scores[opp] += 1;
        } else {
          remaining = spotBall(remaining, id, state.table);
        }
      }
      keepsTurn = ownMade > 0;
      if (scores[p] >= cfg.targetScore) {
        winner = p;
        winReason = `${state.players[p]} reached ${cfg.targetScore} balls in their pocket!`;
      } else if (scores[opp] >= cfg.targetScore) {
        winner = opp;
        winReason = `${state.players[opp]} reached ${cfg.targetScore} balls in their pocket!`;
      }
    }
  } else if (cfg.variant === 'bank-pool') {
    if (foul) {
      scores[p] -= 1;
      for (const id of pocketedOBs) remaining = spotBall(remaining, id, state.table);
    } else if (pocketedOBs.length > 0 && contact) {
      let cleanBanks = 0;
      for (const id of pocketedOBs) {
        const banks = railContactCountAfter(events, id, contact.time);
        if (banks >= 1) {
          scores[p] += 1;
          cleanBanks += 1;
        } else {
          remaining = spotBall(remaining, id, state.table);
        }
      }
      keepsTurn = cleanBanks > 0;
      if (scores[p] >= cfg.targetScore) {
        winner = p;
        winReason = `${state.players[p]} banked ${cfg.targetScore} balls!`;
      }
    }
  }

  // Ensure cue ball sits safely on table or is ready for ball-in-hand after a scratch.
  const hasCb = remaining.some((b) => b.id === CUE_BALL_ID);
  if (scratched && !hasCb) {
    remaining = [{ id: CUE_BALL_ID, x: -state.table.length * 0.25, y: 0 }, ...remaining].sort(
      (a, b) => a.id - b.id,
    );
  }

  const nextTurn: 0 | 1 = winner !== null ? p : keepsTurn ? p : opp;
  const ballInHand = winner === null && foul;
  const ballInHandKitchenOnly = ballInHand && state.isBreakShot && scratched && cfg.kitchenOnBreakScratch;

  if (!nextSummary) {
    if (winner !== null) nextSummary = winReason ?? `${state.players[winner]} wins!`;
    else if (foul) nextSummary = `Foul (${foulReason}) — ${state.players[nextTurn]} gets ball-in-hand.`;
    else nextSummary = `${state.players[nextTurn]}'s turn.`;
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
      ballInHand,
      ballInHandKitchenOnly,
      winner,
      winReason,
      lastSummary: nextSummary,
    },
    foul,
    foulReason,
    pocketedObjectBalls: pocketedOBs,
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

/** Strictly validate an untrusted serialized GameState (localStorage or P2P peer). */
export function parseGameState(json: string): GameState | null {
  try {
    const raw = JSON.parse(json) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const s = raw as Record<string, unknown>;
    if (s.schemaVersion !== 1) return null;
    const cfg = s.config as Record<string, unknown> | undefined;
    if (!cfg || !VALID_VARIANTS.has(cfg.variant as GameVariant)) return null;
    if (!Array.isArray(s.players) || s.players.length !== 2) return null;
    if (s.turn !== 0 && s.turn !== 1) return null;
    if (!Array.isArray(s.balls) || s.balls.length > 16) return null;
    for (const b of s.balls) {
      if (!b || typeof b !== 'object') return null;
      const br = b as Record<string, unknown>;
      if (
        typeof br.id !== 'number' ||
        !Number.isInteger(br.id) ||
        br.id < 0 ||
        br.id > 15 ||
        typeof br.x !== 'number' ||
        !Number.isFinite(br.x) ||
        typeof br.y !== 'number' ||
        !Number.isFinite(br.y)
      ) {
        return null;
      }
    }
    return raw as GameState;
  } catch {
    return null;
  }
}
