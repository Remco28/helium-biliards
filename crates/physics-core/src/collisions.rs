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

/// Check whether a ball at `pos` is inside any of the 6 pocket capture mouths.
pub fn pocket_at(pos: Vec3, table: &TableSpec) -> Option<usize> {
    if pos.z > table.ball.radius * 2.5 {
        return None; // Flying cleanly over rail/pocket.
    }
    for (id, center, radius) in table.pocket_centers() {
        let dx = pos.x - center.x;
        let dy = pos.y - center.y;
        if dx * dx + dy * dy <= radius * radius {
            return Some(id);
        }
    }
    None
}

/// Check whether a ball is strictly inside a pocket mouth funnel (bounded, never to +∞!)
/// so balls can never escape off-table past a corner cushion.
pub fn in_pocket_mouth_opening(pos: Vec3, table: &TableSpec) -> bool {
    let hx = table.half_length();
    let hy = table.half_width();
    let corner_half = 0.5 * table.corner_pocket_mouth;
    let side_half = 0.5 * table.side_pocket_mouth;

    // Corner mouths: strictly bounded within `0.10 m` past the bed perimeter.
    let near_corner_x = pos.x.abs() > hx - corner_half && pos.x.abs() <= hx + 0.09;
    let near_corner_y = pos.y.abs() > hy - corner_half && pos.y.abs() <= hy + 0.09;
    if near_corner_x && near_corner_y {
        return true;
    }
    // Side mouths: strictly bounded within `0.09 m` past the long rail.
    if pos.x.abs() < side_half && pos.y.abs() > hy - table.ball.radius * 1.5 && pos.y.abs() <= hy + 0.09 {
        return true;
    }
    false
}
