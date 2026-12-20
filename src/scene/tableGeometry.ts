/**
 * Single authoritative 2D/3D table footprint shared by EVERY mesh and overlay in `src/scene/`
 * (`F17`). Exact dimensions match `crates/physics-core/src/collisions.rs` and `types.rs`
 * millimeter-for-millimeter so cloth cutouts, K-55 cushions, all 12 angled pocket jaws,
 * walnut rail surround, pocket wells/liners, highlight rings, wall highlights, and overlay
 * ray clipping can NEVER drift out of sync with the physics solver.
 *
 * All 2D points here live in Three.js XZ plane (`x = phys.x`, `z = -phys.y`).
 */

import type { TableGeometry } from '../physics/types';

export interface XZ {
  x: number;
  z: number;
}

export interface PocketSpec {
  id: number;
  isSide: boolean;
  /** Drop circle center in Three.js XZ. */
  cx: number;
  cz: number;
  dropRadius: number;
  /** Outward unit direction pointing from the table into the pocket back. */
  outX: number;
  outZ: number;
  /** Two angled jaw line segments framing this pocket mouth (in Three.js XZ). */
  jaws: Array<[XZ, XZ]>;
}

export interface RailSection {
  name: string;
  /** Closed polygon in Three.js XZ: nose line + two mitered pocket jaws + flat back along wood rail. */
  cushionPoly: XZ[];
  /** Straight inner nose segment `[start, end]` used for wall highlights. */
  noseStart: XZ;
  noseEnd: XZ;
  /** Unit normal pointing inward from cushion nose into the playing bed. */
  inwardX: number;
  inwardZ: number;
  /** Two leather jaw-facing segments belonging to this rail section. */
  facings: Array<[XZ, XZ]>;
}

export interface TableFootprint {
  hx: number;
  hy: number;
  dc: number;
  sh: number;
  railW: number;
  railH: number;
  cushionThick: number;
  noseH: number;
  /** Continuous clockwise perimeter polygon of the playing bed WITH all 6 pocket mouths cut cleanly open. */
  bedOutline: XZ[];
  /** Continuous clockwise inner cutout polygon of the walnut rail surround (rectangle + 6 circular pocket bites). */
  railInnerCut: XZ[];
  /** Exact world-space K-55 outer arc span `[aStart, aEnd]` for each pocket's walnut cutout & brass rim. */
  pocketArcs: Array<{ aStart: number; aEnd: number; dropA: number; dropB: number }>;
  /** Outer rectangular wood-rail perimeter in XZ (`hx + railW`, `hy + railW`). */
  outerW: number;
  outerH: number;
  rails: RailSection[];
  pockets: PocketSpec[];
}

const C_JAW_LEN = 0.065;
const S_JAW_LEN = 0.055;
const C_SIN = Math.sin((39 * Math.PI) / 180); // 141° obtuse corner facing
const C_COS = Math.cos((39 * Math.PI) / 180);
const S_SIN = Math.sin((76 * Math.PI) / 180); // 104° obtuse side facing
const S_COS = Math.cos((76 * Math.PI) / 180);

/** Compute a corner pocket jaw pair in Physics XY (matching `collisions.rs:314-322`), returned as Three.js XZ. */
function makeCornerJawsXZ(sx: number, syPhys: number, hx: number, hy: number, dc: number): [Array<[XZ, XZ]>, XZ, XZ] {
  // Long-rail nose extending into corner pocket cavity.
  const a0x = sx * (hx - dc);
  const a0y = syPhys * hy;
  const a1x = a0x + sx * C_JAW_LEN * C_COS;
  const a1y = a0y + syPhys * C_JAW_LEN * C_SIN;
  // Short-rail nose extending into corner pocket cavity.
  const b0x = sx * hx;
  const b0y = syPhys * (hy - dc);
  const b1x = b0x + sx * C_JAW_LEN * C_SIN;
  const b1y = b0y + syPhys * C_JAW_LEN * C_COS;

  const toXZ = (x: number, y: number): XZ => ({ x, z: -y });
  const jaws: Array<[XZ, XZ]> = [
    [toXZ(a0x, a0y), toXZ(a1x, a1y)],
    [toXZ(b0x, b0y), toXZ(b1x, b1y)],
  ];
  return [jaws, toXZ(a1x, a1y), toXZ(b1x, b1y)];
}

/**
 * Intersect ray/segment `a -> b` with circle `(cx, cz, r)`, returning `t in [0, 1]` where it crosses.
 */
function segCircleHitT(a: XZ, b: XZ, cx: number, cz: number, r: number): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const fx = a.x - cx;
  const fz = a.z - cz;
  const qa = dx * dx + dz * dz;
  const qb = 2 * (fx * dx + fz * dz);
  const qc = fx * fx + fz * fz - r * r;
  const disc = Math.max(0, qb * qb - 4 * qa * qc);
  const s = Math.sqrt(disc);
  const t1 = (-qb - s) / (2 * qa);
  const t2 = (-qb + s) / (2 * qa);
  if (t1 >= 0 && t1 <= 1) return t1;
  if (t2 >= 0 && t2 <= 1) return t2;
  return Math.max(0, Math.min(1, t1));
}

/** Sample a circular arc around `(cx, cz)` from angle `a0` to `a1` (XZ plane: `x = cos, z = sin`). */
function sampleArc(cx: number, cz: number, r: number, a0: number, a1: number, steps = 12): XZ[] {
  const pts: XZ[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    pts.push({ x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r });
  }
  return pts;
}

/**
 * Sample the INNER pocket capture arc (sweeping toward the table center) between two points on
 * the capture circle `(pk.cx, pk.cz, r)`.
 */
function sampleInnerPocketArc(pk: PocketSpec, p0: XZ, p1: XZ, r: number, steps = 12): XZ[] {
  const a0 = Math.atan2(p0.z - pk.cz, p0.x - pk.cx);
  const a1 = Math.atan2(p1.z - pk.cz, p1.x - pk.cx);
  // Pick the shorter angular arc (which always faces inward across the pocket throat!).
  let d = a1 - a0;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return sampleArc(pk.cx, pk.cz, r, a0, a0 + d, steps);
}

/**
 * Build the single authoritative table footprint matching `collisions.rs` & `types.rs`.
 */
export function buildTableFootprint(geom: TableGeometry): TableFootprint {
  const hx = geom.length * 0.5;
  const hy = geom.width * 0.5;
  const dc = geom.cornerPocketMouth * Math.SQRT1_2;
  const sh = geom.sidePocketMouth * 0.5;
  const railW = 0.145;
  const railH = 0.044;
  // Encloses ALL 12 jaw endpoints (`s_jaw_len * sin(76°) = 53.37 mm < 56 mm`) cleanly inside the walnut face.
  const cushionThick = 0.056;
  const noseH = geom.cushionNoseHeight;
  const co = 0.015;
  const so = 0.022;

  // Corner jaw endpoints (matching collisions.rs in physics XY, converted to Three.js XZ).
  const pt = (x: number, yPhys: number): XZ => ({ x, z: -yPhys });

  const cTL = makeCornerJawsXZ(-1, +1, hx, hy, dc); // pocket 3 (phys -x, +y => XZ -x, -z)
  const cTR = makeCornerJawsXZ(+1, +1, hx, hy, dc); // pocket 5 (phys +x, +y => XZ +x, -z)
  const cBL = makeCornerJawsXZ(-1, -1, hx, hy, dc); // pocket 0 (phys -x, -y => XZ -x, +z)
  const cBR = makeCornerJawsXZ(+1, -1, hx, hy, dc); // pocket 2 (phys +x, -y => XZ +x, +z)

  // Side jaw endpoints (phys sy = +1 is far -z, sy = -1 is near +z).
  const sidePair = (syPhys: number): { left: [XZ, XZ]; right: [XZ, XZ] } => {
    const l0x = -sh;
    const l0y = syPhys * hy;
    const l1x = l0x + S_JAW_LEN * S_COS;
    const l1y = l0y + syPhys * S_JAW_LEN * S_SIN;
    const r0x = sh;
    const r0y = syPhys * hy;
    const r1x = r0x - S_JAW_LEN * S_COS;
    const r1y = r0y + syPhys * S_JAW_LEN * S_SIN;
    return {
      left: [pt(l0x, l0y), pt(l1x, l1y)],
      right: [pt(r0x, r0y), pt(r1x, r1y)],
    };
  };
  const sFar = sidePair(+1); // pocket 4 (XZ -z)
  const sNear = sidePair(-1); // pocket 1 (XZ +z)

  // 6 Pockets matching `TableSpec::pocket_centers()` in types.rs:170-186.
  const pockets: PocketSpec[] = [
    {
      id: 0,
      isSide: false,
      cx: -hx - co,
      cz: hy + co,
      dropRadius: geom.cornerDropRadius,
      outX: -Math.SQRT1_2,
      outZ: Math.SQRT1_2,
      jaws: cBL[0],
    },
    {
      id: 1,
      isSide: true,
      cx: 0,
      cz: hy + so,
      dropRadius: geom.sideDropRadius,
      outX: 0,
      outZ: 1,
      jaws: [sNear.left, sNear.right],
    },
    {
      id: 2,
      isSide: false,
      cx: hx + co,
      cz: hy + co,
      dropRadius: geom.cornerDropRadius,
      outX: Math.SQRT1_2,
      outZ: Math.SQRT1_2,
      jaws: cBR[0],
    },
    {
      id: 3,
      isSide: false,
      cx: -hx - co,
      cz: -hy - co,
      dropRadius: geom.cornerDropRadius,
      outX: -Math.SQRT1_2,
      outZ: -Math.SQRT1_2,
      jaws: cTL[0],
    },
    {
      id: 4,
      isSide: true,
      cx: 0,
      cz: -hy - so,
      dropRadius: geom.sideDropRadius,
      outX: 0,
      outZ: -1,
      jaws: [sFar.left, sFar.right],
    },
    {
      id: 5,
      isSide: false,
      cx: hx + co,
      cz: -hy - co,
      dropRadius: geom.cornerDropRadius,
      outX: Math.SQRT1_2,
      outZ: -Math.SQRT1_2,
      jaws: cTR[0],
    },
  ];

  // Continuous closed 2D cushion+jaw polygons (back corners extend precisely to the walnut circle
  // cutout intersection `±dxS` / `±dxC` / `±dzC` along `±backX/±backZ` — ZERO gap, G4! — while
  // keeping all 12 physics jaw endpoints 100% unchanged!).
  const backX = hx + cushionThick;
  const backZ = hy + cushionThick;
  const rc = geom.cornerDropRadius;
  const rs = geom.sideDropRadius;
  const dzC = Math.sqrt(Math.max(0, rc * rc - (backX - (hx + co)) ** 2));
  const dxC = Math.sqrt(Math.max(0, rc * rc - (backZ - (hy + co)) ** 2));
  const dxS = Math.sqrt(Math.max(0, rs * rs - (backZ - (hy + so)) ** 2));
  const cBackX = hx + co - dxC;
  const cBackZ = hy + co - dzC;

  const rails: RailSection[] = [
    // Far-Left long cushion (-z side, x in [-hx+dc .. -sh])
    {
      name: 'far-left',
      cushionPoly: [
        pt(-(hx - dc), hy),
        pt(-sh, hy),
        sFar.left[1],
        { x: -dxS, z: -backZ },
        { x: -cBackX, z: -backZ },
        cTL[1],
      ],
      noseStart: pt(-(hx - dc), hy),
      noseEnd: pt(-sh, hy),
      inwardX: 0,
      inwardZ: 1,
      facings: [cTL[0][0], sFar.left],
    },
    // Far-Right long cushion (-z side, x in [sh .. hx-dc])
    {
      name: 'far-right',
      cushionPoly: [
        pt(sh, hy),
        pt(hx - dc, hy),
        cTR[1],
        { x: cBackX, z: -backZ },
        { x: dxS, z: -backZ },
        sFar.right[1],
      ],
      noseStart: pt(sh, hy),
      noseEnd: pt(hx - dc, hy),
      inwardX: 0,
      inwardZ: 1,
      facings: [sFar.right, cTR[0][0]],
    },
    // Near-Left long cushion (+z side, x in [-hx+dc .. -sh])
    {
      name: 'near-left',
      cushionPoly: [
        pt(-sh, -hy),
        pt(-(hx - dc), -hy),
        cBL[1],
        { x: -cBackX, z: backZ },
        { x: -dxS, z: backZ },
        sNear.left[1],
      ],
      noseStart: pt(-(hx - dc), -hy),
      noseEnd: pt(-sh, -hy),
      inwardX: 0,
      inwardZ: -1,
      facings: [cBL[0][0], sNear.left],
    },
    // Near-Right long cushion (+z side, x in [sh .. hx-dc])
    {
      name: 'near-right',
      cushionPoly: [
        pt(hx - dc, -hy),
        pt(sh, -hy),
        sNear.right[1],
        { x: dxS, z: backZ },
        { x: cBackX, z: backZ },
        cBR[1],
      ],
      noseStart: pt(sh, -hy),
      noseEnd: pt(hx - dc, -hy),
      inwardX: 0,
      inwardZ: -1,
      facings: [sNear.right, cBR[0][0]],
    },
    // Head short cushion (-x side, z in [-(hy-dc) .. +(hy-dc)])
    {
      name: 'head',
      cushionPoly: [
        pt(-hx, -(hy - dc)),
        pt(-hx, hy - dc),
        cTL[2],
        { x: -backX, z: -cBackZ },
        { x: -backX, z: cBackZ },
        cBL[2],
      ],
      noseStart: pt(-hx, -(hy - dc)),
      noseEnd: pt(-hx, hy - dc),
      inwardX: 1,
      inwardZ: 0,
      facings: [cTL[0][1], cBL[0][1]],
    },
    // Foot short cushion (+x side, z in [-(hy-dc) .. +(hy-dc)])
    {
      name: 'foot',
      cushionPoly: [
        pt(hx, hy - dc),
        pt(hx, -(hy - dc)),
        cBR[2],
        { x: backX, z: cBackZ },
        { x: backX, z: -cBackZ },
        cTR[2],
      ],
      noseStart: pt(hx, hy - dc),
      noseEnd: pt(hx, -(hy - dc)),
      inwardX: -1,
      inwardZ: 0,
      facings: [cTR[0][1], cBR[0][1]],
    },
  ];

  // ---------------------------------------------------------------------------------------------
  // 1) Walnut rail INNER CUTOUT (`railInnerCut`): simple rectangle `[-backX,+backX] × [-backZ,+backZ]`
  //    with 6 exact analytical outward circular pocket bites (`r = dropRadius`).
  // ---------------------------------------------------------------------------------------------

  // Compute exact outer circular arc angles (XZ plane) for each pocket circle cutting the wood rail.
  const angSideFarL = Math.atan2(-backZ - pockets[4].cz, -dxS - pockets[4].cx); // ~ -2.600 rad
  const angSideFarR = Math.atan2(-backZ - pockets[4].cz, +dxS - pockets[4].cx); // ~ -0.541 rad
  const angTR0 = Math.atan2(-backZ - pockets[5].cz, (hx + co - dxC) - pockets[5].cx); // ~ -2.446 rad
  const angTR1 = Math.atan2((-hy - co + dzC) - pockets[5].cz, backX - pockets[5].cx); // ~ +0.875 rad
  const angBR0 = Math.atan2((hy + co - dzC) - pockets[2].cz, backX - pockets[2].cx); // ~ -0.875 rad
  const angBR1 = Math.atan2(backZ - pockets[2].cz, (hx + co - dxC) - pockets[2].cx); // ~ +2.446 rad
  const angSideNearR = Math.atan2(backZ - pockets[1].cz, +dxS - pockets[1].cx); // ~ +0.541 rad
  const angSideNearL = Math.atan2(backZ - pockets[1].cz, -dxS - pockets[1].cx); // ~ +2.600 rad
  const angBL0 = Math.atan2(backZ - pockets[0].cz, (-hx - co + dxC) - pockets[0].cx); // ~ +0.695 rad
  let angBL1 = Math.atan2((hy + co - dzC) - pockets[0].cz, -backX - pockets[0].cx); // ~ -2.267 -> +4.017
  if (angBL1 < angBL0) angBL1 += Math.PI * 2;
  const angTL0 = Math.atan2((-hy - co + dzC) - pockets[3].cz, -backX - pockets[3].cx); // ~ +2.267 rad
  let angTL1 = Math.atan2(-backZ - pockets[3].cz, (-hx - co + dxC) - pockets[3].cx); // ~ -0.695 -> +5.588
  if (angTL1 < angTL0) angTL1 += Math.PI * 2;

  const pocketArcs: Array<{ aStart: number; aEnd: number; dropA: number; dropB: number }> = [
    { aStart: angBL0, aEnd: angBL1, dropA: angBL0, dropB: angBL1 },
    { aStart: angSideNearR, aEnd: angSideNearL, dropA: angSideNearR, dropB: angSideNearL },
    { aStart: angBR0, aEnd: angBR1, dropA: angBR0, dropB: angBR1 },
    { aStart: angTL0, aEnd: angTL1, dropA: angTL0, dropB: angTL1 },
    { aStart: angSideFarL, aEnd: angSideFarR, dropA: angSideFarL, dropB: angSideFarR },
    { aStart: angTR0, aEnd: angTR1, dropA: angTR0, dropB: angTR1 },
  ];

  // Traverse CW in XZ: far -z (L->R), foot +x (far->near), near +z (R->L), head -x (near->far).
  const railInnerCut: XZ[] = [
    ...sampleArc(pockets[4].cx, pockets[4].cz, rs, angSideFarL, angSideFarR, 18),
    ...sampleArc(pockets[5].cx, pockets[5].cz, rc, angTR0, angTR1, 20),
    ...sampleArc(pockets[2].cx, pockets[2].cz, rc, angBR0, angBR1, 20),
    ...sampleArc(pockets[1].cx, pockets[1].cz, rs, angSideNearR, angSideNearL, 18),
    ...sampleArc(pockets[0].cx, pockets[0].cz, rc, angBL0, angBL1, 20),
    ...sampleArc(pockets[3].cx, pockets[3].cz, rc, angTL0, angTL1, 20),
  ];

  // ---------------------------------------------------------------------------------------------
  // 2) Slate & cloth playing bed (`bedOutline`): extends under all 6 cushions to `±backX/±backZ`
  //    (zero exposed sub-bed strip, F1!), with exact G2 circle/mouth/jaw intersection cutouts:
  //    - Corners: exact capture circle arc (`r = 0.064`) between the two jaw∩circle intersections!
  //    - Sides: exact `past_mouth` chord `|z| = hy - 0.002` (`0.633`) clipped to side capture circle!
  // ---------------------------------------------------------------------------------------------
  const lerpXZ = (a: XZ, b: XZ, t: number): XZ => ({
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
  });
  const cornerCircleCut = (pk: PocketSpec, jA: [XZ, XZ], jB: [XZ, XZ]): XZ[] => {
    const pA = lerpXZ(jA[0], jA[1], segCircleHitT(jA[0], jA[1], pk.cx, pk.cz, rc));
    const pB = lerpXZ(jB[0], jB[1], segCircleHitT(jB[0], jB[1], pk.cx, pk.cz, rc));
    return sampleInnerPocketArc(pk, pA, pB, rc, 12);
  };
  // Side drop chord at |z| = hy - 0.002 (collisions.rs:248), clipped to side capture circle radius `rs`.
  const sideChordZ = hy - 0.002;
  const sideChordHalfX = Math.sqrt(Math.max(0, rs * rs - (hy + so - sideChordZ) ** 2)); // ~0.06148 m

  const bedOutline: XZ[] = [
    // Far-left under cushion -> far side pocket 4 exact drop chord (z = -0.633, |x| <= 0.06148)
    { x: -cBackX, z: -backZ },
    { x: -dxS, z: -backZ },
    sFar.left[1],
    pt(-sh, hy),
    { x: -sideChordHalfX, z: -sideChordZ },
    { x: sideChordHalfX, z: -sideChordZ },
    pt(sh, hy),
    sFar.right[1],
    { x: dxS, z: -backZ },
    // Far-right -> top-right corner pocket 5 exact circle cutout (jaw∩circle -> inner arc -> jaw∩circle)
    { x: cBackX, z: -backZ },
    cTR[1],
    ...cornerCircleCut(pockets[5], cTR[0][0], cTR[0][1]),
    cTR[2],
    { x: backX, z: -cBackZ },
    // Foot rail -> bottom-right corner pocket 2 exact circle cutout
    { x: backX, z: cBackZ },
    cBR[2],
    ...cornerCircleCut(pockets[2], cBR[0][1], cBR[0][0]),
    cBR[1],
    { x: cBackX, z: backZ },
    // Near-right -> near side pocket 1 exact drop chord (z = +0.633)
    { x: dxS, z: backZ },
    sNear.right[1],
    pt(sh, -hy),
    { x: sideChordHalfX, z: sideChordZ },
    { x: -sideChordHalfX, z: sideChordZ },
    pt(-sh, -hy),
    sNear.left[1],
    { x: -dxS, z: backZ },
    // Near-left -> bottom-left corner pocket 0 exact circle cutout
    { x: -cBackX, z: backZ },
    cBL[1],
    ...cornerCircleCut(pockets[0], cBL[0][0], cBL[0][1]),
    cBL[2],
    { x: -backX, z: cBackZ },
    // Head rail -> top-left corner pocket 3 exact circle cutout
    { x: -backX, z: -cBackZ },
    cTL[2],
    ...cornerCircleCut(pockets[3], cTL[0][1], cTL[0][0]),
    cTL[1],
  ];

  return {
    hx,
    hy,
    dc,
    sh,
    railW,
    railH,
    cushionThick,
    noseH,
    bedOutline,
    railInnerCut,
    pocketArcs,
    outerW: hx + railW,
    outerH: hy + railW,
    rails,
    pockets,
  };
}

/**
 * Exact supported-slate predicate matching `collisions.rs` `pocket_at` & playing bed (`P2`, `O4`):
 * true when Physics XY `(x, y)` lies inside the bed and NOT inside any pocket drop region.
 */
export function isOverSupportedBed(x: number, y: number, fp: TableFootprint, inset = 0): boolean {
  if (Math.abs(x) > fp.hx - inset || Math.abs(y) > fp.hy - inset) {
    // Allow tiny pocket-mouth shelf before entering a capture circle.
    if (Math.abs(x) > fp.hx + 0.04 || Math.abs(y) > fp.hy + 0.04) return false;
  }
  const z = -y;
  for (const pk of fp.pockets) {
    const dist = Math.hypot(x - pk.cx, z - pk.cz);
    if (dist <= pk.dropRadius + inset) {
      const pastMouth = pk.isSide
        ? Math.abs(y) >= fp.hy - 0.002 - inset
        : Math.abs(x) + Math.abs(y) >= fp.hx + fp.hy - fp.dc + 0.012 - inset;
      if (pastMouth) return false;
    }
  }
  return true;
}

/**
 * Clip a 2D ray in Physics XY (`p + t * dir`, `t >= 0`) strictly to the playable cushion-center
 * rectangle `[-hx + R, hx - R] × [-hy + R, hy - R]`, gracefully handling origins inside a pocket mouth (`O4`).
 */
export function clipRayToPlayBed(
  px: number,
  py: number,
  dx: number,
  dy: number,
  geom: TableGeometry,
  maxDist = 4.0,
): number {
  const bx = geom.length * 0.5 - geom.ballRadius;
  const by = geom.width * 0.5 - geom.ballRadius;
  let t0 = 0;
  let t1 = maxDist;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (
    !clip(-dx, px + bx) ||
    !clip(dx, bx - px) ||
    !clip(-dy, py + by) ||
    !clip(dy, by - py)
  ) {
    return 0;
  }
  return Math.max(0, t1);
}

/**
 * Clip a 2D segment in Physics XY `[p0, p1]` to the exact supported bed (excluding pocket drop
 * mouths, `O4`) by clipping to `[-hx, hx] × [-hy, hy]` and trimming ends outside `isOverSupportedBed`.
 */
export function clipLineToBed(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  geom: TableGeometry,
  fp?: TableFootprint,
): [{ x: number; y: number }, { x: number; y: number }] | null {
  const bx = geom.length * 0.5 - geom.ballRadius * 0.25;
  const by = geom.width * 0.5 - geom.ballRadius * 0.25;
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (
    !clip(-dx, x0 + bx) ||
    !clip(dx, bx - x0) ||
    !clip(-dy, y0 + by) ||
    !clip(dy, by - y0)
  ) {
    return null;
  }
  let a = { x: x0 + dx * t0, y: y0 + dy * t0 };
  let b = { x: x0 + dx * t1, y: y0 + dy * t1 };
  if (fp) {
    // Trim outward toward the interior along the segment whenever an endpoint sits over a pocket cutout.
    const steps = 64;
    const stepTrim = (from: { x: number; y: number }, to: { x: number; y: number }) => {
      if (isOverSupportedBed(from.x, from.y, fp, 0)) return from;
      for (let i = 1; i <= steps; i++) {
        const u = i / steps;
        const p = { x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u };
        if (isOverSupportedBed(p.x, p.y, fp, 0)) return p;
      }
      return from;
    };
    const a2 = stepTrim(a, b);
    const b2 = stepTrim(b, a);
    if (!isOverSupportedBed(a2.x, a2.y, fp, 0) || !isOverSupportedBed(b2.x, b2.y, fp, 0)) return null;
    a = a2;
    b = b2;
  }
  return [a, b];
}
