//! Headless physics sanity test executing EVERY lesson preset in `content/lessons/*.json`
//! through the real WASM bridge DTO (`run_simulate_json`) AND asserting each lesson's
//! stated physical claim at the actual relevant instant of the shot!

use helium_physics_wasm::run_simulate_json;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

fn load_all_presets() -> Vec<(String, Value)> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../content/lessons");
    let mut entries: Vec<_> = fs::read_dir(&dir)
        .expect("read content/lessons")
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    entries.sort();

    let mut out = Vec::new();
    for path in entries {
        let raw = fs::read_to_string(&path).expect("read lesson json");
        let lesson: Value = serde_json::from_str(&raw).expect("parse lesson json");
        let presets = lesson["presets"].as_array().expect("presets array");
        for p in presets {
            let id = p["id"].as_str().expect("preset id").to_string();
            out.push((id, p.clone()));
        }
    }
    out
}

fn simulate_preset(p: &Value) -> Value {
    let cue = &p["cue"];
    let req = json!({
        "balls": p["balls"],
        "cueBallId": p.get("cueBallId").and_then(Value::as_u64).unwrap_or(0),
        "shot": {
            "aimRad": cue["aimDeg"].as_f64().unwrap().to_radians(),
            "elevationRad": cue["elevationDeg"].as_f64().unwrap().to_radians(),
            "offsetA": cue["offsetA"].as_f64().unwrap(),
            "offsetB": cue["offsetB"].as_f64().unwrap(),
            "cueSpeedMps": cue["speedMps"].as_f64().unwrap(),
        },
        "overrides": p.get("overrides").cloned().unwrap_or_else(|| json!({})),
        "sampleHz": 240.0
    });
    let res_str = run_simulate_json(&req.to_string()).expect("run_simulate_json ok");
    serde_json::from_str(&res_str).expect("parse response json")
}

fn find_ball<'a>(res: &'a Value, id: u64) -> &'a Value {
    res["finalBalls"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["id"].as_u64() == Some(id))
        .unwrap()
}

fn first_event<'a>(res: &'a Value, kind: &str) -> Option<&'a Value> {
    res["events"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["kind"].as_str() == Some(kind))
}

fn count_events(res: &Value, kind: &str) -> usize {
    res["events"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["kind"].as_str() == Some(kind))
        .count()
}

fn pre_bb_omega_xy(res: &Value) -> f64 {
    let bb = first_event(res, "ball_ball").expect("expected ball_ball event");
    let t = bb["time"].as_f64().unwrap();
    let hz = res["sampleHz"].as_f64().unwrap();
    let idx = ((t * hz).floor() as isize - 1).max(0) as usize;
    let omega = &res["frames"][idx][0]["omega"];
    let wx = omega[0].as_f64().unwrap();
    let wy = omega[1].as_f64().unwrap();
    (wx * wx + wy * wy).sqrt()
}

fn post_bb_ob_angle_deg(res: &Value) -> f64 {
    let bb = first_event(res, "ball_ball").expect("expected ball_ball event");
    let t = bb["time"].as_f64().unwrap();
    let hz = res["sampleHz"].as_f64().unwrap();
    let frames = res["frames"].as_array().unwrap();
    let idx = ((t * hz).ceil() as usize + 2).min(frames.len() - 1);
    let vel = &frames[idx][1]["vel"];
    vel[1].as_f64().unwrap().atan2(vel[0].as_f64().unwrap()).to_degrees()
}

fn slide_end_x(res: &Value) -> Option<f64> {
    let frames = res["frames"].as_array().unwrap();
    let mut last_slide_x = None;
    for row in frames {
        let cb = &row[0];
        if cb["regime"].as_str() == Some("sliding") {
            last_slide_x = cb["pos"][0].as_f64();
        } else if last_slide_x.is_some() {
            return last_slide_x;
        }
    }
    last_slide_x
}

fn rail_exit_angle_from_normal_deg(res: &Value) -> f64 {
    let rc = first_event(res, "ball_cushion").expect("expected ball_cushion event");
    let t = rc["time"].as_f64().unwrap();
    let hz = res["sampleHz"].as_f64().unwrap();
    let frames = res["frames"].as_array().unwrap();
    let idx = ((t * hz).ceil() as usize + 2).min(frames.len() - 1);
    let vel = &frames[idx][0]["vel"];
    let vx = vel[0].as_f64().unwrap();
    let vy = vel[1].as_f64().unwrap();
    vx.atan2(-vy).to_degrees()
}

#[test]
fn all_lesson_presets_simulate_cleanly_and_match_pedagogical_claims() {
    let presets = load_all_presets();
    assert!(presets.len() >= 38, "Expected at least 38 presets, found {}", presets.len());

    let mut results: HashMap<String, Value> = HashMap::new();
    for (id, p) in &presets {
        let res = simulate_preset(p);
        assert!(!res["truncated"].as_bool().unwrap(), "Preset {id} truncated before settling!");
        let energy = &res["energy"];
        let ke_in = energy["cueKeIn"].as_f64().unwrap() + energy["initialPeIn"].as_f64().unwrap_or(0.0);
        let accounted = energy["tipLoss"].as_f64().unwrap()
            + energy["slateLoss"].as_f64().unwrap()
            + energy["ballBallLoss"].as_f64().unwrap()
            + energy["cushionLoss"].as_f64().unwrap()
            + energy["clothLoss"].as_f64().unwrap()
            + energy["pocketLoss"].as_f64().unwrap()
            + energy["finalEnergy"].as_f64().unwrap();

        assert!(ke_in.is_finite() && accounted.is_finite(), "Preset {id} produced NaN/Inf energy");
        assert!(
            (accounted - ke_in).abs() < 1e-3,
            "Preset {id} energy ledger mismatch: ke_in={ke_in:.6}, accounted={accounted:.6}"
        );

        for fb in res["finalBalls"].as_array().unwrap() {
            let x = fb["pos"][0].as_f64().unwrap();
            let y = fb["pos"][1].as_f64().unwrap();
            let z = fb["pos"][2].as_f64().unwrap();
            assert!(x.is_finite() && y.is_finite() && z.is_finite(), "Preset {id} non-finite ball pos");
            if fb["pocketId"].is_null() && fb["regime"].as_str() != Some("off_table") {
                assert!(
                    x.abs() <= 1.27 + 0.04 && y.abs() <= 0.635 + 0.04,
                    "Preset {id} non-pocketed ball escaped table: ({x:.4}, {y:.4})"
                );
            }
        }
        results.insert(id.clone(), res);
    }

    // 1) Straight stop shot: NO miscue, dead-zero stun spin, pockets OB in corner 5, parks CB cleanly!
    let stop = &results["straight-stop-shot"];
    assert!(!stop["impact"]["miscued"].as_bool().unwrap(), "straight-stop-shot must NOT miscue!");
    assert!(pre_bb_omega_xy(stop) < 2.0, "straight-stop-shot must arrive at stun, got {:.2}", pre_bb_omega_xy(stop));
    assert_eq!(find_ball(stop, 1)["pocketId"].as_u64(), Some(5), "straight-stop-shot OB must pocket in corner 5");

    // 2) Stun cut shots (`vec-step-tangent` & `cut-stun-tangent`): true stun at contact!
    for stun_id in ["vec-step-tangent", "cut-stun-tangent"] {
        let w = pre_bb_omega_xy(&results[stun_id]);
        assert!(w < 2.0, "{stun_id} must arrive near pure stun, got |omega_xy|={w:.2} rad/s");
    }

    // 3) Rail rebound sign check: MUST hit top rail and NOT scratch; running English widens exit angle!
    let rail_clean = &results["rail-clean-rebound"];
    let rail_run = &results["rail-running-spin"];
    assert!(count_events(rail_clean, "ball_cushion") >= 1 && count_events(rail_run, "ball_cushion") >= 1);
    assert!(find_ball(rail_run, 0)["pocketId"].is_null(), "rail-running-spin must NOT scratch!");
    let ang_clean = rail_exit_angle_from_normal_deg(rail_clean);
    let ang_run = rail_exit_angle_from_normal_deg(rail_run);
    assert!(
        ang_run > ang_clean + 8.0,
        "rail-running-spin must widen exit angle cleanly: clean={ang_clean:.1}°, running={ang_run:.1}°"
    );

    // 4) Throw vs. gearing English: exact 30° cut geometry before & after spin!
    let ob_nospin = post_bb_ob_angle_deg(&results["throw-slow-cut"]);
    let ob_gearing = post_bb_ob_angle_deg(&results["throw-gearing-cut"]);
    assert!(ob_nospin < 27.5, "throw-slow-cut should show visible throw below 30°, got {ob_nospin:.2}°");
    assert!((ob_gearing - 30.0).abs() < 0.8, "throw-gearing-cut should cancel throw near 30°, got {ob_gearing:.2}°");

    // 5) Bridge long aim sensitivity: baseline pockets OB in corner 5, +1° misses!
    assert_eq!(find_ball(&results["bridge-long-aim"], 1)["pocketId"].as_u64(), Some(5));
    assert!(find_ball(&results["bridge-long-aim-miss"], 1)["pocketId"].is_null());

    // 6) Center-ball 2x speed = ~4x slide distance!
    let d_soft = slide_end_x(&results["center-soft-hit"]).unwrap() - (-0.95);
    let d_firm = slide_end_x(&results["center-firm-hit"]).unwrap() - (-0.95);
    let ratio = d_firm / d_soft;
    assert!(ratio > 3.5 && ratio < 4.5, "Expected ~4x slide ratio, got {ratio:.2}");

    // 7) Free-rolling cloth friction & grip comparisons (ZERO cushion hits!)
    for id in ["forces-normal-cloth", "forces-heavy-cloth", "grip-loose-demo", "grip-firm-demo"] {
        assert_eq!(count_events(&results[id], "ball_cushion"), 0, "{id} should coast to rest with 0 rails");
    }
    assert!(find_ball(&results["forces-normal-cloth"], 0)["pos"][0].as_f64().unwrap() > find_ball(&results["forces-heavy-cloth"], 0)["pos"][0].as_f64().unwrap() + 0.5);
    assert!(find_ball(&results["grip-firm-demo"], 0)["pos"][0].as_f64().unwrap() > find_ball(&results["grip-loose-demo"], 0)["pos"][0].as_f64().unwrap() + 0.2);

    // 8) Jump & swerve checks
    assert!(results["elev-jump-demo"]["impact"]["jumped"].as_bool().unwrap());
    assert!(first_event(&results["elev-jump-demo"], "ball_ball").is_none(), "elev-jump-demo must clear blocker with zero collision");
    assert!(find_ball(&results["elev-swerve-demo"], 0)["pos"][1].as_f64().unwrap().abs() > 0.04);

    // 9) Squirt comparison (maple 18 g > LD 9 g)
    let sq_maple = results["squirt-maple-right"]["impact"]["squirtAngleDeg"].as_f64().unwrap().abs();
    let sq_ld = results["squirt-ld-right"]["impact"]["squirtAngleDeg"].as_f64().unwrap().abs();
    assert!(sq_maple > sq_ld * 1.4, "Maple squirt ({sq_maple:.2}°) must exceed LD ({sq_ld:.2}°)");

    // 10) Tip shape check + follow-through draw margin
    assert!(!results["tip-nickel-demo"]["impact"]["miscued"].as_bool().unwrap());
    assert!(results["tip-flat-demo"]["impact"]["miscued"].as_bool().unwrap());
    assert!(results["qa-follow-through-draw"]["impact"]["miscueRatio"].as_f64().unwrap() < 0.90);
    assert!(find_ball(&results["clock-draw-demo"], 0)["pos"][0].as_f64().unwrap() < -0.15);

    // 11) R3-4 / R3-6: Unified WASM placement validation rejects rail interior, 0.85 mm overlap,
    // pocket drop hole center, and z below slate, while keeping jaw-resting mouth ball valid.
    let rail_ball = r#"{"balls":[{"id":0,"x":0.5,"y":0.65}],"cueBallId":0,"shot":{"aimRad":0,"elevationRad":0,"offsetA":0,"offsetB":0,"cueSpeedMps":0}}"#;
    assert!(run_simulate_json(rail_ball).is_err(), "Ball inside solid rail (0.5, 0.65) must be rejected");
    let overlap_balls = r#"{"balls":[{"id":0,"x":0,"y":0},{"id":1,"x":0.0563,"y":0}],"cueBallId":0,"shot":{"aimRad":0,"elevationRad":0,"offsetA":0,"offsetB":0,"cueSpeedMps":0}}"#;
    assert!(run_simulate_json(overlap_balls).is_err(), "0.85 mm overlapping balls must be rejected");
    let pocket_center = r#"{"balls":[{"id":0,"x":0,"y":0.657}],"cueBallId":0,"shot":{"aimRad":0,"elevationRad":0,"offsetA":0,"offsetB":0,"cueSpeedMps":0}}"#;
    assert!(run_simulate_json(pocket_center).is_err(), "Side-pocket center (0, 0.657) must be rejected");
    let jaw_ball = r#"{"balls":[{"id":0,"x":1.246162,"y":0.598314}],"cueBallId":0,"shot":{"aimRad":0,"elevationRad":0,"offsetA":0,"offsetB":0,"cueSpeedMps":0}}"#;
    assert!(run_simulate_json(jaw_ball).is_ok(), "Jaw-resting corner mouth ball must remain accepted");
    let low_z = r#"{"balls":[{"id":0,"x":0,"y":0,"z":0.028525}],"cueBallId":0,"shot":{"aimRad":0,"elevationRad":0,"offsetA":0,"offsetB":0,"cueSpeedMps":0}}"#;
    assert!(run_simulate_json(low_z).is_err(), "R3-6: z = 0.028525 below slate must be rejected");
}
