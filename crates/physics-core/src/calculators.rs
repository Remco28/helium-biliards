//! Inverse solvers powering the three interactive calculators:
//! 1. Shot Calculator (CB → OB → Pocket): geometric ghost-ball baseline + physics-adjusted aim
//! 2. Wall Shot Calculator (CB → Rail → Pocket): mirror reflection + Mathavan cushion-adjusted aim
//! 3. Cue Ball Positioning Guide: multi-route search (follow / stun / draw / firm) to target `(x, y)`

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

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ShotSolution {
    /// Exact geometric ghost-ball position (m).
    pub ghost_ball: Vec3,
    /// Pure geometric aim angle (rad).
    pub geometric_aim_rad: f64,
    /// Cut angle between cue line and object-ball pocket line (rad).
    pub cut_angle_rad: f64,
    /// Real physics-adjusted aim angle compensating for throw, squirt, & swerve (rad).
    pub physics_aim_rad: f64,
    /// Adjustment difference `physics_aim - geometric_aim` (rad).
    pub adjustment_rad: f64,
    /// Squirt angle produced by the strike (rad).
    pub squirt_rad: f64,
    /// Closest distance (m) of the object ball to the target pocket center.
    pub miss_distance_m: f64,
    /// True if the physics-adjusted shot cleanly pockets the object ball.
    pub pockets_ball: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WallShotSolution {
    /// Ideal mirror-reflection hit point along the ball-center rail line (m).
    pub geometric_rail_point: Vec3,
    /// Pure geometric aim angle (rad).
    pub geometric_aim_rad: f64,
    /// Real physics-adjusted aim angle compensating for cushion compression, English & squirt (rad).
    pub physics_aim_rad: f64,
    /// Adjustment difference `physics_aim - geometric_aim` (rad).
    pub adjustment_rad: f64,
    /// Closest distance (m) of the cue ball to the target pocket center after hitting the wall.
    pub miss_distance_m: f64,
    /// True if the physics-adjusted bank/kick cleanly drops into the pocket.
    pub pockets_ball: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PositionOption {
    /// Human-readable style label (e.g., "Stun", "Follow", "Draw", "Soft Roll").
    pub style: &'static str,
    pub aim_rad: f64,
    pub offset_a: f64,
    pub offset_b: f64,
    pub cue_speed_mps: f64,
    /// Resting cue-ball distance (m) from requested target `(x, y)`.
    pub error_m: f64,
    pub final_pos: Vec3,
}

/// Normalize an angle into `[-π, π]`.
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

/// Measure closest pass of `ball_id` to `target_xy` across recorded simulation segments.
fn min_dist_to_target(
    record: &crate::types::ShotRecord,
    ball_id: u8,
    target: Vec3,
) -> (f64, bool) {
    let mut best = f64::INFINITY;
    let pocketed = record
        .final_balls
        .iter()
        .find(|b| b.id == ball_id)
        .is_some_and(|b| b.pocket_id.is_some());

    // Sample segment endpoints + fine interior points.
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
    (best, pocketed)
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
    let cb = initial_balls.iter().find(|b| b.id == cue_ball_id)?;
    let ob = initial_balls.iter().find(|b| b.id == object_ball_id)?;

    let to_pocket = (target_pocket.xy() - ob.pos.xy()).try_normalized(1e-9)?;
    let ghost = ob.pos - to_pocket * (2.0 * table.ball.radius);
    let to_ghost = (ghost.xy() - cb.pos.xy()).try_normalized(1e-9)?;

    let geo_aim = to_ghost.y.atan2(to_ghost.x);
    let cut_cos = to_ghost.dot(to_pocket).clamp(-1.0, 1.0);
    let cut_angle = cut_cos.acos();

    // Evaluate miss distance for a candidate aim angle.
    let eval_aim = |aim: f64| -> (f64, bool, f64) {
        let shot = ShotInput {
            aim_rad: aim,
            elevation_rad: 0.0,
            offset_a,
            offset_b,
            cue_speed_mps,
        };
        let rec = simulate_shot(table, initial_balls, cue_ball_id, shot, cue, human);
        // Penalize shots that never even hit the object ball!
        let hit_ob = rec.events.iter().any(|e| {
            e.kind == EventKind::BallBall
                && ((e.ball_a == cue_ball_id && e.ball_b == Some(object_ball_id))
                    || (e.ball_a == object_ball_id && e.ball_b == Some(cue_ball_id)))
        });
        if !hit_ob {
            return (10.0 + (aim - geo_aim).abs(), false, rec.impact.squirt_angle_rad);
        }
        let (miss, dropped) = min_dist_to_target(&rec, object_ball_id, target_pocket);
        (miss, dropped, rec.impact.squirt_angle_rad)
    };

    // Coarse grid search ±8° around geometric ideal (covers squirt + throw + swerve).
    let span = 8.0_f64.to_radians();
    let grid_n = 17;
    let mut best_aim = geo_aim;
    let mut best_score = f64::INFINITY;
    let mut best_dropped = false;
    let mut best_squirt = 0.0;

    for k in 0..grid_n {
        let aim = geo_aim + span * (-1.0 + 2.0 * k as f64 / (grid_n - 1) as f64);
        let (score, dropped, sq) = eval_aim(aim);
        if score < best_score {
            best_score = score;
            best_aim = aim;
            best_dropped = dropped;
            best_squirt = sq;
        }
    }

    // Golden-section local refinement inside ±1.2° around best coarse hit.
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
                best_dropped = d1;
                best_squirt = q1;
            }
        } else {
            lo = m1;
            if s2 < best_score {
                best_score = s2;
                best_aim = m2;
                best_dropped = d2;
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
        pockets_ball: best_dropped || best_score <= table.corner_drop_radius,
    })
}

/// Solve the **Wall Shot Calculator** (CB → chosen rail → target pocket).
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

    // Reflect target pocket across the virtual ball-center cushion contact plane (NOT rail wood!).
    let (mirror_target, rail_pt) = match wall {
        Wall::TopY => {
            let mt = Vec3::new(target_pocket.x, 2.0 * hy - target_pocket.y, table.ball.radius);
            let t = (hy - cb.pos.y) / (mt.y - cb.pos.y);
            let rx = cb.pos.x + t * (mt.x - cb.pos.x);
            (mt, Vec3::new(rx, hy, table.ball.radius))
        }
        Wall::BottomY => {
            let mt = Vec3::new(target_pocket.x, -2.0 * hy - target_pocket.y, table.ball.radius);
            let t = (-hy - cb.pos.y) / (mt.y - cb.pos.y);
            let rx = cb.pos.x + t * (mt.x - cb.pos.x);
            (mt, Vec3::new(rx, -hy, table.ball.radius))
        }
        Wall::FootX => {
            let mt = Vec3::new(2.0 * hx - target_pocket.x, target_pocket.y, table.ball.radius);
            let t = (hx - cb.pos.x) / (mt.x - cb.pos.x);
            let ry = cb.pos.y + t * (mt.y - cb.pos.y);
            (mt, Vec3::new(hx, ry, table.ball.radius))
        }
        Wall::HeadX => {
            let mt = Vec3::new(-2.0 * hx - target_pocket.x, target_pocket.y, table.ball.radius);
            let t = (-hx - cb.pos.x) / (mt.x - cb.pos.x);
            let ry = cb.pos.y + t * (mt.y - cb.pos.y);
            (mt, Vec3::new(-hx, ry, table.ball.radius))
        }
    };

    let dir = (mirror_target.xy() - cb.pos.xy()).try_normalized(1e-9)?;
    let geo_aim = dir.y.atan2(dir.x);

    let eval_aim = |aim: f64| -> (f64, bool) {
        let shot = ShotInput {
            aim_rad: aim,
            elevation_rad: 0.0,
            offset_a,
            offset_b,
            cue_speed_mps,
        };
        let rec = simulate_shot(table, initial_balls, cue_ball_id, shot, cue, human);
        let hit_rail = rec.events.iter().any(|e| e.kind == EventKind::BallCushion && e.ball_a == cue_ball_id);
        if !hit_rail {
            return (10.0 + (aim - geo_aim).abs(), false);
        }
        min_dist_to_target(&rec, cue_ball_id, target_pocket)
    };

    // Wider search (±14°) because English + cushion compression dramatically shift rail rebounds!
    let span = 14.0_f64.to_radians();
    let grid_n = 21;
    let mut best_aim = geo_aim;
    let mut best_score = f64::INFINITY;
    let mut best_dropped = false;

    for k in 0..grid_n {
        let aim = geo_aim + span * (-1.0 + 2.0 * k as f64 / (grid_n - 1) as f64);
        let (s, d) = eval_aim(aim);
        if s < best_score {
            best_score = s;
            best_aim = aim;
            best_dropped = d;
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
                best_dropped = d1;
            }
        } else {
            lo = m1;
            if s2 < best_score {
                best_score = s2;
                best_aim = m2;
                best_dropped = d2;
            }
        }
    }

    Some(WallShotSolution {
        geometric_rail_point: rail_pt,
        geometric_aim_rad: geo_aim,
        physics_aim_rad: best_aim,
        adjustment_rad: wrap_angle(best_aim - geo_aim),
        miss_distance_m: best_score,
        pockets_ball: best_dropped || best_score <= table.corner_drop_radius,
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

        // Coarse speed sweep inside safe play range.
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
                if cb_end.pocket_id.is_some() {
                    continue; // Never recommend scratching!
                }
                let err = (cb_end.pos.xy() - target_xy.xy()).norm();
                if err < best_err {
                    best_err = err;
                    best_v = v;
                    best_pos = cb_end.pos;
                }
            }
        }

        // Local golden-section refinement around best cue speed.
        let mut lo = (best_v - 0.30).max(0.25);
        let mut hi = (best_v + 0.30).min(4.8);
        let phi = 0.5 * (5.0_f64.sqrt() - 1.0);
        for _ in 0..10 {
            let m1 = hi - phi * (hi - lo);
            let m2 = lo + phi * (hi - lo);
            let eval_v = |v: f64| -> (f64, Vec3) {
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
                if let Some(cb_end) = rec.final_balls.iter().find(|b| b.id == cue_ball_id) {
                    if cb_end.pocket_id.is_none() {
                        return ((cb_end.pos.xy() - target_xy.xy()).norm(), cb_end.pos);
                    }
                }
                (10.0, Vec3::ZERO)
            };
            let (e1, p1) = eval_v(m1);
            let (e2, p2) = eval_v(m2);
            if e1 < e2 {
                hi = m2;
                if e1 < best_err {
                    best_err = e1;
                    best_v = m1;
                    best_pos = p1;
                }
            } else {
                lo = m1;
                if e2 < best_err {
                    best_err = e2;
                    best_v = m2;
                    best_pos = p2;
                }
            }
        }

        out.push(PositionOption {
            style: label,
            aim_rad,
            offset_a: 0.0,
            offset_b,
            cue_speed_mps: best_v,
            error_m: best_err,
            final_pos: best_pos,
        });
    }

    out.sort_by(|a, b| a.error_m.partial_cmp(&b.error_m).unwrap_or(core::cmp::Ordering::Equal));
    out
}
