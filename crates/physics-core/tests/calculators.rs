//! Automated tests for inverse solvers (Shot, Wall Shot, Cue Ball Positioning).

use helium_physics_core::{
    solve_bank_to_pocket, solve_cue_position, solve_shot_to_pocket, BallState, CueSpec,
    HumanCoupling, TableSpec, Vec3, Wall,
};

#[test]
fn shot_calculator_compensates_throw_and_pockets_cut_shot() {
    let table = TableSpec::wpa_9ft();
    let balls = vec![
        BallState::resting(0, -0.55, -0.20, table.ball.radius),
        BallState::resting(1, 0.35, 0.15, table.ball.radius),
    ];
    let (_, corner_top_right, _) = table.pocket_centers()[5];

    let sol = solve_shot_to_pocket(
        table,
        &balls,
        0,
        1,
        corner_top_right,
        0.0,
        0.0,
        1.8,
        CueSpec::default(),
        HumanCoupling::default(),
    )
    .expect("Shot calculator must return a solution");

    assert!(
        sol.pockets_ball,
        "Physics-adjusted aim must pocket the object ball (miss={:.4} m, adj={:.2}°)",
        sol.miss_distance_m,
        sol.adjustment_rad.to_degrees()
    );
    assert!(
        sol.cut_angle_rad.to_degrees() > 5.0 && sol.cut_angle_rad.to_degrees() < 60.0,
        "Cut angle should be sensible, got {:.2}°",
        sol.cut_angle_rad.to_degrees()
    );
}

#[test]
fn wall_shot_calculator_hits_pocket_off_cushion_with_english() {
    let table = TableSpec::wpa_9ft();
    let balls = vec![BallState::resting(0, -0.35, -0.15, table.ball.radius)];
    let bottom_right_pocket = Vec3::new(table.half_length(), -table.half_width(), table.ball.radius);

    let sol = solve_bank_to_pocket(
        table,
        &balls,
        0,
        Wall::TopY,
        bottom_right_pocket,
        0.25,
        0.0,
        2.6,
        CueSpec::default(),
        HumanCoupling::default(),
    )
    .expect("Wall shot calculator must return a solution");

    assert!(
        sol.miss_distance_m < 0.05,
        "Physics-adjusted bank must compensate English & cushion compression, miss={:.4} m (adj={:.2}°)",
        sol.miss_distance_m,
        sol.adjustment_rad.to_degrees()
    );
}

#[test]
fn positioning_guide_returns_ranked_multi_route_options() {
    let table = TableSpec::wpa_9ft();
    let balls = vec![BallState::resting(0, -0.75, 0.0, table.ball.radius)];
    let target = Vec3::new(0.25, 0.0, table.ball.radius);

    let opts = solve_cue_position(
        table,
        &balls,
        0,
        0.0,
        target,
        CueSpec::default(),
        HumanCoupling::default(),
    );

    assert_eq!(opts.len(), 4, "Should return 4 distinct style options");
    assert!(
        opts[0].error_m < 0.08,
        "Best route ({}) should land close to target, err={:.4} m",
        opts[0].style,
        opts[0].error_m
    );
}

#[test]
fn calculators_reject_impossible_cuts_and_never_produce_nan_or_inf() {
    let table = TableSpec::wpa_9ft();
    // 1) Extreme back-cut (> 90°) must NOT claim pockets_ball=true via lucky bank.
    let balls = vec![
        BallState::resting(0, -0.58, -0.18, table.ball.radius),
        BallState::resting(1, 0.30, 0.14, table.ball.radius),
    ];
    let (_, side_right, _) = table.pocket_centers()[1];
    let sol = solve_shot_to_pocket(
        table,
        &balls,
        0,
        1,
        side_right,
        0.0,
        0.0,
        2.0,
        CueSpec::default(),
        HumanCoupling::default(),
    )
    .expect("Returns ShotSolution with false flag");
    assert!(!sol.pockets_ball, "Impossible >90° back-cut must NOT return pockets_ball=true");

    // 2) Bank shot degenerate denominator must return None or finite coordinates.
    let (_, corner_tr, _) = table.pocket_centers()[5];
    let edge_cb = vec![BallState::resting(0, -0.35, 0.56285, table.ball.radius)];
    if let Some(w) = solve_bank_to_pocket(
        table,
        &edge_cb,
        0,
        Wall::TopY,
        corner_tr,
        0.0,
        0.0,
        2.0,
        CueSpec::default(),
        HumanCoupling::default(),
    ) {
        assert!(w.geometric_rail_point.x.is_finite(), "Rail point must always be finite");
        assert!(w.geometric_rail_point.y.is_finite(), "Rail point must always be finite");
    }
}
