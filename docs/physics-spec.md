# helium-biliards — Physics Specification (Lab-Grade Core)

> **Status:** Living mathematical specification — synced to `crates/physics-core/src/types.rs`.  
> **Implementation target:** Rust compiled to WebAssembly (`f64`), running inside a dedicated Web Worker (`D-012`), validated with automated `cargo test` regression suites against published billiards physics literature.

---

## 1. Design Principles

1. **SI units everywhere internally.** Meters (`m`), kilograms (`kg`), seconds (`s`), radians (`rad`), Newtons (`N`), Joules (`J`). Convert to inches/mph/degrees only at the UI display layer.
2. **Event-driven + exact closed-form where possible.** Between collisions, balls follow exact analytical equations (sliding, rolling, spinning-in-place, or ballistic flight). We solve exact event times instead of taking blind fixed-timestep guesses that miss fast collisions or smear sliding→rolling transitions.
3. **Strict determinism.** Use `f64` everywhere and avoid platform-dependent transcendentals (use a pure-Rust math crate such as `libm` if cross-browser bit-identity is required). In online multiplayer, pair live shot-input replay with authoritative post-shot settled-state sync so drift can never corrupt a match.
4. **Honest modeling boundaries.** Where an analytical/rigid-body model accurately reproduces lab measurements, document the exact equation and reference. Where a human factor (e.g., grip firmness, bridge steadiness) lacks a single universal constant, expose it explicitly as a **modeled effective parameter** rather than pretending it is a fundamental physical law.
5. **Immutable shot records.** Every simulation run produces a compact sequence of analytical motion segments + collision impulse events. This makes **slow-motion**, **frame-by-frame scrubbing**, **live energy/spin graphs**, and **A/B ghost-shot comparisons** virtually free.

---

## 2. Coordinate System & Conventions

Right-handed Cartesian coordinate system centered on the **slate playing surface**:

- **`+x`**: along the table **length**, pointing from the **head** (break end) toward the **foot** (rack end).
  - Range on 9 ft table: `[-L/2, +L/2]` = `[-1.270 m, +1.270 m]`.
- **`+y`**: across the table **width**, pointing left when standing at the head looking toward the foot (right-hand rule with `+z` up).
  - Range on 9 ft table: `[-W/2, +W/2]` = `[-0.635 m, +0.635 m]`.
- **`+z`**: straight **up** perpendicular to the slate bed.
  - A resting ball has center height `z = R`.
- **Linear state of ball `i`:** position `r = (x, y, z)`, velocity `v = (vx, vy, vz)`.
- **Angular state of ball `i`:** angular velocity `ω = (ωx, ωy, ωz)` in world frame (rad/s).
  - Point-of-contact velocity on the slate (bottom of ball, offset `(0, 0, -R)`):
    `u = v_xy + ω × (0, 0, -R) = (vx - R·ωy, vy + R·ωx)`
  - Pure rolling condition: `u = (0, 0)` (no slip against the cloth).

*(A helper maps `(x, y)` to/from table diamond coordinates for calculators and educational overlays.)*

---

## 3. Default 9 ft Regulation Table & Equipment Baseline

All values live in serializable data presets (nothing hardcoded in the solver).

| Parameter | Symbol | Default (9 ft WPA/BCA-class) | Notes |
|---|---:|---:|---|
| Playing length (nose to nose) | `L` | `2.540 m` (100 in) | Exact 2:1 ratio |
| Playing width (nose to nose) | `W` | `1.270 m` (50 in) | Exact 2:1 ratio |
| Ball radius | `R` | `0.028575 m` (2.25 in dia / 2) | Standard American pool ball |
| Ball mass | `m` | `0.170 kg` (6.0 oz) | Phenolic resin (regulation range 156–170 g) |
| Ball moment of inertia | `I` | `(2/5) m R²` | Solid uniform sphere (`≈ 5.55 × 10⁻⁵ kg·m²`) |
| Gravitational acceleration | `g` | `9.80665 m/s²` | Standard gravity |
| Cushion nose height | `h_c` | `0.635 · (2R) ≈ 0.03629 m` (1.429 in) | Standard ~63.5% of ball diameter (adjustable for K-66/K-55) |
| Sliding friction (ball–cloth) | `μ_s` | `0.20` | Worsted baseline (tunable ~0.15–0.30) |
| Rolling resistance (ball–cloth) | `μ_r` | `0.010` | Worsted baseline (tunable ~0.006–0.025) |
| Spin-decay friction (ball–cloth) | `μ_sp` | `0.044` | Effective vertical-spin deceleration `α_z = -(5 μ_sp g / (2 R)) · sgn(ωz)` (calibrated to cloth contact patch) |
| Ball–ball restitution | `e_bb` | `0.94` | Phenolic resin baseline (tunable ~0.90–0.98) |
| Ball–ball friction (static / dynamic / decay) | `μ_bb(v)` | `0.095` / `0.035` / `1.5 m/s` | Velocity-dependent `μ_d + (μ_s - μ_d)·exp(-v/v_d)` for throw attenuation |
| Ball–slate restitution | `e_bs` | `0.50` | Slate + cloth compressed bounce for jumps/hops |
| Ball–slate friction | `μ_bs` | `0.20` | Used during oblique airborne impact |
| Cushion restitution (base / speed loss / min) | `e_c(v_n)` | `0.86` / `0.025 (m/s)⁻¹` / `0.55` | Clamped to `[0.55, 0.96]`; `64` differential impulse sub-steps |
| Cushion rubber friction | `μ_c` | `0.14` | Running vs. check English & spin reversal along rail nose |
| Standard cue mass | `M_cue` | `0.539 kg` (19 oz) | Tunable 17–21 oz (plus break cues) |
| Cue front-end mass (squirt) | `m_e` | `0.018 kg` (LD: `0.009 kg`) | Low-deflection vs. standard maple shaft preset |
| Default tip radius / curvature | `r_tip` / `R_tip` | `0.0065 m` / `0.0105 m` | 13 mm dia, nickel crown (dime ≈ `0.0091 m`, flat ≥ `0.050 m`), `e_tip = 0.72` |
| Tip–ball friction (chalked static / kinetic) | `μ_t,s` / `μ_t,k` | `0.60` / `0.18` | Unchalked preset: `0.15` / `0.08` |
| Human coupling defaults | `grip` / `bridge` | `0.50` / `0.22 m` | Modeled effective mass multiplier `0.75 + 0.40·grip` (`[0.75..1.15]`) |
| Corner / side pocket mouth | `w_c` / `w_s` | `0.1143 m` / `0.1270 m` | Pro-cut 9 ft (4.5 in / 5.0 in) |
| Corner / side drop radius & shelf offset | `r_drop` / `off` | `0.064 m` (`+0.015`) / `0.066 m` (`+0.022`) | Outward pocket center offset past cushion nose line |

*Pocket geometry (corner & side mouth widths, facing jaw angles, shelf depth, drop rim)* lives in `TableSpec` so 7 ft / 8 ft and league-cut variants remain pure data presets.

---

## 4. Layer 1 — Cue-to-Ball Impact & Human Mechanics

Inputs for a shot:
- Horizontal aim angle `φ` (in `xy` plane)
- **Cue elevation angle `θ`** (angle above horizontal, `0°` = level, `0°..~85°` for jumps/massé)
- Tip contact offset `(a, b)` in the cue's cross-sectional plane (normalized to `R` or in mm: `a` = horizontal English, `b` = vertical follow/draw)
- Pre-impact cue speed `V_c`
- Equipment parameters: cue total mass `M_c`, cue effective end-mass `m_e`, tip radius/curvature/hardness, chalk friction `μ_t`
- Human coupling modifiers: **grip firmness** & **bridge length/stability** (documented explicitly as effective mass/pivot coupling + optional dispersion cone in game/drill modes; zero randomness when inspecting pure physics in Sandbox unless toggled on!)

Key physical behaviors computed at impact:
1. **3D contact geometry & offset limit:** Intersect the spherical/curved tip with the cue ball sphere along the elevated cue axis to obtain the exact contact point `p_c` and surface normal `n`. This naturally accounts for **cue elevation shifting the usable contact region** (e.g., why jumping requires hitting high-back/downward through center rather than "scooping under").
2. **Miscue threshold (friction cone):** Let `α` be the angle between the cue shaft vector and the inward ball surface normal `n` at contact. No-slip contact requires `tan(α) ≤ μ_t` (with tip-curvature compliance modifying the effective limit slightly). When violated:
   - **Miscue triggers authentically:** tangential impulse caps at kinetic friction `μ_t,k · J_n`, transferring drastically reduced linear speed, erratic glance/spin, and a visible slip vector + audio cue.
3. **Linear & angular impulse (Alciatore / Shepard / Cross style):**
   - Solve coupled rigid-body impulse along the cue frame accounting for cue mass `M_c`, ball mass `m`, moment of inertia `I = (2/5)mR²`, and cue tip offset `(a, b)`.
   - Yields immediate post-impact linear velocity `v₀` and 3-axis angular velocity `ω₀`.
   - For **level center-ball hits**, reduces exactly to elastic/partially elastic collinear impulse `v₀ = ((1 + e_tip) · M_c / (M_c + m)) · V_c`.
4. **Squirt / cue-ball deflection (lateral tip-end mass model):**
   - Off-center impact induces lateral deflection angle `ψ` opposite the tip offset (`a`).
   - Governed by the ratio of effective shaft front-end mass `m_e` to ball mass `m` and offset `a/R` (low-deflection shafts reduce `m_e`, reducing `ψ` — reproducing real shaft comparisons).
5. **Elevated strikes & slate impulse (hops / jump shots / massé):**
   - When `θ > 0`, the cue imparts a downward `-z` velocity component `vz₀`.
   - Rather than dropping `vz₀` immediately, the ball undergoes an immediate **ball–slate oblique collision** (`e_bs`, `μ_bs`): gentle elevations damp straight out to `vz ≈ 0` (contributing slightly to cloth indentation/friction), while steep elevations with sufficient speed launch the ball airborne (`vz > 0`) for true **jump shots**!
   - Side offset combined with elevation produces a tilted `ω₀` with a strong horizontal component **along** the line of travel — generating lateral cloth slip and friction causing **swerve and massé**!

---

## 5. Layer 2 — Continuous Motion on Slate & Cloth

Between collision events, every ball is in exactly one analytical motion state:

| State | Condition | Governing Dynamics |
|---|---|---|
| **Stationary** | `‖v_xy‖ = 0` and `‖ω‖ = 0` | Remains at rest until struck |
| **Spinning in place** | `‖v_xy‖ = 0`, `ωz ≠ 0` | Linearly decelerates `ωz` under cloth spin torque until `ωz = 0` |
| **Sliding** | `z = R`, `vz = 0`, `‖u‖ > 0` | Constant opposing friction `a_xy = -μ_s g û`, torque `τ_xy = R × (-m μ_s g û)`, spin-z decay `α_z = -5 μ_sp g / (2 R) · sgn(ωz)` (exact parabolic trajectory; exact time to transition `t_roll = 2‖u₀‖ / (7 μ_s g)`) |
| **Rolling** | `z = R`, `vz = 0`, `‖u‖ = 0` | Pure rolling deceleration `a_xy = -μ_r g v̂_xy`, coupled `ω_xy` decay preserving `u = 0`, independent `ωz` decay |
| **Airborne** | `z > R` or `vz > 0` | Ballistic gravity `z(t) = z₀ + vz₀ t - ½ g t²` (optional quadratic air drag for lab completeness on hard jumps), constant `ω` in flight |

*Exact analytical check:* For a **level stun shot** (`ω₀ = 0`, speed `v₀`), sliding transitions to rolling at `t = 2v₀ / (7 μ_s g)`, distance `d = 12 v₀² / (49 μ_s g)`, at rolling speed `(5/7) v₀`. This is an exact closed-form test case!

*(Small subtlety to verify in implementation: rolling spin-z decay torque uses a realistic contact patch radius `r_patch` [or equivalent `μ_sp` calibration against measured spin-decay times], keeping vertical-axis spin independent of rolling deceleration so long-table English decays accurately.)*

---

## 6. Layer 3 — Collisions & Energy Distribution

### 6.1 Ball–Ball Collision (Throw & Gear Effect)
- Exact continuous collision detection (root-finding on `‖r_i(t) - r_j(t)‖² = (2R)²`, handles airborne balls in full 3D too!).
- Along the line of centers `n`: elastic/partially elastic impulse with restitution `e_bb`.
- Tangential plane at contact: relative surface velocity `v_t` (combining both cut-angle transverse motion **and** both balls' surface velocities from `ω_i, ω_j`).
- Apply **dynamic/static Coulomb friction** clamped to `μ_bb · J_n`:
  - Naturally produces **cut-induced throw** (peaking around moderate cut angles, decreasing at high impact speed when using speed-dependent `μ_bb(v)` from Alciatore/Shepard measurements).
  - Naturally produces **spin-induced throw** (English transferring opposite spin + side deflection to the object ball).
  - Naturally produces **gearing English** (zero tangential slip → zero throw!).
- Track exact energy before/after (`ΔKE_trans`, `ΔKE_rot`, dissipated heat/sound loss) for the **Energy Distribution** educational view.

### 6.2 Ball–Cushion Collision (Mathavan-Class 3D Model)
- Simple 2D angle reflection is **not** acceptable for lab-grade billiards.
- Implement a **3D cushion-nose contact model** (following **Mathavan, Jackson & Parkin, 2010** — differential/sub-stepped contact impulse over the cushion compression duration at height `h_c ≈ 0.635 · (2R)`):
  - Accounts for the **elevated cushion nose contact point** (creating top/backspin & downward slate reaction during rebound!).
  - Captures **stick vs. slip** tangential behavior along the cushion rail (running vs. check English, spin reversal).
  - Supports **speed-dependent normal restitution `e_c(v_n)`** (lower normal restitution alone would widen the exit angle relative to the normal, so real hard-bank shortening arises from the combined action of deeper rubber compression, tangential cushion friction `μ_c`, and spin!).
  - Couples with slate normal friction during rail contact so vertical launch/hop off steep banks works physically.
- Same analytical/sub-stepped approach applies to rounded **pocket jaw facings** (angled rubber lips), which is crucial for realistic rattles and jawing!

### 6.3 Ball–Slate Collision (Bounces & Jump Shots)
- Triggered when an airborne ball reaches `z = R` with `vz < 0`.
- Apply normal restitution `e_bs` and tangential friction `μ_bs` at contact point `(0, 0, -R)` against the moving surface velocity `u`.
- When post-bounce `vz` falls below a small rest threshold (e.g. `0.02 m/s`), clamp to slate contact and enter **Sliding** or **Rolling**.

### 6.4 Pocket Geometry & Drop
- Each pocket is defined by exact nose jaws, facing angles, slate shelf cut, and semicircular pocket drop rim.
- A ball drops once its center crosses past the slate shelf edge (unsupported by the bed) and falls into the pocket mouth — capturing authentic **shelf rattles** and **hung-in-jaw** balls on tight cuts.

---

## 7. Inverse Solvers (Calculators & Positioning Guide)

All three interactive tools run in the **Rust/WASM Web Worker** so the UI stays 60+ fps while searching:

1. **Shot Calculator (CB → OB → Pocket):**
   - **Baseline:** Exact geometric ghost-ball position, cut angle, and ideal aim line.
   - **Physics-adjusted:** Fast iterative solver shooting forward through Layer 1–3 to compensate for **cut-induced throw**, **spin-induced throw** (given chosen tip offset), **squirt/deflection**, **swerve**, and verifying **ball/rail clearances**.
   - **Display:** Overlay *both* geometric and physics-adjusted lines + explain *why* they differ (respecting the Plain / Practical / Technical toggle).

2. **Wall Shot Calculator (CB → Rail → Pocket):**
   - **Baseline:** Geometric reflection across the virtual cushion nose line (NOT the rail edge — accounting for ball radius `R`!).
   - **Physics-adjusted:** Forward search optimizing aim angle for the selected speed, tip offset, and cushion compression/throw model (plus optional check for **double-kiss / obstacle clearance**).

3. **Cue Ball Positioning Guide (Target `(x, y)`):**
   - **Multi-route search:** Samples a structured grid of candidate shot types (stun/level, follow, draw, 1-rail, optional 2-rail) → scores error distance to target `(x, y)` → refines best candidates locally (Nelder-Mead / Powell) in WASM.
   - **Output:** Ranks **multiple distinct valid ways** to leave the cue ball there (e.g., *"Soft draw"*, *"Firm stun + 1 rail"*, *"Natural follow"*), with sensitivity margin (showing which option is *most forgiving* of slight speed/tip error!).

---

## 8. Automated Physics Validation Targets (`cargo test`)

Every physics model milestone must pass automated quantitative tests before UI work builds on top of it:

1. **Energy & momentum ledger:** No collision ever *creates* kinetic + rotational energy; total mechanical energy (KE + rotational KE + gravitational PE during airborne arcs) monotonically decreases across collisions and cloth friction; collinear ball-ball with `e_bb = 1, μ_bb = 0` conserves both momentum and KE to `< 1e-12`.
2. **Exact sliding → rolling law:** Level center-ball shot reaches pure rolling at `t = 2v₀ / (7 μ_s g)`, distance `12 v₀² / (49 μ_s g)`, speed `(5/7) v₀`.
3. **Stun 90° & Rolling ~30° rules:** A cue ball arriving at **stun** (zero topspin/backspin) leaves perpendicular (90°) to the center-to-center normal `n` under ideal elastic frictionless contact; a naturally rolling cue ball deflects **from its incoming arrival direction** by `θ_def = atan(sinφ·cosφ / (sin²φ + 2/5))`, peaking at ~33.75° near `φ ≈ 28.1°` (~26.3° forward past the 90° tangent line on a 30° half-ball cut).
4. **Miscue threshold:** Tip offset stays grip-locked just below `tan(α) = μ_t` and miscues cleanly just above, dropping transferred speed sharply; unchalked `μ_t` miscues far closer to center than chalked `μ_t`.
5. **Squirt scaling:** Larger front-end mass `m_e` produces proportionally larger deflection angle `ψ` for identical offset; low-deflection shaft preset clearly reduces `ψ`.
6. **Throw curves:** Cut-induced throw peaks around moderate cuts (~20°–35°) and drops with higher speed; applying gearing English cancels cut-induced throw to near zero.
7. **Cushion rebound physics:** Running English widens rebound angle & preserves/increases speed; check English narrows rebound angle & kills speed; high-speed straight-in bank loses more relative speed (lower effective `e_c`) than a soft bank.
8. **Swerve / massé:** Elevated strike + sidespin bends the trajectory monotonically toward the spin side; level strike (`θ = 0°`) with pure sidespin stays straight (zero swerve!).
9. **Jump shot physics:** Steep elevation (`θ ≈ 35°–45°`) into a level ball clears a blocker ball via elastic slate bounce without passing through the slate; low elevation does not launch.
10. **Replay determinism:** Re-running any recorded shot input produces identical final positions & velocities across repeated runs.

---

## 9. Literature References to Calibrate Against

- **Alciatore, D. G. ("Dr. Dave")** — *The Illustrated Principles of Pool and Billiards* & online Technical Proofs (TP A.x / B.x / C.x series — cue-ball deflection, throw curves, 30° rule, miscue limit, jump/massé, energy losses).
- **Mathavan, S., Jackson, M. R., & Parkin, R. M. (2010)** — *"A theoretical analysis of billiard ball dynamics under cushion impacts"*, Proc. IMechE Part C (3D cushion-nose impact model).
- **Marlow, W. C. (1995)** — *The Physics of Pocket Billiards* (classical rigid-body collisions, friction, cloth dynamics).
- **Shepard, R. (1997)** — *Amateur Physics for the Amateur Pool Player* (squirt, end-mass, throw, cloth/cushion models).
- **Cross, R.** — Experimental ball–tip and cushion impact papers (tip contact time, friction coefficients, bounce restitution).
