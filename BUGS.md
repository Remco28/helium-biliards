# Known Bugs & Deferred Work

Filed during `$review-loop` (kept outside `review-loop/` so they outlive review cleanup).

- **[HIGH — UI paused] Missing lesson-table sliders for `elevation`, `aim`, `cueWeight`, and `endMass` (`src/App.tsx:1066-1210`):**
  - `src/content/schema.ts` allows these 4 controls inside `LessonStep.allowedControls`, and lessons `cue-elevation`, `hand-bridge-position`, `cue-weight-and-end-mass`, and `squirt-deflection` include them.
  - Today `App.tsx` only renders `shoot`, `playback`, `slowmo`, `chalk`, `speed`, and `offset` in `lesson-table` view (`elevation`, `aim`, `cueWeight`, and `endMass` live only in the Sandbox drawer).
  - *Mitigation already applied in Round 1:* lesson prose now accurately directs learners to Sandbox (and `hand-bridge-position` includes an explicit Step 3 `+1°` miss preset) without promising missing sliders inside the lesson view.
  - *Action needed once parallel UI layout thread lands:* render `elevation`, `aim`, `cueWeight`, and `endMass` widgets in Table Mode whenever listed in `allowedControls`, and re-verify those 4 lessons.

- **[LOW — Rules calibration] One-pocket & bank-pool break requirements (`src/game/rules.ts`):**
  - Currently require 2 object balls to hit cushions (or 1 pocketed) on the break, mirroring 14.1. Verify preferred house/tournament nuances (e.g. one-pocket break cushion count / bank-pool opening rules) when Full Game UI integrates.

- **[LOW — Physics calibration] Ball–ball dynamic friction floor (`types.rs` / `throw-and-gearing.json`):**
  - Currently `friction_bb_dynamic = 0.035` (`0.095` static, `1.5 m/s` decay), whereas published Alciatore fits drop closer to `~0.01 + 0.108·exp(-1.09·v)` at firm speeds.
  - *Action needed:* verify against published lab data before keeping `"matching published throw attenuation at firm speeds"`, and re-tune `throw-gearing-cut` if friction changes.

- **[UNVERIFIED SCOPE] Full Game & online multiplayer end-to-end integration:**
  - `src/game/rules.ts`, `src/net/protocol.ts`, and `src/net/online.ts` pass unit tests, but no React match controller yet enforces seat ownership, turn authorization, replay rejection, `BroadcastChannel` duplicate-tab detection, or post-shot checksum reconciliation across two live browsers (`docs/design.md` §9).
