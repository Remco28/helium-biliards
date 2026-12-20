//! Regulation rack generators for American pool games (8-ball, 9-ball, 10-ball,
//! Straight Pool / 14.1) with configurable micro-gap for tight vs. loose-rack physics studies.

use crate::types::{BallState, TableSpec};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RackKind {
    EightBall,
    NineBall,
    TenBall,
    StraightPool141,
}

/// Generate a resting rack centered with its apex ball on the foot spot `(x = +L/4, y = 0)`,
/// plus the cue ball resting behind the head string `(x = -L/4, y = 0)`.
///
/// `gap_m` is the uniform edge-to-edge gap between adjacent balls (`0.0` = mathematically frozen
/// tight rack; e.g. `0.0005` = 0.5 mm loose rack for break-shot energy scatter experiments).
pub fn build_rack(table: &TableSpec, kind: RackKind, gap_m: f64) -> Vec<BallState> {
    let r = table.ball.radius;
    let pitch = 2.0 * r + gap_m.max(0.0);
    let dx_row = pitch * 0.5 * 3.0_f64.sqrt();
    let foot_x = 0.5 * table.half_length(); // +L/4 = +0.635 m on 9 ft table

    let mut balls = Vec::with_capacity(16);
    // Cue ball (id 0) centered on head spot.
    balls.push(BallState::resting(0, -foot_x, 0.0, r));

    let push_tri = |out: &mut Vec<BallState>, ids: &[u8; 15]| {
        let mut idx = 0;
        for row in 0..5 {
            let count = row + 1;
            let x = foot_x + (row as f64) * dx_row;
            let y0 = -0.5 * ((count - 1) as f64) * pitch;
            for col in 0..count {
                let y = y0 + (col as f64) * pitch;
                out.push(BallState::resting(ids[idx], x, y, r));
                idx += 1;
            }
        }
    };

    match kind {
        RackKind::EightBall => {
            // Standard WPA 8-ball layout: 8 in center (row 2 col 1),
            // one solid & one stripe in the two rear corners (1 & 9).
            let ids: [u8; 15] = [
                1,
                9, 2,
                10, 8, 3,
                11, 4, 12, 5,
                6, 13, 7, 14, 15,
            ];
            push_tri(&mut balls, &ids);
        }
        RackKind::StraightPool141 => {
            let ids: [u8; 15] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
            push_tri(&mut balls, &ids);
        }
        RackKind::NineBall => {
            // WPA 9-ball diamond: 1 on foot spot, 9 dead center, 2..8 around perimeter.
            let rows: [&[u8]; 5] = [&[1], &[2, 3], &[4, 9, 5], &[6, 7], &[8]];
            for (row, ids) in rows.iter().enumerate() {
                let count = ids.len();
                let x = foot_x + (row as f64) * dx_row;
                let y0 = -0.5 * ((count - 1) as f64) * pitch;
                for (col, &id) in ids.iter().enumerate() {
                    let y = y0 + (col as f64) * pitch;
                    balls.push(BallState::resting(id, x, y, r));
                }
            }
        }
        RackKind::TenBall => {
            // WPA 10-ball triangle: 1 on foot spot, 10 in center of row 2, 2 & 3 on back corners.
            let rows: [&[u8]; 4] = [&[1], &[4, 5], &[6, 10, 7], &[2, 8, 9, 3]];
            for (row, ids) in rows.iter().enumerate() {
                let count = ids.len();
                let x = foot_x + (row as f64) * dx_row;
                let y0 = -0.5 * ((count - 1) as f64) * pitch;
                for (col, &id) in ids.iter().enumerate() {
                    let y = y0 + (col as f64) * pitch;
                    balls.push(BallState::resting(id, x, y, r));
                }
            }
        }
    }

    balls
}
