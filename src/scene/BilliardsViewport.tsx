import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  CameraPresetId,
  CueShotConfig,
  EquipmentOverrides,
  OverlayFlags,
  TablePresetBall,
} from '../content/schema';
import type { BallFrame, MotionRegime, SimResult, TableGeometry } from '../physics/types';
import { DEFAULT_TABLE_GEOMETRY } from '../physics/types';
import { physToThree } from './coords';
import {
  buildTableFootprint,
  clipLineToBed,
  clipRayToPlayBed,
  isOverSupportedBed,
  type RailSection,
  type TableFootprint,
} from './tableGeometry';
import {
  createBallTexture,
  createClothTexture,
  createMapleTexture,
  createWalnutTexture,
} from './textures';

interface BilliardsViewportProps {
  initialBalls: TablePresetBall[];
  cueBallId: number;
  cue: CueShotConfig;
  /** Optional equipment overrides so tip shape (dime/nickel/flat) & chalk color reflect live (`G6b`, `C3`). */
  equipmentOverrides?: EquipmentOverrides;
  simResult: SimResult | null;
  playTime: number;
  isPlaying: boolean;
  cameraPreset: CameraPresetId;
  /** Optional elevated 3/4 hero framing used exclusively by the Title Hub. */
  hubHero?: boolean;
  onUserOrbit: () => void;
  overlays: OverlayFlags;
  strokePullback: number;
  /** Optional interactive table picking hooks for Calculators & Full Game. */
  onPickBall?: (ballId: number) => void;
  onPickWall?: (wall: 'head' | 'foot' | 'top' | 'bottom') => void;
  onPickPocket?: (pocketId: number) => void;
  onPickSpot?: (x: number, y: number) => void;
  /** Allow cloth spot picks up to the cushion nose (used in Aim mode, not ball placement). */
  allowEdgeSpotPick?: boolean;
  /** Enable mouse-drag power pullback directly along the 3D cue stick. */
  canPullCue?: boolean;
  cueSpeedRange?: { min: number; max: number };
  onPullCueSpeed?: (speedMps: number) => void;
  onPullCueShoot?: (speedMps: number) => void;
  highlightBallId?: number | null;
  highlightPocketId?: number | null;
  highlightWall?: 'head' | 'foot' | 'top' | 'bottom' | null;
  targetSpot?: { x: number; y: number } | null;
}

const REGIME_COLORS: Record<MotionRegime, number> = {
  sliding: 0xff7b12,   // Bright signal orange (matches lesson prose)
  rolling: 0x26e0cc,   // High-contrast electric teal (matches lesson prose)
  airborne: 0xffd200,  // Safety yellow (Mix A)
  spinning: 0x9aa2ad,
  stationary: 0x64748b,
  pocketed: 0x334155,
  off_table: 0xe1251b,
};

/** Create a fresh black/yellow crash-test target disc texture (owned by the viewport instance). */
function createCrashTestDiscTexture(): THREE.CanvasTexture {
  const sz = 128;
  const canvas = document.createElement('canvas');
  canvas.width = sz;
  canvas.height = sz;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const c = sz / 2;
    const r = sz / 2 - 4;
    ctx.fillStyle = '#ffd200';
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#111518';
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.arc(c, c, r, -Math.PI / 2, 0);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.arc(c, c, r, Math.PI / 2, Math.PI);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#111518';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#e1251b';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(c, c, r * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Deduplicated GPU disposal helper for any Three.js object subtree (`P5`: preserves viewport-shared textures). */
function disposeObjectTree(root: THREE.Object3D, skipTextures?: Set<THREE.Texture>): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && mesh.geometry instanceof THREE.BufferGeometry) {
      geometries.add(mesh.geometry);
    }
    const matRaw = mesh.material as THREE.Material | THREE.Material[] | undefined;
    const mats = Array.isArray(matRaw) ? matRaw : matRaw ? [matRaw] : [];
    for (const m of mats) {
      materials.add(m);
      for (const value of Object.values(m)) {
        if (value instanceof THREE.Texture && !skipTextures?.has(value)) {
          textures.add(value);
        }
      }
    }
  });

  textures.forEach((t) => t.dispose());
  materials.forEach((m) => m.dispose());
  geometries.forEach((g) => g.dispose());
}

/** Build a custom pool-hall PMREM environment and immediately dispose its temp scene resources. */
function buildPoolHallEnvironment(pmrem: THREE.PMREMGenerator): THREE.WebGLRenderTarget {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0e1318);

  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    new THREE.MeshBasicMaterial({ color: 0x1a2029, side: THREE.DoubleSide }),
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = 2.6;
  envScene.add(ceiling);

  const fixtureGeo = new THREE.CircleGeometry(0.28, 24);
  const fixtureMat = new THREE.MeshBasicMaterial({ color: 0xfff3dc });
  for (const x of [-0.72, 0, 0.72]) {
    const shade = new THREE.Mesh(fixtureGeo, fixtureMat);
    shade.rotation.x = Math.PI / 2;
    shade.position.set(x, 1.8, 0);
    envScene.add(shade);
  }
  const softBar = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 0.55),
    new THREE.MeshBasicMaterial({ color: 0xffe8c2, side: THREE.DoubleSide }),
  );
  softBar.rotation.x = Math.PI / 2;
  softBar.position.set(0, 2.0, 0);
  envScene.add(softBar);

  // Subtle side bounce cards so dark walnut apron & legs show crisp form instead of crushing black.
  const bounceMat = new THREE.MeshBasicMaterial({ color: 0x3b495c, side: THREE.DoubleSide });
  for (const sz of [-1, 1]) {
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(6, 2.5), bounceMat);
    wall.position.set(0, 0.4, sz * 3.5);
    envScene.add(wall);
  }

  const rt = pmrem.fromScene(envScene, 0.035);
  disposeObjectTree(envScene);
  return rt;
}

/** Fit a Three.js orthographic shadow frustum tightly around a world-space AABB in light space. */
function fitDirectionalShadowCamera(
  light: THREE.DirectionalLight,
  bounds: THREE.Box3,
  margin = 0.25,
): void {
  light.updateMatrixWorld(true);
  const cam = light.shadow.camera;
  cam.position.copy(light.position);
  cam.lookAt(light.target.position);
  cam.updateMatrixWorld(true);
  const inv = cam.matrixWorldInverse;

  const corners = [
    new THREE.Vector3(bounds.min.x, bounds.min.y, bounds.min.z),
    new THREE.Vector3(bounds.min.x, bounds.min.y, bounds.max.z),
    new THREE.Vector3(bounds.min.x, bounds.max.y, bounds.min.z),
    new THREE.Vector3(bounds.min.x, bounds.max.y, bounds.max.z),
    new THREE.Vector3(bounds.max.x, bounds.min.y, bounds.min.z),
    new THREE.Vector3(bounds.max.x, bounds.min.y, bounds.max.z),
    new THREE.Vector3(bounds.max.x, bounds.max.y, bounds.min.z),
    new THREE.Vector3(bounds.max.x, bounds.max.y, bounds.max.z),
  ];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const c of corners) {
    c.applyMatrix4(inv);
    minX = Math.min(minX, c.x);
    maxX = Math.max(maxX, c.x);
    minY = Math.min(minY, c.y);
    maxY = Math.max(maxY, c.y);
    minZ = Math.min(minZ, c.z);
    maxZ = Math.max(maxZ, c.z);
  }
  cam.left = minX - margin;
  cam.right = maxX + margin;
  cam.bottom = minY - margin;
  cam.top = maxY + margin;
  cam.near = Math.max(0.1, -maxZ - margin);
  cam.far = Math.max(cam.near + 1.0, -minZ + margin * 2);
  cam.updateProjectionMatrix();
}

/** Build a solid 3D cylindrical/conical arrow with optional translucent x-ray copy for occluded spin axes (`O6`). */
function buildSolidArrow(
  color: number,
  shaftR: number,
  headR: number,
  headLen: number,
  withXray = false,
): THREE.Group {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color, depthWrite: true });
  const shaftGeo = new THREE.CylinderGeometry(shaftR, shaftR, 1, 14);
  const headGeo = new THREE.ConeGeometry(headR, headLen, 16);
  const shaft = new THREE.Mesh(shaftGeo, mat);
  shaft.name = 'shaft';
  shaft.renderOrder = 12;
  const head = new THREE.Mesh(headGeo, mat);
  head.name = 'head';
  head.renderOrder = 12;
  group.add(shaft, head);
  if (withXray) {
    const xrayMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.28,
      depthTest: false,
      depthWrite: false,
    });
    const xShaft = new THREE.Mesh(shaftGeo, xrayMat);
    xShaft.name = 'xShaft';
    xShaft.renderOrder = 11;
    const xHead = new THREE.Mesh(headGeo, xrayMat);
    xHead.name = 'xHead';
    xHead.renderOrder = 11;
    group.add(xShaft, xHead);
  }
  group.userData = { headLen };
  return group;
}

function updateSolidArrow(arrow: THREE.Group, origin: THREE.Vector3, dir: THREE.Vector3, length: number) {
  const headLen = arrow.userData.headLen as number;
  const shaftLen = Math.max(0.001, length - headLen);
  const shaft = arrow.getObjectByName('shaft') as THREE.Mesh;
  const head = arrow.getObjectByName('head') as THREE.Mesh;
  shaft.scale.set(1, shaftLen, 1);
  shaft.position.set(0, shaftLen / 2, 0);
  head.position.set(0, shaftLen + headLen / 2, 0);
  const xShaft = arrow.getObjectByName('xShaft') as THREE.Mesh | undefined;
  const xHead = arrow.getObjectByName('xHead') as THREE.Mesh | undefined;
  if (xShaft && xHead) {
    xShaft.scale.set(1, shaftLen, 1);
    xShaft.position.set(0, shaftLen / 2, 0);
    xHead.position.set(0, shaftLen + headLen / 2, 0);
  }
  arrow.position.copy(origin);
  arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
}

/**
 * Build a rotation-minimizing (parallel-transported) smooth tube geometry with zero Frenet twist
 * and closed spherical joint/end caps (`O1`), eliminating open cut ends & dark seam notches in `10/11`.
 */
function buildParallelTransportTube(
  pts: THREE.Vector3[],
  radius: number,
  radialSegs = 10,
): THREE.BufferGeometry {
  const n = pts.length;
  const positions: number[] = [];
  const indices: number[] = [];

  // Compute smoothed tangent at each vertex.
  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const t = new THREE.Vector3();
    if (i === 0) t.subVectors(pts[1], pts[0]);
    else if (i === n - 1) t.subVectors(pts[n - 1], pts[n - 2]);
    else {
      const a = new THREE.Vector3().subVectors(pts[i], pts[i - 1]).normalize();
      const b = new THREE.Vector3().subVectors(pts[i + 1], pts[i]).normalize();
      t.addVectors(a, b);
      if (t.lengthSq() < 1e-8) t.copy(a);
    }
    if (t.lengthSq() < 1e-12) t.set(1, 0, 0);
    tangents.push(t.normalize());
  }

  // Parallel-transport initial normal along the polyline.
  const ref = Math.abs(tangents[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  let normal = new THREE.Vector3().crossVectors(tangents[0], ref).normalize();
  let binormal = new THREE.Vector3().crossVectors(tangents[0], normal).normalize();

  for (let i = 0; i < n; i++) {
    if (i > 0) {
      const q = new THREE.Quaternion().setFromUnitVectors(tangents[i - 1], tangents[i]);
      normal = normal.clone().applyQuaternion(q).normalize();
      binormal = new THREE.Vector3().crossVectors(tangents[i], normal).normalize();
    }
    const p = pts[i];
    for (let j = 0; j < radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      positions.push(
        p.x + (normal.x * c + binormal.x * s) * radius,
        p.y + (normal.y * c + binormal.y * s) * radius,
        p.z + (normal.z * c + binormal.z * s) * radius,
      );
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const r0 = i * radialSegs;
    const r1 = (i + 1) * radialSegs;
    for (let j = 0; j < radialSegs; j++) {
      const jn = (j + 1) % radialSegs;
      // Outward winding (`LOW 3`: `e1=(r1+jn)-(r0+j)`, `e2=(r1+j)-(r0+j)` points along `+normal/+binormal`).
      indices.push(r0 + j, r1 + jn, r1 + j, r0 + j, r0 + jn, r1 + jn);
    }
  }
  // Flat closed end caps sealing start and end rings cleanly.
  const startCenterIdx = positions.length / 3;
  positions.push(pts[0].x, pts[0].y, pts[0].z);
  const endCenterIdx = positions.length / 3;
  positions.push(pts[n - 1].x, pts[n - 1].y, pts[n - 1].z);
  const lastRing = (n - 1) * radialSegs;
  for (let j = 0; j < radialSegs; j++) {
    const jn = (j + 1) % radialSegs;
    indices.push(startCenterIdx, jn, j);
    indices.push(endCenterIdx, lastRing + j, lastRing + jn);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Build a flush capped curved brass casting ribbon sitting cleanly at `y <= railH + 0.0008` (`G5`, A2). */
function buildFlushBrassCastingGeometry(
  cx: number,
  cz: number,
  rIn: number,
  rOut: number,
  aStart: number,
  aEnd: number,
  yBot: number,
  yTop: number,
  segs = 20,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const pushQuad = (a: number[], b: number[], c: number[], d: number[]) => {
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  const pt = (r: number, a: number, y: number) => [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];

  for (let s = 0; s < segs; s++) {
    const a0 = aStart + ((aEnd - aStart) * s) / segs;
    const a1 = aStart + ((aEnd - aStart) * (s + 1)) / segs;
    const ib0 = pt(rIn, a0, yBot);
    const ib1 = pt(rIn, a1, yBot);
    const it0 = pt(rIn, a0, yTop);
    const it1 = pt(rIn, a1, yTop);
    const ob0 = pt(rOut, a0, yBot);
    const ob1 = pt(rOut, a1, yBot);
    const ot0 = pt(rOut, a0, yTop);
    const ot1 = pt(rOut, a1, yTop);
    // Top face (+Y), bottom face (-Y), inner wall (facing pocket center), outer wall (facing wood).
    pushQuad(it0, it1, ot1, ot0);
    pushQuad(ob0, ob1, ib1, ib0);
    pushQuad(ib0, ib1, it1, it0);
    pushQuad(ob1, ob0, ot0, ot1);
  }
  // Closed flat end caps sealing both ends cleanly against the straight cushion edge!
  pushQuad(pt(rIn, aStart, yBot), pt(rIn, aStart, yTop), pt(rOut, aStart, yTop), pt(rOut, aStart, yBot));
  pushQuad(pt(rOut, aEnd, yBot), pt(rOut, aEnd, yTop), pt(rIn, aEnd, yTop), pt(rIn, aEnd, yBot));

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Convert an XZ polygon into a Three.js `Shape` in XY (`x = p.x, y = -p.z`) so `rotateX(-PI/2)` restores exact XZ. */
function shapeFromXZ(pts: Array<{ x: number; z: number }>): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(pts[0].x, -pts[0].z);
  for (let i = 1; i < pts.length; i++) {
    s.lineTo(pts[i].x, -pts[i].z);
  }
  s.closePath();
  return s;
}

/**
 * Build a single continuous mitered K-55 cushion prism AND exact-triangle jaw-facing pads
 * from a `RailSection` (`F9`, `T1`, `G3`). Reusing the exact lower/upper quad triangles ensures
 * zero nonplanar diagonal mismatch and zero dark corner slit!
 */
function buildMiteredCushionGeometry(
  rail: RailSection,
  fp: TableFootprint,
): { cushionGeo: THREE.BufferGeometry; jawFacingGeo: THREE.BufferGeometry } {
  // rail.cushionPoly = [noseStart, noseEnd, jawEndB, backB, backA, jawEndA]
  const [nA, nB, jB, bB, bA, jA] = rail.cushionPoly;
  const invInX = -rail.inwardX;
  const invInZ = -rail.inwardZ;

  // Real K-55 cross-section profile (3 clean elevation rings peaking strictly at exact noseH = 36.29 mm!).
  const noseH = fp.noseH;
  const topH = fp.railH;
  const undercut = 0.013; // base sits back under the rubber nose
  const topBevel = 0.009; // gentle top chamfer back toward wood rail

  const ring0 = [
    { x: nA.x + invInX * undercut, y: 0, z: nA.z + invInZ * undercut },
    { x: nB.x + invInX * undercut, y: 0, z: nB.z + invInZ * undercut },
    { x: jB.x, y: 0, z: jB.z },
    { x: bB.x, y: 0, z: bB.z },
    { x: bA.x, y: 0, z: bA.z },
    { x: jA.x, y: 0, z: jA.z },
  ];
  const ring1 = [
    { x: nA.x, y: noseH, z: nA.z },
    { x: nB.x, y: noseH, z: nB.z },
    { x: jB.x, y: noseH, z: jB.z },
    { x: bB.x, y: noseH, z: bB.z },
    { x: bA.x, y: noseH, z: bA.z },
    { x: jA.x, y: noseH, z: jA.z },
  ];
  const ring2 = [
    { x: nA.x + invInX * topBevel, y: topH, z: nA.z + invInZ * topBevel },
    { x: nB.x + invInX * topBevel, y: topH, z: nB.z + invInZ * topBevel },
    { x: jB.x, y: topH, z: jB.z },
    { x: bB.x, y: topH, z: bB.z },
    { x: bA.x, y: topH, z: bA.z },
    { x: jA.x, y: topH, z: jA.z },
  ];

  // Track which original edge indices are the two angled pocket jaws (`1: nB->jB`, `5: jA->nA`).
  let area2 = 0;
  for (let i = 0; i < 6; i++) {
    const p = ring1[i];
    const q = ring1[(i + 1) % 6];
    area2 += p.x * q.z - q.x * p.z;
  }
  const reverse = area2 > 0;
  const order = (arr: Array<{ x: number; y: number; z: number }>) => (reverse ? [...arr].reverse() : arr);
  const r0 = order(ring0);
  const r1 = order(ring1);
  const r2 = order(ring2);
  const jawEdges = reverse ? new Set([4, 0]) : new Set([1, 5]);

  type V3 = { x: number; y: number; z: number };
  const positions: number[] = [];
  const jawPos: number[] = [];
  const pushTriTo = (dst: number[], a: V3, b: V3, c: V3, offset = 0) => {
    if (offset > 0) {
      const e1x = b.x - a.x;
      const e1y = b.y - a.y;
      const e1z = b.z - a.z;
      const e2x = c.x - a.x;
      const e2y = c.y - a.y;
      const e2z = c.z - a.z;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx = (nx / nl) * offset;
      ny = (ny / nl) * offset;
      nz = (nz / nl) * offset;
      dst.push(
        a.x + nx, Math.min(topH - 0.0002, a.y + ny), a.z + nz,
        b.x + nx, Math.min(topH - 0.0002, b.y + ny), b.z + nz,
        c.x + nx, Math.min(topH - 0.0002, c.y + ny), c.z + nz,
      );
    } else {
      dst.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    }
  };
  const pushQuad = (a: V3, b: V3, c: V3, d: V3, isJaw: boolean) => {
    pushTriTo(positions, a, b, c);
    pushTriTo(positions, a, c, d);
    if (isJaw) {
      // Exact matching diagonal offset 0.6 mm along true triangle normal (`G3`)!
      pushTriTo(jawPos, a, b, c, 0.0006);
      pushTriTo(jawPos, a, c, d, 0.0006);
    }
  };

  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6;
    const isJaw = jawEdges.has(i);
    pushQuad(r0[i], r0[j], r1[j], r1[i], isJaw);
    pushQuad(r1[i], r1[j], r2[j], r2[i], isJaw);
  }
  for (let i = 1; i < 5; i++) {
    pushTriTo(positions, r2[0], r2[i], r2[i + 1]);
  }

  const cushionGeo = new THREE.BufferGeometry();
  cushionGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  cushionGeo.computeVertexNormals();

  const jawFacingGeo = new THREE.BufferGeometry();
  jawFacingGeo.setAttribute('position', new THREE.Float32BufferAttribute(jawPos, 3));
  jawFacingGeo.computeVertexNormals();
  return { cushionGeo, jawFacingGeo };
}

/** Map a rail wall string from a `RailSection` name (`P3` raycast picking). */
function railNameToWallId(name: string): 'head' | 'foot' | 'top' | 'bottom' {
  if (name === 'head') return 'head';
  if (name === 'foot') return 'foot';
  if (name.startsWith('far-')) return 'top';
  return 'bottom';
}

/** Build the complete 9 ft regulation table strictly from `buildTableFootprint()` (`F17`). */
function buildTableGroup(geom = DEFAULT_TABLE_GEOMETRY): {
  group: THREE.Group;
  pocketHitMeshes: THREE.Mesh[];
  railHitMeshes: THREE.Mesh[];
  blockerHitMeshes: THREE.Mesh[];
} {
  const group = new THREE.Group();
  const pocketHitMeshes: THREE.Mesh[] = [];
  const railHitMeshes: THREE.Mesh[] = [];
  const blockerHitMeshes: THREE.Mesh[] = [];
  const fp = buildTableFootprint(geom);
  const { hx, hy, railW, railH, outerW, outerH } = fp;

  const clothTex = createClothTexture();
  const walnutTex = createWalnutTexture();

  const bedClothMat = new THREE.MeshPhysicalMaterial({
    map: clothTex,
    roughness: 0.92,
    metalness: 0.0,
    sheen: 0.20,
    sheenRoughness: 0.84,
    sheenColor: new THREE.Color(0x6fb1cc),
  });
  const railClothMat = new THREE.MeshPhysicalMaterial({
    color: 0x16465e,
    roughness: 0.88,
    metalness: 0.0,
    sheen: 0.16,
    sheenRoughness: 0.86,
    sheenColor: new THREE.Color(0x4b8ca8),
    // Tag cushion pixels in stencil buffer (`1`) so only occluded cue rail-crossings ghost (`C2`, A6)!
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.AlwaysStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp,
  });
  // Satin matte walnut: restrained clearcoat prevents grazing white streaks in `08/10/12`!
  const walnutMat = new THREE.MeshPhysicalMaterial({
    map: walnutTex,
    roughness: 0.62,
    metalness: 0.01,
    clearcoat: 0.08,
    clearcoatRoughness: 0.68,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.AlwaysStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp,
  });
  // Matching textured walnut for hollow cabinet apron & pedestal legs (`P6` — no stencil mask needed).
  const cabinetMat = new THREE.MeshStandardMaterial({
    map: walnutTex,
    color: 0xb8967d,
    roughness: 0.68,
    metalness: 0.02,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc29e58,
    roughness: 0.36,
    metalness: 0.80,
  });
  const pocketMat = new THREE.MeshStandardMaterial({
    color: 0x07090b,
    roughness: 0.97,
    metalness: 0.0,
  });
  const pocketLeatherMat = new THREE.MeshStandardMaterial({
    color: 0x141110,
    roughness: 0.82,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const jawFacingMat = new THREE.MeshStandardMaterial({
    color: 0x161c22,
    roughness: 0.86,
    metalness: 0.0,
  });
  const diamondMat = new THREE.MeshStandardMaterial({
    color: 0xe6decb,
    roughness: 0.36,
    metalness: 0.06,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  // 1) Genuine pocket-cutout playing bed cloth (`y = 0`) extending seamlessly under all cushions (`F1`, `G2`).
  const bedShape = shapeFromXZ(fp.bedOutline);
  const bedGeo = new THREE.ShapeGeometry(bedShape, 1);
  bedGeo.rotateX(-Math.PI / 2);
  const posAttr = bedGeo.getAttribute('position');
  const uvs = new Float32Array(posAttr.count * 2);
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    // Unclamped affine planar UVs (ClampToEdgeWrapping handles overhangs cleanly without warping spots!).
    uvs[i * 2] = (x + hx) / geom.length;
    uvs[i * 2 + 1] = (hy - z) / geom.width;
  }
  bedGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  const bedMesh = new THREE.Mesh(bedGeo, bedClothMat);
  bedMesh.receiveShadow = true;
  bedMesh.userData = { pickKind: 'bed' };
  group.add(bedMesh);
  blockerHitMeshes.push(bedMesh);

  // 2) Matching pocket-cutout structural slate sub-bed (`y = -0.040 .. -0.001`) — dark slate/rubber edge!
  const subBedGeo = new THREE.ExtrudeGeometry(bedShape, { depth: 0.039, bevelEnabled: false });
  subBedGeo.rotateX(-Math.PI / 2);
  subBedGeo.translate(0, -0.040, 0);
  const subBedMesh = new THREE.Mesh(subBedGeo, pocketMat);
  subBedMesh.receiveShadow = true;
  subBedMesh.userData = { pickKind: 'blocker' };
  group.add(subBedMesh);
  blockerHitMeshes.push(subBedMesh);

  // 3) Continuous walnut outer rail surround (`y = -0.040 .. +railH`) WITH 6 clean circular pocket cutouts (`T3`)
  //    AND 45° mitered directional wood-grain UVs so short rails run grain lengthwise!
  const railOuter = new THREE.Shape();
  railOuter.moveTo(-outerW, -outerH);
  railOuter.lineTo(outerW, -outerH);
  railOuter.lineTo(outerW, outerH);
  railOuter.lineTo(-outerW, outerH);
  railOuter.closePath();

  const innerCut = shapeFromXZ(fp.railInnerCut);
  railOuter.holes.push(innerCut);

  const bevelT = 0.002;
  const railGeo = new THREE.ExtrudeGeometry(railOuter, {
    depth: railH + 0.040 - bevelT * 2,
    bevelEnabled: true,
    bevelThickness: bevelT,
    bevelSize: 0.0015,
    bevelSegments: 2,
  });
  railGeo.rotateX(-Math.PI / 2);
  railGeo.translate(0, -0.040 + bevelT, 0);
  const rPos = railGeo.getAttribute('position');
  const rUv = new Float32Array(rPos.count * 2);
  for (let i = 0; i < rPos.count; i++) {
    const x = rPos.getX(i);
    const z = rPos.getZ(i);
    // 45° miter grain orientation: short end rails run grain along Z, long rails along X!
    if (Math.abs(x) / outerW >= Math.abs(z) / outerH) {
      rUv[i * 2] = (z + outerH) * 0.9;
      rUv[i * 2 + 1] = (x + outerW) * 1.4;
    } else {
      rUv[i * 2] = (x + outerW) * 0.9;
      rUv[i * 2 + 1] = (z + outerH) * 1.4;
    }
  }
  railGeo.setAttribute('uv', new THREE.BufferAttribute(rUv, 2));
  const railMesh = new THREE.Mesh(railGeo, walnutMat);
  railMesh.castShadow = true;
  railMesh.receiveShadow = true;
  railMesh.renderOrder = 0;
  railMesh.userData = { pickKind: 'blocker' };
  group.add(railMesh);
  blockerHitMeshes.push(railMesh);

  // 4) Hollow textured walnut cabinet apron (`22 mm` boards — ZERO obstruction of ALL 6 pocket wells down to -0.11, `G1`!)
  const apronH = 0.19;
  const apronOuterW = outerW - 0.020;
  const apronOuterH = outerH - 0.020;
  const apronWallT = 0.022;
  const apronShape = new THREE.Shape();
  apronShape.moveTo(-apronOuterW, -apronOuterH);
  apronShape.lineTo(apronOuterW, -apronOuterH);
  apronShape.lineTo(apronOuterW, apronOuterH);
  apronShape.lineTo(-apronOuterW, apronOuterH);
  apronShape.closePath();
  const apronHole = new THREE.Path();
  apronHole.moveTo(-(apronOuterW - apronWallT), -(apronOuterH - apronWallT));
  apronHole.lineTo(-(apronOuterW - apronWallT), apronOuterH - apronWallT);
  apronHole.lineTo(apronOuterW - apronWallT, apronOuterH - apronWallT);
  apronHole.lineTo(apronOuterW - apronWallT, -(apronOuterH - apronWallT));
  apronHole.closePath();
  apronShape.holes.push(apronHole);

  const skirtGeo = new THREE.ExtrudeGeometry(apronShape, { depth: apronH, bevelEnabled: false });
  skirtGeo.rotateX(-Math.PI / 2);
  skirtGeo.translate(0, -0.040 - apronH, 0);
  // Horizontal grain UVs along all 4 apron sides.
  const skPos = skirtGeo.getAttribute('position');
  const skUv = new Float32Array(skPos.count * 2);
  for (let i = 0; i < skPos.count; i++) {
    const x = skPos.getX(i);
    const y = skPos.getY(i);
    const z = skPos.getZ(i);
    skUv[i * 2] = (Math.abs(x) > apronOuterW - apronWallT * 1.5 ? z : x) * 0.85;
    skUv[i * 2 + 1] = y * 1.6;
  }
  skirtGeo.setAttribute('uv', new THREE.BufferAttribute(skUv, 2));
  const skirt = new THREE.Mesh(skirtGeo, cabinetMat);
  skirt.castShadow = true;
  skirt.receiveShadow = true;
  group.add(skirt);

  // Pedestal legs grounded EXACTLY at floor `y = -0.813` with textured walnut & subtle bevel feel.
  const floorY = -0.813;
  const apronBottomY = -0.040 - apronH;
  const legH = apronBottomY - floorY;
  const legGeo = new THREE.BoxGeometry(0.18, legH, 0.34);
  for (const sx of [-0.72, 0.72]) {
    for (const sz of [-0.42, 0.42]) {
      const leg = new THREE.Mesh(legGeo, cabinetMat);
      leg.position.set(sx, floorY + legH * 0.5, sz);
      leg.castShadow = true;
      leg.receiveShadow = true;
      group.add(leg);
    }
  }

  // 5) All 6 continuous mitered K-55 cloth cushions + exact-triangle jaw-facing pads (`T1`, `F9`, `G3`)!
  for (const rail of fp.rails) {
    const { cushionGeo, jawFacingGeo } = buildMiteredCushionGeometry(rail, fp);
    const cMesh = new THREE.Mesh(cushionGeo, railClothMat);
    cMesh.castShadow = true;
    cMesh.receiveShadow = true;
    cMesh.renderOrder = 0;
    cMesh.userData = { wallName: railNameToWallId(rail.name) };
    group.add(cMesh);
    railHitMeshes.push(cMesh);

    const pad = new THREE.Mesh(jawFacingGeo, jawFacingMat);
    pad.receiveShadow = true;
    group.add(pad);
  }

  // 6) Flush inlaid ivory lozenge diamond sights using polygonOffset (zero floating stickers in `11/12`!).
  const woodOffset = fp.cushionThick + (railW - fp.cushionThick) * 0.5;
  const diamondGeo = new THREE.CircleGeometry(0.0085, 4);
  diamondGeo.rotateX(-Math.PI / 2);
  const placeDiamond = (x: number, z: number, rotY = 0) => {
    const d = new THREE.Mesh(diamondGeo, diamondMat);
    d.scale.set(0.85, 1, 1.35);
    d.rotation.y = rotY;
    d.position.set(x, railH + 0.0002, z);
    group.add(d);
  };
  for (let i = 1; i <= 7; i++) {
    if (i === 4) continue;
    const x = -hx + (i * geom.length) / 8;
    placeDiamond(x, -(hy + woodOffset), 0);
    placeDiamond(x, hy + woodOffset, 0);
  }
  for (let j = 1; j <= 3; j++) {
    const z = -hy + (j * geom.width) / 4;
    placeDiamond(-(hx + woodOffset), z, Math.PI / 2);
    placeDiamond(hx + woodOffset, z, Math.PI / 2);
  }

  // 7) Deep unobstructed open pocket wells (`y = -0.11 .. -0.001`), matched leather liners (`G4`),
  //    AND flush capped brushed-brass castings (`y <= railH + 0.0008`, `G5`, A2, §5.1)!
  for (let pi = 0; pi < fp.pockets.length; pi++) {
    const pk = fp.pockets[pi];
    const arc = fp.pocketArcs[pi];
    const segs = pk.isSide ? 18 : 20; // exact match to `railInnerCut` tessellation (`G4`)!
    const rLiner = pk.dropRadius - 0.0015; // exact match to `railOuter` `bevelSize = 0.0015` (`G4`)!

    // Lower 360° open-ended drop well strictly below slate plane (`y = -0.11 .. -0.001`).
    const wellWall = new THREE.Mesh(
      new THREE.CylinderGeometry(rLiner, pk.dropRadius * 0.90, 0.109, 32, 1, true),
      pocketLeatherMat,
    );
    wellWall.position.set(pk.cx, -0.0555, pk.cz);
    wellWall.userData = { pocketId: pi };
    group.add(wellWall);
    pocketHitMeshes.push(wellWall);

    // Upper outer leather pocket liner inset 0.5 mm inside walnut bevel & ending below brass lip (`LOW 1`, zero z-fighting!).
    const span = arc.aEnd - arc.aStart;
    const linerR = rLiner - 0.0005;
    const linerPos: number[] = [];
    for (let s = 0; s < segs; s++) {
      const a0 = arc.aStart + (span * s) / segs;
      const a1 = arc.aStart + (span * (s + 1)) / segs;
      const x0 = pk.cx + Math.cos(a0) * linerR;
      const z0 = pk.cz + Math.sin(a0) * linerR;
      const x1 = pk.cx + Math.cos(a1) * linerR;
      const z1 = pk.cz + Math.sin(a1) * linerR;
      linerPos.push(
        x0, -0.002, z0,
        x1, -0.002, z1,
        x1, railH - 0.0021, z1,
        x0, -0.002, z0,
        x1, railH - 0.0021, z1,
        x0, railH - 0.0021, z0,
      );
    }
    const linerGeo = new THREE.BufferGeometry();
    linerGeo.setAttribute('position', new THREE.Float32BufferAttribute(linerPos, 3));
    linerGeo.computeVertexNormals();
    const linerMesh = new THREE.Mesh(linerGeo, pocketLeatherMat);
    linerMesh.userData = { pocketId: pi };
    group.add(linerMesh);
    pocketHitMeshes.push(linerMesh);

    // Deep pitch-black recessed pocket floor disk unobstructed at `y = -0.11`!
    const wellFloor = new THREE.Mesh(new THREE.CircleGeometry(pk.dropRadius * 0.91, 28), pocketMat);
    wellFloor.rotation.x = -Math.PI / 2;
    wellFloor.position.set(pk.cx, -0.11, pk.cz);
    wellFloor.userData = { pocketId: pi };
    group.add(wellFloor);
    pocketHitMeshes.push(wellFloor);

    // Flush capped brushed-brass pocket casting band (`y = railH - 0.0018 .. railH + 0.0008`, `maxY = 44.8 mm`!).
    const castGeo = buildFlushBrassCastingGeometry(
      pk.cx,
      pk.cz,
      rLiner,
      pk.dropRadius + 0.0115,
      arc.aStart,
      arc.aEnd,
      railH - 0.0018,
      railH + 0.0008,
      segs,
    );
    const castMesh = new THREE.Mesh(castGeo, brassMat);
    castMesh.castShadow = true;
    castMesh.receiveShadow = true;
    castMesh.userData = { pocketId: pi };
    group.add(castMesh);
    pocketHitMeshes.push(castMesh);
  }

  return { group, pocketHitMeshes, railHitMeshes, blockerHitMeshes };
}

/** Build closed leather cue tip + spherical crown matching live `tipRadiusM` / `tipCurvatureM` (`G6b`). */
function buildTipCrownGeometry(tipR: number, crownR: number, sideH = 0.003): THREE.BufferGeometry {
  const safeTipR = Math.max(0.004, Math.min(0.0085, tipR));
  const safeCrownR = Math.max(safeTipR * 1.02, crownR);
  const maxTheta = Math.asin(safeTipR / safeCrownR);
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(safeTipR, 0),
    new THREE.Vector2(safeTipR, sideH),
  ];
  for (let i = 1; i <= 12; i++) {
    const th = maxTheta * (1 - i / 12);
    const r = Math.sin(th) * safeCrownR;
    const h = sideH + (Math.cos(th) - Math.cos(maxTheta)) * safeCrownR;
    profile.push(new THREE.Vector2(r, h));
  }
  const geo = new THREE.LatheGeometry(profile, 24);
  geo.rotateX(-Math.PI / 2); // +Y height becomes -Z forward tip peak!
  return geo;
}

/**
 * American pool cue oriented with tip peak along `-Z` and butt extending along **`+Z`**:
 * - ALL cylinders use `rotateX(-Math.PI / 2)` so `radiusTop` sits at `-Z` (front) and tapers smoothly thicker rearward!
 * - Closed `LatheGeometry` leather tip matches physics `tip_radius` & `crown_curvature`,
 *   welded directly to the ferrule face at `z = 0.000` (`0.0 mm` gap!).
 */
function buildCueMesh(tipColor = 0x3b76a8): THREE.Group {
  const cue = new THREE.Group();
  const mapleTex = createMapleTexture();
  const walnutTex = createWalnutTexture();

  // Closed leather tip + spherical crown (default r_tip = 6.5 mm, r_crown = 10.5 mm).
  const tipGeo = buildTipCrownGeometry(0.0065, 0.0105, 0.003);
  const tipMat = new THREE.MeshStandardMaterial({ color: tipColor, roughness: 0.94 });
  const tip = new THREE.Mesh(tipGeo, tipMat);
  tip.name = 'cueTip';
  tip.castShadow = true;
  cue.add(tip);

  // Matte ivory phenolic ferrule welded flush at `z = 0.000 .. 0.025`.
  const ferruleGeo = new THREE.CylinderGeometry(0.0065, 0.00665, 0.025, 24);
  ferruleGeo.rotateX(-Math.PI / 2);
  const ferrule = new THREE.Mesh(
    ferruleGeo,
    new THREE.MeshStandardMaterial({ color: 0xede6d6, roughness: 0.42, metalness: 0.0 }),
  );
  ferrule.position.z = 0.0125;
  ferrule.castShadow = true;
  cue.add(ferrule);

  // Tapered maple shaft (`z = 0.025 .. 0.745`, 6.65 mm -> 10.5 mm).
  const shaftGeo = new THREE.CylinderGeometry(0.00665, 0.0105, 0.72, 24);
  shaftGeo.rotateX(-Math.PI / 2);
  const shaft = new THREE.Mesh(
    shaftGeo,
    new THREE.MeshStandardMaterial({ map: mapleTex, roughness: 0.34 }),
  );
  shaft.position.z = 0.025 + 0.36;
  shaft.castShadow = true;
  cue.add(shaft);

  // Joint collar (`z = 0.745 .. 0.767`).
  const collarGeo = new THREE.CylinderGeometry(0.0105, 0.0108, 0.022, 24);
  collarGeo.rotateX(-Math.PI / 2);
  const collar = new THREE.Mesh(
    collarGeo,
    new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.25 }),
  );
  collar.position.z = 0.745 + 0.011;
  collar.castShadow = true;
  cue.add(collar);

  // Walnut forearm (`z = 0.767 .. 1.047`).
  const buttMat = new THREE.MeshPhysicalMaterial({ map: walnutTex, roughness: 0.32, clearcoat: 0.35 });
  const buttForeGeo = new THREE.CylinderGeometry(0.0108, 0.0128, 0.28, 24);
  buttForeGeo.rotateX(-Math.PI / 2);
  const buttFore = new THREE.Mesh(buttForeGeo, buttMat);
  buttFore.position.z = 0.767 + 0.14;
  buttFore.castShadow = true;
  cue.add(buttFore);

  // Black Irish linen wrap (`z = 1.047 .. 1.347`).
  const wrapGeo = new THREE.CylinderGeometry(0.0128, 0.0144, 0.30, 24);
  wrapGeo.rotateX(-Math.PI / 2);
  const wrap = new THREE.Mesh(
    wrapGeo,
    new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.88 }),
  );
  wrap.position.z = 1.047 + 0.15;
  wrap.castShadow = true;
  cue.add(wrap);

  // Butt sleeve (`z = 1.347 .. 1.487`).
  const buttEndGeo = new THREE.CylinderGeometry(0.0144, 0.0155, 0.14, 24);
  buttEndGeo.rotateX(-Math.PI / 2);
  const buttEnd = new THREE.Mesh(buttEndGeo, buttMat);
  buttEnd.position.z = 1.347 + 0.07;
  buttEnd.castShadow = true;
  cue.add(buttEnd);

  return cue;
}

/** Build a stencil-masked ghost clone showing ONLY the portion of a flat cue buried inside wood rails (`C2`, A6). */
function buildCueGhostOverlay(source: THREE.Group): THREE.Group {
  const ghost = source.clone(true);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xe6d5b8,
    transparent: true,
    opacity: 0.34,
    depthTest: true,
    depthFunc: THREE.GreaterDepth,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.EqualStencilFunc,
    stencilZPass: THREE.KeepStencilOp,
  });
  ghost.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh) {
      m.material = mat;
      m.castShadow = false;
      m.renderOrder = 2;
    }
  });
  ghost.visible = false;
  return ghost;
}

/** Tapered outer cue radius at distance `zLocal` behind ferrule origin (`0 .. 1.487 m`). */
function cueRadiusAt(zLocal: number): number {
  if (zLocal <= 0.025) return 0.00665;
  if (zLocal <= 0.745) return 0.00665 + ((zLocal - 0.025) / 0.72) * (0.0105 - 0.00665);
  if (zLocal <= 0.767) return 0.0108;
  if (zLocal <= 1.047) return 0.0108 + ((zLocal - 0.767) / 0.28) * (0.0128 - 0.0108);
  if (zLocal <= 1.347) return 0.0128 + ((zLocal - 1.047) / 0.30) * (0.0144 - 0.0128);
  return 0.0144 + (Math.min(0.14, zLocal - 1.347) / 0.14) * (0.0155 - 0.0144);
}

/**
 * Exact cue-to-ball contact basis matching `crates/physics-core/src/cue_impact.rs:26-46` (`C3`):
 * elevation clamp `1.48 rad` (`84.8°`), radial offset clamp `rho^2 < 0.995`.
 */
function computeCueContactBasis(cue: CueShotConfig, R: number) {
  const phi = (cue.aimDeg * Math.PI) / 180;
  const maxElevRad = 1.48;
  const theta = Math.max(0, Math.min(maxElevRad, (cue.elevationDeg * Math.PI) / 180));
  const sinP = Math.sin(phi);
  const cosP = Math.cos(phi);
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);

  const dCue = new THREE.Vector3(cosT * cosP, cosT * sinP, -sinT);
  const rCue = new THREE.Vector3(sinP, -cosP, 0);
  const uCue = new THREE.Vector3().crossVectors(rCue, dCue).normalize();

  let a = cue.offsetA;
  let b = cue.offsetB;
  const rho2 = a * a + b * b;
  if (rho2 >= 0.995) {
    const s = Math.sqrt(0.995 / rho2);
    a *= s;
    b *= s;
  }
  const c = Math.sqrt(Math.max(1e-6, 1 - (a * a + b * b)));
  const contactOffset = new THREE.Vector3()
    .addScaledVector(rCue, a * R)
    .addScaledVector(uCue, b * R)
    .addScaledVector(dCue, -c * R);
  const contactNormal = contactOffset.clone().divideScalar(R);
  return { phi, theta, dCue, rCue, uCue, contactOffset, contactNormal };
}

/** Check if the true tapered cue intersects any solid rail/cushion surface (excluding pocket cutouts, `C2`). */
function cueIntersectsRail(
  tipPhys: THREE.Vector3,
  dCuePhys: THREE.Vector3,
  fp: TableFootprint,
): boolean {
  for (let s = 0.04; s <= 1.487; s += 0.025) {
    const px = tipPhys.x - dCuePhys.x * s;
    const py = tipPhys.y - dCuePhys.y * s;
    const pz = tipPhys.z - dCuePhys.z * s;
    const rCue = cueRadiusAt(s);
    if (pz - rCue >= fp.railH) continue;
    const insideOuter = Math.abs(px) <= fp.outerW && Math.abs(py) <= fp.outerH;
    const outsideBed = Math.abs(px) > fp.hx || Math.abs(py) > fp.hy;
    if (!insideOuter || !outsideBed) continue;
    // Skip pocket cutouts where no solid wood blocks the shaft.
    let overPocketHole = false;
    for (const pk of fp.pockets) {
      if (Math.hypot(px - pk.cx, -py - pk.cz) < pk.dropRadius - 0.002) {
        overPocketHole = true;
        break;
      }
    }
    if (!overPocketHole) return true;
  }
  return false;
}

export function BilliardsViewport({
  initialBalls,
  cueBallId,
  cue,
  equipmentOverrides,
  simResult,
  playTime,
  isPlaying,
  cameraPreset,
  hubHero = false,
  onUserOrbit,
  overlays,
  strokePullback,
  onPickBall,
  onPickWall,
  onPickPocket,
  onPickSpot,
  allowEdgeSpotPick = false,
  canPullCue = false,
  cueSpeedRange,
  onPullCueSpeed,
  onPullCueShoot,
  highlightBallId,
  highlightPocketId,
  highlightWall,
  targetSpot,
}: BilliardsViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onUserOrbitRef = useRef(onUserOrbit);
  onUserOrbitRef.current = onUserOrbit;
  const cueRef = useRef(cue);
  cueRef.current = cue;
  const pickCallbacksRef = useRef({
    onPickBall,
    onPickWall,
    onPickPocket,
    onPickSpot,
    allowEdgeSpotPick,
  });
  pickCallbacksRef.current = {
    onPickBall,
    onPickWall,
    onPickPocket,
    onPickSpot,
    allowEdgeSpotPick,
  };
  const pullConfigRef = useRef({
    canPullCue,
    cueSpeedRange: cueSpeedRange ?? { min: 0.4, max: 5.5 },
    onPullCueSpeed,
    onPullCueShoot,
  });
  pullConfigRef.current = {
    canPullCue,
    cueSpeedRange: cueSpeedRange ?? { min: 0.4, max: 5.5 },
    onPullCueSpeed,
    onPullCueShoot,
  };

  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    keyLight: THREE.DirectionalLight;
    ballsGroup: THREE.Group;
    ballMeshes: Map<number, THREE.Mesh>;
    contactShadows: Map<number, THREE.Mesh>;
    cueMesh: THREE.Group;
    cueGhost: THREE.Group;
    contactMarker: THREE.Group;
    spinGroup: THREE.Group;
    overlayGroup: THREE.Group;
    velArrow: THREE.Group;
    spinArrow: THREE.Group;
    obVelArrow: THREE.Group;
    obSpinArrow: THREE.Group;
    obSpinGroup: THREE.Group;
    targetBallRing: THREE.Mesh;
    crashTestTex: THREE.CanvasTexture;
    // Deterministic precomputed quaternion checkpoints per ball (`T11`).
    quatCheckpoints: Map<number, THREE.Quaternion[]>;
    pocketDropTimes: Map<number, { time: number; pocketId: number }>;
    logicallyPocketed: Set<number>;
    lastSimRef: SimResult | null;
    tableGeom: TableGeometry;
    tableGroup: THREE.Group;
    pocketHitMeshes: THREE.Mesh[];
    railHitMeshes: THREE.Mesh[];
    blockerHitMeshes: THREE.Mesh[];
    footprint: TableFootprint;
    followSuspended: boolean;
    lastDisplayCbPos: THREE.Vector3 | null;
    lastTipSig: string;
    lastCameraPreset: CameraPresetId | null;
    userDistScale: number;
    lastCueAnchorPhys: THREE.Vector3 | null;
    lastCueDirPhys: THREE.Vector3 | null;
    dragPullbackM: number;
    cueInteractive: boolean;
    applyCameraPreset: (() => void) | null;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      stencil: true, // required for rail-only cue x-ray stencil mask (`C2`, A6)!
      powerPreference: 'high-performance',
    });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth || 800, el.clientHeight || 500);
    renderer.shadowMap.enabled = true;
    // PCFShadowMap honors `light.shadow.radius` (PCFSoftShadowMap ignores it, F8!).
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = null;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = buildPoolHallEnvironment(pmrem);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.68;

    const camera = new THREE.PerspectiveCamera(42, (el.clientWidth || 800) / (el.clientHeight || 500), 0.01, 20);
    camera.position.set(0, 2.35, 1.55);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.minDistance = 0.14;
    controls.maxDistance = 6.5;
    controls.target.set(0, 0.02, 0);
    // Keep Contact/Follow active on wheel zoom instead of dropping to Free (C11).
    const onWheel = (e: WheelEvent) => {
      const cur = sceneRef.current;
      if (!cur) return;
      const factor = e.deltaY > 0 ? 1.1 : 0.909;
      cur.userDistScale = Math.min(2.8, Math.max(0.35, cur.userDistScale * factor));
    };
    renderer.domElement.addEventListener('wheel', onWheel, { passive: true });

    // Balanced overhead + gentle side fill lighting so cabinet apron & legs stay readable (`T13`, `P6`).
    scene.add(new THREE.AmbientLight(0xdce8f5, 0.46));
    scene.add(new THREE.HemisphereLight(0xf2f6fb, 0x45566a, 0.40));

    const key = new THREE.DirectionalLight(0xfff1dc, 1.88);
    key.position.set(0.10, 2.35, 0.25);
    key.target.position.set(0, 0, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.radius = 4.2; // softer table floor shadow edge (§5.7)
    scene.add(key, key.target);

    // Exact light-space shadow camera fit around full table + legs + elevated cues (`T9`!).
    const footprint = buildTableFootprint(DEFAULT_TABLE_GEOMETRY);
    const shadowBounds = new THREE.Box3(
      new THREE.Vector3(-footprint.outerW - 0.1, -0.82, -footprint.outerH - 0.1),
      new THREE.Vector3(footprint.outerW + 0.1, 0.35, footprint.outerH + 0.1),
    );
    fitDirectionalShadowCamera(key, shadowBounds, 0.32);

    // Reduced grazing rim intensity avoids white hotspot streaks on far-left walnut rail (`08/10/12`).
    const rim = new THREE.DirectionalLight(0xa4c8eb, 0.30);
    rim.position.set(-1.6, 1.0, -1.4);
    scene.add(rim);

    // Soft side fill grazing front walnut apron and legs so wood grain stays legible (`P6`).
    const apronFill = new THREE.DirectionalLight(0xdae6f2, 0.78);
    apronFill.position.set(0.6, 0.15, 2.5);
    scene.add(apronFill);

    const footApronFill = new THREE.DirectionalLight(0xcad9e8, 0.42);
    footApronFill.position.set(2.4, 0.1, -0.6);
    scene.add(footApronFill);

    // Transparent shadow catcher flush at pedestal leg bottom (`y = -0.813`, softer opacity §5.7).
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.ShadowMaterial({ color: 0x031120, opacity: 0.28 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.813;
    floor.receiveShadow = true;
    scene.add(floor);

    const builtTable = buildTableGroup(DEFAULT_TABLE_GEOMETRY);
    scene.add(builtTable.group);

    const ballsGroup = new THREE.Group();
    scene.add(ballsGroup);

    const cueMesh = buildCueMesh();
    cueMesh.renderOrder = 1;
    const cueGhost = buildCueGhostOverlay(cueMesh);
    scene.add(cueMesh, cueGhost);

    // Crisp 3D contact-point bullseye lying flush on the cue ball surface.
    const contactMarker = new THREE.Group();
    const cmRing = new THREE.Mesh(
      new THREE.RingGeometry(0.0038, 0.0062, 28),
      new THREE.MeshBasicMaterial({ color: 0x26e0cc, side: THREE.DoubleSide }),
    );
    const cmDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.0020, 20),
      new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }),
    );
    cmDot.position.z = 0.0003;
    cmRing.name = 'cmRing';
    contactMarker.add(cmRing, cmDot);
    contactMarker.visible = false;
    contactMarker.renderOrder = 11;
    scene.add(contactMarker);

    // Subtle curved spin-direction cuff wrapped around the orange spin-axis ARROW shaft.
    const spinGroup = new THREE.Group();
    const arcSpan = Math.PI * 1.45;
    const loopR = 0.020;
    const loopMat = new THREE.MeshBasicMaterial({
      color: 0xff9b42,
      transparent: true,
      opacity: 0.90,
      depthWrite: false,
    });
    const loopMesh = new THREE.Mesh(new THREE.TorusGeometry(loopR, 0.0018, 10, 28, arcSpan), loopMat);
    const headMesh = new THREE.Mesh(new THREE.ConeGeometry(0.0050, 0.011, 12), loopMat);
    headMesh.position.set(Math.cos(arcSpan) * loopR, Math.sin(arcSpan) * loopR, 0);
    headMesh.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(-Math.sin(arcSpan), Math.cos(arcSpan), 0).normalize(),
    );
    loopMesh.renderOrder = 12;
    headMesh.renderOrder = 12;
    spinGroup.add(loopMesh, headMesh);
    spinGroup.visible = false;
    scene.add(spinGroup);

    const overlayGroup = new THREE.Group();
    scene.add(overlayGroup);

    // Dynamic highlight ring that tracks the selected target ball smoothly (`T12`).
    const targetBallRing = new THREE.Mesh(
      new THREE.RingGeometry(
        DEFAULT_TABLE_GEOMETRY.ballRadius * 1.15,
        DEFAULT_TABLE_GEOMETRY.ballRadius * 1.48,
        32,
      ),
      new THREE.MeshBasicMaterial({
        color: 0xffd200,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      }),
    );
    targetBallRing.rotation.x = -Math.PI / 2;
    targetBallRing.renderOrder = 5;
    targetBallRing.visible = false;
    scene.add(targetBallRing);

    // Luminous emerald-aqua velocity arrows contrast clearly against teal rolling path (`O6`)!
    // Spin arrows carry a subtle translucent x-ray copy so downward/massé axles stay readable (`O6`).
    const velArrow = buildSolidArrow(0x00ffaa, 0.0040, 0.0130, 0.038);
    const spinArrow = buildSolidArrow(0xff7b12, 0.0034, 0.010, 0.030, true);
    const obVelArrow = buildSolidArrow(0x00ffaa, 0.0034, 0.0110, 0.034);
    const obSpinArrow = buildSolidArrow(0xff7b12, 0.0028, 0.0085, 0.026, true);
    const obSpinGroup = spinGroup.clone();
    velArrow.visible = false;
    spinArrow.visible = false;
    obVelArrow.visible = false;
    obSpinArrow.visible = false;
    obSpinGroup.visible = false;
    scene.add(velArrow, spinArrow, obVelArrow, obSpinArrow, obSpinGroup);

    const crashTestTex = createCrashTestDiscTexture();

    sceneRef.current = {
      renderer,
      scene,
      camera,
      controls,
      keyLight: key,
      ballsGroup,
      ballMeshes: new Map(),
      contactShadows: new Map(),
      cueMesh,
      cueGhost,
      contactMarker,
      spinGroup,
      overlayGroup,
      velArrow,
      spinArrow,
      obVelArrow,
      obSpinArrow,
      obSpinGroup,
      targetBallRing,
      crashTestTex,
      quatCheckpoints: new Map(),
      pocketDropTimes: new Map(),
      logicallyPocketed: new Set(),
      lastSimRef: null,
      tableGeom: DEFAULT_TABLE_GEOMETRY,
      tableGroup: builtTable.group,
      pocketHitMeshes: builtTable.pocketHitMeshes,
      railHitMeshes: builtTable.railHitMeshes,
      blockerHitMeshes: builtTable.blockerHitMeshes,
      footprint,
      followSuspended: false,
      lastDisplayCbPos: null,
      lastTipSig: '0.0065:0.0105',
      lastCameraPreset: null,
      userDistScale: 1.0,
      lastCueAnchorPhys: null,
      lastCueDirPhys: null,
      dragPullbackM: 0,
      cueInteractive: false,
      applyCameraPreset: null,
    };

    const ro = new ResizeObserver(() => {
      if (!el) return;
      const w = Math.max(100, el.clientWidth);
      const h = Math.max(100, el.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      sceneRef.current?.applyCameraPreset?.(); // refit active automatic preset on resize (`P4`)!
    });
    ro.observe(el);

    let rafId = 0;
    const renderLoop = () => {
      rafId = requestAnimationFrame(renderLoop);
      controls.update();
      renderer.render(scene, camera);
    };
    renderLoop();

    // Click-to-pick raycasting (C3/C9/C14d/C14e) + direct 3D cue-stick power pullback!
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const bedPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    let activePointerId: number | null = null;
    let downX = 0;
    let downY = 0;
    let dragged = false;
    let lastHoverTs = 0;
    let pullState: {
      pointerId: number;
      startX: number;
      startY: number;
      startSpeed: number;
      backX: number;
      backY: number;
      pullPx: number;
      lastSpeed: number;
    } | null = null;

    const toNdc = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      return rect;
    };

    const repositionCueFromPull = (cur: NonNullable<typeof sceneRef.current>) => {
      if (!cur.lastCueAnchorPhys || !cur.lastCueDirPhys) return;
      const tipOriginPhys = cur.lastCueAnchorPhys
        .clone()
        .addScaledVector(cur.lastCueDirPhys, -(0.012 + cur.dragPullbackM));
      cur.cueMesh.position.copy(physToThree(tipOriginPhys.x, tipOriginPhys.y, tipOriginPhys.z));
      const backPoint = tipOriginPhys.clone().addScaledVector(cur.lastCueDirPhys, -1.0);
      cur.cueMesh.lookAt(physToThree(backPoint.x, backPoint.y, backPoint.z));
      if (cur.cueGhost.visible) {
        cur.cueGhost.position.copy(cur.cueMesh.position);
        cur.cueGhost.quaternion.copy(cur.cueMesh.quaternion);
      }
    };

    const finishPull = (commitShoot: boolean) => {
      const ps = pullState;
      if (!ps) return;
      pullState = null;
      controls.enabled = true;
      const cur = sceneRef.current;
      if (cur) {
        cur.dragPullbackM = 0;
        repositionCueFromPull(cur);
        cur.followSuspended = false;
      }
      renderer.domElement.style.cursor = '';
      try {
        if (renderer.domElement.hasPointerCapture(ps.pointerId)) {
          renderer.domElement.releasePointerCapture(ps.pointerId);
        }
      } catch {
        // ignore synthetic capture release issues
      }
      if (commitShoot && ps.pullPx >= 18 && pullConfigRef.current.onPullCueShoot) {
        pullConfigRef.current.onPullCueShoot(ps.lastSpeed);
      } else if (Math.abs(ps.lastSpeed - ps.startSpeed) >= 0.01) {
        pullConfigRef.current.onPullCueSpeed?.(ps.startSpeed);
      }
    };

    const onEscapePull = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && pullState) {
        e.preventDefault();
        e.stopPropagation();
        finishPull(false);
      }
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const cur = sceneRef.current;
      if (!cur) return;

      // Direct 3D cue-stick pullback (capture phase intercepts before OrbitControls!).
      if (
        pullConfigRef.current.canPullCue &&
        cur.cueInteractive &&
        cur.cueMesh.visible &&
        cur.lastCueAnchorPhys &&
        cur.lastCueDirPhys
      ) {
        const rect = toNdc(e.clientX, e.clientY);
        raycaster.setFromCamera(pointerNdc, camera);
        const cueHits = raycaster.intersectObjects(cur.cueMesh.children, true);
        if (cueHits.length > 0) {
          const p0 = physToThree(cur.lastCueAnchorPhys.x, cur.lastCueAnchorPhys.y, cur.lastCueAnchorPhys.z).project(camera);
          const p1Phys = cur.lastCueAnchorPhys.clone().addScaledVector(cur.lastCueDirPhys, -0.35);
          const p1 = physToThree(p1Phys.x, p1Phys.y, p1Phys.z).project(camera);
          let bx = (p1.x - p0.x) * (rect.width / 2);
          let by = -(p1.y - p0.y) * (rect.height / 2);
          const blen = Math.hypot(bx, by);
          if (blen < 6) {
            bx = 0;
            by = 1;
          } else {
            bx /= blen;
            by /= blen;
          }
          pullState = {
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            startSpeed: cueRef.current.speedMps,
            backX: bx,
            backY: by,
            pullPx: 0,
            lastSpeed: cueRef.current.speedMps,
          };
          controls.enabled = false;
          cur.followSuspended = true;
          renderer.domElement.style.cursor = 'grabbing';
          try {
            renderer.domElement.setPointerCapture(e.pointerId);
          } catch {
            // ignore synthetic capture failures
          }
          e.stopPropagation();
          return;
        }
      }

      activePointerId = e.pointerId;
      downX = e.clientX;
      downY = e.clientY;
      dragged = false;
      cur.followSuspended = true;
    };

    const onMove = (e: PointerEvent) => {
      const cur = sceneRef.current;
      if (!cur) return;

      if (pullState && e.pointerId === pullState.pointerId) {
        const proj = (e.clientX - pullState.startX) * pullState.backX + (e.clientY - pullState.startY) * pullState.backY;
        const pullPx = Math.max(0, Math.min(220, proj));
        pullState.pullPx = pullPx;
        cur.dragPullbackM = (pullPx / 220) * 0.22;
        repositionCueFromPull(cur);
        const { min, max } = pullConfigRef.current.cueSpeedRange;
        const raw = min + (pullPx / 200) * (max - min);
        const nextSpeed = Number(Math.min(max, Math.max(min, raw)).toFixed(2));
        if (Math.abs(nextSpeed - pullState.lastSpeed) >= 0.01) {
          pullState.lastSpeed = nextSpeed;
          pullConfigRef.current.onPullCueSpeed?.(nextSpeed);
        }
        return;
      }

      if (activePointerId === e.pointerId && !dragged) {
        if (e.buttons !== 0 && Math.hypot(e.clientX - downX, e.clientY - downY) > 5) {
          dragged = true;
          onUserOrbitRef.current();
        }
        return;
      }

      if (e.buttons !== 0) {
        if (!cur.followSuspended) cur.followSuspended = true;
        return;
      }

      // Hover cursor affordance for cue pullback & clickable balls/rails/pockets/cloth (C14e).
      const now = performance.now();
      if (now - lastHoverTs < 45) return;
      lastHoverTs = now;
      const cbs = pickCallbacksRef.current;
      const hasPickers = Boolean(cbs.onPickBall || cbs.onPickWall || cbs.onPickPocket || cbs.onPickSpot);
      if (!pullConfigRef.current.canPullCue && !hasPickers) {
        if (renderer.domElement.style.cursor) renderer.domElement.style.cursor = '';
        return;
      }
      toNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(pointerNdc, camera);
      if (
        pullConfigRef.current.canPullCue &&
        cur.cueInteractive &&
        cur.cueMesh.visible &&
        raycaster.intersectObjects(cur.cueMesh.children, true).length > 0
      ) {
        renderer.domElement.style.cursor = 'grab';
        return;
      }
      if (!hasPickers) {
        renderer.domElement.style.cursor = '';
        return;
      }
      const ballSet = new Set<THREE.Object3D>();
      const targets: THREE.Object3D[] = [];
      for (const [id, m] of cur.ballMeshes.entries()) {
        if (m.visible && !cur.logicallyPocketed.has(id)) {
          ballSet.add(m);
          targets.push(m);
        }
      }
      targets.push(...cur.pocketHitMeshes, ...cur.railHitMeshes, ...cur.blockerHitMeshes);
      const hits = raycaster.intersectObjects(targets, false);
      let actionable = false;
      if (hits.length > 0) {
        const obj = hits[0].object;
        if (ballSet.has(obj) && cbs.onPickBall) actionable = true;
        else if (obj.userData.pocketId !== undefined && cbs.onPickPocket) actionable = true;
        else if (obj.userData.wallName !== undefined && cbs.onPickWall) actionable = true;
        else if (obj.userData.pickKind === 'bed' && cbs.onPickSpot) actionable = true;
      }
      renderer.domElement.style.cursor = actionable ? 'pointer' : '';
    };

    const onUp = (e: PointerEvent) => {
      if (pullState && e.pointerId === pullState.pointerId) {
        finishPull(e.button === 0);
        return;
      }
      // M3: always release local follow suspension on pointerup (including after orbit drags!).
      const cur = sceneRef.current;
      if (cur) cur.followSuspended = false;
      if (e.button !== 0 || activePointerId !== e.pointerId) return;
      const wasDragged = dragged;
      activePointerId = null;
      dragged = false;
      // C3: honor `dragged` flag even when orbit drag returns within 5 px of start!
      if (wasDragged || Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      const cbs = pickCallbacksRef.current;
      if (!cbs.onPickBall && !cbs.onPickWall && !cbs.onPickPocket && !cbs.onPickSpot) return;
      if (!cur) return;
      toNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(pointerNdc, camera);

      const geom = cur.tableGeom;
      const hx = geom.length / 2;
      const hy = geom.width / 2;
      const bedMargin = cbs.allowEdgeSpotPick ? 0 : geom.ballRadius;

      // M2: raycast ONE combined list (active balls, pocket meshes, cushions, and bed/slate/walnut blockers)
      // and act strictly on the nearest visible surface hit — never picking pockets through cloth/cushions!
      const ballByMesh = new Map<THREE.Object3D, number>();
      const targets: THREE.Object3D[] = [];
      for (const [id, m] of cur.ballMeshes.entries()) {
        if (m.visible && !cur.logicallyPocketed.has(id)) {
          ballByMesh.set(m, id);
          targets.push(m);
        }
      }
      targets.push(...cur.pocketHitMeshes, ...cur.railHitMeshes, ...cur.blockerHitMeshes);
      const hits = raycaster.intersectObjects(targets, false);
      if (hits.length > 0) {
        const hit = hits[0];
        const obj = hit.object;
        const bid = ballByMesh.get(obj);
        if (bid !== undefined) {
          if (cbs.onPickBall) cbs.onPickBall(bid);
          return;
        }
        const pid = obj.userData.pocketId as number | undefined;
        if (pid !== undefined) {
          if (cbs.onPickPocket) cbs.onPickPocket(pid);
          return;
        }
        const wall = obj.userData.wallName as 'head' | 'foot' | 'top' | 'bottom' | undefined;
        if (wall !== undefined) {
          if (cbs.onPickWall) cbs.onPickWall(wall);
          return;
        }
        if (obj.userData.pickKind === 'bed' && cbs.onPickSpot) {
          const px = hit.point.x;
          const py = -hit.point.z;
          if (Math.abs(px) <= hx - bedMargin && Math.abs(py) <= hy - bedMargin) {
            cbs.onPickSpot(px, py);
          }
          return;
        }
        // Hit wood/slate blocker — don't pierce through to a buried pocket well below.
        return;
      }

      // Fallback plane intersection if click landed slightly outside geometry meshes.
      const pt = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(bedPlane, pt)) return;
      const px = pt.x;
      const py = -pt.z;
      if (cbs.onPickSpot && Math.abs(px) <= hx - bedMargin && Math.abs(py) <= hy - bedMargin) {
        cbs.onPickSpot(px, py);
      }
    };

    const onCancel = (e: PointerEvent) => {
      if (pullState && e.pointerId === pullState.pointerId) {
        finishPull(false);
        return;
      }
      if (activePointerId === e.pointerId) {
        activePointerId = null;
        dragged = false;
      }
      if (sceneRef.current) sceneRef.current.followSuspended = false;
    };

    renderer.domElement.addEventListener('pointerdown', onDown, true);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerup', onUp);
    renderer.domElement.addEventListener('pointercancel', onCancel);
    renderer.domElement.addEventListener('lostpointercapture', onCancel);
    window.addEventListener('keydown', onEscapePull, true);

    // Full deduplicated GPU cleanup on unmount (`T6`!).
    return () => {
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('pointerdown', onDown, true);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('pointercancel', onCancel);
      renderer.domElement.removeEventListener('lostpointercapture', onCancel);
      window.removeEventListener('keydown', onEscapePull, true);
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      crashTestTex.dispose();
      disposeObjectTree(scene);
      key.shadow.map?.dispose();
      envRT.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === el) {
        el.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
    };
  }, []);

  // Sync table geometry (`G6a`), balls, deterministic quaternions, pocket drop (`P1`+§3), cue (`C1`+`C3`), shadows (`P2`), and vectors (`O6`).
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    // G6a: rebuild table group cleanly only when simulated table geometry (e.g. cushionNoseHeight) changes.
    const activeGeom = simResult?.table ?? DEFAULT_TABLE_GEOMETRY;
    if (
      Math.abs(activeGeom.cushionNoseHeight - ctx.tableGeom.cushionNoseHeight) > 1e-5 ||
      Math.abs(activeGeom.length - ctx.tableGeom.length) > 1e-5 ||
      Math.abs(activeGeom.width - ctx.tableGeom.width) > 1e-5
    ) {
      ctx.scene.remove(ctx.tableGroup);
      disposeObjectTree(ctx.tableGroup);
      const rebuilt = buildTableGroup(activeGeom);
      ctx.scene.add(rebuilt.group);
      ctx.tableGroup = rebuilt.group;
      ctx.pocketHitMeshes = rebuilt.pocketHitMeshes;
      ctx.railHitMeshes = rebuilt.railHitMeshes;
      ctx.blockerHitMeshes = rebuilt.blockerHitMeshes;
      ctx.tableGeom = activeGeom;
      ctx.footprint = buildTableFootprint(activeGeom);
      // Refit shadow frustum if table dimensions ever change (`LOW 7`).
      const sb = new THREE.Box3(
        new THREE.Vector3(-ctx.footprint.outerW - 0.1, -0.82, -ctx.footprint.outerH - 0.1),
        new THREE.Vector3(ctx.footprint.outerW + 0.1, 0.35, ctx.footprint.outerH + 0.1),
      );
      fitDirectionalShadowCamera(ctx.keyLight, sb, 0.32);
    }

    const geom = ctx.tableGeom;
    const fp = ctx.footprint;
    const R = geom.ballRadius;

    // 1) Sync ball meshes & contact shadows with complete disposal on removal (`T6`!).
    const activeIds = new Set(initialBalls.map((b) => b.id));
    for (const [id, mesh] of ctx.ballMeshes) {
      if (!activeIds.has(id)) {
        ctx.ballsGroup.remove(mesh);
        mesh.geometry.dispose();
        const mat = mesh.material as THREE.MeshPhysicalMaterial;
        mat.map?.dispose();
        mat.dispose();
        ctx.ballMeshes.delete(id);
        const sh = ctx.contactShadows.get(id);
        if (sh) {
          ctx.ballsGroup.remove(sh);
          sh.geometry.dispose();
          (sh.material as THREE.Material).dispose();
          ctx.contactShadows.delete(id);
        }
      }
    }
    for (const b of initialBalls) {
      if (!ctx.ballMeshes.has(b.id)) {
        const mat = new THREE.MeshPhysicalMaterial({
          map: createBallTexture(b.id),
          roughness: 0.08,
          metalness: 0.0,
          clearcoat: 1.0,
          clearcoatRoughness: 0.04,
        });
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(R, 40, 32), mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        ctx.ballsGroup.add(mesh);
        ctx.ballMeshes.set(b.id, mesh);

        // Lighter contact shadow avoids double-darkening on top of the PCF shadow map (§5.4).
        const sh = new THREE.Mesh(
          new THREE.CircleGeometry(R * 0.90, 24),
          new THREE.MeshBasicMaterial({
            color: 0x04080c,
            transparent: true,
            opacity: 0.22,
            depthWrite: false,
          }),
        );
        sh.rotation.x = -Math.PI / 2;
        sh.position.y = 0.0008;
        sh.renderOrder = 1;
        ctx.ballsGroup.add(sh);
        ctx.contactShadows.set(b.id, sh);
      }
    }

    // 2) Precompute deterministic quaternion checkpoints & pocket-drop metadata per `simResult` (`T11`, `P1`).
    if (ctx.lastSimRef !== simResult) {
      ctx.quatCheckpoints.clear();
      ctx.pocketDropTimes.clear();
      ctx.lastSimRef = simResult;
      if (simResult && simResult.frames.length > 0) {
        for (const ev of simResult.events) {
          if (ev.kind === 'pocket_drop' && !ctx.pocketDropTimes.has(ev.ballA)) {
            const idx = simResult.ballIds.indexOf(ev.ballA);
            const dropFrame = simResult.frames.find((r) => r[idx]?.pocketId !== null)?.[idx];
            ctx.pocketDropTimes.set(ev.ballA, {
              time: ev.time,
              pocketId: dropFrame?.pocketId ?? 0,
            });
          }
        }
        const dtFrame = simResult.sampleHz > 0 ? 1 / simResult.sampleHz : 1 / 120;
        const dq = new THREE.Quaternion();
        const axis = new THREE.Vector3();
        for (let bi = 0; bi < simResult.ballIds.length; bi++) {
          const bid = simResult.ballIds[bi];
          const quats: THREE.Quaternion[] = [new THREE.Quaternion()];
          let cur = quats[0].clone();
          for (let fi = 1; fi < simResult.frames.length; fi++) {
            const prev = simResult.frames[fi - 1][bi];
            const next = simResult.frames[fi][bi];
            if (prev && next && prev.pocketId === null && prev.regime !== 'off_table') {
              const wx = 0.5 * (prev.omega[0] + next.omega[0]);
              const wy = 0.5 * (prev.omega[2] + next.omega[2]);
              const wz = -0.5 * (prev.omega[1] + next.omega[1]);
              const wmag = Math.hypot(wx, wy, wz);
              if (wmag > 1e-4) {
                axis.set(wx / wmag, wy / wmag, wz / wmag);
                dq.setFromAxisAngle(axis, wmag * dtFrame);
                cur = dq.clone().multiply(cur).normalize();
              }
            }
            quats.push(cur.clone());
          }
          ctx.quatCheckpoints.set(bid, quats);
        }
      }
    }

    const getFrameInfo = (
      t: number,
    ): { frames: Map<number, BallFrame>; i0: number; i1: number; alpha: number } => {
      const frames = new Map<number, BallFrame>();
      if (!simResult || simResult.frames.length === 0) return { frames, i0: 0, i1: 0, alpha: 0 };
      const maxIdx = simResult.frames.length - 1;
      const fIdx =
        t >= simResult.totalTime - 1e-9
          ? maxIdx
          : Math.min(maxIdx, Math.max(0, t * simResult.sampleHz));
      const i0 = Math.floor(fIdx);
      const i1 = Math.min(maxIdx, i0 + 1);
      const alpha = fIdx - i0;
      const row0 = simResult.frames[i0];
      const row1 = simResult.frames[i1];
      for (let k = 0; k < row0.length; k++) {
        const a = row0[k];
        const b = row1[k];
        if (!a || !b) continue;
        frames.set(a.id, {
          id: a.id,
          pos: [
            a.pos[0] + (b.pos[0] - a.pos[0]) * alpha,
            a.pos[1] + (b.pos[1] - a.pos[1]) * alpha,
            a.pos[2] + (b.pos[2] - a.pos[2]) * alpha,
          ],
          vel: [
            a.vel[0] + (b.vel[0] - a.vel[0]) * alpha,
            a.vel[1] + (b.vel[1] - a.vel[1]) * alpha,
            a.vel[2] + (b.vel[2] - a.vel[2]) * alpha,
          ],
          omega: [
            a.omega[0] + (b.omega[0] - a.omega[0]) * alpha,
            a.omega[1] + (b.omega[1] - a.omega[1]) * alpha,
            a.omega[2] + (b.omega[2] - a.omega[2]) * alpha,
          ],
          regime: a.regime,
          pocketId: a.pocketId,
        });
      }
      return { frames, i0, i1, alpha };
    };

    const showSim = Boolean(simResult) && (isPlaying || playTime > 0.0005);
    const { frames: frameMap, i0, i1, alpha } = showSim
      ? getFrameInfo(playTime)
      : { frames: null, i0: 0, i1: 0, alpha: 0 };

    const updateContactShadow = (sh: THREE.Mesh, px: number, py: number, pz: number) => {
      const shMat = sh.material as THREE.MeshBasicMaterial;
      const lift = Math.max(0, pz - R);
      const onBed = isOverSupportedBed(px, py, fp, R * 0.15);
      const opacity = onBed ? Math.max(0, 0.22 * (1 - lift * 3.0)) : 0;
      sh.visible = opacity > 0.015;
      sh.position.set(px, 0.0008, -py);
      sh.scale.setScalar(Math.max(0.45, 1.0 - lift * 2.2));
      shMat.opacity = opacity;
    };

    ctx.logicallyPocketed.clear();
    const atTerminalFrame = Boolean(simResult) && playTime >= simResult!.totalTime - 1e-4;
    const qInterp = new THREE.Quaternion();
    for (const b of initialBalls) {
      const mesh = ctx.ballMeshes.get(b.id);
      const sh = ctx.contactShadows.get(b.id);
      if (!mesh || !sh) continue;

      if (frameMap && frameMap.has(b.id)) {
        const bf = frameMap.get(b.id)!;
        if (bf.regime === 'off_table') {
          ctx.logicallyPocketed.add(b.id);
          mesh.visible = false;
          sh.visible = false;
          continue;
        }
        if (bf.pocketId !== null) {
          ctx.logicallyPocketed.add(b.id);
          const dropMeta = ctx.pocketDropTimes.get(b.id);
          const dropT = dropMeta?.time ?? playTime;
          const elapsed = Math.max(0, playTime - dropT);

          // Deterministic orientation strictly from impact checkpoint (`P1`).
          const ck = ctx.quatCheckpoints.get(b.id);
          if (ck && simResult) {
            const dropIdx = Math.min(ck.length - 1, Math.max(0, Math.round(dropT * simResult.sampleHz)));
            mesh.quaternion.copy(ck[dropIdx]);
          }

          if (elapsed > 0.18 || atTerminalFrame) {
            mesh.visible = false;
            sh.visible = false;
          } else {
            // Re-center `(x, z)` cleanly inside the open pocket well wall (`<= 0.90*dropR - R`) during drop (§3)!
            const p = elapsed / 0.18;
            const pk = fp.pockets.find((q) => q.id === bf.pocketId);
            let dx = bf.pos[0];
            let dy = bf.pos[1];
            if (pk) {
              const targetX = pk.cx;
              const targetY = -pk.cz;
              const offX = dx - targetX;
              const offY = dy - targetY;
              const offDist = Math.hypot(offX, offY);
              const maxAllowed = Math.max(0.002, pk.dropRadius * 0.90 - R);
              if (offDist > maxAllowed) {
                const goalX = targetX + (offX / offDist) * maxAllowed;
                const goalY = targetY + (offY / offDist) * maxAllowed;
                const pull = Math.min(1, p * 3.0); // complete inward pull before ball drops below slate (`LOW 4`)!
                dx += (goalX - dx) * pull;
                dy += (goalY - dy) * pull;
              }
            }
            mesh.visible = true;
            sh.visible = false;
            physToThree(dx, dy, bf.pos[2] - p * p * 0.115, mesh.position);
          }
          continue;
        }

        mesh.visible = true;
        physToThree(bf.pos[0], bf.pos[1], bf.pos[2], mesh.position);
        updateContactShadow(sh, bf.pos[0], bf.pos[1], bf.pos[2]);

        const ck = ctx.quatCheckpoints.get(b.id);
        if (ck && ck[i0] && ck[i1]) {
          qInterp.copy(ck[i0]).slerp(ck[i1], alpha);
          mesh.quaternion.copy(qInterp);
        }
      } else {
        const bz = b.z ?? R;
        mesh.visible = true;
        physToThree(b.x, b.y, bz, mesh.position);
        updateContactShadow(sh, b.x, b.y, bz);
        mesh.quaternion.identity();
      }
    }

    // Track displayed CB position so Follow-cam pause/switch reads the live displayed frame (`P4`).
    const cbFrameNow = frameMap?.get(cueBallId);
    const cbInit = initialBalls.find((b) => b.id === cueBallId);
    if (cbFrameNow && cbFrameNow.pocketId === null && cbFrameNow.regime !== 'off_table') {
      ctx.lastDisplayCbPos = new THREE.Vector3(cbFrameNow.pos[0], cbFrameNow.pos[1], cbFrameNow.pos[2]);
    } else if (cbInit) {
      ctx.lastDisplayCbPos = new THREE.Vector3(cbInit.x, cbInit.y, cbInit.z ?? R);
    } else {
      ctx.lastDisplayCbPos = null;
    }

    // 3) Cue stick placement: exact crown-sphere center compensation (`C1`, A1),
    //    live contact basis pre-shot (`C3`, avoids stale authOffset!), clamped follow-through,
    //    and stencil-masked rail-only ghost (`C2`, A6)!
    const inFollowThrough = showSim && playTime <= 0.11;
    const showCue = Boolean(cbInit) && (!showSim || inFollowThrough);
    ctx.cueMesh.visible = showCue;
    ctx.cueGhost.visible = false;
    ctx.contactMarker.visible = Boolean(cbInit) && !showSim;

    if (showCue && cbInit) {
      const effCue = hubHero ? { ...cue, elevationDeg: Math.max(3.2, cue.elevationDeg) } : cue;
      const basis = computeCueContactBasis(effCue, R);
      const { dCue } = basis;

      // Use authoritative solver offsets strictly during active playback; pre-shot uses live cue basis!
      const useAuth = showSim && !hubHero && Boolean(simResult);
      const contactPhys = useAuth
        ? new THREE.Vector3(...simResult!.impact.contactOffset)
        : basis.contactOffset;
      const contactNormal = useAuth
        ? new THREE.Vector3(...simResult!.impact.contactNormal).normalize()
        : basis.contactNormal;

      // True crown-sphere center alignment (`C1`, `G6b`): uses live `tipRadiusM` & `tipCurvatureM`!
      const tipR = Math.max(0.004, Math.min(0.0085, equipmentOverrides?.tipRadiusM ?? 0.0065));
      const crownR = Math.max(tipR * 1.02, equipmentOverrides?.tipCurvatureM ?? 0.0105);
      const sideH = 0.003;
      const tipSig = `${tipR.toFixed(5)}:${crownR.toFixed(5)}`;
      if (ctx.lastTipSig !== tipSig) {
        ctx.lastTipSig = tipSig;
        const newTipGeo = buildTipCrownGeometry(tipR, crownR, sideH);
        const mainTip = ctx.cueMesh.getObjectByName('cueTip') as THREE.Mesh | undefined;
        const ghostTip = ctx.cueGhost.getObjectByName('cueTip') as THREE.Mesh | undefined;
        if (mainTip) {
          mainTip.geometry.dispose();
          mainTip.geometry = newTipGeo;
        }
        if (ghostTip) {
          ghostTip.geometry = newTipGeo; // shared geometry owned by mainTip; disposed on replace/unmount
        }
      }
      const maxTheta = Math.asin(tipR / crownR);
      const cosMax = Math.cos(maxTheta);
      const zSphereFromOrigin = cosMax * crownR - sideH;
      const cosAlpha = Math.max(1e-4, Math.min(1, -dCue.dot(contactNormal)));
      const alphaRad = Math.acos(cosAlpha);

      const cbCenter = new THREE.Vector3(cbInit.x, cbInit.y, cbInit.z ?? R);
      const contactWorld = cbCenter.clone().add(contactPhys);

      // Compute ferrule origin with 0.000 mm overlap at 0 pullback (clamped to tip rim if α > 38.2°!).
      let cueAnchorOrigin: THREE.Vector3;
      if (alphaRad <= maxTheta) {
        const crownCenter = contactWorld.clone().addScaledVector(contactNormal, crownR);
        cueAnchorOrigin = crownCenter.addScaledVector(dCue, zSphereFromOrigin);
      } else {
        // Off-center past 38.2°: touch the leather rim at the contact point without burying the shaft.
        const tang = contactNormal.clone().addScaledVector(dCue, cosAlpha);
        if (tang.lengthSq() > 1e-8) tang.normalize();
        cueAnchorOrigin = contactWorld.clone().addScaledVector(tang, tipR).addScaledVector(dCue, -sideH);
      }

      // Save anchor/direction for smooth 60 fps cue-stick power pullback drags.
      ctx.lastCueAnchorPhys = cueAnchorOrigin.clone();
      ctx.lastCueDirPhys = dCue.clone();
      ctx.cueInteractive = !showSim && !inFollowThrough && !hubHero;

      // Clamp follow-through against moving cue-ball advance so slow shots never bury the ferrule inside the ball!
      let shiftAlongBack = 0.012 + strokePullback + ctx.dragPullbackM;
      if (inFollowThrough) {
        const rawAdvance = (playTime / 0.11) * 0.055;
        const cbNow = cbFrameNow
          ? new THREE.Vector3(cbFrameNow.pos[0], cbFrameNow.pos[1], cbFrameNow.pos[2])
          : cbCenter;
        const ballAdvance = Math.max(0, cbNow.clone().sub(cbCenter).dot(dCue));
        shiftAlongBack = -Math.min(rawAdvance, ballAdvance);
      }
      const tipOriginPhys = cueAnchorOrigin.addScaledVector(dCue, -shiftAlongBack);
      ctx.cueMesh.position.copy(physToThree(tipOriginPhys.x, tipOriginPhys.y, tipOriginPhys.z));
      const backPoint = tipOriginPhys.clone().addScaledVector(dCue, -1.0);
      ctx.cueMesh.lookAt(physToThree(backPoint.x, backPoint.y, backPoint.z));

      // Tip chalk color: authoritative `chalkMuStatic` when provided (handles dead-center hits too, `G6b`/`C3`!).
      const tipObj = ctx.cueMesh.getObjectByName('cueTip') as THREE.Mesh | undefined;
      if (tipObj && tipObj.material instanceof THREE.MeshStandardMaterial) {
        let lowChalk = false;
        if (equipmentOverrides?.chalkMuStatic !== undefined) {
          lowChalk = equipmentOverrides.chalkMuStatic < 0.35;
        } else if (simResult && simResult.impact.miscueRatio > 0.05 && simResult.impact.strikeNormalAngleDeg > 2) {
          const tanA = Math.tan((simResult.impact.strikeNormalAngleDeg * Math.PI) / 180);
          lowChalk = tanA / simResult.impact.miscueRatio < 0.35;
        }
        tipObj.material.color.setHex(lowChalk ? 0x6b4f3a : 0x3b76a8);
      }

      // Stencil-masked ghost clone activates strictly when tapered cue intersects a solid rail (`C2`, A6).
      if (!hubHero && cueIntersectsRail(tipOriginPhys, dCue, fp)) {
        ctx.cueGhost.visible = true;
        ctx.cueGhost.position.copy(ctx.cueMesh.position);
        ctx.cueGhost.quaternion.copy(ctx.cueMesh.quaternion);
      }

      if (!showSim) {
        const surfacePhys = cbCenter.clone().add(contactPhys.clone().multiplyScalar(1.018));
        ctx.contactMarker.position.copy(physToThree(surfacePhys.x, surfacePhys.y, surfacePhys.z));
        ctx.contactMarker.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 0, 1),
          physToThree(contactNormal.x, contactNormal.y, contactNormal.z).normalize(),
        );
        const ringObj = ctx.contactMarker.getObjectByName('cmRing') as THREE.Mesh | undefined;
        if (ringObj && ringObj.material instanceof THREE.MeshBasicMaterial) {
          ringObj.material.color.setHex(simResult?.impact.miscued ? 0xe1251b : 0x00e5cc);
        }
      }
    }

    // 4) Dynamic target-ball ring follows simulated frame during playback (`T12`).
    if (highlightBallId !== null && highlightBallId !== undefined) {
      const tf = frameMap?.get(highlightBallId);
      const hb = initialBalls.find((b) => b.id === highlightBallId);
      if (tf && tf.pocketId === null && tf.regime !== 'off_table') {
        ctx.targetBallRing.visible = true;
        ctx.targetBallRing.position.copy(physToThree(tf.pos[0], tf.pos[1], 0.0042));
      } else if (!frameMap && hb) {
        ctx.targetBallRing.visible = true;
        ctx.targetBallRing.position.copy(physToThree(hb.x, hb.y, 0.0042));
      } else {
        ctx.targetBallRing.visible = false;
      }
    } else {
      ctx.targetBallRing.visible = false;
    }

    // 5) Crisp 3D velocity & spin vectors anchored cleanly off ball surface (`O6`).
    const placeBallVectors = (
      bf: BallFrame | undefined,
      vArr: THREE.Group,
      sArr: THREE.Group,
      sCuff: THREE.Group,
      maxVLen: number,
      maxWLen: number,
    ) => {
      if (overlays.showVectors && bf && bf.pocketId === null && bf.regime !== 'off_table') {
        const origin = physToThree(bf.pos[0], bf.pos[1], bf.pos[2]);
        const vThree = physToThree(bf.vel[0], bf.vel[1], bf.vel[2]);
        const vMag = vThree.length();
        if (vMag > 0.05) {
          const vDir = vThree.clone().normalize();
          const vStart = origin.clone().addScaledVector(vDir, R + 0.004);
          vArr.visible = true;
          updateSolidArrow(vArr, vStart, vDir, Math.min(maxVLen, 0.095 + vMag * 0.11));
        } else {
          vArr.visible = false;
        }
        const wThree = physToThree(bf.omega[0], bf.omega[1], bf.omega[2]);
        const wMag = wThree.length();
        if (wMag > 1.0) {
          const wDir = wThree.clone().normalize();
          const arrowLen = Math.min(maxWLen, 0.105 + wMag * 0.0024);
          sArr.visible = true;
          updateSolidArrow(sArr, origin, wDir, arrowLen);
          sCuff.visible = true;
          sCuff.position.copy(origin).addScaledVector(wDir, arrowLen * 0.58);
          sCuff.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), wDir);
        } else {
          sArr.visible = false;
          sCuff.visible = false;
        }
      } else {
        vArr.visible = false;
        sArr.visible = false;
        sCuff.visible = false;
      }
    };

    placeBallVectors(frameMap?.get(cueBallId), ctx.velArrow, ctx.spinArrow, ctx.spinGroup, 0.56, 0.21);
    const targetFrame =
      highlightBallId !== null && highlightBallId !== undefined ? frameMap?.get(highlightBallId) : undefined;
    placeBallVectors(targetFrame, ctx.obVelArrow, ctx.obSpinArrow, ctx.obSpinGroup, 0.50, 0.19);

    // 6) Smooth Follow-cam tracking during active playback (`P4`, respects local `followSuspended` & wheel zoom!).
    if (cameraPreset === 'behind-cue-follow' && showSim && !ctx.followSuspended) {
      const cbf = frameMap?.get(cueBallId);
      if (cbf && cbf.pocketId === null && cbf.regime !== 'off_table') {
        const s = ctx.userDistScale;
        const phi = (cue.aimDeg * Math.PI) / 180;
        const fx = Math.cos(phi);
        const fy = Math.sin(phi);
        const target = physToThree(cbf.pos[0] + fx * 0.45, cbf.pos[1] + fy * 0.45, 0.02);
        const desiredPos = physToThree(cbf.pos[0] - fx * 0.85 * s, cbf.pos[1] - fy * 0.85 * s, 0.42 * s);
        ctx.camera.position.lerp(desiredPos, 0.14);
        ctx.controls.target.lerp(target, 0.18);
      }
    }
  }, [initialBalls, cueBallId, cue, equipmentOverrides, simResult, playTime, isPlaying, overlays.showVectors, strokePullback, highlightBallId, hubHero, cameraPreset]);

  // Rebuild sharp layered 3D overlays (exact event splitting, smooth capped tubes, unified footprint!).
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const fp = ctx.footprint;
    const geom = ctx.tableGeom;
    const R = geom.ballRadius;
    const skipTex = new Set<THREE.Texture>([ctx.crashTestTex]);

    // Proper scene-graph detachment (`T14`) + full disposal WITHOUT dropping viewport-owned `crashTestTex` (`P5`)!
    while (ctx.overlayGroup.children.length > 0) {
      const child = ctx.overlayGroup.children[ctx.overlayGroup.children.length - 1];
      ctx.overlayGroup.remove(child);
      disposeObjectTree(child, skipTex);
    }

    // Layer 1: Exact-event-split, rotation-minimizing smooth capped trajectory tubes (`O1–O3`!).
    if (overlays.showPath && simResult && simResult.frames.length > 1) {
      // Group collision events by exact frame bucket AND store exact event world point `ev.pos`!
      const eventSplits = new Map<number, Map<number, THREE.Vector3>>();
      for (const ev of simResult.events) {
        if (ev.kind === 'ball_cushion' || ev.kind === 'ball_ball' || ev.kind === 'ball_slate') {
          // M1: split at FIRST sample strictly after the event (`Math.ceil`), preventing backward hairpin triangles!
          const fi = Math.max(1, Math.min(simResult.frames.length - 1, Math.ceil(ev.time * simResult.sampleHz - 1e-9)));
          const evPt = physToThree(ev.pos[0], ev.pos[1], ev.pos[2]);
          for (const bid of [ev.ballA, ev.ballB]) {
            if (bid === null) continue;
            if (!eventSplits.has(bid)) eventSplits.set(bid, new Map());
            // For ball_ball, use ball frame interpolated near event rather than midpoint between centers!
            if (ev.kind === 'ball_ball') {
              const bi = simResult.ballIds.indexOf(bid);
              const fIdx = Math.min(simResult.frames.length - 1, Math.max(0, ev.time * simResult.sampleHz));
              const k0 = Math.floor(fIdx);
              const f0 = simResult.frames[k0]?.[bi];
              if (f0) {
                const dt = Math.max(0, ev.time - k0 / simResult.sampleHz);
                eventSplits.get(bid)!.set(
                  fi,
                  physToThree(
                    f0.pos[0] + f0.vel[0] * dt,
                    f0.pos[1] + f0.vel[1] * dt,
                    Math.max(R, f0.pos[2] + f0.vel[2] * dt),
                  ),
                );
                continue;
              }
            }
            eventSplits.get(bid)!.set(fi, evPt);
          }
        }
      }

      for (let bi = 0; bi < simResult.ballIds.length; bi++) {
        const bid = simResult.ballIds[bi];
        const isCB = bid === cueBallId;
        const splits = eventSplits.get(bid);
        const tubeR = isCB ? 0.0029 : 0.0023;
        const baseY = isCB ? 0.0044 : 0.0032;

        let runPoints: THREE.Vector3[] = [];
        let runRegime: MotionRegime = simResult.frames[0][bi]?.regime ?? 'stationary';
        let segmentIdx = 0;

        const flush = (segIdx: number) => {
          // Filter near-duplicate points (`0.4 mm`), preserving exact start/end (`O1`).
          const dedup: THREE.Vector3[] = [];
          for (let i = 0; i < runPoints.length; i++) {
            const p = runPoints[i];
            const isEnd = i === runPoints.length - 1;
            if (dedup.length === 0 || (isEnd && p.distanceToSquared(dedup[dedup.length - 1]) > 1e-8) || p.distanceToSquared(dedup[dedup.length - 1]) > 1.6e-7) {
              dedup.push(p);
            }
          }
          // Skip degenerate zero-length stationary runs (`O3`)!
          let totalLen = 0;
          for (let k = 1; k < dedup.length; k++) totalLen += dedup[k].distanceTo(dedup[k - 1]);
          if (dedup.length < 2 || totalLen < 1e-3) return;

          // Continuous height (`F16` / `T5`) with gentle constant stack offset across passes (`O2`).
          const layerLift = baseY + Math.min(segIdx, 4) * 0.0005;
          const pts = dedup.map((p) => {
            const airborneLift = Math.max(0, p.y - R);
            return new THREE.Vector3(p.x, layerLift + airborneLift, p.z);
          });
          // Uniform radius & rotation-minimizing parallel-transported frame with closed caps (`O1`)!
          const geo = buildParallelTransportTube(pts, tubeR, 10);
          const mat = new THREE.MeshBasicMaterial({
            color: isCB ? REGIME_COLORS[runRegime] : 0xe8b923,
            transparent: segIdx > 0,
            opacity: isCB ? (segIdx === 0 ? 1.0 : 0.88) : 0.94,
            depthWrite: false,
          });
          const m = new THREE.Mesh(geo, mat);
          m.renderOrder = 4 + Math.min(segIdx, 4);
          ctx.overlayGroup.add(m);
        };

        for (let fi = 0; fi < simResult.frames.length; fi++) {
          const bf = simResult.frames[fi][bi];
          if (!bf || bf.pocketId !== null || bf.regime === 'off_table') break;
          const pt = physToThree(bf.pos[0], bf.pos[1], bf.pos[2]);
          const regimeBreak = bf.regime !== runRegime && runPoints.length > 0;
          const eventPt = splits?.get(fi);
          if (regimeBreak || (eventPt && runPoints.length > 0)) {
            const splitVertex = eventPt ?? pt;
            runPoints.push(splitVertex);
            flush(segmentIdx);
            segmentIdx += 1;
            runPoints = [splitVertex.clone()];
            if (eventPt && pt.distanceToSquared(splitVertex) > 1e-7) {
              runPoints.push(pt);
            }
            runRegime = bf.regime;
          } else {
            runPoints.push(pt);
          }
        }
        flush(segmentIdx);

        // Crash-test target disc cleanly above all flat path tubes at cue ball's first slide -> roll transition (`T7`).
        if (isCB) {
          for (let fi = 1; fi < simResult.frames.length; fi++) {
            const prev = simResult.frames[fi - 1][bi];
            const curr = simResult.frames[fi][bi];
            if (!prev || !curr || curr.pocketId !== null) break;
            if (prev.regime === 'sliding' && curr.regime === 'rolling') {
              const disc = new THREE.Mesh(
                new THREE.CircleGeometry(R * 0.62, 28),
                new THREE.MeshBasicMaterial({
                  map: ctx.crashTestTex,
                  transparent: true,
                  depthWrite: false,
                }),
              );
              disc.rotation.x = -Math.PI / 2;
              disc.position.copy(physToThree(curr.pos[0], curr.pos[1], 0.0110));
              disc.renderOrder = 10;
              ctx.overlayGroup.add(disc);
              break;
            }
          }
        }
      }
    }

    // Pocket highlight ring strictly above flush brass lip (`maxY = railH + 0.0008`, ring at `+0.0045` — `G5`!).
    if (highlightPocketId !== null && highlightPocketId !== undefined) {
      const pk = fp.pockets.find((p) => p.id === highlightPocketId);
      if (pk) {
        const pRing = new THREE.Mesh(
          new THREE.RingGeometry(pk.dropRadius * 0.90, pk.dropRadius * 1.18, 36),
          new THREE.MeshBasicMaterial({
            color: 0x00f5d4,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.95,
            depthWrite: false,
          }),
        );
        pRing.rotation.x = -Math.PI / 2;
        pRing.position.set(pk.cx, fp.railH + 0.0045, pk.cz);
        pRing.renderOrder = 10;
        ctx.overlayGroup.add(pRing);
      }
    }

    // Wall highlight strictly along actual straight cushion segments (NEVER spanning pocket openings, `T8`!).
    if (highlightWall) {
      const names =
        highlightWall === 'top'
          ? ['far-left', 'far-right']
          : highlightWall === 'bottom'
            ? ['near-left', 'near-right']
            : highlightWall === 'foot'
              ? ['foot']
              : ['head'];
      for (const rail of fp.rails) {
        if (!names.includes(rail.name)) continue;
        const inset = 0.005;
        const p1 = new THREE.Vector3(
          rail.noseStart.x + rail.inwardX * inset,
          fp.noseH + 0.006,
          rail.noseStart.z + rail.inwardZ * inset,
        );
        const p2 = new THREE.Vector3(
          rail.noseEnd.x + rail.inwardX * inset,
          fp.noseH + 0.006,
          rail.noseEnd.z + rail.inwardZ * inset,
        );
        const wGeo = new THREE.TubeGeometry(new THREE.LineCurve3(p1, p2), 2, 0.005, 8, false);
        const wMesh = new THREE.Mesh(wGeo, new THREE.MeshBasicMaterial({ color: 0xffd200 }));
        wMesh.renderOrder = 10;
        ctx.overlayGroup.add(wMesh);
      }
    }

    if (targetSpot) {
      const tRing = new THREE.Mesh(
        new THREE.RingGeometry(R * 0.85, R * 1.25, 32),
        new THREE.MeshBasicMaterial({
          color: 0x00f5d4,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.92,
          depthWrite: false,
        }),
      );
      tRing.rotation.x = -Math.PI / 2;
      tRing.position.copy(physToThree(targetSpot.x, targetSpot.y, 0.0044));
      tRing.renderOrder = 5;
      ctx.overlayGroup.add(tRing);
    }

    // Shared first-contact search for ghost-ball AND tangent fallback (`O4`).
    const cbInit = initialBalls.find((b) => b.id === cueBallId);
    const phi = (cue.aimDeg * Math.PI) / 180;
    const dirX = Math.cos(phi);
    const dirY = Math.sin(phi);
    let ghostBestT = cbInit ? clipRayToPlayBed(cbInit.x, cbInit.y, dirX, dirY, geom, 2.8) : 0;
    let ghostHitBall: TablePresetBall | null = null;
    const minD = 2 * R;
    if (cbInit) {
      for (const b of initialBalls) {
        if (b.id === cueBallId) continue;
        const ocX = b.x - cbInit.x;
        const ocY = b.y - cbInit.y;
        const proj = ocX * dirX + ocY * dirY;
        if (proj < -1e-6) continue;
        const perpSq = ocX * ocX + ocY * ocY - proj * proj;
        if (perpSq <= minD * minD) {
          const tHit = Math.max(0, proj - Math.sqrt(Math.max(0, minD * minD - perpSq)));
          if (tHit >= 0 && tHit < ghostBestT) {
            ghostBestT = tHit;
            ghostHitBall = b;
          }
        }
      }
    }

    // Layer 2: Dashed ghost-ball baseline rays drawn ABOVE solid path tubes (`A4`: kills stippling in `04-06`!).
    if (overlays.showGeometry && cbInit) {
      const endX = cbInit.x + dirX * ghostBestT;
      const endY = cbInit.y + dirY * ghostBestT;
      const aimGeo = new THREE.BufferGeometry().setFromPoints([
        physToThree(cbInit.x, cbInit.y, 0.0085),
        physToThree(endX, endY, 0.0085),
      ]);
      const aimLine = new THREE.Line(
        aimGeo,
        new THREE.LineDashedMaterial({
          color: 0xeef2f7,
          dashSize: 0.032,
          gapSize: 0.022,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
        }),
      );
      aimLine.computeLineDistances();
      aimLine.renderOrder = 8;
      ctx.overlayGroup.add(aimLine);

      if (ghostHitBall) {
        const ghostRing = new THREE.Mesh(
          new THREE.RingGeometry(R * 0.88, R * 1.0, 32),
          new THREE.MeshBasicMaterial({
            color: 0xffd200,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.88,
            depthWrite: false,
          }),
        );
        ghostRing.rotation.x = -Math.PI / 2;
        ghostRing.position.copy(physToThree(endX, endY, 0.0036));
        ghostRing.renderOrder = 3;
        ctx.overlayGroup.add(ghostRing);

        // Compact target disc avoids swallowing the 90° bracket on shallow cuts (`§5.3`).
        const ghostDisc = new THREE.Mesh(
          new THREE.CircleGeometry(R * 0.44, 28),
          new THREE.MeshBasicMaterial({
            map: ctx.crashTestTex,
            transparent: true,
            depthWrite: false,
          }),
        );
        ghostDisc.rotation.x = -Math.PI / 2;
        ghostDisc.position.copy(physToThree(endX, endY, 0.0102));
        ghostDisc.renderOrder = 9;
        ctx.overlayGroup.add(ghostDisc);

        const ghostSphere = new THREE.Mesh(
          new THREE.SphereGeometry(R, 24, 18),
          new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 0.14,
            depthWrite: false,
          }),
        );
        ghostSphere.position.copy(physToThree(endX, endY, R));
        ghostSphere.renderOrder = 3;
        ctx.overlayGroup.add(ghostSphere);

        // Ideal center-to-center OB exit ray clipped strictly to the supported bed and lifted above solid OB tube (`A4`).
        const nx = (ghostHitBall.x - endX) / minD;
        const ny = (ghostHitBall.y - endY) / minD;
        const obT = clipRayToPlayBed(ghostHitBall.x, ghostHitBall.y, nx, ny, geom, 2.5);
        const obGeo = new THREE.BufferGeometry().setFromPoints([
          physToThree(ghostHitBall.x, ghostHitBall.y, 0.0085),
          physToThree(ghostHitBall.x + nx * obT, ghostHitBall.y + ny * obT, 0.0085),
        ]);
        const obLine = new THREE.Line(
          obGeo,
          new THREE.LineDashedMaterial({
            color: 0xbfdbfe,
            dashSize: 0.030,
            gapSize: 0.022,
            transparent: true,
            opacity: 0.78,
            depthWrite: false,
          }),
        );
        obLine.computeLineDistances();
        obLine.renderOrder = 8;
        ctx.overlayGroup.add(obLine);
      }
    }

    // Independent 90° Tangent Line anchored on the cue-ball center at impact (`O5`, A3!):
    // Estimate `cbEst = cb0.pos + cb0.vel * dt` from the pre-impact frame so it never straddles
    // the collision velocity discontinuity, then reconstruct `n̂ = normalize(evMid - cbEst)`.
    if (overlays.showTangent && cbInit) {
      let impactCb: { x: number; y: number } | null = null;
      let impactOb: { x: number; y: number } | null = null;

      const bbEvent = simResult?.events.find(
        (e) => e.kind === 'ball_ball' && (e.ballA === cueBallId || e.ballB === cueBallId),
      );
      if (bbEvent && simResult && simResult.frames.length > 0) {
        const i0 = Math.min(simResult.frames.length - 1, Math.max(0, Math.floor(bbEvent.time * simResult.sampleHz)));
        const cbIdx = simResult.ballIds.indexOf(cueBallId);
        const cb0 = simResult.frames[i0]?.[cbIdx];
        if (cb0) {
          const dt = Math.max(0, bbEvent.time - i0 / simResult.sampleHz);
          const cbEstX = cb0.pos[0] + cb0.vel[0] * dt;
          const cbEstY = cb0.pos[1] + cb0.vel[1] * dt;
          const midX = bbEvent.pos[0];
          const midY = bbEvent.pos[1];
          const ndx = midX - cbEstX;
          const ndy = midY - cbEstY;
          const nlen = Math.hypot(ndx, ndy);
          if (nlen > 1e-6) {
            const nx = ndx / nlen;
            const ny = ndy / nlen;
            impactCb = { x: midX - nx * R, y: midY - ny * R };
            impactOb = { x: midX + nx * R, y: midY + ny * R };
          }
        }
      }

      if ((!impactCb || !impactOb) && ghostHitBall && cbInit) {
        impactCb = { x: cbInit.x + dirX * ghostBestT, y: cbInit.y + dirY * ghostBestT };
        impactOb = { x: ghostHitBall.x, y: ghostHitBall.y };
      }

      if (impactCb && impactOb) {
        const dx = impactOb.x - impactCb.x;
        const dy = impactOb.y - impactCb.y;
        const len = Math.hypot(dx, dy);
        if (len > 1e-6) {
          const nx = dx / len;
          const ny = dy / len;
          const tx = -ny;
          const ty = nx;
          const clipped = clipLineToBed(
            impactCb.x - tx * 0.65,
            impactCb.y - ty * 0.65,
            impactCb.x + tx * 0.65,
            impactCb.y + ty * 0.65,
            geom,
            fp,
          );
          if (clipped) {
            const yBar = 0.0046;
            const p1 = physToThree(clipped[0].x, clipped[0].y, yBar);
            const p2 = physToThree(clipped[1].x, clipped[1].y, yBar);
            const tanGeo = buildParallelTransportTube([p1, p2], 0.0024, 8);
            const tanMesh = new THREE.Mesh(
              tanGeo,
              new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.96, depthWrite: false }),
            );
            tanMesh.renderOrder = 3;
            ctx.overlayGroup.add(tanMesh);
          }

          // Sharp joined 90° right-angle bracket polyline clipped cleanly inside supported bed (`O4`).
          const sz = 0.040;
          const corner = { x: impactCb.x + nx * sz + tx * sz, y: impactCb.y + ny * sz + ty * sz };
          if (isOverSupportedBed(corner.x, corner.y, fp, 0)) {
            const sqGeo = new THREE.BufferGeometry().setFromPoints([
              physToThree(impactCb.x + nx * sz, impactCb.y + ny * sz, 0.0088),
              physToThree(corner.x, corner.y, 0.0088),
              physToThree(impactCb.x + tx * sz, impactCb.y + ty * sz, 0.0088),
            ]);
            const sqLine = new THREE.Line(sqGeo, new THREE.LineBasicMaterial({ color: 0x38bdf8 }));
            sqLine.renderOrder = 10;
            ctx.overlayGroup.add(sqLine);
          }
        }
      }
    }
  }, [
    initialBalls,
    cueBallId,
    cue.aimDeg,
    simResult,
    overlays,
    highlightPocketId,
    highlightWall,
    targetSpot,
  ]);

  // Camera presets with aspect-ratio-aware fit, live Follow frame (`P4`), and resize refitting!
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    const applyPreset = () => {
      if (cameraPreset !== ctx.lastCameraPreset) {
        ctx.lastCameraPreset = cameraPreset;
        ctx.userDistScale = 1.0;
      }
      if (cameraPreset === 'free') return;
      const s = ctx.userDistScale;
      const aspect = Math.max(0.8, ctx.camera.aspect || 1.6);
      const vFov = (ctx.camera.fov * Math.PI) / 180;
      const tanV = Math.tan(vFov / 2);
      const tanH = tanV * aspect;

      if (hubHero) {
        const scale = Math.max(1.0, 1.32 / aspect);
        ctx.camera.position.set(-1.32 * scale, 1.86 * scale, 2.95 * scale);
        ctx.controls.target.set(0.0, -0.02, 0.0);
        ctx.controls.update();
        return;
      }

      const initCb = initialBalls.find((b) => b.id === cueBallId) ?? { id: 0, x: -0.5, y: 0 };
      const R = ctx.tableGeom.ballRadius;
      const phi = (cue.aimDeg * Math.PI) / 180;
      const fx = Math.cos(phi);
      const fy = Math.sin(phi);

      if (cameraPreset === 'behind-cue-contact') {
        const rx = Math.sin(phi);
        const ry = -Math.cos(phi);
        const distBack = 0.38 * s;
        const sideOffset = 0.12 * s;
        const elevOffset = Math.sin((cue.elevationDeg * Math.PI) / 180) * 0.20;
        ctx.camera.position.copy(
          physToThree(
            initCb.x - fx * distBack + rx * sideOffset,
            initCb.y - fy * distBack + ry * sideOffset,
            R + (0.115 + elevOffset) * s,
          ),
        );
        ctx.controls.target.copy(physToThree(initCb.x + fx * 0.03, initCb.y + fy * 0.03, R + 0.035));
      } else if (cameraPreset === 'behind-cue-follow') {
        // M3: selecting Follow always re-enables tracking cleanly even after a prior orbit drag.
        ctx.followSuspended = false;
        // Use currently displayed CB frame when pausing/switching into Follow (`P4`)!
        const liveCb = ctx.lastDisplayCbPos ?? new THREE.Vector3(initCb.x, initCb.y, initCb.z ?? R);
        ctx.camera.position.copy(physToThree(liveCb.x - fx * 0.85 * s, liveCb.y - fy * 0.85 * s, 0.42 * s));
        ctx.controls.target.copy(physToThree(liveCb.x + fx * 0.65, liveCb.y + fy * 0.65, 0.02));
      } else if (cameraPreset === 'overhead') {
        // Reserve clear space along the bottom edge so HUD cards never occlude the near corner pockets (G2).
        const neededY =
          Math.max(
            3.2,
            (ctx.footprint.outerW * 1.18) / tanH,
            (ctx.footprint.outerH * 1.48) / tanV,
          ) * s;
        ctx.camera.position.set(0, neededY, 0.28);
        ctx.controls.target.set(0, 0, 0.26);
      } else if (cameraPreset === 'rail-low') {
        const neededZ = Math.max(1.85, (ctx.footprint.outerW * 0.80) / tanH) * s;
        const shiftX = Math.max(-0.35, Math.min(0.35, initCb.x * 0.25));
        ctx.camera.position.set(shiftX, 0.42 * s, neededZ);
        ctx.controls.target.set(shiftX * 0.65, 0.02, 0.0);
      }
      ctx.controls.update();
    };

    ctx.applyCameraPreset = applyPreset;
    applyPreset();
    return () => {
      if (ctx.applyCameraPreset === applyPreset) ctx.applyCameraPreset = null;
    };
  }, [cameraPreset, hubHero, initialBalls, cueBallId, cue.aimDeg, cue.elevationDeg]);

  return (
    <div
      ref={containerRef}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        background: 'transparent',
      }}
    />
  );
}
