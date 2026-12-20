//! Inverse solvers powering the three interactive calculators:
//! 1. Shot Calculator (CB → OB → Pocket): geometric ghost-ball baseline + physics-adjusted aim
//! 2. Wall Shot Calculator (CB → Rail → Pocket): mirror reflection + Mathavan cushion-adjusted aim
//! 3. Cue Ball Positioning Guide: multi-route search (follow / stun / draw / roll) to target `(x, y)`

use crate::solver::simulate_shot;
use crate::types::{BallState, CueSpec, EventKind, HumanCoupling, ShotInput, TableSpec};
use crate::vec3::Vec3;

/// Perimeter cushion walls on a rectangular table.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wall {
    /// Head rail (`x = -L/2`).
    HeadX,
    /// Foot rail (`x = +L/2`).
    FootX,
    /// Bottom long rail (`y = -W/2`).
    BottomY,
    /// Top long rail (`y = +W/2`).
    TopY,
}

impl Wall {
    /// Check whether a straight cushion impact coordinate lies on this specific rail.
    fn matches_pos(self, pos: Vec3, table: &TableSpec) -> bool {
        let tol = 0.004;
        let hx = table.half_length() - table.ball.radius;
        let hy = table.half_width() - table.ball.radius;
        match self {
            Wall::HeadX => (pos.x + hx).abs() <= tol,
            Wall::FootX => (pos.x - hx).abs() <= tol,
            Wall::BottomY => (pos.y + hy).abs() <= tol,
            Wall::TopY => (pos.y - hy).abs() <= tol,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ShotSolution {
    pub ghost_ball: Vec3,
    pub geometric_aim_rad: f64,
    pub cut_angle_rad: f64,
    pub physics_aim_rad: f64,
    pub adjustment_rad: f64,
    pub squirt_rad: f64,
    pub miss_distance_m: f64,
    pub pockets_ball: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WallShotSolution {
    pub geometric_rail_point: Vec3,
    pub geometric_aim_rad: f64,
    pub physics_aim_rad: f64,
    pub adjustment_rad: f64,
    pub miss_distance_m: f64,
    pub pockets_ball: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PositionOption {
    pub style: &'static str,
    pub aim_rad: f64,
    pub offset_a: f64,
    pub offset_b: f64,
    pub cue_speed_mps: f64,
    pub error_m: f64,
    pub final_pos: Vec3,
    /// True when at least one non-scratching shot was found for this style.
    pub reachable: bool,
}

#[inline]
fn wrap_angle(mut a: f64) -> f64 {
    let pi = core::f64::consts::PI;
    while a > pi {
        a -= 2.0 * pi;
    }
    while a < -pi {
        a += 2.0 * pi;
    }
    a
}

/// Identify the exact pocket id matching `target` (if any).
fn find_target_pocket(table: &TableSpec, target: Vec3) -> (Option<usize>, f64) {
    let mut best_id = None;
    let mut best_r = table.corner_drop_radius;
    let mut best_d = f64::INFINITY;
    for (id, center, rad) in table.pocket_centers() {
        let d = (center.xy() - target.xy()).norm();
        if d < best_d {
            best_d = d;
            best_r = rad;
            best_id = Some(id);
        }
    }
    if best_d <= 0.12 {
        (best_id, best_r)
    } else {
        (None, table.corner_drop_radius)
    }
}

/// Measure closest pass of `ball_id` to `target_xy` across recorded simulation segments.
fn min_dist_to_target(
    record: &crate::types::ShotRecord,
    ball_id: u8,
    target: Vec3,
) -> (f64, Option<usize>) {
    let mut best = f64::INFINITY;
    let actual_pocket = record
        .final_balls
        .iter()
        .find(|b| b.id == ball_id)
        .and_then(|b| b.pocket_id);

    for seg in &record.segments {
        if seg.ball_id != ball_id {
            continue;
        }
        let dt = seg.t_end - seg.t_start;
        let steps = (dt / 0.015).ceil().max(2.0).min(40.0) as usize;
        for k in 0..=steps {
            let t = seg.t_start + dt * (k as f64 / steps as f64);
            let s = crate::motion::advance_ball(
                seg.start_state,
                t - seg.t_start,
                &record.table.ball,
                &record.table.cloth,
            );
            let d = (s.pos.xy() - target.xy()).norm();
            if d < best {
                best = d;
            }
        }
    }
    if let Some(fb) = record.final_balls.iter().find(|b| b.id == ball_id) {
        let d = (fb.pos.xy() - target.xy()).norm();
        if d < best {
            best = d;
        }
    }
    (best, actual_pocket)
}

/// Estimate horizontal squirt angle (rad) so the search centers on the physical hit line
/// even for extreme English with heavy shafts.
fn estimate_squirt_rad(offset_a: f64, offset_b: f64, table: &TableSpec, cue: &CueSpec) -> f64 {
    let mut a = offset_a;
    let mut b = offset_b;
    let r2 = a * a + b * b;
    if r2 >= 0.995 {
        let s = (0.995 / r2).sqrt();
        a *= s;
        b *= s;
    }
    let c = (1.0 - (a * a + b * b)).max(1e-6).sqrt();
    let m_e = cue.end_mass.max(1e-6);
    let denom = 1.0 + (table.ball.mass / m_e) + 2.5 * (1.0 - a * a);
    ((2.5 * a * c) / denom).atan()
}

/// Solve the **Shot Calculator** (CB → OB → target pocket).
pub fn solve_shot_to_pocket(
    table: TableSpec,
    initial_balls: &[BallState],
    cue_ball_id: u8,
    object_ball_id: u8,
    target_pocket: Vec3,
    offset_a: f64,
    offset_b: f64,
    cue_speed_mps: f64,
    cue: CueSpec,
    human: HumanCoupling,
) -> Option<ShotSolution> {
    if cue_ball_id == object_ball_id {
        return None;
    }
    let cb = initial_balls.iter().find(|b| b.id == cue_ball_id)?;
    let ob = initial_balls.iter().find(|b| b.id == object_ball_id)?;

    let to_pocket = (target_pocket.xy() - ob.pos.xy()).try_normalized(1e-9)?;
    let ghost = ob.pos - to_pocket * (2.0 * table.ball.radius);
    let to_ghost = (ghost.xy() - cb.pos.xy()).try_normalized(1e-9)?;

    let geo_aim = to_ghost.y.atan2(to_ghost.x);
    let cut_cos = to_ghost.dot(to_pocket).clamp(-1.0, 1.0);
    let cut_angle = cut_cos.acos();

    // Physically impossible back-cut (> 88.5°): report cleanly instead of searching accidental banks!
    if cut_angle.to_degrees() > 88.5 {
        return Some(ShotSolution {
            ghost_ball: ghost,
            geometric_aim_rad: geo_aim,
            cut_angle_rad: cut_angle,
            physics_aim_rad: geo_aim,
            adjustment_rad: 0.0,
            squirt_rad: estimate_squirt_rad(offset_a, offset_b, &table, &cue),
            miss_distance_m: 10.0,
            pockets_ball: false,
        });
    }

    let (target_pid, _target_rad) = find_target_pocket(&table, target_pocket);
    let est_squirt = estimate_squirt_rad(offset_a, offset_b, &table, &cue);
    let search_center = wrap_angle(geo_aim - est_squirt);

    let eval_aim = |aim: f64| -> (f64, bool, f64) {
        let shot = ShotInput {
            aim_rad: aim,
            elevation_rad: 0.0,
            offset_a,
            offset_b,
            cue_speed_mps,
        };
        let rec = simulate_shot(table, initial_balls, cue_ball_id, shot, cue, human);
        let hit_ob = rec.events.iter().any(|e| {
            e.kind == EventKind::BallBall
                && ((e.ball_a == cue_ball_id && e.ball_b == Some(object_ball_id))
                    || (e.ball_a == object_ball_id && e.ball_b == Some(cue_ball_id)))
        });
        if !hit_ob {
            return (10.0 + wrap_angle(aim - search_center).abs(), false, rec.impact.squirt_angle_rad);
        }
        let scratched = rec
            .final_balls
            .iter()
            .find(|b| b.id == cue_ball_id)
            .is_some_and(|b| matches!(b.regime, crate::types::MotionRegime::Pocketed | crate::types::MotionRegime::OffTable));
        let (miss, actual_pid) = min_dist_to_target(&rec, object_ball_id, target_pocket);
        // Strict pocket check: never claim a ball stopping short of the pocket mouth was pocketed!
        let made = !scratched && target_pid.is_some() && actual_pid == target_pid;
        let score = if scratched { miss + 2.0 } else { miss };
        (score, made, rec.impact.squirt_angle_rad)
    };

    // Wide ±12° window centered on squirt-compensated aim.
    let span = 12.0_f64.to_radians();
    let grid_n = 25;
    let mut best_aim = search_center;
    let mut best_score = f64::INFINITY;
    let mut best_made = false;
    let mut best_squirt = est_squirt;

    for k in 0..grid_n {
        let aim = search_center + span * (-1.0 + 2.0 * k as f64 / (grid_n - 1) as f64);
        let (score, made, sq) = eval_aim(aim);
        if score < best_score {
            best_score = score;
            best_aim = aim;
            best_made = made;
            best_squirt = sq;
        }
    }

    let mut lo = best_aim - 1.2_f64.to_radians();
    let mut hi = best_aim + 1.2_f64.to_radians();
    let phi = 0.5 * (5.0_f64.sqrt() - 1.0);
    for _ in 0..14 {
        let m1 = hi - phi * (hi - lo);
        let m2 = lo + phi * (hi - lo);
        let (s1, d1, q1) = eval_aim(m1);
        let (s2, d2, q2) = eval_aim(m2);
        if s1 < s2 {
            hi = m2;
            if s1 < best_score {
                best_score = s1;
                best_aim = m1;
                best_made = d1;
                best_squirt = q1;
            }
        } else {
            lo = m1;
            if s2 < best_score {
                best_score = s2;
                best_aim = m2;
                best_made = d2;
                best_squirt = q2;
            }
        }
    }

    Some(ShotSolution {
        ghost_ball: ghost,
        geometric_aim_rad: geo_aim,
        cut_angle_rad: cut_angle,
        physics_aim_rad: best_aim,
        adjustment_rad: wrap_angle(best_aim - geo_aim),
        squirt_rad: best_squirt,
        miss_distance_m: best_score,
        pockets_ball: best_made,
    })
}

/// Solve the **Wall Shot Calculator** (CB → requested rail → target pocket).
pub fn solve_bank_to_pocket(
    table: TableSpec,
    initial_balls: &[BallState],
    cue_ball_id: u8,
    wall: Wall,
    target_pocket: Vec3,
    offset_a: f64,
    offset_b: f64,
    cue_speed_mps: f64,
    cue: CueSpec,
    human: HumanCoupling,
) -> Option<WallShotSolution> {
    let cb = initial_balls.iter().find(|b| b.id == cue_ball_id)?;
    let hx = table.half_length() - table.ball.radius;
    let hy = table.half_width() - table.ball.radius;
    let (target_pid, _target_rad) = find_target_pocket(&table, target_pocket);

    // Clamp reflection target safely outside the virtual cushion line so `mt - cb` never divides by 0
    // or points backward away from the selected rail!
    let (mirror_target, rail_pt) = match wall {
        Wall::TopY => {
            let py = target_pocket.y.min(hy - 0.005);
            let mt = Vec3::new(target_pocket.x, 2.0 * hy - py, table.ball.radius);
            let denom = mt.y - cb.pos.y;
            if denom.abs() < 1e-4 {
                return None;
            }
            let t = (hy - cb.pos.y) / denom;
            if !t.is_finite() || t <= 0.0 {
                return None;
            }
            let rx = (cb.pos.x + t * (mt.x - cb.pos.x)).clamp(-hx, hx);
            (mt, Vec3::new(rx, hy, table.ball.radius))
        }
        Wall::BottomY => {
            let py = target_pocket.y.max(-hy + 0.005);
            let mt = Vec3::new(target_pocket.x, -2.0 * hy - py, table.ball.radius);
            let denom = mt.y - cb.pos.y;
            if denom.abs() < 1e-4 {
                return None;
            }
            let t = (-hy - cb.pos.y) / denom;
            if !t.is_finite() || t <= 0.0 {
                return None;
            }
            let rx = (cb.pos.x + t * (mt.x - cb.pos.x)).clamp(-hx, hx);
            (mt, Vec3::new(rx, -hy, table.ball.radius))
        }
        Wall::FootX => {
            let px = target_pocket.x.min(hx - 0.005);
            let mt = Vec3::new(2.0 * hx - px, target_pocket.y, table.ball.radius);
            let denom = mt.x - cb.pos.x;
            if denom.abs() < 1e-4 {
                return None;
            }
            let t = (hx - cb.pos.x) / denom;
            if !t.is_finite() || t <= 0.0 {
                return None;
            }
            let ry = (cb.pos.y + t * (mt.y - cb.pos.y)).clamp(-hy, hy);
            (mt, Vec3::new(hx, ry, table.ball.radius))
        }
        Wall::HeadX => {
            let px = target_pocket.x.max(-hx + 0.005);
            let mt = Vec3::new(-2.0 * hx - px, target_pocket.y, table.ball.radius);
            let denom = mt.x - cb.pos.x;
            if denom.abs() < 1e-4 {
                return None;
            }
            let t = (-hx - cb.pos.x) / denom;
            if !t.is_finite() || t <= 0.0 {
                return None;
            }
            let ry = (cb.pos.y + t * (mt.y - cb.pos.y)).clamp(-hy, hy);
            (mt, Vec3::new(-hx, ry, table.ball.radius))
        }
    };

    let dir = (mirror_target.xy() - cb.pos.xy()).try_normalized(1e-9)?;
    let geo_aim = dir.y.atan2(dir.x);
    let est_squirt = estimate_squirt_rad(offset_a, offset_b, &table, &cue);
    let search_center = wrap_angle(geo_aim - est_squirt);

    let eval_aim = |aim: f64| -> (f64, bool) {
        let shot = ShotInput {
            aim_rad: aim,
            elevation_rad: 0.0,
            offset_a,
            offset_b,
            cue_speed_mps,
        };
        let rec = simulate_shot(table, initial_balls, cue_ball_id, shot, cue, human);
        // Require the FIRST straight cushion hit by the cue ball to match the requested `wall`,
        // excluding angled pocket jaws and near-mouth grazes right at the TARGET pocket itself.
        let target_mouth_excl = table.corner_pocket_mouth + 2.0 * table.ball.radius;
        let first_rail = rec
            .events
            .iter()
            .find(|e| e.kind == EventKind::BallCushion && e.ball_a == cue_ball_id);
        let hit_requested = first_rail.is_some_and(|e| {
            !e.is_jaw
                && wall.matches_pos(e.pos, &table)
                && (e.pos.xy() - target_pocket.xy()).norm() > target_mouth_excl
        });
        if !hit_requested {
            return (10.0 + wrap_angle(aim - search_center).abs(), false);
        }
        let (miss, actual_pid) = min_dist_to_target(&rec, cue_ball_id, target_pocket);
        // Strict pocket check: never claim a ball stopping short of the pocket mouth was pocketed!
        let made = target_pid.is_some() && actual_pid == target_pid;
        (miss, made)
    };

    let span = 16.0_f64.to_radians();
    let grid_n = 25;
    let mut best_aim = search_center;
    let mut best_score = f64::INFINITY;
    let mut best_made = false;

    for k in 0..grid_n {
        let aim = search_center + span * (-1.0 + 2.0 * k as f64 / (grid_n - 1) as f64);
        let (s, d) = eval_aim(aim);
        if s < best_score {
            best_score = s;
            best_aim = aim;
            best_made = d;
        }
    }

    let mut lo = best_aim - 1.8_f64.to_radians();
    let mut hi = best_aim + 1.8_f64.to_radians();
    let phi = 0.5 * (5.0_f64.sqrt() - 1.0);
    for _ in 0..14 {
        let m1 = hi - phi * (hi - lo);
        let m2 = lo + phi * (hi - lo);
        let (s1, d1) = eval_aim(m1);
        let (s2, d2) = eval_aim(m2);
        if s1 < s2 {
            hi = m2;
            if s1 < best_score {
                best_score = s1;
                best_aim = m1;
                best_made = d1;
            }
        } else {
            lo = m1;
            if s2 < best_score {
                best_score = s2;
                best_aim = m2;
                best_made = d2;
            }
        }
    }

    Some(WallShotSolution {
        geometric_rail_point: rail_pt,
        geometric_aim_rad: geo_aim,
        physics_aim_rad: best_aim,
        adjustment_rad: wrap_angle(best_aim - geo_aim),
        miss_distance_m: best_score,
        pockets_ball: best_made,
    })
}

/// Solve the **Cue Ball Positioning Guide** — searches distinct styles (Follow, Stun, Draw, Roll)
/// for a fixed shot aim angle to park the cue ball closest to `target_xy`.
pub fn solve_cue_position(
    table: TableSpec,
    initial_balls: &[BallState],
    cue_ball_id: u8,
    aim_rad: f64,
    target_xy: Vec3,
    cue: CueSpec,
    human: HumanCoupling,
) -> Vec<PositionOption> {
    let styles: [(&'static str, f64); 4] = [
        ("Draw", -0.38),
        ("Stun", -0.10),
        ("Natural Roll", 0.15),
        ("Follow", 0.42),
    ];

    let mut out = Vec::with_capacity(styles.len());
    for (label, offset_b) in styles {
        let mut best_v = 1.2;
        let mut best_err = f64::INFINITY;
        let mut best_pos = Vec3::ZERO;

        for k in 0..16 {
            let v = 0.4 + 3.6 * (k as f64 / 15.0);
            let shot = ShotInput {
                aim_rad,
                elevation_rad: 0.0,
                offset_a: 0.0,
                offset_b,
                cue_speed_mps: v,
            };
            let rec = simulate_shot(table, initial_balls, cue_ball_id, shot, cue, human);
            if let Some(cb_end) = rec.final_balls.iter().find(|b| b.id == cue_ball_id) {
                if matches!(cb_end.regime, crate::types::MotionRegime::Pocketed | crate::types::MotionRegime::OffTable) {
                    continue;
                }
                let err = (cb_end.pos.xy() - target_xy.xy()).norm();
                if err < best_err {
                    best_err = err;
                    best_v = v;
                    best_pos = cb_end.pos;
                }
            }
        }

        let mut lo = (best_v - 0.30).max(0.25);
        let mut hi = (best_v + 0.30).min(4.8);
        let phi = 0.5 * (5.0_f64.sqrt() - 1.0);
        for _ in 0..10 {
            let m1 = hi - phi * (hi - lo);
            let m2 = lo + phi * (hi - lo);
            let eval_v = |v: f64| -> Option<(f64, Vec3)> {
                let rec = simulate_shot(
                    table,
                    initial_balls,
                    cue_ball_id,
                    ShotInput {
                        aim_rad,
                        elevation_rad: 0.0,
                        offset_a: 0.0,
                        offset_b,
                        cue_speed_mps: v,
                    },
                    cue,
                    human,
                );
                let cb_end = rec.final_balls.iter().find(|b| b.id == cue_ball_id)?;
                if matches!(cb_end.regime, crate::types::MotionRegime::Pocketed | crate::types::MotionRegime::OffTable) {
                    return None;
                }
                Some(((cb_end.pos.xy() - target_xy.xy()).norm(), cb_end.pos))
            };
            let r1 = eval_v(m1);
            let r2 = eval_v(m2);
            let s1 = r1.map_or(f64::INFINITY, |(e, _)| e);
            let s2 = r2.map_or(f64::INFINITY, |(e, _)| e);
            if s1 < s2 {
                hi = m2;
                if let Some((e1, p1)) = r1 {
                    if e1 < best_err {
                        best_err = e1;
                        best_v = m1;
                        best_pos = p1;
                    }
                }
            } else {
                lo = m1;
                if let Some((e2, p2)) = r2 {
                    if e2 < best_err {
                        best_err = e2;
                        best_v = m2;
                        best_pos = p2;
                    }
                }
            }
        }

        let reachable = best_err.is_finite() && best_err <= 0.08;
        out.push(PositionOption {
            style: label,
            aim_rad,
            offset_a: 0.0,
            offset_b,
            cue_speed_mps: best_v,
            error_m: if best_err.is_finite() { best_err } else { 9.99 },
            final_pos: best_pos,
            reachable,
        });
    }

    out.sort_by(|a, b| {
        b.reachable
            .cmp(&a.reachable)
            .then_with(|| a.error_m.partial_cmp(&b.error_m).unwrap_or(core::cmp::Ordering::Equal))
    });
    out
}
