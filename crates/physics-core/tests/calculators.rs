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
