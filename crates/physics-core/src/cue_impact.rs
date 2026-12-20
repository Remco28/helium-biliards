//! Layer 1: 3D cue-to-ball impact physics (elevation, curved tip contact,
//! chalk friction cone & miscue, end-mass squirt, and slate bounce for jumps/hops).

use crate::collisions::resolve_ball_slate;
use crate::motion::classify_regime;
use crate::types::{BallSpec, BallState, CueSpec, HumanCoupling, ImpactReport, ShotInput};
use crate::vec3::Vec3;

/// Compute the full 3D cue-to-ball impact and mutate `cue_ball` in place.
/// Returns a detailed `ImpactReport` for telemetry, overlays, and validation tests.
pub fn apply_cue_impact(
    cue_ball: &mut BallState,
    shot: &ShotInput,
    ball_spec: &BallSpec,
    cue_spec: &CueSpec,
    human: &HumanCoupling,
) -> ImpactReport {
    let r = ball_spec.radius;
    let m = ball_spec.mass;
    let inertia = ball_spec.inertia();

    // Right-handed cue basis:
    //  d_cue: cue forward travel direction (tilted downward when elevation > 0)
    //  r_cue: player's right (horizontal)
    //  u_cue: perpendicular up in the cue's cross-sectional plane
    let (sin_p, cos_p) = shot.aim_rad.sin_cos();
    let (sin_t, cos_t) = shot.elevation_rad.clamp(0.0, 1.48).sin_cos();
    let f_xy = Vec3::new(cos_p, sin_p, 0.0);
    let r_cue = Vec3::new(sin_p, -cos_p, 0.0);
    let d_cue = f_xy * cos_t - Vec3::Z * sin_t;
    let u_cue = r_cue.cross(d_cue).normalized();

    // Clamp tip offset inside unit disk (never allow impossible hits outside sphere).
    let mut a = shot.offset_a;
    let mut b = shot.offset_b;
    let rho_sq = a * a + b * b;
    if rho_sq >= 0.995 {
        let s = (0.995 / rho_sq).sqrt();
        a *= s;
        b *= s;
    }
    let c = (1.0 - (a * a + b * b)).max(1e-6).sqrt();

    // Exact 3D contact point relative to ball center & outward surface normal.
    let contact_offset = (r_cue * a + u_cue * b - d_cue * c) * r;
    let contact_normal = contact_offset / r;
    let inward_normal = -contact_normal;

    // Angle between cue axis and inward surface normal: cos(alpha) = d_cue . (-n) = c.
    let cos_alpha = d_cue.dot(inward_normal).clamp(1e-6, 1.0);
    let strike_normal_angle_rad = cos_alpha.acos();
    let tan_alpha = strike_normal_angle_rad.tan();

    // Miscue friction cone check (tip curvature gently modulates effective contact compliance).
    let tip_curve_bonus = (cue_spec.tip_radius / cue_spec.tip_curvature).min(0.45) * 0.04;
    let mu_static_eff = cue_spec.chalk_mu_static + tip_curve_bonus;
    let miscue_ratio = tan_alpha / mu_static_eff.max(1e-6);
    let miscued = miscue_ratio > 1.0;

    // Effective cue mass including documented human grip coupling factor.
    let m_cue_eff = cue_spec.mass * human.effective_mass_factor();
    let e_tip = cue_spec.tip_restitution;
    let v_cue = shot.cue_speed_mps.max(0.0);
    let cue_ke_in = 0.5 * m_cue_eff * v_cue * v_cue;

    // Decompose cue strike direction into normal (`inward_normal`) and tangential components.
    let t_dir = (d_cue - inward_normal * cos_alpha).try_normalized(1e-12).unwrap_or(Vec3::ZERO);

    // Effective normal inverse mass for rigid cue vs. solid sphere with offset.
    // Along inward normal, line of action passes through ball center (zero lever arm).
    let j_n_full = (1.0 + e_tip) * (v_cue * cos_alpha) / (1.0 / m + 1.0 / m_cue_eff);
    let lever_perp_sq = r * r * strike_normal_angle_rad.sin() * strike_normal_angle_rad.sin();

    // Grip-locked (no-slip) vs. slipping miscue impulse:
    // - No-slip (Alciatore TP A.4/A.5/A.12 & Shepard): linear impulse acts along the cue
    //   axis `d_cue` with rotational effective mass term `(R^2 sin^2(alpha)) / I`, then
    //   the small end-mass squirt rotation `psi` is applied.
    // - Miscue: tip loses static grip and slips, transferring drastically reduced normal
    //   impulse plus kinetic friction `mu_k * J_n` along the tangent.
    let (j_n, j_t, impulse) = if !miscued {
        let j_cue = (1.0 + e_tip) * v_cue / (1.0 / m + 1.0 / m_cue_eff + lever_perp_sq / inertia);
        let imp = d_cue * j_cue;
        (j_cue * cos_alpha, j_cue * strike_normal_angle_rad.sin(), imp)
    } else {
        let slip_penalty = (1.0 / (miscue_ratio * miscue_ratio)).clamp(0.12, 0.45);
        let j_n_slip = j_n_full * slip_penalty;
        let j_t_slip = cue_spec.chalk_mu_kinetic * j_n_slip;
        let imp = inward_normal * j_n_slip + t_dir * j_t_slip;
        (j_n_slip, j_t_slip, imp)
    };

    // Immediate ball linear velocity & 3-axis angular velocity from cue impulse.
    let mut vel = impulse / m;
    let omega = contact_offset.cross(impulse) / inertia;

    // Horizontal squirt / cue-ball deflection from cue front-end mass (`m_e`).
    // Physical end-mass scaling (Shepard / Alciatore / Cross):
    //   tan(psi) = - (2.5 * a * c) / (1 + m/m_e + 2.5 * (1 - a^2))
    // Right English (a > 0) produces negative r_cue deflection (pushes CB slightly LEFT/+y).
    let m_e = cue_spec.end_mass.max(1e-6);
    let denom = 1.0 + (m / m_e) + 2.5 * (1.0 - a * a);
    let squirt_angle_rad = if miscued {
        // Miscue glances away strongly off the surface normal.
        (-(2.5 * a * c) / denom).atan() * 1.8
    } else {
        (-(2.5 * a * c) / denom).atan()
    };

    if squirt_angle_rad.abs() > 1e-12 {
        // Rotate horizontal velocity component by `squirt_angle_rad` around +Z.
        // Positive `squirt_angle_rad` turns toward +y (left); negative turns toward -y (right).
        // Because `a > 0` gives negative `squirt_angle_rad`, flip sign so right English deflects LEFT (+y).
        let rot = -squirt_angle_rad;
        let (sr, cr) = rot.sin_cos();
        let vx = vel.x * cr - vel.y * sr;
        let vy = vel.x * sr + vel.y * cr;
        vel.x = vx;
        vel.y = vy;
    }

    let raw_ball_vel = vel;
    let raw_ball_omega = omega;

    // Keep squirt angle sign intuitive: positive = deflected left (+y local), negative = deflected right.
    let _ = (j_n, j_t);

    let tip_energy_after = 0.5 * m * vel.norm_sq() + 0.5 * inertia * omega.norm_sq();
    let tip_energy_loss_j = (cue_ke_in - tip_energy_after).max(0.0);

    cue_ball.vel = vel;
    cue_ball.omega = omega;

    // Elevated strikes drive a downward component into the slate -> immediate oblique slate impact.
    let mut slate_energy_loss_j = 0.0;
    const H_MIN_JUMP_M: f64 = 0.008;
    const G: f64 = 9.80665;
    let mut jumped = false;
    if cue_ball.vel.z < -1e-6 {
        slate_energy_loss_j = resolve_ball_slate(cue_ball, ball_spec);
        if cue_ball.vel.z > (2.0 * G * H_MIN_JUMP_M).sqrt() {
            jumped = true;
        }
    } else if cue_ball.vel.z > 0.0 {
        // Low-draw miscue can impart a small upward component; record vertical KE loss if clamped.
        let lost_vz_ke = 0.5 * m * cue_ball.vel.z * cue_ball.vel.z;
        slate_energy_loss_j += lost_vz_ke;
        cue_ball.vel.z = 0.0;
    } else {
        cue_ball.vel.z = 0.0;
    }

    cue_ball.regime = classify_regime(cue_ball, ball_spec);

    let launch_deflection_rad = {
        let vxy = raw_ball_vel.xy();
        if vxy.norm() > 1e-9 {
            (f_xy.x * vxy.y - f_xy.y * vxy.x).atan2(f_xy.x * vxy.x + f_xy.y * vxy.y)
        } else {
            0.0
        }
    };

    ImpactReport {
        contact_offset,
        contact_normal,
        strike_normal_angle_rad,
        miscue_ratio,
        miscued,
        squirt_angle_rad: -squirt_angle_rad,
        launch_deflection_rad,
        jumped,
        cue_energy_in_j: cue_ke_in,
        raw_ball_vel,
        raw_ball_omega,
        tip_energy_loss_j,
        slate_energy_loss_j,
    }
}
