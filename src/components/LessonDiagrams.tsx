/**
 * Dry-erase whiteboard SVG diagrams for the Codex Reading View (D-018, D-019, D-024).
 * Uses Mix A whiteboard grid background (#ffffff + faint cobalt lines) and crisp marker
 * colors matching live 3D physics overlays: cobalt #0066cc, red #e1251b, green #009c4f,
 * safety yellow #ffd200, dark ink #121b26.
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
    case 'tip-clock-face':
      return <TipClockFaceDiagram />;
    case 'cue-elevation':
      return <CueElevationDiagram />;
    case 'rail-reflection':
      return <RailReflectionDiagram />;
    case 'throw-gear':
      return <ThrowGearDiagram />;
    default:
      return null;
  }
}

const WB_GRID_ID = 'wb-grid-pattern';

function WhiteboardGridDefs({ id = WB_GRID_ID }: { id?: string }) {
  return (
    <pattern id={id} width="20" height="20" patternUnits="userSpaceOnUse">
      <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgba(14,116,180,0.09)" strokeWidth="1" />
    </pattern>
  );
}

function VectorsIntroDiagram() {
  return (
    <svg viewBox="0 0 680 212" className="lesson-svg" role="img" aria-label="How the teal speed arrow and orange spin arrow work">
      <defs>
        <WhiteboardGridDefs id="wg-vec" />
        <marker id="arr-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#0d9488" />
        </marker>
        <marker id="arr-orange" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#ea580c" />
        </marker>
      </defs>
      <rect x="4" y="4" width="326" height="204" rx="2" fill="url(#wg-vec)" stroke="#121518" strokeWidth="2.5" />
      <text x="20" y="28" fill="#0f766e" fontSize="12" fontWeight="900" fontFamily="ui-monospace, monospace">1. TEAL ARROW — SPEED &amp; DIRECTION</text>
      <text x="20" y="48" fill="#3c4d61" fontSize="12" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">Where the ball is going, and how fast.</text>

      <circle cx="58" cy="106" r="18" fill="#f7f4ec" stroke="#121518" strokeWidth="2" />
      <line x1="76" y1="106" x2="146" y2="106" stroke="#0d9488" strokeWidth="4" markerEnd="url(#arr-teal)" />
      <text x="158" y="110" fill="#121b26" fontSize="12.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Short = slow</text>

      <circle cx="58" cy="162" r="18" fill="#f7f4ec" stroke="#121518" strokeWidth="2" />
      <line x1="76" y1="162" x2="240" y2="162" stroke="#0d9488" strokeWidth="4" markerEnd="url(#arr-teal)" />
      <text x="249" y="166" fill="#121b26" fontSize="12.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Long = fast</text>

      <rect x="350" y="4" width="326" height="204" rx="2" fill="url(#wg-vec)" stroke="#121518" strokeWidth="2.5" />
      <text x="366" y="28" fill="#c2410c" fontSize="12" fontWeight="900" fontFamily="ui-monospace, monospace">2. ORANGE ARROW &amp; SPIN LOOP</text>
      <text x="366" y="48" fill="#3c4d61" fontSize="12" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">Axle + curved ring showing spin direction.</text>

      <path d="M 388 124 A 42 13 0 0 1 472 124" fill="none" stroke="rgba(234,88,12,0.42)" strokeWidth="2.2" strokeDasharray="4 3" />
      <circle cx="430" cy="132" r="32" fill="#f7f4ec" stroke="#121518" strokeWidth="2.2" />
      <line x1="430" y1="132" x2="430" y2="66" stroke="#ea580c" strokeWidth="3.6" markerEnd="url(#arr-orange)" />
      <path d="M 388 124 A 42 13 0 0 0 470 126" fill="none" stroke="#ea580c" strokeWidth="3" markerEnd="url(#arr-orange)" />

      <text x="488" y="102" fill="#121b26" fontSize="12.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Think of a spinning top:</text>
      <text x="488" y="122" fill="#3c4d61" fontSize="12" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">• Axle points UP</text>
      <text x="488" y="139" fill="#3c4d61" fontSize="12" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">  = sideways spin</text>
      <text x="488" y="160" fill="#3c4d61" fontSize="12" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">• Axle points SIDEWAYS</text>
      <text x="488" y="177" fill="#3c4d61" fontSize="12" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">  = forward or back spin</text>
    </svg>
  );
}

function AnglesAndTangentDiagram() {
  return (
    <svg viewBox="0 0 680 232" className="lesson-svg" role="img" aria-label="Exact 90 degree right angle and tangent line explanation">
      <defs>
        <WhiteboardGridDefs id="wg-ang" />
        <marker id="arr-sky" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#0066cc" />
        </marker>
        <marker id="arr-yel" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#d97706" />
        </marker>
        <marker id="arr-wht" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#ffffff" />
        </marker>
      </defs>
      <rect x="4" y="4" width="672" height="224" rx="2" fill="url(#wg-ang)" stroke="#121518" strokeWidth="2.5" />
      <rect x="20" y="18" width="640" height="196" rx="2" fill="#1d5b78" stroke="#121518" strokeWidth="2.5" />

      <line x1="80" y1="150" x2="274" y2="150" stroke="#ffffff" strokeWidth="2.6" strokeDasharray="7 5" markerEnd="url(#arr-wht)" />
      <circle cx="80" cy="150" r="22" fill="#f7f4ec" stroke="#121518" strokeWidth="1.8" />
      <text x="58" y="190" fill="#ffffff" fontSize="11.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Cue ball</text>

      <circle cx="300" cy="150" r="22" fill="rgba(255,210,0,0.2)" stroke="#ffd200" strokeWidth="2.2" strokeDasharray="4 3" />
      <text x="234" y="190" fill="#ffd200" fontSize="11.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Ghost ball</text>

      <circle cx="338" cy="128" r="22" fill="#ffd200" stroke="#121518" strokeWidth="1.8" />
      <text x="331" y="133" fill="#121518" fontSize="13" fontWeight="900" fontFamily="Impact, sans-serif">1</text>

      <line x1="300" y1="150" x2="462" y2="56" stroke="#ffd200" strokeWidth="3.2" markerEnd="url(#arr-yel)" />
      <text x="454" y="45" fill="#ffd200" fontSize="12" fontWeight="900" fontFamily="Trebuchet MS, sans-serif">Object ball path</text>

      <line x1="252" y1="67" x2="335" y2="210" stroke="#5cc3ff" strokeWidth="3.2" markerEnd="url(#arr-sky)" />
      <text x="56" y="54" fill="#8ad8ff" fontSize="12" fontWeight="900" fontFamily="Trebuchet MS, sans-serif">Tangent line (exact 90° corner)</text>
      <text x="56" y="72" fill="#eaf5ff" fontSize="11.5" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">Square corner like a sheet of paper</text>
      <text x="344" y="204" fill="#8ad8ff" fontSize="11" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Zero-spin cue ball exits here</text>

      <path d="M 314 142 L 322 156 L 308 164" fill="none" stroke="#8ad8ff" strokeWidth="2.4" />

      <rect x="444" y="128" width="200" height="58" rx="2" fill="#fff275" stroke="#121518" strokeWidth="2" />
      <text x="456" y="149" fill="#121518" fontSize="11.5" fontWeight="900" fontFamily="Trebuchet MS, sans-serif">“Perpendicular” just means:</text>
      <text x="456" y="166" fill="#0066cc" fontSize="11.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Two lines meeting at a perfect</text>
      <text x="456" y="180" fill="#0066cc" fontSize="11.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">90° square corner.</text>
    </svg>
  );
}

function Table2To1Diagram() {
  const bx = 160;
  const by = 46;
  const bw = 360;
  const bh = 180;
  const rw = 22;

  return (
    <svg viewBox="0 0 680 286" className="lesson-svg" role="img" aria-label="9 foot pool table 2 to 1 proportions with 18 diamonds">
      <defs>
        <WhiteboardGridDefs id="wg-tbl" />
      </defs>
      <rect x="4" y="4" width="672" height="278" rx="2" fill="url(#wg-tbl)" stroke="#121518" strokeWidth="2.5" />

      <rect x={bx - rw} y={by - rw} width={bw + rw * 2} height={bh + rw * 2} rx="4" fill="#3a2318" stroke="#121518" strokeWidth="3" />
      <rect x={bx} y={by} width={bw} height={bh} fill="#1d5b78" stroke="#0d2f42" strokeWidth="2" />

      {[1, 2, 3, 5, 6, 7].map((i) => (
        <line key={`v${i}`} x1={bx + (bw * i) / 8} y1={by} x2={bx + (bw * i) / 8} y2={by + bh} stroke="rgba(255,255,255,0.16)" strokeDasharray="3 3" />
      ))}
      {[1, 2, 3].map((j) => (
        <line key={`h${j}`} x1={bx} y1={by + (bh * j) / 4} x2={bx + bw} y2={by + (bh * j) / 4} stroke="rgba(255,255,255,0.16)" strokeDasharray="3 3" />
      ))}

      <line x1={bx + bw * 0.25} y1={by} x2={bx + bw * 0.25} y2={by + bh} stroke="rgba(255,255,255,0.68)" strokeWidth="1.6" />
      <text x={bx + bw * 0.25} y={by - 28} textAnchor="middle" fill="#121b26" fontSize="10.5" fontWeight="900" fontFamily="ui-monospace, monospace">HEAD STRING</text>

      <circle cx={bx + bw * 0.25} cy={by + bh * 0.5} r="3.5" fill="#ffffff" />
      <text x={bx + bw * 0.25} y={by + bh * 0.5 + 18} textAnchor="middle" fill="#ffffff" fontSize="9.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Head spot</text>
      <circle cx={bx + bw * 0.5} cy={by + bh * 0.5} r="3" fill="rgba(255,255,255,0.8)" />
      <text x={bx + bw * 0.5} y={by + bh * 0.5 + 18} textAnchor="middle" fill="#ffffff" fontSize="9.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Center</text>
      <circle cx={bx + bw * 0.75} cy={by + bh * 0.5} r="4.5" fill="#111315" stroke="#ffd200" strokeWidth="1.5" />
      <text x={bx + bw * 0.75} y={by + bh * 0.5 + 18} textAnchor="middle" fill="#ffd200" fontSize="9.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Foot spot</text>

      {[1, 2, 3, 5, 6, 7].map((i) => {
        const dx = bx + (bw * i) / 8;
        return (
          <g key={`ld${i}`}>
            <polygon points={`${dx},${by - 15} ${dx + 3.5},${by - 11} ${dx},${by - 7} ${dx - 3.5},${by - 11}`} fill="#ffd200" />
            <polygon points={`${dx},${by + bh + 7} ${dx + 3.5},${by + bh + 11} ${dx},${by + bh + 15} ${dx - 3.5},${by + bh + 11}`} fill="#ffd200" />
          </g>
        );
      })}
      {[1, 2, 3].map((j) => {
        const dy = by + (bh * j) / 4;
        return (
          <g key={`sd${j}`}>
            <polygon points={`${bx - 15},${dy} ${bx - 11},${dy - 3.5} ${bx - 7},${dy} ${bx - 11},${dy + 3.5}`} fill="#ffd200" />
            <polygon points={`${bx + bw + 7},${dy} ${bx + bw + 11},${dy - 3.5} ${bx + bw + 15},${dy} ${bx + bw + 11},${dy + 3.5}`} fill="#ffd200" />
          </g>
        );
      })}

      {[
        [bx, by], [bx + bw / 2, by - 3], [bx + bw, by],
        [bx, by + bh], [bx + bw / 2, by + bh + 3], [bx + bw, by + bh],
      ].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="9" fill="#090b0d" stroke="#ffd200" strokeWidth="1.8" />
      ))}

      <text x={bx + bw / 2} y="272" textAnchor="middle" fill="#d91e18" fontSize="12" fontWeight="900" fontFamily="ui-monospace, monospace">100 in (2.54 m) — 8 diamond squares</text>
      <text x="76" y={by + bh / 2 - 4} textAnchor="middle" fill="#0066cc" fontSize="12" fontWeight="900" fontFamily="ui-monospace, monospace">50 in</text>
      <text x="76" y={by + bh / 2 + 12} textAnchor="middle" fill="#3c4d61" fontSize="10" fontWeight="800" fontFamily="ui-monospace, monospace">(1.27 m)</text>
      <text x="610" y={by + bh / 2 - 12} textAnchor="middle" fill="#121b26" fontSize="11" fontWeight="900" fontFamily="Trebuchet MS, sans-serif">Pro corner</text>
      <text x="610" y={by + bh / 2 + 4} textAnchor="middle" fill="#d91e18" fontSize="11" fontWeight="900" fontFamily="ui-monospace, monospace">4.5 in mouth</text>
      <text x="610" y={by + bh / 2 + 20} textAnchor="middle" fill="#3c4d61" fontSize="10" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">(2× ball dia)</text>
    </svg>
  );
}

function SlidingToRollingDiagram() {
  return (
    <svg viewBox="0 0 680 178" className="lesson-svg" role="img" aria-label="Three stages from sliding to friction grab to natural roll">
      <defs>
        <WhiteboardGridDefs id="wg-sr" />
        <marker id="sr-or" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#ea580c" />
        </marker>
        <marker id="sr-tl" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#0d9488" />
        </marker>
      </defs>
      <rect x="4" y="4" width="214" height="170" rx="2" fill="url(#wg-sr)" stroke="#ea580c" strokeWidth="2.8" />
      <text x="18" y="26" fill="#c2410c" fontSize="11.5" fontWeight="900" fontFamily="ui-monospace, monospace">1. SLIDING (SKID)</text>
      <circle cx="100" cy="86" r="28" fill="#f7f4ec" stroke="#121518" strokeWidth="2.2" />
      <circle cx="100" cy="86" r="4.5" fill="#ea580c" />
      <line x1="132" y1="86" x2="188" y2="86" stroke="#ea580c" strokeWidth="3.5" markerEnd="url(#sr-or)" />
      <line x1="20" y1="115" x2="200" y2="115" stroke="#ea580c" strokeWidth="4" />
      <text x="18" y="140" fill="#121b26" fontSize="12" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Moves fast, NOT spinning yet.</text>
      <text x="18" y="158" fill="#3c4d61" fontSize="11.5" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">Like a tire skidding on cloth.</text>

      <rect x="233" y="4" width="214" height="170" rx="2" fill="url(#wg-sr)" stroke="#121518" strokeWidth="2.5" />
      <text x="247" y="26" fill="#c46a00" fontSize="11.5" fontWeight="900" fontFamily="ui-monospace, monospace">2. FRICTION GRABS</text>
      <circle cx="330" cy="86" r="28" fill="#f7f4ec" stroke="#121518" strokeWidth="2.2" />
      <path d="M 314 66 A 24 24 0 0 1 350 72" fill="none" stroke="#ea580c" strokeWidth="3" markerEnd="url(#sr-or)" />
      <line x1="362" y1="86" x2="412" y2="86" stroke="#ea580c" strokeWidth="3" markerEnd="url(#sr-or)" />
      <line x1="249" y1="115" x2="431" y2="115" stroke="#ffd200" strokeWidth="5" />
      <text x="247" y="140" fill="#121b26" fontSize="12" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Cloth slows the speed while</text>
      <text x="247" y="158" fill="#3c4d61" fontSize="11.5" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">spinning the ball forward.</text>

      <rect x="462" y="4" width="214" height="170" rx="2" fill="url(#wg-sr)" stroke="#0d9488" strokeWidth="2.8" />
      <text x="476" y="26" fill="#0f766e" fontSize="11.5" fontWeight="900" fontFamily="ui-monospace, monospace">3. NATURAL ROLL</text>
      <circle cx="559" cy="86" r="28" fill="#f7f4ec" stroke="#121518" strokeWidth="2.2" />
      <path d="M 540 68 A 26 26 0 0 1 580 78" fill="none" stroke="#0d9488" strokeWidth="3.2" markerEnd="url(#sr-tl)" />
      <line x1="591" y1="86" x2="644" y2="86" stroke="#0d9488" strokeWidth="3.4" markerEnd="url(#sr-tl)" />
      <line x1="478" y1="115" x2="660" y2="115" stroke="#0d9488" strokeWidth="4" />
      <text x="476" y="140" fill="#121b26" fontSize="12" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Spin matches speed cleanly.</text>
      <text x="476" y="158" fill="#3c4d61" fontSize="11.5" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">No more skidding — smooth roll.</text>
    </svg>
  );
}

function StraightEnergyHandoffDiagram() {
  return (
    <svg viewBox="0 0 680 186" className="lesson-svg" role="img" aria-label="Stop shot versus follow shot">
      <defs>
        <WhiteboardGridDefs id="wg-eh" />
        <marker id="eh-yel" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#c46a00" />
        </marker>
        <marker id="eh-tl" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#009c4f" />
        </marker>
      </defs>
      <rect x="4" y="4" width="672" height="84" rx="2" fill="url(#wg-eh)" stroke="#121518" strokeWidth="2.5" />
      <text x="18" y="26" fill="#d91e18" fontSize="11.5" fontWeight="900" fontFamily="ui-monospace, monospace">STOP SHOT (STUN — ZERO SPIN ON ARRIVAL)</text>
      <line x1="60" y1="58" x2="154" y2="58" stroke="#0066cc" strokeWidth="2.4" strokeDasharray="5 4" />
      <circle cx="180" cy="58" r="18" fill="#f7f4ec" stroke="#e1251b" strokeWidth="2.5" />
      <text x="180" y="62" textAnchor="middle" fill="#121518" fontSize="9.5" fontWeight="900" fontFamily="ui-monospace, monospace">STOP</text>
      <circle cx="218" cy="58" r="18" fill="#ffd200" stroke="#121518" strokeWidth="2" />
      <text x="218" y="63" textAnchor="middle" fill="#121518" fontSize="12" fontWeight="900" fontFamily="Impact, sans-serif">1</text>
      <line x1="240" y1="58" x2="468" y2="58" stroke="#c46a00" strokeWidth="3.5" markerEnd="url(#eh-yel)" />
      <text x="486" y="62" fill="#121b26" fontSize="12.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Energy transfers cleanly</text>

      <rect x="4" y="98" width="672" height="84" rx="2" fill="url(#wg-eh)" stroke="#121518" strokeWidth="2.5" />
      <text x="18" y="120" fill="#008a42" fontSize="11.5" fontWeight="900" fontFamily="ui-monospace, monospace">FOLLOW SHOT (TOPSPIN ON ARRIVAL)</text>
      <line x1="60" y1="152" x2="154" y2="152" stroke="#0066cc" strokeWidth="2.4" strokeDasharray="5 4" />
      <circle cx="180" cy="152" r="18" fill="#f7f4ec" stroke="#009c4f" strokeWidth="2.5" />
      <line x1="202" y1="152" x2="328" y2="152" stroke="#009c4f" strokeWidth="3.4" markerEnd="url(#eh-tl)" />
      <circle cx="218" cy="152" r="18" fill="rgba(255,210,0,0.28)" stroke="#c46a00" strokeWidth="1.6" strokeDasharray="3 2" />
      <circle cx="380" cy="152" r="18" fill="#ffd200" stroke="#121518" strokeWidth="2" />
      <text x="380" y="157" textAnchor="middle" fill="#121518" fontSize="12" fontWeight="900" fontFamily="Impact, sans-serif">1</text>
      <line x1="402" y1="152" x2="472" y2="152" stroke="#c46a00" strokeWidth="3.5" markerEnd="url(#eh-yel)" />
      <text x="486" y="156" fill="#121b26" fontSize="12.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Spin pulls cue ball forward</text>
    </svg>
  );
}

function ChalkFrictionConeDiagram() {
  return (
    <svg viewBox="0 0 680 198" className="lesson-svg" role="img" aria-label="Fresh chalk safe ring versus unchalked miscue ring">
      <defs>
        <WhiteboardGridDefs id="wg-ch" />
      </defs>
      <rect x="4" y="4" width="326" height="190" rx="2" fill="url(#wg-ch)" stroke="#0d9488" strokeWidth="2.8" />
      <text x="18" y="28" fill="#0f766e" fontSize="12" fontWeight="900" fontFamily="ui-monospace, monospace">FRESH CHALK (high grip)</text>
      <circle cx="102" cy="112" r="56" fill="#f7f4ec" stroke="#121518" strokeWidth="2.2" />
      <line x1="46" y1="112" x2="158" y2="112" stroke="rgba(18,21,24,0.2)" strokeWidth="1" />
      <line x1="102" y1="56" x2="102" y2="168" stroke="rgba(18,21,24,0.2)" strokeWidth="1" />
      <circle cx="102" cy="112" r="30" fill="rgba(13,148,136,0.22)" stroke="#0d9488" strokeWidth="2.2" strokeDasharray="4 3" />
      <circle cx="126" cy="112" r="6.5" fill="#0066cc" stroke="#121518" strokeWidth="1.6" />
      <text x="176" y="96" fill="#121b26" fontSize="12.5" fontWeight="900" fontFamily="Trebuchet MS, sans-serif">Wide safe zone</text>
      <text x="176" y="116" fill="#3c4d61" fontSize="11.5" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">Tip bites cleanly up to</text>
      <text x="176" y="133" fill="#0f766e" fontSize="11.5" fontWeight="900" fontFamily="Trebuchet MS, sans-serif">~halfway to the edge.</text>

      <rect x="350" y="4" width="326" height="190" rx="2" fill="url(#wg-ch)" stroke="#e1251b" strokeWidth="2.8" />
      <text x="364" y="28" fill="#d91e18" fontSize="12" fontWeight="900" fontFamily="ui-monospace, monospace">NO CHALK (slippery)</text>
      <circle cx="448" cy="112" r="56" fill="#f7f4ec" stroke="#121518" strokeWidth="2.2" />
      <line x1="392" y1="112" x2="504" y2="112" stroke="rgba(18,21,24,0.2)" strokeWidth="1" />
      <line x1="448" y1="56" x2="448" y2="168" stroke="rgba(18,21,24,0.2)" strokeWidth="1" />
      <circle cx="448" cy="112" r="9" fill="rgba(225,37,27,0.25)" stroke="#e1251b" strokeWidth="2.2" strokeDasharray="3 2" />
      <circle cx="472" cy="112" r="6.5" fill="#e1251b" stroke="#121518" strokeWidth="1.6" />
      <text x="522" y="96" fill="#121b26" fontSize="12.5" fontWeight="900" fontFamily="Trebuchet MS, sans-serif">Tiny safe zone</text>
      <text x="522" y="116" fill="#3c4d61" fontSize="11.5" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">Same spot slips right off</text>
      <text x="522" y="133" fill="#d91e18" fontSize="11.5" fontWeight="900" fontFamily="Trebuchet MS, sans-serif">and causes a miscue!</text>
    </svg>
  );
}

function TipClockFaceDiagram() {
  return (
    <svg viewBox="0 0 680 210" className="lesson-svg" role="img" aria-label="Cue ball clock face showing follow, stun, draw, and English tip offsets">
      <defs>
        <WhiteboardGridDefs id="wg-clk" />
      </defs>
      <rect x="4" y="4" width="672" height="202" rx="2" fill="url(#wg-clk)" stroke="#121518" strokeWidth="2.5" />
      <circle cx="155" cy="105" r="78" fill="#f7f4ec" stroke="#121518" strokeWidth="2.4" />
      <circle cx="155" cy="105" r="44" fill="rgba(13,148,136,0.18)" stroke="#0d9488" strokeWidth="2" strokeDasharray="4 3" />
      <line x1="77" y1="105" x2="233" y2="105" stroke="rgba(18,21,24,0.22)" />
      <line x1="155" y1="27" x2="155" y2="183" stroke="rgba(18,21,24,0.22)" />
      <circle cx="155" cy="67" r="7" fill="#009c4f" stroke="#121518" strokeWidth="1.5" />
      <circle cx="155" cy="105" r="6.5" fill="#ffd200" stroke="#121518" strokeWidth="1.8" />
      <circle cx="155" cy="143" r="7" fill="#e1251b" stroke="#121518" strokeWidth="1.5" />
      <circle cx="117" cy="105" r="7" fill="#0066cc" stroke="#121518" strokeWidth="1.5" />
      <circle cx="193" cy="105" r="7" fill="#0066cc" stroke="#121518" strokeWidth="1.5" />
      <text x="155" y="46" textAnchor="middle" fill="#121518" fontSize="11" fontWeight="900" fontFamily="ui-monospace, monospace">12</text>
      <text x="155" y="170" textAnchor="middle" fill="#121518" fontSize="11" fontWeight="900" fontFamily="ui-monospace, monospace">6</text>
      <text x="95" y="109" textAnchor="middle" fill="#121518" fontSize="11" fontWeight="900" fontFamily="ui-monospace, monospace">9</text>
      <text x="215" y="109" textAnchor="middle" fill="#121518" fontSize="11" fontWeight="900" fontFamily="ui-monospace, monospace">3</text>

      <text x="280" y="54" fill="#008a42" fontSize="13" fontWeight="900" fontFamily="ui-monospace, monospace">12 O’CLOCK — FOLLOW (TOPSPIN)</text>
      <text x="280" y="72" fill="#3c4d61" fontSize="12" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">Ball rolls forward faster; chases past impact.</text>

      <text x="280" y="102" fill="#121b26" fontSize="13" fontWeight="900" fontFamily="ui-monospace, monospace">CENTER — PURE STUN / SLIDE</text>
      <text x="280" y="120" fill="#3c4d61" fontSize="12" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">Leaves straight off the tip with zero initial spin.</text>

      <text x="280" y="148" fill="#d91e18" fontSize="13" fontWeight="900" fontFamily="ui-monospace, monospace">6 O’CLOCK — DRAW (BACKSPIN)</text>
      <text x="280" y="166" fill="#3c4d61" fontSize="12" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">Pulls backward after hitting an object ball.</text>

      <text x="280" y="190" fill="#0066cc" fontSize="12.5" fontWeight="900" fontFamily="ui-monospace, monospace">9 &amp; 3 O’CLOCK — LEFT / RIGHT ENGLISH</text>
    </svg>
  );
}

function CueElevationDiagram() {
  return (
    <svg viewBox="0 0 680 206" className="lesson-svg" role="img" aria-label="Level cue versus raised cue butt hitting downward into the slate">
      <defs>
        <WhiteboardGridDefs id="wg-el" />
        <marker id="el-or" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#e1251b" />
        </marker>
        <marker id="el-tl" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#009c4f" />
        </marker>
      </defs>
      <rect x="4" y="4" width="326" height="198" rx="2" fill="url(#wg-el)" stroke="#121518" strokeWidth="2.5" />
      <text x="18" y="28" fill="#008a42" fontSize="12" fontWeight="900" fontFamily="ui-monospace, monospace">LEVEL CUE (flat, 0°)</text>
      <line x1="20" y1="146" x2="312" y2="146" stroke="#1d5b78" strokeWidth="6" />
      <line x1="56" y1="118" x2="188" y2="118" stroke="#c89f68" strokeWidth="7" strokeLinecap="round" />
      <circle cx="222" cy="118" r="26" fill="#f7f4ec" stroke="#121518" strokeWidth="2.2" />
      <line x1="250" y1="118" x2="304" y2="118" stroke="#009c4f" strokeWidth="3.5" markerEnd="url(#el-tl)" />
      <text x="18" y="176" fill="#121b26" fontSize="11.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">All push stays flat across the cloth.</text>
      <text x="18" y="191" fill="#3c4d61" fontSize="11" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">Pure sidespin travels straight (no swerve).</text>

      <rect x="350" y="4" width="326" height="198" rx="2" fill="url(#wg-el)" stroke="#e1251b" strokeWidth="2.8" />
      <text x="364" y="28" fill="#d91e18" fontSize="12" fontWeight="900" fontFamily="ui-monospace, monospace">RAISED BUTT (35°–45°)</text>
      <line x1="366" y1="146" x2="658" y2="146" stroke="#1d5b78" strokeWidth="6" />
      <line x1="398" y1="54" x2="508" y2="108" stroke="#c89f68" strokeWidth="7" strokeLinecap="round" />
      <circle cx="534" cy="118" r="26" fill="#f7f4ec" stroke="#121518" strokeWidth="2.2" />
      <path d="M 538 144 Q 584 62 642 96" fill="none" stroke="#e1251b" strokeWidth="3.2" strokeDasharray="5 3" markerEnd="url(#el-or)" />
      <text x="364" y="176" fill="#121b26" fontSize="11.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Pushes downward into slate; ball bounces up.</text>
      <text x="364" y="191" fill="#d91e18" fontSize="11" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">With side offset: tilts spin axis → swerve/massé.</text>
    </svg>
  );
}

function RailReflectionDiagram() {
  return (
    <svg viewBox="0 0 680 202" className="lesson-svg" role="img" aria-label="Mirror angle rail reflection versus running and check English">
      <defs>
        <WhiteboardGridDefs id="wg-rr" />
        <marker id="rr-wht" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#ffffff" />
        </marker>
        <marker id="rr-tl" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#00d977" />
        </marker>
        <marker id="rr-or" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#ff5a4f" />
        </marker>
      </defs>
      <rect x="4" y="4" width="672" height="194" rx="2" fill="url(#wg-rr)" stroke="#121518" strokeWidth="2.5" />
      <rect x="20" y="18" width="640" height="22" fill="#3a2318" stroke="#121518" strokeWidth="2" />
      <rect x="20" y="40" width="640" height="142" fill="#1d5b78" stroke="#121518" strokeWidth="2" />
      <line x1="20" y1="62" x2="660" y2="62" stroke="rgba(255,255,255,0.32)" strokeDasharray="4 4" />
      <line x1="340" y1="40" x2="340" y2="176" stroke="rgba(255,255,255,0.36)" strokeDasharray="4 4" />
      <line x1="160" y1="168" x2="324" y2="69" stroke="#ffffff" strokeWidth="2.8" markerEnd="url(#rr-wht)" />
      <circle cx="340" cy="62" r="18" fill="rgba(255,210,0,0.22)" stroke="#ffd200" strokeWidth="2" strokeDasharray="3 3" />
      <line x1="340" y1="62" x2="518" y2="168" stroke="#ffffff" strokeWidth="2.2" strokeDasharray="6 4" markerEnd="url(#rr-wht)" />
      <line x1="340" y1="62" x2="592" y2="146" stroke="#00d977" strokeWidth="3.2" markerEnd="url(#rr-tl)" />
      <line x1="340" y1="62" x2="438" y2="172" stroke="#ff5a4f" strokeWidth="3.2" markerEnd="url(#rr-or)" />

      <text x="526" y="128" fill="#7dffbe" fontSize="11.5" fontWeight="900" fontFamily="Trebuchet MS, sans-serif">Running spin (wider)</text>
      <text x="480" y="176" fill="#ffffff" fontSize="11" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Mirror angle</text>
      <text x="348" y="176" fill="#ffb0aa" fontSize="11.5" fontWeight="900" fontFamily="Trebuchet MS, sans-serif">Check spin (tighter)</text>
      <text x="36" y="112" fill="#eaf5ff" fontSize="11.5" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">The ball center turns around</text>
      <text x="36" y="128" fill="#eaf5ff" fontSize="11.5" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">half a ball wide off the cushion nose.</text>
    </svg>
  );
}

function ThrowGearDiagram() {
  return (
    <svg viewBox="0 0 680 194" className="lesson-svg" role="img" aria-label="Cut-induced throw nudging the object ball off the ghost-ball line">
      <defs>
        <WhiteboardGridDefs id="wg-tg" />
        <marker id="tg-wht" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#ffffff" />
        </marker>
        <marker id="tg-yel" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#ffd200" />
        </marker>
        <marker id="tg-or" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#ff5a4f" />
        </marker>
      </defs>
      <rect x="4" y="4" width="672" height="186" rx="2" fill="url(#wg-tg)" stroke="#121518" strokeWidth="2.5" />
      <rect x="20" y="18" width="640" height="158" fill="#1d5b78" stroke="#121518" strokeWidth="2" />
      <line x1="88" y1="120" x2="256" y2="120" stroke="#ffffff" strokeWidth="2.6" strokeDasharray="6 4" markerEnd="url(#tg-wht)" />
      <circle cx="284" cy="120" r="24" fill="rgba(255,210,0,0.2)" stroke="#ffd200" strokeWidth="2" strokeDasharray="4 3" />
      <circle cx="326" cy="96" r="24" fill="#ffd200" stroke="#121518" strokeWidth="1.8" />
      <text x="319" y="101" fill="#121518" fontSize="13" fontWeight="900" fontFamily="Impact, sans-serif">1</text>
      <line x1="326" y1="96" x2="548" y2="38" stroke="#ffffff" strokeWidth="2.2" strokeDasharray="6 4" markerEnd="url(#tg-wht)" />
      <line x1="326" y1="96" x2="562" y2="72" stroke="#ff5a4f" strokeWidth="3.5" markerEnd="url(#tg-or)" />
      <line x1="306" y1="106" x2="322" y2="122" stroke="#ffd200" strokeWidth="2.8" markerEnd="url(#tg-yel)" />

      <text x="488" y="34" fill="#ffffff" fontSize="11.5" fontWeight="800" fontFamily="Trebuchet MS, sans-serif">Ghost-ball geometry</text>
      <text x="488" y="92" fill="#ffb0aa" fontSize="12" fontWeight="900" fontFamily="Trebuchet MS, sans-serif">Real path (thrown slightly)</text>
      <text x="58" y="54" fill="#eaf5ff" fontSize="11.5" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">Rubbing friction drags the</text>
      <text x="58" y="70" fill="#eaf5ff" fontSize="11.5" fontWeight="700" fontFamily="Trebuchet MS, sans-serif">object ball a few degrees sideways.</text>
    </svg>
  );
}
