# helium-biliards

A 3D, lab-grade billiards physics training system built as a desktop-browser web app hosted statically on GitHub Pages.

> **Status:** Early foundation & Milestone 1 development. Core design, physics specification, and extensible lesson framework live in [`docs/`](docs/).

## What makes it different

- **Lab-grade, unforgiving physics** — Modeling real cue elevation, tip shape, chalk friction & miscues, cue end-mass squirt, sliding → rolling transitions, spin decay, swerve/massé, cut- & spin-induced throw, 3D cushion-nose compression, jump shots, and energy dissipation.
- **80% educational simulator, 20% game** — Built primarily to learn real pool physics from the fundamentals up, with optional full games (American rulesets) over a configurable rules engine.
- **Plain / Practical / Technical** — All three comprehension levels are available globally via a top-bar toggle, switching explanations without gating content or hiding simulator data.
- **Extensible Lesson & Q&A Framework** — Adding a new lesson, experiment, drill, or standalone Q&A explainer is as simple as adding a single validated data file (see [`docs/lesson-framework.md`](docs/lesson-framework.md)).
- **Interactive Tools** — Shot Calculator, Wall Shot Calculator, Cue Ball Positioning Guide, and an Interactive Glossary with deep links into lessons and sandbox presets.
- **Zero backend** — Deployed entirely on GitHub Pages; live turn-based multiplayer (Full Game mode only) runs peer-to-peer over WebRTC using Trystero.

## Stack

- **Physics & inverse solvers:** Rust compiled to WebAssembly (`f64`, Web Worker, no COOP/COEP required)
- **3D & UI:** React, TypeScript, Vite, Three.js
- **Online multiplayer (Full Game):** Trystero (public Nostr relays) + WebRTC P2P

## Documentation

- [`docs/design.md`](docs/design.md) — Vision, platform, modes, cameras, and open decisions
- [`docs/decisions.md`](docs/decisions.md) — Numbered design & architecture decision log
- [`docs/physics-spec.md`](docs/physics-spec.md) — Coordinate system, 9 ft regulation table baseline, solver architecture, inverse calculators, and validation tests
- [`docs/physics-topics.md`](docs/physics-topics.md) — Fundamentals-first 4-phase curriculum outline (29 topics)
- [`docs/lesson-framework.md`](docs/lesson-framework.md) — Data-driven schema & authoring workflow for lessons, Q&As, and glossary entries
