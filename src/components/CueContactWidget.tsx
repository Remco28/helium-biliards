import { useRef, type PointerEvent } from 'react';
import type { EquipmentOverrides } from '../content/schema';
import type { ImpactReport } from '../physics/types';
import { CrashTestTargetSVG } from './BrandMark';

interface CueContactWidgetProps {
  offsetA: number;
  offsetB: number;
  onChange: (a: number, b: number) => void;
  overrides: EquipmentOverrides;
  impact: ImpactReport | null;
  /** Embedded permanently inside Sandbox drawer (R3 #4: A). */
  embedded?: boolean;
  /** Expandable compact corner mode for Table Mode / Calculators (R3 #5: B). */
  expanded?: boolean;
  onToggleExpand?: () => void;
}

function describeTipSpot(a: number, b: number): string {
  const parts: string[] = [];
  if (Math.abs(a) < 0.08 && Math.abs(b) < 0.08) return 'Center ball';
  if (b > 0.08) parts.push('High (follow)');
  else if (b < -0.08) parts.push('Low (draw)');
  if (a > 0.08) parts.push('Right');
  else if (a < -0.08) parts.push('Left');
  return parts.join(' · ');
}

export function CueContactWidget({
  offsetA,
  offsetB,
  onChange,
  overrides,
  impact,
  embedded = false,
  expanded = true,
  onToggleExpand,
}: CueContactWidgetProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);

  const muStatic = overrides.chalkMuStatic ?? 0.6;
  const tipRadius = overrides.tipRadiusM ?? 0.0065;
  const tipCurve = overrides.tipCurvatureM ?? 0.0105;
  const muEff = muStatic + Math.min(0.45, tipRadius / tipCurve) * 0.04;
  const safeSin = muEff / Math.sqrt(1 + muEff * muEff);
  const isOutside = Math.hypot(offsetA, offsetB) > safeSin;
  const isMiscue = isOutside || Boolean(impact?.miscued);

  // Compact expandable corner badge (R3 #5: B)
  if (!embedded && !expanded && onToggleExpand) {
    const sz = 46;
    const c = sz / 2;
    const r = 18;
    const rSafeMini = Math.min(r, safeSin * r);
    const tx = c + offsetA * r;
    const ty = c - offsetB * r;
    return (
      <button
        type="button"
        className="contact-compact"
        onClick={onToggleExpand}
        title="Click to expand interactive Tip Contact target"
        aria-label="Expand Tip Contact"
      >
        <svg width={sz} height={sz} viewBox={`0 0 ${sz} ${sz}`}>
          <circle cx={c} cy={c} r={r} fill="#f7f5ef" stroke="#111518" strokeWidth="1.8" />
          <circle
            cx={c}
            cy={c}
            r={rSafeMini}
            fill={isMiscue ? 'rgba(225, 37, 27, 0.2)' : 'rgba(13, 148, 136, 0.22)'}
            stroke={isMiscue ? '#e1251b' : '#0d9488'}
            strokeWidth="1.4"
            strokeDasharray="2.5 2"
          />
          <CrashTestTargetSVG cx={tx} cy={ty} r={5} />
        </svg>
        <span className={isMiscue ? 'badge-err' : 'badge-ok'}>
          {isMiscue ? 'MISCUE' : 'TIP +'}
        </span>
      </button>
    );
  }

  const size = embedded ? 136 : 112;
  const cx = size / 2;
  const cy = size / 2;
  const rBall = embedded ? 52 : 43;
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

  return (
    <div className={`contact-widget ${embedded ? 'embedded' : ''}`}>
      <div className="contact-header">
        <span>Tip Contact</span>
        <span className="contact-head-right">
          <span className={isMiscue ? 'badge-err' : 'badge-ok'}>
            {isMiscue ? 'MISCUE' : 'SAFE'}
          </span>
          {!embedded && onToggleExpand && (
            <button
              type="button"
              className="contact-collapse-btn"
              onClick={onToggleExpand}
              aria-label="Collapse Tip Contact"
            >
              −
            </button>
          )}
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
        <defs>
          <radialGradient id="cb-shade-mix" cx="38%" cy="32%" r="68%">
            <stop offset="0%" stopColor="#fbf8f1" />
            <stop offset="72%" stopColor="#e6dfd0" />
            <stop offset="100%" stopColor="#b8b0a0" />
          </radialGradient>
        </defs>
        <circle cx={cx} cy={cy} r={rBall} fill="url(#cb-shade-mix)" stroke="#121518" strokeWidth="2.2" />
        {/* 0.5R guide ring + clock face crosshairs */}
        <circle cx={cx} cy={cy} r={rBall * 0.5} fill="none" stroke="rgba(18,21,24,0.16)" strokeWidth="1" />
        <line x1={cx - rBall} y1={cy} x2={cx + rBall} y2={cy} stroke="rgba(18,21,24,0.22)" strokeWidth="1" />
        <line x1={cx} y1={cy - rBall} x2={cx} y2={cy + rBall} stroke="rgba(18,21,24,0.22)" strokeWidth="1" />
        {/* Safe grip ring (miscue boundary) */}
        <circle
          cx={cx}
          cy={cy}
          r={rSafe}
          fill={isMiscue ? 'rgba(225, 37, 27, 0.16)' : 'rgba(13, 148, 136, 0.18)'}
          stroke={isMiscue ? '#e1251b' : '#0d9488'}
          strokeWidth="1.9"
          strokeDasharray="3.5 2.5"
        />
        {/* Prop 6: Crash-test black/yellow target dot */}
        <CrashTestTargetSVG cx={tipX} cy={tipY} r={8} />
      </svg>
      <div className="contact-plain">{describeTipSpot(offsetA, offsetB)}</div>
      <div className="contact-metrics">
        <span>a {offsetA >= 0 ? `+${offsetA.toFixed(2)}` : offsetA.toFixed(2)}R</span>
        <span>b {offsetB >= 0 ? `+${offsetB.toFixed(2)}` : offsetB.toFixed(2)}R</span>
      </div>
      {impact && (
        <div className="contact-metrics secondary">
          {impact.miscued && impact.launchDeflectionDeg !== undefined ? (
            <span className="badge-err">
              Miscue {impact.launchDeflectionDeg >= 0 ? `+${impact.launchDeflectionDeg.toFixed(1)}` : impact.launchDeflectionDeg.toFixed(1)}°
            </span>
          ) : (
            <span>
              Squirt {impact.squirtAngleDeg >= 0 ? `+${impact.squirtAngleDeg.toFixed(2)}` : impact.squirtAngleDeg.toFixed(2)}°
            </span>
          )}
          {impact.jumped && <span className="badge-warn">JUMP</span>}
        </div>
      )}
    </div>
  );
}
