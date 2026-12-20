# Known Bugs & Deferred Work

Filed during `$review-loop` (kept outside `review-loop/` so they outlive review cleanup).

- **[FIXED in `D-023`/`D-024` UI — needs browser check] Missing lesson-table sliders for `elevation`, `aim`, `cueWeight`, and `endMass` (`src/App.tsx`):**
  - All 4 sliders (`elevation`, `aim`, `cueWeight`, `endMass`) now render inside the Table Mode sticky step card whenever listed in `LessonStep.allowedControls`. Verify visually in browser across `cue-elevation`, `hand-bridge-position`, `cue-weight-and-end-mass`, and `squirt-deflection`.

- **[LOW — Rules calibration] One-pocket & bank-pool break requirements (`src/game/rules.ts`):**
  - Currently require 2 object balls to hit cushions (or 1 pocketed) on the break, mirroring 14.1. Verify preferred house/tournament nuances (e.g. one-pocket break cushion count / bank-pool opening rules) when Full Game UI integrates.

- **[LOW — Physics calibration] Ball–ball dynamic friction floor (`types.rs` / `throw-and-gearing.json`):**
  - Currently `friction_bb_dynamic = 0.035` (`0.095` static, `1.5 m/s` decay), whereas published Alciatore fits drop closer to `~0.01 + 0.108·exp(-1.09·v)` at firm speeds.
  - *Action needed:* verify against published lab data before keeping `"matching published throw attenuation at firm speeds"`, and re-tune `throw-gearing-cut` if friction changes.

- **[IMPLEMENTED — locally verified across 2 browsers; WAN NAT test still open] Full Game & online multiplayer end-to-end integration:**
  - Milestone 4 controller (`src/game/matchSync.ts`, `src/game/useFullGameController.ts`, `src/components/FullGameHud.tsx`) is wired into `src/App.tsx` for all 6 American variants (`8-ball`, `9-ball`, `10-ball`, `14.1`, `one-pocket`, `bank-pool`), local pass-and-play, and serverless WebRTC P2P (`#table=XXXX-XXXX`).
  - Verified locally: Vitest `24/24`, complete 20-shot local 8-ball game at 60 fps (`0` errors, `0` 404s, exact lockstep), and live 2-browser WebRTC/Nostr connect + Guest reload (<2 s) + Host reload (<1.5 s). Still worth a cross-network / mobile-hotspot NAT traversal check.

- **[LOW — pre-existing, filed by Round 3 fix-auditor] Duplicate seat pair (`['p2','p2']`) accepted by unseated/spectator peers (`src/game/matchSync.ts`):**
  - `applyIncomingSync` checks `sync.seats.includes(from)` on initial bootstrap, not `sync.seats[0] !== sync.seats[1]`. Low impact since normal clients never emit duplicate seats; add a distinctness check next time `matchSync.ts` is touched.

- **[LOW–MEDIUM — Round 3 residual `R3-B`] Online seat-rebind prompt with a 3rd spectator present (`src/game/useFullGameController.ts`, `src/components/FullGameHud.tsx`):**
  - Reloading preserves peer ID in IndexedDB (`trystero_identity_v1`), so 2-player reloads recover automatically without any prompt. However, if a player switches browsers/incognito while a spectator is already in the room, or simply disconnects while a spectator is present, the prompt can still offer the seat to the spectator — and the peer's own ID isn't shown anywhere for comparison. Fix: show `"your peer ID"` in spectator view or tag spectator vs rejoiner.

- **[LOW — Round 3 `G2` at `1280×720`] Bottom-left turn card overlaps near-left corner pocket on `720p` Overhead (`src/styles.css`, `src/scene/BilliardsViewport.tsx`):**
  - All 6 pockets are completely clear at `1440×900` (`16:10`), with both the turn card and expanded `TIP CONTACT` open. At `1280×720` (`16:9`), the taller break/my-turn card still covers the bottom-left `Head-Right` corner pocket.

- **[LOW — Round 3 nit] Bottom-HUD `Setup / Leave` `confirmLeave` not reset on match end (`src/components/FullGameHud.tsx`):**
  - Top-left `Leave` resets `confirmLeave` when `needsConfirm` turns false; the sibling bottom-HUD `Setup / Leave` button should add the same `useEffect` reset so `"Leave live match?"` can't reappear after `Rematch`.

- **[LOW — Round 3 deferred polish] Remaining minor Full Game / lesson items (`G5`, `G6` cue stick, `G7`, `G8`, `W1`):**
  - `G5` (`REPLAYING` badge while scrubbing last shot), `G6` (hide cue stick + aim line on `MATCH OVER`; winner side already highlighted), `G7` (duplicate `Leave` buttons + local `Rematch` confirm), `G8` (shade Kitchen / BIH placement zone), `W1` (`AIRBORNE` flashes for 12 frames on `3.81 mm` swerve micro-hop; `JUMP` badge is off).
