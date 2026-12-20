import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  CameraPresetId,
  CueShotConfig,
  OverlayFlags,
  TablePresetBall,
} from '../content/schema';
import type { BallFrame, MotionRegime, SimResult } from '../physics/types';
import { DEFAULT_TABLE_GEOMETRY } from '../physics/types';
import { physToThree } from './coords';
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

let cachedCrashTestTex: THREE.CanvasTexture | null = null;
function getCrashTestDiscTexture(): THREE.CanvasTexture {
  if (cachedCrashTestTex) return cachedCrashTestTex;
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
  cachedCrashTestTex = tex;
  return tex;
}

/** Build a custom dark pool-hall PMREM environment with an overhead warm light bar. */
function buildPoolHallEnvironment(pmrem: THREE.PMREMGenerator): THREE.WebGLRenderTarget {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0b0e12);

  // Subtle dark room walls so reflections feel grounded, not sterile white.
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    new THREE.MeshBasicMaterial({ color: 0x151920, side: THREE.DoubleSide }),
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = 2.6;
  envScene.add(ceiling);

  // Classic 3-shade warm overhead billiard light fixture reflection strip.
  const fixtureMat = new THREE.MeshBasicMaterial({ color: 0xfff3dc });
  for (const x of [-0.72, 0, 0.72]) {
    const shade = new THREE.Mesh(new THREE.CircleGeometry(0.28, 24), fixtureMat);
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

  return pmrem.fromScene(envScene, 0.03);
}

/** Build a solid 3D cylindrical/conical arrow (no 1px WebGL ArrowHelper!). */
function buildSolidArrow(color: number, shaftR: number, headR: number, headLen: number): THREE.Group {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(shaftR, shaftR, 1, 12), mat);
  shaft.name = 'shaft';
  const head = new THREE.Mesh(new THREE.ConeGeometry(headR, headLen, 14), mat);
  head.name = 'head';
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

function buildTableGroup(geom = DEFAULT_TABLE_GEOMETRY): THREE.Group {
  const group = new THREE.Group();
  const L = geom.length;
  const W = geom.width;
  const hx = L / 2;
  const hy = W / 2;
  const noseH = geom.cushionNoseHeight;
  const railW = 0.145;
  const railH = 0.044;
  // Corner mouth width is measured diagonally between the two facing noses (`d_c = mouth / sqrt(2)`).
  const cornerGap = geom.cornerPocketMouth * Math.SQRT2;
  const sideGap = geom.sidePocketMouth;

  const clothTex = createClothTexture();
  const walnutTex = createWalnutTexture();

  // Exact playing surface cloth (`MeshPhysicalMaterial` sheen mimics worsted wool).
  const bedClothMat = new THREE.MeshPhysicalMaterial({
    map: clothTex,
    roughness: 0.90,
    metalness: 0.0,
    sheen: 0.32,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color(0x5fa4c2),
  });
  // Sub-rail & cushion cloth shares the exact same Simonis 860 hue.
  const railClothMat = new THREE.MeshPhysicalMaterial({
    color: 0x205c78,
    roughness: 0.88,
    metalness: 0.0,
    sheen: 0.25,
    sheenRoughness: 0.75,
    sheenColor: new THREE.Color(0x5fa4c2),
  });
  const walnutMat = new THREE.MeshPhysicalMaterial({
    map: walnutTex,
    roughness: 0.34,
    metalness: 0.02,
    clearcoat: 0.45,
    clearcoatRoughness: 0.25,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc29e58,
    roughness: 0.32,
    metalness: 0.86,
  });
  const pocketMat = new THREE.MeshStandardMaterial({
    color: 0x090b0d,
    roughness: 0.95,
    metalness: 0.0,
  });
  const diamondMat = new THREE.MeshStandardMaterial({
    color: 0xe2dac6,
    roughness: 0.32,
    metalness: 0.08,
  });
  const skirtMat = new THREE.MeshStandardMaterial({
    color: 0x1e1612,
    roughness: 0.62,
    metalness: 0.06,
  });

  // 1) Structural sub-bed kept strictly under playing bed (`L × W`) so it NEVER covers pocket drop holes!
  const subBed = new THREE.Mesh(new THREE.BoxGeometry(L + 0.04, 0.04, W + 0.04), railClothMat);
  subBed.position.set(0, -0.021, 0);
  subBed.receiveShadow = true;
  group.add(subBed);

  // 2) Exact `L × W` playing-surface cloth plane at `y = 0` — head string & spots align 0.0 mm!
  const playingSurface = new THREE.Mesh(new THREE.PlaneGeometry(L, W), bedClothMat);
  playingSurface.rotation.x = -Math.PI / 2;
  playingSurface.position.set(0, 0, 0);
  playingSurface.receiveShadow = true;
  group.add(playingSurface);

  // 3) Cabinet apron & recessed pedestal legs down to real 32" (0.813 m) floor height!
  const skirt = new THREE.Mesh(
    new THREE.BoxGeometry(L + railW * 2 - 0.04, 0.20, W + railW * 2 - 0.04),
    skirtMat,
  );
  skirt.position.set(0, -0.14, 0);
  skirt.castShadow = true;
  skirt.receiveShadow = true;
  group.add(skirt);

  const legGeo = new THREE.BoxGeometry(0.18, 0.58, 0.34);
  for (const sx of [-0.72, 0.72]) {
    for (const sz of [-0.42, 0.42]) {
      const leg = new THREE.Mesh(legGeo, skirtMat);
      leg.position.set(sx, -0.52, sz);
      leg.castShadow = true;
      leg.receiveShadow = true;
      group.add(leg);
    }
  }

  // 4) Single-piece extruded beveled K-55 cushions (zero coplanar lip seams!).
  const cushionThick = 0.052;
  const longHalf = (L - cornerGap - sideGap) / 2;
  const makeCushionBar = (len: number, facing: 'north' | 'south' | 'east' | 'west'): THREE.Mesh => {
    // 2D cross-section in (depth from back rail toward bed, height Y):
    // Flat back edge against wood (d=0), sloped chamfer down to crisp nose at y=noseH, angled undercut to bed.
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(cushionThick * 0.72, 0);
    shape.lineTo(cushionThick, noseH * 0.88);
    shape.lineTo(cushionThick, noseH);
    shape.lineTo(cushionThick * 0.84, noseH * 1.15);
    shape.lineTo(0, noseH * 1.15);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
    // Extrude runs along +Z with shape X = outward depth, Y = up; center length along Z.
    geo.translate(0, 0, -len / 2);
    // Orient so shape +X (nose) points inward into playing bed.
    if (facing === 'east') {
      // Head rail (x < 0): nose points +X, length along Z.
    } else if (facing === 'west') {
      // Foot rail (x > 0): nose points -X, length along Z.
      geo.rotateY(Math.PI);
    } else if (facing === 'north') {
      // Far rail (z < 0): nose points +Z, length along X.
      geo.rotateY(-Math.PI / 2);
    } else {
      // Near rail (z > 0): nose points -Z, length along X.
      geo.rotateY(Math.PI / 2);
    }
    const mesh = new THREE.Mesh(geo, railClothMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };
  const longCentersX = [-(sideGap / 2 + longHalf / 2), sideGap / 2 + longHalf / 2];
  for (const x of longCentersX) {
    const north = makeCushionBar(longHalf, 'north');
    north.position.set(x, 0, -(hy + cushionThick));
    group.add(north);
    const south = makeCushionBar(longHalf, 'south');
    south.position.set(x, 0, hy + cushionThick);
    group.add(south);
  }
  const shortSpan = W - cornerGap;
  const east = makeCushionBar(shortSpan, 'east');
  east.position.set(-(hx + cushionThick), 0, 0);
  group.add(east);
  const west = makeCushionBar(shortSpan, 'west');
  west.position.set(hx + cushionThick, 0, 0);
  group.add(west);

  // 5) Split walnut outer rails leaving clean side-pocket cutouts!
  const woodOffset = cushionThick + (railW - cushionThick) / 2;
  const woodThick = railW - cushionThick;
  const addWoodRail = (cx: number, cz: number, sx: number, sz: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, railH, sz), walnutMat);
    m.position.set(cx, railH / 2, cz);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  };
  // Split long rails around side pocket mouth.
  const sideWoodGap = sideGap + 0.018;
  const longWoodHalf = (L - cornerGap - sideWoodGap) / 2;
  const longWoodCentersX = [-(sideWoodGap / 2 + longWoodHalf / 2), sideWoodGap / 2 + longWoodHalf / 2];
  for (const x of longWoodCentersX) {
    addWoodRail(x, -(hy + woodOffset), longWoodHalf, woodThick);
    addWoodRail(x, hy + woodOffset, longWoodHalf, woodThick);
  }
  addWoodRail(-(hx + woodOffset), 0, woodThick, W - cornerGap + 0.02);
  addWoodRail(hx + woodOffset, 0, woodThick, W - cornerGap + 0.02);

  // 6) Flush inlaid ivory lozenge diamond sights (zero protruding white specks).
  const diamondGeo = new THREE.CircleGeometry(0.0085, 4);
  diamondGeo.rotateX(-Math.PI / 2);
  const placeDiamond = (x: number, z: number, rotY = 0) => {
    const d = new THREE.Mesh(diamondGeo, diamondMat);
    d.scale.set(0.85, 1, 1.35);
    d.rotation.y = rotY;
    d.position.set(x, railH + 0.0005, z);
    group.add(d);
  };
  for (let i = 1; i <= 7; i++) {
    if (i === 4) continue;
    const x = -hx + (i * L) / 8;
    placeDiamond(x, -(hy + woodOffset), 0);
    placeDiamond(x, hy + woodOffset, 0);
  }
  for (let j = 1; j <= 3; j++) {
    const z = -hy + (j * W) / 4;
    placeDiamond(-(hx + woodOffset), z, Math.PI / 2);
    placeDiamond(hx + woodOffset, z, Math.PI / 2);
  }

  // 7) Clean dark recessed leather pocket holes & corner/side iron trims (zero floating flat washers!).
  const pocketLeatherMat = new THREE.MeshStandardMaterial({
    color: 0x161412,
    roughness: 0.82,
    metalness: 0.08,
  });
  const pocketCoords: Array<[number, number, number, boolean]> = [
    [-hx - 0.015, hy + 0.015, geom.cornerDropRadius, false],
    [0, hy + 0.022, geom.sideDropRadius, true],
    [hx + 0.015, hy + 0.015, geom.cornerDropRadius, false],
    [-hx - 0.015, -hy - 0.015, geom.cornerDropRadius, false],
    [0, -hy - 0.022, geom.sideDropRadius, true],
    [hx + 0.015, -hy - 0.015, geom.cornerDropRadius, false],
  ];
  for (const [px, pz, pr, isSide] of pocketCoords) {
    // Deep matte-black drop hole flush at the slate plane (zero z-fighting!).
    const hole = new THREE.Mesh(new THREE.CircleGeometry(pr, 28), pocketMat);
    hole.rotation.x = -Math.PI / 2;
    hole.position.set(px, 0.0006, pz);
    group.add(hole);

    // Subtle dark recessed cylinder well beneath the cloth.
    const well = new THREE.Mesh(new THREE.CylinderGeometry(pr, pr * 0.85, 0.09, 24), pocketMat);
    well.position.set(px, -0.046, pz);
    group.add(well);

    // World-space outer leather pocket collar + solid outer apron wall so zero floating gap shows!
    const outwardAngle = isSide ? (pz > 0 ? Math.PI * 0.5 : -Math.PI * 0.5) : Math.atan2(pz, px);
    const arcHalf = isSide ? Math.PI * 0.45 : Math.PI * 0.52;
    const arcPts: THREE.Vector3[] = [];
    const lipR = isSide ? pr + 0.008 : pr + 0.010;
    const lipY = railH * 0.80;
    for (let s = 0; s <= 18; s++) {
      const a = outwardAngle - arcHalf + (2 * arcHalf * s) / 18;
      arcPts.push(new THREE.Vector3(px + Math.cos(a) * lipR, lipY, pz + Math.sin(a) * lipR));
    }
    const lipCurve = new THREE.CatmullRomCurve3(arcPts);
    const lipMesh = new THREE.Mesh(
      new THREE.TubeGeometry(lipCurve, 20, 0.014, 10, false),
      pocketLeatherMat,
    );
    lipMesh.castShadow = true;
    group.add(lipMesh);

    // Outer recessed leather backing apron connecting the lip down to the pocket well.
    // Three.js CylinderGeometry measures theta from +Z via (x=sin θ, z=cos θ), so thetaMid = atan2(px, pz).
    const thetaMid = Math.atan2(px, pz);
    const apron = new THREE.Mesh(
      new THREE.CylinderGeometry(lipR, pr * 0.94, lipY + 0.03, 20, 1, true, thetaMid - arcHalf, arcHalf * 2),
      pocketLeatherMat,
    );
    apron.material = pocketLeatherMat.clone();
    (apron.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
    apron.position.set(px, (lipY - 0.03) * 0.5, pz);
    group.add(apron);
  }

  // 8) Subtle brushed corner pocket castings flush on the rail ends.
  const capGeo = new THREE.BoxGeometry(0.088, railH + 0.001, 0.088);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const cap = new THREE.Mesh(capGeo, brassMat);
      cap.position.set(sx * (hx + railW - 0.044), railH / 2, sz * (hy + railW - 0.044));
      cap.castShadow = true;
      group.add(cap);
    }
  }

  return group;
}

/** American pool cue: domed blue-chalked tip, matte ivory phenolic ferrule, maple shaft, linen wrap, walnut butt. */
function buildCueMesh(): THREE.Group {
  const cue = new THREE.Group();
  const mapleTex = createMapleTexture();
  const walnutTex = createWalnutTexture();

  // Domed leather tip dusted with blue chalk.
  const tipGeo = new THREE.SphereGeometry(0.0064, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55);
  tipGeo.rotateX(-Math.PI / 2);
  const tipMat = new THREE.MeshStandardMaterial({ color: 0x3b76a8, roughness: 0.95 });
  const tip = new THREE.Mesh(tipGeo, tipMat);
  tip.position.z = 0.003;
  cue.add(tip);

  // Matte ivory phenolic ferrule (American pool, NOT brass snooker ferrule!).
  const ferruleGeo = new THREE.CylinderGeometry(0.0064, 0.0066, 0.026, 20);
  ferruleGeo.rotateX(Math.PI / 2);
  const ferruleMat = new THREE.MeshStandardMaterial({ color: 0xede6d6, roughness: 0.42, metalness: 0.0 });
  const ferrule = new THREE.Mesh(ferruleGeo, ferruleMat);
  ferrule.position.z = 0.019;
  cue.add(ferrule);

  const shaftGeo = new THREE.CylinderGeometry(0.0066, 0.0105, 0.72, 20);
  shaftGeo.rotateX(Math.PI / 2);
  const shaftMat = new THREE.MeshStandardMaterial({ map: mapleTex, roughness: 0.34 });
  const shaft = new THREE.Mesh(shaftGeo, shaftMat);
  shaft.position.z = 0.032 + 0.36;
  shaft.castShadow = true;
  cue.add(shaft);

  // Joint collar.
  const collarGeo = new THREE.CylinderGeometry(0.0108, 0.0108, 0.022, 20);
  collarGeo.rotateX(Math.PI / 2);
  const collar = new THREE.Mesh(collarGeo, new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.25 }));
  collar.position.z = 0.76;
  cue.add(collar);

  const buttForeGeo = new THREE.CylinderGeometry(0.0108, 0.0128, 0.28, 20);
  buttForeGeo.rotateX(Math.PI / 2);
  const buttMat = new THREE.MeshPhysicalMaterial({ map: walnutTex, roughness: 0.24, clearcoat: 0.6 });
  const buttFore = new THREE.Mesh(buttForeGeo, buttMat);
  buttFore.position.z = 0.77 + 0.14;
  buttFore.castShadow = true;
  cue.add(buttFore);

  // Black Irish linen wrap.
  const wrapGeo = new THREE.CylinderGeometry(0.0128, 0.0144, 0.30, 20);
  wrapGeo.rotateX(Math.PI / 2);
  const wrap = new THREE.Mesh(wrapGeo, new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.88 }));
  wrap.position.z = 1.05 + 0.15;
  wrap.castShadow = true;
  cue.add(wrap);

  const buttEndGeo = new THREE.CylinderGeometry(0.0144, 0.0155, 0.14, 20);
  buttEndGeo.rotateX(Math.PI / 2);
  const buttEnd = new THREE.Mesh(buttEndGeo, buttMat);
  buttEnd.position.z = 1.35 + 0.07;
  cue.add(buttEnd);

  return cue;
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
    ballsGroup: THREE.Group;
    ballMeshes: Map<number, THREE.Mesh>;
    ballQuats: Map<number, THREE.Quaternion>;
    contactShadows: Map<number, THREE.Mesh>;
    cueMesh: THREE.Group;
    contactMarker: THREE.Group;
    spinGroup: THREE.Group;
    overlayGroup: THREE.Group;
    velArrow: THREE.Group;
    spinArrow: THREE.Group;
    obVelArrow: THREE.Group;
    obSpinArrow: THREE.Group;
    obSpinGroup: THREE.Group;
    lastTime: number;
    lastResultId: SimResult | null;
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
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    // Transparent scene so the CSS Mix A blueprint drafting grid wraps behind the photoreal 3D table.
    scene.background = null;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = buildPoolHallEnvironment(pmrem);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.85;

    const camera = new THREE.PerspectiveCamera(42, (el.clientWidth || 800) / (el.clientHeight || 500), 0.01, 20);
    camera.position.set(0, 2.35, 1.55);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.minDistance = 0.14;
    controls.maxDistance = 6.5;
    controls.target.set(0, 0.02, 0);
    // Only flip camera preset to 'free' on actual orbit drag (>5 px) or wheel zoom —
    // NOT on a simple click in Calculators!
    const onWheel = () => onUserOrbitRef.current();
    renderer.domElement.addEventListener('wheel', onWheel, { passive: true });

    // Authentic overhead 3-fixture pool-room lighting.
    scene.add(new THREE.AmbientLight(0xd5e2f0, 0.32));

    const key = new THREE.DirectionalLight(0xfff1dc, 2.15);
    key.position.set(0.10, 2.35, 0.25);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -1.6;
    key.shadow.camera.right = 1.6;
    key.shadow.camera.top = 0.95;
    key.shadow.camera.bottom = -0.95;
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 4.5;
    key.shadow.bias = -0.0004;
    key.shadow.radius = 3.0;
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x9bc0e8, 0.45);
    rim.position.set(-1.4, 1.1, -1.2);
    scene.add(rim);

    // Transparent shadow catcher beneath pedestal legs so the blueprint grid remains visible!
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.ShadowMaterial({ color: 0x031120, opacity: 0.44 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.813;
    floor.receiveShadow = true;
    scene.add(floor);

    scene.add(buildTableGroup());

    const ballsGroup = new THREE.Group();
    scene.add(ballsGroup);

    const cueMesh = buildCueMesh();
    scene.add(cueMesh);

    // Glowing 3D contact-point bullseye lying flush on the cue ball surface.
    const contactMarker = new THREE.Group();
    const cmRing = new THREE.Mesh(
      new THREE.RingGeometry(0.0038, 0.0060, 28),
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
    scene.add(contactMarker);

    // Subtle curved spin-direction cuff wrapped right around the orange spin-axis ARROW shaft
    // (NOT crowding the cue ball itself!).
    const spinGroup = new THREE.Group();
    const arcSpan = Math.PI * 1.45;
    const loopR = 0.019;
    const loopMat = new THREE.MeshBasicMaterial({
      color: 0xff9b42,
      transparent: true,
      opacity: 0.85,
    });
    const loopMesh = new THREE.Mesh(new THREE.TorusGeometry(loopR, 0.0014, 10, 28, arcSpan), loopMat);
    const headMesh = new THREE.Mesh(new THREE.ConeGeometry(0.0042, 0.010, 12), loopMat);
    headMesh.position.set(Math.cos(arcSpan) * loopR, Math.sin(arcSpan) * loopR, 0);
    headMesh.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(-Math.sin(arcSpan), Math.cos(arcSpan), 0).normalize(),
    );
    spinGroup.add(loopMesh, headMesh);
    spinGroup.visible = false;
    scene.add(spinGroup);

    const overlayGroup = new THREE.Group();
    scene.add(overlayGroup);

    const velArrow = buildSolidArrow(0x26e0cc, 0.0036, 0.011, 0.036);
    const spinArrow = buildSolidArrow(0xff7b12, 0.0032, 0.0095, 0.030);
    const obVelArrow = buildSolidArrow(0x26e0cc, 0.0032, 0.010, 0.032);
    const obSpinArrow = buildSolidArrow(0xff7b12, 0.0028, 0.0085, 0.026);
    const obSpinGroup = spinGroup.clone();
    velArrow.visible = false;
    spinArrow.visible = false;
    obVelArrow.visible = false;
    obSpinArrow.visible = false;
    obSpinGroup.visible = false;
    scene.add(velArrow, spinArrow, obVelArrow, obSpinArrow, obSpinGroup);

    sceneRef.current = {
      renderer,
      scene,
      camera,
      controls,
      ballsGroup,
      ballMeshes: new Map(),
      ballQuats: new Map(),
      contactShadows: new Map(),
      cueMesh,
      contactMarker,
      spinGroup,
      overlayGroup,
      velArrow,
      spinArrow,
      obVelArrow,
      obSpinArrow,
      obSpinGroup,
      lastTime: 0,
      lastResultId: null,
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

    // Click-to-pick raycasting (distinguishes clean click from orbit drag!).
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

      // 1) Check ball hits first (most specific).
      if (cbs.onPickBall && sceneRef.current) {
        const meshes = Array.from(sceneRef.current.ballMeshes.entries()).map(([id, m]) => ({ id, m }));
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

      // 2) Intersect the horizontal playing plane (y = 0) for pockets, walls, or spots.
      const pt = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(bedPlane, pt)) return;
      const px = pt.x;
      const py = -pt.z; // Convert back to Physics coords.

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

    return () => {
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerup', onUp);
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      envRT.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === el) {
        el.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
    };
  }, []);

  // Sync balls, contact shadows, quaternions, cue stick, contact marker, and vectors.
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const R = DEFAULT_TABLE_GEOMETRY.ballRadius;

    const activeIds = new Set(initialBalls.map((b) => b.id));
    for (const [id, mesh] of ctx.ballMeshes) {
      if (!activeIds.has(id)) {
        ctx.ballsGroup.remove(mesh);
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
        ctx.ballMeshes.delete(id);
        ctx.ballQuats.delete(id);
        const sh = ctx.contactShadows.get(id);
        if (sh) {
          ctx.ballsGroup.remove(sh);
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
        ctx.ballQuats.set(b.id, new THREE.Quaternion());

        // Crisp subtle ambient contact shadow grounding every ball firmly on the cloth!
        const sh = new THREE.Mesh(
          new THREE.CircleGeometry(R * 0.92, 24),
          new THREE.MeshBasicMaterial({
            color: 0x05090d,
            transparent: true,
            opacity: 0.36,
            depthWrite: false,
          }),
        );
        sh.rotation.x = -Math.PI / 2;
        sh.position.y = 0.0008;
        ctx.ballsGroup.add(sh);
        ctx.contactShadows.set(b.id, sh);
      }
    }

    const getFrameAt = (t: number): Map<number, BallFrame> => {
      const map = new Map<number, BallFrame>();
      if (!simResult || simResult.frames.length === 0) return map;
      const maxIdx = simResult.frames.length - 1;
      // R3-9: snap directly to the final sample at totalTime so float drift never stops 1 frame short.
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
        map.set(a.id, {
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
      return map;
    };

    const showSim = simResult && (isPlaying || playTime > 0.0005);
    const frameMap = showSim ? getFrameAt(playTime) : null;

    if (ctx.lastResultId !== simResult || playTime <= 0.0005) {
      for (const q of ctx.ballQuats.values()) q.identity();
      ctx.lastTime = 0;
      ctx.lastResultId = simResult;
    }

    const dt = playTime - ctx.lastTime;
    const integratesSpin = showSim && Math.abs(dt) > 0 && Math.abs(dt) < 0.25;
    if (showSim && Math.abs(dt) >= 0.25 && simResult) {
      const subStep = Math.max(1 / 60, playTime / 180);
      for (const q of ctx.ballQuats.values()) q.identity();
      const dq = new THREE.Quaternion();
      const axis = new THREE.Vector3();
      for (let tt = 0; tt < playTime; tt += subStep) {
        const step = Math.min(subStep, playTime - tt);
        const fm = getFrameAt(tt);
        for (const [id, bf] of fm) {
          const q = ctx.ballQuats.get(id);
          if (!q) continue;
          const wx = bf.omega[0];
          const wy = bf.omega[2];
          const wz = -bf.omega[1];
          const wmag = Math.hypot(wx, wy, wz);
          if (wmag > 1e-4) {
            axis.set(wx / wmag, wy / wmag, wz / wmag);
            dq.setFromAxisAngle(axis, wmag * step);
            q.premultiply(dq);
          }
        }
      }
    }
    ctx.lastTime = playTime;

    const dq = new THREE.Quaternion();
    const axis = new THREE.Vector3();
    for (const b of initialBalls) {
      const mesh = ctx.ballMeshes.get(b.id);
      const sh = ctx.contactShadows.get(b.id);
      if (!mesh || !sh) continue;
      if (frameMap && frameMap.has(b.id)) {
        const bf = frameMap.get(b.id)!;
        if (bf.pocketId !== null) {
          mesh.visible = false;
          sh.visible = false;
          continue;
        }
        mesh.visible = true;
        sh.visible = true;
        physToThree(bf.pos[0], bf.pos[1], bf.pos[2], mesh.position);
        sh.position.set(mesh.position.x, 0.0008, mesh.position.z);
        const lift = Math.max(0, bf.pos[2] - R);
        const scale = Math.max(0.45, 1.0 - lift * 2.2);
        sh.scale.setScalar(scale);
        const q = ctx.ballQuats.get(b.id)!;
        if (integratesSpin) {
          const wx = bf.omega[0];
          const wy = bf.omega[2];
          const wz = -bf.omega[1];
          const wmag = Math.hypot(wx, wy, wz);
          if (wmag > 1e-4) {
            axis.set(wx / wmag, wy / wmag, wz / wmag);
            dq.setFromAxisAngle(axis, wmag * dt);
            q.premultiply(dq);
          }
        }
        mesh.quaternion.copy(q);
      } else {
        mesh.visible = true;
        sh.visible = true;
        physToThree(b.x, b.y, b.z ?? R, mesh.position);
        sh.position.set(mesh.position.x, 0.0008, mesh.position.z);
        sh.scale.setScalar(1);
        mesh.quaternion.identity();
      }
    }

    const cbInit = initialBalls.find((b) => b.id === cueBallId);
    const showCue = Boolean(cbInit) && !showSim;
    ctx.cueMesh.visible = showCue;
    ctx.contactMarker.visible = showCue;
    if (showCue && cbInit) {
      const phi = (cue.aimDeg * Math.PI) / 180;
      const theta = (Math.max(0, Math.min(82, cue.elevationDeg)) * Math.PI) / 180;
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
      if (rho2 > 0.96) {
        const s = Math.sqrt(0.96 / rho2);
        a *= s;
        b *= s;
      }
      const c = Math.sqrt(Math.max(1e-4, 1 - a * a - b * b));
      const contactPhys = new THREE.Vector3()
        .addScaledVector(rCue, a * R)
        .addScaledVector(uCue, b * R)
        .addScaledVector(dCue, -c * R);
      const cbCenter = new THREE.Vector3(cbInit.x, cbInit.y, cbInit.z ?? R);
      const tipPhys = cbCenter.clone().add(contactPhys).addScaledVector(dCue, -(0.046 + strokePullback));
      ctx.cueMesh.position.copy(physToThree(tipPhys.x, tipPhys.y, tipPhys.z));
      const backPoint = tipPhys.clone().addScaledVector(dCue, -1.0);
      ctx.cueMesh.lookAt(physToThree(backPoint.x, backPoint.y, backPoint.z));

      // Place glowing 3D contact bullseye right on the cue ball surface.
      const surfacePhys = cbCenter.clone().add(contactPhys.clone().multiplyScalar(1.018));
      const normalPhys = contactPhys.clone().normalize();
      ctx.contactMarker.position.copy(physToThree(surfacePhys.x, surfacePhys.y, surfacePhys.z));
      ctx.contactMarker.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 0, 1),
        physToThree(normalPhys.x, normalPhys.y, normalPhys.z).normalize(),
      );
      const ringObj = ctx.contactMarker.getObjectByName('cmRing') as THREE.Mesh | undefined;
      if (ringObj && ringObj.material instanceof THREE.MeshBasicMaterial) {
        ringObj.material.color.setHex(simResult?.impact.miscued ? 0xef4444 : 0x26e0cc);
      }
    }

    const cbFrame = frameMap?.get(cueBallId);
    if (overlays.showVectors && cbFrame && cbFrame.pocketId === null) {
      const origin = physToThree(cbFrame.pos[0], cbFrame.pos[1], cbFrame.pos[2]);
      const vThree = physToThree(cbFrame.vel[0], cbFrame.vel[1], cbFrame.vel[2]);
      const vMag = vThree.length();
      if (vMag > 0.05) {
        ctx.velArrow.visible = true;
        updateSolidArrow(ctx.velArrow, origin, vThree, Math.min(0.60, 0.11 + vMag * 0.12));
      } else {
        ctx.velArrow.visible = false;
      }
      const wThree = physToThree(cbFrame.omega[0], cbFrame.omega[1], cbFrame.omega[2]);
      const wMag = wThree.length();
      if (wMag > 1.0) {
        const wDir = wThree.clone().normalize();
        const arrowLen = Math.min(0.28, 0.095 + wMag * 0.0024);
        ctx.spinArrow.visible = true;
        updateSolidArrow(ctx.spinArrow, origin, wDir, arrowLen);
        // Position the subtle rotation cuff partway down the ARROW SHAFT (away from the ball!).
        ctx.spinGroup.visible = true;
        ctx.spinGroup.position.copy(origin).addScaledVector(wDir, arrowLen * 0.56);
        ctx.spinGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), wDir);
      } else {
        ctx.spinArrow.visible = false;
        ctx.spinGroup.visible = false;
      }
    } else {
      ctx.velArrow.visible = false;
      ctx.spinArrow.visible = false;
      ctx.spinGroup.visible = false;
    }

    // Object ball vectors ONLY for the single selected target ball (never cluttering all balls!).
    const targetFrame =
      highlightBallId !== null && highlightBallId !== undefined ? frameMap?.get(highlightBallId) : undefined;
    if (overlays.showVectors && targetFrame && targetFrame.pocketId === null) {
      const origin = physToThree(targetFrame.pos[0], targetFrame.pos[1], targetFrame.pos[2]);
      const vThree = physToThree(targetFrame.vel[0], targetFrame.vel[1], targetFrame.vel[2]);
      const vMag = vThree.length();
      if (vMag > 0.05) {
        ctx.obVelArrow.visible = true;
        updateSolidArrow(ctx.obVelArrow, origin, vThree, Math.min(0.55, 0.10 + vMag * 0.11));
      } else {
        ctx.obVelArrow.visible = false;
      }
      const wThree = physToThree(targetFrame.omega[0], targetFrame.omega[1], targetFrame.omega[2]);
      const wMag = wThree.length();
      if (wMag > 1.0) {
        const wDir = wThree.clone().normalize();
        const arrowLen = Math.min(0.24, 0.085 + wMag * 0.0022);
        ctx.obSpinArrow.visible = true;
        updateSolidArrow(ctx.obSpinArrow, origin, wDir, arrowLen);
        ctx.obSpinGroup.visible = true;
        ctx.obSpinGroup.position.copy(origin).addScaledVector(wDir, arrowLen * 0.56);
        ctx.obSpinGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), wDir);
      } else {
        ctx.obSpinArrow.visible = false;
        ctx.obSpinGroup.visible = false;
      }
    } else {
      ctx.obVelArrow.visible = false;
      ctx.obSpinArrow.visible = false;
      ctx.obSpinGroup.visible = false;
    }
  }, [initialBalls, cueBallId, cue, simResult, playTime, isPlaying, overlays.showVectors, strokePullback, highlightBallId]);

  // Rebuild sharp layered 3D overlays (strict ascending Y, proper GPU disposal!).
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    while (ctx.overlayGroup.children.length > 0) {
      const child = ctx.overlayGroup.children.pop()!;
      ctx.overlayGroup.remove(child);
      if ('geometry' in child && child.geometry instanceof THREE.BufferGeometry) child.geometry.dispose();
      if ('material' in child) {
        const mat = child.material as THREE.Material | THREE.Material[];
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      }
    }

    const R = DEFAULT_TABLE_GEOMETRY.ballRadius;

    // Layer 1: Bold 3D physics trajectory tubes with STRICT ascending Y per sequential segment
    // so outbound shots, sliding->rolling seams, and straight rail rebounds NEVER z-fight!
    if (overlays.showPath && simResult && simResult.frames.length > 1) {
      for (let bi = 0; bi < simResult.ballIds.length; bi++) {
        const isCB = simResult.ballIds[bi] === cueBallId;
        const baseTubeR = isCB ? 0.0044 : 0.0034;
        let runPoints: THREE.Vector3[] = [];
        let runRegime: MotionRegime = simResult.frames[0][bi]?.regime ?? 'stationary';
        let segmentIdx = 0;

        const flush = (segIdx: number) => {
          const dedup: THREE.Vector3[] = [];
          for (const p of runPoints) {
            if (dedup.length === 0 || p.distanceToSquared(dedup[dedup.length - 1]) > 4e-5) {
              dedup.push(p);
            }
          }
          if (dedup.length >= 2) {
            // Strictly stagger each sequential segment in Y & slightly tighten later rebounds
            // so overlapping forward/backward paths layer cleanly with zero z-fighting!
            const layerY = (isCB ? 0.0048 : 0.0042) + Math.min(segIdx, 8) * 0.0022;
            const elevated = dedup.map((p) => {
              const copy = p.clone();
              if (copy.y <= R + 0.001) copy.y = layerY;
              return copy;
            });
            const curve = new THREE.CatmullRomCurve3(elevated);
            const segs = Math.min(180, Math.max(4, elevated.length * 2));
            const r = segIdx === 0 ? baseTubeR : Math.max(0.0022, baseTubeR - segIdx * 0.0005);
            const geo = new THREE.TubeGeometry(curve, segs, r, 8, false);
            const mat = new THREE.MeshBasicMaterial({
              color: isCB ? REGIME_COLORS[runRegime] : 0xe8b923,
              transparent: true,
              opacity: isCB ? (segIdx === 0 ? 0.96 : 0.78) : 0.88,
            });
            ctx.overlayGroup.add(new THREE.Mesh(geo, mat));
          }
        };

        for (let fi = 0; fi < simResult.frames.length; fi++) {
          const bf = simResult.frames[fi][bi];
          if (!bf || bf.pocketId !== null) break;
          const pt = physToThree(bf.pos[0], bf.pos[1], bf.pos[2]);
          if (bf.regime !== runRegime && runPoints.length > 0) {
            flush(segmentIdx);
            segmentIdx += 1;
            runPoints = [runPoints[runPoints.length - 1].clone(), pt];
            runRegime = bf.regime;
          } else {
            runPoints.push(pt);
          }
        }
        flush(segmentIdx);

        // Prop 6: Crash-test target disc at cue ball's first sliding -> rolling transition point.
        if (isCB) {
          for (let fi = 1; fi < simResult.frames.length; fi++) {
            const prev = simResult.frames[fi - 1][bi];
            const curr = simResult.frames[fi][bi];
            if (!prev || !curr || curr.pocketId !== null) break;
            if (prev.regime === 'sliding' && curr.regime === 'rolling') {
              const disc = new THREE.Mesh(
                new THREE.CircleGeometry(R * 0.62, 24),
                new THREE.MeshBasicMaterial({
                  map: getCrashTestDiscTexture(),
                  transparent: true,
                  depthWrite: false,
                }),
              );
              disc.rotation.x = -Math.PI / 2;
              disc.position.copy(physToThree(curr.pos[0], curr.pos[1], 0.0068));
              ctx.overlayGroup.add(disc);
              break;
            }
          }
        }
      }
    }

    // Highlight rings for Calculator picking (target ball, target pocket, target wall, target cloth spot).
    const geom = DEFAULT_TABLE_GEOMETRY;
    const hx = geom.length / 2;
    const hy = geom.width / 2;
    if (highlightBallId !== null && highlightBallId !== undefined) {
      const hb = initialBalls.find((b) => b.id === highlightBallId);
      if (hb) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(R * 1.15, R * 1.48, 32),
          new THREE.MeshBasicMaterial({ color: 0xf5821f, side: THREE.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.copy(physToThree(hb.x, hb.y, 0.004));
        ctx.overlayGroup.add(ring);
      }
    }
    if (highlightPocketId !== null && highlightPocketId !== undefined) {
      const pCoords: Array<[number, number, number]> = [
        [0, -hx - 0.015, -hy - 0.015],
        [1, 0, -hy - 0.022],
        [2, hx + 0.015, -hy - 0.015],
        [3, -hx - 0.015, hy + 0.015],
        [4, 0, hy + 0.022],
        [5, hx + 0.015, hy + 0.015],
      ];
      const hit = pCoords.find(([id]) => id === highlightPocketId);
      if (hit) {
        const isSide = hit[0] === 1 || hit[0] === 4;
        const pRad = isSide ? geom.sideDropRadius : geom.cornerDropRadius;
        const pRing = new THREE.Mesh(
          new THREE.RingGeometry(pRad * 0.95, pRad * 1.32, 32),
          new THREE.MeshBasicMaterial({ color: 0x26e0cc, side: THREE.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false }),
        );
        pRing.rotation.x = -Math.PI / 2;
        pRing.position.copy(physToThree(hit[1], hit[2], 0.0045));
        ctx.overlayGroup.add(pRing);
      }
    }
    if (highlightWall) {
      const p1 =
        highlightWall === 'top'
          ? physToThree(-hx, hy, 0.028)
          : highlightWall === 'bottom'
            ? physToThree(-hx, -hy, 0.028)
            : highlightWall === 'foot'
              ? physToThree(hx, -hy, 0.028)
              : physToThree(-hx, -hy, 0.028);
      const p2 =
        highlightWall === 'top'
          ? physToThree(hx, hy, 0.028)
          : highlightWall === 'bottom'
            ? physToThree(hx, -hy, 0.028)
            : highlightWall === 'foot'
              ? physToThree(hx, hy, 0.028)
              : physToThree(-hx, hy, 0.028);
      const wGeo = new THREE.TubeGeometry(new THREE.LineCurve3(p1, p2), 2, 0.006, 8, false);
      ctx.overlayGroup.add(new THREE.Mesh(wGeo, new THREE.MeshBasicMaterial({ color: 0xfacc15 })));
    }
    if (targetSpot) {
      const tRing = new THREE.Mesh(
        new THREE.RingGeometry(R * 0.85, R * 1.25, 32),
        new THREE.MeshBasicMaterial({ color: 0x26e0cc, side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthWrite: false }),
      );
      tRing.rotation.x = -Math.PI / 2;
      tRing.position.copy(physToThree(targetSpot.x, targetSpot.y, 0.0042));
      ctx.overlayGroup.add(tRing);
    }

    // Layer 2 (y=0.002–0.0035): Geometric baseline + translucent 3D ghost ball + 90° tangent bar.
    const cbInit = initialBalls.find((b) => b.id === cueBallId);
    if (overlays.showGeometry && cbInit) {
      const phi = (cue.aimDeg * Math.PI) / 180;
      const dirX = Math.cos(phi);
      const dirY = Math.sin(phi);

      // Clamp ray cleanly to the table cushion rectangle so dashed aim never leaves the cloth.
      let maxT = 2.6;
      const rxBound = hx - R;
      const ryBound = hy - R;
      if (dirX > 1e-6) maxT = Math.min(maxT, (rxBound - cbInit.x) / dirX);
      else if (dirX < -1e-6) maxT = Math.min(maxT, (-rxBound - cbInit.x) / dirX);
      if (dirY > 1e-6) maxT = Math.min(maxT, (ryBound - cbInit.y) / dirY);
      else if (dirY < -1e-6) maxT = Math.min(maxT, (-ryBound - cbInit.y) / dirY);
      let bestT = Math.max(0.05, maxT);
      let hitBall: TablePresetBall | null = null;
      const minD = 2 * R;
      for (const b of initialBalls) {
        if (b.id === cueBallId) continue;
        const ocX = b.x - cbInit.x;
        const ocY = b.y - cbInit.y;
        const proj = ocX * dirX + ocY * dirY;
        if (proj <= 0) continue;
        const perpSq = ocX * ocX + ocY * ocY - proj * proj;
        if (perpSq <= minD * minD) {
          const tHit = proj - Math.sqrt(Math.max(0, minD * minD - perpSq));
          if (tHit > 0 && tHit < bestT) {
            bestT = tHit;
            hitBall = b;
          }
        }
      }

      const endX = cbInit.x + dirX * bestT;
      const endY = cbInit.y + dirY * bestT;
      const aimGeo = new THREE.BufferGeometry().setFromPoints([
        physToThree(cbInit.x, cbInit.y, 0.003),
        physToThree(endX, endY, 0.003),
      ]);
      const aimLine = new THREE.Line(
        aimGeo,
        new THREE.LineDashedMaterial({
          color: 0xeef2f7,
          dashSize: 0.032,
          gapSize: 0.022,
          transparent: true,
          opacity: 0.78,
        }),
      );
      aimLine.computeLineDistances();
      ctx.overlayGroup.add(aimLine);

      if (hitBall) {
        // Ground ghost ring (y=0.0035, depthWrite false) + subtle translucent 3D ghost sphere!
        const ghostRing = new THREE.Mesh(
          new THREE.RingGeometry(R * 0.88, R * 1.0, 32),
          new THREE.MeshBasicMaterial({
            color: 0xffd200,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.85,
            depthWrite: false,
          }),
        );
        ghostRing.rotation.x = -Math.PI / 2;
        ghostRing.position.copy(physToThree(endX, endY, 0.0035));
        ctx.overlayGroup.add(ghostRing);

        // Prop 6: Crash-test target disc at the Ghost Ball contact center!
        const ghostDisc = new THREE.Mesh(
          new THREE.CircleGeometry(R * 0.56, 24),
          new THREE.MeshBasicMaterial({
            map: getCrashTestDiscTexture(),
            transparent: true,
            depthWrite: false,
          }),
        );
        ghostDisc.rotation.x = -Math.PI / 2;
        ghostDisc.position.copy(physToThree(endX, endY, 0.0038));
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
        ctx.overlayGroup.add(ghostSphere);

        // Ideal center-to-center OB exit line (dashed crisp light-blue).
        const nx = (hitBall.x - endX) / minD;
        const ny = (hitBall.y - endY) / minD;
        const obGeo = new THREE.BufferGeometry().setFromPoints([
          physToThree(hitBall.x, hitBall.y, 0.003),
          physToThree(hitBall.x + nx * 0.9, hitBall.y + ny * 0.9, 0.003),
        ]);
        const obLine = new THREE.Line(
          obGeo,
          new THREE.LineDashedMaterial({
            color: 0xbfdbfe,
            dashSize: 0.028,
            gapSize: 0.02,
            transparent: true,
            opacity: 0.88,
          }),
        );
        obLine.computeLineDistances();
        ctx.overlayGroup.add(obLine);

        // 90° Tangent bar now renders independently of `showGeometry` below!
      }
    }

    // Independent 90° Tangent Line (works even when Geometry is OFF, prefers real simulated impact!).
    if (overlays.showTangent && cbInit) {
      let impactCb: { x: number; y: number } | null = null;
      let impactOb: { x: number; y: number } | null = null;

      // 1) Prefer actual first simulated ball_ball collision involving cue ball.
      const bbEvent = simResult?.events.find(
        (e) => e.kind === 'ball_ball' && (e.ballA === cueBallId || e.ballB === cueBallId),
      );
      if (bbEvent && simResult) {
        const idx = Math.min(
          simResult.frames.length - 1,
          Math.max(0, Math.floor(bbEvent.time * simResult.sampleHz)),
        );
        const cbIdx = simResult.ballIds.indexOf(cueBallId);
        const obId = bbEvent.ballA === cueBallId ? bbEvent.ballB : bbEvent.ballA;
        const obIdx = obId !== null ? simResult.ballIds.indexOf(obId) : -1;
        const cbf = simResult.frames[idx]?.[cbIdx];
        const obf = obIdx >= 0 ? simResult.frames[idx]?.[obIdx] : undefined;
        if (cbf && obf) {
          impactCb = { x: cbf.pos[0], y: cbf.pos[1] };
          impactOb = { x: obf.pos[0], y: obf.pos[1] };
        }
      }

      // 2) Fallback: geometric raycast against nearest object ball.
      if (!impactCb || !impactOb) {
        const phi = (cue.aimDeg * Math.PI) / 180;
        const dirX = Math.cos(phi);
        const dirY = Math.sin(phi);
        const minD = 2 * R;
        let bestT = 2.6;
        for (const b of initialBalls) {
          if (b.id === cueBallId) continue;
          const ocX = b.x - cbInit.x;
          const ocY = b.y - cbInit.y;
          const proj = ocX * dirX + ocY * dirY;
          if (proj <= 0) continue;
          const perpSq = ocX * ocX + ocY * ocY - proj * proj;
          if (perpSq <= minD * minD) {
            const tHit = proj - Math.sqrt(Math.max(0, minD * minD - perpSq));
            if (tHit > 0 && tHit < bestT) {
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
          const yBar = 0.0028;
          const p1 = physToThree(impactCb.x - tx * 0.65, impactCb.y - ty * 0.65, yBar);
          const p2 = physToThree(impactCb.x + tx * 0.65, impactCb.y + ty * 0.65, yBar);
          const tanGeo = new THREE.TubeGeometry(new THREE.LineCurve3(p1, p2), 2, 0.0038, 8, false);
          ctx.overlayGroup.add(
            new THREE.Mesh(
              tanGeo,
              new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.96 }),
            ),
          );
          // Crisp 90° right-angle corner bracket so learners instantly see WHY it's perpendicular!
          const sz = 0.036;
          const sqPts = [
            physToThree(impactCb.x + nx * sz, impactCb.y + ny * sz, yBar + 0.001),
            physToThree(impactCb.x + nx * sz + tx * sz, impactCb.y + ny * sz + ty * sz, yBar + 0.001),
            physToThree(impactCb.x + tx * sz, impactCb.y + ty * sz, yBar + 0.001),
          ];
          const sqGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(sqPts, false, 'catmullrom', 0.0), 8, 0.0022, 6, false);
          ctx.overlayGroup.add(new THREE.Mesh(sqGeo, new THREE.MeshBasicMaterial({ color: 0x38bdf8 })));
        }
      }
    }
  }, [
    initialBalls,
    cueBallId,
    cue.aimDeg,
    simResult,
    overlays,
    highlightBallId,
    highlightPocketId,
    highlightWall,
    targetSpot,
  ]);

  // Camera presets (over-the-shoulder Contact view keeps cue ball & bullseye completely unobstructed!).
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx || cameraPreset === 'free') return;

    if (hubHero) {
      ctx.camera.position.set(-1.32, 1.86, 2.95);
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
      const distBack = 0.21;
      const sideOffset = 0.095;
      const elevOffset = Math.sin((cue.elevationDeg * Math.PI) / 180) * 0.16;
      ctx.camera.position.copy(
        physToThree(
          cb.x - fx * distBack + rx * sideOffset,
          cb.y - fy * distBack + ry * sideOffset,
          R + 0.072 + elevOffset,
        ),
      );
      ctx.controls.target.copy(physToThree(cb.x - fx * 0.015, cb.y - fy * 0.015, R + 0.002));
    } else if (cameraPreset === 'behind-cue-follow') {
      ctx.camera.position.copy(physToThree(cb.x - fx * 0.85, cb.y - fy * 0.85, 0.42));
      ctx.controls.target.copy(physToThree(cb.x + fx * 0.65, cb.y + fy * 0.65, 0.02));
    } else if (cameraPreset === 'overhead') {
      ctx.camera.position.set(0, 2.75, 0.02);
      ctx.controls.target.set(0, 0, 0);
    } else if (cameraPreset === 'rail-low') {
      ctx.camera.position.set(0.05, 0.20, 1.38);
      ctx.controls.target.set(0.05, 0.04, 0);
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
