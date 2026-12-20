//! 3D collision models: ball–ball (throw & gear effect), Mathavan-class
//! 3D cushion-nose compression, ball–slate bounce, and pocket capture.

use crate::motion::classify_regime;
use crate::types::{BallSpec, BallState, CushionSpec, TableSpec};
use crate::vec3::Vec3;

/// Resolve a 3D ball–ball collision with restitution and velocity-dependent
/// tangential Coulomb friction (producing cut-induced throw, spin-induced throw,
/// and zero-throw gearing English). Returns dissipated energy (J).
pub fn resolve_ball_ball(a: &mut BallState, b: &mut BallState, spec: &BallSpec) -> f64 {
    let e_before = a.total_energy(spec) + b.total_energy(spec);

    let delta = b.pos - a.pos;
    let dist = delta.norm();
    if dist <= 1e-12 {
        return 0.0;
    }
    let n = delta / dist; // Unit normal pointing from A to B.
    let ra = n * spec.radius;
    let rb = -n * spec.radius;

    // Velocity of contact point on B relative to contact point on A.
    let va_c = a.vel + a.omega.cross(ra);
    let vb_c = b.vel + b.omega.cross(rb);
    let v_rel = vb_c - va_c;

    let vn = v_rel.dot(n);
    if vn >= 0.0 {
        return 0.0; // Separating already.
    }

    let inv_m = 1.0 / spec.mass;
    let inv_i = 1.0 / spec.inertia();

    // Normal impulse (identical for equal-mass spheres: J_n = -(1+e) vn / (2/m)).
    let jn = -(1.0 + spec.restitution_bb) * vn / (2.0 * inv_m);
    let impulse_n = n * jn;

    // Tangential relative slip velocity at the contact patch.
    let v_t = v_rel - n * vn;
    let vt_mag = v_t.norm();

    let mut impulse_t = Vec3::ZERO;
    if vt_mag > 1e-12 {
        let t_hat = v_t / vt_mag;
        // Effective tangential inverse mass for two equal solid spheres:
        // 1/m + 1/m + (r^2 / I) + (r^2 / I) = (2/m) + 2*(5/(2m)) = 7/m.
        let k_t = 2.0 * inv_m + 2.0 * (spec.radius * spec.radius) * inv_i;
        let jt_stick = vt_mag / k_t;
        let mu = spec.ball_ball_mu(vt_mag);
        let jt_max = mu * jn;
        let jt = jt_stick.min(jt_max);
        // Tangential impulse on B opposes v_rel = v_B - v_A.
        impulse_t = -t_hat * jt;
    }

    let total_j = impulse_n + impulse_t;
    a.vel -= total_j * inv_m;
    b.vel += total_j * inv_m;

    // Torques from tangential impulse only (normal passes through centers).
    a.omega -= ra.cross(impulse_t) * inv_i;
    b.omega += rb.cross(impulse_t) * inv_i;

    // Separate tiny numerical overlap symmetrically along normal.
    let overlap = (2.0 * spec.radius - dist).max(0.0);
    if overlap > 0.0 {
        let push = n * (0.5 * overlap + 1e-10);
        a.pos -= push;
        b.pos += push;
    }

    a.regime = classify_regime(a, spec);
    b.regime = classify_regime(b, spec);

    let e_after = a.total_energy(spec) + b.total_energy(spec);
    (e_before - e_after).max(0.0)
}

/// Resolve an oblique impact between an airborne/elevated ball and the slate bed.
/// Returns dissipated energy (J).
pub fn resolve_ball_slate(ball: &mut BallState, spec: &BallSpec) -> f64 {
    if ball.vel.z >= 0.0 {
        return 0.0;
    }
    let e_before = ball.total_energy(spec);

    let vn = ball.vel.z; // Negative (downward).
    let inv_m = 1.0 / spec.mass;
    let inv_i = 1.0 / spec.inertia();
    let r = Vec3::new(0.0, 0.0, -spec.radius);

    // Restitution impulse upward (+z).
    let e = spec.restitution_slate;
    let jn = -(1.0 + e) * vn * spec.mass;
    ball.vel.z += jn * inv_m;

    // Tangential friction against slate cloth during bounce.
    let u = ball.cloth_slip_velocity(spec.radius);
    let u_mag = u.norm_xy();
    if u_mag > 1e-10 {
        let u_hat = u / u_mag;
        // Effective tangential inverse mass at bottom of sphere: 1/m + R^2/I = 7/(2m).
        let k_t = inv_m + (spec.radius * spec.radius) * inv_i;
        let jt_stick = u_mag / k_t;
        let jt_max = spec.friction_slate * jn;
        let jt = jt_stick.min(jt_max);
        let impulse_t = -u_hat * jt;
        ball.vel += impulse_t * inv_m;
        ball.omega += r.cross(impulse_t) * inv_i;
    }

    // Clamp tiny residual micro-bounces cleanly onto the slate.
    ball.pos.z = spec.radius;
    if ball.vel.z < 0.04 {
        ball.vel.z = 0.0;
    }
    ball.regime = classify_regime(ball, spec);

    let e_after = ball.total_energy(spec);
    (e_before - e_after).max(0.0)
}

/// Mathavan-class 3D cushion-nose collision model (differential impulse sub-stepping).
///
/// `normal` is a horizontal unit vector pointing **into** the playing surface from the rail.
/// Accounts for:
/// - Elevated cushion nose contact (`h_c ≈ 0.635 * 2R`) creating downward slate coupling & spin changes
/// - Stick vs. slip tangential friction along the rubber rail (running vs. check English & spin reversal)
/// - Speed-dependent effective restitution `e_c(v_n)` (harder banks compress deeper & rebound shorter)
///
/// Returns dissipated energy (J).
pub fn resolve_ball_cushion(
    ball: &mut BallState,
    normal: Vec3,
    spec: &BallSpec,
    cushion: &CushionSpec,
) -> f64 {
    let n = normal.xy().normalized();
    let v_in_n = ball.vel.dot(n);
    if v_in_n >= 0.0 {
        return 0.0; // Moving away from cushion.
    }

    let e_before = ball.total_energy(spec);
    let m = spec.mass;
    let inv_m = 1.0 / m;
    let inv_i = 1.0 / spec.inertia();
    let radius = spec.radius;

    // Horizontal tangent along the rail (right-handed with Z up).
    let t = Vec3::Z.cross(n).normalized();

    // Cushion contact point relative to ball center (elevated above center by `h_c - R`).
    let dz = cushion.nose_height - radius;
    let r_c = -n * radius + Vec3::new(0.0, 0.0, dz);

    // Total normal impulse computed from speed-dependent restitution.
    let e_c = cushion.effective_restitution(v_in_n);
    let jn_total = -(1.0 + e_c) * v_in_n * m;
    let steps = cushion.substeps.max(8);
    let djn = jn_total / (steps as f64);

    let mu_c = cushion.friction;
    // Slight vertical/cloth friction during rubber compression phase.
    let mu_bed = spec.friction_slate;

    for _ in 0..steps {
        // Velocity of the rubber contact patch on the ball surface.
        let v_c = ball.vel + ball.omega.cross(r_c);
        let vt_rail = v_c.dot(t);
        let vt_vert = v_c.z;
        let vt_mag = (vt_rail * vt_rail + vt_vert * vt_vert).sqrt();

        // Normal impulse pushes ball away from rail into the table (`+n`).
        ball.vel += n * (djn * inv_m);
        // Torque from normal impulse at elevated nose (produces downward/backspin tilt!).
        let tau_n = r_c.cross(n * djn);
        ball.omega += tau_n * inv_i;

        // Tangential friction impulse along rail + vertical cushion face.
        if vt_mag > 1e-10 {
            let dir_t = -vt_rail / vt_mag;
            let dir_z = -vt_vert / vt_mag;
            let k_t = inv_m + (radius * radius + dz * dz) * inv_i;
            let djt_stick = vt_mag / k_t;
            let djt = djt_stick.min(mu_c * djn);
            let dj_t = t * (dir_t * djt) + Vec3::new(0.0, 0.0, dir_z * djt);
            ball.vel += dj_t * inv_m;
            ball.omega += r_c.cross(dj_t) * inv_i;
        }

        // Reaction from the slate bed during elevated nose downward force.
        if ball.pos.z <= radius + 1e-6 && ball.vel.z < 0.0 {
            let jz_bed = -ball.vel.z * m;
            ball.vel.z = 0.0;
            let u = ball.cloth_slip_velocity(radius);
            let u_mag = u.norm_xy();
            if u_mag > 1e-10 {
                let u_hat = u / u_mag;
                let jt_bed = (mu_bed * jz_bed).min(u_mag / (inv_m + (radius * radius) * inv_i));
                let dj_bed = -u_hat * jt_bed;
                ball.vel += dj_bed * inv_m;
                ball.omega += Vec3::new(0.0, 0.0, -radius).cross(dj_bed) * inv_i;
            }
        }
    }

    // Clamp negligible micro-hop off the cushion nose to stay on slate.
    if ball.pos.z <= radius + 1e-6 && ball.vel.z < 0.08 {
        ball.vel.z = 0.0;
        ball.pos.z = radius;
    }

    // Passivity guard: elevated-nose impulse approximations must NEVER create energy.
    let e_after_raw = ball.total_energy(spec);
    if e_after_raw > e_before && e_after_raw > 1e-12 {
        let scale = (e_before / e_after_raw).sqrt();
        ball.vel = ball.vel * scale;
        ball.omega = ball.omega * scale;
    }

    ball.regime = classify_regime(ball, spec);

    let e_after = ball.total_energy(spec);
    (e_before - e_after).max(0.0)
}

/// Check whether a ball at `pos` with velocity `vel` is genuinely unsupported over any of the
/// 6 pocket drop rims. Uses the exact same `2.2R` vertical clearance rule as cushions and refuses
/// ascending airborne balls (`vel.z > 0.05`).
pub fn pocket_at(pos: Vec3, vel: Vec3, table: &TableSpec) -> Option<usize> {
    if pos.z > table.ball.radius * 2.2 || vel.z > 0.05 {
        return None; // Flying above rail/pocket or still ascending.
    }
    let hx = table.half_length();
    let hy = table.half_width();
    // Regulation diagonal corner opening w_c maps to axis setback d_c = w_c / sqrt(2).
    let corner_setback = table.corner_pocket_mouth * core::f64::consts::FRAC_1_SQRT_2;
    for (id, center, radius) in table.pocket_centers() {
        let dx = pos.x - center.x;
        let dy = pos.y - center.y;
        if dx * dx + dy * dy <= radius * radius {
            let is_side = id == 1 || id == 4;
            let past_mouth = if is_side {
                pos.y.abs() >= hy - 0.002
            } else {
                pos.x.abs() + pos.y.abs() >= (hx + hy) - corner_setback + 0.012
            };
            if past_mouth {
                return Some(id);
            }
        }
    }
    None
}

/// Check whether a ball is strictly inside a pocket mouth funnel (bounded, never to +∞!)
/// so balls can never escape off-table past a corner cushion.
pub fn in_pocket_mouth_opening(pos: Vec3, table: &TableSpec) -> bool {
    let hx = table.half_length();
    let hy = table.half_width();
    let corner_setback = table.corner_pocket_mouth * core::f64::consts::FRAC_1_SQRT_2;
    let side_half = 0.5 * table.side_pocket_mouth;

    // Corner mouths: strictly bounded within `0.09 m` past the bed perimeter.
    let near_corner_x = pos.x.abs() > hx - corner_setback && pos.x.abs() <= hx + 0.09;
    let near_corner_y = pos.y.abs() > hy - corner_setback && pos.y.abs() <= hy + 0.09;
    if near_corner_x && near_corner_y {
        return true;
    }
    // Side mouths: strictly bounded within `0.09 m` past the long rail.
    if pos.x.abs() < side_half && pos.y.abs() > hy - table.ball.radius * 1.5 && pos.y.abs() <= hy + 0.09 {
        return true;
    }
    false
}

/// Unified placement rule for active balls on a table (matches TS `rules.ts` & `validate-content.mjs`):
/// - Finite coordinates with `z >= ball.radius - 1e-6`.
/// - Either inside the playable bed (`|x| <= hx - R + 1e-4 && |y| <= hy - R + 1e-4`), OR
///   resting against pocket jaws inside a pocket-mouth opening (`|x| <= hx + 0.04 && |y| <= hy + 0.04`)
///   without already having dropped past the pocket rim (`pocket_at == None`).
pub fn is_valid_resting_ball_pos(pos: Vec3, table: &TableSpec) -> bool {
    if !pos.x.is_finite() || !pos.y.is_finite() || !pos.z.is_finite() {
        return false;
    }
    let r = table.ball.radius;
    if pos.z < r - 1e-6 {
        return false;
    }
    let hx = table.half_length();
    let hy = table.half_width();
    if pos.x.abs() <= hx - r + 1e-4 && pos.y.abs() <= hy - r + 1e-4 {
        return true;
    }
    pos.x.abs() <= hx + 0.04
        && pos.y.abs() <= hy + 0.04
        && in_pocket_mouth_opening(pos, table)
        && pocket_at(pos, Vec3::ZERO, table).is_none()
}

/// 12 angled rubber pocket-jaw segments (8 corner + 4 side) anchoring at the exact
/// regulation cushion nose endpoints (`corner_setback = w_c / sqrt(2)` for true 4.5 in corners).
///
/// Corner jaws flare at 141° obtuse facing from each cushion nose (pro-cut ~3.96 in throat);
/// side jaws flare at 104° obtuse facing (14° funnel taper).
pub fn pocket_jaws(table: &TableSpec) -> [(Vec3, Vec3); 12] {
    let hx = table.half_length();
    let hy = table.half_width();
    let dc = table.corner_pocket_mouth * core::f64::consts::FRAC_1_SQRT_2;
    let sh = 0.5 * table.side_pocket_mouth;
    let c_len = 0.065;
    let s_len = 0.055;
    let (c_sin, c_cos) = 39.0_f64.to_radians().sin_cos(); // 141° obtuse facing from rail
    let (s_sin, s_cos) = 76.0_f64.to_radians().sin_cos(); // 104° obtuse facing from long rail

    let corner_pair = |sx: f64, sy: f64| -> [(Vec3, Vec3); 2] {
        // Long-rail nose extending outward into corner pocket cavity.
        let a0 = Vec3::new(sx * (hx - dc), sy * hy, 0.0);
        let a1 = Vec3::new(a0.x + sx * c_len * c_cos, a0.y + sy * c_len * c_sin, 0.0);
        // Short-rail nose extending outward into corner pocket cavity.
        let b0 = Vec3::new(sx * hx, sy * (hy - dc), 0.0);
        let b1 = Vec3::new(b0.x + sx * c_len * c_sin, b0.y + sy * c_len * c_cos, 0.0);
        [(a0, a1), (b0, b1)]
    };

    let side_pair = |sy: f64| -> [(Vec3, Vec3); 2] {
        let l0 = Vec3::new(-sh, sy * hy, 0.0);
        let l1 = Vec3::new(l0.x + s_len * s_cos, l0.y + sy * s_len * s_sin, 0.0);
        let r0 = Vec3::new(sh, sy * hy, 0.0);
        let r1 = Vec3::new(r0.x - s_len * s_cos, r0.y + sy * s_len * s_sin, 0.0);
        [(l0, l1), (r0, r1)]
    };

    let c0 = corner_pair(-1.0, -1.0);
    let c1 = corner_pair(1.0, -1.0);
    let c2 = corner_pair(-1.0, 1.0);
    let c3 = corner_pair(1.0, 1.0);
    let s0 = side_pair(-1.0);
    let s1 = side_pair(1.0);
    [c0[0], c0[1], c1[0], c1[1], c2[0], c2[1], c3[0], c3[1], s0[0], s0[1], s1[0], s1[1]]
}

/// Test a ball against all 12 pocket jaw segments. Returns the inward unit normal
/// of the closest impacted jaw if the ball is touching/penetrating and moving into it.
pub fn hit_pocket_jaw(pos: Vec3, vel: Vec3, table: &TableSpec) -> Option<Vec3> {
    if pos.z > table.ball.radius * 2.2 {
        return None;
    }
    let hx = table.half_length();
    let hy = table.half_width();
    // Fast spatial reject away from both long walls and both short walls.
    if pos.x.abs() < hx - 0.16 && pos.y.abs() < hy - 0.14 {
        return None;
    }
    let r = table.ball.radius;
    let r_sq = r * r;
    let p = Vec3::new(pos.x, pos.y, 0.0);
    let v = Vec3::new(vel.x, vel.y, 0.0);

    let mut best_dist_sq = r_sq;
    let mut best_n: Option<Vec3> = None;
    for (a, b) in pocket_jaws(table) {
        let ab = b - a;
        let len_sq = ab.norm_xy_sq();
        let t = if len_sq > 1e-12 {
            ((p - a).dot(ab) / len_sq).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let q = a + ab * t;
        let d_vec = p - q;
        let d_sq = d_vec.norm_xy_sq();
        if d_sq <= best_dist_sq && d_sq > 1e-16 {
            let n = d_vec / d_sq.sqrt();
            if v.dot(n) < -1e-9 {
                best_dist_sq = d_sq;
                best_n = Some(n);
            }
        }
    }
    best_n
}
