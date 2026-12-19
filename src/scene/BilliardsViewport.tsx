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
  onUserOrbit: () => void;
  overlays: OverlayFlags;
  strokePullback: number;
}

const REGIME_COLORS: Record<MotionRegime, number> = {
  sliding: 0xff7b12,   // Bright signal orange
  rolling: 0x26e0cc,   // High-contrast electric teal
  airborne: 0xfacc15,  // Amber gold
  spinning: 0x9aa2ad,
  stationary: 0x64748b,
  pocketed: 0x334155,
};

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
  const cornerGap = geom.cornerPocketMouth;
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

  // 1) Structural sub-bed extending slightly under rails (solid matching cloth color).
  const subBed = new THREE.Mesh(new THREE.BoxGeometry(L + 0.22, 0.04, W + 0.22), railClothMat);
  subBed.position.set(0, -0.0205, 0);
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

  // 4) Extruded beveled K-55 cushion profiles (same Simonis 860 cloth color!).
  const cushionThick = 0.052;
  const longHalf = (L - cornerGap - sideGap) / 2;
  const addCushion = (cx: number, cz: number, sx: number, sz: number, facing: 'north' | 'south' | 'east' | 'west') => {
    // Simple bevelled top/front nose cap matching cushion nose height.
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, noseH * 1.12, sz), railClothMat);
    m.position.set(cx, noseH * 0.56, cz);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);

    // Subtle crisp rubber nose ridge line facing inward at exact `h_c`.
    const lipGeo =
      facing === 'north' || facing === 'south'
        ? new THREE.BoxGeometry(sx, 0.008, 0.010)
        : new THREE.BoxGeometry(0.010, 0.008, sz);
    const lip = new THREE.Mesh(lipGeo, railClothMat);
    const dz = facing === 'north' ? sz / 2 - 0.002 : facing === 'south' ? -(sz / 2 - 0.002) : 0;
    const dx = facing === 'east' ? sx / 2 - 0.002 : facing === 'west' ? -(sx / 2 - 0.002) : 0;
    lip.position.set(cx + dx, noseH, cz + dz);
    group.add(lip);
  };
  const longCentersX = [-(sideGap / 2 + longHalf / 2), sideGap / 2 + longHalf / 2];
  for (const x of longCentersX) {
    addCushion(x, -(hy + cushionThick / 2), longHalf, cushionThick, 'north');
    addCushion(x, hy + cushionThick / 2, longHalf, cushionThick, 'south');
  }
  const shortSpan = W - cornerGap;
  addCushion(-(hx + cushionThick / 2), 0, cushionThick, shortSpan, 'east');
  addCushion(hx + cushionThick / 2, 0, cushionThick, shortSpan, 'west');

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

  // 7) Flush dark pocket drop wells (`top = -0.001 m`, matching physics `so = 0.022`!).
  const pocketCoords: Array<[number, number, number]> = [
    [-hx - 0.015, hy + 0.015, geom.cornerDropRadius],
    [0, hy + 0.022, geom.sideDropRadius],
    [hx + 0.015, hy + 0.015, geom.cornerDropRadius],
    [-hx - 0.015, -hy - 0.015, geom.cornerDropRadius],
    [0, -hy - 0.022, geom.sideDropRadius],
    [hx + 0.015, -hy - 0.015, geom.cornerDropRadius],
  ];
  for (const [px, pz, pr] of pocketCoords) {
    // Dark recessed cylinder flush beneath the playing surface (never a black hockey puck!).
    const well = new THREE.Mesh(new THREE.CylinderGeometry(pr, pr * 0.90, 0.036, 28), pocketMat);
    well.position.set(px, -0.0185, pz);
    group.add(well);

    // Flat brass leather-style collar ring hugging the outer pocket edge flush with the rail.
    const collar = new THREE.Mesh(new THREE.RingGeometry(pr, pr + 0.022, 28), brassMat);
    collar.rotation.x = -Math.PI / 2;
    collar.position.set(px, 0.0012, pz);
    group.add(collar);
  }

  // 8) Clean outer corner caps positioned strictly outside the corner pocket openings.
  const capGeo = new THREE.BoxGeometry(0.095, railH + 0.002, 0.095);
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
  onUserOrbit,
  overlays,
  strokePullback,
}: BilliardsViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onUserOrbitRef = useRef(onUserOrbit);
  onUserOrbitRef.current = onUserOrbit;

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
    lastTime: number;
    lastResultId: SimResult | null;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth || 800, el.clientHeight || 500);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0f1215);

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
    controls.addEventListener('start', () => onUserOrbitRef.current());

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

    // Real 32-inch (0.813 m) pool room floor beneath pedestal legs.
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 16),
      new THREE.MeshStandardMaterial({ color: 0x0c0e11, roughness: 0.95 }),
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

    // Intuitive curved spin loop wrapped right-handedly around the standard orange ω axis.
    const spinGroup = new THREE.Group();
    const arcSpan = Math.PI * 1.45;
    const loopR = 0.044;
    const loopMat = new THREE.MeshBasicMaterial({ color: 0xff7b12 });
    const loopMesh = new THREE.Mesh(new THREE.TorusGeometry(loopR, 0.0026, 10, 32, arcSpan), loopMat);
    const headMesh = new THREE.Mesh(new THREE.ConeGeometry(0.0068, 0.016, 12), loopMat);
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
    velArrow.visible = false;
    spinArrow.visible = false;
    scene.add(velArrow, spinArrow);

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

    return () => {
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
      const fIdx = Math.min(maxIdx, Math.max(0, t * simResult.sampleHz));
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
        ctx.spinArrow.visible = true;
        updateSolidArrow(ctx.spinArrow, origin, wDir, Math.min(0.28, 0.085 + wMag * 0.0024));
        ctx.spinGroup.visible = true;
        ctx.spinGroup.position.copy(origin);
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
  }, [initialBalls, cueBallId, cue, simResult, playTime, isPlaying, overlays.showVectors, strokePullback]);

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

    // Layer 1 (y=0.005): Bold 3D physics trajectory tubes (OB = warm yellow matching SVG diagrams!).
    if (overlays.showPath && simResult && simResult.frames.length > 1) {
      for (let bi = 0; bi < simResult.ballIds.length; bi++) {
        const isCB = simResult.ballIds[bi] === cueBallId;
        const tubeRadius = isCB ? 0.0046 : 0.0034;
        let runPoints: THREE.Vector3[] = [];
        let runRegime: MotionRegime = simResult.frames[0][bi]?.regime ?? 'stationary';

        const flush = () => {
          const dedup: THREE.Vector3[] = [];
          for (const p of runPoints) {
            if (dedup.length === 0 || p.distanceToSquared(dedup[dedup.length - 1]) > 1e-6) {
              dedup.push(p);
            }
          }
          if (dedup.length >= 2) {
            const curve = new THREE.CatmullRomCurve3(dedup);
            const segs = Math.min(200, Math.max(4, dedup.length));
            const geo = new THREE.TubeGeometry(curve, segs, tubeRadius, 8, false);
            const mat = new THREE.MeshBasicMaterial({
              color: isCB ? REGIME_COLORS[runRegime] : 0xe8b923,
              transparent: true,
              opacity: isCB ? 0.96 : 0.88,
            });
            ctx.overlayGroup.add(new THREE.Mesh(geo, mat));
          }
        };

        for (let fi = 0; fi < simResult.frames.length; fi++) {
          const bf = simResult.frames[fi][bi];
          if (!bf || bf.pocketId !== null) break;
          const pt = physToThree(bf.pos[0], bf.pos[1], Math.max(0.005, bf.pos[2]));
          if (bf.pos[2] <= R + 0.001) pt.y = isCB ? 0.0052 : 0.0046;
          if (bf.regime !== runRegime && runPoints.length > 0) {
            runPoints.push(pt);
            flush();
            runPoints = [pt];
            runRegime = bf.regime;
          } else {
            runPoints.push(pt);
          }
        }
        flush();
      }
    }

    // Layer 2 (y=0.002–0.0035): Geometric baseline + translucent 3D ghost ball + 90° tangent bar.
    const cbInit = initialBalls.find((b) => b.id === cueBallId);
    if (overlays.showGeometry && cbInit) {
      const phi = (cue.aimDeg * Math.PI) / 180;
      const dirX = Math.cos(phi);
      const dirY = Math.sin(phi);

      let bestT = 2.6;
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
            color: 0xeef2f7,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.65,
            depthWrite: false,
          }),
        );
        ghostRing.rotation.x = -Math.PI / 2;
        ghostRing.position.copy(physToThree(endX, endY, 0.0035));
        ctx.overlayGroup.add(ghostRing);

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

        // 90° Tangent bar (y=0.0022).
        if (overlays.showTangent) {
          const tx = -ny;
          const ty = nx;
          const p1 = physToThree(endX - tx * 0.55, endY - ty * 0.55, 0.0022);
          const p2 = physToThree(endX + tx * 0.55, endY + ty * 0.55, 0.0022);
          const tanGeo = new THREE.TubeGeometry(new THREE.LineCurve3(p1, p2), 2, 0.0032, 8, false);
          ctx.overlayGroup.add(
            new THREE.Mesh(
              tanGeo,
              new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.95 }),
            ),
          );
        }
      }
    }
  }, [initialBalls, cueBallId, cue.aimDeg, simResult, overlays]);

  // Camera presets (over-the-shoulder Contact view keeps cue ball & bullseye completely unobstructed!).
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx || cameraPreset === 'free') return;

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
  }, [cameraPreset, initialBalls, cueBallId, cue.aimDeg, cue.elevationDeg]);

  return (
    <div
      ref={containerRef}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        background: '#0f1215',
      }}
    />
  );
}
