# Known Bugs & Deferred Work

Filed during `$review-loop` (kept outside `review-loop/` so they outlive review cleanup).

- **[FIXED in `D-023`/`D-024` UI — needs browser check] Missing lesson-table sliders for `elevation`, `aim`, `cueWeight`, and `endMass` (`src/App.tsx`):**
  - All 4 sliders (`elevation`, `aim`, `cueWeight`, `endMass`) now render inside the Table Mode sticky step card whenever listed in `LessonStep.allowedControls`. Verify visually in browser across `cue-elevation`, `hand-bridge-position`, `cue-weight-and-end-mass`, and `squirt-deflection`.

- **[LOW — Rules calibration] One-pocket & bank-pool break requirements (`src/game/rules.ts`):**
  - Currently require 2 object balls to hit cushions (or 1 pocketed) on the break, mirroring 14.1. Verify preferred house/tournament nuances (e.g. one-pocket break cushion count / bank-pool opening rules) when Full Game UI integrates.

- **[LOW — Physics calibration] Ball–ball dynamic friction floor (`types.rs` / `throw-and-gearing.json`):**
  - Currently `friction_bb_dynamic = 0.035` (`0.095` static, `1.5 m/s` decay), whereas published Alciatore fits drop closer to `~0.01 + 0.108·exp(-1.09·v)` at firm speeds.
  - *Action needed:* verify against published lab data before keeping `"matching published throw attenuation at firm speeds"`, and re-tune `throw-gearing-cut` if friction changes.

- **[IMPLEMENTED — needs live two-browser WAN test] Full Game & online multiplayer end-to-end integration:**
  - Milestone 4 controller (`src/game/matchSync.ts`, `src/game/useFullGameController.ts`, `src/components/FullGameHud.tsx`) is wired into `src/App.tsx` for all 6 American variants (`8-ball`, `9-ball`, `10-ball`, `14.1`, `one-pocket`, `bank-pool`), local pass-and-play, and serverless WebRTC P2P (`#table=XXXX-XXXX`).
  - Verified locally: Vitest `18/18` (`rules.test.ts`, `protocol.test.ts`, `matchSync.test.ts`), headless Chrome end-to-end UI + settled scratch foul + `BroadcastChannel` duplicate-tab guard (`CONSOLE_COUNT: 0`). Still worth a live two-device WebRTC check across real networks / NATs.
