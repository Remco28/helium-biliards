import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const LESSONS_DIR = join(ROOT, 'content', 'lessons');
const GLOSSARY_DIR = join(ROOT, 'content', 'glossary');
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

const errors = [];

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
for (const { file, data } of glossaryItems) {
  const tag = `glossary/${file}`;
  if (data.schemaVersion !== 1) errors.push(`${tag}: schemaVersion must be 1`);
  if (!data.id || glossaryIds.has(data.id)) errors.push(`${tag}: invalid or duplicate id "${data.id}"`);
  glossaryIds.add(data.id);
  if (typeof data.term !== 'string' || !data.term.trim()) errors.push(`${tag}: missing term`);
  if (!Array.isArray(data.aliases)) errors.push(`${tag}: aliases must be array`);
  checkTriLevel(data.summary, `${tag}.summary`);
}

const lessonIds = new Set();
const allPresetIds = new Set();
let totalSteps = 0;

for (const { file, data } of lessonItems) {
  const tag = `lessons/${file}`;
  if (data.schemaVersion !== 1) errors.push(`${tag}: schemaVersion must be 1`);
  if (!data.id || lessonIds.has(data.id)) errors.push(`${tag}: invalid or duplicate id "${data.id}"`);
  lessonIds.add(data.id);
  if (!['lesson', 'qa', 'experiment', 'drill'].includes(data.kind)) {
    errors.push(`${tag}: invalid kind "${data.kind}"`);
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
      localPresetIds.add(p.id);
      allPresetIds.add(p.id);
      for (const b of p.balls) {
        if (Math.abs(b.x) > HALF_L - R + 0.002 || Math.abs(b.y) > HALF_W - R + 0.002) {
          errors.push(`${tag} preset "${p.id}": ball ${b.id} (${b.x}, ${b.y}) outside 9 ft playing bed`);
        }
      }
      for (let i = 0; i < p.balls.length; i++) {
        for (let j = i + 1; j < p.balls.length; j++) {
          const a = p.balls[i];
          const b = p.balls[j];
          const d = Math.hypot(b.x - a.x, b.y - a.y);
          if (d < 2 * R - 1e-4) {
            errors.push(`${tag} preset "${p.id}": balls ${a.id} & ${b.id} overlap (d=${d.toFixed(4)}m)`);
          }
        }
      }
    }
  }

  for (const blk of data.blocks || []) {
    const btag = `${tag}.blocks[${blk.id}]`;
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
  for (const gid of data.glossaryRefs || []) {
    if (!glossaryIds.has(gid)) errors.push(`${tag}: broken glossaryRef "${gid}"`);
  }
  for (const rid of data.relatedIds || []) {
    if (!lessonIds.has(rid)) errors.push(`${tag}: broken relatedId "${rid}"`);
  }
}
for (const { file, data } of glossaryItems) {
  const tag = `glossary/${file}`;
  for (const dest of data.destinations || []) {
    if ((dest.type === 'lesson' || dest.type === 'table') && !lessonIds.has(dest.id ?? dest.lessonId)) {
      errors.push(`${tag}: broken lesson destination`);
    }
    if (dest.type === 'sandbox' && !allPresetIds.has(dest.presetId)) {
      errors.push(`${tag}: broken sandbox preset destination "${dest.presetId}"`);
    }
  }
}

if (errors.length > 0) {
  console.error(`Content validation failed (${errors.length} error(s)):`);
  for (const e of errors) console.error('  -', e);
  process.exit(1);
}

console.log(
  `Content valid: ${lessonItems.length} module(s), ${totalSteps} scripted step(s), ${glossaryItems.length} glossary entry(ies), ${allPresetIds.size} preset(s).`,
);
