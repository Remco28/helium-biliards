import type { GlossaryEntry, LessonModule, TablePreset } from './schema';

const lessonModules = import.meta.glob<LessonModule>('../../content/lessons/*.json', {
  eager: true,
  import: 'default',
});

const glossaryModules = import.meta.glob<GlossaryEntry>('../../content/glossary/*.json', {
  eager: true,
  import: 'default',
});

export const LESSONS: LessonModule[] = Object.values(lessonModules).sort((a, b) => {
  const pa = a.phase === 'qa' ? 99 : a.phase;
  const pb = b.phase === 'qa' ? 99 : b.phase;
  if (pa !== pb) return pa - pb;
  return a.order - b.order;
});

export const GLOSSARY: GlossaryEntry[] = Object.values(glossaryModules).sort((a, b) =>
  a.term.localeCompare(b.term),
);

export const LESSON_BY_ID = new Map<string, LessonModule>(LESSONS.map((l) => [l.id, l]));
export const GLOSSARY_BY_ID = new Map<string, GlossaryEntry>(GLOSSARY.map((g) => [g.id, g]));

export const PRESET_BY_ID = new Map<string, { preset: TablePreset; lessonId: string }>();
for (const lesson of LESSONS) {
  for (const preset of lesson.presets) {
    PRESET_BY_ID.set(preset.id, { preset, lessonId: lesson.id });
  }
}
