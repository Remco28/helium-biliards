# helium-biliards — Data-Driven Lesson & Glossary Framework

> **Goal (`D-009`, `D-016`):** Adding a new lesson, a quick Q&A explainer for an interesting question, an interactive experiment, or a glossary term must be as simple as **adding one structured data file** — zero changes to React components, routing, or the 3D engine.

---

## 1. Content Types

Everything in the learning library belongs to one of two clean collections:

### A. Modules (`content/lessons/*.json` or `*.ts`)
Four supported module kinds sharing one unified schema:

| `kind` | Purpose | Example |
|---|---|---|
| `lesson` | Core structured concept in the fundamentals-first sequence | *"Sliding vs. Rolling: Why Every Shot Starts by Skidding"* |
| `qa` | Standalone explainer born from a real question someone asks | *"Does a harder break always scatter balls better?"* |
| `experiment` | Interactive sandbox prompt with one variable to sweep | *"Chalk Friction vs. Maximum Playable Tip Offset"* |
| `drill` | Repeatable table setup with measurable physics target | *"Leave the Cue Ball Within 4 in of Center After Stun"* |

Because every module is just data, new `qa` entries can be added anytime someone asks an interesting question — without reorganizing the main curriculum!

### B. Glossary Entries (`content/glossary/*.json`)
Each glossary entry stores:
- `id`, `term`, `aliases` (auto-matching inside lesson text)
- `summary` with **all 3 comprehension levels**: `plain`, `practical`, `technical`
- `symbol` / `units` (optional, e.g., `μ_s`, dimensionless)
- `destinations`: typed deep links supported today in `src/content/schema.ts`:
  - `{ type: "lesson", id: "sliding-vs-rolling", label: "Lesson: Sliding vs. Rolling" }`
  - `{ type: "table", lessonId: "sliding-vs-rolling", stepIndex: 1, label: "Table: Watch friction grab" }`
  - `{ type: "sandbox", presetId: "stun-slide-demo", label: "Sandbox: Sliding vs. rolling" }`
  - *(Planned future destination types: `"calculator"` and `"glossary"` cross-jumps.)*

---

## 2. Three-Level Explanation Contract (`D-006`)

Every explanatory text field in lessons and glossary entries uses a **strict 3-level object**:

```ts
export interface TriLevelText {
  plain: string;      // Everyday language, zero jargon, physical intuition
  practical: string;  // What you see at the table & how it affects real shots
  technical: string;  // Exact physics terms, variables, equations, & caveats
}
```

Switching the global **Plain / Practical / Technical** toggle in the top bar swaps **only** these `TriLevelText` fields across the open lesson, inline callouts, and glossary pop-ups. It never hides overlays, changes physics parameters, or locks the user out of any topic.

---

## 3. Two-View Lesson Schema (`D-018`, `D-020`, `D-021`)

Every lesson separates **Reading View** (spacious concepts + diagrams, **no live 3D table**) from **Interactive Table View** (full-viewport 3D table driven by scripted, bite-sized steps with **strictly scoped controls**):

- `blocks` render in the **Reading View** (short prose, callouts, equations, inline SVG `diagram` blocks — never a cramped sidebar!).
- `steps` drive the **Interactive Table View** (`Step 1 of N`, `Back` / `Next` compact floating guide card):
  - `presetId`: exact SI table setup & shot parameters
  - `camera`: preset camera angle applied automatically on entering this step (student can freely orbit anytime and click `Reset View` to snap back)
  - `instruction`: short 1–2 sentence bite-sized `TriLevelText` guiding what to notice
  - `autoShoot`: whether entering the step launches the shot automatically
  - `allowedControls`: explicit whitelist of sliders/widgets visible on this step (e.g., `["shoot", "playback", "offset"]` — **hide everything else!**)
  - `allowedOverlays`: explicit whitelist of overlay toggles visible on this step (`"path"`, `"geometry"`, `"tangent"`, `"vectors"`)
- `estimatedMinutes`: honest short-sitting estimate shown on the Lesson Menu card.

```ts
export type ControlId =
  | 'shoot'
  | 'playback'
  | 'slowmo'
  | 'offset'
  | 'aim'
  | 'elevation'
  | 'speed'
  | 'chalk'
  | 'cueWeight'
  | 'endMass';

export interface LessonStep {
  id: string;
  title: string;
  presetId: string;
  instruction: TriLevelText;
  camera?: CameraPresetId;
  autoShoot?: boolean;
  allowedControls: ControlId[];
  allowedOverlays: Array<'path' | 'geometry' | 'tangent' | 'vectors'>;
}
```

## 3b. Base Schema Types

```ts
export type ModuleKind = 'lesson' | 'qa' | 'experiment' | 'drill';

export type CameraPresetId =
  | 'behind-cue-contact'   // Tight rear view showing tip, chalk, elevation, contact patch
  | 'behind-cue-follow'    // Stays behind shot line to watch squirt/swerve/rolling
  | 'overhead'             // Exact top-down geometry & tangent view
  | 'rail-low'             // Low side view for jump/hop & sliding→rolling
  | 'free';                // User-positioned 3D camera

export interface TablePreset {
  id: string;
  label: string;
  balls: Array<{
    id: number;            // 0 = cue ball, 1..15 = object balls
    x: number;             // meters
    y: number;
    z?: number;            // defaults to R (resting on slate)
  }>;
  cueBallId?: number;      // defaults to 0
  cue: {
    aimDeg: number;
    elevationDeg: number;  // 0 = level, >0 = butt raised
    offsetA: number;       // normalized [-1, 1] horizontal tip offset
    offsetB: number;       // normalized [-1, 1] vertical tip offset
    speedMps: number;      // cue speed at impact (m/s)
  };
  overrides?: {
    cueMassKg?: number;
    endMassKg?: number;
    tipRadiusM?: number;
    tipCurvatureM?: number;
    chalkMuStatic?: number;
    chalkMuKinetic?: number;
    clothSlidingMu?: number;
    clothRollingMu?: number;
    clothSpinMu?: number;
    cushionHeightRatio?: number;
    gripFirmness?: number;
    bridgeLengthM?: number;
  };
  camera: CameraPresetId;
  overlays?: Partial<{
    showPath: boolean;
    showGeometry: boolean;
    showTangent: boolean;
    showVectors: boolean;
  }>;
  playbackSpeed?: number;  // e.g., 0.25 for quarter-speed slow motion
}

export type LessonBlock =
  | { type: 'prose'; id: string; text: TriLevelText }
  | { type: 'callout'; id: string; tone: 'note' | 'myth' | 'tip'; title: string; text: TriLevelText }
  | { type: 'equation'; id: string; label: string; formula: string; caption: TriLevelText }
  | { type: 'diagram'; id: string; diagramId: string; title: string; caption: TriLevelText };
  // Planned future block types: shot-trigger, parameter-slider, compare-ab

export interface LessonModule {
  schemaVersion: 1;
  id: string;                     // stable slug, e.g. "sliding-vs-rolling"
  kind: ModuleKind;
  phase: 0 | 1 | 2 | 3 | 4 | 'qa'; // curriculum phase (0 = visual math basics) or standalone Q&A shelf
  order: number;
  estimatedMinutes: number;       // honest short-sitting estimate
  title: string;
  question: string;               // One concrete observable question this answers
  summary: TriLevelText;
  blocks: LessonBlock[];          // View 1: Spacious Reading View (no live 3D table)
  steps: LessonStep[];            // View 2: Scripted Interactive Table View
  presets: TablePreset[];         // Interactive table scenes bundled right with the lesson
  glossaryRefs: string[];         // Explicit term IDs verified by validate-content.mjs
  relatedIds: string[];
  tags: string[];
  sourceNotes?: string[];         // Literature / Dr. Dave / Mathavan references for verification
}

export type GlossaryDestination =
  | { type: 'lesson'; id: string; label: string }
  | { type: 'table'; lessonId: string; stepIndex?: number; label: string }
  | { type: 'sandbox'; presetId: string; label: string };

export interface GlossaryEntry {
  schemaVersion: 1;
  id: string;
  term: string;
  aliases: string[];
  symbol?: string;
  units?: string;
  summary: TriLevelText;
  destinations: GlossaryDestination[];
}
```

---

## 4. Authoring Workflow (Adding a New Lesson or Q&A Later)

1. Drop a new file into `content/lessons/<slug>.json` (or use a template helper / CLI later).
2. Add any brand-new terms to `content/glossary/<term>.json` (with `plain`, `practical`, and `technical` explanations + destination links).
3. Run `npm run validate` (`scripts/validate-content.mjs`):
   - Verifies schema compliance (`schemaVersion`, `kind`, `phase`, `order`, `estimatedMinutes`, required `TriLevelText` fields — no missing level!).
   - Verifies every `glossaryRefs`, `relatedIds`, and glossary `destinations` target actually exists (zero dead links!).
   - Verifies every `preset` is physically valid (balls inside the 9 ft playing bed, zero ball overlaps, valid `control`/`overlay`/`camera` whitelists).
   - Warns on declared `glossaryRefs` that aren't referenced anywhere in the lesson text/aliases and validates `diagramId`s against known SVGs.
   - Companion Rust test (`crates/physics-core/tests/presets.rs`) executes every lesson preset through the real solver to confirm zero NaN/Inf, zero off-table escapes, and balanced energy ledgers.
4. The app automatically discovers the module at build time via `import.meta.glob` — zero manual route registration.

---

## 5. Why This Fits a Living Learning System

- **Curiosity-friendly:** When someone asks *"Wait — why did that ball hop off the rail?"*, we author a single `kind: 'qa'` module with one `compare-ab` preset and it immediately becomes a first-class interactive page searchable alongside the core 29 topics.
- **No content drift:** Automated checks guarantee all 3 comprehension levels exist and every glossary pop-up link resolves.
- **Physics-backed demos:** Presets store real SI physical inputs, not pre-baked fake animations — so when we refine the lab-grade solver, every lesson stays honest automatically.
