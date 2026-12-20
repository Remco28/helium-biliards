# helium-biliards — Design Decision Log

A chronological record of locked decisions, rationale, and rejected alternatives.

---

### D-001 — Educational simulator first (80 / 20 split)
- **Date:** 2026-12-19
- **Decision:** Build a simulator-focused training system (~80% educational, ~20% game) rather than a traditional pool game.
- **Rationale:** Traditional pool games hide physics behind arcade tuning. The core value of `helium-biliards` is making the underlying real-world physics visible, manipulable, and learnable.

### D-002 — Desktop-browser web app hosted statically on GitHub Pages
- **Date:** 2026-12-19
- **Decision:** Build a desktop-browser-only web application deployed entirely as static files on GitHub Pages (zero backend server). Do not optimize for or target mobile devices. Avoid `SharedArrayBuffer` / COOP-COEP requirements so static hosting works cleanly without custom headers.
- **Rationale:** Desktop-only unlocks mouse/keyboard precision, large viewports for 3D + overlays/panels, and higher client-side compute for lab-grade physics. GitHub Pages removes hosting/server burden and makes lessons/glossary deep links easy to share.

### D-003 — Photorealistic 3D assets + sharp technical overlays
- **Date:** 2026-12-19
- **Decision:** Render balls, cues, tables, cloth, tips, and lighting photorealistically, paired with crisp, easy-to-read technical overlays.
- **Rationale:** Photorealism grounds the training in real-world equipment appearance while clean overlays make otherwise invisible physics (spin, vectors, throw, miscue limits) immediately legible.

### D-004 — Multi-angle camera system in Tutorials & Sandbox
- **Date:** 2026-12-19
- **Decision:** Support multiple camera views, specifically including:
  - Behind-the-cue close-up to inspect exact contact point, tip shape, chalk, and cue elevation.
  - Behind-the-cue line view that stays behind the ball to observe ball behavior after impact.
  - Free-orbit / free-move camera to inspect from any 3D angle.
- **Rationale:** Different physics phenomena are only clear from specific viewpoints (e.g., tip contact from behind/side, swerve/squirt down the shot line, rolling transition from low side view, geometry from overhead).

### D-005 — Lab-grade, unforgiving physics (with clearly labeled optional Fun mode)
- **Date:** 2026-12-19
- **Decision:** Target lab-grade real-world physics as the default, unforgiving experience. An optional "Fun" mode may be added later for casual play, but UI must clearly communicate that it does not reflect real billiards physics.
- **Rationale:** Forgiving physics undermines learning why shots miss, miscue, throw, or drift.

### D-006 — Instant 3-level global comprehension toggle (explanations only)
- **Date:** 2026-12-19
- **Decision:** Do **not** segregate content into "beginner", "intermediate", and "expert" tracks. Provide **3 comprehension levels** — **Plain**, **Practical**, and **Technical** — available at all times via a clickable icon toggle in the global top bar. Switching changes **explanations only** (does not alter overlays, physics, or HUD readouts).
- **Rationale:** A player may want plain intuition for one concept and full mathematical rigor for another, or switch back and forth mid-lesson without losing context or hiding live simulator data.
- **Note (2026-12-19, amended by `D-023`):** Placement moved from a global top bar to **inline beside prose only** (Codex guide header, Table Mode step card, and Glossary slide-over sheet) when removing the persistent 48 px bar. All 3 levels and the explanations-only contract remain unchanged.
- **Rejected alternative:** Fixed Beginner / Intermediate / Expert user modes, gated progression tracks, or toggling HUD/overlay visibility alongside explanation depth.

### D-007 — American billiards games with extensible rules engine
- **Date:** 2026-12-19
- **Decision:** Focus initially on billiards games played in America, implemented over a flexible, configurable rules layer so supporting all major American rulesets is straightforward.
- **Rationale:** Game rules are relatively small variations over the same table and physics simulation.

### D-008 — Serverless multiplayer strictly for full games (Trystero + WebRTC)
- **Date:** 2026-12-19
- **Decision:** Support local pass-and-play and live turn-based online multiplayer **without running a backend server**, scoped strictly to Full Game mode. Adopt **Trystero** over public Nostr relays (table code doubles as encryption password, `#table=XXXX-XXXX` invite URL) + direct **WebRTC** P2P data channels (pattern verified in `~/Projects/crokinole`), with a versioned `appId`, Lamport-stamped sync messages, strict input validation, and authoritative post-shot settled-state sync alongside shot playback.
- **Rationale:** Preserves static GitHub Pages deployment, avoids server operations/costs, reuses a pattern already proven by the author, and guarantees no cross-browser drift during lab-grade matches.

### D-009 — Unlimited, data-driven curriculum & interactive glossary
- **Date:** 2026-12-19
- **Decision:** Design sections and lessons for unlimited growth using data-driven definitions. Interactive glossary terms appear inline and open pop-ups with jump links to relevant app destinations.
- **Rationale:** Keeps content authoring decoupled from core rendering/UI code and turns every term into an entry point into interactive learning.

### D-010 — Explicit 3D cue elevation modeling
- **Date:** 2026-12-19
- **Decision:** Model full 3D cue angle / elevation (lifting the butt of the cue higher) as a first-class simulation parameter, not just horizontal aim + tip offset.
- **Rationale:** Cue elevation is essential to real billiards physics: jump shots, swerve/massé, vertical impulse into the slate, downward bounce/hop, and altered contact/miscue geometry.

### D-011 — No completion deadline
- **Date:** 2026-12-19
- **Decision:** Develop with no fixed deadline; prioritize correctness, validation, and clean architecture over premature shortcuts.

### D-012 — Rust/WASM physics core in a Web Worker
- **Date:** 2026-12-19
- **Decision:** Implement the lab-grade physics engine and inverse solvers in **Rust**, compiled to **WebAssembly**, executing inside a dedicated **Web Worker** decoupled from rendering and UI.
- **Rationale:** Provides `f64` precision, strong typing/dimensional clarity, fast unit/regression testing (`cargo test`), cross-browser determinism potential, and high throughput for inverse searches (positioning guide, shot/bank calculators) and replay scrubbing. Runs cleanly on static GitHub Pages via standard `postMessage` / transferable buffers (no COOP/COEP needed).

### D-013 — 9 ft regulation table as default
- **Date:** 2026-12-19
- **Decision:** Use a **9 ft regulation American pool table** (100 in × 50 in / 2.54 m × 1.27 m playing surface) as the primary default. Keep all table geometry parameterized so 7 ft / 8 ft and pocket variants can be added later as data presets.
- **Rationale:** 9 ft is the standard regulation tournament reference table for American pool physics and geometry.

### D-014 — React + TypeScript + Vite + Three.js frontend stack
- **Date:** 2026-12-19
- **Decision:** Build the desktop web shell using **React + TypeScript + Vite** with **Three.js** for photorealistic 3D rendering and layered sharp technical overlays, communicating with the Rust/WASM physics worker (`D-012`).
- **Rationale:** React fits a content-rich, data-driven training app (unlimited lessons, interactive glossary pop-ups, calculators, sandbox controls, global comprehension toggle) far better than manual DOM manipulation, while Three.js is already proven in the author's workspace (`crokinole`) and handles PBR/HDRI lighting cleanly.

### D-015 — Fundamentals-first curriculum grounding
- **Date:** 2026-12-19
- **Decision:** Ground the entire curriculum in the physical **basics first** (how a ball sits, slides, rolls, stops, collides, and rebounds) before building into cue mechanics, spin effects, and advanced shots. Note that this is a *teaching sequence*, not skill-tier gating (`D-006`).
- **Rationale:** Built primarily for the author and friends to genuinely learn real pool physics from the ground up; advanced concepts (throw, squirt, massé, jumps) only make sense once the fundamentals are intuitive.

### D-016 — Extensible lesson & Q&A authoring framework
- **Date:** 2026-12-19
- **Decision:** Build an explicit, validated, data-driven framework ([lesson-framework.md](lesson-framework.md)) supporting four module kinds (`lesson`, `qa`, `experiment`, `drill`), mandatory 3-level explanations (`plain` / `practical` / `technical`), bundled SI table presets, and auto-validated glossary cross-links.
- **Rationale:** New topics and interesting user questions will keep surfacing over time; adding a new interactive explainer should mean authoring one data file, never editing UI/routing code.

### D-017 — Full-viewport table layout (no permanent split pane)
- **Date:** 2026-12-19
- **Decision:** Do **not** use a permanent split-pane view. Dedicate almost all screen real estate to the 3D pool table when viewing it. Hide lesson text/navigation in a dedicated Lesson Menu when not needed, and place Sandbox tinkering controls inside a collapsible drawer.
- **Rationale:** Split panes crowd both the 3D table and the explanation text, increasing visual clutter and reducing comprehension.

### D-018 — Two dedicated views per lesson (Reading View + Scripted Table View)
- **Date:** 2026-12-19
- **Decision:** Give every lesson **two distinct views**:
  1. **Reading / Concept View (no live 3D table):** Spacious, diagram-rich, visual explanation page with room to breathe.
  2. **Interactive Table View (full-viewport 3D table):** Scripted, step-by-step clickable progression (`Back` / `Next`) with preset cameras that shift per step while still allowing the student to freely orbit/inspect from any angle at any time.
- **Rationale:** Reading carefully with diagrams and experimenting on a live 3D table are different mental modes; separating them eliminates distraction and lets each shine.

### D-019 — Assume zero math/physics background (teach visuals & math too)
- **Date:** 2026-12-19
- **Decision:** Never assume the reader already understands vectors (velocity/spin arrows), angles, perpendicular/tangent lines, friction, or basic geometry. Teach those visual concepts explicitly in bite-sized primers right at the start of the curriculum.
- **Rationale:** Color-coded arrows and tangent lines only teach if the student first understands what the arrows and lines represent.

### D-020 — Scoped lesson sandboxes vs. general-purpose sandbox
- **Date:** 2026-12-19
- **Decision:** Keep the **General Sandbox** rich with every physics control for open-ended tinkering. Inside a **Lesson's Interactive Table View**, expose **only** the specific controls and overlays needed for that step — hiding everything unrelated.
- **Rationale:** Exposing every slider and overlay during a focused lesson overwhelms learners and hides the single cause-and-effect relationship being taught.

### D-021 — Anti-information-overload & bite-sized hand-holding
- **Date:** 2026-12-19
- **Decision:** Treat information overload as a primary design risk at all times. Break every topic into short, digestible, bite-sized sitting-friendly pieces with generous hand-holding so no learner leaves confused.
- **Rationale:** Comprehension beats density. Smaller, clearer steps stick far better than walls of text or cluttered dashboards.

### D-022 — Interactive "educational auto-aim" Calculators
- **Date:** 2026-12-19
- **Decision:** Build the three calculators (**Shot**, **Wall**, **Position**) directly onto the full-viewport 3D table using clickable raycast selection (cue ball → target ball / wall → optional pocket / cloth spot). Show both the geometric baseline and physics-adjusted aim/speed, and let the learner shoot, replay, scrub, and adjust spin/speed/angles immediately.
- **Rationale:** Turning inverse solvers into clickable "educational auto-aim" makes abstract throw, squirt, and cushion physics concrete on shots the user actually sets up.

### D-023 — Console video-game layout architecture (Title Hub, In-Game Codex, Floating Corners)
- **Date:** 2026-12-19
- **Decision:** Lock the desktop shell layout (archived in `explorations/round-2-console-layout/` and `explorations/round-3-layout-details/`):
  1. Remove the persistent 48 px top bar; open on a full-bleed `100vw × 100vh` **Title Hub** over the idling 3D table (`Lessons`, `Sandbox`, `Calculators`, `Full Game`) with `[ESC]` Pause menu (`Resume`, `Switch Lesson [J]`, `Codex Guide`, `Calc/Sandbox`, `Title Hub`).
  2. **Lessons Menu = In-Game Codex:** grouped collapsible chapter tree + search on the left rail; clicking a lesson immediately opens the full Reading View in a centered `~740 px` column with sticky header and pinned `Launch Table →` button (zero live 3D table, preserving `D-018`).
  3. **`Plain / Practical / Technical` inline beside prose only** (amending `D-006`'s top-bar location).
  4. **Table Mode (preserving `D-017`):** top-left lesson/step pill + `[J]` quick switcher; floating bottom corners (step prompt bottom-left, `SHOOT` bottom-center, expandable Tip Contact badge bottom-right); replay timeline + slow-mo (`0.1×–1×`) + Play/Pause appear **only after shooting**; 5 camera views + step-scoped overlays top-right.
  5. **Sandbox:** embed Tip Contact directly inside the right collapsible drawer so both remain usable together.
  6. **Calculators & Full Game:** corner mode pills (`Shot / Wall / Pos` top-left; slim match bug top-center).
  7. **Glossary:** right slide-over sheet preserving reading scroll / 3D table visibility.
- **Rationale:** Reclaims viewport space for the 3D table, feels like a cohesive desktop simulator/game, and scales cleanly to unlimited data-driven lessons (`D-009`). Visual theme locked in `D-024`.

### D-024 — Visual theme: Science Show Mashup Mix A ("Full-Send 3-Way")
- **Date:** 2026-12-19
- **Decision:** Lock visual theme & UI feel inside `D-023`'s console layout to **Round 5 · Mix A — "Full-Send 3-Way"** (Big Bang Theory + MythBusters + Bill Nye The Science Guy), archived in `explorations/round-5-science-mashup/`:
  - **Surfaces:** MythBusters blueprint rail & Title Hub panel (`#0a4678`, 16–18 px grid `rgba(255,255,255,0.11)`, `#f4f9ff` ink, `#a6d0f5` muted); dry-erase whiteboard reader (`#fbfcfa`, 20 px grid `rgba(14,116,180,0.07)`, `#121b26` ink); Table Mode arena backdrop (`#083b66`, 22 px grid `rgba(255,255,255,0.09)`).
  - **Accents & ink:** Safety yellow `#ffd200` (ink `#111518`), skid/red/`BUSTED!` `#e1251b`, pure-roll/green/`CONFIRMED!` `#009c4f` (stamp `#008a42`), cobalt `#0066cc`, sticky note `#fff275`, translucent duct tape `rgba(212,218,224,0.72)`, hard borders `#121518` (2–3 px), zero-blur offset shadows (`3px 3px 0 #121518` / `4px 4px 0 #121518`), `0–3px` radius.
  - **Offline system typography (GitHub Pages safe):** Display/stamps `'Impact', 'Arial Black', sans-serif`; Body `'Trebuchet MS', 'Segoe UI', system-ui, sans-serif` (`tabular-nums`); Mono `ui-monospace, 'Cascadia Mono', Menlo, monospace`.
  - **All 8 signature props retained:** (1) periodic table `[2 He]` (`4.0026`) brand tile; (2) rubber ink stamps (`CONFIRMED!` / `BUSTED!` / `PLAUSIBLE!`) on shot settlement; (3) black/yellow caution hazard stripe (7 px top strip + `SHOOT!` frame); (4) tilted translucent silver duct-tape strips; (5) tilted yellow sticky-note callouts (`CONSIDER THE FOLLOWING:`, `TRY IT!`, step cards); (6) crash-test black/yellow quadrant target discs (Ghost Ball marker, slide→roll transition point, Tip Contact dot); (7) dry-erase whiteboard grid & marker-colored arrows in Codex SVGs; (8) blueprint drafting grid on rail, Title Hub, and Table Mode arena backdrop.
  - **Motion & audio:** Tactile `90ms cubic-bezier(0.22, 1, 0.36, 1)` press (animating `transform`/`opacity` only, honoring `prefers-reduced-motion`, no `transition: all`); optional Web Audio SFX (stamp thump, low buzzer, UI click) with persisted mute toggle.
  - **Photorealism preserved (`D-003`):** The 3D 9 ft Simonis 860 pool table, walnut rails, phenolic balls, measles cue ball, and maple cue remain photorealistic; the Science Show Mashup wraps only the shell, HUD, Codex, stamps, and technical overlays.
- **Rationale:** Balances playful science-communication warmth with crisp, unmistakable engineering diagrams and zero visual clutter around the photorealistic 3D table.

### D-025 — Retire rubber stamps & generic verdict banners; real Round 6 audio
- **Date:** 2026-12-19
- **Decision:** Amend `D-024` (7 signature props retained; rubber stamps retired):
  1. Remove tilted rubber stamps and all generic floating post-shot verdict banners (`CONFIRMED!`, `BUSTED!`, `PLAUSIBLE!`, `DEAD-ON`, `GRAZED`, `OFF-MARK`).
  2. Replace oscillator SFX with the locked Round 6 48 kHz mono pool audio & physics-driven foley assets (`public/audio/`, `src/audio/sfx.ts`).
  3. Keep only quiet, actionable inline feedback where watching the balls alone is not self-evident: `MISCUE` on the Tip Contact widget and exact numeric miss / position error (`X.X cm off target`) inside the Calculator card.
- **Rationale:** You can already see and hear whether a ball dropped, rattled, or missed; dropping overlay slams keeps the photoreal 3D table uncluttered (`D-021`).
