/**
 * Crisp, zero-jargon SVG diagrams for the spacious Lesson Reading View (`D-018`, `D-019`).
 * Designed so someone with zero math/physics background immediately grasps every concept.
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
    <svg viewBox="0 0 680 210" className="lesson-svg" role="img" aria-label="How the teal speed arrow and orange spin arrow work">
      <defs>
        <marker id="arr-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#2ec4b6" />
        </marker>
        <marker id="arr-orange" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#f5821f" />
        </marker>
      </defs>
      {/* Left panel: Teal Speed Arrow */}
      <rect x="4" y="4" width="326" height="202" rx="2" fill="#14171b" stroke="#2a2f37" />
      <text x="20" y="28" fill="#2ec4b6" fontSize="12" fontWeight="700" fontFamily="JetBrains Mono, monospace">1. TEAL ARROW — SPEED &amp; DIRECTION</text>
      <text x="20" y="48" fill="#9aa3af" fontSize="12" fontFamily="Inter, sans-serif">Where the ball is going, and how fast.</text>

      {/* Slow ball */}
      <circle cx="58" cy="106" r="18" fill="#f0ebe0" stroke="#9aa3af" />
      <line x1="76" y1="106" x2="146" y2="106" stroke="#2ec4b6" strokeWidth="3.5" markerEnd="url(#arr-teal)" />
      <text x="158" y="110" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Short = slow</text>

      {/* Fast ball */}
      <circle cx="58" cy="162" r="18" fill="#f0ebe0" stroke="#9aa3af" />
      <line x1="76" y1="162" x2="240" y2="162" stroke="#2ec4b6" strokeWidth="3.5" markerEnd="url(#arr-teal)" />
      <text x="249" y="166" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Long = fast</text>

      {/* Right panel: Orange Spin Arrow */}
      <rect x="350" y="4" width="326" height="202" rx="2" fill="#14171b" stroke="#2a2f37" />
      <text x="366" y="28" fill="#f5821f" fontSize="12" fontWeight="700" fontFamily="JetBrains Mono, monospace">2. ORANGE ARROW — SPIN AXIS</text>
      <text x="366" y="48" fill="#9aa3af" fontSize="12" fontFamily="Inter, sans-serif">The invisible axle the ball spins around.</text>

      <circle cx="430" cy="132" r="34" fill="#f0ebe0" stroke="#9aa3af" />
      {/* Vertical spin axle */}
      <line x1="430" y1="132" x2="430" y2="70" stroke="#f5821f" strokeWidth="3.5" markerEnd="url(#arr-orange)" />
      {/* Curved spin loop */}
      <path d="M 398 118 C 398 100, 462 100, 462 118" fill="none" stroke="#f5821f" strokeWidth="2.2" strokeDasharray="4 2" markerEnd="url(#arr-orange)" />

      <text x="488" y="102" fill="#eef1f4" fontSize="12.5" fontWeight="600" fontFamily="Inter, sans-serif">Think of a spinning top:</text>
      <text x="488" y="122" fill="#c5ccd6" fontSize="12" fontFamily="Inter, sans-serif">• Axle points straight UP</text>
      <text x="488" y="140" fill="#c5ccd6" fontSize="12" fontFamily="Inter, sans-serif">  = sideways spin (English).</text>
      <text x="488" y="162" fill="#c5ccd6" fontSize="12" fontFamily="Inter, sans-serif">• Axle points SIDEWAYS</text>
      <text x="488" y="180" fill="#c5ccd6" fontSize="12" fontFamily="Inter, sans-serif">  = follow or draw roll.</text>
    </svg>
  );
}

function AnglesAndTangentDiagram() {
  return (
    <svg viewBox="0 0 680 230" className="lesson-svg" role="img" aria-label="Right angle 90 degrees and tangent line explanation">
      <defs>
        <marker id="arr-sky" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
        </marker>
        <marker id="arr-yel" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#e8b923" />
        </marker>
      </defs>
      <rect x="4" y="4" width="672" height="222" rx="2" fill="#14171b" stroke="#2a2f37" />

      {/* Table cloth hint */}
      <rect x="20" y="20" width="640" height="190" rx="2" fill="#173f54" stroke="#2a556c" />

      {/* Dashed cue ball approach */}
      <line x1="80" y1="150" x2="298" y2="150" stroke="#eef1f4" strokeWidth="2.2" strokeDasharray="7 5" />
      <circle cx="80" cy="150" r="22" fill="#f0ebe0" stroke="#111315" strokeWidth="1.2" />
      <text x="58" y="190" fill="#eef1f4" fontSize="11.5" fontFamily="Inter, sans-serif">Cue ball</text>

      {/* Ghost ball ring at contact */}
      <circle cx="300" cy="150" r="22" fill="rgba(255,255,255,0.08)" stroke="#eef1f4" strokeWidth="1.8" strokeDasharray="4 3" />
      <text x="266" y="190" fill="#eef1f4" fontSize="11.5" fontFamily="Inter, sans-serif">Ghost ball</text>

      {/* Object ball */}
      <circle cx="338" cy="128" r="22" fill="#e8b923" stroke="#111315" strokeWidth="1.2" />
      <text x="331" y="133" fill="#111315" fontSize="13" fontWeight="700" fontFamily="Inter, sans-serif">1</text>

      {/* OB line (along centers) */}
      <line x1="300" y1="150" x2="462" y2="56" stroke="#e8b923" strokeWidth="2.8" markerEnd="url(#arr-yel)" />
      <text x="458" y="48" fill="#e8b923" fontSize="12" fontWeight="700" fontFamily="Inter, sans-serif">Object ball path</text>

      {/* Tangent line (90 deg to OB line) */}
      <line x1="252" y1="67" x2="352" y2="205" stroke="#38bdf8" strokeWidth="2.8" markerEnd="url(#arr-sky)" />
      <text x="118" y="54" fill="#38bdf8" fontSize="12" fontWeight="700" fontFamily="Inter, sans-serif">Tangent line (90° corner)</text>
      <text x="118" y="72" fill="#cbd5e1" fontSize="11.5" fontFamily="Inter, sans-serif">Forms a square corner like a book page</text>

      {/* Right angle square symbol at ghost ball center */}
      <path d="M 314 142 L 323 157 L 309 165" fill="none" stroke="#38bdf8" strokeWidth="2" />

      {/* Legend callout box */}
      <rect x="442" y="138" width="202" height="58" rx="2" fill="rgba(13,15,18,0.88)" stroke="#2a2f37" />
      <text x="454" y="159" fill="#eef1f4" fontSize="11.5" fontWeight="600" fontFamily="Inter, sans-serif">“Perpendicular” just means:</text>
      <text x="454" y="177" fill="#38bdf8" fontSize="11.5" fontFamily="Inter, sans-serif">Two lines meeting at a perfect</text>
      <text x="454" y="191" fill="#38bdf8" fontSize="11.5" fontFamily="Inter, sans-serif">90° square corner.</text>
    </svg>
  );
}

function Table2To1Diagram() {
  return (
    <svg viewBox="0 0 680 260" className="lesson-svg" role="img" aria-label="9 foot pool table 2 to 1 proportions and landmarks">
      <rect x="4" y="4" width="672" height="252" rx="2" fill="#14171b" stroke="#2a2f37" />
      {/* Wood frame */}
      <rect x="74" y="34" width="532" height="190" rx="4" fill="#3a2318" stroke="#63402d" strokeWidth="2" />
      {/* Playing bed 2:1 (480 x 240 scaled -> 460 x 230? Use 480 x 140? Keep exact 2:1: 480 x 240! Fit nicely: 460 x 150? No, EXACT 2:1 = 340 x 170!) */}
      <rect x="170" y="45" width="340" height="170" fill="#1b4f68" stroke="#113344" strokeWidth="2" />
      {/* Head string (25%) */}
      <line x1="255" y1="45" x2="255" y2="215" stroke="rgba(255,255,255,0.45)" strokeWidth="1.4" />
      <text x="255" y="38" textAnchor="middle" fill="#cbd5e1" fontSize="10.5" fontFamily="JetBrains Mono, monospace">Head String</text>
      {/* Center spot */}
      <circle cx="340" cy="130" r="3" fill="#eef1f4" />
      {/* Foot spot (75%) */}
      <circle cx="425" cy="130" r="4.5" fill="#111315" stroke="#eef1f4" strokeWidth="1.2" />
      <text x="425" y="150" textAnchor="middle" fill="#eef1f4" fontSize="10.5" fontFamily="Inter, sans-serif">Foot spot</text>
      {/* Head spot */}
      <circle cx="255" cy="130" r="3.5" fill="#eef1f4" />
      {/* Pockets */}
      {[
        [170, 45], [340, 42], [510, 45],
        [170, 215], [340, 218], [510, 215],
      ].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="9" fill="#0b0d0f" stroke="#c9a45c" strokeWidth="1.8" />
      ))}
      {/* Grid lines matching diamonds (4x8) */}
      {[1, 2, 3, 5, 6, 7].map((i) => (
        <line key={`v${i}`} x1={170 + (340 * i) / 8} y1="45" x2={170 + (340 * i) / 8} y2="215" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
      ))}
      {[1, 2, 3].map((j) => (
        <line key={`h${j}`} x1="170" y1={45 + (170 * j) / 4} x2="510" y2={45 + (170 * j) / 4} stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
      ))}
      {/* Dimensions */}
      <text x="340" y="242" textAnchor="middle" fill="#f5821f" fontSize="12" fontWeight="700" fontFamily="JetBrains Mono, monospace">100 in (2.54 m)  —  8 equal diamond squares</text>
      <text x="122" y="130" textAnchor="middle" fill="#2ec4b6" fontSize="11.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">50 in</text>
      <text x="122" y="146" textAnchor="middle" fill="#9aa3af" fontSize="10" fontFamily="JetBrains Mono, monospace">(1.27 m)</text>
      <text x="558" y="122" textAnchor="middle" fill="#eef1f4" fontSize="11" fontWeight="600" fontFamily="Inter, sans-serif">Pro corner:</text>
      <text x="558" y="138" textAnchor="middle" fill="#f5821f" fontSize="11" fontFamily="JetBrains Mono, monospace">4.5 in mouth</text>
      <text x="558" y="156" textAnchor="middle" fill="#9aa3af" fontSize="10" fontFamily="Inter, sans-serif">(2× ball dia)</text>
    </svg>
  );
}

function SlidingToRollingDiagram() {
  return (
    <svg viewBox="0 0 680 178" className="lesson-svg" role="img" aria-label="Three stages from sliding to friction grab to natural roll">
      <rect x="4" y="4" width="214" height="170" rx="2" fill="#14171b" stroke="#f5821f" />
      <text x="18" y="26" fill="#f5821f" fontSize="11.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">1. SLIDING (SKID)</text>
      <circle cx="110" cy="86" r="28" fill="#f0ebe0" stroke="#9aa3af" />
      <circle cx="110" cy="86" r="4" fill="#c81e1e" />
      <line x1="20" y1="115" x2="200" y2="115" stroke="#f5821f" strokeWidth="3" />
      <text x="18" y="140" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Moves fast, NOT spinning yet.</text>
      <text x="18" y="158" fill="#9aa3af" fontSize="11.5" fontFamily="Inter, sans-serif">Like a tire skidding on cloth.</text>

      <rect x="233" y="4" width="214" height="170" rx="2" fill="#14171b" stroke="#2a2f37" />
      <text x="247" y="26" fill="#facc15" fontSize="11.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">2. FRICTION GRABS</text>
      <circle cx="340" cy="86" r="28" fill="#f0ebe0" stroke="#9aa3af" />
      <path d="M 326 65 A 22 22 0 0 1 360 76" fill="none" stroke="#f5821f" strokeWidth="2.5" />
      <line x1="249" y1="115" x2="431" y2="115" stroke="#facc15" strokeWidth="3" />
      <text x="247" y="140" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Cloth slows the speed while</text>
      <text x="247" y="158" fill="#9aa3af" fontSize="11.5" fontFamily="Inter, sans-serif">spinning the ball forward.</text>

      <rect x="462" y="4" width="214" height="170" rx="2" fill="#14171b" stroke="#2ec4b6" />
      <text x="476" y="26" fill="#2ec4b6" fontSize="11.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">3. NATURAL ROLL</text>
      <circle cx="569" cy="86" r="28" fill="#f0ebe0" stroke="#9aa3af" />
      <path d="M 550 70 A 25 25 0 1 1 548 100" fill="none" stroke="#2ec4b6" strokeWidth="2.5" />
      <line x1="478" y1="115" x2="660" y2="115" stroke="#2ec4b6" strokeWidth="3" />
      <text x="476" y="140" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Spin matches speed cleanly.</text>
      <text x="476" y="158" fill="#9aa3af" fontSize="11.5" fontFamily="Inter, sans-serif">No more skidding (v = Rω).</text>
    </svg>
  );
}

function StraightEnergyHandoffDiagram() {
  return (
    <svg viewBox="0 0 680 186" className="lesson-svg" role="img" aria-label="Stop shot versus follow shot">
      <rect x="4" y="4" width="672" height="84" rx="2" fill="#14171b" stroke="#2a2f37" />
      <text x="18" y="26" fill="#f5821f" fontSize="11.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">STOP SHOT (STUN — ZERO SPIN ON ARRIVAL)</text>
      <circle cx="180" cy="58" r="18" fill="#f0ebe0" stroke="#9aa3af" />
      <text x="180" y="62" textAnchor="middle" fill="#111315" fontSize="10" fontWeight="700" fontFamily="Inter, sans-serif">STOP</text>
      <circle cx="218" cy="58" r="18" fill="#e8b923" stroke="#111315" />
      <text x="218" y="63" textAnchor="middle" fill="#111315" fontSize="12" fontWeight="700" fontFamily="Inter, sans-serif">1</text>
      <line x1="242" y1="58" x2="480" y2="58" stroke="#e8b923" strokeWidth="3" />
      <text x="494" y="62" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Energy transfers cleanly</text>

      <rect x="4" y="98" width="672" height="84" rx="2" fill="#14171b" stroke="#2a2f37" />
      <text x="18" y="120" fill="#2ec4b6" fontSize="11.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">FOLLOW SHOT (TOPSPIN ON ARRIVAL)</text>
      <circle cx="180" cy="152" r="18" fill="#f0ebe0" stroke="#2ec4b6" strokeWidth="2" />
      <line x1="202" y1="152" x2="320" y2="152" stroke="#2ec4b6" strokeWidth="3" strokeDasharray="5 3" />
      <circle cx="338" cy="152" r="18" fill="#e8b923" stroke="#111315" />
      <text x="338" y="157" textAnchor="middle" fill="#111315" fontSize="12" fontWeight="700" fontFamily="Inter, sans-serif">1</text>
      <line x1="362" y1="152" x2="480" y2="152" stroke="#e8b923" strokeWidth="3" />
      <text x="494" y="156" fill="#eef1f4" fontSize="12" fontFamily="Inter, sans-serif">Spin pulls cue ball forward</text>
    </svg>
  );
}

function ChalkFrictionConeDiagram() {
  return (
    <svg viewBox="0 0 680 198" className="lesson-svg" role="img" aria-label="Fresh chalk safe ring versus unchalked miscue ring">
      <rect x="4" y="4" width="326" height="190" rx="2" fill="#14171b" stroke="#2ec4b6" />
      <text x="18" y="28" fill="#2ec4b6" fontSize="12" fontWeight="700" fontFamily="JetBrains Mono, monospace">FRESH CHALK (μ ≈ 0.60)</text>
      <circle cx="102" cy="112" r="56" fill="#f0ebe0" stroke="#9aa3af" />
      <circle cx="102" cy="112" r="30" fill="rgba(46,196,182,0.22)" stroke="#0e8a7d" strokeWidth="2" strokeDasharray="4 3" />
      <circle cx="126" cy="112" r="6" fill="#3b76a8" stroke="#111315" />
      <text x="176" y="96" fill="#eef1f4" fontSize="12.5" fontWeight="600" fontFamily="Inter, sans-serif">Wide safe zone</text>
      <text x="176" y="116" fill="#cbd5e1" fontSize="11.5" fontFamily="Inter, sans-serif">Tip bites cleanly up to</text>
      <text x="176" y="133" fill="#2ec4b6" fontSize="11.5" fontWeight="600" fontFamily="Inter, sans-serif">~halfway to the edge.</text>

      <rect x="350" y="4" width="326" height="190" rx="2" fill="#14171b" stroke="#ef4444" />
      <text x="364" y="28" fill="#ef4444" fontSize="12" fontWeight="700" fontFamily="JetBrains Mono, monospace">NO CHALK (μ ≈ 0.15)</text>
      <circle cx="448" cy="112" r="56" fill="#f0ebe0" stroke="#9aa3af" />
      <circle cx="448" cy="112" r="9" fill="rgba(239,68,68,0.25)" stroke="#ef4444" strokeWidth="2" strokeDasharray="3 2" />
      <circle cx="472" cy="112" r="6" fill="#ef4444" stroke="#111315" />
      <text x="522" y="96" fill="#eef1f4" fontSize="12.5" fontWeight="600" fontFamily="Inter, sans-serif">Tiny safe zone</text>
      <text x="522" y="116" fill="#cbd5e1" fontSize="11.5" fontFamily="Inter, sans-serif">Same spot slips right off</text>
      <text x="522" y="133" fill="#ef4444" fontSize="11.5" fontWeight="600" fontFamily="Inter, sans-serif">and causes a miscue!</text>
    </svg>
  );
}
