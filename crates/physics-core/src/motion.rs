//! Exact closed-form analytical ball motion between collision events.

use crate::types::{BallSpec, BallState, ClothSpec, MotionRegime, GRAVITY};
use crate::vec3::Vec3;

const SLIP_EPS: f64 = 1e-6;
const VEL_EPS: f64 = 1e-6;
const SPIN_EPS: f64 = 1e-5;
const Z_EPS: f64 = 1e-7;

/// Classify the exact analytical motion regime of a ball.
pub fn classify_regime(ball: &BallState, spec: &BallSpec) -> MotionRegime {
    if ball.regime == MotionRegime::OffTable {
        return MotionRegime::OffTable;
    }
    if ball.pocket_id.is_some() {
        return MotionRegime::Pocketed;
    }
    if ball.pos.z > spec.radius + Z_EPS || ball.vel.z > VEL_EPS {
        return MotionRegime::Airborne;
    }
    let v_xy = ball.vel.norm_xy();
    let u = ball.cloth_slip_velocity(spec.radius).norm_xy();
    let wz = ball.omega.z.abs();

    if v_xy <= VEL_EPS && u <= SLIP_EPS {
        if wz <= SPIN_EPS {
            MotionRegime::Stationary
        } else {
            MotionRegime::SpinningInPlace
        }
    } else if u > SLIP_EPS {
        MotionRegime::Sliding
    } else {
        MotionRegime::Rolling
    }
}

/// Decay vertical-axis spin `omega.z` analytically over `dt` (independent of rolling).
#[inline]
fn decay_spin_z(omega_z: f64, dt: f64, spec: &BallSpec, cloth: &ClothSpec) -> f64 {
    if omega_z.abs() <= SPIN_EPS || dt <= 0.0 {
        return if omega_z.abs() <= SPIN_EPS { 0.0 } else { omega_z };
    }
    let alpha_z = 2.5 * cloth.mu_spin * GRAVITY / spec.radius;
    let dw = alpha_z * dt;
    if dw >= omega_z.abs() {
        0.0
    } else {
        omega_z - omega_z.signum() * dw
    }
}

/// Time (s) until a ball transitions out of its current regime (or `None` if stationary/pocketed).
pub fn time_to_regime_change(ball: &BallState, spec: &BallSpec, cloth: &ClothSpec) -> Option<f64> {
    match ball.regime {
        MotionRegime::Pocketed | MotionRegime::OffTable | MotionRegime::Stationary => None,
        MotionRegime::Airborne => {
            // Solve z0 + vz0*t - 0.5*g*t^2 = R for smallest positive root.
            let dz = (ball.pos.z - spec.radius).max(0.0);
            let vz = ball.vel.z;
            let disc = vz * vz + 2.0 * GRAVITY * dz;
            let t = (vz + disc.sqrt()) / GRAVITY;
            Some(t.max(0.0))
        }
        MotionRegime::SpinningInPlace => {
            let alpha_z = 2.5 * cloth.mu_spin * GRAVITY / spec.radius;
            let wz = ball.omega.z.abs();
            if wz <= SPIN_EPS {
                Some(0.0)
            } else {
                Some(wz / alpha_z)
            }
        }
        MotionRegime::Sliding => {
            let u = ball.cloth_slip_velocity(spec.radius).norm_xy();
            let du_dt = 3.5 * cloth.mu_sliding * GRAVITY;
            if u <= SLIP_EPS {
                Some(0.0)
            } else {
                Some(u / du_dt)
            }
        }
        MotionRegime::Rolling => {
            let v_xy = ball.vel.norm_xy();
            let a_r = cloth.mu_rolling * GRAVITY;
            let t_lin = if v_xy <= VEL_EPS { 0.0 } else { v_xy / a_r };
            let wz = ball.omega.z.abs();
            let alpha_z = 2.5 * cloth.mu_spin * GRAVITY / spec.radius;
            let t_spin = if wz <= SPIN_EPS { f64::INFINITY } else { wz / alpha_z };
            Some(t_lin.min(t_spin))
        }
    }
}

/// Advance a single ball analytically by `dt` seconds **within** its current regime.
/// If `dt` exceeds the regime's duration, it transitions cleanly and continues advancing.
pub fn advance_ball(mut ball: BallState, mut dt: f64, spec: &BallSpec, cloth: &ClothSpec) -> BallState {
    if matches!(ball.regime, MotionRegime::Pocketed | MotionRegime::OffTable) || dt <= 0.0 {
        return ball;
    }

    // Handle at most a handful of regime transitions (Airborne -> Sliding -> Rolling -> Spinning -> Stationary).
    for _ in 0..5 {
        if dt <= 1e-14 {
            break;
        }
        ball.regime = classify_regime(&ball, spec);
        match ball.regime {
            MotionRegime::Pocketed | MotionRegime::OffTable | MotionRegime::Stationary => {
                ball.vel = Vec3::ZERO;
                ball.omega = Vec3::ZERO;
                break;
            }
            MotionRegime::Airborne => {
                let t_land = time_to_regime_change(&ball, spec, cloth).unwrap_or(dt);
                let step = dt.min(t_land);
                ball.pos += ball.vel * step + Vec3::new(0.0, 0.0, -0.5 * GRAVITY * step * step);
                ball.vel.z -= GRAVITY * step;
                if step >= t_land - 1e-12 {
                    ball.pos.z = spec.radius;
                    // Caller resolves slate bounce impulse when landing via solver;
                    // here just clamp cleanly if sampling past landing without bounce.
                }
                break;
            }
            MotionRegime::SpinningInPlace => {
                let t_stop = time_to_regime_change(&ball, spec, cloth).unwrap_or(dt);
                let step = dt.min(t_stop);
                ball.vel = Vec3::ZERO;
                ball.omega.x = 0.0;
                ball.omega.y = 0.0;
                ball.omega.z = decay_spin_z(ball.omega.z, step, spec, cloth);
                if ball.omega.z.abs() <= SPIN_EPS {
                    ball.omega.z = 0.0;
                    ball.regime = MotionRegime::Stationary;
                }
                dt -= step;
            }
            MotionRegime::Sliding => {
                let t_roll = time_to_regime_change(&ball, spec, cloth).unwrap_or(dt);
                let step = dt.min(t_roll);
                let u = ball.cloth_slip_velocity(spec.radius);
                let u_hat = u.normalized();
                let a = -cloth.mu_sliding * GRAVITY;
                let accel = u_hat * a;

                // Linear motion (exact parabolic arc).
                ball.pos.x += ball.vel.x * step + 0.5 * accel.x * step * step;
                ball.pos.y += ball.vel.y * step + 0.5 * accel.y * step * step;
                ball.pos.z = spec.radius;
                ball.vel.x += accel.x * step;
                ball.vel.y += accel.y * step;
                ball.vel.z = 0.0;

                // Angular acceleration: domega/dt = (5 * mu_s * g / (2 * R)) * (-u_hat_y, +u_hat_x, 0)
                let alpha_mag = 2.5 * cloth.mu_sliding * GRAVITY / spec.radius;
                ball.omega.x += alpha_mag * (-u_hat.y) * step;
                ball.omega.y += alpha_mag * u_hat.x * step;
                ball.omega.z = decay_spin_z(ball.omega.z, step, spec, cloth);

                if step >= t_roll - 1e-12 {
                    // Enforce exact pure-rolling condition at transition to eliminate tiny rounding error.
                    let wx = -ball.vel.y / spec.radius;
                    let wy = ball.vel.x / spec.radius;
                    ball.omega.x = wx;
                    ball.omega.y = wy;
                    ball.regime = classify_regime(&ball, spec);
                }
                dt -= step;
            }
            MotionRegime::Rolling => {
                let t_change = time_to_regime_change(&ball, spec, cloth).unwrap_or(dt);
                let step = dt.min(t_change);
                let v_xy = ball.vel.xy();
                let v_norm = v_xy.norm_xy();
                let a_r = cloth.mu_rolling * GRAVITY;
                if v_norm > VEL_EPS {
                    let v_hat = v_xy / v_norm;
                    let decel = a_r * step;
                    if decel >= v_norm {
                        let t_lin = v_norm / a_r;
                        ball.pos.x += ball.vel.x * t_lin - 0.5 * v_hat.x * a_r * t_lin * t_lin;
                        ball.pos.y += ball.vel.y * t_lin - 0.5 * v_hat.y * a_r * t_lin * t_lin;
                        ball.vel = Vec3::ZERO;
                        ball.omega.x = 0.0;
                        ball.omega.y = 0.0;
                    } else {
                        ball.pos.x += ball.vel.x * step - 0.5 * v_hat.x * a_r * step * step;
                        ball.pos.y += ball.vel.y * step - 0.5 * v_hat.y * a_r * step * step;
                        ball.vel.x -= v_hat.x * decel;
                        ball.vel.y -= v_hat.y * decel;
                        ball.omega.x = -ball.vel.y / spec.radius;
                        ball.omega.y = ball.vel.x / spec.radius;
                    }
                } else {
                    ball.vel = Vec3::ZERO;
                    ball.omega.x = 0.0;
                    ball.omega.y = 0.0;
                }
                ball.pos.z = spec.radius;
                ball.vel.z = 0.0;
                ball.omega.z = decay_spin_z(ball.omega.z, step, spec, cloth);
                ball.regime = classify_regime(&ball, spec);
                dt -= step;
            }
        }
    }

    ball
}
