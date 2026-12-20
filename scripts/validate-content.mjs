import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const LESSONS_DIR = join(ROOT, 'content', 'lessons');
const GLOSSARY_DIR = join(ROOT, 'content', 'glossary');
const DIAGRAMS_FILE = join(ROOT, 'src', 'components', 'LessonDiagrams.tsx');
const HALF_L = 2.54 / 2;
const HALF_W = 1.27 / 2;
const R = 0.028575;

const VALID_CONTROLS = new Set([
  'shoot',
  'playback',
  'slowmo',
  'offset',
  'aim',
  'elevation',
  'speed',
  'chalk',
  'cueWeight',
  'endMass',
]);
const VALID_OVERLAYS = new Set(['path', 'geometry', 'tangent', 'vectors']);
const VALID_CAMERAS = new Set([
  'behind-cue-contact',
  'behind-cue-follow',
  'overhead',
  'rail-low',
  'free',
]);
const VALID_PHASES = new Set([0, 1, 2, 3, 4, 'qa']);
const VALID_BLOCK_TYPES = new Set(['prose', 'callout', 'equation', 'diagram']);

// Parse implemented diagram IDs directly from LessonDiagrams.tsx so the check never drifts.
const validDiagramIds = new Set();
try {
  const src = readFileSync(DIAGRAMS_FILE, 'utf8');
  for (const m of src.matchAll(/case\s+'([^']+)':/g)) {
    validDiagramIds.add(m[1]);
  }
} catch {
  // Skip dynamic parse if moved.
}

const errors = [];
const warnings = [];

function checkTriLevel(obj, label) {
  if (!obj || typeof obj !== 'object') {
    errors.push(`${label}: missing TriLevelText object`);
    return;
  }
  for (const key of ['plain', 'practical', 'technical']) {
    if (typeof obj[key] !== 'string' || obj[key].trim().length === 0) {
      errors.push(`${label}: missing or empty "${key}" text`);
    }
  }
}

function collectLessonText(lesson) {
  const parts = [lesson.title || '', lesson.question || ''];
  const pushTri = (t) => {
    if (t && typeof t === 'object') parts.push(t.plain || '', t.practical || '', t.technical || '');
  };
  pushTri(lesson.summary);
  for (const blk of lesson.blocks || []) {
    if (blk.title) parts.push(blk.title);
    if (blk.label) parts.push(blk.label);
    pushTri(blk.text);
    pushTri(blk.caption);
  }
  for (const st of lesson.steps || []) {
    parts.push(st.title || '');
    pushTri(st.instruction);
  }
  return parts.join('\n').toLowerCase();
}

function readJsonDir(dir) {
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  return files.map((f) => ({
    file: f,
    data: JSON.parse(readFileSync(join(dir, f), 'utf8')),
  }));
}

const glossaryItems = readJsonDir(GLOSSARY_DIR);
const lessonItems = readJsonDir(LESSONS_DIR);

const glossaryIds = new Set();
const glossaryById = new Map();
for (const { file, data } of glossaryItems) {
  const tag = `glossary/${file}`;
  if (data.schemaVersion !== 1) errors.push(`${tag}: schemaVersion must be 1`);
  if (!data.id || glossaryIds.has(data.id)) errors.push(`${tag}: invalid or duplicate id "${data.id}"`);
  glossaryIds.add(data.id);
  glossaryById.set(data.id, data);
  if (typeof data.term !== 'string' || !data.term.trim()) errors.push(`${tag}: missing term`);
  if (!Array.isArray(data.aliases)) errors.push(`${tag}: aliases must be array`);
  checkTriLevel(data.summary, `${tag}.summary`);
}

const lessonIds = new Set();
const lessonById = new Map();
const allPresetIds = new Map(); // presetId -> lesson file
const phaseOrders = new Set();
let totalSteps = 0;

for (const { file, data } of lessonItems) {
  const tag = `lessons/${file}`;
  if (data.schemaVersion !== 1) errors.push(`${tag}: schemaVersion must be 1`);
  if (!data.id || lessonIds.has(data.id)) errors.push(`${tag}: invalid or duplicate id "${data.id}"`);
  lessonIds.add(data.id);
  lessonById.set(data.id, data);
  if (!['lesson', 'qa', 'experiment', 'drill'].includes(data.kind)) {
    errors.push(`${tag}: invalid kind "${data.kind}"`);
  }
  if (!VALID_PHASES.has(data.phase)) {
    errors.push(`${tag}: invalid phase "${data.phase}"`);
  }
  if (typeof data.order !== 'number' || !Number.isInteger(data.order) || data.order <= 0) {
    errors.push(`${tag}: order must be a positive integer`);
  } else {
    const po = `${data.phase}:${data.order}`;
    if (phaseOrders.has(po)) {
      warnings.push(`${tag}: duplicate phase:order "${po}"`);
    }
    phaseOrders.add(po);
  }
  if (typeof data.estimatedMinutes !== 'number' || data.estimatedMinutes <= 0) {
    errors.push(`${tag}: estimatedMinutes must be > 0`);
  }
  checkTriLevel(data.summary, `${tag}.summary`);

  const localPresetIds = new Set();
  if (!Array.isArray(data.presets) || data.presets.length === 0) {
    errors.push(`${tag}: must define at least one table preset`);
  } else {
    for (const p of data.presets) {
      if (!p.id || localPresetIds.has(p.id)) {
        errors.push(`${tag}: invalid or duplicate local preset id "${p.id}"`);
      }
      if (allPresetIds.has(p.id)) {
        errors.push(`${tag}: preset id "${p.id}" collides with ${allPresetIds.get(p.id)}`);
      }
      localPresetIds.add(p.id);
      allPresetIds.set(p.id, file);

      if (!VALID_CAMERAS.has(p.camera)) {
        errors.push(`${tag} preset "${p.id}": invalid camera "${p.camera}"`);
      }
      if (!Array.isArray(p.balls) || p.balls.length === 0) {
        errors.push(`${tag} preset "${p.id}": must include at least one ball`);
        continue;
      }
      const ballIds = new Set();
      for (const b of p.balls) {
        if (!Number.isInteger(b.id) || b.id < 0 || b.id > 255) {
          errors.push(`${tag} preset "${p.id}": ball id ${b.id} must be integer in 0..255`);
        }
        if (ballIds.has(b.id)) {
          errors.push(`${tag} preset "${p.id}": duplicate ball id ${b.id}`);
        }
        ballIds.add(b.id);
        if (typeof b.x !== 'number' || !Number.isFinite(b.x) || typeof b.y !== 'number' || !Number.isFinite(b.y)) {
          errors.push(`${tag} preset "${p.id}": ball ${b.id} coordinates must be finite numbers`);
          continue;
        }
        if (b.z !== undefined && (typeof b.z !== 'number' || !Number.isFinite(b.z) || b.z < R - 1e-6)) {
          errors.push(`${tag} preset "${p.id}": ball ${b.id} height z must be a finite number >= R`);
        }
        if (Math.abs(b.x) > HALF_L - R + 0.002 || Math.abs(b.y) > HALF_W - R + 0.002) {
          errors.push(`${tag} preset "${p.id}": ball ${b.id} (${b.x}, ${b.y}) outside 9 ft playing bed`);
        }
      }
      const cbId = p.cueBallId ?? 0;
      if (!ballIds.has(cbId)) {
        errors.push(`${tag} preset "${p.id}": cueBallId ${cbId} missing from balls`);
      }
      for (let i = 0; i < p.balls.length; i++) {
        for (let j = i + 1; j < p.balls.length; j++) {
          const a = p.balls[i];
          const b = p.balls[j];
          const dz = (b.z ?? R) - (a.z ?? R);
          const d = Math.hypot(b.x - a.x, b.y - a.y, dz);
          if (d < 2 * R - 1e-4) {
            errors.push(`${tag} preset "${p.id}": balls ${a.id} & ${b.id} overlap (d=${d.toFixed(4)}m)`);
          }
        }
      }
      const c = p.cue;
      if (!c || typeof c !== 'object') {
        errors.push(`${tag} preset "${p.id}": missing cue config`);
      } else {
        for (const k of ['aimDeg', 'elevationDeg', 'offsetA', 'offsetB', 'speedMps']) {
          if (typeof c[k] !== 'number' || !Number.isFinite(c[k])) {
            errors.push(`${tag} preset "${p.id}": cue.${k} must be finite number`);
          }
        }
        if (c.elevationDeg < 0 || c.elevationDeg > 85) {
          errors.push(`${tag} preset "${p.id}": cue.elevationDeg ${c.elevationDeg} outside [0, 85]`);
        }
        if (c.offsetA * c.offsetA + c.offsetB * c.offsetB > 1.0) {
          errors.push(`${tag} preset "${p.id}": cue offset (${c.offsetA}, ${c.offsetB}) outside unit circle`);
        }
        if (c.speedMps <= 0 || c.speedMps > 15) {
          errors.push(`${tag} preset "${p.id}": cue.speedMps ${c.speedMps} outside (0, 15]`);
        }
      }
    }
  }

  for (const blk of data.blocks || []) {
    const btag = `${tag}.blocks[${blk.id}]`;
    if (!VALID_BLOCK_TYPES.has(blk.type)) {
      errors.push(`${btag}: invalid block type "${blk.type}"`);
    }
    if (blk.type === 'diagram' && validDiagramIds.size > 0 && !validDiagramIds.has(blk.diagramId)) {
      errors.push(`${btag}: unknown diagramId "${blk.diagramId}" (not in LessonDiagrams.tsx)`);
    }
    if (blk.text) checkTriLevel(blk.text, btag);
    if (blk.caption) checkTriLevel(blk.caption, btag);
  }

  if (!Array.isArray(data.steps) || data.steps.length === 0) {
    errors.push(`${tag}: must define at least one scripted table step`);
  } else {
    totalSteps += data.steps.length;
    for (const st of data.steps) {
      const stag = `${tag}.steps[${st.id}]`;
      if (!localPresetIds.has(st.presetId)) {
        errors.push(`${stag}: unknown presetId "${st.presetId}"`);
      }
      if (st.camera !== undefined && !VALID_CAMERAS.has(st.camera)) {
        errors.push(`${stag}: invalid camera "${st.camera}"`);
      }
      checkTriLevel(st.instruction, `${stag}.instruction`);
      for (const c of st.allowedControls || []) {
        if (!VALID_CONTROLS.has(c)) errors.push(`${stag}: unknown control "${c}"`);
      }
      for (const o of st.allowedOverlays || []) {
        if (!VALID_OVERLAYS.has(o)) errors.push(`${stag}: unknown overlay "${o}"`);
      }
    }
  }
}

for (const { file, data } of lessonItems) {
  const tag = `lessons/${file}`;
  const fullText = collectLessonText(data);
  for (const gid of data.glossaryRefs || []) {
    if (!glossaryIds.has(gid)) {
      errors.push(`${tag}: broken glossaryRef "${gid}"`);
    } else {
      const entry = glossaryById.get(gid);
      const needles = [entry.term, ...(entry.aliases || [])]
        .filter((s) => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.toLowerCase());
      if (!needles.some((n) => fullText.includes(n))) {
        warnings.push(`${tag}: glossaryRef "${gid}" never appears in lesson text/aliases`);
      }
    }
  }
  for (const rid of data.relatedIds || []) {
    if (!lessonIds.has(rid)) errors.push(`${tag}: broken relatedId "${rid}"`);
  }
}

for (const { file, data } of glossaryItems) {
  const tag = `glossary/${file}`;
  for (const dest of data.destinations || []) {
    if (dest.type === 'lesson') {
      if (!lessonIds.has(dest.id)) errors.push(`${tag}: broken lesson destination "${dest.id}"`);
    } else if (dest.type === 'table') {
      const lesson = lessonById.get(dest.lessonId);
      if (!lesson) {
        errors.push(`${tag}: broken table destination lessonId "${dest.lessonId}"`);
      } else if (
        dest.stepIndex !== undefined &&
        (!Number.isInteger(dest.stepIndex) || dest.stepIndex < 0 || dest.stepIndex >= lesson.steps.length)
      ) {
        errors.push(`${tag}: table destination stepIndex ${dest.stepIndex} out of bounds for "${dest.lessonId}"`);
      }
    } else if (dest.type === 'sandbox') {
      if (!allPresetIds.has(dest.presetId)) {
        errors.push(`${tag}: broken sandbox preset destination "${dest.presetId}"`);
      }
    } else {
      errors.push(`${tag}: unknown destination type "${dest.type}"`);
    }
  }
}

for (const w of warnings) {
  console.warn(`  ! warning: ${w}`);
}

if (errors.length > 0) {
  console.error(`Content validation failed (${errors.length} error(s)):`);
  for (const e of errors) console.error('  -', e);
  process.exit(1);
}

console.log(
  `Content valid: ${lessonItems.length} module(s), ${totalSteps} scripted step(s), ${glossaryItems.length} glossary entry(ies), ${allPresetIds.size} preset(s), ${warnings.length} warning(s).`,
);
