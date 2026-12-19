/**
 * Crisp, zero-jargon SVG diagrams for the spacious Lesson Reading View (`D-018`, `D-019`).
 * Geometrically accurate & verified (exact 90° tangent, symmetric 2:1 frame + 18 diamonds,
 * clear arrowheads and depth cues).
 */

export function LessonDiagram({ diagramId }: { diagramId: string }) {
  switch (diagramId) {
    case 'vectors-intro':
      return <VectorsIntroDiagram />;
    case 'angles-and-tangent':
      return <AnglesAndTangentDiagram />;
    case 'table-2-to-1':
      return <Table2To1Diagram />;
    case 'sliding-to-rolling':
      return <SlidingToRollingDiagram />;
    case 'straight-energy-handoff':
      return <StraightEnergyHandoffDiagram />;
    case 'chalk-friction-cone':
      return <ChalkFrictionConeDiagram />;
    default:
      return null;
  }
}

function VectorsIntroDiagram() {
  return (
    <svg viewBox="0 0 680 212" className="lesson-svg" role="img" aria-label="How the teal speed arrow and orange spin arrow work">
      <defs>
        <marker id="arr-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#2ec4b6" />
        </marker>
        <marker id="arr-orange" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#f5821f" />
        </marker>
      </defs>
      {/* Left panel: Teal Speed Arrow */}
      <rect x="4" y="4" width="326" height="204" rx="2" fill="#14171b" stroke="#2a2f37" />
      <text x="20" y="28" fill="#2ec4b6" fontSize="12" fontWeight="700" fontFamily="JetBrains Mono, monospace">1. TEAL ARROW — SPEED &amp; DIRECTION</text>
      <text x="20" y="48" fill="#9aa3af" fontSize="12" fontFamily="Inter, sans-serif">Where the ball is going, and how fast.</text>

      <circle cx="58" cy="106" r="18" fill="#f0ebe0" stroke="#9aa3af" />
      <line x1="76" y1="106" x2="146" y2="106" stroke="#2ec4b6" strokeWidth="3.5" markerEnd="url(#arr-teal)" />
      <text x="158" y="110" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Short = slow</text>

      <circle cx="58" cy="162" r="18" fill="#f0ebe0" stroke="#9aa3af" />
      <line x1="76" y1="162" x2="240" y2="162" stroke="#2ec4b6" strokeWidth="3.5" markerEnd="url(#arr-teal)" />
      <text x="249" y="166" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Long = fast</text>

      {/* Right panel: Orange Spin Axle + intuitive wrap loop */}
      <rect x="350" y="4" width="326" height="204" rx="2" fill="#14171b" stroke="#2a2f37" />
      <text x="366" y="28" fill="#f5821f" fontSize="12" fontWeight="700" fontFamily="JetBrains Mono, monospace">2. ORANGE ARROW &amp; SPIN LOOP</text>
      <text x="366" y="48" fill="#9aa3af" fontSize="12" fontFamily="Inter, sans-serif">Axle + curved ring showing spin direction.</text>

      {/* Back dashed half of loop (behind ball) */}
      <path d="M 388 124 A 42 13 0 0 1 472 124" fill="none" stroke="rgba(245,130,31,0.45)" strokeWidth="2" strokeDasharray="4 3" />
      {/* Cue ball */}
      <circle cx="430" cy="132" r="32" fill="#f0ebe0" stroke="#9aa3af" />
      {/* Vertical spin axle */}
      <line x1="430" y1="132" x2="430" y2="66" stroke="#f5821f" strokeWidth="3.2" markerEnd="url(#arr-orange)" />
      {/* Front solid curved loop wrapping right-handedly in front of ball */}
      <path d="M 388 124 A 42 13 0 0 0 470 126" fill="none" stroke="#f5821f" strokeWidth="2.8" markerEnd="url(#arr-orange)" />

      <text x="488" y="102" fill="#eef1f4" fontSize="12.2" fontWeight="600" fontFamily="Inter, sans-serif">Think of a spinning top:</text>
      <text x="488" y="122" fill="#c5ccd6" fontSize="11.8" fontFamily="Inter, sans-serif">• Axle points UP</text>
      <text x="488" y="139" fill="#c5ccd6" fontSize="11.8" fontFamily="Inter, sans-serif">  = sideways spin</text>
      <text x="488" y="160" fill="#c5ccd6" fontSize="11.8" fontFamily="Inter, sans-serif">• Axle points SIDEWAYS</text>
      <text x="488" y="177" fill="#c5ccd6" fontSize="11.8" fontFamily="Inter, sans-serif">  = forward or back spin</text>
    </svg>
  );
}

function AnglesAndTangentDiagram() {
  // Ghost ball center (300, 150), Object ball center (338, 128) -> n = (38, -22).
  // Exact perpendicular tangent vector t = (22, 38) -> dot(n, t) = 0!
  // Upper endpoint: (300,150) - 2.18*(22,38) = (252, 67).
  // Lower endpoint: (300,150) + 1.58*(22,38) = (335, 210).
  return (
    <svg viewBox="0 0 680 232" className="lesson-svg" role="img" aria-label="Exact 90 degree right angle and tangent line explanation">
      <defs>
        <marker id="arr-sky" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
        </marker>
        <marker id="arr-yel" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#e8b923" />
        </marker>
        <marker id="arr-wht" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#eef1f4" />
        </marker>
      </defs>
      <rect x="4" y="4" width="672" height="224" rx="2" fill="#14171b" stroke="#2a2f37" />
      <rect x="20" y="18" width="640" height="196" rx="2" fill="#1a4e67" stroke="#2a627d" />

      {/* Dashed cue ball approach with arrowhead */}
      <line x1="80" y1="150" x2="274" y2="150" stroke="#eef1f4" strokeWidth="2.2" strokeDasharray="7 5" markerEnd="url(#arr-wht)" />
      <circle cx="80" cy="150" r="22" fill="#f0ebe0" stroke="#111315" strokeWidth="1.2" />
      <text x="58" y="190" fill="#eef1f4" fontSize="11.5" fontFamily="Inter, sans-serif">Cue ball</text>

      {/* Ghost ball ring at exact contact */}
      <circle cx="300" cy="150" r="22" fill="rgba(255,255,255,0.08)" stroke="#eef1f4" strokeWidth="1.8" strokeDasharray="4 3" />
      <text x="234" y="190" fill="#eef1f4" fontSize="11.5" fontFamily="Inter, sans-serif">Ghost ball</text>

      {/* Object ball */}
      <circle cx="338" cy="128" r="22" fill="#e8b923" stroke="#111315" strokeWidth="1.2" />
      <text x="331" y="133" fill="#111315" fontSize="13" fontWeight="700" fontFamily="Inter, sans-serif">1</text>

      {/* OB line along exact center-to-center vector (38, -22) */}
      <line x1="300" y1="150" x2="462" y2="56" stroke="#e8b923" strokeWidth="2.8" markerEnd="url(#arr-yel)" />
      <text x="454" y="45" fill="#e8b923" fontSize="12" fontWeight="700" fontFamily="Inter, sans-serif">Object ball path</text>

      {/* Exact perpendicular 90° tangent line through (300, 150) */}
      <line x1="252" y1="67" x2="335" y2="210" stroke="#38bdf8" strokeWidth="2.8" markerEnd="url(#arr-sky)" />
      <text x="64" y="54" fill="#38bdf8" fontSize="12" fontWeight="700" fontFamily="Inter, sans-serif">Tangent line (exact 90° corner)</text>
      <text x="64" y="72" fill="#cbd5e1" fontSize="11.5" fontFamily="Inter, sans-serif">Square corner like a sheet of paper</text>
      <text x="344" y="204" fill="#38bdf8" fontSize="11" fontWeight="600" fontFamily="Inter, sans-serif">Stun cue ball exits here</text>

      {/* Exact right-angle square symbol aligned to n and t */}
      <path d="M 314 142 L 322 156 L 308 164" fill="none" stroke="#38bdf8" strokeWidth="2" />

      <rect x="446" y="128" width="198" height="58" rx="2" fill="rgba(13,15,18,0.88)" stroke="#2a2f37" />
      <text x="458" y="149" fill="#eef1f4" fontSize="11.5" fontWeight="600" fontFamily="Inter, sans-serif">“Perpendicular” just means:</text>
      <text x="458" y="166" fill="#38bdf8" fontSize="11.5" fontFamily="Inter, sans-serif">Two lines meeting at a perfect</text>
      <text x="458" y="180" fill="#38bdf8" fontSize="11.5" fontFamily="Inter, sans-serif">90° square corner.</text>
    </svg>
  );
}

function Table2To1Diagram() {
  // Playing bed: 360 x 180 (exact 2:1!) centered at x=160..520, y=46..226.
  // Symmetric 22px wood rails all around: x=138..542, y=24..248.
  const bx = 160;
  const by = 46;
  const bw = 360;
  const bh = 180;
  const rw = 22;

  return (
    <svg viewBox="0 0 680 286" className="lesson-svg" role="img" aria-label="9 foot pool table 2 to 1 proportions with 18 diamonds">
      <rect x="4" y="4" width="672" height="278" rx="2" fill="#14171b" stroke="#2a2f37" />

      {/* Symmetric walnut frame */}
      <rect x={bx - rw} y={by - rw} width={bw + rw * 2} height={bh + rw * 2} rx="4" fill="#3a2318" stroke="#63402d" strokeWidth="2" />
      {/* Exact 2:1 Simonis cloth bed */}
      <rect x={bx} y={by} width={bw} height={bh} fill="#205c78" stroke="#133c50" strokeWidth="2" />

      {/* Subtle 8x4 diamond grid */}
      {[1, 2, 3, 5, 6, 7].map((i) => (
        <line key={`v${i}`} x1={bx + (bw * i) / 8} y1={by} x2={bx + (bw * i) / 8} y2={by + bh} stroke="rgba(255,255,255,0.09)" strokeDasharray="3 3" />
      ))}
      {[1, 2, 3].map((j) => (
        <line key={`h${j}`} x1={bx} y1={by + (bh * j) / 4} x2={bx + bw} y2={by + (bh * j) / 4} stroke="rgba(255,255,255,0.09)" strokeDasharray="3 3" />
      ))}

      {/* Head string (exact 25%) */}
      <line x1={bx + bw * 0.25} y1={by} x2={bx + bw * 0.25} y2={by + bh} stroke="rgba(255,255,255,0.48)" strokeWidth="1.5" />
      <text x={bx + bw * 0.25} y={by - 28} textAnchor="middle" fill="#cbd5e1" fontSize="10.5" fontFamily="JetBrains Mono, monospace">Head String</text>

      {/* Spots */}
      <circle cx={bx + bw * 0.25} cy={by + bh * 0.5} r="3.5" fill="#eef1f4" />
      <text x={bx + bw * 0.25} y={by + bh * 0.5 + 18} textAnchor="middle" fill="#cbd5e1" fontSize="9.5" fontFamily="Inter, sans-serif">Head spot</text>
      <circle cx={bx + bw * 0.5} cy={by + bh * 0.5} r="3" fill="rgba(238,241,244,0.65)" />
      <text x={bx + bw * 0.5} y={by + bh * 0.5 + 18} textAnchor="middle" fill="#cbd5e1" fontSize="9.5" fontFamily="Inter, sans-serif">Center</text>
      <circle cx={bx + bw * 0.75} cy={by + bh * 0.5} r="4.5" fill="#111315" stroke="#eef1f4" strokeWidth="1.2" />
      <text x={bx + bw * 0.75} y={by + bh * 0.5 + 18} textAnchor="middle" fill="#eef1f4" fontSize="9.5" fontFamily="Inter, sans-serif">Foot spot</text>

      {/* 18 Diamond sights inlaid centered in the wood rails */}
      {[1, 2, 3, 5, 6, 7].map((i) => {
        const dx = bx + (bw * i) / 8;
        return (
          <g key={`ld${i}`}>
            <polygon points={`${dx},${by - 15} ${dx + 3.5},${by - 11} ${dx},${by - 7} ${dx - 3.5},${by - 11}`} fill="#e5dcc8" />
            <polygon points={`${dx},${by + bh + 7} ${dx + 3.5},${by + bh + 11} ${dx},${by + bh + 15} ${dx - 3.5},${by + bh + 11}`} fill="#e5dcc8" />
          </g>
        );
      })}
      {[1, 2, 3].map((j) => {
        const dy = by + (bh * j) / 4;
        return (
          <g key={`sd${j}`}>
            <polygon points={`${bx - 15},${dy} ${bx - 11},${dy - 3.5} ${bx - 7},${dy} ${bx - 11},${dy + 3.5}`} fill="#e5dcc8" />
            <polygon points={`${bx + bw + 7},${dy} ${bx + bw + 11},${dy - 3.5} ${bx + bw + 15},${dy} ${bx + bw + 11},${dy + 3.5}`} fill="#e5dcc8" />
          </g>
        );
      })}

      {/* 6 Pockets */}
      {[
        [bx, by], [bx + bw / 2, by - 3], [bx + bw, by],
        [bx, by + bh], [bx + bw / 2, by + bh + 3], [bx + bw, by + bh],
      ].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="9" fill="#0b0d0f" stroke="#c9a45c" strokeWidth="1.8" />
      ))}

      {/* Clean outer dimension labels */}
      <text x={bx + bw / 2} y="272" textAnchor="middle" fill="#f5821f" fontSize="12" fontWeight="700" fontFamily="JetBrains Mono, monospace">100 in (2.54 m) — 8 diamond squares</text>
      <text x="80" y={by + bh / 2 - 4} textAnchor="middle" fill="#2ec4b6" fontSize="12" fontWeight="700" fontFamily="JetBrains Mono, monospace">50 in</text>
      <text x="80" y={by + bh / 2 + 12} textAnchor="middle" fill="#9aa3af" fontSize="10" fontFamily="JetBrains Mono, monospace">(1.27 m)</text>
      <text x="606" y={by + bh / 2 - 12} textAnchor="middle" fill="#eef1f4" fontSize="11" fontWeight="600" fontFamily="Inter, sans-serif">Pro corner</text>
      <text x="606" y={by + bh / 2 + 4} textAnchor="middle" fill="#f5821f" fontSize="11" fontFamily="JetBrains Mono, monospace">4.5 in mouth</text>
      <text x="606" y={by + bh / 2 + 20} textAnchor="middle" fill="#9aa3af" fontSize="10" fontFamily="Inter, sans-serif">(2× ball dia)</text>
    </svg>
  );
}

function SlidingToRollingDiagram() {
  return (
    <svg viewBox="0 0 680 178" className="lesson-svg" role="img" aria-label="Three stages from sliding to friction grab to natural roll">
      <defs>
        <marker id="sr-or" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#f5821f" />
        </marker>
        <marker id="sr-tl" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#2ec4b6" />
        </marker>
      </defs>
      <rect x="4" y="4" width="214" height="170" rx="2" fill="#14171b" stroke="#f5821f" />
      <text x="18" y="26" fill="#f5821f" fontSize="11.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">1. SLIDING (SKID)</text>
      <circle cx="100" cy="86" r="28" fill="#f0ebe0" stroke="#9aa3af" />
      <circle cx="100" cy="86" r="4" fill="#c81e1e" />
      <line x1="132" y1="86" x2="188" y2="86" stroke="#f5821f" strokeWidth="2.8" markerEnd="url(#sr-or)" />
      <line x1="20" y1="115" x2="200" y2="115" stroke="#f5821f" strokeWidth="3.2" />
      <text x="18" y="140" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Moves fast, NOT spinning yet.</text>
      <text x="18" y="158" fill="#9aa3af" fontSize="11.5" fontFamily="Inter, sans-serif">Like a tire skidding on cloth.</text>

      <rect x="233" y="4" width="214" height="170" rx="2" fill="#14171b" stroke="#2a2f37" />
      <text x="247" y="26" fill="#facc15" fontSize="11.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">2. FRICTION GRABS</text>
      <circle cx="330" cy="86" r="28" fill="#f0ebe0" stroke="#9aa3af" />
      <path d="M 314 66 A 24 24 0 0 1 350 72" fill="none" stroke="#f5821f" strokeWidth="2.5" markerEnd="url(#sr-or)" />
      <line x1="362" y1="86" x2="412" y2="86" stroke="#f5821f" strokeWidth="2.5" markerEnd="url(#sr-or)" />
      <line x1="249" y1="115" x2="431" y2="115" stroke="#facc15" strokeWidth="3.2" />
      <text x="247" y="140" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Cloth slows the speed while</text>
      <text x="247" y="158" fill="#9aa3af" fontSize="11.5" fontFamily="Inter, sans-serif">spinning the ball forward.</text>

      <rect x="462" y="4" width="214" height="170" rx="2" fill="#14171b" stroke="#2ec4b6" />
      <text x="476" y="26" fill="#2ec4b6" fontSize="11.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">3. NATURAL ROLL</text>
      <circle cx="559" cy="86" r="28" fill="#f0ebe0" stroke="#9aa3af" />
      <path d="M 540 68 A 26 26 0 0 1 580 78" fill="none" stroke="#2ec4b6" strokeWidth="2.6" markerEnd="url(#sr-tl)" />
      <line x1="591" y1="86" x2="644" y2="86" stroke="#2ec4b6" strokeWidth="2.8" markerEnd="url(#sr-tl)" />
      <line x1="478" y1="115" x2="660" y2="115" stroke="#2ec4b6" strokeWidth="3.2" />
      <text x="476" y="140" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Spin matches speed cleanly.</text>
      <text x="476" y="158" fill="#9aa3af" fontSize="11.5" fontFamily="Inter, sans-serif">No more skidding — smooth roll.</text>
    </svg>
  );
}

function StraightEnergyHandoffDiagram() {
  return (
    <svg viewBox="0 0 680 186" className="lesson-svg" role="img" aria-label="Stop shot versus follow shot">
      <defs>
        <marker id="eh-yel" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#e8b923" />
        </marker>
        <marker id="eh-tl" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#2ec4b6" />
        </marker>
      </defs>
      <rect x="4" y="4" width="672" height="84" rx="2" fill="#14171b" stroke="#2a2f37" />
      <text x="18" y="26" fill="#f5821f" fontSize="11.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">STOP SHOT (STUN — ZERO SPIN ON ARRIVAL)</text>
      <line x1="60" y1="58" x2="154" y2="58" stroke="#9aa3af" strokeWidth="2" strokeDasharray="5 4" />
      <circle cx="180" cy="58" r="18" fill="#f0ebe0" stroke="#f5821f" strokeWidth="2" />
      <text x="180" y="62" textAnchor="middle" fill="#111315" fontSize="9.5" fontWeight="700" fontFamily="Inter, sans-serif">STOP</text>
      <circle cx="218" cy="58" r="18" fill="#e8b923" stroke="#111315" />
      <text x="218" y="63" textAnchor="middle" fill="#111315" fontSize="12" fontWeight="700" fontFamily="Inter, sans-serif">1</text>
      <line x1="240" y1="58" x2="468" y2="58" stroke="#e8b923" strokeWidth="3" markerEnd="url(#eh-yel)" />
      <text x="486" y="62" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Energy transfers cleanly</text>

      <rect x="4" y="98" width="672" height="84" rx="2" fill="#14171b" stroke="#2a2f37" />
      <text x="18" y="120" fill="#2ec4b6" fontSize="11.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">FOLLOW SHOT (TOPSPIN ON ARRIVAL)</text>
      <line x1="60" y1="152" x2="154" y2="152" stroke="#9aa3af" strokeWidth="2" strokeDasharray="5 4" />
      <circle cx="180" cy="152" r="18" fill="#f0ebe0" stroke="#2ec4b6" strokeWidth="2" />
      <line x1="202" y1="152" x2="328" y2="152" stroke="#2ec4b6" strokeWidth="2.8" markerEnd="url(#eh-tl)" />
      <circle cx="218" cy="152" r="18" fill="rgba(232,185,35,0.28)" stroke="#e8b923" strokeWidth="1.4" strokeDasharray="3 2" />
      <circle cx="380" cy="152" r="18" fill="#e8b923" stroke="#111315" />
      <text x="380" y="157" textAnchor="middle" fill="#111315" fontSize="12" fontWeight="700" fontFamily="Inter, sans-serif">1</text>
      <line x1="402" y1="152" x2="472" y2="152" stroke="#e8b923" strokeWidth="3" markerEnd="url(#eh-yel)" />
      <text x="486" y="156" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Spin pulls cue ball forward</text>
    </svg>
  );
}

function ChalkFrictionConeDiagram() {
  return (
    <svg viewBox="0 0 680 198" className="lesson-svg" role="img" aria-label="Fresh chalk safe ring versus unchalked miscue ring">
      <rect x="4" y="4" width="326" height="190" rx="2" fill="#14171b" stroke="#2ec4b6" />
      <text x="18" y="28" fill="#2ec4b6" fontSize="12" fontWeight="700" fontFamily="JetBrains Mono, monospace">FRESH CHALK (high grip)</text>
      <circle cx="102" cy="112" r="56" fill="#f0ebe0" stroke="#9aa3af" />
      <line x1="46" y1="112" x2="158" y2="112" stroke="rgba(18,20,23,0.18)" strokeWidth="1" />
      <line x1="102" y1="56" x2="102" y2="168" stroke="rgba(18,20,23,0.18)" strokeWidth="1" />
      <circle cx="102" cy="112" r="30" fill="rgba(46,196,182,0.22)" stroke="#0e8a7d" strokeWidth="2" strokeDasharray="4 3" />
      <circle cx="126" cy="112" r="6" fill="#3b76a8" stroke="#111315" />
      <text x="176" y="96" fill="#eef1f4" fontSize="12.5" fontWeight="600" fontFamily="Inter, sans-serif">Wide safe zone</text>
      <text x="176" y="116" fill="#cbd5e1" fontSize="11.5" fontFamily="Inter, sans-serif">Tip bites cleanly up to</text>
      <text x="176" y="133" fill="#2ec4b6" fontSize="11.5" fontWeight="600" fontFamily="Inter, sans-serif">~halfway to the edge.</text>

      <rect x="350" y="4" width="326" height="190" rx="2" fill="#14171b" stroke="#ef4444" />
      <text x="364" y="28" fill="#ef4444" fontSize="12" fontWeight="700" fontFamily="JetBrains Mono, monospace">NO CHALK (slippery)</text>
      <circle cx="448" cy="112" r="56" fill="#f0ebe0" stroke="#9aa3af" />
      <line x1="392" y1="112" x2="504" y2="112" stroke="rgba(18,20,23,0.18)" strokeWidth="1" />
      <line x1="448" y1="56" x2="448" y2="168" stroke="rgba(18,20,23,0.18)" strokeWidth="1" />
      <circle cx="448" cy="112" r="9" fill="rgba(239,68,68,0.25)" stroke="#ef4444" strokeWidth="2" strokeDasharray="3 2" />
      <circle cx="472" cy="112" r="6" fill="#ef4444" stroke="#111315" />
      <text x="522" y="96" fill="#eef1f4" fontSize="12.5" fontWeight="600" fontFamily="Inter, sans-serif">Tiny safe zone</text>
      <text x="522" y="116" fill="#cbd5e1" fontSize="11.5" fontFamily="Inter, sans-serif">Same spot slips right off</text>
      <text x="522" y="133" fill="#ef4444" fontSize="11.5" fontWeight="600" fontFamily="Inter, sans-serif">and causes a miscue!</text>
    </svg>
  );
}
