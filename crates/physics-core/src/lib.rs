//! helium-physics-core — Lab-grade, deterministic 3D billiards physics engine.
//!
//! Right-handed SI coordinate system centered on the slate playing surface:
//!   - `+x`: head → foot (table length)
//!   - `+y`: left when looking head → foot (table width)
//!   - `+z`: up perpendicular to the slate bed (resting ball center at `z = R`)

pub mod calculators;
pub mod collisions;
pub mod cue_impact;
pub mod motion;
pub mod racks;
pub mod solver;
pub mod types;
pub mod vec3;

pub use calculators::{
    solve_bank_to_pocket, solve_cue_position, solve_shot_to_pocket, PositionOption, ShotSolution,
    Wall, WallShotSolution,
};

pub use collisions::{
    hit_pocket_jaw, in_pocket_mouth_opening, is_valid_resting_ball_pos, pocket_at, pocket_jaws,
    resolve_ball_ball, resolve_ball_cushion, resolve_ball_slate,
};
pub use cue_impact::apply_cue_impact;
pub use motion::{advance_ball, classify_regime, time_to_regime_change};
pub use racks::{build_rack, RackKind};
pub use solver::{sample_ball_at, simulate_shot};
pub use types::{
    BallSpec, BallState, ClothSpec, CueSpec, CushionSpec, EnergyLedger, EventKind, HumanCoupling,
    ImpactReport, MotionRegime, MotionSegment, ShotInput, ShotRecord, SimEvent, TableSpec, GRAVITY,
};
pub use vec3::Vec3;
