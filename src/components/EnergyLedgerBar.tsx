import type { EnergyLedger } from '../physics/types';

interface EnergyLedgerBarProps {
  energy: EnergyLedger | null;
}

const SEGMENTS: Array<{ key: keyof EnergyLedger; label: string; color: string }> = [
  { key: 'tipLoss', label: 'Tip', color: '#94a3b8' },
  { key: 'slateLoss', label: 'Slate', color: '#facc15' },
  { key: 'ballBallLoss', label: 'Balls', color: '#38bdf8' },
  { key: 'cushionLoss', label: 'Rails', color: '#a78bfa' },
  { key: 'clothLoss', label: 'Cloth', color: '#f5821f' },
  { key: 'pocketLoss', label: 'Pocket', color: '#e11d48' },
  { key: 'finalEnergy', label: 'Left', color: '#2ec4b6' },
];

export function EnergyLedgerBar({ energy }: EnergyLedgerBarProps) {
  if (!energy || energy.cueKeIn <= 1e-9) {
    return (
      <div className="energy-ledger">
        <span className="energy-label">Energy</span>
        <div className="energy-track empty" />
        <span className="energy-total">—</span>
      </div>
    );
  }

  return (
    <div className="energy-ledger" title={`Cue KE in: ${energy.cueKeIn.toFixed(3)} J`}>
      <span className="energy-label">Energy</span>
      <div className="energy-track">
        {SEGMENTS.map((seg) => {
          const val = energy[seg.key];
          const pct = Math.max(0, (val / energy.cueKeIn) * 100);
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
      <span className="energy-total">{energy.cueKeIn.toFixed(2)} J</span>
    </div>
  );
}
