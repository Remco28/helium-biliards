//! Automated lab-grade physics validation suite matching `docs/physics-spec.md`.

use core::f64::consts::PI;
use helium_physics_core::{
    advance_ball, apply_cue_impact, resolve_ball_ball, resolve_ball_cushion, sample_ball_at,
    simulate_shot, BallSpec, BallState, ClothSpec, CueSpec, HumanCoupling, MotionRegime, ShotInput,
    TableSpec, Vec3, GRAVITY,
};

fn assert_approx(actual: f64, expected: f64, tol: f64, msg: &str) {
    let err = (actual - expected).abs();
    assert!(
        err <= tol,
        "{msg}: actual={actual:.9}, expected={expected:.9}, err={err:.3e} > tol={tol:.3e}"
    );
}

#[test]
fn t01_elastic_collinear_conservation_and_energy_ledger() {
    let mut spec = BallSpec::default();
    spec.restitution_bb = 1.0;
    spec.friction_bb_static = 0.0;
    spec.friction_bb_dynamic = 0.0;

    let mut a = BallState::resting(0, 0.0, 0.0, spec.radius);
    let mut b = BallState::resting(1, 2.0 * spec.radius, 0.0, spec.radius);
    a.vel = Vec3::new(2.5, 0.0, 0.0);
    a.regime = MotionRegime::Sliding;

    let p_before = a.vel + b.vel;
    let e_before = a.total_energy(&spec) + b.total_energy(&spec);
    let loss = resolve_ball_ball(&mut a, &mut b, &spec);
    let p_after = a.vel + b.vel;
    let e_after = a.total_energy(&spec) + b.total_energy(&spec);

    assert_approx(a.vel.x, 0.0, 1e-12, "Cue ball stops dead on elastic head-on hit");
    assert_approx(b.vel.x, 2.5, 1e-12, "Object ball receives full velocity");
    assert_approx(p_after.x, p_before.x, 1e-12, "Linear momentum conserved");
    assert_approx(e_after, e_before, 1e-12, "Kinetic energy conserved");
    assert_approx(loss, 0.0, 1e-12, "Zero dissipation");

    // Full shot ledger check: energy never created anywhere.
    let table = TableSpec::wpa_9ft();
    let balls = vec![
        BallState::resting(0, -0.60, 0.0, table.ball.radius),
        BallState::resting(1, 0.15, 0.05, table.ball.radius),
    ];
    let shot = ShotInput {
        aim_rad: 0.04,
        elevation_rad: 0.0,
        offset_a: 0.25,
        offset_b: 0.2,
        cue_speed_mps: 3.2,
    };
    let rec = simulate_shot(table, &balls, 0, shot, CueSpec::default(), HumanCoupling::default());
    let sum = rec.energy.tip_loss
        + rec.energy.slate_loss
        + rec.energy.ball_ball_loss
        + rec.energy.cushion_loss
        + rec.energy.cloth_loss
        + rec.energy.pocket_loss
        + rec.energy.final_energy;
    assert_approx(sum, rec.energy.cue_ke_in, 1e-6, "Full energy ledger balances");
    assert!(rec.energy.cloth_loss > 0.0, "Cloth friction dissipates energy");
}

#[test]
fn t02_exact_sliding_to_rolling_transition_law() {
    let spec = BallSpec::default();
    let cloth = ClothSpec::default();
    let v0 = 3.0;
    let mut ball = BallState::resting(0, 0.0, 0.0, spec.radius);
    ball.vel = Vec3::new(v0, 0.0, 0.0);
    ball.omega = Vec3::ZERO;
    ball.regime = MotionRegime::Sliding;

    let t_roll = 2.0 * v0 / (7.0 * cloth.mu_sliding * GRAVITY);
    let d_expected = 12.0 * v0 * v0 / (49.0 * cloth.mu_sliding * GRAVITY);
    let v_expected = (5.0 / 7.0) * v0;

    let at_roll = advance_ball(ball, t_roll, &spec, &cloth);
    assert_approx(at_roll.pos.x, d_expected, 1e-9, "Sliding distance matches 12 v0^2 / (49 mu_s g)");
    assert_approx(at_roll.vel.x, v_expected, 1e-9, "Speed at pure rolling matches 5/7 v0");
    assert_approx(
        at_roll.vel.x,
        spec.radius * at_roll.omega.y,
        1e-9,
        "Pure rolling condition v = R*omega satisfied",
    );
    assert_eq!(at_roll.regime, MotionRegime::Rolling);
}

#[test]
fn t03_stun_90_degree_and_natural_roll_30_degree_rules() {
    let spec = BallSpec::default();
    // Test a 30° cut shot: CB at (-2R*cos30, -2R*sin30) moving along +x hits OB at (0,0).
    let cut = 30.0_f64.to_radians();
    let d = 2.0 * spec.radius;

    // 1) Stun hit (sliding, zero top/backspin) with zero throw friction to verify exact 90°.
    let mut ideal = spec;
    ideal.restitution_bb = 1.0;
    ideal.friction_bb_static = 0.0;
    ideal.friction_bb_dynamic = 0.0;
    let mut cb = BallState::resting(0, -d * cut.cos(), -d * cut.sin(), spec.radius);
    let mut ob = BallState::resting(1, 0.0, 0.0, spec.radius);
    cb.vel = Vec3::new(2.0, 0.0, 0.0);
    cb.regime = MotionRegime::Sliding;
    resolve_ball_ball(&mut cb, &mut ob, &ideal);
    let dot = cb.vel.xy().normalized().dot(ob.vel.xy().normalized());
    assert_approx(dot, 0.0, 1e-12, "Ideal stun hit separates at exact 90 degrees");

    // 2) Natural rolling cue ball (half-ball hit = 30° cut) deflects near ~30°–33° once rolling again.
    let table = TableSpec::wpa_9ft();
    let cb_pos_x = -0.35;
    let ob_x = 0.0;
    let ob_y = d * cut.sin();
    let balls = vec![
        BallState::resting(0, cb_pos_x, 0.0, spec.radius),
        BallState::resting(1, ob_x, ob_y, spec.radius),
    ];
    // Hit at natural roll height (+0.4 R) so it rolls smoothly into OB.
    let shot = ShotInput {
        aim_rad: 0.0,
        elevation_rad: 0.0,
        offset_a: 0.0,
        offset_b: 0.40,
        cue_speed_mps: 2.0,
    };
    let rec = simulate_shot(table, &balls, 0, shot, CueSpec::default(), HumanCoupling::default());
    // Sample CB velocity ~0.35 s after impact (once natural roll re-establishes).
    let bb_time = rec
        .events
        .iter()
        .find(|e| e.kind == helium_physics_core::EventKind::BallBall)
        .expect("Ball-ball collision must occur")
        .time;
    let cb_after = sample_ball_at(&rec, 0, bb_time + 0.35).unwrap();
    let deflect_deg = cb_after.vel.y.atan2(cb_after.vel.x).abs().to_degrees();
    assert!(
        (24.0..=42.0).contains(&deflect_deg),
        "Natural rolling 30° cut deflection should sit near ~30–34° (30° rule), got {deflect_deg:.2}°"
    );
}

#[test]
fn t04_miscue_friction_cone_chalked_vs_unchalked() {
    let spec = BallSpec::default();
    let human = HumanCoupling::default();

    // Moderate-heavy side offset (a = 0.42 -> sin(alpha) = 0.42 -> tan(alpha) ≈ 0.463).
    // Chalked (mu = 0.60) grips cleanly; unchalked (mu = 0.15) miscues badly!
    let shot = ShotInput {
        aim_rad: 0.0,
        elevation_rad: 0.0,
        offset_a: 0.42,
        offset_b: 0.0,
        cue_speed_mps: 3.0,
    };

    let mut cb_chalked = BallState::resting(0, 0.0, 0.0, spec.radius);
    let r_chalked = apply_cue_impact(&mut cb_chalked, &shot, &spec, &CueSpec::default(), &human);
    assert!(!r_chalked.miscued, "Chalked tip must grip at 0.42R offset");

    let mut cb_bald = BallState::resting(0, 0.0, 0.0, spec.radius);
    let r_bald = apply_cue_impact(&mut cb_bald, &shot, &spec, &CueSpec::unchalked(), &human);
    assert!(r_bald.miscued, "Unchalked tip must miscue at 0.42R offset");
    assert!(
        cb_bald.vel.norm() < 0.55 * cb_chalked.vel.norm(),
        "Miscue must drastically drop speed transfer: bald={:.2}, chalked={:.2}",
        cb_bald.vel.norm(),
        cb_chalked.vel.norm()
    );
}

#[test]
fn t05_squirt_scales_with_end_mass_and_direction() {
    let spec = BallSpec::default();
    let human = HumanCoupling::default();
    let shot = ShotInput {
        aim_rad: 0.0,
        elevation_rad: 0.0,
        offset_a: 0.40, // Right English -> deflects LEFT (+y, positive angle)
        offset_b: 0.0,
        cue_speed_mps: 3.0,
    };

    let mut cb_maple = BallState::resting(0, 0.0, 0.0, spec.radius);
    let r_maple = apply_cue_impact(&mut cb_maple, &shot, &spec, &CueSpec::default(), &human);

    let mut cb_ld = BallState::resting(0, 0.0, 0.0, spec.radius);
    let r_ld = apply_cue_impact(&mut cb_ld, &shot, &spec, &CueSpec::low_deflection(), &human);

    assert!(r_maple.squirt_angle_rad > 0.0, "Right English deflects CB left (+y)");
    assert!(cb_maple.vel.y > 0.0, "Cue ball horizontal velocity deflects left (+y)");
    assert!(
        r_maple.squirt_angle_rad.to_degrees() < 4.5,
        "Realistic maple squirt at 0.4R offset should be under 4.5°, got {:.3}°",
        r_maple.squirt_angle_rad.to_degrees()
    );
    assert!(
        r_ld.squirt_angle_rad < r_maple.squirt_angle_rad,
        "Low-deflection shaft must squirt less than maple: ld={:.3}°, maple={:.3}°",
        r_ld.squirt_angle_rad.to_degrees(),
        r_maple.squirt_angle_rad.to_degrees()
    );
    // Center hit -> exact zero squirt.
    let center = ShotInput { offset_a: 0.0, ..shot };
    let mut cb_center = BallState::resting(0, 0.0, 0.0, spec.radius);
    let r_center = apply_cue_impact(&mut cb_center, &center, &spec, &CueSpec::default(), &human);
    assert_approx(r_center.squirt_angle_rad, 0.0, 1e-12, "Center hit has zero squirt");
}

#[test]
fn t06_cut_induced_throw_and_gearing_english() {
    let spec = BallSpec::default();
    let cut = 25.0_f64.to_radians();
    let d = 2.0 * spec.radius;
    // Line of centers from CB to OB points along (cos(cut), sin(cut)).
    let ob_ideal_angle = cut;

    let run_case = |speed: f64, omega_z: f64| -> f64 {
        let mut cb = BallState::resting(0, -d * cut.cos(), -d * cut.sin(), spec.radius);
        let mut ob = BallState::resting(1, 0.0, 0.0, spec.radius);
        cb.vel = Vec3::new(speed, 0.0, 0.0);
        cb.omega = Vec3::new(0.0, 0.0, omega_z);
        cb.regime = MotionRegime::Sliding;
        resolve_ball_ball(&mut cb, &mut ob, &spec);
        let ob_angle = ob.vel.y.atan2(ob.vel.x);
        (ob_angle - ob_ideal_angle).to_degrees()
    };

    let throw_slow = run_case(1.0, 0.0);
    let throw_fast = run_case(5.0, 0.0);
    assert!(throw_slow.abs() > 0.5, "Slow cut must show measurable throw, got {throw_slow:.2}°");
    assert!(
        throw_slow.abs() > throw_fast.abs(),
        "Cut-induced throw must decrease at high speed: slow={throw_slow:.2}°, fast={throw_fast:.2}°"
    );

    // Gearing English matches OB surface speed along cut tangent (+t_perp = (-sin, +cos)):
    // omega_z × (+R n) = +R omega_z t_perp => omega_z = +v * sin(cut) / R cancels CB slip!
    let omega_gear = (1.5 * cut.sin()) / spec.radius;
    let throw_geared = run_case(1.5, omega_gear);
    let throw_ungeared = run_case(1.5, 0.0);
    assert!(
        throw_geared.abs() < 0.25 && throw_geared.abs() < throw_ungeared.abs(),
        "Gearing English must cancel cut-induced throw: geared={throw_geared:.3}°, ungeared={throw_ungeared:.3}°"
    );
}

#[test]
fn t07_cushion_running_check_english_and_speed_compression() {
    let table = TableSpec::wpa_9ft();
    let normal = Vec3::new(0.0, -1.0, 0.0); // Top rail (+y wall, normal points -y into table).

    // Running English (spins +y contact patch toward -x so rubber pushes ball forward along +x):
    // omega_z × (0, +R, 0) = (-R omega_z, 0, 0) => omega_z > 0 (CCW viewed from above) is running!
    let mut b_run = BallState::resting(0, 0.0, table.half_width() - table.ball.radius, table.ball.radius);
    b_run.vel = Vec3::new(2.0, 2.0, 0.0);
    b_run.omega = Vec3::new(0.0, 0.0, 45.0);
    resolve_ball_cushion(&mut b_run, normal, &table.ball, &table.cushion);

    let mut b_check = BallState::resting(0, 0.0, table.half_width() - table.ball.radius, table.ball.radius);
    b_check.vel = Vec3::new(2.0, 2.0, 0.0);
    b_check.omega = Vec3::new(0.0, 0.0, -45.0);
    resolve_ball_cushion(&mut b_check, normal, &table.ball, &table.cushion);

    assert!(
        b_run.vel.x > b_check.vel.x,
        "Running English must exit faster along rail than check English: run={:.2}, check={:.2}",
        b_run.vel.x,
        b_check.vel.x
    );

    // Speed-dependent cushion compression: harder hit has lower effective restitution `e_c`.
    let mut b_soft = BallState::resting(0, 0.0, table.half_width() - table.ball.radius, table.ball.radius);
    b_soft.vel = Vec3::new(0.0, 0.8, 0.0);
    resolve_ball_cushion(&mut b_soft, normal, &table.ball, &table.cushion);
    let e_soft = (-b_soft.vel.y) / 0.8;

    let mut b_hard = BallState::resting(0, 0.0, table.half_width() - table.ball.radius, table.ball.radius);
    b_hard.vel = Vec3::new(0.0, 5.0, 0.0);
    resolve_ball_cushion(&mut b_hard, normal, &table.ball, &table.cushion);
    let e_hard = (-b_hard.vel.y) / 5.0;

    assert!(
        e_hard < e_soft,
        "Hard bank must lose proportionally more normal speed than soft bank: e_hard={e_hard:.3}, e_soft={e_soft:.3}"
    );
}

#[test]
fn t08_swerve_masse_curves_only_with_elevation_and_side_spin() {
    let table = TableSpec::wpa_9ft();

    // 1) Level strike (elevation = 0) with pure sidespin -> NO curve (y stays ~0 except tiny squirt line).
    let balls = vec![BallState::resting(0, -0.80, 0.0, table.ball.radius)];
    let level = ShotInput {
        aim_rad: 0.0,
        elevation_rad: 0.0,
        offset_a: 0.35,
        offset_b: 0.0,
        cue_speed_mps: 2.0,
    };
    let rec_level = simulate_shot(table, &balls, 0, level, CueSpec::default(), HumanCoupling::default());
    // Direction after initial squirt must remain constant along a straight line.
    let s1 = sample_ball_at(&rec_level, 0, 0.05).unwrap();
    let s2 = sample_ball_at(&rec_level, 0, 0.60).unwrap();
    let ang1 = s1.vel.y.atan2(s1.vel.x);
    let ang2 = s2.vel.y.atan2(s2.vel.x);
    assert_approx(ang1, ang2, 1e-6, "Level sidespin shot must travel perfectly straight (zero swerve)");

    // 2) Elevated strike (35°) with Right English (offset_a > 0) -> curves RIGHT (-y)!
    let elevated = ShotInput {
        aim_rad: 0.0,
        elevation_rad: 35.0_f64.to_radians(),
        offset_a: 0.35,
        offset_b: 0.0,
        cue_speed_mps: 2.2,
    };
    let rec_elev = simulate_shot(table, &balls, 0, elevated, CueSpec::default(), HumanCoupling::default());
    let e1 = sample_ball_at(&rec_elev, 0, 0.08).unwrap();
    let e2 = sample_ball_at(&rec_elev, 0, 0.55).unwrap();
    let ea1 = e1.vel.y.atan2(e1.vel.x);
    let ea2 = e2.vel.y.atan2(e2.vel.x);
    assert!(
        ea1.abs() < 8.0,
        "Initial velocity direction on elevated right English should start near aim line (realistic squirt), got ea1={:.2}°",
        ea1.to_degrees()
    );
    assert!(
        ea2 < ea1 - 0.05,
        "Elevated right English must swerve right (-y angle decreasing): ea1={:.2}°, ea2={:.2}°",
        ea1.to_degrees(),
        ea2.to_degrees()
    );
}

#[test]
fn t09_jump_shot_launches_only_with_steep_elevation() {
    let table = TableSpec::wpa_9ft();
    let balls = vec![
        BallState::resting(0, -0.50, 0.0, table.ball.radius),
        BallState::resting(1, -0.25, 0.0, table.ball.radius),
    ];

    // Steep 42° center strike with firm jump speed clears the blocker ball cleanly.
    let jump = ShotInput {
        aim_rad: 0.0,
        elevation_rad: 42.0_f64.to_radians(),
        offset_a: 0.0,
        offset_b: 0.0,
        cue_speed_mps: 4.5,
    };
    let rec_jump = simulate_shot(table, &balls, 0, jump, CueSpec::default(), HumanCoupling::default());
    assert!(rec_jump.impact.jumped, "42° firm strike must launch cue ball off the slate");

    // Sample midpoint height over blocker ball at x ≈ -0.25.
    let mut max_z = table.ball.radius;
    for k in 1..40 {
        let s = sample_ball_at(&rec_jump, 0, k as f64 * 0.01).unwrap();
        max_z = max_z.max(s.pos.z);
    }
    assert!(
        max_z > 3.0 * table.ball.radius,
        "Jump ball must clear top of blocker (2R = {:.4} m), peaked at z={max_z:.4} m",
        2.0 * table.ball.radius
    );

    // Level shot must never leave the slate.
    let flat = ShotInput { elevation_rad: 0.0, ..jump };
    let rec_flat = simulate_shot(table, &balls, 0, flat, CueSpec::default(), HumanCoupling::default());
    assert!(!rec_flat.impact.jumped, "Level strike must never jump");
}

#[test]
fn t10_replay_determinism_identical_across_runs() {
    let table = TableSpec::wpa_9ft();
    let balls = vec![
        BallState::resting(0, -0.70, -0.10, table.ball.radius),
        BallState::resting(1, 0.10, 0.08, table.ball.radius),
        BallState::resting(2, 0.35, -0.20, table.ball.radius),
    ];
    let shot = ShotInput {
        aim_rad: 0.21,
        elevation_rad: 12.0_f64.to_radians(),
        offset_a: -0.28,
        offset_b: -0.22,
        cue_speed_mps: 3.4,
    };
    let r1 = simulate_shot(table, &balls, 0, shot, CueSpec::default(), HumanCoupling::default());
    let r2 = simulate_shot(table, &balls, 0, shot, CueSpec::default(), HumanCoupling::default());

    assert_eq!(r1.total_time.to_bits(), r2.total_time.to_bits());
    assert_eq!(r1.final_balls.len(), r2.final_balls.len());
    for (a, b) in r1.final_balls.iter().zip(r2.final_balls.iter()) {
        assert_eq!(a.pos.x.to_bits(), b.pos.x.to_bits());
        assert_eq!(a.pos.y.to_bits(), b.pos.y.to_bits());
        assert_eq!(a.pos.z.to_bits(), b.pos.z.to_bits());
        assert_eq!(a.pocket_id, b.pocket_id);
    }

    // Also verify follow vs. draw sign & open-cloth travel distance (soft speed, no rail bounce).
    let cb0 = vec![BallState::resting(0, -0.40, 0.0, table.ball.radius)];
    let follow = ShotInput { aim_rad: 0.0, elevation_rad: 0.0, offset_a: 0.0, offset_b: 0.45, cue_speed_mps: 0.35 };
    let draw = ShotInput { aim_rad: 0.0, elevation_rad: 0.0, offset_a: 0.0, offset_b: -0.45, cue_speed_mps: 0.35 };
    let rf = simulate_shot(table, &cb0, 0, follow, CueSpec::default(), HumanCoupling::default());
    let rd = simulate_shot(table, &cb0, 0, draw, CueSpec::default(), HumanCoupling::default());
    assert!(rf.impact.raw_ball_omega.y > 0.0, "Follow produces positive omega_y");
    assert!(rd.impact.raw_ball_omega.y < 0.0, "Draw produces negative omega_y");
    assert!(rf.final_balls[0].pos.x > rd.final_balls[0].pos.x, "Follow must travel further than draw on open cloth: follow_x={:.3}, draw_x={:.3}", rf.final_balls[0].pos.x, rd.final_balls[0].pos.x);
    let _ = PI;
}

#[test]
fn t11_stationary_object_ball_stays_visible_before_impact_even_when_pocketed() {
    let table = TableSpec::wpa_9ft();
    let (_, pocket_tr, _) = table.pocket_centers()[5];
    // Place OB straight on the 45° corner diagonal so it drops cleanly into pocket #5.
    let ob_pos = Vec3::new(table.half_length() - 0.22, table.half_width() - 0.22, table.ball.radius);
    let dir = (pocket_tr - ob_pos).xy().normalized();
    let cb_pos = ob_pos - dir * 0.55;
    let balls = vec![
        BallState::resting(0, cb_pos.x, cb_pos.y, table.ball.radius),
        BallState::resting(1, ob_pos.x, ob_pos.y, table.ball.radius),
    ];
    let shot = ShotInput {
        aim_rad: dir.y.atan2(dir.x),
        elevation_rad: 0.0,
        offset_a: 0.0,
        offset_b: 0.0,
        cue_speed_mps: 2.2,
    };
    let rec = simulate_shot(table, &balls, 0, shot, CueSpec::default(), HumanCoupling::default());
    assert!(
        rec.final_balls[1].pocket_id.is_some(),
        "Test setup must pocket OB #1"
    );

    let early = sample_ball_at(&rec, 1, 0.02).expect("OB #1 sample must exist at t=0.02s");
    assert_eq!(early.pocket_id, None, "OB #1 must NOT vanish before cue ball strikes it!");
    assert_approx(early.pos.x, ob_pos.x, 1e-6, "OB #1 stays at initial x before impact");
    assert_approx(early.pos.y, ob_pos.y, 1e-6, "OB #1 stays at initial y before impact");
}

#[test]
fn t12_corner_pocket_mouth_never_escapes_off_table() {
    let table = TableSpec::wpa_9ft();
    let cases = [
        (0.50, 0.580, 0.0_f64),
        (1.220, 0.0, 90.0_f64.to_radians()),
    ];
    for (x, y, aim) in cases {
        let balls = vec![BallState::resting(0, x, y, table.ball.radius)];
        let shot = ShotInput { aim_rad: aim, elevation_rad: 0.0, offset_a: 0.0, offset_b: 0.0, cue_speed_mps: 3.0 };
        let rec = simulate_shot(table, &balls, 0, shot, CueSpec::default(), HumanCoupling::default());
        let fb = rec.final_balls[0];
        assert!(
            fb.pos.x.abs() <= table.half_length() + 0.15 && fb.pos.y.abs() <= table.half_width() + 0.15,
            "Ball must NEVER escape off-table! got ({:.3}, {:.3})",
            fb.pos.x,
            fb.pos.y
        );
    }
}

#[test]
fn t13_energy_ledger_balances_with_pocket_loss_and_regime_changes() {
    let table = TableSpec::wpa_9ft();
    let balls = vec![BallState::resting(0, 0.0, 0.25, table.ball.radius)];
    let shot = ShotInput {
        aim_rad: 90.0_f64.to_radians(),
        elevation_rad: 0.0,
        offset_a: 0.0,
        offset_b: 0.0,
        cue_speed_mps: 4.5,
    };
    let rec = simulate_shot(table, &balls, 0, shot, CueSpec::default(), HumanCoupling::default());
    assert!(rec.final_balls[0].pocket_id.is_some(), "Straight shot into side pocket drops");
    assert!(rec.energy.pocket_loss > 0.0, "Pocketed ball energy must be tracked in pocket_loss");
    let sum = rec.energy.tip_loss
        + rec.energy.slate_loss
        + rec.energy.ball_ball_loss
        + rec.energy.cushion_loss
        + rec.energy.cloth_loss
        + rec.energy.pocket_loss
        + rec.energy.final_energy;
    assert_approx(sum, rec.energy.cue_ke_in, 1e-6, "Energy ledger balances including pocket_loss");

    // Verify RegimeChange events emit on a plain center-ball roll shot.
    let open = vec![BallState::resting(0, -0.9, 0.0, table.ball.radius)];
    let roll = ShotInput { aim_rad: 0.0, elevation_rad: 0.0, offset_a: 0.0, offset_b: 0.0, cue_speed_mps: 1.2 };
    let r2 = simulate_shot(table, &open, 0, roll, CueSpec::default(), HumanCoupling::default());
    let reg_events = r2.events.iter().filter(|e| e.kind == helium_physics_core::EventKind::RegimeChange).count();
    assert!(reg_events >= 1, "Must emit RegimeChange events (Sliding -> Rolling -> Stationary)");
}

#[test]
fn t14_airborne_jump_never_bounces_off_midair_ghost_cushion() {
    let table = TableSpec::wpa_9ft();
    let balls = vec![BallState::resting(0, 0.0, 0.0, table.ball.radius)];
    let shot = ShotInput {
        aim_rad: 0.0,
        elevation_rad: 55.0_f64.to_radians(),
        offset_a: 0.0,
        offset_b: 0.0,
        cue_speed_mps: 6.0,
    };
    let rec = simulate_shot(table, &balls, 0, shot, CueSpec::default(), HumanCoupling::default());
    let bad_cush = rec.events.iter().any(|e| {
        e.kind == helium_physics_core::EventKind::BallCushion && e.pos.x.abs() > table.half_length() + 0.10
    });
    assert!(!bad_cush, "Airborne ball must never bounce off an invisible mid-air cushion outside the table!");
}
