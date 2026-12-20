import { useEffect, useState } from 'react';

export function wrapAimDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const mod = ((((deg + 180) % 360) + 360) % 360) - 180;
  const res = mod === -180 && deg > 0 ? 180 : mod;
  return Number(res.toFixed(2));
}

function clampAim(deg: number, min: number, max: number, wrap: boolean): number {
  if (!Number.isFinite(deg)) return Math.min(max, Math.max(min, 0));
  if (wrap) return wrapAimDeg(deg);
  return Number(Math.min(max, Math.max(min, deg)).toFixed(2));
}

interface AimControlProps {
  label?: string;
  value: number;
  min?: number;
  max?: number;
  wrap?: boolean;
  sliderStep?: number;
  compact?: boolean;
  disabled?: boolean;
  onChange: (deg: number) => void;
}

/**
 * Shared precision aim control used across Full Game, Sandbox, Calculators, and Lessons.
 * Physics coords: +aimDeg rotates Left (counterclockwise from above), -aimDeg rotates Right (clockwise).
 */
export function AimControl({
  label = 'Aim angle',
  value,
  min = -180,
  max = 180,
  wrap = min === -180 && max === 180,
  sliderStep = 0.05,
  compact = false,
  disabled = false,
  onChange,
}: AimControlProps) {
  const [draft, setDraft] = useState<string>(value.toFixed(2));
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (disabled) setEditing(false);
  }, [disabled]);

  useEffect(() => {
    if (!editing) setDraft(value.toFixed(2));
  }, [value, editing]);

  const applyDelta = (delta: number) => {
    onChange(clampAim(value + delta, min, max, wrap));
  };

  const commitDraft = (raw: string) => {
    const parsed = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(parsed) && Math.abs(parsed) <= 1e6) {
      const next = clampAim(parsed, min, max, wrap);
      onChange(next);
      setDraft(next.toFixed(2));
    } else {
      setDraft(value.toFixed(2));
    }
    setEditing(false);
  };

  const numInput = (
    <span className="aim-input-wrap">
      <input
        type="number"
        className="aim-num-input"
        aria-label={`${label} in degrees`}
        step={0.01}
        min={min}
        max={max}
        disabled={disabled}
        value={draft}
        onFocus={() => setEditing(true)}
        onChange={(e) => {
          const raw = e.target.value;
          setDraft(raw);
          const parsed = Number(raw);
          if (raw.trim() !== '' && Number.isFinite(parsed) && Math.abs(parsed) <= 1e6) {
            onChange(clampAim(parsed, min, max, wrap));
          }
        }}
        onBlur={(e) => commitDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <span className="aim-deg-unit">°</span>
    </span>
  );

  const nudgeButtons = (
    <>
      <button
        type="button"
        className="btn-nudge"
        disabled={disabled}
        onClick={() => applyDelta(-0.5)}
        title="Turn aim right (clockwise) 0.50°"
        aria-label="Turn aim right 0.50 degrees"
      >
        ↻−0.5°
      </button>
      <button
        type="button"
        className="btn-nudge"
        disabled={disabled}
        onClick={() => applyDelta(-0.05)}
        title="Fine turn right (clockwise) 0.05°"
        aria-label="Turn aim right 0.05 degrees"
      >
        −0.05°
      </button>
      {!compact && numInput}
      <button
        type="button"
        className="btn-nudge"
        disabled={disabled}
        onClick={() => applyDelta(0.05)}
        title="Fine turn left (counterclockwise) 0.05°"
        aria-label="Turn aim left 0.05 degrees"
      >
        +0.05°
      </button>
      <button
        type="button"
        className="btn-nudge"
        disabled={disabled}
        onClick={() => applyDelta(0.5)}
        title="Turn aim left (counterclockwise) 0.50°"
        aria-label="Turn aim left 0.50 degrees"
      >
        +0.5°↺
      </button>
    </>
  );

  return (
    <div className={`step-slider aim-control ${compact ? 'compact' : ''}`}>
      <span className="step-slider-row">
        <span>{label}</span>
        {compact ? numInput : <span className="nudge-group">{nudgeButtons}</span>}
      </span>
      {compact && <div className="nudge-group compact-row">{nudgeButtons}</div>}
      <input
        type="range"
        aria-label={`${label} slider`}
        title={`Coarse slider (${sliderStep.toFixed(2)}° steps); typed box keeps exact 0.01°`}
        min={min}
        max={max}
        step={sliderStep}
        disabled={disabled}
        value={Math.min(max, Math.max(min, value))}
        onChange={(e) => onChange(clampAim(Number(e.target.value), min, max, wrap))}
      />
    </div>
  );
}

interface SpeedControlProps {
  label?: string;
  value: number;
  min?: number;
  max?: number;
  sliderStep?: number;
  disabled?: boolean;
  onChange: (mps: number) => void;
}

/** Speed slider paired with an exact 0.01 m/s numeric input so solver outputs never quantize on touch. */
export function SpeedControl({
  label = 'Speed',
  value,
  min = 0.5,
  max = 5.0,
  sliderStep = 0.05,
  disabled = false,
  onChange,
}: SpeedControlProps) {
  const [draft, setDraft] = useState<string>(value.toFixed(2));
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (disabled) setEditing(false);
  }, [disabled]);

  useEffect(() => {
    if (!editing) setDraft(value.toFixed(2));
  }, [value, editing]);

  const clampSpeed = (mps: number) => Number(Math.min(max, Math.max(min, mps)).toFixed(2));

  const commitDraft = (raw: string) => {
    const parsed = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(parsed)) {
      const next = clampSpeed(parsed);
      onChange(next);
      setDraft(next.toFixed(2));
    } else {
      setDraft(value.toFixed(2));
    }
    setEditing(false);
  };

  return (
    <div className="step-slider">
      <span className="step-slider-row">
        <span>{label}</span>
        <span className="aim-input-wrap">
          <input
            type="number"
            className="aim-num-input speed-num-input"
            aria-label={`${label} in meters per second`}
            step={0.01}
            min={min}
            max={max}
            disabled={disabled}
            value={draft}
            onFocus={() => setEditing(true)}
            onChange={(e) => {
              const raw = e.target.value;
              setDraft(raw);
              const parsed = Number(raw);
              if (raw.trim() !== '' && Number.isFinite(parsed) && parsed >= min && parsed <= max) {
                onChange(clampSpeed(parsed));
              }
            }}
            onBlur={(e) => commitDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          <span className="aim-deg-unit">m/s</span>
        </span>
      </span>
      <input
        type="range"
        aria-label={`${label} slider`}
        min={min}
        max={max}
        step={sliderStep}
        disabled={disabled}
        value={Math.min(max, Math.max(min, value))}
        onChange={(e) => onChange(clampSpeed(Number(e.target.value)))}
      />
    </div>
  );
}
