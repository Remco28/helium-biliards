//! Thin JSON/WASM bridge over `helium-physics-core`.
//! Keeping DTOs here lets `physics-core` remain pure, zero-dependency Rust.

use helium_physics_core::{
    sample_ball_at, simulate_shot, solve_bank_to_pocket, solve_cue_position, solve_shot_to_pocket,
    BallSpec, BallState, ClothSpec, CueSpec, CushionSpec, EnergyLedger, EventKind, HumanCoupling,
    ImpactReport, MotionRegime, ShotInput, TableSpec, Vec3, Wall,
};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BallInputDto {
    id: u8,
    x: f64,
    y: f64,
    z: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShotInputDto {
    aim_rad: f64,
    elevation_rad: f64,
    offset_a: f64,
    offset_b: f64,
    cue_speed_mps: f64,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct EquipmentOverridesDto {
    cue_mass_kg: Option<f64>,
    end_mass_kg: Option<f64>,
    tip_radius_m: Option<f64>,
    tip_curvature_m: Option<f64>,
    chalk_mu_static: Option<f64>,
    chalk_mu_kinetic: Option<f64>,
    cloth_sliding_mu: Option<f64>,
    cloth_rolling_mu: Option<f64>,
    cloth_spin_mu: Option<f64>,
    cushion_height_ratio: Option<f64>,
    grip_firmness: Option<f64>,
    bridge_length_m: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SimulateRequestDto {
    balls: Vec<BallInputDto>,
    cue_ball_id: u8,
    shot: ShotInputDto,
    #[serde(default)]
    overrides: EquipmentOverridesDto,
    /// Replay sampling rate (Hz). Default: 120 Hz for silky slow-motion playback.
    #[serde(default = "default_sample_hz")]
    sample_hz: f64,
}

fn default_sample_hz() -> f64 {
    120.0
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ImpactDto {
    contact_offset: [f64; 3],
    contact_normal: [f64; 3],
    strike_normal_angle_deg: f64,
    miscue_ratio: f64,
    miscued: bool,
    squirt_angle_deg: f64,
    launch_deflection_deg: f64,
    jumped: bool,
    cue_energy_in_j: f64,
    raw_ball_speed_mps: f64,
    raw_ball_omega: [f64; 3],
    tip_energy_loss_j: f64,
    slate_energy_loss_j: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct EventDto {
    time: f64,
    kind: &'static str,
    ball_a: u8,
    ball_b: Option<u8>,
    pos: [f64; 3],
    energy_loss_j: f64,
    is_jaw: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct BallFrameDto {
    id: u8,
    pos: [f64; 3],
    vel: [f64; 3],
    omega: [f64; 3],
    regime: &'static str,
    pocket_id: Option<usize>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct EnergyDto {
    cue_ke_in: f64,
    initial_pe_in: f64,
    tip_loss: f64,
    slate_loss: f64,
    ball_ball_loss: f64,
    cushion_loss: f64,
    cloth_loss: f64,
    pocket_loss: f64,
    final_energy: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct TableDto {
    length: f64,
    width: f64,
    ball_radius: f64,
    cushion_nose_height: f64,
    corner_pocket_mouth: f64,
    side_pocket_mouth: f64,
    corner_drop_radius: f64,
    side_drop_radius: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SimulateResponseDto {
    table: TableDto,
    impact: ImpactDto,
    events: Vec<EventDto>,
    energy: EnergyDto,
    total_time: f64,
    truncated: bool,
    sample_hz: f64,
    ball_ids: Vec<u8>,
    /// Flat row-major frame table: frames[t_idx][ball_idx].
    frames: Vec<Vec<BallFrameDto>>,
    final_balls: Vec<BallFrameDto>,
}

fn regime_name(r: MotionRegime) -> &'static str {
    match r {
        MotionRegime::Stationary => "stationary",
        MotionRegime::SpinningInPlace => "spinning",
        MotionRegime::Sliding => "sliding",
        MotionRegime::Rolling => "rolling",
        MotionRegime::Airborne => "airborne",
        MotionRegime::Pocketed => "pocketed",
        MotionRegime::OffTable => "off_table",
    }
}

fn event_name(k: EventKind) -> &'static str {
    match k {
        EventKind::CueImpact => "cue_impact",
        EventKind::BallBall => "ball_ball",
        EventKind::BallCushion => "ball_cushion",
        EventKind::BallSlate => "ball_slate",
        EventKind::RegimeChange => "regime_change",
        EventKind::PocketDrop => "pocket_drop",
        EventKind::OutOfBounds => "out_of_bounds",
    }
}

fn vec_arr(v: Vec3) -> [f64; 3] {
    [v.x, v.y, v.z]
}

fn ball_dto(b: &BallState) -> BallFrameDto {
    BallFrameDto {
        id: b.id,
        pos: vec_arr(b.pos),
        vel: vec_arr(b.vel),
        omega: vec_arr(b.omega),
        regime: regime_name(b.regime),
        pocket_id: b.pocket_id,
    }
}

fn impact_dto(i: &ImpactReport) -> ImpactDto {
    ImpactDto {
        contact_offset: vec_arr(i.contact_offset),
        contact_normal: vec_arr(i.contact_normal),
        strike_normal_angle_deg: i.strike_normal_angle_rad.to_degrees(),
        miscue_ratio: i.miscue_ratio,
        miscued: i.miscued,
        squirt_angle_deg: i.squirt_angle_rad.to_degrees(),
        launch_deflection_deg: i.launch_deflection_rad.to_degrees(),
        jumped: i.jumped,
        cue_energy_in_j: i.cue_energy_in_j,
        raw_ball_speed_mps: i.raw_ball_vel.norm(),
        raw_ball_omega: vec_arr(i.raw_ball_omega),
        tip_energy_loss_j: i.tip_energy_loss_j,
        slate_energy_loss_j: i.slate_energy_loss_j,
    }
}

fn energy_dto(e: &EnergyLedger) -> EnergyDto {
    EnergyDto {
        cue_ke_in: e.cue_ke_in,
        initial_pe_in: e.initial_pe_in,
        tip_loss: e.tip_loss,
        slate_loss: e.slate_loss,
        ball_ball_loss: e.ball_ball_loss,
        cushion_loss: e.cushion_loss,
        cloth_loss: e.cloth_loss,
        pocket_loss: e.pocket_loss,
        final_energy: e.final_energy,
    }
}

fn build_spec(ov: &EquipmentOverridesDto) -> (TableSpec, CueSpec, HumanCoupling) {
    let ball = BallSpec::default();
    let mut cloth = ClothSpec::default();
    if let Some(v) = ov.cloth_sliding_mu { cloth.mu_sliding = v.clamp(0.05, 0.60); }
    if let Some(v) = ov.cloth_rolling_mu { cloth.mu_rolling = v.clamp(0.002, 0.08); }
    if let Some(v) = ov.cloth_spin_mu { cloth.mu_spin = v.clamp(0.005, 0.20); }

    let mut cushion = CushionSpec::wpa_default(ball.radius);
    if let Some(r) = ov.cushion_height_ratio {
        cushion.nose_height = r.clamp(0.45, 0.85) * (2.0 * ball.radius);
    }

    let mut table = TableSpec::wpa_9ft();
    table.ball = ball;
    table.cloth = cloth;
    table.cushion = cushion;

    let mut cue = CueSpec::default();
    if let Some(v) = ov.cue_mass_kg { cue.mass = v.clamp(0.25, 1.0); }
    if let Some(v) = ov.end_mass_kg { cue.end_mass = v.clamp(0.002, 0.08); }
    if let Some(v) = ov.tip_radius_m { cue.tip_radius = v.clamp(0.0045, 0.0085); }
    if let Some(v) = ov.tip_curvature_m { cue.tip_curvature = v.clamp(0.007, 0.08); }
    if let Some(v) = ov.chalk_mu_static { cue.chalk_mu_static = v.clamp(0.05, 0.95); }
    if let Some(v) = ov.chalk_mu_kinetic { cue.chalk_mu_kinetic = v.clamp(0.02, 0.50); }

    let mut human = HumanCoupling::default();
    if let Some(v) = ov.grip_firmness { human.grip_firmness = v.clamp(0.0, 1.0); }
    if let Some(v) = ov.bridge_length_m { human.bridge_length = v.clamp(0.08, 0.55); }

    (table, cue, human)
}

pub fn run_simulate_json(req_json: &str) -> Result<String, String> {
    let req: SimulateRequestDto =
        serde_json::from_str(req_json).map_err(|e| format!("Invalid request JSON: {e}"))?;
    let (table, cue, human) = build_spec(&req.overrides);

    if req.balls.is_empty() {
        return Err("At least one ball is required".into());
    }
    let mut seen_ids = std::collections::HashSet::with_capacity(req.balls.len());
    for b in &req.balls {
        let z = b.z.unwrap_or(table.ball.radius);
        let pos = helium_physics_core::Vec3::new(b.x, b.y, z);
        if !b.x.is_finite() || !b.y.is_finite() || !z.is_finite() {
            return Err(format!("Ball {} has non-finite coordinates", b.id));
        }
        if z < table.ball.radius - 1e-6 {
            return Err(format!("Ball {} height z={z} lies below slate", b.id));
        }
        if !helium_physics_core::is_valid_resting_ball_pos(pos, &table) {
            return Err(format!(
                "Ball {} position ({:.4}, {:.4}) lies inside a rail, pocket drop, or outside table bounds",
                b.id, b.x, b.y
            ));
        }
        if !seen_ids.insert(b.id) {
            return Err(format!("Duplicate ball id {}", b.id));
        }
    }
    let min_dist = 2.0 * table.ball.radius - 1e-4;
    for i in 0..req.balls.len() {
        for j in (i + 1)..req.balls.len() {
            let a = &req.balls[i];
            let b = &req.balls[j];
            let dz = b.z.unwrap_or(table.ball.radius) - a.z.unwrap_or(table.ball.radius);
            let d = ((b.x - a.x).powi(2) + (b.y - a.y).powi(2) + dz * dz).sqrt();
            if d < min_dist {
                return Err(format!("Balls {} and {} overlap (d={d:.4}m)", a.id, b.id));
            }
        }
    }
    if !seen_ids.contains(&req.cue_ball_id) {
        return Err("cueBallId not found in balls".into());
    }
    if !req.shot.aim_rad.is_finite()
        || !req.shot.elevation_rad.is_finite()
        || !req.shot.offset_a.is_finite()
        || !req.shot.offset_b.is_finite()
        || !req.shot.cue_speed_mps.is_finite()
    {
        return Err("Shot input parameters must be finite".into());
    }
    if req.shot.cue_speed_mps < 0.0 || req.shot.cue_speed_mps > 20.0 {
        return Err("cueSpeedMps must be between 0 and 20 m/s".into());
    }

    let initial_balls: Vec<BallState> = req
        .balls
        .iter()
        .map(|b| {
            let mut s = BallState::resting(b.id, b.x, b.y, table.ball.radius);
            if let Some(z) = b.z {
                s.pos.z = z.max(table.ball.radius);
                s.regime = helium_physics_core::classify_regime(&s, &table.ball);
            }
            s
        })
        .collect();

    let shot = ShotInput {
        aim_rad: req.shot.aim_rad,
        elevation_rad: req.shot.elevation_rad,
        offset_a: req.shot.offset_a,
        offset_b: req.shot.offset_b,
        cue_speed_mps: req.shot.cue_speed_mps,
    };

    let rec = simulate_shot(table, &initial_balls, req.cue_ball_id, shot, cue, human);
    let sample_hz = req.sample_hz.clamp(24.0, 240.0);
    let dt = 1.0 / sample_hz;
    let max_frames = 2400usize;
    let est_frames = ((rec.total_time / dt).ceil() as usize + 1).clamp(2, max_frames);
    // Distribute frames uniformly across `[0, total_time]` so BOTH `frames.last()` hits exact
    // `rec.total_time` (terminal Pocketed/OffTable state) AND `sample_hz = 1 / effective_dt` is exact!
    let effective_dt = if rec.total_time > 0.0 {
        rec.total_time / (est_frames - 1) as f64
    } else {
        dt
    };

    let ball_ids: Vec<u8> = initial_balls.iter().map(|b| b.id).collect();
    let mut frames = Vec::with_capacity(est_frames);
    for idx in 0..est_frames {
        let t = (idx as f64 * effective_dt).min(rec.total_time);
        let row: Vec<BallFrameDto> = ball_ids
            .iter()
            .filter_map(|&id| sample_ball_at(&rec, id, t).map(|b| ball_dto(&b)))
            .collect();
        frames.push(row);
    }

    let response = SimulateResponseDto {
        table: TableDto {
            length: table.length,
            width: table.width,
            ball_radius: table.ball.radius,
            cushion_nose_height: table.cushion.nose_height,
            corner_pocket_mouth: table.corner_pocket_mouth,
            side_pocket_mouth: table.side_pocket_mouth,
            corner_drop_radius: table.corner_drop_radius,
            side_drop_radius: table.side_drop_radius,
        },
        impact: impact_dto(&rec.impact),
        events: rec
            .events
            .iter()
            .map(|e| EventDto {
                time: e.time,
                kind: event_name(e.kind),
                ball_a: e.ball_a,
                ball_b: e.ball_b,
                pos: vec_arr(e.pos),
                energy_loss_j: e.energy_loss_j,
                is_jaw: e.is_jaw,
            })
            .collect(),
        energy: energy_dto(&rec.energy),
        total_time: rec.total_time,
        truncated: rec.truncated,
        sample_hz: if effective_dt > 0.0 {
            1.0 / effective_dt
        } else {
            sample_hz
        },
        ball_ids,
        frames,
        final_balls: rec.final_balls.iter().map(ball_dto).collect(),
    };

    serde_json::to_string(&response).map_err(|e| format!("Serialize error: {e}"))
}

#[wasm_bindgen]
pub fn simulate_shot_json(req_json: &str) -> Result<String, JsValue> {
    run_simulate_json(req_json).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn default_table_spec_json() -> String {
    let table = TableSpec::wpa_9ft();
    let dto = TableDto {
        length: table.length,
        width: table.width,
        ball_radius: table.ball.radius,
        cushion_nose_height: table.cushion.nose_height,
        corner_pocket_mouth: table.corner_pocket_mouth,
        side_pocket_mouth: table.side_pocket_mouth,
        corner_drop_radius: table.corner_drop_radius,
        side_drop_radius: table.side_drop_radius,
    };
    serde_json::to_string(&dto).unwrap_or_else(|_| "{}".into())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShotCalcRequestDto {
    balls: Vec<BallInputDto>,
    cue_ball_id: u8,
    object_ball_id: u8,
    pocket_id: usize,
    offset_a: f64,
    offset_b: f64,
    cue_speed_mps: f64,
    #[serde(default)]
    overrides: EquipmentOverridesDto,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ShotCalcResponseDto {
    ghost_ball: [f64; 3],
    geometric_aim_deg: f64,
    cut_angle_deg: f64,
    physics_aim_deg: f64,
    adjustment_deg: f64,
    squirt_deg: f64,
    miss_distance_m: f64,
    pockets_ball: bool,
}

#[wasm_bindgen]
pub fn solve_shot_json(req_json: &str) -> Result<String, JsValue> {
    let req: ShotCalcRequestDto =
        serde_json::from_str(req_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let (table, cue, human) = build_spec(&req.overrides);
    let balls: Vec<BallState> = req
        .balls
        .iter()
        .map(|b| BallState::resting(b.id, b.x, b.y, table.ball.radius))
        .collect();
    let (_, pocket_pos, _) = table
        .pocket_centers()
        .into_iter()
        .find(|(id, _, _)| *id == req.pocket_id)
        .ok_or_else(|| JsValue::from_str("Invalid pocketId"))?;
    let sol = solve_shot_to_pocket(
        table,
        &balls,
        req.cue_ball_id,
        req.object_ball_id,
        pocket_pos,
        req.offset_a,
        req.offset_b,
        req.cue_speed_mps,
        cue,
        human,
    )
    .ok_or_else(|| JsValue::from_str("Could not solve shot geometry"))?;
    serde_json::to_string(&ShotCalcResponseDto {
        ghost_ball: vec_arr(sol.ghost_ball),
        geometric_aim_deg: sol.geometric_aim_rad.to_degrees(),
        cut_angle_deg: sol.cut_angle_rad.to_degrees(),
        physics_aim_deg: sol.physics_aim_rad.to_degrees(),
        adjustment_deg: sol.adjustment_rad.to_degrees(),
        squirt_deg: sol.squirt_rad.to_degrees(),
        miss_distance_m: sol.miss_distance_m,
        pockets_ball: sol.pockets_ball,
    })
    .map_err(|e| JsValue::from_str(&e.to_string()))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WallCalcRequestDto {
    balls: Vec<BallInputDto>,
    cue_ball_id: u8,
    wall: String,
    pocket_id: usize,
    offset_a: f64,
    offset_b: f64,
    cue_speed_mps: f64,
    #[serde(default)]
    overrides: EquipmentOverridesDto,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct WallCalcResponseDto {
    geometric_rail_point: [f64; 3],
    geometric_aim_deg: f64,
    physics_aim_deg: f64,
    adjustment_deg: f64,
    miss_distance_m: f64,
    pockets_ball: bool,
}

#[wasm_bindgen]
pub fn solve_wall_shot_json(req_json: &str) -> Result<String, JsValue> {
    let req: WallCalcRequestDto =
        serde_json::from_str(req_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let (table, cue, human) = build_spec(&req.overrides);
    let balls: Vec<BallState> = req
        .balls
        .iter()
        .map(|b| BallState::resting(b.id, b.x, b.y, table.ball.radius))
        .collect();
    let wall = match req.wall.as_str() {
        "head" | "west" => Wall::HeadX,
        "foot" | "east" => Wall::FootX,
        "bottom" | "south" => Wall::BottomY,
        "top" | "north" => Wall::TopY,
        _ => return Err(JsValue::from_str("Invalid wall (use head/foot/top/bottom)")),
    };
    let (_, pocket_pos, _) = table
        .pocket_centers()
        .into_iter()
        .find(|(id, _, _)| *id == req.pocket_id)
        .ok_or_else(|| JsValue::from_str("Invalid pocketId"))?;
    let sol = solve_bank_to_pocket(
        table,
        &balls,
        req.cue_ball_id,
        wall,
        pocket_pos,
        req.offset_a,
        req.offset_b,
        req.cue_speed_mps,
        cue,
        human,
    )
    .ok_or_else(|| JsValue::from_str("Could not solve wall shot"))?;
    serde_json::to_string(&WallCalcResponseDto {
        geometric_rail_point: vec_arr(sol.geometric_rail_point),
        geometric_aim_deg: sol.geometric_aim_rad.to_degrees(),
        physics_aim_deg: sol.physics_aim_rad.to_degrees(),
        adjustment_deg: sol.adjustment_rad.to_degrees(),
        miss_distance_m: sol.miss_distance_m,
        pockets_ball: sol.pockets_ball,
    })
    .map_err(|e| JsValue::from_str(&e.to_string()))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PositionCalcRequestDto {
    balls: Vec<BallInputDto>,
    cue_ball_id: u8,
    aim_deg: f64,
    target_x: f64,
    target_y: f64,
    #[serde(default)]
    overrides: EquipmentOverridesDto,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PositionOptionDto {
    style: &'static str,
    aim_deg: f64,
    offset_a: f64,
    offset_b: f64,
    cue_speed_mps: f64,
    error_m: f64,
    final_pos: [f64; 3],
    reachable: bool,
}

#[wasm_bindgen]
pub fn solve_position_json(req_json: &str) -> Result<String, JsValue> {
    let req: PositionCalcRequestDto =
        serde_json::from_str(req_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let (table, cue, human) = build_spec(&req.overrides);
    let balls: Vec<BallState> = req
        .balls
        .iter()
        .map(|b| BallState::resting(b.id, b.x, b.y, table.ball.radius))
        .collect();
    let opts = solve_cue_position(
        table,
        &balls,
        req.cue_ball_id,
        req.aim_deg.to_radians(),
        Vec3::new(req.target_x, req.target_y, table.ball.radius),
        cue,
        human,
    );
    let out: Vec<PositionOptionDto> = opts
        .into_iter()
        .map(|o| PositionOptionDto {
            style: o.style,
            aim_deg: o.aim_rad.to_degrees(),
            offset_a: o.offset_a,
            offset_b: o.offset_b,
            cue_speed_mps: o.cue_speed_mps,
            error_m: o.error_m,
            final_pos: vec_arr(o.final_pos),
            reachable: o.reachable,
        })
        .collect();
    serde_json::to_string(&out).map_err(|e| JsValue::from_str(&e.to_string()))
}
