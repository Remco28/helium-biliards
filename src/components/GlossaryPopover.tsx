import { ArrowUpRight, BookOpen, X } from 'lucide-react';
import type { ComprehensionLevel, GlossaryDestination, GlossaryEntry } from '../content/schema';

interface GlossaryPopoverProps {
  entry: GlossaryEntry;
  level: ComprehensionLevel;
  onClose: () => void;
  onNavigate: (dest: GlossaryDestination) => void;
}

export function GlossaryPopover({ entry, level, onClose, onNavigate }: GlossaryPopoverProps) {
  return (
    <div className="glossary-backdrop" onClick={onClose}>
      <div className="glossary-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={entry.term}>
        <div className="glossary-modal-head">
          <div className="glossary-title-row">
            <BookOpen size={15} className="accent-icon" />
            <strong>{entry.term}</strong>
            {entry.symbol && <code className="glossary-sym">{entry.symbol}</code>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close glossary">
            <X size={15} />
          </button>
        </div>

        <div className="glossary-level-note">
          Showing <strong>{level}</strong> explanation (switch globally in top bar)
        </div>

        <p className="glossary-body">{entry.summary[level]}</p>

        {entry.destinations.length > 0 && (
          <div className="glossary-links">
            <span className="glossary-links-label">Jump to</span>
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
                <ArrowUpRight size={14} />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
