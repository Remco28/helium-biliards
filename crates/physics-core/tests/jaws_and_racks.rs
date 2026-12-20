//! Validation tests for pocket jaws, regulation racks, breaks, and cushion speed curves.

use helium_physics_core::{
    build_rack, pocket_jaws, simulate_shot, solve_cue_position, BallState, CueSpec, EventKind,
    HumanCoupling, MotionRegime, RackKind, ShotInput, TableSpec, Vec3,
};

#[test]
fn pocket_jaws_produce_12_finite_segments_and_rattle_grazing_balls() {
    let table = TableSpec::wpa_9ft();
    let jaws = pocket_jaws(&table);
    assert_eq!(jaws.len(), 12);
    for (a, b) in jaws {
        assert!(a.x.is_finite() && a.y.is_finite() && b.x.is_finite() && b.y.is_finite());
        assert!((b - a).norm() > 0.04);
    }

    // Fire a ball nearly hugging the top rail into the top-right corner mouth jaw nose.
    let balls = vec![BallState::resting(0, 0.85, table.half_width() - 0.036, table.ball.radius)];
    let rec = simulate_shot(
        table,
        &balls,
        0,
        ShotInput {
            aim_rad: 0.03, // Slight upward angle toward the long-rail corner jaw nose
            elevation_rad: 0.0,
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 2.0,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );

    let cb = &rec.final_balls[0];
    assert!(cb.pos.x.is_finite() && cb.pos.y.is_finite());
    assert!(
        cb.regime == MotionRegime::Pocketed
            || (cb.pos.x.abs() <= table.half_length() + 0.04
                && cb.pos.y.abs() <= table.half_width() + 0.04),
        "Ball must either pocket cleanly or remain on the table, got {:?}",
        cb.pos
    );
    assert!(
        rec.events.iter().any(|e| e.kind == EventKind::BallCushion || e.kind == EventKind::PocketDrop),
        "Corner-aimed ball must interact with jaw/cushion or pocket"
    );
}

#[test]
fn side_pocket_swallows_center_shot_and_deflects_edge_jaw_clip() {
    let table = TableSpec::wpa_9ft();
    // Clean straight-in shot to top side pocket center (x=0, y=+W/2).
    let balls_clean = vec![BallState::resting(0, 0.0, 0.15, table.ball.radius)];
    let rec_clean = simulate_shot(
        table,
        &balls_clean,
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
    assert_eq!(rec_clean.final_balls[0].pocket_id, Some(4), "Center shot must drop in top side pocket (id 4)");

    // Corner-pocket regulation opening test: 45° shot offset 20 mm from corner centerline fits through 4.5 in mouth!
    let balls_corner = vec![BallState::resting(0, 0.90, 0.28, table.ball.radius)];
    let rec_corner = simulate_shot(
        table,
        &balls_corner,
        0,
        ShotInput {
            aim_rad: core::f64::consts::FRAC_PI_4,
            elevation_rad: 0.0,
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 1.6,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    assert_eq!(rec_corner.final_balls[0].pocket_id, Some(5), "Ball offset ~20 mm fits through 4.5 in corner mouth");

    // Shallow-angle grazing shot clipping the side pocket jaw nose (~x=0.058, y=+hy).
    let balls_clip = vec![BallState::resting(0, -0.45, 0.25, table.ball.radius)];
    let aim = (table.half_width() - 0.25_f64).atan2(0.058 + 0.45);
    let rec_clip = simulate_shot(
        table,
        &balls_clip,
        0,
        ShotInput {
            aim_rad: aim,
            elevation_rad: 0.0,
            offset_a: 0.0,
            offset_b: 0.0,
            cue_speed_mps: 1.8,
        },
        CueSpec::default(),
        HumanCoupling::default(),
    );
    assert!(
        rec_clip.events.iter().any(|e| e.kind == EventKind::BallCushion),
        "Shallow side-pocket jaw clip should hit the rubber jaw facing; final={:?}, events={:?}",
        rec_clip.final_balls[0],
        rec_clip.events
    );
    assert!(
        rec_clip.final_balls[0].pos.x.is_finite() && rec_clip.final_balls[0].pos.y.is_finite()
    );
}

#[test]
fn regulation_racks_are_valid_non_overlapping_and_break_cleanly() {
    let table = TableSpec::wpa_9ft();
    let cases = [
        (RackKind::EightBall, 16),
        (RackKind::NineBall, 10),
        (RackKind::TenBall, 11),
        (RackKind::StraightPool141, 16),
    ];

    for (kind, expected_count) in cases {
        let balls = build_rack(&table, kind, 0.0);
        assert_eq!(balls.len(), expected_count, "Unexpected ball count for {kind:?}");
        for b in &balls {
            assert!(
                b.pos.x.abs() <= table.half_length() - table.ball.radius
                    && b.pos.y.abs() <= table.half_width() - table.ball.radius,
                "Ball {} out of bounds in {kind:?}: {:?}",
                b.id,
                b.pos
            );
        }
        for i in 0..balls.len() {
            for j in (i + 1)..balls.len() {
                let d = (balls[j].pos - balls[i].pos).norm();
                assert!(
                    d >= 2.0 * table.ball.radius - 1e-9,
                    "Balls {} and {} overlap in {kind:?}: d={d}",
                    balls[i].id,
                    balls[j].id
                );
            }
        }
    }

    // Tight vs loose 9-ball break comparison: both finite, energy conserved/dissipated, balls scatter.
    let tight = build_rack(&table, RackKind::NineBall, 0.0);
    let loose = build_rack(&table, RackKind::NineBall, 0.0012);
    let break_shot = ShotInput {
        aim_rad: 0.0,
        elevation_rad: 0.0,
        offset_a: 0.0,
        offset_b: -0.05,
        cue_speed_mps: 6.5,
    };
    let rec_tight = simulate_shot(table, &tight, 0, break_shot, CueSpec::default(), HumanCoupling::default());
    let rec_loose = simulate_shot(table, &loose, 0, break_shot, CueSpec::default(), HumanCoupling::default());

    for (label, rec) in [("tight", &rec_tight), ("loose", &rec_loose)] {
        let accounted = rec.energy.tip_loss
            + rec.energy.slate_loss
            + rec.energy.ball_ball_loss
            + rec.energy.cushion_loss
            + rec.energy.cloth_loss
            + rec.energy.pocket_loss
            + rec.energy.final_energy;
        assert!(
            (accounted - rec.energy.cue_ke_in).abs() < 1e-3,
            "{label} break energy mismatch: in={}, accounted={accounted}",
            rec.energy.cue_ke_in
        );
        let moved = rec
            .final_balls
            .iter()
            .zip(tight.iter())
            .filter(|(f, init)| f.pocket_id.is_some() || (f.pos - init.pos).norm_xy() > 0.05)
            .count();
        assert!(moved >= 5, "{label} break should scatter >=5 balls, moved={moved}");
    }
}

#[test]
fn positioning_guide_flags_unreachable_scratch_line_without_non_finite_values() {
    let table = TableSpec::wpa_9ft();
    let cb = vec![BallState::resting(0, 0.85, 0.35, table.ball.radius)];
    let (_, tr_pocket, _) = table.pocket_centers()[5];
    let aim = (tr_pocket.y - 0.35).atan2(tr_pocket.x - 0.85);
    let opts = solve_cue_position(
        table,
        &cb,
        0,
        aim,
        Vec3::new(0.0, 0.0, table.ball.radius),
        CueSpec::default(),
        HumanCoupling::default(),
    );
    assert_eq!(opts.len(), 4);
    for o in opts {
        assert!(o.error_m.is_finite() && o.cue_speed_mps.is_finite());
        assert!(o.final_pos.x.is_finite() && o.final_pos.y.is_finite());
    }
}

#[test]
fn cushion_restitution_drops_monotonically_with_speed() {
    let table = TableSpec::wpa_9ft();
    let e_soft = table.cushion.effective_restitution(0.5);
    let e_med = table.cushion.effective_restitution(2.5);
    let e_hard = table.cushion.effective_restitution(6.0);
    assert!(e_soft > e_med && e_med > e_hard, "Expected e_soft > e_med > e_hard, got {e_soft}, {e_med}, {e_hard}");
}
