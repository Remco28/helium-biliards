import { useRef, type PointerEvent } from 'react';
import type { EquipmentOverrides } from '../content/schema';
import type { ImpactReport } from '../physics/types';

interface CueContactWidgetProps {
  offsetA: number;
  offsetB: number;
  onChange: (a: number, b: number) => void;
  overrides: EquipmentOverrides;
  impact: ImpactReport | null;
}

export function CueContactWidget({
  offsetA,
  offsetB,
  onChange,
  overrides,
  impact,
}: CueContactWidgetProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);

  const size = 128;
  const cx = size / 2;
  const cy = size / 2;
  const rBall = 48;

  // Match solver effective static friction formula for exact live miscue cone preview.
  const muStatic = overrides.chalkMuStatic ?? 0.6;
  const tipRadius = overrides.tipRadiusM ?? 0.0065;
  const tipCurve = overrides.tipCurvatureM ?? 0.0105;
  const muEff = muStatic + Math.min(0.45, tipRadius / tipCurve) * 0.04;
  const safeSin = muEff / Math.sqrt(1 + muEff * muEff);
  const rSafe = Math.min(rBall, safeSin * rBall);

  const updateFromEvent = (e: PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = e.clientX - rect.left - rect.width / 2;
    const y = e.clientY - rect.top - rect.height / 2;
    const scale = size / rect.width;
    let a = (x * scale) / rBall;
    let b = (-y * scale) / rBall;
    const mag = Math.hypot(a, b);
    if (mag > 0.92) {
      a = (a / mag) * 0.92;
      b = (b / mag) * 0.92;
    }
    onChange(Number(a.toFixed(2)), Number(b.toFixed(2)));
  };

  const tipX = cx + offsetA * rBall;
  const tipY = cy - offsetB * rBall;
  const isOutside = Math.hypot(offsetA, offsetB) > safeSin;

  return (
    <div className="contact-widget">
      <div className="contact-header">
        <span>Tip Contact</span>
        <span className={isOutside || impact?.miscued ? 'badge-err' : 'badge-ok'}>
          {impact?.miscued || isOutside ? 'MISCUE' : 'SAFE'}
        </span>
      </div>
      <svg
        ref={svgRef}
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="contact-svg"
        onPointerDown={(e) => {
          dragging.current = true;
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          updateFromEvent(e);
        }}
        onPointerMove={(e) => {
          if (dragging.current) updateFromEvent(e);
        }}
        onPointerUp={() => {
          dragging.current = false;
        }}
        onDoubleClick={() => onChange(0, 0)}
      >
        {/* Cue ball */}
        <circle cx={cx} cy={cy} r={rBall} fill="#f0ebe0" stroke="#9aa2ad" strokeWidth="1.2" />
        {/* Hairline crosshairs */}
        <line x1={cx - rBall} y1={cy} x2={cx + rBall} y2={cy} stroke="rgba(18,20,23,0.18)" strokeWidth="1" />
        <line x1={cx} y1={cy - rBall} x2={cx} y2={cy + rBall} stroke="rgba(18,20,23,0.18)" strokeWidth="1" />
        {/* Safe grip ring (miscue boundary) */}
        <circle
          cx={cx}
          cy={cy}
          r={rSafe}
          fill="rgba(46, 196, 182, 0.14)"
          stroke={isOutside ? '#ef4444' : '#0e8a7d'}
          strokeWidth="1.5"
          strokeDasharray="3 2"
        />
        {/* Tip marker */}
        <circle
          cx={tipX}
          cy={tipY}
          r={7}
          fill={isOutside ? 'rgba(239,68,68,0.88)' : 'rgba(59,118,168,0.9)'}
          stroke="#111315"
          strokeWidth="1.4"
        />
        <circle cx={tipX} cy={tipY} r={1.8} fill="#ffffff" />
      </svg>
      <div className="contact-metrics">
        <span>a {offsetA >= 0 ? `+${offsetA.toFixed(2)}` : offsetA.toFixed(2)}R</span>
        <span>b {offsetB >= 0 ? `+${offsetB.toFixed(2)}` : offsetB.toFixed(2)}R</span>
      </div>
      {impact && (
        <div className="contact-metrics secondary">
          <span>Squirt {impact.squirtAngleDeg >= 0 ? `+${impact.squirtAngleDeg.toFixed(2)}` : impact.squirtAngleDeg.toFixed(2)}°</span>
          {impact.jumped && <span className="badge-warn">JUMP</span>}
        </div>
      )}
    </div>
  );
}
