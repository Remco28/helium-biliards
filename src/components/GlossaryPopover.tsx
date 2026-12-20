import { ArrowUpRight, BookOpen, X } from 'lucide-react';
import type { ComprehensionLevel, GlossaryDestination, GlossaryEntry } from '../content/schema';

interface GlossaryPopoverProps {
  entry: GlossaryEntry;
  level: ComprehensionLevel;
  onLevelChange: (lvl: ComprehensionLevel) => void;
  onClose: () => void;
  onNavigate: (dest: GlossaryDestination) => void;
}

const LEVELS: Array<{ id: ComprehensionLevel; label: string }> = [
  { id: 'plain', label: 'Plain' },
  { id: 'practical', label: 'Prac' },
  { id: 'technical', label: 'Tech' },
];

export function GlossaryPopover({
  entry,
  level,
  onLevelChange,
  onClose,
  onNavigate,
}: GlossaryPopoverProps) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <aside
        className="glossary-sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={entry.term}
      >
        <div className="glossary-sheet-head">
          <div className="glossary-title-row">
            <BookOpen size={17} />
            <strong>{entry.term}</strong>
            {entry.symbol && <code className="glossary-sym">{entry.symbol}</code>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close glossary">
            <X size={16} />
          </button>
        </div>

        <div className="glossary-sheet-body">
          <div className="glossary-toggle-bar">
            <span>Explanation level</span>
            <div className="lvl-toggle sm" role="group" aria-label="Glossary comprehension level">
              {LEVELS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className={level === l.id ? 'active' : ''}
                  onClick={() => onLevelChange(l.id)}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>

          <p className="glossary-prose">{entry.summary[level]}</p>

          {entry.units && (
            <div className="sticky-note tone-note">
              <div className="sticky-title">Lab Units</div>
              <p>{entry.units}</p>
            </div>
          )}

          {entry.destinations.length > 0 && (
            <div className="glossary-links">
              <span className="strip-label">Jump into the lab</span>
              {entry.destinations.map((dest, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="glossary-dest-btn"
                  onClick={() => {
                    onNavigate(dest);
                    onClose();
                  }}
                >
                  <span>{dest.label}</span>
                  <ArrowUpRight size={15} />
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
