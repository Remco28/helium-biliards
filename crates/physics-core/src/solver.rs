//! Event-driven analytical shot propagator producing immutable `ShotRecord`s.

use crate::collisions::{
    hit_pocket_jaw, in_pocket_mouth_opening, pocket_at, resolve_ball_ball, resolve_ball_cushion,
    resolve_ball_slate,
};
use crate::cue_impact::apply_cue_impact;
use crate::motion::{advance_ball, classify_regime, time_to_regime_change};
use crate::types::{
    BallState, CueSpec, EnergyLedger, EventKind, HumanCoupling, MotionRegime, MotionSegment,
    ShotInput, ShotRecord, SimEvent, TableSpec, GRAVITY,
};
use crate::vec3::Vec3;

const MAX_SIM_TIME: f64 = 45.0;
const MAX_EVENTS: usize = 12_000;
const MIN_EVENT_DT: f64 = 1e-8;
const SAMPLE_STEP: f64 = 0.002; // max 2 ms bracketing step (shrinks adaptively for fast shots).

/// Conservative upper bound on a ball's translational speed over `[0, t_max]`
/// accounting for cloth friction spin-up (draw/follow acceleration) and gravity.
#[inline]
fn max_speed_bound(b: &BallState, t_max: f64, table: &TableSpec) -> f64 {
    let base = b.vel.norm();
    let acc_cloth = table.cloth.mu_sliding * GRAVITY;
    let acc = if b.regime == MotionRegime::Airborne {
        GRAVITY + acc_cloth
    } else if b.regime == MotionRegime::Sliding {
        acc_cloth
    } else {
        0.0
    };
    base + acc * t_max
}

#[inline]
fn adaptive_step(v_bound: f64, t_max: f64) -> f64 {
    // Keep worst-case motion per bracket <= 6 mm (0.105 * ball diameter) so thin cuts never tunnel.
    (0.006 / v_bound.max(0.5)).clamp(0.0002, SAMPLE_STEP).min(t_max).max(1e-4)
}

enum NextEvent {
    RegimeChange { t: f64, ball_idx: usize },
    BallSlate { t: f64, ball_idx: usize },
    BallBall { t: f64, i: usize, j: usize },
    BallCushion { t: f64, ball_idx: usize, normal: Vec3 },
    PocketDrop { t: f64, ball_idx: usize, pocket_id: usize },
    OutOfBounds { t: f64, ball_idx: usize },
}

impl NextEvent {
    fn time(&self) -> f64 {
        match *self {
            Self::RegimeChange { t, .. }
            | Self::BallSlate { t, .. }
            | Self::BallBall { t, .. }
            | Self::BallCushion { t, .. }
            | Self::PocketDrop { t, .. }
            | Self::OutOfBounds { t, .. } => t,
        }
    }
}

/// Find the earliest ball–ball collision between `i` and `j` within `[0, t_max]`
/// by bracketing along their analytical trajectories and bisecting to sub-nanometer precision.
fn find_ball_ball_time(
    a: &BallState,
    b: &BallState,
    t_max: f64,
    table: &TableSpec,
) -> Option<f64> {
    if matches!(a.regime, MotionRegime::Pocketed | MotionRegime::OffTable)
        || matches!(b.regime, MotionRegime::Pocketed | MotionRegime::OffTable)
    {
        return None;
    }
    if a.regime == MotionRegime::Stationary && b.regime == MotionRegime::Stationary {
        return None;
    }
    let min_dist = 2.0 * table.ball.radius;
    let min_dist_sq = min_dist * min_dist;

    // Conservative fast reject including sliding/backspin acceleration & gravity!
    let v_max = max_speed_bound(a, t_max, table) + max_speed_bound(b, t_max, table);
    let d0 = (b.pos - a.pos).norm();
    if d0 - min_dist > v_max * t_max + 1e-4 {
        return None;
    }

    let step = adaptive_step(v_max, t_max);
    let mut t_prev = 0.0;
    let dist_sq_at = |t: f64| -> f64 {
        let pa = advance_ball(*a, t, &table.ball, &table.cloth).pos;
        let pb = advance_ball(*b, t, &table.ball, &table.cloth).pos;
        (pb - pa).norm_sq()
    };

    // If nearly touching and approaching now, trigger immediately.
    if d0 <= min_dist + 1e-6 && (b.vel - a.vel).dot(b.pos - a.pos) < -1e-9 {
        return Some(0.0);
    }

    let mut t_cur = step;
    let mut prev_a = *a;
    let mut prev_b = *b;
    while t_cur <= t_max + 1e-12 {
        let t_eval = t_cur.min(t_max);
        let cur_a = advance_ball(*a, t_eval, &table.ball, &table.cloth);
        let cur_b = advance_ball(*b, t_eval, &table.ball, &table.cloth);
        let d_sq = (cur_b.pos - cur_a.pos).norm_sq();

        // Also check linear closest-point-of-approach inside `[t_prev, t_eval]` so ultra-thin
        // high-speed grazing cuts can NEVER tunnel between two sample endpoints!
        let dp0 = prev_b.pos - prev_a.pos;
        let dp1 = cur_b.pos - cur_a.pos;
        let seg = dp1 - dp0;
        let seg_sq = seg.norm_sq();
        let s_min = if seg_sq > 1e-18 {
            (-dp0.dot(seg) / seg_sq).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let min_mid_sq = (dp0 + seg * s_min).norm_sq();

        if d_sq <= min_dist_sq || min_mid_sq <= min_dist_sq * (1.0 + 1e-4) {
            let mut hi = if d_sq <= min_dist_sq {
                t_eval
            } else {
                t_prev + s_min * (t_eval - t_prev)
            };
            let prev_d_sq = (prev_b.pos - prev_a.pos).norm_sq();
            let was_outside = prev_d_sq > min_dist_sq;
            let sa = advance_ball(*a, hi, &table.ball, &table.cloth);
            let sb = advance_ball(*b, hi, &table.ball, &table.cloth);
            let approaching = (sb.vel - sa.vel).dot(sb.pos - sa.pos) < -1e-9;
            if hi > 1e-9
                && (was_outside || approaching)
                && (sb.pos - sa.pos).norm_sq() <= min_dist_sq
            {
                let mut lo = t_prev;
                for _ in 0..40 {
                    let mid = 0.5 * (lo + hi);
                    if dist_sq_at(mid) <= min_dist_sq {
                        hi = mid;
                    } else {
                        lo = mid;
                    }
                }
                return Some(hi);
            }
        }
        prev_a = cur_a;
        prev_b = cur_b;
        t_prev = t_eval;
        if t_eval >= t_max {
            break;
        }
        t_cur += step;
    }
    None
}

/// Find the earliest cushion impact (outside pocket mouth openings) within `[0, t_max]`.
fn find_cushion_event(
    b: &BallState,
    t_max: f64,
    table: &TableSpec,
) -> Option<(f64, Vec3)> {
    if matches!(
        b.regime,
        MotionRegime::Pocketed
            | MotionRegime::OffTable
            | MotionRegime::Stationary
            | MotionRegime::SpinningInPlace
    ) {
        return None;
    }
    let hx = table.half_length() - table.ball.radius;
    let hy = table.half_width() - table.ball.radius;

    // Conservative fast reject including sliding/backspin acceleration (draw toward a rail!).
    let v_bound = max_speed_bound(b, t_max, table);
    if v_bound < 1e-7 {
        return None;
    }
    let margin = (hx - b.pos.x.abs()).min(hy - b.pos.y.abs());
    if margin > v_bound * t_max + 1e-3 {
        return None;
    }

    let hit_wall = |p: Vec3, v: Vec3| -> Option<Vec3> {
        if p.z > table.ball.radius * 2.2 {
            return None; // Jumped cleanly above rail nose.
        }
        // Never bounce off invisible infinite mid-air rails outside the table perimeter!
        if p.x.abs() > table.half_length() + 0.08 || p.y.abs() > table.half_width() + 0.08 {
            return None;
        }
        // Check angled pocket jaw facings first when inside/approaching a mouth opening.
        if let Some(jaw_n) = hit_pocket_jaw(p, v, table) {
            return Some(jaw_n);
        }
        // Check pocket capture funnel before suppressing straight rail bounce.
        if in_pocket_mouth_opening(p, table) {
            return None;
        }
        if p.x <= -hx && v.x < -1e-9 {
            return Some(Vec3::new(1.0, 0.0, 0.0));
        }
        if p.x >= hx && v.x > 1e-9 {
            return Some(Vec3::new(-1.0, 0.0, 0.0));
        }
        if p.y <= -hy && v.y < -1e-9 {
            return Some(Vec3::new(0.0, 1.0, 0.0));
        }
        if p.y >= hy && v.y > 1e-9 {
            return Some(Vec3::new(0.0, -1.0, 0.0));
        }
        None
    };

    if let Some(n) = hit_wall(b.pos, b.vel) {
        return Some((0.0, n));
    }

    let step = adaptive_step(v_bound, t_max);
    let mut t_prev = 0.0;
    let mut t_cur = step;
    while t_cur <= t_max + 1e-12 {
        let t_eval = t_cur.min(t_max);
        let s = advance_ball(*b, t_eval, &table.ball, &table.cloth);
        if let Some(n) = hit_wall(s.pos, s.vel) {
            let mut lo = t_prev;
            let mut hi = t_eval;
            let mut found_n = n;
            for _ in 0..36 {
                let mid = 0.5 * (lo + hi);
                let sm = advance_ball(*b, mid, &table.ball, &table.cloth);
                if let Some(nm) = hit_wall(sm.pos, sm.vel) {
                    found_n = nm;
                    hi = mid;
                } else {
                    lo = mid;
                }
            }
            return Some((hi, found_n));
        }
        t_prev = t_eval;
        if t_eval >= t_max {
            break;
        }
        t_cur += step;
    }
    None
}

/// Find earliest genuine pocket drop within `[0, t_max]` (uses strict `pocket_at` — never
/// credits airborne jumped balls outside the perimeter to arbitrary pockets!).
fn find_pocket_event(b: &BallState, t_max: f64, table: &TableSpec) -> Option<(f64, usize)> {
    if matches!(
        b.regime,
        MotionRegime::Pocketed
            | MotionRegime::OffTable
            | MotionRegime::Stationary
            | MotionRegime::SpinningInPlace
    ) {
        return None;
    }
    let v_bound = max_speed_bound(b, t_max, table);
    let step = adaptive_step(v_bound, t_max);
    let mut t_prev = 0.0;
    let mut t_cur = step;
    while t_cur <= t_max + 1e-12 {
        let t_eval = t_cur.min(t_max);
        let s = advance_ball(*b, t_eval, &table.ball, &table.cloth);
        if let Some(pid) = pocket_at(s.pos, s.vel, table) {
            let mut lo = t_prev;
            let mut hi = t_eval;
            for _ in 0..30 {
                let mid = 0.5 * (lo + hi);
                let sm = advance_ball(*b, mid, &table.ball, &table.cloth);
                if pocket_at(sm.pos, sm.vel, table).is_some() {
                    hi = mid;
                } else {
                    lo = mid;
                }
            }
            return Some((hi, pid));
        }
        t_prev = t_eval;
        if t_eval >= t_max {
            break;
        }
        t_cur += step;
    }
    None
}

/// Detect the exact instant a ball leaves the playing perimeter outside a pocket mouth
/// (including high airborne jumps crossing above the cushion nose!) so it is marked
/// `OffTable` immediately instead of descending later into a pocket.
fn find_out_of_bounds_event(b: &BallState, t_max: f64, table: &TableSpec) -> Option<f64> {
    if matches!(
        b.regime,
        MotionRegime::Pocketed
            | MotionRegime::OffTable
            | MotionRegime::Stationary
            | MotionRegime::SpinningInPlace
    ) {
        return None;
    }
    let is_oob = |s: &BallState| -> bool {
        let outside = s.pos.x.abs() > table.half_length() + 0.04
            || s.pos.y.abs() > table.half_width() + 0.04;
        if !outside {
            return false;
        }
        let low_in_mouth = s.pos.z <= table.ball.radius * 2.2
            && s.vel.z <= 0.05
            && in_pocket_mouth_opening(s.pos, table);
        !low_in_mouth
    };
    if is_oob(b) {
        return Some(0.0);
    }
    let v_bound = max_speed_bound(b, t_max, table);
    let step = adaptive_step(v_bound, t_max);
    let mut t_prev = 0.0;
    let mut t_cur = step;
    while t_cur <= t_max + 1e-12 {
        let t_eval = t_cur.min(t_max);
        let s = advance_ball(*b, t_eval, &table.ball, &table.cloth);
        if is_oob(&s) {
            let mut lo = t_prev;
            let mut hi = t_eval;
            for _ in 0..30 {
                let mid = 0.5 * (lo + hi);
                let sm = advance_ball(*b, mid, &table.ball, &table.cloth);
                if is_oob(&sm) {
                    hi = mid;
                } else {
                    lo = mid;
                }
            }
            return Some(hi);
        }
        t_prev = t_eval;
        if t_eval >= t_max {
            break;
        }
        t_cur += step;
    }
    None
}

/// Simulate one full shot from cue impact until every ball comes to rest (or is pocketed).
pub fn simulate_shot(
    table: TableSpec,
    initial_balls: &[BallState],
    cue_ball_id: u8,
    shot: ShotInput,
    cue: CueSpec,
    human: HumanCoupling,
) -> ShotRecord {
    let mut balls: Vec<BallState> = initial_balls.to_vec();
    let cb_idx = balls
        .iter()
        .position(|b| b.id == cue_ball_id)
        .expect("cue_ball_id must exist in initial_balls");

    // Include any pre-existing gravitational potential energy of initially elevated balls so
    // the energy ledger closes strictly even when cue speed = 0.
    let initial_pe: f64 = balls.iter().map(|b| b.pe_grav(&table.ball)).sum();

    let impact = apply_cue_impact(&mut balls[cb_idx], &shot, &table.ball, &cue, &human);

    let mut energy = EnergyLedger {
        cue_ke_in: impact.cue_energy_in_j + initial_pe,
        tip_loss: impact.tip_energy_loss_j,
        slate_loss: impact.slate_energy_loss_j,
        ..EnergyLedger::default()
    };

    let mut events = vec![SimEvent {
        time: 0.0,
        kind: EventKind::CueImpact,
        ball_a: cue_ball_id,
        ball_b: None,
        pos: balls[cb_idx].pos,
        energy_loss_j: impact.tip_energy_loss_j + impact.slate_energy_loss_j,
    }];

    let mut segments: Vec<MotionSegment> = Vec::new();
    let mut t = 0.0;
    let mut truncated = false;

    for iter in 0..=MAX_EVENTS {
        let all_stopped = balls.iter().all(|b| {
            matches!(
                b.regime,
                MotionRegime::Stationary | MotionRegime::Pocketed | MotionRegime::OffTable
            )
        });
        if all_stopped {
            break;
        }
        if t >= MAX_SIM_TIME || iter == MAX_EVENTS {
            truncated = true;
            break;
        }

        // First cap horizon at earliest regime transition (or slate landing).
        let mut t_horizon = (MAX_SIM_TIME - t).min(0.25);
        let mut earliest: Option<NextEvent> = None;

        for (i, b) in balls.iter().enumerate() {
            if let Some(dt_reg) = time_to_regime_change(b, &table.ball, &table.cloth) {
                let dt_reg = dt_reg.max(0.0);
                if dt_reg < t_horizon {
                    t_horizon = dt_reg;
                    earliest = Some(if b.regime == MotionRegime::Airborne {
                        NextEvent::BallSlate { t: dt_reg, ball_idx: i }
                    } else {
                        NextEvent::RegimeChange { t: dt_reg, ball_idx: i }
                    });
                }
            }
        }

        // Search out-of-bounds, pocket, cushion, and ball–ball events within `t_horizon`.
        for i in 0..balls.len() {
            if let Some(dt_o) = find_out_of_bounds_event(&balls[i], t_horizon, &table) {
                if dt_o < earliest.as_ref().map_or(f64::INFINITY, |e| e.time()) {
                    t_horizon = dt_o;
                    earliest = Some(NextEvent::OutOfBounds { t: dt_o, ball_idx: i });
                }
            }
            if let Some((dt_p, pid)) = find_pocket_event(&balls[i], t_horizon, &table) {
                if dt_p < earliest.as_ref().map_or(f64::INFINITY, |e| e.time()) {
                    t_horizon = dt_p;
                    earliest = Some(NextEvent::PocketDrop {
                        t: dt_p,
                        ball_idx: i,
                        pocket_id: pid,
                    });
                }
            }
            if let Some((dt_c, normal)) = find_cushion_event(&balls[i], t_horizon, &table) {
                if dt_c < earliest.as_ref().map_or(f64::INFINITY, |e| e.time()) {
                    t_horizon = dt_c;
                    earliest = Some(NextEvent::BallCushion {
                        t: dt_c,
                        ball_idx: i,
                        normal,
                    });
                }
            }
            for j in (i + 1)..balls.len() {
                if let Some(dt_bb) = find_ball_ball_time(&balls[i], &balls[j], t_horizon, &table) {
                    if dt_bb < earliest.as_ref().map_or(f64::INFINITY, |e| e.time()) {
                        t_horizon = dt_bb;
                        earliest = Some(NextEvent::BallBall { t: dt_bb, i, j });
                    }
                }
            }
        }

        let dt = earliest.as_ref().map_or(t_horizon, |e| e.time()).max(0.0);

        // Record analytical segments & integrate cloth friction energy loss.
        let prev_regimes: Vec<MotionRegime> = balls.iter().map(|b| b.regime).collect();
        if dt > 0.0 {
            let e_before: f64 = balls
                .iter()
                .filter(|b| !matches!(b.regime, MotionRegime::Pocketed | MotionRegime::OffTable))
                .map(|b| b.total_energy(&table.ball))
                .sum();

            for b in &mut balls {
                // Record segments for ALL active balls (including Stationary!) so
                // `sample_ball_at` before impact returns the resting initial position instead
                // of falling through to `final_balls` (which made pocketed OBs vanish at t=0!).
                if !matches!(b.regime, MotionRegime::Pocketed | MotionRegime::OffTable) {
                    segments.push(MotionSegment {
                        ball_id: b.id,
                        t_start: t,
                        t_end: t + dt,
                        start_state: *b,
                    });
                    if b.regime != MotionRegime::Stationary {
                        *b = advance_ball(*b, dt, &table.ball, &table.cloth);
                    }
                }
            }
            t += dt;

            let e_after: f64 = balls
                .iter()
                .filter(|b| !matches!(b.regime, MotionRegime::Pocketed | MotionRegime::OffTable))
                .map(|b| b.total_energy(&table.ball))
                .sum();
            energy.cloth_loss += (e_before - e_after).max(0.0);

            // Emit real RegimeChange events when `advance_ball` transitions regimes.
            for (idx, b) in balls.iter().enumerate() {
                if b.regime != prev_regimes[idx]
                    && !matches!(b.regime, MotionRegime::Pocketed | MotionRegime::OffTable)
                {
                    events.push(SimEvent {
                        time: t,
                        kind: EventKind::RegimeChange,
                        ball_a: b.id,
                        ball_b: None,
                        pos: b.pos,
                        energy_loss_j: 0.0,
                    });
                }
            }
        }

        // Resolve the discrete event FIRST (prevents duplicate PocketDrop on pocket mouth crossings).
        if let Some(ev) = earliest {
            match ev {
                NextEvent::RegimeChange { ball_idx, .. } => {
                    let old_r = prev_regimes[ball_idx];
                    balls[ball_idx].regime = classify_regime(&balls[ball_idx], &table.ball);
                    if balls[ball_idx].regime == old_r && dt <= MIN_EVENT_DT {
                        balls[ball_idx] =
                            advance_ball(balls[ball_idx], 1e-6, &table.ball, &table.cloth);
                        t += 1e-6;
                    }
                }
                NextEvent::BallSlate { ball_idx, .. } => {
                    let loss = resolve_ball_slate(&mut balls[ball_idx], &table.ball);
                    energy.slate_loss += loss;
                    events.push(SimEvent {
                        time: t,
                        kind: EventKind::BallSlate,
                        ball_a: balls[ball_idx].id,
                        ball_b: None,
                        pos: balls[ball_idx].pos,
                        energy_loss_j: loss,
                    });
                }
                NextEvent::BallBall { i, j, .. } => {
                    let (mut a, mut b) = (balls[i], balls[j]);
                    let loss = resolve_ball_ball(&mut a, &mut b, &table.ball);
                    balls[i] = a;
                    balls[j] = b;
                    energy.ball_ball_loss += loss;
                    events.push(SimEvent {
                        time: t,
                        kind: EventKind::BallBall,
                        ball_a: a.id,
                        ball_b: Some(b.id),
                        pos: a.pos.lerp(b.pos, 0.5),
                        energy_loss_j: loss,
                    });
                }
                NextEvent::BallCushion { ball_idx, normal, .. } => {
                    let loss = resolve_ball_cushion(
                        &mut balls[ball_idx],
                        normal,
                        &table.ball,
                        &table.cushion,
                    );
                    // Nudge marginally off the cushion/jaw face along the inward normal to prevent
                    // zero-dt re-collision loops on tight jaw rattles.
                    balls[ball_idx].pos += normal * 2e-5;
                    energy.cushion_loss += loss;
                    events.push(SimEvent {
                        time: t,
                        kind: EventKind::BallCushion,
                        ball_a: balls[ball_idx].id,
                        ball_b: None,
                        pos: balls[ball_idx].pos,
                        energy_loss_j: loss,
                    });
                }
                NextEvent::PocketDrop { ball_idx, pocket_id, .. } => {
                    if !matches!(
                        balls[ball_idx].regime,
                        MotionRegime::Pocketed | MotionRegime::OffTable
                    ) {
                        let loss = balls[ball_idx].total_energy(&table.ball);
                        energy.pocket_loss += loss;
                        balls[ball_idx].vel = Vec3::ZERO;
                        balls[ball_idx].omega = Vec3::ZERO;
                        balls[ball_idx].pocket_id = Some(pocket_id);
                        balls[ball_idx].regime = MotionRegime::Pocketed;
                        events.push(SimEvent {
                            time: t,
                            kind: EventKind::PocketDrop,
                            ball_a: balls[ball_idx].id,
                            ball_b: None,
                            pos: balls[ball_idx].pos,
                            energy_loss_j: loss,
                        });
                    }
                }
                NextEvent::OutOfBounds { ball_idx, .. } => {
                    if !matches!(
                        balls[ball_idx].regime,
                        MotionRegime::Pocketed | MotionRegime::OffTable
                    ) {
                        let loss = balls[ball_idx].total_energy(&table.ball);
                        energy.pocket_loss += loss;
                        balls[ball_idx].vel = Vec3::ZERO;
                        balls[ball_idx].omega = Vec3::ZERO;
                        balls[ball_idx].pocket_id = None;
                        balls[ball_idx].regime = MotionRegime::OffTable;
                        events.push(SimEvent {
                            time: t,
                            kind: EventKind::OutOfBounds,
                            ball_a: balls[ball_idx].id,
                            ball_b: None,
                            pos: balls[ball_idx].pos,
                            energy_loss_j: loss,
                        });
                    }
                }
            }
        }

        // Guard against balls leaving the table perimeter:
        // - Low ball inside a pocket mouth funnel -> capture into nearest pocket once.
        // - Airborne ball OR ball outside pocket mouths -> mark `OffTable` with `EventKind::OutOfBounds`
        //   (NEVER credit a jumped ball to an arbitrary corner pocket!).
        for b in &mut balls {
            if matches!(b.regime, MotionRegime::Pocketed | MotionRegime::OffTable) {
                continue;
            }
            let out_x = b.pos.x.abs() > table.half_length() + 0.04;
            let out_y = b.pos.y.abs() > table.half_width() + 0.04;
            if out_x || out_y {
                let in_mouth = b.pos.z <= table.ball.radius * 2.2
                    && b.vel.z <= 0.05
                    && in_pocket_mouth_opening(b.pos, &table);
                let loss = b.total_energy(&table.ball);
                energy.pocket_loss += loss;
                b.vel = Vec3::ZERO;
                b.omega = Vec3::ZERO;
                if in_mouth {
                    let nearest = table
                        .pocket_centers()
                        .into_iter()
                        .min_by(|a, c| {
                            (a.1 - b.pos)
                                .norm_xy_sq()
                                .partial_cmp(&(c.1 - b.pos).norm_xy_sq())
                                .unwrap_or(core::cmp::Ordering::Equal)
                        })
                        .map(|(id, _, _)| id);
                    b.pocket_id = nearest;
                    b.regime = MotionRegime::Pocketed;
                    events.push(SimEvent {
                        time: t,
                        kind: EventKind::PocketDrop,
                        ball_a: b.id,
                        ball_b: None,
                        pos: b.pos,
                        energy_loss_j: loss,
                    });
                } else {
                    b.pocket_id = None;
                    b.regime = MotionRegime::OffTable;
                    events.push(SimEvent {
                        time: t,
                        kind: EventKind::OutOfBounds,
                        ball_a: b.id,
                        ball_b: None,
                        pos: b.pos,
                        energy_loss_j: loss,
                    });
                }
            }
        }
    }

    energy.final_energy = balls
        .iter()
        .filter(|b| !matches!(b.regime, MotionRegime::Pocketed | MotionRegime::OffTable))
        .map(|b| b.total_energy(&table.ball))
        .sum();

    ShotRecord {
        table,
        cue,
        shot,
        impact,
        segments,
        events,
        final_balls: balls,
        total_time: t,
        truncated,
        energy,
    }
}

/// Sample the exact position/velocity/spin of `ball_id` at arbitrary timestamp `time` (s).
pub fn sample_ball_at(record: &ShotRecord, ball_id: u8, time: f64) -> Option<BallState> {
    let t = time.clamp(0.0, record.total_time);
    // At terminal time, always return the authoritative post-event `final_balls` state so
    // pocketed/off-table balls never linger on the last motion segment.
    if t >= record.total_time - 1e-12 {
        return record.final_balls.iter().find(|b| b.id == ball_id).copied();
    }
    for seg in &record.segments {
        if seg.ball_id == ball_id && t >= seg.t_start && t < seg.t_end {
            return Some(advance_ball(
                seg.start_state,
                t - seg.t_start,
                &record.table.ball,
                &record.table.cloth,
            ));
        }
    }
    record.final_balls.iter().find(|b| b.id == ball_id).copied()
}
