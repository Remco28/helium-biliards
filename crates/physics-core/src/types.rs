//! Core SI data structures, equipment presets, and shot telemetry types.

use crate::vec3::Vec3;

/// Standard acceleration due to gravity (m/s^2).
pub const GRAVITY: f64 = 9.806_65;

/// Regulation American pool ball specification (phenolic resin, 2.25 in dia).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BallSpec {
    /// Ball radius `R` (m). Default: 0.028575 m (2.25 in / 2).
    pub radius: f64,
    /// Ball mass `m` (kg). Default: 0.170 kg (6.0 oz).
    pub mass: f64,
    /// Ball–ball normal coefficient of restitution.
    pub restitution_bb: f64,
    /// Low-speed ball–ball sliding friction coefficient (cut/spin throw).
    pub friction_bb_static: f64,
    /// High-speed asymptotic ball–ball friction coefficient.
    pub friction_bb_dynamic: f64,
    /// Characteristic slip speed (m/s) where ball–ball friction transitions lower.
    pub friction_bb_decay_speed: f64,
    /// Ball–slate vertical restitution (compressed cloth + slate bounce for jumps).
    pub restitution_slate: f64,
    /// Ball–slate oblique impact friction coefficient.
    pub friction_slate: f64,
}

impl Default for BallSpec {
    fn default() -> Self {
        Self {
            radius: 0.028_575,
            mass: 0.170,
            restitution_bb: 0.94,
            friction_bb_static: 0.095,
            friction_bb_dynamic: 0.035,
            friction_bb_decay_speed: 1.5,
            restitution_slate: 0.50,
            friction_slate: 0.20,
        }
    }
}

impl BallSpec {
    /// Solid uniform sphere moment of inertia `I = (2/5) m R^2`.
    #[inline]
    pub fn inertia(&self) -> f64 {
        0.4 * self.mass * self.radius * self.radius
    }

    /// Velocity-dependent ball–ball friction coefficient matching published
    /// throw attenuation at higher impact speeds (Alciatore / Shepard).
    #[inline]
    pub fn ball_ball_mu(&self, slip_speed: f64) -> f64 {
        let s = slip_speed.abs();
        self.friction_bb_dynamic
            + (self.friction_bb_static - self.friction_bb_dynamic)
                * (-s / self.friction_bb_decay_speed).exp()
    }
}

/// Cloth friction coefficients (worsted baseline, e.g., Simonis 860 class).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClothSpec {
    /// Sliding coefficient of friction between ball and cloth.
    pub mu_sliding: f64,
    /// Rolling resistance coefficient between ball and cloth.
    pub mu_rolling: f64,
    /// Effective vertical-axis spin-decay coefficient (`alpha_z = -5*mu_sp*g/(2R)*sgn(wz)`).
    pub mu_spin: f64,
}

impl Default for ClothSpec {
    fn default() -> Self {
        Self {
            mu_sliding: 0.20,
            mu_rolling: 0.010,
            mu_spin: 0.044,
        }
    }
}

/// Mathavan-class 3D rubber cushion nose specification.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CushionSpec {
    /// Height of cushion nose contact point above slate (m).
    /// Standard American regulation: ~0.635 * ball diameter (~36.29 mm).
    pub nose_height: f64,
    /// Nominal low-speed normal restitution.
    pub restitution_base: f64,
    /// Drop in effective restitution per (m/s) of normal impact speed.
    pub restitution_speed_loss: f64,
    /// Lower clamp for effective restitution on extreme break impacts.
    pub restitution_min: f64,
    /// Ball–rubber tangential friction coefficient.
    pub friction: f64,
    /// Number of differential impulse sub-steps for cushion compression.
    pub substeps: usize,
}

impl CushionSpec {
    pub fn wpa_default(ball_radius: f64) -> Self {
        Self {
            nose_height: 0.635 * (2.0 * ball_radius),
            restitution_base: 0.86,
            restitution_speed_loss: 0.025,
            restitution_min: 0.55,
            friction: 0.14,
            substeps: 64,
        }
    }

    /// Effective normal restitution as a function of incoming normal speed (m/s).
    #[inline]
    pub fn effective_restitution(&self, normal_speed: f64) -> f64 {
        let e = self.restitution_base - self.restitution_speed_loss * normal_speed.abs();
        e.clamp(self.restitution_min, 0.96)
    }
}

/// Parametric pool table specification. Default: 9 ft WPA/BCA regulation.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TableSpec {
    /// Nose-to-nose playing surface length along `x` (m). Default: 2.540 m (100 in).
    pub length: f64,
    /// Nose-to-nose playing surface width along `y` (m). Default: 1.270 m (50 in).
    pub width: f64,
    /// Corner pocket mouth width (m). Pro-cut 9 ft default: 0.1143 m (4.5 in).
    pub corner_pocket_mouth: f64,
    /// Side pocket mouth width (m). Standard 9 ft default: 0.1270 m (5.0 in).
    pub side_pocket_mouth: f64,
    /// Pocket capture radius around corner centers (m).
    pub corner_drop_radius: f64,
    /// Pocket capture radius around side pocket centers (m).
    pub side_drop_radius: f64,
    pub ball: BallSpec,
    pub cloth: ClothSpec,
    pub cushion: CushionSpec,
}

impl TableSpec {
    /// 9 ft regulation American pool table (100 in × 50 in playing surface).
    pub fn wpa_9ft() -> Self {
        let ball = BallSpec::default();
        let cushion = CushionSpec::wpa_default(ball.radius);
        Self {
            length: 2.540,
            width: 1.270,
            corner_pocket_mouth: 0.1143,
            side_pocket_mouth: 0.1270,
            corner_drop_radius: 0.064,
            side_drop_radius: 0.066,
            ball,
            cloth: ClothSpec::default(),
            cushion,
        }
    }

    #[inline]
    pub fn half_length(&self) -> f64 {
        0.5 * self.length
    }

    #[inline]
    pub fn half_width(&self) -> f64 {
        0.5 * self.width
    }

    /// World-space coordinates of the 6 pocket centers (4 corners + 2 sides).
    pub fn pocket_centers(&self) -> [(usize, Vec3, f64); 6] {
        let hx = self.half_length();
        let hy = self.half_width();
        let rc = self.corner_drop_radius;
        let rs = self.side_drop_radius;
        // Slight outward pocket-shelf center offset so balls rest past nose line to drop.
        let co = 0.015;
        let so = 0.022;
        [
            (0, Vec3::new(-hx - co, -hy - co, 0.0), rc),
            (1, Vec3::new(0.0, -hy - so, 0.0), rs),
            (2, Vec3::new(hx + co, -hy - co, 0.0), rc),
            (3, Vec3::new(-hx - co, hy + co, 0.0), rc),
            (4, Vec3::new(0.0, hy + so, 0.0), rs),
            (5, Vec3::new(hx + co, hy + co, 0.0), rc),
        ]
    }
}

/// Cue stick physical specification (standard 19 oz maple baseline).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CueSpec {
    /// Total cue mass (kg). Default: 0.539 kg (19 oz).
    pub mass: f64,
    /// Effective front-end mass governing squirt/deflection (kg).
    /// Low-deflection carbon/hollow shaft ~0.008–0.011 kg; standard maple ~0.016–0.022 kg.
    pub end_mass: f64,
    /// Tip diameter radius (m). Default: 0.0065 m (13 mm tip).
    pub tip_radius: f64,
    /// Spherical curvature radius of the tip crown (m).
    /// Dime ≈ 0.0091 m, Nickel ≈ 0.0105 m, flat ≈ 0.050 m+.
    pub tip_curvature: f64,
    /// Normal coefficient of restitution between leather tip and phenolic ball.
    pub tip_restitution: f64,
    /// Static friction coefficient at the tip–ball contact patch (chalked ≈ 0.60, bald ≈ 0.15).
    pub chalk_mu_static: f64,
    /// Kinetic friction coefficient during a slipping miscue.
    pub chalk_mu_kinetic: f64,
}

impl Default for CueSpec {
    fn default() -> Self {
        Self {
            mass: 0.539,
            end_mass: 0.018,
            tip_radius: 0.0065,
            tip_curvature: 0.0105,
            tip_restitution: 0.72,
            chalk_mu_static: 0.60,
            chalk_mu_kinetic: 0.18,
        }
    }
}

impl CueSpec {
    /// Low-deflection shaft preset (reduced end-mass for comparison lessons).
    pub fn low_deflection() -> Self {
        Self {
            end_mass: 0.009,
            ..Self::default()
        }
    }

    /// Unchalked / glazed tip preset for miscue demonstrations.
    pub fn unchalked() -> Self {
        Self {
            chalk_mu_static: 0.15,
            chalk_mu_kinetic: 0.08,
            ..Self::default()
        }
    }
}

/// Explicitly modeled human coupling parameters.
/// Kept deterministic and labeled separately from fundamental rigid-body laws.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HumanCoupling {
    /// Grip firmness `[0.0 = very loose pendulum .. 1.0 = firm/rigid coupling]`.
    /// Scales the effective mass coupled behind the cue during the ~1 ms impact.
    pub grip_firmness: f64,
    /// Bridge length (m) — used by educational stability/elevation overlays.
    pub bridge_length: f64,
}

impl Default for HumanCoupling {
    fn default() -> Self {
        Self {
            grip_firmness: 0.5,
            bridge_length: 0.22,
        }
    }
}

impl HumanCoupling {
    /// Effective mass multiplier `[0.75..1.15]` representing hand/wrist coupling.
    #[inline]
    pub fn effective_mass_factor(&self) -> f64 {
        let g = self.grip_firmness.clamp(0.0, 1.0);
        0.75 + 0.40 * g
    }
}

/// Parameters defining a single cue strike.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ShotInput {
    /// Horizontal aim angle in `xy` plane (rad; `0` = along `+x`, `π/2` = along `+y`).
    pub aim_rad: f64,
    /// Cue butt elevation angle above horizontal (rad; `0` = level, `> 0` = raised butt).
    pub elevation_rad: f64,
    /// Normalized horizontal tip offset `[-1, 1]` relative to ball radius `R`.
    /// Positive = right English (standing behind the cue looking along `aim_rad`).
    pub offset_a: f64,
    /// Normalized vertical tip offset `[-1, 1]` relative to ball radius `R`.
    /// Positive = above center (follow / topspin); negative = below center (draw / backspin).
    pub offset_b: f64,
    /// Pre-impact cue stick speed along the cue axis (m/s).
    pub cue_speed_mps: f64,
}

/// Exact analytical motion regime of a ball between collision events.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MotionRegime {
    Stationary,
    SpinningInPlace,
    Sliding,
    Rolling,
    Airborne,
    Pocketed,
    OffTable,
}

/// Full 3D physical state of one billiard ball.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BallState {
    pub id: u8,
    pub pos: Vec3,
    pub vel: Vec3,
    pub omega: Vec3,
    pub regime: MotionRegime,
    pub pocket_id: Option<usize>,
}

impl BallState {
    pub fn resting(id: u8, x: f64, y: f64, radius: f64) -> Self {
        Self {
            id,
            pos: Vec3::new(x, y, radius),
            vel: Vec3::ZERO,
            omega: Vec3::ZERO,
            regime: MotionRegime::Stationary,
            pocket_id: None,
        }
    }

    /// Tangential slip velocity of the ball's bottom point against the slate.
    /// `u = v_xy + ω × (0, 0, -R) = (vx - R·ωy, vy + R·ωx, 0)`.
    #[inline]
    pub fn cloth_slip_velocity(&self, radius: f64) -> Vec3 {
        Vec3::new(
            self.vel.x - radius * self.omega.y,
            self.vel.y + radius * self.omega.x,
            0.0,
        )
    }

    /// Total translational kinetic energy (J).
    #[inline]
    pub fn ke_trans(&self, spec: &BallSpec) -> f64 {
        0.5 * spec.mass * self.vel.norm_sq()
    }

    /// Total rotational kinetic energy (J).
    #[inline]
    pub fn ke_rot(&self, spec: &BallSpec) -> f64 {
        0.5 * spec.inertia() * self.omega.norm_sq()
    }

    /// Gravitational potential energy above resting height `z = R` (J).
    #[inline]
    pub fn pe_grav(&self, spec: &BallSpec) -> f64 {
        spec.mass * GRAVITY * (self.pos.z - spec.radius).max(0.0)
    }

    /// Total mechanical energy of this ball (J).
    #[inline]
    pub fn total_energy(&self, spec: &BallSpec) -> f64 {
        self.ke_trans(spec) + self.ke_rot(spec) + self.pe_grav(spec)
    }
}

/// Diagnostic breakdown of the cue-to-ball strike.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ImpactReport {
    /// Contact point relative to the cue ball center (m).
    pub contact_offset: Vec3,
    /// Outward ball surface normal at contact.
    pub contact_normal: Vec3,
    /// Angle between strike line and inward surface normal (rad).
    pub strike_normal_angle_rad: f64,
    /// `tan(alpha) / mu_static` — values `> 1.0` trigger a miscue.
    pub miscue_ratio: f64,
    /// True if the tip slipped across the ball surface.
    pub miscued: bool,
    /// Horizontal squirt / cue-ball deflection angle (rad; positive = left/+y local).
    pub squirt_angle_rad: f64,
    /// Actual horizontal launch deflection of `raw_ball_vel` relative to cue aim (rad; positive = left/+y local).
    pub launch_deflection_rad: f64,
    /// True if an elevated strike rebounded off the slate into the air.
    pub jumped: bool,
    /// Pre-impact effective cue kinetic energy (J).
    pub cue_energy_in_j: f64,
    /// Post-cue-impact cue ball velocity before slate bounce (m/s).
    pub raw_ball_vel: Vec3,
    /// Post-cue-impact cue ball angular velocity before slate bounce (rad/s).
    pub raw_ball_omega: Vec3,
    /// Energy lost during cue tip impact (J).
    pub tip_energy_loss_j: f64,
    /// Energy lost during immediate slate reaction on elevated strikes (J).
    pub slate_energy_loss_j: f64,
}

/// Analytical motion segment for exact arbitrary-time replay scrubbing.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MotionSegment {
    pub ball_id: u8,
    pub t_start: f64,
    pub t_end: f64,
    pub start_state: BallState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EventKind {
    CueImpact,
    BallBall,
    BallCushion,
    BallSlate,
    RegimeChange,
    PocketDrop,
    OutOfBounds,
}

/// Recorded discrete simulation event (for overlays, audio, telemetry).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SimEvent {
    pub time: f64,
    pub kind: EventKind,
    pub ball_a: u8,
    pub ball_b: Option<u8>,
    pub pos: Vec3,
    pub energy_loss_j: f64,
    /// True when a `BallCushion` hit struck an angled pocket jaw rather than a straight rail.
    pub is_jaw: bool,
}

/// Full energy accounting ledger for a shot (J).
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct EnergyLedger {
    /// Kinetic energy delivered by the cue strike (0 when cue speed = 0).
    pub cue_ke_in: f64,
    /// Gravitational potential energy of active elevated balls at t = 0.
    pub initial_pe_in: f64,
    pub tip_loss: f64,
    pub slate_loss: f64,
    pub ball_ball_loss: f64,
    pub cushion_loss: f64,
    pub cloth_loss: f64,
    pub pocket_loss: f64,
    pub final_energy: f64,
}

impl EnergyLedger {
    #[inline]
    pub fn total_in(&self) -> f64 {
        self.cue_ke_in + self.initial_pe_in
    }
}

/// Immutable result of simulating one shot from strike until all balls rest.
#[derive(Debug, Clone)]
pub struct ShotRecord {
    pub table: TableSpec,
    pub cue: CueSpec,
    pub shot: ShotInput,
    pub impact: ImpactReport,
    pub segments: Vec<MotionSegment>,
    pub events: Vec<SimEvent>,
    pub final_balls: Vec<BallState>,
    pub total_time: f64,
    pub truncated: bool,
    pub energy: EnergyLedger,
}
