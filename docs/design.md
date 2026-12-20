# helium-biliards — Design Document

> **Status:** Early collaborative design (living document).  
> **Timeline:** No deadline — prioritize physical accuracy, clarity, and durable architecture over shortcuts.

---

## 1. Vision & Scope

**helium-biliards** is a comprehensive, 3D, lab-grade billiards training system. Unlike traditional pool games that approximate physics to "feel good," this system teaches the real physics of the game — from how a player's grip, bridge, cue angle, tip, and chalk shape the impact, to how balls slide, roll, swerve, throw, compress cushions, and transfer energy.

- **Focus ratio:** ~80% educational simulator, ~20% game.
- **Initial game family:** Billiards games played in America (e.g., 8-ball, 9-ball, 10-ball, Straight Pool / 14.1, One-Pocket, Bank Pool). Rule sets should be modeled as configurable data/modules so supporting all of them is straightforward.
- **Curriculum scale:** Unlimited sections and lessons. Lessons must be data-driven rather than hardcoded into UI views.

---

## 2. Platform & Deployment

- **Desktop-browser web app:** Built as a static web application targeting desktop browsers, mouse/keyboard input, large viewports, and desktop-class GPU/CPU performance. **Explicitly not mobile-friendly.**
- **Zero-backend hosting:** Runs **100% statically on GitHub Pages** — no application server required for the simulator, lessons, calculators, or multiplayer.
- **No COOP/COEP dependency:** Avoid relying on `SharedArrayBuffer` / custom response headers that GitHub Pages cannot serve natively. Run the Rust/WASM physics worker with standard `postMessage` / transferable `ArrayBuffer`s.

---

## 3. Core Modes & Interactive Tools

### Modes
- **Dedicated Lesson Menu & Two-View Lessons (`D-017`, `D-018`):**
  - No permanent split-pane view. Lessons stay tucked in a clean, spacious Lesson Menu when not needed.
  - **Reading / Concept View (no live 3D table):** Spacious visual page with crisp SVG diagrams, bite-sized prose, callouts, and interactive glossary links.
  - **Interactive Table View (full-viewport 3D table):** Scripted, step-by-step clickable progression (`Back` / `Next`) with per-step preset cameras (freely movable anytime to inspect other angles) and **strictly scoped controls/overlays** (`D-020`) to eliminate information overload (`D-021`).
- **General Sandbox Mode:** Full-viewport 3D table with **all** physics/equipment/camera/overlay controls inside a collapsible drawer for deep tinkering.
- **Full Game Mode (~20%):** Complete American billiards games backed by a configurable rules engine.
  - **Default physics:** Lab-grade and unforgiving.
  - **Optional "Fun" mode:** Forgiving/assisted variant for casual play, with unmistakable UI signaling that real billiards does not behave this way.

### Interactive Tools
- **Shot Calculator:** Click cue ball → object ball → pocket to see how to strike the cue ball to make the shot. Should expose both the geometric baseline (ghost-ball ideal) and the physics-adjusted solution (throw, squirt, swerve, rail clearance).
- **Wall Shot Calculator (Bank / Kick):** Click cue ball → rail/wall → pocket to see where to aim and how to strike. Should contrast geometric reflection against speed- and spin-dependent cushion behavior.
- **Cue Ball Positioning Guide:** Click a destination point on the table to see where to strike the cue ball, at what elevation, and with how much speed to finish there. Where multiple physical routes exist (e.g., stun, follow, draw, 1-rail), surfacing multiple options reinforces understanding.
- **Interactive Glossary:** Clicking any term anywhere in the app opens a pop-up explanation (respecting the active comprehension level) with direct jump links to relevant lessons, sandbox presets, calculators, and interactive demos.

---

## 4. Comprehension Levels & Anti-Overload Principles

Instead of dividing the system into separate "Beginner", "Intermediate", and "Expert" tracks or locking users into a skill tier:

- **All levels of comprehension are available at all times** via **3 levels**: **Plain**, **Practical**, and **Technical**.
- An **inline toggle beside prose** (Codex guide header, Table Mode step card, and Glossary slide-over sheet, `D-023`) lets the user instantly step the **explanation** rigor up or down at any point — whether reading a lesson, inspecting a physics topic, or opening a glossary entry.
- **Scope of the toggle:** affects **explanations only** (not overlays, HUD metrics, or simulation behavior).
- **Assume zero math background (`D-019`):** Explain vectors (velocity & spin arrows), angles, perpendicular/tangent lines, and geometry gently with visual diagrams before relying on them.
- **Information overload is a serious defect (`D-021`):** Teach in bite-sized, short-sitting pieces with generous hand-holding. Show only the controls relevant to the current lesson step (`D-020`).

---

## 5. Visuals, Cameras & Overlays

- **Photorealistic 3D assets:** High-fidelity balls, cues (wood, taper, ferrule, tip, chalk), cloth/slate, cushions, rails, pockets, and lighting.
- **Sharp, legible overlays:** Clean, high-contrast technical overlays rendered over the photorealistic scene (trajectories, velocity/spin/force vectors, contact point, miscue cone, ghost ball, tangent line, rail rebound comparisons, angle/energy readouts).
- **Multiple camera views** (especially in Tutorials and Sandbox):
  - **Behind-the-cue contact view:** Close-up down the shaft to inspect exact tip shape, chalk, elevation angle, and contact offset on the cue ball.
  - **Behind-the-cue follow/line view:** Stays behind the shot line to observe immediate ball response (squirt, sliding→rolling, swerve, throw, deflection).
  - **Free-roam 3D camera:** Move freely to any angle, height, or zoom level (including overhead, side/rail, and floor-level perspectives).
  - *(Candidate additions: lesson-authored camera presets, slow-mo/frame-step replay scrubbing, picture-in-picture impact zoom.)*

---

## 6. Physics Bar & Simulation Philosophy

- **Lab-grade target:** Physics accuracy is central to the product, not cosmetic. The simulation should model real-world mechanics accurately enough to serve as a trustworthy learning instrument.
- **Unforgiving by default:** Miscues, squirt/deflection, throw, swerve/massé, jump bounces, speed-dependent cushion behavior, and spin decay all occur authentically.
- **Two tightly linked layers:**
  1. **Cue-to-ball & human mechanics** (cue angle/elevation, grip, bridge, cue weight/balance/end-mass, tip shape/hardness, chalk friction, stroke force). Some parameters have direct closed-form physics; others (like grip firmness and bridge stability) should be explicitly labeled where modeled as effective mass, pivot rigidity, or error/dispersion cones.
  2. **Macro table & collision physics** (sliding/rolling/spinning-in-place motion, cloth friction, ball-ball collisions with throw, cushion compression/restitution/spin transfer, slate normal impulse on elevated strikes, energy dissipation across all contacts).
- **App & 3D rendering stack:** **React + TypeScript + Vite + Three.js** (PBR materials/HDRI lighting for photorealistic equipment + sharp SVG/HTML/shader technical overlays).
- **Physics core stack:** **Rust compiled to WebAssembly (`wasm-pack` / static ESM)** running inside a dedicated **Web Worker**, completely decoupled from rendering and UI.
  - Gives `f64` precision, deterministic replay (using deterministic math crates where needed), fast multi-solution inverse search for the calculators/positioning guide, and thorough unit/validation tests via `cargo test`.
- **Verification mindset:** Validate with automated physics regression tests against published experimental data and billiards physics literature (e.g., Marlow, Alciatore, Mathavan et al., Shepard, Cross). See [physics-spec.md](physics-spec.md) for the full mathematical and solver specification.

### Default Equipment Baseline
- **Table:** **9 ft regulation American pool table** (100 in × 50 in / 2.54 m × 1.27 m playing surface) as the primary default. Table geometry stays fully parameterized so 7 ft / 8 ft presets and pocket-cut/shelf variants can be added later without solver changes.

---

## 7. Multiplayer

- **Scope:** Strictly for **Full Game mode** (not sandbox/tutorials).
- **Modes:**
  1. **Local pass-and-play** on one computer.
  2. **Live turn-based online** with **no dedicated backend server**, following the same serverless approach used in the author's Crokinole game.
- **Online transport baseline (adopted from `~/Projects/crokinole`):** Uses **Trystero** (`trystero`) over public Nostr relays for password-encrypted room discovery (8-character table code in `#table=XXXX-XXXX` hash link) + direct **WebRTC** P2P data channels, with a versioned `appId`, Lamport-stamped state sync, and strict incoming message validation.
  - **Sync strategy for lab-grade physics:** Send exact shot input parameters for live replay *paired with* an authoritative post-shot settled-state sync/checksum so cross-browser floating-point differences can never desync a match.

---

## 8. Companion Docs

- [decisions.md](decisions.md) — Numbered log of locked design and architecture decisions.
- [physics-spec.md](physics-spec.md) — Lab-grade physics specification, coordinate system, 9 ft table baseline, solver architecture, inverse calculators, and validation test suite.
- [physics-topics.md](physics-topics.md) — Fundamentals-first curriculum outline & complete physics topic inventory.
- [lesson-framework.md](lesson-framework.md) — Declarative schema & authoring workflow for adding unlimited lessons, Q&As, experiments, drills, and glossary links.

---

## 9. Open Decisions & Next Topics to Align On

1. **Exact 9 ft equipment presets (variants beyond baseline):** Starter WPA/BCA 9 ft defaults are implemented and synced in [physics-spec.md](physics-spec.md) (`types.rs`). Next variants to confirm: 7 ft / 8 ft tables, K-66 vs. K-55 cushion profiles, league pocket widths (4.75–5.0 in), and woolen vs. worsted cloth presets.
2. **Exact American games rule nuances:** Core rules engine covers 8-ball, 9-ball, 10-ball, Straight Pool (14.1), One-Pocket, and Bank Pool (`src/game/rules.ts`). Confirm preferred tournament vs. league defaults (WPA/BCA vs. APA vs. bar rules).
3. **"Fun" mode definition:** Deferred until lab-grade physics core and Full Game UI are proven; then define softened parameters and the explicit non-real warning treatment.
4. **Console-style HUD & Science Show Mashup theme locked (`D-023`, `D-024`):** Title Hub + `[ESC]` Pause, In-Game Codex with grouped collapsible chapters & `~740 px` whiteboard reading column, Floating Corners in Table Mode with post-shot replay bar, inline `Plain / Practical / Technical` toggle beside prose, Sandbox Tip Contact embedded in drawer, Glossary right slide-over sheet, and Round 5 Mix A ("Full-Send 3-Way": blueprint grids, whiteboard diagrams, `[2 He]` tile, hazard stripes, duct tape, sticky notes, crash-test target discs, rubber ink stamps, optional Web Audio SFX) wrapping the photorealistic 3D table (`D-003`).
5. **Replay / slow-mo / telemetry UX:** Timeline scrubbing and frame-by-frame stepping exist; still planned are side-by-side "A/B parameter comparison" ghost shots and live graphs (energy, velocity, spin vs. time).
6. **Remaining physics & multiplayer integration:** Wire `src/game/rules.ts` and `src/net/` (Trystero/Nostr + WebRTC P2P) into Full Game UI once the console layout lands. *(Milestone 1 Rust/WASM vertical slice, Milestone 2 Three.js viewport, and Milestone 3 inverse calculators are already implemented.)*
