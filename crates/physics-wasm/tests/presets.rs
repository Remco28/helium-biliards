//! Headless physics sanity test executing EVERY lesson preset in `content/lessons/*.json`
//! through the real WASM bridge DTO (`run_simulate_json`).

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
        "sampleHz": 120.0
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

#[test]
fn all_lesson_presets_simulate_cleanly_and_conserve_energy() {
    let presets = load_all_presets();
    assert!(presets.len() >= 30, "Expected at least 30 presets, found {}", presets.len());

    let mut results: HashMap<String, Value> = HashMap::new();
    for (id, p) in &presets {
        let res = simulate_preset(p);
        let energy = &res["energy"];
        let ke_in = energy["cueKeIn"].as_f64().unwrap();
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
            if fb["pocketId"].is_null() {
                assert!(
                    x.abs() <= 1.27 + 0.04 && y.abs() <= 0.635 + 0.04,
                    "Preset {id} non-pocketed ball escaped table: ({x:.4}, {y:.4})"
                );
            }
        }
        results.insert(id.clone(), res);
    }

    // Specific pedagogical sanity checks so lesson prose never contradicts physics!
    let stop_cb = find_ball(&results["straight-stop-shot"], 0);
    let follow_cb = find_ball(&results["straight-follow-shot"], 0);
    let rail_clean = &results["rail-clean-rebound"];
    let rail_run = &results["rail-running-spin"];
    let d_soft = slide_end_x(&results["center-soft-hit"]).unwrap() - (-0.95);
    let d_firm = slide_end_x(&results["center-firm-hit"]).unwrap() - (-0.95);
    let swerve_y = find_ball(&results["elev-swerve-demo"], 0)["pos"][1].as_f64().unwrap();
    let sq_maple = results["squirt-maple-right"]["impact"]["squirtAngleDeg"].as_f64().unwrap();
    let sq_ld = results["squirt-ld-right"]["impact"]["squirtAngleDeg"].as_f64().unwrap();
    let v_loose = results["grip-loose-demo"]["impact"]["rawBallSpeedMps"].as_f64().unwrap();
    let v_firm = results["grip-firm-demo"]["impact"]["rawBallSpeedMps"].as_f64().unwrap();
    let draw_cb = find_ball(&results["clock-draw-demo"], 0)["pos"][0].as_f64().unwrap();
    let tip_n = &results["tip-nickel-demo"]["impact"];
    let tip_f = &results["tip-flat-demo"]["impact"];
    let follow_max_x = results["straight-follow-shot"]["frames"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row[0]["pos"][0].as_f64().unwrap())
        .fold(f64::NEG_INFINITY, f64::max);
    let rail_clean_x = find_ball(rail_clean, 0)["pos"][0].as_f64().unwrap();
    let rail_run_x = find_ball(rail_run, 0)["pos"][0].as_f64().unwrap();
    eprintln!(
        "stop_x={:.3} follow_x={:.3} (max={:.3}) | rail_clean_x={:.3} rail_run_x={:.3} | d_soft={:.3} d_firm={:.3} ratio={:.2} | jump={} swerve_y={:.3} | sq_maple={:.2} sq_ld={:.2} | nickel=({}, {:.2}) flat=({}, {:.2}) | v_loose={:.3} v_firm={:.3} | draw_x={:.3}",
        stop_cb["pos"][0].as_f64().unwrap(),
        follow_cb["pos"][0].as_f64().unwrap(),
        follow_max_x,
        rail_clean_x,
        rail_run_x,
        d_soft,
        d_firm,
        d_firm / d_soft,
        results["elev-jump-demo"]["impact"]["jumped"].as_bool().unwrap(),
        swerve_y,
        sq_maple,
        sq_ld,
        tip_n["miscued"].as_bool().unwrap(),
        tip_n["miscueRatio"].as_f64().unwrap(),
        tip_f["miscued"].as_bool().unwrap(),
        tip_f["miscueRatio"].as_f64().unwrap(),
        v_loose,
        v_firm,
        draw_cb,
    );

    assert!(
        (stop_cb["pos"][0].as_f64().unwrap() - (0.10 - 0.05715)).abs() < 0.12,
        "straight-stop-shot should park near impact, got x={:.4}",
        stop_cb["pos"][0].as_f64().unwrap()
    );

    assert!(
        follow_max_x > stop_cb["pos"][0].as_f64().unwrap() + 0.35,
        "straight-follow-shot must chase forward well past stop shot (max={follow_max_x:.3})"
    );

    // Rail rebound sign check: running English MUST exit farther down +x than clean rebound!
    assert!(
        rail_run_x > rail_clean_x + 0.10,
        "rail-running-spin MUST widen rebound (+x) vs clean rebound! got clean={rail_clean_x:.4}, running={rail_run_x:.4} — check offsetA sign!"
    );

    // Center-ball 2x speed = 4x slide distance!
    let ratio = d_firm / d_soft;
    assert!(
        ratio > 3.4 && ratio < 4.6,
        "center-firm-hit (2x speed) should slide ~4x farther than center-soft-hit, got ratio={ratio:.2} (soft={d_soft:.3}m, firm={d_firm:.3}m)"
    );

    // Jump & swerve checks
    assert!(results["elev-jump-demo"]["impact"]["jumped"].as_bool().unwrap(), "elev-jump-demo must jump!");
    assert!(swerve_y.abs() > 0.04, "elev-swerve-demo must bend laterally, got y={swerve_y:.4}");

    // Squirt comparison (maple > LD)
    assert!(sq_maple.abs() > sq_ld.abs() * 1.4, "Maple squirt ({sq_maple:.2}°) must greatly exceed LD ({sq_ld:.2}°)");

    // Tip shape check: nickel grips cleanly; flat worn tip sits at/past miscue limit
    assert!(!tip_n["miscued"].as_bool().unwrap(), "tip-nickel-demo must grip cleanly");
    assert!(
        tip_f["miscueRatio"].as_f64().unwrap() > 0.95,
        "tip-flat-demo should sit near/past miscue threshold, got {}",
        tip_f["miscueRatio"]
    );

    // Grip coupling speed comparison
    assert!(v_firm > v_loose * 1.04, "Firm grip ({v_firm:.3}) must exceed loose grip ({v_loose:.3})");

    // Draw demo actually draws backward (final x < impact x = 0.05 - 2R)
    assert!(draw_cb < -0.15, "clock-draw-demo must draw back toward -x, got x={draw_cb:.4}");
}
