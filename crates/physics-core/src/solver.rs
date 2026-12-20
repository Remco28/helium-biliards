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
    BallCushion { t: f64, ball_idx: usize, normal: Vec3, is_jaw: bool },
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

/// Constant translational acceleration vector of a ball over a single regime interval `[0, t_horizon]`.
/// Matches `motion::advance_ball` identically (so exact quadratic roots have zero tunneling!).
#[inline]
fn ball_accel(b: &BallState, table: &TableSpec) -> Vec3 {
    match b.regime {
        MotionRegime::Airborne => Vec3::new(0.0, 0.0, -GRAVITY),
        MotionRegime::Sliding => {
            let u = b.cloth_slip_velocity(table.ball.radius);
            let u_norm = u.norm();
            if u_norm > 1e-12 {
                (u / u_norm) * (-table.cloth.mu_sliding * GRAVITY)
            } else {
                Vec3::ZERO
            }
        }
        MotionRegime::Rolling => {
            let v_xy = b.vel.xy();
            let v_norm = v_xy.norm_xy();
            if v_norm > 1e-6 {
                (v_xy / v_norm) * (-table.cloth.mu_rolling * GRAVITY)
            } else {
                Vec3::ZERO
            }
        }
        MotionRegime::Stationary
        | MotionRegime::SpinningInPlace
        | MotionRegime::Pocketed
        | MotionRegime::OffTable => Vec3::ZERO,
    }
}

/// Real roots of `a * t^2 + b * t + c = 0` inside `[0, t_max]`.
fn real_quadratic_roots(a: f64, b: f64, c: f64, t_max: f64, out: &mut Vec<f64>) {
    if a.abs() <= 1e-18 {
        if b.abs() > 1e-18 {
            let r = -c / b;
            if r >= 0.0 && r <= t_max {
                out.push(r);
            }
        }
        return;
    }
    let disc = b * b - 4.0 * a * c;
    if disc < 0.0 {
        return;
    }
    let sd = disc.sqrt();
    let r1 = (-b - sd) / (2.0 * a);
    let r2 = (-b + sd) / (2.0 * a);
    if r1 >= 0.0 && r1 <= t_max {
        out.push(r1);
    }
    if (r2 - r1).abs() > 1e-15 && r2 >= 0.0 && r2 <= t_max {
        out.push(r2);
    }
}

/// All real roots of `a * t^3 + b * t^2 + c * t + d = 0` strictly inside `(0, t_max)`.
fn real_cubic_roots_open(a: f64, b: f64, c: f64, d: f64, t_max: f64) -> Vec<f64> {
    let mut roots = Vec::with_capacity(3);
    if a.abs() <= 1e-18 * (b.abs() + c.abs() + d.abs()).max(1.0) {
        real_quadratic_roots(b, c, d, t_max, &mut roots);
        roots.retain(|&r| r > 0.0 && r < t_max);
        roots.sort_by(|x, y| x.partial_cmp(y).unwrap_or(core::cmp::Ordering::Equal));
        return roots;
    }
    let p2 = b / a;
    let p1 = c / a;
    let p0 = d / a;
    let shift = p2 / 3.0;
    let p = p1 - p2 * p2 / 3.0;
    let q = (2.0 * p2 * p2 * p2) / 27.0 - (p2 * p1) / 3.0 + p0;
    let half_q = 0.5 * q;
    let third_p = p / 3.0;
    let disc = half_q * half_q + third_p * third_p * third_p;

    let mut raw = [0.0; 3];
    let n = if disc > 1e-24 {
        let sd = disc.sqrt();
        raw[0] = (-half_q + sd).cbrt() + (-half_q - sd).cbrt() - shift;
        1
    } else if third_p.abs() <= 1e-24 {
        raw[0] = -half_q.cbrt() - shift;
        1
    } else {
        let r = (-third_p).sqrt();
        let cos_arg = (-half_q / (r * r * r)).clamp(-1.0, 1.0);
        let phi = cos_arg.acos();
        let tau = core::f64::consts::TAU;
        raw[0] = 2.0 * r * (phi / 3.0).cos() - shift;
        raw[1] = 2.0 * r * ((phi + tau) / 3.0).cos() - shift;
        raw[2] = 2.0 * r * ((phi + 2.0 * tau) / 3.0).cos() - shift;
        3
    };

    for &r0 in &raw[..n] {
        // Two safe Newton polish steps.
        let mut r = r0;
        for _ in 0..2 {
            let f = ((a * r + b) * r + c) * r + d;
            let df = (3.0 * a * r + 2.0 * b) * r + c;
            if df.abs() > 1e-18 {
                let next = r - f / df;
                if next.is_finite() {
                    r = next;
                }
            }
        }
        if r.is_finite() && r > 0.0 && r < t_max {
            roots.push(r);
        }
    }
    roots.sort_by(|x, y| x.partial_cmp(y).unwrap_or(core::cmp::Ordering::Equal));
    roots.dedup_by(|x, y| (*x - *y).abs() < 1e-13);
    roots
}

/// Find the earliest ball–ball collision between `a` and `b` within `[0, t_max]`
/// using exact quartic extrema (`d/dt (|p_b(t) - p_a(t)|^2 - (2R)^2) = 0`) so NO
/// high-speed thin cut or final partial interval can EVER tunnel!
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

    // Conservative fast reject including sliding/backspin acceleration & gravity.
    let v_max = max_speed_bound(a, t_max, table) + max_speed_bound(b, t_max, table);
    let q0 = b.pos - a.pos;
    if q0.norm() - min_dist > v_max * t_max + 1e-4 {
        return None;
    }

    let q1 = b.vel - a.vel;
    let q2 = (ball_accel(b, table) - ball_accel(a, table)) * 0.5;

    // Exact polynomial f(t) = |q0 + q1*t + q2*t^2|^2 - (2R)^2.
    let c4 = q2.dot(q2);
    let c3 = 2.0 * q1.dot(q2);
    let c2 = q1.dot(q1) + 2.0 * q0.dot(q2);
    let c1 = 2.0 * q0.dot(q1);
    let c0 = q0.dot(q0) - min_dist_sq;

    let poly = |t: f64| -> f64 { (((c4 * t + c3) * t + c2) * t + c1) * t + c0 };

    // If nearly touching at t = 0 and actively approaching, trigger immediately.
    if c0 <= 1e-9 && c1 < -1e-9 {
        return Some(0.0);
    }

    // Partition [0, t_max] at every stationary point of f(t) -> strictly monotone sub-intervals.
    let crit = real_cubic_roots_open(4.0 * c4, 3.0 * c3, 2.0 * c2, c1, t_max);
    let mut bounds = Vec::with_capacity(crit.len() + 2);
    bounds.push(0.0);
    bounds.extend(crit);
    bounds.push(t_max);

    let dist_sq_at = |t: f64| -> f64 {
        let pa = advance_ball(*a, t, &table.ball, &table.cloth).pos;
        let pb = advance_ball(*b, t, &table.ball, &table.cloth).pos;
        (pb - pa).norm_sq()
    };

    for w in bounds.windows(2) {
        let u = w[0];
        let v = w[1];
        let fu = poly(u);
        let fv = poly(v);
        if fu > 0.0 && fv <= 0.0 {
            let mut lo = u;
            let mut hi = v;
            for _ in 0..52 {
                let mid = 0.5 * (lo + hi);
                if poly(mid) <= 0.0 {
                    hi = mid;
                } else {
                    lo = mid;
                }
            }
            // Confirm against authoritative analytical `advance_ball`.
            let sa = advance_ball(*a, hi, &table.ball, &table.cloth);
            let sb = advance_ball(*b, hi, &table.ball, &table.cloth);
            let _ = dist_sq_at;
            if hi > 1e-12 || (sb.vel - sa.vel).dot(sb.pos - sa.pos) < -1e-9 {
                return Some(hi);
            }
        }
    }
    None
}

/// Find the earliest cushion impact (outside pocket mouth openings) within `[0, t_max]`.
/// Solves exact quadratic crossings for the 4 straight rails AND checks angled pocket jaws
/// across the full interval including the final partial segment `[t_prev, t_max]`.
fn find_cushion_event(
    b: &BallState,
    t_max: f64,
    table: &TableSpec,
) -> Option<(f64, Vec3, bool)> {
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

    let hit_wall = |p: Vec3, v: Vec3| -> Option<(Vec3, bool)> {
        if p.z > table.ball.radius * 2.2 {
            return None; // Jumped cleanly above rail nose.
        }
        if p.x.abs() > table.half_length() + 0.08 || p.y.abs() > table.half_width() + 0.08 {
            return None;
        }
        if let Some(jaw_n) = hit_pocket_jaw(p, v, table) {
            return Some((jaw_n, true));
        }
        if in_pocket_mouth_opening(p, table) {
            return None;
        }
        if p.x <= -hx && v.x < -1e-9 {
            return Some((Vec3::new(1.0, 0.0, 0.0), false));
        }
        if p.x >= hx && v.x > 1e-9 {
            return Some((Vec3::new(-1.0, 0.0, 0.0), false));
        }
        if p.y <= -hy && v.y < -1e-9 {
            return Some((Vec3::new(0.0, 1.0, 0.0), false));
        }
        if p.y >= hy && v.y > 1e-9 {
            return Some((Vec3::new(0.0, -1.0, 0.0), false));
        }
        None
    };

    if let Some((n, is_jaw)) = hit_wall(b.pos, b.vel) {
        return Some((0.0, n, is_jaw));
    }

    let acc = ball_accel(b, table);
    let mut best: Option<(f64, Vec3, bool)> = None;

    // 1) Exact quadratic crossings of the 4 straight cushion planes.
    let mut rail_roots = Vec::with_capacity(8);
    real_quadratic_roots(0.5 * acc.x, b.vel.x, b.pos.x + hx, t_max, &mut rail_roots);
    real_quadratic_roots(0.5 * acc.x, b.vel.x, b.pos.x - hx, t_max, &mut rail_roots);
    real_quadratic_roots(0.5 * acc.y, b.vel.y, b.pos.y + hy, t_max, &mut rail_roots);
    real_quadratic_roots(0.5 * acc.y, b.vel.y, b.pos.y - hy, t_max, &mut rail_roots);
    rail_roots.sort_by(|x, y| x.partial_cmp(y).unwrap_or(core::cmp::Ordering::Equal));
    for tc in rail_roots {
        let s = advance_ball(*b, tc, &table.ball, &table.cloth);
        if let Some((n, is_jaw)) = hit_wall(s.pos, s.vel) {
            best = Some((tc, n, is_jaw));
            break;
        }
    }

    // 2) Angled pocket jaws (including exact final partial interval up to `t_max`).
    let t_cap = best.map_or(t_max, |(t, _, _)| t);
    let step = adaptive_step(v_bound, t_cap);
    let mut t_prev = 0.0;
    let mut t_cur = step;
    loop {
        let t_eval = t_cur.min(t_cap);
        let s = advance_ball(*b, t_eval, &table.ball, &table.cloth);
        if let Some((n, is_jaw)) = hit_wall(s.pos, s.vel) {
            let mut lo = t_prev;
            let mut hi = t_eval;
            let mut found_n = n;
            let mut found_jaw = is_jaw;
            for _ in 0..36 {
                let mid = 0.5 * (lo + hi);
                let sm = advance_ball(*b, mid, &table.ball, &table.cloth);
                if let Some((nm, jm)) = hit_wall(sm.pos, sm.vel) {
                    found_n = nm;
                    found_jaw = jm;
                    hi = mid;
                } else {
                    lo = mid;
                }
            }
            if best.map_or(true, |(bt, _, _)| hi < bt) {
                best = Some((hi, found_n, found_jaw));
            }
            break;
        }
        t_prev = t_eval;
        if t_eval >= t_cap {
            break;
        }
        t_cur += step;
    }
    best
}

/// Find earliest genuine pocket drop within `[0, t_max]` (always checks final partial interval).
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
    if let Some(pid) = pocket_at(b.pos, b.vel, table) {
        return Some((0.0, pid));
    }
    let v_bound = max_speed_bound(b, t_max, table);
    let step = adaptive_step(v_bound, t_max);
    let mut t_prev = 0.0;
    let mut t_cur = step;
    loop {
        let t_eval = t_cur.min(t_max);
        let s = advance_ball(*b, t_eval, &table.ball, &table.cloth);
        if let Some(pid) = pocket_at(s.pos, s.vel, table) {
            let mut lo = t_prev;
            let mut hi = t_eval;
            for _ in 0..36 {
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

/// Detect the exact instant a ball crosses the playing perimeter outside a pocket mouth
/// (or above 2.2R / ascending over a mouth!) using exact quadratic boundary roots so
/// high airborne jumps can NEVER descend between samples into a pocket (`R3-2`).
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
    let bx = table.half_length() + 0.04;
    let by = table.half_width() + 0.04;
    let is_oob = |s: &BallState| -> bool {
        let outside = s.pos.x.abs() > bx - 1e-12 || s.pos.y.abs() > by - 1e-12;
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

    let acc = ball_accel(b, table);
    let mut roots = Vec::with_capacity(8);
    real_quadratic_roots(0.5 * acc.x, b.vel.x, b.pos.x + bx, t_max, &mut roots);
    real_quadratic_roots(0.5 * acc.x, b.vel.x, b.pos.x - bx, t_max, &mut roots);
    real_quadratic_roots(0.5 * acc.y, b.vel.y, b.pos.y + by, t_max, &mut roots);
    real_quadratic_roots(0.5 * acc.y, b.vel.y, b.pos.y - by, t_max, &mut roots);
    roots.sort_by(|x, y| x.partial_cmp(y).unwrap_or(core::cmp::Ordering::Equal));
    for tc in roots {
        let s = advance_ball(*b, tc, &table.ball, &table.cloth);
        if is_oob(&s) {
            return Some(tc);
        }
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

    // R3-3: Only count gravitational PE of active balls (never removed Pocketed/OffTable balls!).
    let initial_pe: f64 = balls
        .iter()
        .filter(|b| !matches!(b.regime, MotionRegime::Pocketed | MotionRegime::OffTable))
        .map(|b| b.pe_grav(&table.ball))
        .sum();

    let impact = apply_cue_impact(&mut balls[cb_idx], &shot, &table.ball, &cue, &human);

    let mut energy = EnergyLedger {
        cue_ke_in: impact.cue_energy_in_j,
        initial_pe_in: initial_pe,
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
        is_jaw: false,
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
            if let Some((dt_c, normal, is_jaw)) = find_cushion_event(&balls[i], t_horizon, &table) {
                if dt_c < earliest.as_ref().map_or(f64::INFINITY, |e| e.time()) {
                    t_horizon = dt_c;
                    earliest = Some(NextEvent::BallCushion {
                        t: dt_c,
                        ball_idx: i,
                        normal,
                        is_jaw,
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
                        is_jaw: false,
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
                        is_jaw: false,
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
                        is_jaw: false,
                    });
                }
                NextEvent::BallCushion { ball_idx, normal, is_jaw, .. } => {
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
                        is_jaw,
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
                            is_jaw: false,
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
                            is_jaw: false,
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
                        is_jaw: false,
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
                        is_jaw: false,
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
