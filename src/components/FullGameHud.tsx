import { useEffect, useState } from 'react';
import { Copy, Check, Pause, Play, RotateCcw, Users, Wifi, X, Zap } from 'lucide-react';
import type { CueShotConfig } from '../content/schema';
import type { SeatRole } from '../game/matchSync';
import type { GameRulesConfig, GameState, GameVariant } from '../game/rules';
import {
  VARIANT_OPTIONS,
  type OnlineStatus,
  type PickMode,
  type PlayMode,
} from '../game/useFullGameController';
import { formatTableCode } from '../net/protocol';
import type { SimResult } from '../physics/types';
import { HeliumMini } from './BrandMark';
import { CueContactWidget } from './CueContactWidget';

export const GAME_POCKET_NAMES: Record<number, string> = {
  0: 'Head-Right',
  1: 'Side-Right',
  2: 'Foot-Right',
  3: 'Head-Left',
  4: 'Side-Left',
  5: 'Foot-Left',
};

const REPLAY_SPEEDS = [0.25, 0.5, 1.0];

interface FullGameTopLeftProps {
  variant: GameVariant;
  mode: PlayMode;
  match: GameState | null;
  onlineCode: string | null;
  seatsLocked: boolean;
  seatRole: SeatRole;
  onPause: () => void;
  onLeave: () => void;
}

export function FullGameTopLeft({
  variant,
  mode,
  match,
  onlineCode,
  seatsLocked,
  seatRole,
  onPause,
  onLeave,
}: FullGameTopLeftProps) {
  const [confirmLeave, setConfirmLeave] = useState(false);
  const activeVar = match?.config.variant ?? variant;
  const label = VARIANT_OPTIONS.find((v) => v.id === activeVar)?.short ?? activeVar.toUpperCase();
  const modeBadge =
    mode === 'local'
      ? 'LOCAL'
      : seatRole === 'spectator'
        ? 'SPECTATOR'
        : onlineCode
          ? `P2P · ${formatTableCode(onlineCode)}`
          : 'ONLINE';
  const needsConfirm =
    mode === 'online' &&
    match !== null &&
    match.winner === null &&
    seatsLocked &&
    seatRole !== 'spectator';

  useEffect(() => {
    if (!needsConfirm) setConfirmLeave(false);
  }, [needsConfirm]);

  return (
    <div className="t-tl">
      <button type="button" className="m-btn compact" onClick={onPause}>
        <span className="m-key">ESC</span>
      </button>
      <div className="t-pill">
        <HeliumMini compact />
        <span>{label}</span>
        <em>{modeBadge}</em>
      </div>
      {(match || onlineCode) &&
        (confirmLeave && needsConfirm ? (
          <>
            <span className="t-pill">Leave live match?</span>
            <button
              type="button"
              className="m-btn compact"
              onClick={() => {
                setConfirmLeave(false);
                onLeave();
              }}
            >
              Confirm
            </button>
            <button
              type="button"
              className="m-btn compact"
              onClick={() => setConfirmLeave(false)}
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            className="m-btn compact"
            onClick={() => {
              if (needsConfirm) setConfirmLeave(true);
              else onLeave();
            }}
          >
            <X size={12} /> {match ? 'Leave' : 'Cancel'}
          </button>
        ))}
    </div>
  );
}

interface FullGameMatchBugProps {
  match: GameState | null;
  variant: GameVariant;
  mode: PlayMode;
  seatRole: SeatRole;
}

export function FullGameMatchBug({ match, variant, mode, seatRole }: FullGameMatchBugProps) {
  if (!match) {
    const label = VARIANT_OPTIONS.find((v) => v.id === variant)?.short ?? variant.toUpperCase();
    return (
      <div className="match-bug" aria-label="Match scoreboard">
        <div className="mb-side">
          <span>PLAYER 1</span>
          <span className="mb-score">0</span>
        </div>
        <div className="mb-mid">{label} · SETUP</div>
        <div className="mb-side">
          <span className="mb-score">0</span>
          <span>PLAYER 2</span>
        </div>
      </div>
    );
  }

  const varLabel =
    VARIANT_OPTIONS.find((v) => v.id === match.config.variant)?.short ??
    match.config.variant.toUpperCase();
  const centerTag =
    match.winner !== null
      ? 'WIN!'
      : match.isBreakShot
        ? 'BREAK'
        : match.ballInHand
          ? match.ballInHandKitchenOnly
            ? 'KITCHEN'
            : 'BIH'
          : `SHOT ${match.shotNumber + 1}`;

  const renderBadge = (idx: 0 | 1) => {
    if (match.config.variant === '8-ball' && match.groups[idx]) {
      return (
        <span className={`mb-tag ${match.groups[idx]}`}>
          {match.groups[idx] === 'solids' ? 'SOL' : 'STR'}
        </span>
      );
    }
    if (match.config.variant === 'one-pocket') {
      return (
        <span className="mb-tag">
          {match.targetPockets[idx] === 2 ? 'FR' : 'FL'}
        </span>
      );
    }
    if (mode === 'online' && seatRole === idx) {
      return <span className="mb-tag you">YOU</span>;
    }
    return null;
  };

  const renderFouls = (idx: 0 | 1) => {
    if (!match.config.threeFoulRule || match.consecutiveFouls[idx] === 0) return null;
    return (
      <span className="mb-foul" title="Consecutive fouls (3 = loss/penalty)">
        F{match.consecutiveFouls[idx]}
      </span>
    );
  };

  return (
    <div className="match-bug" aria-label="Match scoreboard">
      <div
        className={`mb-side ${match.winner === 0 ? 'winner' : match.winner === null && match.turn === 0 ? 'turn-active' : ''}`}
      >
        <span className="mb-name">{match.players[0]}</span>
        {renderBadge(0)}
        {renderFouls(0)}
        <span className="mb-score">{match.scores[0]}</span>
      </div>
      <div className="mb-mid">
        <span>{varLabel}</span>
        <em>{centerTag}</em>
      </div>
      <div
        className={`mb-side ${match.winner === 1 ? 'winner' : match.winner === null && match.turn === 1 ? 'turn-active' : ''}`}
      >
        <span className="mb-score">{match.scores[1]}</span>
        {renderFouls(1)}
        {renderBadge(1)}
        <span className="mb-name">{match.players[1]}</span>
      </div>
    </div>
  );
}

interface FullGameBottomHudProps {
  mode: PlayMode;
  setMode: (m: PlayMode) => void;
  variant: GameVariant;
  onSelectVariant: (v: GameVariant) => void;
  playerNames: [string, string];
  setPlayerNames: (names: [string, string]) => void;
  ruleOverrides: GameRulesConfig;
  setRuleOverrides: (cfg: GameRulesConfig) => void;
  match: GameState | null;
  cue: CueShotConfig;
  setCue: (updater: (c: CueShotConfig) => CueShotConfig) => void;
  pickMode: PickMode;
  setPickMode: (m: PickMode) => void;
  calledBallId: number | null;
  setCalledBallId: (id: number | null) => void;
  calledPocketId: number | null;
  setCalledPocketId: (id: number | null) => void;
  placeError: string | null;
  activeSim: SimResult | null;
  lastSim: SimResult | null;
  isReplayingLast: boolean;
  isAnimatingLive: boolean;
  isPlaying: boolean;
  setIsPlaying: (p: boolean | ((prev: boolean) => boolean)) => void;
  playTime: number;
  setPlayTime: (t: number) => void;
  playbackSpeed: number;
  setPlaybackSpeed: (s: number) => void;
  shotBusy: boolean;
  isMyTurn: boolean;
  codeInput: string;
  setCodeInput: (c: string) => void;
  onlineCode: string | null;
  onlineStatus: OnlineStatus;
  onlineError: string | null;
  lastRejected: string | null;
  memberCount: number;
  seatsLocked: boolean;
  opponentPresent: boolean;
  pendingRebindPeerId: string | null;
  onAcceptRebind: () => void;
  onIgnoreRebind: () => void;
  seatRole: SeatRole;
  driftNotice: string | null;
  copiedLink: boolean;
  tipExpanded: boolean;
  onToggleTip: () => void;
  onStartLocal: () => void;
  onConnectOnline: (isHost: boolean) => void;
  onCopyInvite: () => void;
  onRematch: () => void;
  onLeave: () => void;
  onShoot: () => void;
  onStartReplayLast: () => void;
  onStopReplayLast: () => void;
}

export function FullGameBottomHud(props: FullGameBottomHudProps) {
  const {
    mode,
    setMode,
    variant,
    onSelectVariant,
    playerNames,
    setPlayerNames,
    ruleOverrides,
    setRuleOverrides,
    match,
    cue,
    setCue,
    pickMode,
    setPickMode,
    calledBallId,
    setCalledBallId,
    calledPocketId,
    setCalledPocketId,
    placeError,
    activeSim,
    lastSim,
    isReplayingLast,
    isAnimatingLive,
    isPlaying,
    setIsPlaying,
    playTime,
    setPlayTime,
    playbackSpeed,
    setPlaybackSpeed,
    shotBusy,
    isMyTurn,
    codeInput,
    setCodeInput,
    onlineCode,
    onlineStatus,
    onlineError,
    lastRejected,
    memberCount,
    seatsLocked,
    opponentPresent,
    pendingRebindPeerId,
    onAcceptRebind,
    onIgnoreRebind,
    seatRole,
    driftNotice,
    copiedLink,
    tipExpanded,
    onToggleTip,
    onStartLocal,
    onConnectOnline,
    onCopyInvite,
    onRematch,
    onLeave,
    onShoot,
    onStartReplayLast,
    onStopReplayLast,
  } = props;

  const [confirmLeave, setConfirmLeave] = useState(false);
  const [aimDraft, setAimDraft] = useState<string>(cue.aimDeg.toFixed(2));
  const [editingAim, setEditingAim] = useState(false);
  const canInteractNow = Boolean(match && isMyTurn && !shotBusy && !isAnimatingLive);

  useEffect(() => {
    if (!canInteractNow) setEditingAim(false);
  }, [canInteractNow]);

  useEffect(() => {
    if (!editingAim) setAimDraft(cue.aimDeg.toFixed(2));
  }, [cue.aimDeg, editingAim]);

  const wrapAim = (deg: number): number => {
    if (!Number.isFinite(deg)) return 0;
    const mod = ((((deg + 180) % 360) + 360) % 360) - 180;
    const res = mod === -180 && deg > 0 ? 180 : mod;
    return Number(res.toFixed(2));
  };

  const commitAimDraft = (raw: string) => {
    const parsed = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(parsed) && Math.abs(parsed) <= 1e6) {
      const wrapped = wrapAim(parsed);
      setCue((c) => ({ ...c, aimDeg: wrapped }));
      setAimDraft(wrapped.toFixed(2));
    } else {
      setAimDraft(cue.aimDeg.toFixed(2));
    }
    setEditingAim(false);
  };

  // LOBBY / MATCH SETUP
  if (!match) {
    return (
      <div className="t-bot">
        <div className="t-step-card game-card">
          <span
            className="tape"
            style={{ top: -7, left: 16, width: 38, height: 10, transform: 'rotate(-5deg)' }}
          />
          <div className="t-step-head">
            <h2 className="t-step-title">MATCH SETUP</h2>
            <div className="hud-group" role="group" aria-label="Match mode">
              <button
                type="button"
                className={`hud-seg-btn ${mode === 'local' ? 'active' : ''}`}
                onClick={() => setMode('local')}
              >
                <Users size={11} /> Local
              </button>
              <button
                type="button"
                className={`hud-seg-btn ${mode === 'online' ? 'active blue' : ''}`}
                onClick={() => setMode('online')}
              >
                <Wifi size={11} /> Online P2P
              </button>
            </div>
          </div>

          <div className="game-variant-grid" role="group" aria-label="Game variant">
            {VARIANT_OPTIONS.map((v) => (
              <button
                key={v.id}
                type="button"
                className={`btn-mini ${variant === v.id ? 'active' : ''}`}
                onClick={() => onSelectVariant(v.id)}
              >
                {v.label}
              </button>
            ))}
          </div>

          <div className="game-name-row">
            <label className="game-field">
              <span>{mode === 'local' ? 'Player 1' : 'Your Name'}</span>
              <input
                type="text"
                maxLength={18}
                value={playerNames[0]}
                onChange={(e) => setPlayerNames([e.target.value, playerNames[1]])}
              />
            </label>
            {mode === 'local' && (
              <label className="game-field">
                <span>Player 2</span>
                <input
                  type="text"
                  maxLength={18}
                  value={playerNames[1]}
                  onChange={(e) => setPlayerNames([playerNames[0], e.target.value])}
                />
              </label>
            )}
          </div>

          <div className="game-rules-row">
            <label className="game-check">
              <input
                type="checkbox"
                checked={ruleOverrides.callShot}
                onChange={(e) =>
                  setRuleOverrides({ ...ruleOverrides, callShot: e.target.checked })
                }
              />
              Call Shot
            </label>
            <label className="game-check">
              <input
                type="checkbox"
                checked={ruleOverrides.threeFoulRule}
                onChange={(e) =>
                  setRuleOverrides({ ...ruleOverrides, threeFoulRule: e.target.checked })
                }
              />
              3-Foul Rule
            </label>
            <label className="game-check">
              <input
                type="checkbox"
                checked={ruleOverrides.kitchenOnBreakScratch}
                onChange={(e) =>
                  setRuleOverrides({
                    ...ruleOverrides,
                    kitchenOnBreakScratch: e.target.checked,
                  })
                }
              />
              Kitchen Break
            </label>
            {(variant === '14.1' || variant === 'one-pocket' || variant === 'bank-pool') && (
              <label className="game-score-input">
                <span>To</span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={ruleOverrides.targetScore}
                  onChange={(e) =>
                    setRuleOverrides({
                      ...ruleOverrides,
                      targetScore: Math.max(1, Math.min(200, Math.floor(Number(e.target.value) || 1))),
                    })
                  }
                />
              </label>
            )}
          </div>

          {mode === 'local' ? (
            <div className="t-step-nav">
              <span className="game-hint">Pass-and-play · Lab-grade physics</span>
              <button type="button" className="m-btn compact yellow" onClick={onStartLocal}>
                <Zap size={12} /> Start Match
              </button>
            </div>
          ) : (
            <div className="game-online-box">
              <div className="game-online-row">
                <input
                  type="text"
                  className="game-code-input"
                  placeholder="ABCD-EFGH"
                  maxLength={16}
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                  aria-label="Table invite code"
                />
                <button
                  type="button"
                  className="m-btn compact"
                  disabled={onlineStatus === 'connecting'}
                  onClick={() => onConnectOnline(false)}
                >
                  Join Table
                </button>
                <button
                  type="button"
                  className="m-btn compact yellow"
                  disabled={onlineStatus === 'connecting'}
                  onClick={() => onConnectOnline(true)}
                >
                  Create Table
                </button>
              </div>
              {onlineStatus === 'connecting' && (
                <div className="game-status">Connecting over serverless WebRTC relays...</div>
              )}
              {onlineStatus === 'waiting' && onlineCode && (
                <div className="game-status">
                  Table <code>{formatTableCode(onlineCode)}</code> ready · waiting for opponent...
                  <button type="button" className="btn-mini" onClick={onCopyInvite}>
                    {copiedLink ? <Check size={11} /> : <Copy size={11} />}{' '}
                    {copiedLink ? 'Copied' : 'Copy Link'}
                  </button>
                </div>
              )}
              {onlineError && <div className="game-err">{onlineError}</div>}
              <span className="game-hint">
                Zero server · WebRTC P2P via Nostr relays (1st 2 play, extras spectate)
              </span>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ACTIVE MATCH
  const objectBalls = match.balls.filter((b) => b.id !== 0);
  const canInteract = isMyTurn && !shotBusy && !isAnimatingLive;
  const canCallShot = match.config.callShot && !match.isBreakShot;
  const turnHeading =
    match.winner !== null
      ? `WINNER: ${match.players[match.winner]}`
      : mode === 'online'
        ? seatRole === 'spectator'
          ? `SPECTATING · ${match.players[match.turn]}`
          : seatRole === 'unseated'
            ? 'WAITING FOR OPPONENT'
            : isMyTurn
              ? `YOUR TURN · ${match.players[match.turn]}`
              : `OPPONENT'S TURN · ${match.players[match.turn]}`
        : `${match.players[match.turn]}'S TURN`;

  const shootDisabled = !canInteract || onlineStatus === 'duplicate-tab';
  const shootLabel = isAnimatingLive
    ? 'IN MOTION...'
    : shotBusy
      ? 'SIMULATING...'
      : match.winner !== null
        ? 'MATCH OVER'
        : isMyTurn
          ? 'SHOOT!'
          : seatRole === 'spectator'
            ? 'SPECTATING'
            : 'WAITING...';

  return (
    <div className="t-bot">
      {/* Bottom-Left Sticky Turn & Control Card */}
      <div className="t-step-card game-card">
        <span
          className="tape"
          style={{ top: -7, left: 16, width: 38, height: 10, transform: 'rotate(-5deg)' }}
        />
        <div className="t-step-head">
          <h2 className="t-step-title">{turnHeading}</h2>
          {mode === 'online' && onlineCode && (
            <button type="button" className="btn-mini" onClick={onCopyInvite} title="Copy full invite link">
              {copiedLink ? <Check size={11} /> : <Copy size={11} />}
              {copiedLink ? 'Link Copied' : `Copy Link · ${formatTableCode(onlineCode)}`}
            </button>
          )}
        </div>

        <p className="t-step-prose">{match.lastSummary}</p>

        {mode === 'online' && onlineStatus === 'waiting' && (
          <div className="game-status">
            Waiting for opponent to join ({memberCount + 1}/2). Share the invite link above.
          </div>
        )}
        {mode === 'online' && seatsLocked && !opponentPresent && onlineStatus !== 'waiting' && (
          <div className="game-err">
            Opponent disconnected — waiting to reconnect. Actions paused so the match stays in sync.
          </div>
        )}
        {pendingRebindPeerId && (
          <div className="game-status">
            <span>
              Opponent&apos;s seat is empty — give it to peer <code>…{pendingRebindPeerId.slice(-6)}</code>?
            </span>
            <button type="button" className="btn-mini active" onClick={onAcceptRebind}>
              Accept
            </button>
            <button type="button" className="btn-mini" onClick={onIgnoreRebind}>
              Ignore
            </button>
          </div>
        )}
        {driftNotice && <div className="game-status">{driftNotice}</div>}
        {lastRejected && <div className="game-err">{lastRejected}</div>}
        {onlineError && <div className="game-err">{onlineError}</div>}
        {placeError && <div className="game-err">{placeError}</div>}

        {/* Table click action selector + ball-in-hand / call-shot helpers */}
        {canInteract && (
          <div className="quick-row">
            <button
              type="button"
              className={`btn-mini ${pickMode === 'aim' ? 'active' : ''}`}
              onClick={() => setPickMode('aim')}
              title="Click cloth to aim cue stick toward that point"
            >
              Click: Aim
            </button>
            {match.ballInHand && (
              <button
                type="button"
                className={`btn-mini ${pickMode === 'place' ? 'active' : ''}`}
                onClick={() => setPickMode('place')}
                title="Click cloth to place cue ball"
              >
                {match.ballInHandKitchenOnly ? 'Place CB (Kitchen)' : 'Place CB (BIH)'}
              </button>
            )}
            {canCallShot && (
              <button
                type="button"
                className={`btn-mini ${pickMode === 'call' ? 'active' : ''}`}
                onClick={() => setPickMode('call')}
                title="Click an object ball and pocket to call your shot"
              >
                Call Shot
              </button>
            )}
          </div>
        )}

        {canInteract && canCallShot && (
          <div className="game-call-row">
            <label className="game-field inline">
              <span>Ball</span>
              <select
                value={calledBallId ?? ''}
                onChange={(e) => setCalledBallId(e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">None</option>
                {objectBalls.map((b) => (
                  <option key={b.id} value={b.id}>
                    #{b.id}
                  </option>
                ))}
              </select>
            </label>
            <label className="game-field inline">
              <span>Pocket</span>
              <select
                value={calledPocketId ?? ''}
                onChange={(e) => setCalledPocketId(e.target.value === '' ? null : Number(e.target.value))}
              >
                <option value="">None</option>
                {[0, 1, 2, 3, 4, 5].map((pid) => (
                  <option key={pid} value={pid}>
                    {GAME_POCKET_NAMES[pid]}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {/* Aim / Speed / Elevation sliders */}
        {canInteract && (
          <div className="t-step-controls">
            <div className="step-slider">
              <span className="step-slider-row">
                <span>Aim angle</span>
                <span className="nudge-group">
                  <button
                    type="button"
                    className="btn-nudge"
                    onClick={() => setCue((c) => ({ ...c, aimDeg: wrapAim(c.aimDeg - 0.5) }))}
                    title="Nudge aim −0.50°"
                  >
                    −0.5°
                  </button>
                  <button
                    type="button"
                    className="btn-nudge"
                    onClick={() => setCue((c) => ({ ...c, aimDeg: wrapAim(c.aimDeg - 0.05) }))}
                    title="Fine nudge aim −0.05°"
                  >
                    −0.05°
                  </button>
                  <input
                    type="number"
                    className="aim-num-input"
                    aria-label="Aim angle in degrees"
                    step={0.01}
                    min={-180}
                    max={180}
                    value={aimDraft}
                    onFocus={() => setEditingAim(true)}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAimDraft(val);
                      const parsed = Number(val);
                      if (val.trim() !== '' && Number.isFinite(parsed) && Math.abs(parsed) <= 1e6) {
                        setCue((c) => ({ ...c, aimDeg: wrapAim(parsed) }));
                      }
                    }}
                    onBlur={(e) => commitAimDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.currentTarget.blur();
                      }
                    }}
                  />
                  <span className="aim-deg-unit">°</span>
                  <button
                    type="button"
                    className="btn-nudge"
                    onClick={() => setCue((c) => ({ ...c, aimDeg: wrapAim(c.aimDeg + 0.05) }))}
                    title="Fine nudge aim +0.05°"
                  >
                    +0.05°
                  </button>
                  <button
                    type="button"
                    className="btn-nudge"
                    onClick={() => setCue((c) => ({ ...c, aimDeg: wrapAim(c.aimDeg + 0.5) }))}
                    title="Nudge aim +0.50°"
                  >
                    +0.5°
                  </button>
                </span>
              </span>
              <input
                type="range"
                aria-label="Aim angle slider"
                min={-180}
                max={180}
                step={0.05}
                value={cue.aimDeg}
                onChange={(e) => setCue((c) => ({ ...c, aimDeg: Number(e.target.value) }))}
              />
            </div>
            <div className="game-slider-split">
              <label className="step-slider">
                <span className="step-slider-row">
                  <span>Speed</span>
                  <code>{cue.speedMps.toFixed(2)} m/s</code>
                </span>
                <input
                  type="range"
                  min={0.4}
                  max={5.5}
                  step={0.05}
                  value={cue.speedMps}
                  onChange={(e) => setCue((c) => ({ ...c, speedMps: Number(e.target.value) }))}
                />
              </label>
              <label className="step-slider">
                <span className="step-slider-row">
                  <span>Lift</span>
                  <code>{cue.elevationDeg.toFixed(1)}°</code>
                </span>
                <input
                  type="range"
                  min={0}
                  max={45}
                  step={0.5}
                  value={cue.elevationDeg}
                  onChange={(e) => setCue((c) => ({ ...c, elevationDeg: Number(e.target.value) }))}
                />
              </label>
            </div>
          </div>
        )}

        <div className="t-step-nav">
          {mode === 'online' && match.winner === null && seatsLocked ? (
            confirmLeave ? (
              <div style={{ display: 'inline-flex', gap: 5, alignItems: 'center' }}>
                <span className="game-hint">Leave live match?</span>
                <button
                  type="button"
                  className="m-btn compact red"
                  onClick={() => {
                    setConfirmLeave(false);
                    onLeave();
                  }}
                >
                  Confirm
                </button>
                <button type="button" className="m-btn compact" onClick={() => setConfirmLeave(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button type="button" className="m-btn compact" onClick={() => setConfirmLeave(true)}>
                Setup / Leave
              </button>
            )
          ) : (
            <button type="button" className="m-btn compact" onClick={onLeave}>
              Setup / Leave
            </button>
          )}
          {((mode === 'local') ||
            (match.winner !== null && (seatRole === 0 || seatRole === 1))) && (
            <button
              type="button"
              className={`m-btn compact ${match.winner !== null ? 'yellow' : ''}`}
              onClick={onRematch}
            >
              <RotateCcw size={11} /> Rematch
            </button>
          )}
        </div>
      </div>

      {/* Bottom-Center: Optional Replay Last Strip + Hazard-Framed SHOOT! */}
      <div className="t-center">
        {isReplayingLast && activeSim && (
          <div className="scrub-bar">
            <button
              type="button"
              className="m-btn compact icon-only"
              onClick={() => {
                if (playTime >= activeSim.totalTime - 0.005) {
                  setPlayTime(0.001);
                  setIsPlaying(true);
                } else {
                  setIsPlaying((p) => !p);
                }
              }}
              aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
            >
              {isPlaying ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <div className="speed-sel" role="group" aria-label="Replay speed">
              {REPLAY_SPEEDS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  className={playbackSpeed === sp ? 'active' : ''}
                  onClick={() => setPlaybackSpeed(sp)}
                >
                  {sp}×
                </button>
              ))}
            </div>
            <div className="scrub-range-wrap">
              <input
                type="range"
                min={0}
                max={activeSim.totalTime}
                step={0.005}
                value={Math.min(playTime, activeSim.totalTime)}
                onChange={(e) => {
                  setIsPlaying(false);
                  setPlayTime(Number(e.target.value));
                }}
                aria-label="Last shot timeline"
              />
            </div>
            <span className="scrub-time">
              {playTime.toFixed(2)}s / {activeSim.totalTime.toFixed(2)}s
            </span>
            <button type="button" className="m-btn compact" onClick={onStopReplayLast}>
              Done
            </button>
          </div>
        )}

        {!isReplayingLast && !isAnimatingLive && lastSim && (
          <button type="button" className="m-btn compact" onClick={onStartReplayLast}>
            <Play size={11} /> Replay Last Shot
          </button>
        )}

        <span className="hazard-trim">
          <button
            type="button"
            className="m-btn yellow shoot-btn"
            onClick={onShoot}
            disabled={shootDisabled}
          >
            {canInteract && <span className="m-key">SPACE</span>}
            <Zap size={15} />
            {shootLabel}
          </button>
        </span>
      </div>

      {/* Bottom-Right: Expandable Tip Contact */}
      <div className="t-br">
        {canInteract && (
          <CueContactWidget
            offsetA={cue.offsetA}
            offsetB={cue.offsetB}
            onChange={(a, b) => setCue((c) => ({ ...c, offsetA: a, offsetB: b }))}
            overrides={{}}
            impact={activeSim?.impact ?? null}
            expanded={tipExpanded}
            onToggleExpand={onToggleTip}
          />
        )}
      </div>
    </div>
  );
}
