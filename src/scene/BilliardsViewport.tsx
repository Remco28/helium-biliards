import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type {
  CameraPresetId,
  CueShotConfig,
  OverlayFlags,
  TablePresetBall,
} from '../content/schema';
import type { BallFrame, MotionRegime, SimResult } from '../physics/types';
import { DEFAULT_TABLE_GEOMETRY } from '../physics/types';
import { physToThree } from './coords';
import { createBallTexture, createClothTexture, createWalnutTexture } from './textures';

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
  strokePullback: number; // 0 = poised at contact, >0 pulled back, <0 short follow-through
}

const REGIME_COLORS: Record<MotionRegime, number> = {
  sliding: 0xf5821f,   // Signal orange
  rolling: 0x2ec4b6,   // Industrial teal
  airborne: 0xfacc15,  // Amber gold
  spinning: 0x9aa2ad,  // Neutral slate
  stationary: 0x64748b,
  pocketed: 0x334155,
};

function buildTableGroup(geom = DEFAULT_TABLE_GEOMETRY): THREE.Group {
  const group = new THREE.Group();
  const L = geom.length;
  const W = geom.width;
  const hx = L / 2;
  const hy = W / 2;
  const R = geom.ballRadius;
  const noseH = geom.cushionNoseHeight;
  const railW = 0.145;
  const railH = 0.044;
  const cornerGap = geom.cornerPocketMouth;
  const sideGap = geom.sidePocketMouth;

  const clothTex = createClothTexture();
  const walnutTex = createWalnutTexture();

  const clothMat = new THREE.MeshStandardMaterial({
    map: clothTex,
    roughness: 0.92,
    metalness: 0.0,
  });
  const cushionMat = new THREE.MeshStandardMaterial({
    color: 0x174459,
    roughness: 0.85,
    metalness: 0.0,
  });
  const walnutMat = new THREE.MeshStandardMaterial({
    map: walnutTex,
    roughness: 0.38,
    metalness: 0.04,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc9a45c,
    roughness: 0.28,
    metalness: 0.88,
  });
  const pocketMat = new THREE.MeshStandardMaterial({
    color: 0x0b0d0f,
    roughness: 0.95,
    metalness: 0.0,
  });
  const diamondMat = new THREE.MeshStandardMaterial({
    color: 0xefe9d8,
    roughness: 0.3,
    metalness: 0.1,
  });
  const skirtMat = new THREE.MeshStandardMaterial({
    color: 0x1b1512,
    roughness: 0.65,
    metalness: 0.08,
  });

  // Slate bed slightly extended beneath rails and pocket mouths.
  const bed = new THREE.Mesh(new THREE.BoxGeometry(L + 0.18, 0.04, W + 0.18), clothMat);
  bed.position.set(0, -0.02, 0);
  bed.receiveShadow = true;
  group.add(bed);

  // Dark cabinet apron / skirt beneath the slate.
  const skirt = new THREE.Mesh(
    new THREE.BoxGeometry(L + railW * 2 - 0.04, 0.18, W + railW * 2 - 0.04),
    skirtMat,
  );
  skirt.position.set(0, -0.13, 0);
  skirt.receiveShadow = true;
  group.add(skirt);

  // Cushion segments (4 long-rail halves + 2 short-rail spans) leaving true pocket openings.
  const longHalf = (L - cornerGap - sideGap) / 2;
  const cushionThick = 0.052;
  const addCushion = (cx: number, cz: number, sx: number, sz: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, noseH * 1.15, sz), cushionMat);
    m.position.set(cx, noseH * 0.575, cz);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  };
  const longCentersX = [-(sideGap / 2 + longHalf / 2), sideGap / 2 + longHalf / 2];
  for (const x of longCentersX) {
    addCushion(x, -(hy + cushionThick / 2), longHalf, cushionThick);
    addCushion(x, hy + cushionThick / 2, longHalf, cushionThick);
  }
  const shortSpan = W - cornerGap;
  addCushion(-(hx + cushionThick / 2), 0, cushionThick, shortSpan);
  addCushion(hx + cushionThick / 2, 0, cushionThick, shortSpan);

  // Walnut outer rails.
  const woodOffset = cushionThick + (railW - cushionThick) / 2;
  const woodThick = railW - cushionThick;
  const addWoodRail = (cx: number, cz: number, sx: number, sz: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, railH, sz), walnutMat);
    m.position.set(cx, railH / 2, cz);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  };
  addWoodRail(0, -(hy + woodOffset), L + railW * 2 - 0.12, woodThick);
  addWoodRail(0, hy + woodOffset, L + railW * 2 - 0.12, woodThick);
  addWoodRail(-(hx + woodOffset), 0, woodThick, W + 0.16);
  addWoodRail(hx + woodOffset, 0, woodThick, W + 0.16);

  // 18 inlaid ivory diamond sights (6 on each long rail excluding center side pockets, 3 on each short rail).
  const diamondGeo = new THREE.OctahedronGeometry(0.008, 0);
  const placeDiamond = (x: number, z: number) => {
    const d = new THREE.Mesh(diamondGeo, diamondMat);
    d.scale.set(1, 0.25, 1.4);
    d.position.set(x, railH + 0.001, z);
    group.add(d);
  };
  for (let i = 1; i <= 7; i++) {
    if (i === 4) continue; // side pocket sits at i=4
    const x = -hx + (i * L) / 8;
    placeDiamond(x, -(hy + woodOffset));
    placeDiamond(x, hy + woodOffset);
  }
  for (let j = 1; j <= 3; j++) {
    const z = -hy + (j * W) / 4;
    placeDiamond(-(hx + woodOffset), z);
    placeDiamond(hx + woodOffset, z);
  }

  // Dark pocket drop wells + brushed brass castings at all 6 pockets.
  const pocketCoords: Array<[number, number, number]> = [
    [-hx - 0.015, hy + 0.015, geom.cornerDropRadius],
    [0, hy + 0.024, geom.sideDropRadius],
    [hx + 0.015, hy + 0.015, geom.cornerDropRadius],
    [-hx - 0.015, -hy - 0.015, geom.cornerDropRadius],
    [0, -hy - 0.024, geom.sideDropRadius],
    [hx + 0.015, -hy - 0.015, geom.cornerDropRadius],
  ];
  for (const [px, pz, pr] of pocketCoords) {
    const well = new THREE.Mesh(new THREE.CylinderGeometry(pr, pr * 0.92, 0.048, 28), pocketMat);
    well.position.set(px, 0.002, pz);
    group.add(well);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(pr + 0.008, 0.008, 12, 28, Math.PI * 1.4),
      brassMat,
    );
    rim.rotation.x = Math.PI / 2;
    const isSide = px === 0;
    if (isSide) {
      rim.rotation.z = pz > 0 ? Math.PI * 0.3 : -Math.PI * 0.7;
    } else {
      const ang = Math.atan2(pz, px);
      rim.rotation.z = -ang - Math.PI * 0.7;
    }
    rim.position.set(px, railH - 0.003, pz);
    group.add(rim);
  }

  // Brass corner accent plates.
  const plateGeo = new THREE.BoxGeometry(0.11, railH + 0.004, 0.11);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const plate = new THREE.Mesh(plateGeo, brassMat);
      plate.position.set(sx * (hx + railW - 0.052), railH / 2, sz * (hy + railW - 0.052));
      plate.castShadow = true;
      group.add(plate);
    }
  }

  // Tiny center chalk reference mark hidden inside bed thickness to silence unused var.
  void R;
  return group;
}

function buildCueMesh(): THREE.Group {
  const cue = new THREE.Group();
  // Oriented along local -Z pointing toward tip at origin (0,0,0).
  const tipGeo = new THREE.CylinderGeometry(0.0063, 0.0065, 0.007, 20);
  tipGeo.rotateX(Math.PI / 2);
  const tipMat = new THREE.MeshStandardMaterial({ color: 0x3b76a8, roughness: 0.95 }); // blue chalked leather tip
  const tip = new THREE.Mesh(tipGeo, tipMat);
  tip.position.z = 0.0035;
  cue.add(tip);

  const ferruleGeo = new THREE.CylinderGeometry(0.0065, 0.0066, 0.026, 20);
  ferruleGeo.rotateX(Math.PI / 2);
  const ferruleMat = new THREE.MeshStandardMaterial({ color: 0xd8be82, roughness: 0.25, metalness: 0.78 });
  const ferrule = new THREE.Mesh(ferruleGeo, ferruleMat);
  ferrule.position.z = 0.02;
  cue.add(ferrule);

  const shaftGeo = new THREE.CylinderGeometry(0.0066, 0.0105, 0.73, 20);
  shaftGeo.rotateX(Math.PI / 2);
  const shaftMat = new THREE.MeshStandardMaterial({ color: 0xd8b88a, roughness: 0.36 });
  const shaft = new THREE.Mesh(shaftGeo, shaftMat);
  shaft.position.z = 0.033 + 0.365;
  shaft.castShadow = true;
  cue.add(shaft);

  const buttGeo = new THREE.CylinderGeometry(0.0105, 0.0155, 0.72, 20);
  buttGeo.rotateX(Math.PI / 2);
  const buttMat = new THREE.MeshStandardMaterial({ map: createWalnutTexture(), roughness: 0.26 });
  const butt = new THREE.Mesh(buttGeo, buttMat);
  butt.position.z = 0.763 + 0.36;
  butt.castShadow = true;
  cue.add(butt);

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
    cueMesh: THREE.Group;
    overlayGroup: THREE.Group;
    velArrow: THREE.ArrowHelper;
    spinArrow: THREE.ArrowHelper;
    lastTime: number;
    lastResultId: SimResult | null;
  } | null>(null);

  // One-time Three.js scene setup.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(el.clientWidth || 800, el.clientHeight || 500);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x111316);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.65;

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

    // Overhead pool-room lighting.
    scene.add(new THREE.AmbientLight(0xdce6f2, 0.35));

    const key = new THREE.DirectionalLight(0xfff1dc, 2.0);
    key.position.set(0.15, 2.4, 0.35);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -1.65;
    key.shadow.camera.right = 1.65;
    key.shadow.camera.top = 1.0;
    key.shadow.camera.bottom = -1.0;
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 5.0;
    key.shadow.bias = -0.0005;
    key.shadow.radius = 2.5;
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x9bc0e8, 0.55);
    rim.position.set(-1.5, 1.2, -1.3);
    scene.add(rim);

    // Table floor plane subtle horizon.
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.MeshStandardMaterial({ color: 0x101215, roughness: 0.95 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.22;
    floor.receiveShadow = true;
    scene.add(floor);

    scene.add(buildTableGroup());

    const ballsGroup = new THREE.Group();
    scene.add(ballsGroup);

    const cueMesh = buildCueMesh();
    scene.add(cueMesh);

    const overlayGroup = new THREE.Group();
    scene.add(overlayGroup);

    const velArrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 0.25, 0x2ec4b6, 0.04, 0.022);
    const spinArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 0.16, 0xf5821f, 0.032, 0.018);
    velArrow.visible = false;
    spinArrow.visible = false;
    scene.add(velArrow);
    scene.add(spinArrow);

    sceneRef.current = {
      renderer,
      scene,
      camera,
      controls,
      ballsGroup,
      ballMeshes: new Map(),
      ballQuats: new Map(),
      cueMesh,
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
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === el) {
        el.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
    };
  }, []);

  // Sync ball meshes, positions, quaternions, and cue stick.
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const R = DEFAULT_TABLE_GEOMETRY.ballRadius;

    // Ensure ball meshes match the active preset.
    const activeIds = new Set(initialBalls.map((b) => b.id));
    for (const [id, mesh] of ctx.ballMeshes) {
      if (!activeIds.has(id)) {
        ctx.ballsGroup.remove(mesh);
        ctx.ballMeshes.delete(id);
        ctx.ballQuats.delete(id);
      }
    }
    for (const b of initialBalls) {
      if (!ctx.ballMeshes.has(b.id)) {
        const mat = new THREE.MeshPhysicalMaterial({
          map: createBallTexture(b.id),
          roughness: 0.09,
          metalness: 0.0,
          clearcoat: 1.0,
          clearcoatRoughness: 0.05,
        });
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(R, 36, 28), mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        ctx.ballsGroup.add(mesh);
        ctx.ballMeshes.set(b.id, mesh);
        ctx.ballQuats.set(b.id, new THREE.Quaternion());
      }
    }

    // Determine active frame (either resting initial balls or interpolated sim frame).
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

    // Reset quaternion integration when sim result changes or time jumps backward to 0.
    if (ctx.lastResultId !== simResult || playTime <= 0.0005) {
      for (const q of ctx.ballQuats.values()) q.identity();
      ctx.lastTime = 0;
      ctx.lastResultId = simResult;
    }

    const dt = playTime - ctx.lastTime;
    const integratesSpin = showSim && Math.abs(dt) > 0 && Math.abs(dt) < 0.25;
    if (showSim && Math.abs(dt) >= 0.25 && simResult) {
      // Scrubbed large jump: recompute exact approximate accumulated quaternion cleanly from 0.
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
      if (!mesh) continue;
      if (frameMap && frameMap.has(b.id)) {
        const bf = frameMap.get(b.id)!;
        if (bf.pocketId !== null) {
          mesh.visible = false;
          continue;
        }
        mesh.visible = true;
        physToThree(bf.pos[0], bf.pos[1], bf.pos[2], mesh.position);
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
        physToThree(b.x, b.y, b.z ?? R, mesh.position);
        mesh.quaternion.identity();
      }
    }

    // Position the 3D pool cue precisely along (aimDeg, elevationDeg, offsetA, offsetB).
    const cbInit = initialBalls.find((b) => b.id === cueBallId);
    const showCue = Boolean(cbInit) && !showSim;
    ctx.cueMesh.visible = showCue;
    if (showCue && cbInit) {
      const phi = (cue.aimDeg * Math.PI) / 180;
      const theta = (Math.max(0, Math.min(82, cue.elevationDeg)) * Math.PI) / 180;
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      // Same right-handed cue basis as crates/physics-core/src/cue_impact.rs.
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
      const tipPhys = cbCenter.clone().add(contactPhys).addScaledVector(dCue, -(0.025 + strokePullback));
      const tipThree = physToThree(tipPhys.x, tipPhys.y, tipPhys.z);
      const backPoint = tipPhys.clone().addScaledVector(dCue, -1.0);
      const backThree = physToThree(backPoint.x, backPoint.y, backPoint.z);

      ctx.cueMesh.position.copy(tipThree);
      ctx.cueMesh.lookAt(backThree);
    }

    // Live Velocity & Spin vectors attached to cue ball during playback.
    const cbFrame = frameMap?.get(cueBallId);
    if (overlays.showVectors && cbFrame && cbFrame.pocketId === null) {
      const origin = physToThree(cbFrame.pos[0], cbFrame.pos[1], cbFrame.pos[2]);
      const vThree = physToThree(cbFrame.vel[0], cbFrame.vel[1], cbFrame.vel[2]);
      const vMag = vThree.length();
      if (vMag > 0.05) {
        ctx.velArrow.visible = true;
        ctx.velArrow.position.copy(origin);
        ctx.velArrow.setDirection(vThree.normalize());
        ctx.velArrow.setLength(Math.min(0.65, 0.1 + vMag * 0.13), 0.045, 0.025);
      } else {
        ctx.velArrow.visible = false;
      }
      const wThree = physToThree(cbFrame.omega[0], cbFrame.omega[1], cbFrame.omega[2]);
      const wMag = wThree.length();
      if (wMag > 1.0) {
        ctx.spinArrow.visible = true;
        ctx.spinArrow.position.copy(origin);
        ctx.spinArrow.setDirection(wThree.normalize());
        ctx.spinArrow.setLength(Math.min(0.32, 0.07 + wMag * 0.0028), 0.032, 0.018);
      } else {
        ctx.spinArrow.visible = false;
      }
    } else {
      ctx.velArrow.visible = false;
      ctx.spinArrow.visible = false;
    }
  }, [initialBalls, cueBallId, cue, simResult, playTime, isPlaying, overlays.showVectors, strokePullback]);

  // Rebuild sharp technical overlays whenever simulation result or flags change.
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    while (ctx.overlayGroup.children.length > 0) {
      const child = ctx.overlayGroup.children.pop()!;
      ctx.overlayGroup.remove(child);
      if ('geometry' in child && child.geometry instanceof THREE.BufferGeometry) child.geometry.dispose();
    }

    const R = DEFAULT_TABLE_GEOMETRY.ballRadius;
    const overlayY = 0.004;

    // 1. Predicted Physics Trajectory colored by motion regime (orange=sliding, teal=rolling, gold=airborne).
    if (overlays.showPath && simResult && simResult.frames.length > 1) {
      for (let bi = 0; bi < simResult.ballIds.length; bi++) {
        const isCB = simResult.ballIds[bi] === cueBallId;
        let runPoints: THREE.Vector3[] = [];
        let runRegime: MotionRegime = simResult.frames[0][bi]?.regime ?? 'stationary';

        const flush = () => {
          if (runPoints.length >= 2) {
            const geo = new THREE.BufferGeometry().setFromPoints(runPoints);
            const mat = new THREE.LineBasicMaterial({
              color: isCB ? REGIME_COLORS[runRegime] : 0xe8d9a8,
              transparent: true,
              opacity: isCB ? 0.95 : 0.72,
            });
            ctx.overlayGroup.add(new THREE.Line(geo, mat));
          }
        };

        for (let fi = 0; fi < simResult.frames.length; fi++) {
          const bf = simResult.frames[fi][bi];
          if (!bf || bf.pocketId !== null) break;
          const pt = physToThree(bf.pos[0], bf.pos[1], Math.max(overlayY + R * 0.1, bf.pos[2]));
          if (bf.pos[2] <= R + 0.001) pt.y = overlayY + (isCB ? 0.002 : 0.001);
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

    // 2. Geometric Ideal Baseline (dashed white aim line + ghost ball + ideal OB exit).
    const cbInit = initialBalls.find((b) => b.id === cueBallId);
    if (overlays.showGeometry && cbInit) {
      const phi = (cue.aimDeg * Math.PI) / 180;
      const dirX = Math.cos(phi);
      const dirY = Math.sin(phi);

      // Ray-sphere intersection against nearest object ball for ghost-ball placement.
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
        physToThree(cbInit.x, cbInit.y, overlayY + 0.001),
        physToThree(endX, endY, overlayY + 0.001),
      ]);
      const aimLine = new THREE.Line(
        aimGeo,
        new THREE.LineDashedMaterial({
          color: 0xeef2f7,
          dashSize: 0.032,
          gapSize: 0.022,
          transparent: true,
          opacity: 0.72,
        }),
      );
      aimLine.computeLineDistances();
      ctx.overlayGroup.add(aimLine);

      if (hitBall) {
        // Ghost ball ring.
        const ghost = new THREE.Mesh(
          new THREE.RingGeometry(R * 0.88, R * 1.0, 32),
          new THREE.MeshBasicMaterial({ color: 0xeef2f7, side: THREE.DoubleSide, transparent: true, opacity: 0.6 }),
        );
        ghost.rotation.x = -Math.PI / 2;
        ghost.position.copy(physToThree(endX, endY, overlayY + 0.002));
        ctx.overlayGroup.add(ghost);

        // Ideal center-to-center OB exit line (contrast against real throw!).
        const nx = (hitBall.x - endX) / minD;
        const ny = (hitBall.y - endY) / minD;
        const obGeo = new THREE.BufferGeometry().setFromPoints([
          physToThree(hitBall.x, hitBall.y, overlayY + 0.002),
          physToThree(hitBall.x + nx * 0.9, hitBall.y + ny * 0.9, overlayY + 0.002),
        ]);
        const obLine = new THREE.Line(
          obGeo,
          new THREE.LineDashedMaterial({
            color: 0x93c5fd,
            dashSize: 0.028,
            gapSize: 0.02,
            transparent: true,
            opacity: 0.8,
          }),
        );
        obLine.computeLineDistances();
        ctx.overlayGroup.add(obLine);

        // 3. Tangent Line (90° stun line perpendicular to OB normal).
        if (overlays.showTangent) {
          const tx = -ny;
          const ty = nx;
          const tanGeo = new THREE.BufferGeometry().setFromPoints([
            physToThree(endX - tx * 0.55, endY - ty * 0.55, overlayY + 0.003),
            physToThree(endX + tx * 0.55, endY + ty * 0.55, overlayY + 0.003),
          ]);
          const tanLine = new THREE.Line(
            tanGeo,
            new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9 }),
          );
          ctx.overlayGroup.add(tanLine);
        }
      }
    }
  }, [initialBalls, cueBallId, cue.aimDeg, simResult, overlays]);

  // Move camera cleanly when user chooses a preset (never overrides `free`).
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx || cameraPreset === 'free') return;

    const cb = initialBalls.find((b) => b.id === cueBallId) ?? { id: 0, x: -0.5, y: 0 };
    const R = DEFAULT_TABLE_GEOMETRY.ballRadius;
    const phi = (cue.aimDeg * Math.PI) / 180;
    const fx = Math.cos(phi);
    const fy = Math.sin(phi);
    const cbThree = physToThree(cb.x, cb.y, R);

    if (cameraPreset === 'behind-cue-contact') {
      const dist = 0.24;
      const elevOffset = Math.sin((cue.elevationDeg * Math.PI) / 180) * 0.22;
      ctx.camera.position.copy(physToThree(cb.x - fx * dist, cb.y - fy * dist, R + 0.048 + elevOffset));
      ctx.controls.target.copy(cbThree);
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
        background: '#111316',
      }}
    />
  );
}
