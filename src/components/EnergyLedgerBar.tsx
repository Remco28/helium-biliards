import type { EnergyLedger } from '../physics/types';

interface EnergyLedgerBarProps {
  energy: EnergyLedger | null;
}

const SEGMENTS: Array<{ key: keyof EnergyLedger; label: string; color: string }> = [
  { key: 'tipLoss', label: 'Tip', color: '#64748b' },
  { key: 'slateLoss', label: 'Slate', color: '#ffd200' },
  { key: 'ballBallLoss', label: 'Balls', color: '#0066cc' },
  { key: 'cushionLoss', label: 'Rails', color: '#7c3aed' },
  { key: 'clothLoss', label: 'Cloth', color: '#ea580c' },
  { key: 'pocketLoss', label: 'Pocket', color: '#be123c' },
  { key: 'finalEnergy', label: 'Left', color: '#0d9488' },
];

export function EnergyLedgerBar({ energy }: EnergyLedgerBarProps) {
  const totalIn = energy ? energy.cueKeIn + (energy.initialPeIn ?? 0) : 0;
  if (!energy || totalIn <= 1e-9) {
    return (
      <div className="energy-ledger">
        <span className="energy-label">Energy</span>
        <div className="energy-track empty" />
        <span className="energy-total">—</span>
      </div>
    );
  }

  const parts: string[] = [];
  if (energy.cueKeIn > 1e-9) parts.push(`Cue KE: ${energy.cueKeIn.toFixed(3)} J`);
  if ((energy.initialPeIn ?? 0) > 1e-9) parts.push(`Initial PE: ${energy.initialPeIn.toFixed(3)} J`);

  return (
    <div className="energy-ledger" title={parts.join(' · ')}>
      <span className="energy-label">Energy</span>
      <div className="energy-track">
        {SEGMENTS.map((seg) => {
          const val = energy[seg.key];
          const pct = Math.max(0, (val / totalIn) * 100);
          if (pct < 0.3) return null;
          return (
            <div
              key={seg.key}
              className="energy-seg"
              style={{ width: `${pct}%`, background: seg.color }}
              title={`${seg.label}: ${val.toFixed(3)} J (${pct.toFixed(1)}%)`}
            />
          );
        })}
      </div>
      <span className="energy-total">{totalIn.toFixed(2)} J</span>
    </div>
  );
}
