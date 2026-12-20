import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  CameraPresetId,
  CueShotConfig,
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
  simResult: SimResult | null;
  playTime: number;
  isPlaying: boolean;
  cameraPreset: CameraPresetId;
  /** Optional elevated 3/4 hero framing used exclusively by the Title Hub. */
  hubHero?: boolean;
  onUserOrbit: () => void;
  overlays: OverlayFlags;
  strokePullback: number;
  /** Optional interactive table picking hooks for Calculators mode. */
  onPickBall?: (ballId: number) => void;
  onPickWall?: (wall: 'head' | 'foot' | 'top' | 'bottom') => void;
  onPickPocket?: (pocketId: number) => void;
  onPickSpot?: (x: number, y: number) => void;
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

/** Deduplicated GPU disposal helper for any Three.js object subtree. */
function disposeObjectTree(root: THREE.Object3D): void {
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
        if (value instanceof THREE.Texture) {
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

/** Build a solid 3D cylindrical/conical arrow with renderOrder above path tubes. */
function buildSolidArrow(color: number, shaftR: number, headR: number, headLen: number): THREE.Group {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color, depthWrite: true });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(shaftR, shaftR, 1, 14), mat);
  shaft.name = 'shaft';
  shaft.renderOrder = 12;
  const head = new THREE.Mesh(new THREE.ConeGeometry(headR, headLen, 16), mat);
  head.name = 'head';
  head.renderOrder = 12;
  group.add(shaft, head);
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
  arrow.position.copy(origin);
  arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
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

/** Build a single continuous mitered K-55 cushion prism from a `RailSection` (`F9`, `T1`). */
function buildMiteredCushionGeometry(rail: RailSection, fp: TableFootprint): THREE.BufferGeometry {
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

  // Ensure consistent CCW winding around +Y by checking signed area of the 2D XZ polygon.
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

  const positions: number[] = [];
  const pushTri = (
    a: { x: number; y: number; z: number },
    b: { x: number; y: number; z: number },
    c: { x: number; y: number; z: number },
  ) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  const pushQuad = (
    a: { x: number; y: number; z: number },
    b: { x: number; y: number; z: number },
    c: { x: number; y: number; z: number },
    d: { x: number; y: number; z: number },
  ) => {
    pushTri(a, b, c);
    pushTri(a, c, d);
  };

  // Side bands (lower undercut wall + upper sloped chamfer wall).
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6;
    pushQuad(r0[i], r0[j], r1[j], r1[i]);
    pushQuad(r1[i], r1[j], r2[j], r2[i]);
  }
  // Top cap (convex hexagon fan from vertex 0 -> 1,2,3,4,5).
  for (let i = 1; i < 5; i++) {
    pushTri(r2[0], r2[i], r2[i + 1]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Build a flush thin leather jaw-facing quad strip matching the exact K-55 cross-section (zero overhang!). */
function buildJawFacingGeometry(
  nosePt: { x: number; z: number },
  jawEndPt: { x: number; z: number },
  rail: RailSection,
  fp: TableFootprint,
): THREE.BufferGeometry {
  const invInX = -rail.inwardX;
  const invInZ = -rail.inwardZ;
  const noseH = fp.noseH;
  const topH = fp.railH - 0.0004;
  const undercut = 0.013;
  const topBevel = 0.009;

  // Compute horizontal unit normal pointing away from the cushion body into the pocket mouth.
  const dx = jawEndPt.x - nosePt.x;
  const dz = jawEndPt.z - nosePt.z;
  const len = Math.max(1e-6, Math.hypot(dx, dz));
  let nx = -dz / len;
  let nz = dx / len;
  // Orient outward away from the straight cushion midpoint.
  const midCushionX = (rail.noseStart.x + rail.noseEnd.x) * 0.5 + invInX * 0.03;
  const midCushionZ = (rail.noseStart.z + rail.noseEnd.z) * 0.5 + invInZ * 0.03;
  const midJawX = (nosePt.x + jawEndPt.x) * 0.5;
  const midJawZ = (nosePt.z + jawEndPt.z) * 0.5;
  if ((midJawX - midCushionX) * nx + (midJawZ - midCushionZ) * nz < 0) {
    nx = -nx;
    nz = -nz;
  }
  const off = 0.0005;

  const p0 = { x: nosePt.x + invInX * undercut + nx * off, y: 0.0005, z: nosePt.z + invInZ * undercut + nz * off };
  const p1 = { x: jawEndPt.x + nx * off, y: 0.0005, z: jawEndPt.z + nz * off };
  const p2 = { x: nosePt.x + nx * off, y: noseH, z: nosePt.z + nz * off };
  const p3 = { x: jawEndPt.x + nx * off, y: noseH, z: jawEndPt.z + nz * off };
  const p4 = { x: nosePt.x + invInX * topBevel + nx * off, y: topH - 0.0004, z: nosePt.z + invInZ * topBevel + nz * off };
  const p5 = { x: jawEndPt.x + nx * off, y: topH - 0.0004, z: jawEndPt.z + nz * off };

  const pos: number[] = [];
  const pushTri = (a: typeof p0, b: typeof p0, c: typeof p0) => {
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  pushTri(p0, p1, p3);
  pushTri(p0, p3, p2);
  pushTri(p2, p3, p5);
  pushTri(p2, p5, p4);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Build the complete 9 ft regulation table strictly from `buildTableFootprint()` (`F17`). */
function buildTableGroup(geom = DEFAULT_TABLE_GEOMETRY): THREE.Group {
  const group = new THREE.Group();
  const fp = buildTableFootprint(geom);
  const { hx, hy, railW, railH, outerW, outerH } = fp;

  const clothTex = createClothTexture();
  const walnutTex = createWalnutTexture();

  const bedClothMat = new THREE.MeshPhysicalMaterial({
    map: clothTex,
    roughness: 0.92,
    metalness: 0.0,
    sheen: 0.22,
    sheenRoughness: 0.80,
    sheenColor: new THREE.Color(0x6fb1cc),
  });
  const railClothMat = new THREE.MeshPhysicalMaterial({
    color: 0x16465e,
    roughness: 0.88,
    metalness: 0.0,
    sheen: 0.18,
    sheenRoughness: 0.84,
    sheenColor: new THREE.Color(0x4b8ca8),
  });
  // Satin walnut: balanced roughness & muted clearcoat prevents washed-out glare band in overhead shots!
  const walnutMat = new THREE.MeshPhysicalMaterial({
    map: walnutTex,
    roughness: 0.50,
    metalness: 0.02,
    clearcoat: 0.20,
    clearcoatRoughness: 0.48,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc29e58,
    roughness: 0.34,
    metalness: 0.82,
  });
  const pocketMat = new THREE.MeshStandardMaterial({
    color: 0x080a0c,
    roughness: 0.96,
    metalness: 0.0,
  });
  const pocketLeatherMat = new THREE.MeshStandardMaterial({
    color: 0x1b1715,
    roughness: 0.78,
    metalness: 0.06,
    side: THREE.DoubleSide,
  });
  const jawFacingMat = new THREE.MeshStandardMaterial({
    color: 0x1a2026,
    roughness: 0.84,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const diamondMat = new THREE.MeshStandardMaterial({
    color: 0xe6decb,
    roughness: 0.36,
    metalness: 0.06,
  });
  const skirtMat = new THREE.MeshStandardMaterial({
    color: 0x4b3527,
    roughness: 0.58,
    metalness: 0.04,
  });

  // 1) Genuine pocket-cutout playing bed cloth (`y = 0`) extending seamlessly under all cushions (`F1`, `T2`).
  const bedShape = shapeFromXZ(fp.bedOutline);
  const bedGeo = new THREE.ShapeGeometry(bedShape, 1);
  bedGeo.rotateX(-Math.PI / 2);
  // Compute exact planar UVs across regulation `L × W` playing bed (`u=0.25` head string, `u=0.75` foot spot).
  const posAttr = bedGeo.getAttribute('position');
  const uvs = new Float32Array(posAttr.count * 2);
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    uvs[i * 2] = Math.max(0, Math.min(1, (x + hx) / geom.length));
    uvs[i * 2 + 1] = Math.max(0, Math.min(1, (hy - z) / geom.width));
  }
  bedGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  const bedMesh = new THREE.Mesh(bedGeo, bedClothMat);
  bedMesh.receiveShadow = true;
  group.add(bedMesh);

  // 2) Matching pocket-cutout structural slate sub-bed (`y = -0.040 .. -0.001`) — dark slate/rubber edge inside pockets!
  const subBedGeo = new THREE.ExtrudeGeometry(bedShape, { depth: 0.039, bevelEnabled: false });
  subBedGeo.rotateX(-Math.PI / 2);
  subBedGeo.translate(0, -0.040, 0);
  const subBedMesh = new THREE.Mesh(subBedGeo, pocketMat);
  subBedMesh.receiveShadow = true;
  group.add(subBedMesh);

  // 3) Continuous walnut outer rail surround (`y = -0.040 .. +railH`) WITH 6 clean circular pocket cutouts (`T3`)!
  const railOuter = new THREE.Shape();
  railOuter.moveTo(-outerW, -outerH);
  railOuter.lineTo(outerW, -outerH);
  railOuter.lineTo(outerW, outerH);
  railOuter.lineTo(-outerW, outerH);
  railOuter.closePath();

  const innerCut = shapeFromXZ(fp.railInnerCut);
  railOuter.holes.push(innerCut);

  // Subtle 2 mm bevel ending EXACTLY at `railH = 0.044` so diamonds, cushions, & brass rims sit flush!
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
  // Compute clean planar wood-grain UVs across the surround so grain aligns naturally along rails.
  const rPos = railGeo.getAttribute('position');
  const rUv = new Float32Array(rPos.count * 2);
  for (let i = 0; i < rPos.count; i++) {
    rUv[i * 2] = (rPos.getX(i) + outerW) * 0.9;
    rUv[i * 2 + 1] = (rPos.getZ(i) + outerH) * 0.9;
  }
  railGeo.setAttribute('uv', new THREE.BufferAttribute(rUv, 2));
  const railMesh = new THREE.Mesh(railGeo, walnutMat);
  railMesh.castShadow = true;
  railMesh.receiveShadow = true;
  group.add(railMesh);

  // 4) Cabinet apron skirt strictly below `y = -0.040` + pedestal legs grounded EXACTLY at floor `y = -0.813`!
  const apronH = 0.19;
  const skirt = new THREE.Mesh(
    new THREE.BoxGeometry(outerW * 2 - 0.06, apronH, outerH * 2 - 0.06),
    skirtMat,
  );
  skirt.position.set(0, -0.040 - apronH * 0.5, 0);
  skirt.castShadow = true;
  skirt.receiveShadow = true;
  group.add(skirt);

  const floorY = -0.813;
  const apronBottomY = -0.040 - apronH;
  const legH = apronBottomY - floorY;
  const legGeo = new THREE.BoxGeometry(0.18, legH, 0.34);
  for (const sx of [-0.72, 0.72]) {
    for (const sz of [-0.42, 0.42]) {
      const leg = new THREE.Mesh(legGeo, skirtMat);
      leg.position.set(sx, floorY + legH * 0.5, sz);
      leg.castShadow = true;
      leg.receiveShadow = true;
      group.add(leg);
    }
  }

  // 5) All 6 continuous mitered K-55 cloth cushions including all 12 angled pocket jaws (`T1`, `F9`)!
  for (const rail of fp.rails) {
    const cGeo = buildMiteredCushionGeometry(rail, fp);
    const cMesh = new THREE.Mesh(cGeo, railClothMat);
    cMesh.castShadow = true;
    cMesh.receiveShadow = true;
    group.add(cMesh);

    // Exact K-55 profile dark leather jaw-facing pads glued flush along both angled jaw segments.
    for (const [p0, p1] of rail.facings) {
      const padGeo = buildJawFacingGeometry(p0, p1, rail, fp);
      const pad = new THREE.Mesh(padGeo, jawFacingMat);
      pad.receiveShadow = true;
      group.add(pad);
    }
  }

  // 6) Flush inlaid ivory lozenge diamond sights centered on the walnut rail top.
  const woodOffset = fp.cushionThick + (railW - fp.cushionThick) * 0.5;
  const diamondGeo = new THREE.CircleGeometry(0.0085, 4);
  diamondGeo.rotateX(-Math.PI / 2);
  const placeDiamond = (x: number, z: number, rotY = 0) => {
    const d = new THREE.Mesh(diamondGeo, diamondMat);
    d.scale.set(0.85, 1, 1.35);
    d.rotation.y = rotY;
    d.position.set(x, railH + 0.0008, z);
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

  // 7) Real open-ended recessed pocket wells, flush outer leather liners matching `pocketArcs`,
  //    and flush curved brushed-brass trim caps (ZERO protruding horns, ZERO giant square cubes!).
  for (let pi = 0; pi < fp.pockets.length; pi++) {
    const pk = fp.pockets[pi];
    const arc = fp.pocketArcs[pi];

    // Lower 360° open-ended drop well strictly below slate plane (`y = -0.11 .. -0.001`).
    const wellWall = new THREE.Mesh(
      new THREE.CylinderGeometry(pk.dropRadius * 0.99, pk.dropRadius * 0.90, 0.109, 32, 1, true),
      pocketLeatherMat,
    );
    wellWall.position.set(pk.cx, -0.0555, pk.cz);
    group.add(wellWall);

    // Upper outer leather pocket liner lining the exact interior wall of the walnut cutout (`y = -0.001 .. railH`).
    const span = arc.aEnd - arc.aStart;
    const segs = 22;
    const linerPos: number[] = [];
    const rLiner = pk.dropRadius - 0.001;
    for (let s = 0; s < segs; s++) {
      const a0 = arc.aStart + (span * s) / segs;
      const a1 = arc.aStart + (span * (s + 1)) / segs;
      const x0 = pk.cx + Math.cos(a0) * rLiner;
      const z0 = pk.cz + Math.sin(a0) * rLiner;
      const x1 = pk.cx + Math.cos(a1) * rLiner;
      const z1 = pk.cz + Math.sin(a1) * rLiner;
      linerPos.push(
        x0, -0.002, z0,
        x1, -0.002, z1,
        x1, railH + 0.0005, z1,
        x0, -0.002, z0,
        x1, railH + 0.0005, z1,
        x0, railH + 0.0005, z0,
      );
    }
    const linerGeo = new THREE.BufferGeometry();
    linerGeo.setAttribute('position', new THREE.Float32BufferAttribute(linerPos, 3));
    linerGeo.computeVertexNormals();
    const linerMesh = new THREE.Mesh(linerGeo, pocketLeatherMat);
    group.add(linerMesh);

    // Matte-black recessed pocket floor disk far below the slate plane (`y = -0.11`).
    const wellFloor = new THREE.Mesh(new THREE.CircleGeometry(pk.dropRadius * 0.91, 28), pocketMat);
    wellFloor.rotation.x = -Math.PI / 2;
    wellFloor.position.set(pk.cx, -0.11, pk.cz);
    group.add(wellFloor);

    // Flush dark flange band on the walnut top directly framing the pocket cutout.
    const flangePts: number[] = [];
    const rIn = pk.dropRadius - 0.001;
    const rOut = pk.dropRadius + 0.013;
    const fy = railH + 0.0008;
    for (let s = 0; s < segs; s++) {
      const a0 = arc.aStart + (span * s) / segs;
      const a1 = arc.aStart + (span * (s + 1)) / segs;
      const ix0 = pk.cx + Math.cos(a0) * rIn;
      const iz0 = pk.cz + Math.sin(a0) * rIn;
      const ix1 = pk.cx + Math.cos(a1) * rIn;
      const iz1 = pk.cz + Math.sin(a1) * rIn;
      const ox0 = pk.cx + Math.cos(a0) * rOut;
      const oz0 = pk.cz + Math.sin(a0) * rOut;
      const ox1 = pk.cx + Math.cos(a1) * rOut;
      const oz1 = pk.cz + Math.sin(a1) * rOut;
      flangePts.push(
        ix0, fy, iz0, ox0, fy, oz0, ox1, fy, oz1,
        ix0, fy, iz0, ox1, fy, oz1, ix1, fy, iz1,
      );
    }
    const flangeGeo = new THREE.BufferGeometry();
    flangeGeo.setAttribute('position', new THREE.Float32BufferAttribute(flangePts, 3));
    flangeGeo.computeVertexNormals();
    group.add(new THREE.Mesh(flangeGeo, pocketLeatherMat));

    // Flush curved brushed-brass casting band seated neatly on the walnut lip (`castR = dropRadius + 0.010`).
    const castR = pk.dropRadius + 0.010;
    const castPts: THREE.Vector3[] = [];
    for (let s = 0; s <= segs; s++) {
      const a = arc.aStart + (span * s) / segs;
      castPts.push(new THREE.Vector3(pk.cx + Math.cos(a) * castR, railH + 0.0022, pk.cz + Math.sin(a) * castR));
    }
    const castCurve = new THREE.CatmullRomCurve3(castPts);
    const castMesh = new THREE.Mesh(
      new THREE.TubeGeometry(castCurve, 24, 0.0055, 10, false),
      brassMat,
    );
    castMesh.castShadow = true;
    group.add(castMesh);
  }

  return group;
}

/**
 * American pool cue oriented with tip peak near `z = -0.0052` and butt extending along **`+Z`**:
 * - ALL cylinders use `rotateX(-Math.PI / 2)` so `radiusTop` sits at `-Z` (front) and tapers smoothly thicker rearward!
 * - Closed `LatheGeometry` leather tip matches physics `tip_radius = 6.5 mm` & `crown_curvature = 10.5 mm`,
 *   welded directly to the ferrule face at `z = 0.000` (`0.0 mm` gap!).
 */
function buildCueMesh(tipColor = 0x3b76a8): THREE.Group {
  const cue = new THREE.Group();
  const mapleTex = createMapleTexture();
  const walnutTex = createWalnutTexture();

  // Closed leather tip + spherical crown (r_tip = 6.5 mm, r_crown = 10.5 mm).
  const tipR = 0.0065;
  const crownR = 0.0105;
  const sideH = 0.003;
  const maxTheta = Math.asin(tipR / crownR);
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(tipR, 0),
    new THREE.Vector2(tipR, sideH),
  ];
  for (let i = 1; i <= 10; i++) {
    const th = maxTheta * (1 - i / 10);
    const r = Math.sin(th) * crownR;
    const h = sideH + (Math.cos(th) - Math.cos(maxTheta)) * crownR;
    profile.push(new THREE.Vector2(r, h));
  }
  const tipGeo = new THREE.LatheGeometry(profile, 24);
  tipGeo.rotateX(-Math.PI / 2); // +Y height becomes -Z forward tip peak!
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

/** Build a ghost pass-through clone used strictly when a flat cue physically crosses a wood rail (`F15`). */
function buildCueGhostOverlay(source: THREE.Group): THREE.Group {
  const ghost = source.clone(true);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xe6d5b8,
    transparent: true,
    opacity: 0.36,
    depthTest: false,
    depthWrite: false,
  });
  ghost.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh) {
      m.material = mat;
      m.castShadow = false;
      m.renderOrder = 14;
    }
  });
  ghost.visible = false;
  return ghost;
}

/** Check if a cue segment from `tip` rearward along `-dCue` drops below `railH` over any rail wood perimeter. */
function cueIntersectsRail(
  tipPhys: THREE.Vector3,
  dCuePhys: THREE.Vector3,
  geom: TableGeometry,
  railH: number,
): boolean {
  const hx = geom.length * 0.5;
  const hy = geom.width * 0.5;
  const outerX = hx + 0.145;
  const outerY = hy + 0.145;
  for (let s = 0.05; s <= 1.48; s += 0.04) {
    const px = tipPhys.x - dCuePhys.x * s;
    const py = tipPhys.y - dCuePhys.y * s;
    const pz = tipPhys.z - dCuePhys.z * s;
    const insideOuter = Math.abs(px) <= outerX && Math.abs(py) <= outerY;
    const outsideBed = Math.abs(px) > hx - 0.01 || Math.abs(py) > hy - 0.01;
    if (insideOuter && outsideBed && pz - 0.008 < railH) {
      return true;
    }
  }
  return false;
}

export function BilliardsViewport({
  initialBalls,
  cueBallId,
  cue,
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
  highlightBallId,
  highlightPocketId,
  highlightWall,
  targetSpot,
}: BilliardsViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onUserOrbitRef = useRef(onUserOrbit);
  onUserOrbitRef.current = onUserOrbit;
  const pickCallbacksRef = useRef({ onPickBall, onPickWall, onPickPocket, onPickSpot });
  pickCallbacksRef.current = { onPickBall, onPickWall, onPickPocket, onPickSpot };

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
    pocketDropTimes: Map<number, number>;
    lastSimRef: SimResult | null;
    footprint: TableFootprint;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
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
    scene.environmentIntensity = 0.72;

    const camera = new THREE.PerspectiveCamera(42, (el.clientWidth || 800) / (el.clientHeight || 500), 0.01, 20);
    camera.position.set(0, 2.35, 1.55);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.minDistance = 0.14;
    controls.maxDistance = 6.5;
    controls.target.set(0, 0.02, 0);
    const onWheel = () => onUserOrbitRef.current();
    renderer.domElement.addEventListener('wheel', onWheel, { passive: true });

    // Balanced overhead + gentle side fill lighting so cabinet apron & legs stay readable (`T13`).
    scene.add(new THREE.AmbientLight(0xd8e6f4, 0.42));
    scene.add(new THREE.HemisphereLight(0xeef4fa, 0x3b495c, 0.35));

    const key = new THREE.DirectionalLight(0xfff1dc, 1.95);
    key.position.set(0.10, 2.35, 0.25);
    key.target.position.set(0, 0, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.radius = 2.5;
    scene.add(key, key.target);

    // Exact light-space shadow camera fit around full table + legs + elevated cues (`T9`!).
    const footprint = buildTableFootprint(DEFAULT_TABLE_GEOMETRY);
    const shadowBounds = new THREE.Box3(
      new THREE.Vector3(-footprint.outerW - 0.1, -0.82, -footprint.outerH - 0.1),
      new THREE.Vector3(footprint.outerW + 0.1, 0.35, footprint.outerH + 0.1),
    );
    fitDirectionalShadowCamera(key, shadowBounds, 0.32);

    const rim = new THREE.DirectionalLight(0xa4c8eb, 0.55);
    rim.position.set(-1.6, 1.0, -1.4);
    scene.add(rim);

    // Soft side fill grazing front walnut apron and legs so they show rich walnut grain instead of pure black.
    const apronFill = new THREE.DirectionalLight(0xd4e2f0, 0.65);
    apronFill.position.set(0.6, 0.2, 2.4);
    scene.add(apronFill);

    const footApronFill = new THREE.DirectionalLight(0xc2d4e8, 0.32);
    footApronFill.position.set(2.4, 0.1, -0.6);
    scene.add(footApronFill);

    // Transparent shadow catcher flush at pedestal leg bottom (`y = -0.813`, 0.0 mm gap!).
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.ShadowMaterial({ color: 0x031120, opacity: 0.42 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.813;
    floor.receiveShadow = true;
    scene.add(floor);

    scene.add(buildTableGroup());

    const ballsGroup = new THREE.Group();
    scene.add(ballsGroup);

    const cueMesh = buildCueMesh();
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

    const velArrow = buildSolidArrow(0x00f5d4, 0.0038, 0.0115, 0.036);
    const spinArrow = buildSolidArrow(0xff7b12, 0.0034, 0.010, 0.030);
    const obVelArrow = buildSolidArrow(0x00f5d4, 0.0032, 0.010, 0.032);
    const obSpinArrow = buildSolidArrow(0xff7b12, 0.0028, 0.0085, 0.026);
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
      lastSimRef: null,
      footprint,
    };

    const ro = new ResizeObserver(() => {
      if (!el) return;
      const w = Math.max(100, el.clientWidth);
      const h = Math.max(100, el.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(el);

    let rafId = 0;
    const renderLoop = () => {
      rafId = requestAnimationFrame(renderLoop);
      controls.update();
      renderer.render(scene, camera);
    };
    renderLoop();

    // Click-to-pick raycasting (distinguishes clean click from orbit drag; ignores hidden pocketed balls!).
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const bedPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    let downX = 0;
    let downY = 0;
    let dragged = false;
    const onDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
      dragged = false;
    };
    const onMove = (e: PointerEvent) => {
      if (e.buttons === 0 || dragged) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) {
        dragged = true;
        onUserOrbitRef.current();
      }
    };
    const onUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      const cbs = pickCallbacksRef.current;
      if (!cbs.onPickBall && !cbs.onPickWall && !cbs.onPickPocket && !cbs.onPickSpot) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);

      const geom = DEFAULT_TABLE_GEOMETRY;
      const hx = geom.length / 2;
      const hy = geom.width / 2;

      // 1) Check ONLY visible ball meshes (`T14`).
      if (cbs.onPickBall && sceneRef.current) {
        const meshes = Array.from(sceneRef.current.ballMeshes.entries())
          .filter(([, m]) => m.visible)
          .map(([id, m]) => ({ id, m }));
        const hits = raycaster.intersectObjects(meshes.map((x) => x.m), false);
        if (hits.length > 0) {
          const hitObj = hits[0].object;
          const found = meshes.find((x) => x.m === hitObj);
          if (found) {
            cbs.onPickBall(found.id);
            return;
          }
        }
      }

      // 2) Intersect horizontal playing plane (`y = 0`) for pockets, walls, or spots.
      const pt = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(bedPlane, pt)) return;
      const px = pt.x;
      const py = -pt.z;

      if (cbs.onPickPocket) {
        const pockets: Array<[number, number, number]> = [
          [0, -hx - 0.015, -hy - 0.015],
          [1, 0, -hy - 0.022],
          [2, hx + 0.015, -hy - 0.015],
          [3, -hx - 0.015, hy + 0.015],
          [4, 0, hy + 0.022],
          [5, hx + 0.015, hy + 0.015],
        ];
        for (const [id, x, y] of pockets) {
          if (Math.hypot(px - x, py - y) <= 0.14) {
            cbs.onPickPocket(id);
            return;
          }
        }
      }

      if (cbs.onPickWall) {
        if (Math.abs(px) <= hx + 0.18 && Math.abs(py - hy) < 0.14) {
          cbs.onPickWall('top');
          return;
        }
        if (Math.abs(px) <= hx + 0.18 && Math.abs(py + hy) < 0.14) {
          cbs.onPickWall('bottom');
          return;
        }
        if (Math.abs(py) <= hy + 0.18 && Math.abs(px - hx) < 0.14) {
          cbs.onPickWall('foot');
          return;
        }
        if (Math.abs(py) <= hy + 0.18 && Math.abs(px + hx) < 0.14) {
          cbs.onPickWall('head');
          return;
        }
      }

      if (cbs.onPickSpot && Math.abs(px) <= hx - geom.ballRadius && Math.abs(py) <= hy - geom.ballRadius) {
        cbs.onPickSpot(px, py);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerup', onUp);

    // Full deduplicated GPU cleanup on unmount (`T6`!).
    return () => {
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerup', onUp);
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

  // Sync balls, deterministic quaternion checkpoints, cue stick, contact marker, shadows, and vectors.
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const R = DEFAULT_TABLE_GEOMETRY.ballRadius;
    const geom = DEFAULT_TABLE_GEOMETRY;
    const hx = geom.length * 0.5;
    const hy = geom.width * 0.5;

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

        const sh = new THREE.Mesh(
          new THREE.CircleGeometry(R * 0.94, 24),
          new THREE.MeshBasicMaterial({
            color: 0x04080c,
            transparent: true,
            opacity: 0.36,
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

    // 2) Precompute deterministic quaternion checkpoints & pocket-drop timestamps per `simResult` (`T11`).
    if (ctx.lastSimRef !== simResult) {
      ctx.quatCheckpoints.clear();
      ctx.pocketDropTimes.clear();
      ctx.lastSimRef = simResult;
      if (simResult && simResult.frames.length > 0) {
        for (const ev of simResult.events) {
          if (ev.kind === 'pocket_drop' && !ctx.pocketDropTimes.has(ev.ballA)) {
            ctx.pocketDropTimes.set(ev.ballA, ev.time);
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
              // Midpoint angular velocity keeps quaternion integration symmetric & accurate.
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

    const qInterp = new THREE.Quaternion();
    for (const b of initialBalls) {
      const mesh = ctx.ballMeshes.get(b.id);
      const sh = ctx.contactShadows.get(b.id);
      if (!mesh || !sh) continue;
      const shMat = sh.material as THREE.MeshBasicMaterial;

      if (frameMap && frameMap.has(b.id)) {
        const bf = frameMap.get(b.id)!;
        if (bf.regime === 'off_table') {
          mesh.visible = false;
          sh.visible = false;
          continue;
        }
        if (bf.pocketId !== null) {
          // Smooth presentation drop into the real open pocket well over 0.16 s (`T11`)!
          const dropT = ctx.pocketDropTimes.get(b.id) ?? playTime;
          const elapsed = Math.max(0, playTime - dropT);
          if (elapsed > 0.18) {
            mesh.visible = false;
            sh.visible = false;
          } else {
            const p = elapsed / 0.18;
            mesh.visible = true;
            sh.visible = false;
            physToThree(bf.pos[0], bf.pos[1], bf.pos[2] - p * p * 0.11, mesh.position);
          }
          continue;
        }

        mesh.visible = true;
        physToThree(bf.pos[0], bf.pos[1], bf.pos[2], mesh.position);

        // Fade contact shadow smoothly with lift and hide if outside playing bed!
        const lift = Math.max(0, bf.pos[2] - R);
        const onBed = Math.abs(bf.pos[0]) <= hx - R * 0.15 && Math.abs(bf.pos[1]) <= hy - R * 0.15;
        const opacity = onBed ? Math.max(0, 0.36 * (1 - lift * 3.0)) : 0;
        sh.visible = opacity > 0.02;
        sh.position.set(mesh.position.x, 0.0008, mesh.position.z);
        sh.scale.setScalar(Math.max(0.45, 1.0 - lift * 2.2));
        shMat.opacity = opacity;

        const ck = ctx.quatCheckpoints.get(b.id);
        if (ck && ck[i0] && ck[i1]) {
          qInterp.copy(ck[i0]).slerp(ck[i1], alpha);
          mesh.quaternion.copy(qInterp);
        }
      } else {
        mesh.visible = true;
        physToThree(b.x, b.y, b.z ?? R, mesh.position);
        sh.visible = true;
        sh.position.set(mesh.position.x, 0.0008, mesh.position.z);
        sh.scale.setScalar(1);
        shMat.opacity = 0.36;
        mesh.quaternion.identity();
      }
    }

    // 3) Cue stick placement: exact physics contact offset (`F2`), brief follow-through (`F3`),
    //    and honest rail-intersection ghost pass-through (`F15`) — NEVER faking simulated elevation!
    const cbInit = initialBalls.find((b) => b.id === cueBallId);
    const inFollowThrough = showSim && playTime <= 0.11;
    const showCue = Boolean(cbInit) && (!showSim || inFollowThrough);
    ctx.cueMesh.visible = showCue;
    ctx.cueGhost.visible = false;
    ctx.contactMarker.visible = Boolean(cbInit) && !showSim;

    if (showCue && cbInit) {
      const phi = (cue.aimDeg * Math.PI) / 180;
      // Decorative Title Hub uses natural 3.2° break clearance; active table uses exact physics elevation!
      const elevDeg = hubHero ? Math.max(3.2, cue.elevationDeg) : Math.max(0, Math.min(82, cue.elevationDeg));
      const theta = (elevDeg * Math.PI) / 180;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      const dCue = new THREE.Vector3(cosT * cosP, cosT * sinP, -sinT);
      const rCue = new THREE.Vector3(sinP, -cosP, 0);
      const uCue = new THREE.Vector3().crossVectors(rCue, dCue).normalize();

      // Prefer authoritative solver contactOffset when available (matches physics 0.0 mm!).
      const authOffset = !hubHero && simResult ? simResult.impact.contactOffset : null;
      const contactPhys = authOffset
        ? new THREE.Vector3(authOffset[0], authOffset[1], authOffset[2])
        : (() => {
            let a = cue.offsetA;
            let b = cue.offsetB;
            const rho2 = a * a + b * b;
            if (rho2 > 0.96) {
              const s = Math.sqrt(0.96 / rho2);
              a *= s;
              b *= s;
            }
            const c = Math.sqrt(Math.max(1e-4, 1 - a * a - b * b));
            return new THREE.Vector3()
              .addScaledVector(rCue, a * R)
              .addScaledVector(uCue, b * R)
              .addScaledVector(dCue, -c * R);
          })();

      const cbCenter = new THREE.Vector3(cbInit.x, cbInit.y, cbInit.z ?? R);
      // Tip peak sits at local `z = -0.0052`; tight 12 mm address gap, plunging forward during follow-through.
      const followShift = inFollowThrough ? -(playTime / 0.11) * 0.055 : 0.012 + strokePullback;
      const tipOriginPhys = cbCenter.clone().add(contactPhys).addScaledVector(dCue, -followShift);
      ctx.cueMesh.position.copy(physToThree(tipOriginPhys.x, tipOriginPhys.y, tipOriginPhys.z));
      const backPoint = tipOriginPhys.clone().addScaledVector(dCue, -1.0);
      ctx.cueMesh.lookAt(physToThree(backPoint.x, backPoint.y, backPoint.z));

      // Reflect chalk state gently on cue tip color (`T14`).
      const tipObj = ctx.cueMesh.getObjectByName('cueTip') as THREE.Mesh | undefined;
      if (tipObj && tipObj.material instanceof THREE.MeshStandardMaterial) {
        const miscued = simResult?.impact.miscued ?? false;
        tipObj.material.color.setHex(miscued ? 0x6b4f3a : 0x3b76a8);
      }

      // If an active flat shot physically crosses a solid walnut rail, render a translucent ghost overlay
      // so the cue never looks "sliced in half" while preserving exact simulated elevation (`F15`).
      if (!hubHero && cueIntersectsRail(tipOriginPhys, dCue, geom, ctx.footprint.railH)) {
        ctx.cueGhost.visible = true;
        ctx.cueGhost.position.copy(ctx.cueMesh.position);
        ctx.cueGhost.quaternion.copy(ctx.cueMesh.quaternion);
      }

      if (!showSim) {
        const surfacePhys = cbCenter.clone().add(contactPhys.clone().multiplyScalar(1.018));
        const normalPhys = contactPhys.clone().normalize();
        ctx.contactMarker.position.copy(physToThree(surfacePhys.x, surfacePhys.y, surfacePhys.z));
        ctx.contactMarker.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 0, 1),
          physToThree(normalPhys.x, normalPhys.y, normalPhys.z).normalize(),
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

    // 5) Crisp 3D velocity & spin vectors anchored cleanly off ball surface (`T12`).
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
          // Lift downward-pointing spin shafts slightly? Keep exact axis direction starting from ball center!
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

    // 6) Smooth Follow-cam tracking during active playback (`F4`) until user orbits to 'free'.
    if (cameraPreset === 'behind-cue-follow' && showSim) {
      const cbf = frameMap?.get(cueBallId);
      if (cbf && cbf.pocketId === null && cbf.regime !== 'off_table') {
        const phi = (cue.aimDeg * Math.PI) / 180;
        const fx = Math.cos(phi);
        const fy = Math.sin(phi);
        const target = physToThree(cbf.pos[0] + fx * 0.45, cbf.pos[1] + fy * 0.45, 0.02);
        const desiredPos = physToThree(cbf.pos[0] - fx * 0.85, cbf.pos[1] - fy * 0.85, 0.42);
        ctx.camera.position.lerp(desiredPos, 0.14);
        ctx.controls.target.lerp(target, 0.18);
      }
    }
  }, [initialBalls, cueBallId, cue, simResult, playTime, isPlaying, overlays.showVectors, strokePullback, highlightBallId, hubHero, cameraPreset]);

  // Rebuild sharp layered 3D overlays (exact event splitting, continuous jump arcs, unified footprint!).
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const fp = ctx.footprint;
    const geom = DEFAULT_TABLE_GEOMETRY;
    const R = geom.ballRadius;

    // Proper scene-graph detachment (`T14`) + full disposal!
    while (ctx.overlayGroup.children.length > 0) {
      const child = ctx.overlayGroup.children[ctx.overlayGroup.children.length - 1];
      ctx.overlayGroup.remove(child);
      disposeObjectTree(child);
    }

    // Layer 1: Event-split, continuous-height trajectory tubes (`T5`, `T7`, `F16`!).
    if (overlays.showPath && simResult && simResult.frames.length > 1) {
      const eventSplitTimes = new Map<number, Set<number>>();
      for (const ev of simResult.events) {
        if (ev.kind === 'ball_cushion' || ev.kind === 'ball_ball' || ev.kind === 'ball_slate') {
          const fi = Math.round(ev.time * simResult.sampleHz);
          for (const bid of [ev.ballA, ev.ballB]) {
            if (bid === null) continue;
            if (!eventSplitTimes.has(bid)) eventSplitTimes.set(bid, new Set());
            eventSplitTimes.get(bid)!.add(fi);
          }
        }
      }

      for (let bi = 0; bi < simResult.ballIds.length; bi++) {
        const bid = simResult.ballIds[bi];
        const isCB = bid === cueBallId;
        const splits = eventSplitTimes.get(bid);
        const baseTubeR = isCB ? 0.0034 : 0.0028;
        const baseY = isCB ? 0.0046 : 0.0034;

        let runPoints: THREE.Vector3[] = [];
        let runRegime: MotionRegime = simResult.frames[0][bi]?.regime ?? 'stationary';
        let segmentIdx = 0;

        const flush = (segIdx: number) => {
          // Low 0.4 mm dedup preserving exact first and last points (`T5`)!
          const dedup: THREE.Vector3[] = [];
          for (let i = 0; i < runPoints.length; i++) {
            const p = runPoints[i];
            const isEnd = i === runPoints.length - 1;
            if (dedup.length === 0 || isEnd || p.distanceToSquared(dedup[dedup.length - 1]) > 1.6e-7) {
              dedup.push(p);
            }
          }
          if (dedup.length >= 2) {
            // Smooth continuous height (`F16` / `T5`): ZERO 24.8 mm vertical cliff on airborne jumps!
            const layerLift = baseY + Math.min(segIdx, 6) * 0.0008;
            const pts = dedup.map((p) => {
              const airborneLift = Math.max(0, p.y - R);
              return new THREE.Vector3(p.x, layerLift + airborneLift, p.z);
            });
            // Tension 0 (`centripetal`/linear polyline via CurvePath) keeps crisp exact corners at impacts!
            const curvePath = new THREE.CurvePath<THREE.Vector3>();
            for (let k = 0; k < pts.length - 1; k++) {
              curvePath.add(new THREE.LineCurve3(pts[k], pts[k + 1]));
            }
            const segCount = Math.min(260, Math.max(4, pts.length * 2));
            const r = segIdx === 0 ? baseTubeR : Math.max(0.0020, baseTubeR - Math.min(segIdx, 4) * 0.0003);
            const geo = new THREE.TubeGeometry(curvePath, segCount, r, 8, false);
            const mat = new THREE.MeshBasicMaterial({
              color: isCB ? REGIME_COLORS[runRegime] : 0xe8b923,
              transparent: segIdx > 0,
              opacity: isCB ? (segIdx === 0 ? 1.0 : 0.86) : 0.92,
              depthWrite: segIdx === 0,
            });
            const m = new THREE.Mesh(geo, mat);
            m.renderOrder = 4 + Math.min(segIdx, 4);
            ctx.overlayGroup.add(m);
          }
        };

        for (let fi = 0; fi < simResult.frames.length; fi++) {
          const bf = simResult.frames[fi][bi];
          if (!bf || bf.pocketId !== null || bf.regime === 'off_table') break;
          const pt = physToThree(bf.pos[0], bf.pos[1], bf.pos[2]);
          const regimeBreak = bf.regime !== runRegime && runPoints.length > 0;
          const eventBreak = Boolean(splits?.has(fi)) && runPoints.length > 1;
          if (regimeBreak || eventBreak) {
            runPoints.push(pt);
            flush(segmentIdx);
            segmentIdx += 1;
            runPoints = [pt.clone()];
            runRegime = bf.regime;
          } else {
            runPoints.push(pt);
          }
        }
        flush(segmentIdx);

        // Crash-test target disc cleanly above path tubes at cue ball's first slide -> roll transition (`T7`).
        if (isCB) {
          for (let fi = 1; fi < simResult.frames.length; fi++) {
            const prev = simResult.frames[fi - 1][bi];
            const curr = simResult.frames[fi][bi];
            if (!prev || !curr || curr.pocketId !== null) break;
            if (prev.regime === 'sliding' && curr.regime === 'rolling') {
              const disc = new THREE.Mesh(
                new THREE.CircleGeometry(R * 0.66, 28),
                new THREE.MeshBasicMaterial({
                  map: ctx.crashTestTex,
                  transparent: true,
                  depthWrite: false,
                }),
              );
              disc.rotation.x = -Math.PI / 2;
              disc.position.copy(physToThree(curr.pos[0], curr.pos[1], 0.010));
              disc.renderOrder = 9;
              ctx.overlayGroup.add(disc);
              break;
            }
          }
        }
      }
    }

    // Pocket highlight ring strictly above wood rail/casting (`T8`, `F17` — NEVER clipped!).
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
        pRing.position.set(pk.cx, fp.railH + 0.006, pk.cz);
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

    // Layer 2: Ghost-ball baseline ray clipped tightly to the playable bed (`T10`!).
    const cbInit = initialBalls.find((b) => b.id === cueBallId);
    if (overlays.showGeometry && cbInit) {
      const phi = (cue.aimDeg * Math.PI) / 180;
      const dirX = Math.cos(phi);
      const dirY = Math.sin(phi);

      let bestT = clipRayToPlayBed(cbInit.x, cbInit.y, dirX, dirY, geom, 2.8);
      let hitBall: TablePresetBall | null = null;
      const minD = 2 * R;
      for (const b of initialBalls) {
        if (b.id === cueBallId) continue;
        const ocX = b.x - cbInit.x;
        const ocY = b.y - cbInit.y;
        const proj = ocX * dirX + ocY * dirY;
        if (proj < -1e-6) continue;
        const perpSq = ocX * ocX + ocY * ocY - proj * proj;
        if (perpSq <= minD * minD) {
          const tHit = Math.max(0, proj - Math.sqrt(Math.max(0, minD * minD - perpSq)));
          if (tHit >= 0 && tHit < bestT) {
            bestT = tHit;
            hitBall = b;
          }
        }
      }

      const endX = cbInit.x + dirX * bestT;
      const endY = cbInit.y + dirY * bestT;
      const aimGeo = new THREE.BufferGeometry().setFromPoints([
        physToThree(cbInit.x, cbInit.y, 0.0032),
        physToThree(endX, endY, 0.0032),
      ]);
      const aimLine = new THREE.Line(
        aimGeo,
        new THREE.LineDashedMaterial({
          color: 0xeef2f7,
          dashSize: 0.032,
          gapSize: 0.022,
          transparent: true,
          opacity: 0.80,
          depthWrite: false,
        }),
      );
      aimLine.computeLineDistances();
      aimLine.renderOrder = 2;
      ctx.overlayGroup.add(aimLine);

      if (hitBall) {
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

        // Crash-test target disc centered cleanly on Ghost Ball (`T7`).
        const ghostDisc = new THREE.Mesh(
          new THREE.CircleGeometry(R * 0.56, 28),
          new THREE.MeshBasicMaterial({
            map: ctx.crashTestTex,
            transparent: true,
            depthWrite: false,
          }),
        );
        ghostDisc.rotation.x = -Math.PI / 2;
        ghostDisc.position.copy(physToThree(endX, endY, 0.0095));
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

        // Ideal center-to-center OB exit ray clipped strictly to the playing bed (`T10`!).
        const nx = (hitBall.x - endX) / minD;
        const ny = (hitBall.y - endY) / minD;
        const obT = clipRayToPlayBed(hitBall.x, hitBall.y, nx, ny, geom, 2.5);
        const obGeo = new THREE.BufferGeometry().setFromPoints([
          physToThree(hitBall.x, hitBall.y, 0.0032),
          physToThree(hitBall.x + nx * obT, hitBall.y + ny * obT, 0.0032),
        ]);
        const obLine = new THREE.Line(
          obGeo,
          new THREE.LineDashedMaterial({
            color: 0xbfdbfe,
            dashSize: 0.028,
            gapSize: 0.02,
            transparent: true,
            opacity: 0.90,
            depthWrite: false,
          }),
        );
        obLine.computeLineDistances();
        obLine.renderOrder = 2;
        ctx.overlayGroup.add(obLine);
      }
    }

    // Independent 90° Tangent Line: linearly interpolated exact collision frame, bed-clipped,
    // resting cleanly above cloth + sharp polyline right-angle bracket (`T10`!).
    if (overlays.showTangent && cbInit) {
      let impactCb: { x: number; y: number } | null = null;
      let impactOb: { x: number; y: number } | null = null;

      const bbEvent = simResult?.events.find(
        (e) => e.kind === 'ball_ball' && (e.ballA === cueBallId || e.ballB === cueBallId),
      );
      if (bbEvent && simResult && simResult.frames.length > 0) {
        const maxIdx = simResult.frames.length - 1;
        const fIdx = Math.min(maxIdx, Math.max(0, bbEvent.time * simResult.sampleHz));
        const i0 = Math.floor(fIdx);
        const i1 = Math.min(maxIdx, i0 + 1);
        const a = fIdx - i0;
        const cbIdx = simResult.ballIds.indexOf(cueBallId);
        const obId = bbEvent.ballA === cueBallId ? bbEvent.ballB : bbEvent.ballA;
        const obIdx = obId !== null ? simResult.ballIds.indexOf(obId) : -1;
        const cb0 = simResult.frames[i0]?.[cbIdx];
        const cb1 = simResult.frames[i1]?.[cbIdx];
        const ob0 = obIdx >= 0 ? simResult.frames[i0]?.[obIdx] : undefined;
        const ob1 = obIdx >= 0 ? simResult.frames[i1]?.[obIdx] : undefined;
        if (cb0 && cb1 && ob0 && ob1) {
          impactCb = {
            x: cb0.pos[0] + (cb1.pos[0] - cb0.pos[0]) * a,
            y: cb0.pos[1] + (cb1.pos[1] - cb0.pos[1]) * a,
          };
          impactOb = {
            x: ob0.pos[0] + (ob1.pos[0] - ob0.pos[0]) * a,
            y: ob0.pos[1] + (ob1.pos[1] - ob0.pos[1]) * a,
          };
        }
      }

      if (!impactCb || !impactOb) {
        const phi = (cue.aimDeg * Math.PI) / 180;
        const dirX = Math.cos(phi);
        const dirY = Math.sin(phi);
        const minD = 2 * R;
        let bestT = 2.8;
        for (const b of initialBalls) {
          if (b.id === cueBallId) continue;
          const ocX = b.x - cbInit.x;
          const ocY = b.y - cbInit.y;
          const proj = ocX * dirX + ocY * dirY;
          if (proj < -1e-6) continue;
          const perpSq = ocX * ocX + ocY * ocY - proj * proj;
          if (perpSq <= minD * minD) {
            const tHit = Math.max(0, proj - Math.sqrt(Math.max(0, minD * minD - perpSq)));
            if (tHit >= 0 && tHit < bestT) {
              bestT = tHit;
              impactCb = { x: cbInit.x + dirX * tHit, y: cbInit.y + dirY * tHit };
              impactOb = { x: b.x, y: b.y };
            }
          }
        }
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
          );
          if (clipped) {
            const yBar = 0.0046;
            const p1 = physToThree(clipped[0].x, clipped[0].y, yBar);
            const p2 = physToThree(clipped[1].x, clipped[1].y, yBar);
            const tanGeo = new THREE.TubeGeometry(new THREE.LineCurve3(p1, p2), 2, 0.0026, 8, false);
            const tanMesh = new THREE.Mesh(
              tanGeo,
              new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.96, depthWrite: false }),
            );
            tanMesh.renderOrder = 2;
            ctx.overlayGroup.add(tanMesh);
          }

          // Sharp joined 90° right-angle bracket polyline (no rounded spline!).
          const sz = 0.036;
          const sqGeo = new THREE.BufferGeometry().setFromPoints([
            physToThree(impactCb.x + nx * sz, impactCb.y + ny * sz, 0.0052),
            physToThree(impactCb.x + nx * sz + tx * sz, impactCb.y + ny * sz + ty * sz, 0.0052),
            physToThree(impactCb.x + tx * sz, impactCb.y + ty * sz, 0.0052),
          ]);
          const sqLine = new THREE.Line(sqGeo, new THREE.LineBasicMaterial({ color: 0x38bdf8 }));
          sqLine.renderOrder = 3;
          ctx.overlayGroup.add(sqLine);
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

  // Camera presets with aspect-ratio-aware fit (`F4`, `T12`!).
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx || cameraPreset === 'free') return;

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

    const cb = initialBalls.find((b) => b.id === cueBallId) ?? { id: 0, x: -0.5, y: 0 };
    const R = DEFAULT_TABLE_GEOMETRY.ballRadius;
    const phi = (cue.aimDeg * Math.PI) / 180;
    const fx = Math.cos(phi);
    const fy = Math.sin(phi);

    if (cameraPreset === 'behind-cue-contact') {
      const rx = Math.sin(phi);
      const ry = -Math.cos(phi);
      const distBack = 0.38; // framed so full elevated spin axle + cuff + arrowhead stay inside viewport!
      const sideOffset = 0.12;
      const elevOffset = Math.sin((cue.elevationDeg * Math.PI) / 180) * 0.20;
      ctx.camera.position.copy(
        physToThree(
          cb.x - fx * distBack + rx * sideOffset,
          cb.y - fy * distBack + ry * sideOffset,
          R + 0.115 + elevOffset,
        ),
      );
      ctx.controls.target.copy(physToThree(cb.x + fx * 0.03, cb.y + fy * 0.03, R + 0.035));
    } else if (cameraPreset === 'behind-cue-follow') {
      ctx.camera.position.copy(physToThree(cb.x - fx * 0.85, cb.y - fy * 0.85, 0.42));
      ctx.controls.target.copy(physToThree(cb.x + fx * 0.65, cb.y + fy * 0.65, 0.02));
    } else if (cameraPreset === 'overhead') {
      const neededY = Math.max(
        2.75,
        (ctx.footprint.outerW * 1.12) / tanH,
        (ctx.footprint.outerH * 1.18) / tanV,
      );
      ctx.camera.position.set(0, neededY, 0.02);
      ctx.controls.target.set(0, 0, 0);
    } else if (cameraPreset === 'rail-low') {
      const neededZ = Math.max(1.75, (ctx.footprint.outerW * 0.72) / tanH);
      ctx.camera.position.set(0.0, 0.28, neededZ);
      ctx.controls.target.set(0.0, 0.04, 0);
    }
    ctx.controls.update();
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
