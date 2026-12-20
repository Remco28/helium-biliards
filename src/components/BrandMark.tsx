/**
 * Shared iconic Mix A props (D-024): periodic [2 He] tile, mini emblem,
 * and black/yellow crash-test quadrant target disc.
 */

export function HeliumTile() {
  return (
    <span className="he-tile" aria-hidden="true">
      <span className="an">2</span>
      <span className="sy">He</span>
      <span className="am">4.0026</span>
    </span>
  );
}

export function HeliumMini({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`he-mini ${compact ? 'compact' : ''}`} aria-hidden="true">
      {!compact && <small>2</small>}He
    </span>
  );
}

export function CrashTestTargetSVG({
  cx,
  cy,
  r,
}: {
  cx: number;
  cy: number;
  r: number;
}) {
  return (
    <g transform={`translate(${cx},${cy})`}>
      <circle r={r} fill="#ffd200" stroke="#111518" strokeWidth="1.25" />
      <path d={`M0,0 L0,${-r} A${r},${r} 0 0,1 ${r},0 Z`} fill="#111518" />
      <path d={`M0,0 L0,${r} A${r},${r} 0 0,1 ${-r},0 Z`} fill="#111518" />
      <circle r={r * 0.34} fill="#e1251b" stroke="#ffffff" strokeWidth="0.9" />
    </g>
  );
}
