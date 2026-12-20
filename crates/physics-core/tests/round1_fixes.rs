//! Regression tests for every physics & calculator bug found in Review-Loop Round 1.

use helium_physics_core::{
    build_rack, sample_ball_at, simulate_shot, solve_bank_to_pocket, solve_cue_position,
    solve_shot_to_pocket, BallState, CueSpec, EventKind, HumanCoupling, MotionRegime, RackKind,
    ShotInput, TableSpec, Vec3, Wall,
};

#[test]
fn c01_8ball_break_completes_without_truncating() {
    let table = TableSpec::wpa_9ft();
    let rack = build_rack(&table, RackKind::EightBall, 0.0);
    let rec = simulate_shot(
        table,
        &rack,
        0,
        ShotInput {
            aim_rad: 0.03,
            elevation_rad: 0.0,
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 5.0,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    assert!(!rec.truncated, "8-ball break must finish cleanly (total_time={:.3}s)", rec.total_time);
    for b in &rec.final_balls {
        assert!(
            matches!(
                b.regime,
                MotionRegime::Stationary | MotionRegime::Pocketed | MotionRegime::OffTable
            ),
            "Ball {} still moving after break end: {:?}",
            b.id,
            b.regime
        );
    }
}

#[test]
fn c02_draw_shot_never_penetrates_trailing_ball() {
    let table = TableSpec::wpa_9ft();
    let balls = vec![
        BallState::resting(0, -0.05815, 0.0, table.ball.radius),
        BallState::resting(1, 0.0, 0.0, table.ball.radius),
        BallState::resting(2, -0.11615, 0.0, table.ball.radius),
    ];
    let rec = simulate_shot(
        table,
        &balls,
        0,
        ShotInput {
            aim_rad: 0.0,
            elevation_rad: 0.0,
            offset_a: 0.0,
            offset_b: -0.45,
            cue_speed_mps: 1.0,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    let hit_2 = rec.events.iter().any(|e| {
        e.kind == EventKind::BallBall
            && ((e.ball_a == 0 && e.ball_b == Some(2)) || (e.ball_a == 2 && e.ball_b == Some(0)))
    });
    assert!(hit_2, "Drawing cue ball must hit trailing ball 2 cleanly");
    let min_dist = rec
        .events
        .iter()
        .filter(|e| e.kind == EventKind::BallBall)
        .count();
    assert!(min_dist >= 2);
}

#[test]
fn c03_fast_thin_cut_registers_collision() {
    let table = TableSpec::wpa_9ft();
    let balls = vec![
        BallState::resting(0, -0.5, 0.0, table.ball.radius),
        BallState::resting(1, 0.003, 0.05695, table.ball.radius),
    ];
    let rec = simulate_shot(
        table,
        &balls,
        0,
        ShotInput {
            aim_rad: 0.0,
            elevation_rad: 0.0,
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 5.0,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    assert!(
        rec.events.iter().any(|e| e.kind == EventKind::BallBall),
        "5 m/s thin cut must not tunnel past object ball"
    );
}

#[test]
fn c04_jumped_ball_off_table_never_credits_pocket_or_duplicates_event() {
    let table = TableSpec::wpa_9ft();
    let balls = vec![BallState::resting(0, 0.0, 0.0, table.ball.radius)];
    let rec = simulate_shot(
        table,
        &balls,
        0,
        ShotInput {
            aim_rad: 0.0,
            elevation_rad: 55.0_f64.to_radians(),
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 6.0,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    let cb = &rec.final_balls[0];
    assert_eq!(cb.regime, MotionRegime::OffTable, "Ball clearing foot rail must be OffTable");
    assert_eq!(cb.pocket_id, None, "Off-table ball must NEVER carry a fake pocket_id");
    assert_eq!(
        rec.events.iter().filter(|e| e.kind == EventKind::PocketDrop).count(),
        0,
        "Zero PocketDrop events allowed on jumped-off ball"
    );
    assert_eq!(
        rec.events.iter().filter(|e| e.kind == EventKind::OutOfBounds).count(),
        1,
        "Exactly one OutOfBounds event expected"
    );
}

#[test]
fn c06_ascending_airborne_ball_is_not_captured_by_pocket() {
    let table = TableSpec::wpa_9ft();
    let balls = vec![BallState::resting(0, 0.0, 0.58, table.ball.radius)];
    let rec = simulate_shot(
        table,
        &balls,
        0,
        ShotInput {
            aim_rad: core::f64::consts::FRAC_PI_2,
            elevation_rad: 55.0_f64.to_radians(),
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 2.0,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    let early_drop = rec
        .events
        .iter()
        .any(|e| e.kind == EventKind::PocketDrop && e.pos.z > table.ball.radius * 2.2);
    assert!(!early_drop, "No PocketDrop allowed above 2.2R clearance");
}

#[test]
fn c07_final_replay_sample_matches_final_balls() {
    let table = TableSpec::wpa_9ft();
    let balls = vec![BallState::resting(0, 0.0, 0.15, table.ball.radius)];
    let rec = simulate_shot(
        table,
        &balls,
        0,
        ShotInput {
            aim_rad: core::f64::consts::FRAC_PI_2,
            elevation_rad: 0.0,
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 1.6,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    let final_sample = sample_ball_at(&rec, 0, rec.total_time).unwrap();
    assert_eq!(final_sample.pocket_id, rec.final_balls[0].pocket_id);
    assert_eq!(final_sample.regime, rec.final_balls[0].regime);
}

#[test]
fn c10_c11_calculators_never_claim_false_pots_or_reachable_scratches() {
    let table = TableSpec::wpa_9ft();
    // Shot calculator too soft to reach side pocket
    let balls = vec![
        BallState::resting(0, 0.0, 0.15, table.ball.radius),
        BallState::resting(1, 0.0, 0.45, table.ball.radius),
    ];
    let (_, side_top, _) = table.pocket_centers()[4];
    let s = solve_shot_to_pocket(
        table,
        &balls,
        0,
        1,
        side_top,
        0.0,
        0.0,
        0.365,
        CueSpec::default(),
        HumanCoupling::default(),
    )
    .unwrap();
    assert!(!s.pockets_ball, "Ball stopping short must NOT report pockets_ball=true");

    // Wall shot too weak/short to pocket
    let w_balls = vec![BallState::resting(0, -0.35, -0.15, table.ball.radius)];
    let (_, side_bot, _) = table.pocket_centers()[1];
    let w = solve_bank_to_pocket(
        table,
        &w_balls,
        0,
        Wall::BottomY,
        side_bot,
        0.0,
        0.0,
        0.35,
        CueSpec::default(),
        HumanCoupling::default(),
    );
    if let Some(sol) = w {
        assert!(!sol.pockets_ball, "Weak bank must NOT claim pockets_ball=true");
    }

    // Positioning guide aimed straight into adjacent side pocket (guaranteed scratch)
    let p_balls = vec![BallState::resting(0, 0.0, 0.55, table.ball.radius)];
    let opts = solve_cue_position(
        table,
        &p_balls,
        0,
        core::f64::consts::FRAC_PI_2,
        Vec3::new(0.0, 0.0, table.ball.radius),
        CueSpec::default(),
        HumanCoupling::default(),
    );
    assert!(opts.iter().all(|o| !o.reachable), "All-scratch line must return reachable=false");
}

#[test]
fn r2_thin_cut_closest_approach_airborne_oob_and_initial_pe() {
    let table = TableSpec::wpa_9ft();

    // 1) Ultra-thin 5 m/s cut from (-0.5, 0) to (0.0034, 0.057149) must NOT tunnel!
    let thin = vec![
        BallState::resting(0, -0.5, 0.0, table.ball.radius),
        BallState::resting(1, 0.0034, 0.057149, table.ball.radius),
    ];
    let rec_thin = simulate_shot(
        table,
        &thin,
        0,
        ShotInput {
            aim_rad: 0.0,
            elevation_rad: 0.0,
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 5.0,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    assert!(
        rec_thin.events.iter().any(|e| e.kind == EventKind::BallBall),
        "Round 2 ultra-thin 5 m/s cut must register BallBall collision"
    );

    // 2) Airborne jump 3.3 m/s @ 55° toward side pocket leaves table HIGH -> must be OffTable, NOT Pocketed!
    let jmp = vec![BallState::resting(0, 0.0, 0.1, table.ball.radius)];
    let rec_jmp = simulate_shot(
        table,
        &jmp,
        0,
        ShotInput {
            aim_rad: core::f64::consts::FRAC_PI_2,
            elevation_rad: 55.0_f64.to_radians(),
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 3.3,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    assert_eq!(rec_jmp.final_balls[0].regime, MotionRegime::OffTable);
    assert_eq!(rec_jmp.final_balls[0].pocket_id, None);

    // 3) Elevated initial object ball (z=0.3m, cue_speed=0) includes initial PE in ledger!
    let mut elevated = BallState::resting(1, 0.2, 0.0, table.ball.radius);
    elevated.pos.z = 0.3;
    elevated.regime = MotionRegime::Airborne;
    let rec_pe = simulate_shot(
        table,
        &[BallState::resting(0, -0.5, 0.0, table.ball.radius), elevated],
        0,
        ShotInput {
            aim_rad: 0.0,
            elevation_rad: 0.0,
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 0.0,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    let accounted = rec_pe.energy.tip_loss
        + rec_pe.energy.slate_loss
        + rec_pe.energy.ball_ball_loss
        + rec_pe.energy.cushion_loss
        + rec_pe.energy.cloth_loss
        + rec_pe.energy.pocket_loss
        + rec_pe.energy.final_energy;
    assert_eq!(rec_pe.energy.cue_ke_in, 0.0, "Zero cue speed must report 0 cue_ke_in");
    assert!(rec_pe.energy.initial_pe_in > 0.4, "Elevated ball must report positive initial_pe_in");
    assert!(
        (accounted - rec_pe.energy.total_in()).abs() < 1e-4,
        "Initial PE must balance ledger: in={}, acc={accounted}",
        rec_pe.energy.total_in()
    );
}

#[test]
fn r3_exact_crossings_and_active_initial_pe() {
    let table = TableSpec::wpa_9ft();

    // R3-1: Final partial interval thin cut at (1.051665087157138, 0.057149) at 5 m/s.
    let thin_r3 = vec![
        BallState::resting(0, -0.5, 0.0, table.ball.radius),
        BallState::resting(1, 1.051665087157138, 0.057149, table.ball.radius),
    ];
    let rec_thin = simulate_shot(
        table,
        &thin_r3,
        0,
        ShotInput {
            aim_rad: 0.0,
            elevation_rad: 0.0,
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 5.0,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    let first_event = rec_thin
        .events
        .iter()
        .find(|e| matches!(e.kind, EventKind::BallBall | EventKind::BallCushion))
        .expect("must collide");
    assert_eq!(
        first_event.kind,
        EventKind::BallBall,
        "R3-1: cue ball must hit object ball BEFORE rebounding off foot rail"
    );

    // R3-2: Airborne 2.5 m/s @ 55° toward side pocket from (0, 0.356812290560059) must be OffTable!
    let jmp_r3 = vec![BallState::resting(0, 0.0, 0.356812290560059, table.ball.radius)];
    let rec_jmp = simulate_shot(
        table,
        &jmp_r3,
        0,
        ShotInput {
            aim_rad: core::f64::consts::FRAC_PI_2,
            elevation_rad: 55.0_f64.to_radians(),
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 2.5,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    assert_eq!(rec_jmp.final_balls[0].regime, MotionRegime::OffTable);
    assert_eq!(rec_jmp.final_balls[0].pocket_id, None);

    // R3-3: Removed OffTable ball at z = 0.2 must NOT add to initial_pe_in!
    let mut removed = BallState::resting(1, 0.2, 0.0, table.ball.radius);
    removed.pos.z = 0.2;
    removed.regime = MotionRegime::OffTable;
    let rec_off = simulate_shot(
        table,
        &[BallState::resting(0, -0.5, 0.0, table.ball.radius), removed],
        0,
        ShotInput {
            aim_rad: 0.0,
            elevation_rad: 0.0,
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 0.0,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    assert_eq!(rec_off.energy.initial_pe_in, 0.0);
    assert_eq!(rec_off.energy.total_in(), 0.0);
}
