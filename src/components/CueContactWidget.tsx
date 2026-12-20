import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { EquipmentOverrides } from '../content/schema';
import type { ImpactReport } from '../physics/types';
import { CrashTestTargetSVG } from './BrandMark';

const MAX_OFFSET_R = 0.92;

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

/** Clamp tip offset vector and re-check AFTER rounding to 0.01R so quantized pairs never exceed 0.92R. */
function clampOffsetPair(rawA: number, rawB: number): [number, number] {
  let a = Number.isFinite(rawA) ? rawA : 0;
  let b = Number.isFinite(rawB) ? rawB : 0;
  const mag = Math.hypot(a, b);
  if (mag > MAX_OFFSET_R) {
    a = (a / mag) * MAX_OFFSET_R;
    b = (b / mag) * MAX_OFFSET_R;
  }
  a = Number(a.toFixed(2));
  b = Number(b.toFixed(2));
  const qMag = Math.hypot(a, b);
  if (qMag > MAX_OFFSET_R) {
    const scale = MAX_OFFSET_R / qMag;
    a = Math.trunc(a * scale * 100) / 100;
    b = Math.trunc(b * scale * 100) / 100;
  }
  return [Object.is(a, -0) ? 0 : a, Object.is(b, -0) ? 0 : b];
}

/** Clamp one edited tip axis while preserving the other axis verbatim (used for numeric typing & arrow keys). */
function clampAxisOffset(edited: number, fixed: number): number {
  const safeFixed = Number.isFinite(fixed) ? fixed : 0;
  const maxEdited = Math.sqrt(Math.max(0, MAX_OFFSET_R * MAX_OFFSET_R - safeFixed * safeFixed));
  const raw = Number.isFinite(edited) ? edited : 0;
  const bounded = Math.max(-maxEdited, Math.min(maxEdited, raw));
  const trunc = Math.trunc(bounded * 100) / 100;
  return Object.is(trunc, -0) ? 0 : trunc;
}

function describeTipSpot(a: number, b: number): string {
  if (Math.abs(a) < 0.005 && Math.abs(b) < 0.005) return 'Center ball';
  const parts: string[] = [];
  if (b >= 0.05) parts.push('High (follow)');
  else if (b <= -0.05) parts.push('Low (draw)');
  if (a >= 0.05) parts.push('Right');
  else if (a <= -0.05) parts.push('Left');
  return parts.length > 0 ? parts.join(' · ') : 'Near center';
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
  const activePointerId = useRef<number | null>(null);
  const [draftA, setDraftA] = useState(offsetA.toFixed(2));
  const [draftB, setDraftB] = useState(offsetB.toFixed(2));
  const [editingA, setEditingA] = useState(false);
  const [editingB, setEditingB] = useState(false);

  useEffect(() => {
    if (!editingA) setDraftA(offsetA.toFixed(2));
  }, [offsetA, editingA]);

  useEffect(() => {
    if (!editingB) setDraftB(offsetB.toFixed(2));
  }, [offsetB, editingB]);

  const muStatic = overrides.chalkMuStatic ?? 0.6;
  const tipRadius = overrides.tipRadiusM ?? 0.0065;
  const tipCurve = overrides.tipCurvatureM ?? 0.0105;
  const muEff = muStatic + Math.min(0.45, tipRadius / tipCurve) * 0.04;
  const safeSin = muEff / Math.sqrt(1 + muEff * muEff);
  const isOutside = Math.hypot(offsetA, offsetB) > safeSin;
  const isMiscue = isOutside || Boolean(impact?.miscued);
  const isCentered = Math.abs(offsetA) < 0.005 && Math.abs(offsetB) < 0.005;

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
        aria-label={`Expand Tip Contact (${describeTipSpot(offsetA, offsetB)})`}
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

  const size = embedded ? 142 : 122;
  const cx = size / 2;
  const cy = size / 2;
  const rBall = embedded ? 50 : 42;
  const rSafe = Math.min(rBall, safeSin * rBall);

  const updateFromEvent = (e: PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = e.clientX - rect.left - rect.width / 2;
    const y = e.clientY - rect.top - rect.height / 2;
    const scale = size / rect.width;
    const [a, b] = clampOffsetPair((x * scale) / rBall, (-y * scale) / rBall);
    onChange(a, b);
  };

  const endDrag = (e?: PointerEvent<SVGSVGElement>) => {
    if (e && activePointerId.current !== null && e.pointerId !== activePointerId.current) return;
    activePointerId.current = null;
  };

  const onSvgKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === ' ' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const step = e.shiftKey ? 0.01 : 0.05;
    let next: [number, number] | null = null;
    if (e.key === 'ArrowLeft') next = [clampAxisOffset(offsetA - step, offsetB), offsetB];
    else if (e.key === 'ArrowRight') next = [clampAxisOffset(offsetA + step, offsetB), offsetB];
    else if (e.key === 'ArrowUp') next = [offsetA, clampAxisOffset(offsetB + step, offsetA)];
    else if (e.key === 'ArrowDown') next = [offsetA, clampAxisOffset(offsetB - step, offsetA)];
    else if (e.key === 'Home' || e.key === '0') next = [0, 0];
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    onChange(next[0], next[1]);
  };

  const commitAxis = (axis: 'a' | 'b', raw: string) => {
    const parsed = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(parsed)) {
      const [na, nb] =
        axis === 'a'
          ? [clampAxisOffset(parsed, offsetB), offsetB]
          : [offsetA, clampAxisOffset(parsed, offsetA)];
      onChange(na, nb);
      setDraftA(na.toFixed(2));
      setDraftB(nb.toFixed(2));
    } else if (axis === 'a') {
      setDraftA(offsetA.toFixed(2));
    } else {
      setDraftB(offsetB.toFixed(2));
    }
    if (axis === 'a') setEditingA(false);
    else setEditingB(false);
  };

  const tipX = cx + offsetA * rBall;
  const tipY = cy - offsetB * rBall;
  const spotLabel = describeTipSpot(offsetA, offsetB);
  const ariaLabel = `Cue tip target: ${spotLabel}, side ${offsetA >= 0 ? '+' : ''}${offsetA.toFixed(2)}R, height ${offsetB >= 0 ? '+' : ''}${offsetB.toFixed(2)}R${isMiscue ? ', miscue risk' : ', safe'}. Use arrow keys to adjust, Shift for 0.01R steps, Home or 0 to center.`;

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
              title="Collapse Tip Contact"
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
        tabIndex={0}
        role="group"
        aria-label={ariaLabel}
        onKeyDown={onSvgKeyDown}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          activePointerId.current = e.pointerId;
          try {
            (e.currentTarget as Element).setPointerCapture(e.pointerId);
          } catch {
            // ignore synthetic capture failures
          }
          updateFromEvent(e);
        }}
        onPointerMove={(e) => {
          if (activePointerId.current === e.pointerId) updateFromEvent(e);
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onDoubleClick={() => onChange(0, 0)}
      >
        <title>Drag, use arrow keys (Shift for 0.01R), or double-click to center</title>
        <defs>
          <radialGradient id="cb-shade-mix" cx="38%" cy="32%" r="68%">
            <stop offset="0%" stopColor="#fbf8f1" />
            <stop offset="72%" stopColor="#e6dfd0" />
            <stop offset="100%" stopColor="#b8b0a0" />
          </radialGradient>
        </defs>
        {/* Cardinal orientation labels (never obscure the safe-grip zone) */}
        <text x={cx} y={9} textAnchor="middle" className="contact-dir-lbl">TOP</text>
        <text x={cx} y={size - 2} textAnchor="middle" className="contact-dir-lbl">LOW</text>
        <text x={4} y={cy + 3} textAnchor="start" className="contact-dir-lbl">L</text>
        <text x={size - 4} y={cy + 3} textAnchor="end" className="contact-dir-lbl">R</text>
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
        <CrashTestTargetSVG cx={tipX} cy={tipY} r={7.5} />
      </svg>
      <div className="contact-plain-row">
        <span className="contact-plain">{spotLabel}</span>
        <button
          type="button"
          className="btn-nudge contact-center-btn"
          disabled={isCentered}
          onClick={() => onChange(0, 0)}
          title="Reset tip strike to center ball (double-click dial or press 0 / Home)"
        >
          Center
        </button>
      </div>
      <div className="contact-metrics inputs">
        <label className="contact-axis-field">
          <span>a</span>
          <input
            type="number"
            className="aim-num-input tip-num-input"
            aria-label="Horizontal tip offset a in ball radii"
            step={0.01}
            min={-MAX_OFFSET_R}
            max={MAX_OFFSET_R}
            value={draftA}
            onFocus={() => setEditingA(true)}
            onChange={(e) => {
              const raw = e.target.value;
              setDraftA(raw);
              const parsed = Number(raw);
              if (raw.trim() !== '' && Number.isFinite(parsed)) {
                onChange(clampAxisOffset(parsed, offsetB), offsetB);
              }
            }}
            onBlur={(e) => commitAxis('a', e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          <span>R</span>
        </label>
        <label className="contact-axis-field">
          <span>b</span>
          <input
            type="number"
            className="aim-num-input tip-num-input"
            aria-label="Vertical tip offset b in ball radii"
            step={0.01}
            min={-MAX_OFFSET_R}
            max={MAX_OFFSET_R}
            value={draftB}
            onFocus={() => setEditingB(true)}
            onChange={(e) => {
              const raw = e.target.value;
              setDraftB(raw);
              const parsed = Number(raw);
              if (raw.trim() !== '' && Number.isFinite(parsed)) {
                onChange(offsetA, clampAxisOffset(parsed, offsetA));
              }
            }}
            onBlur={(e) => commitAxis('b', e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          <span>R</span>
        </label>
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
