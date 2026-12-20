import * as THREE from 'three';

const BALL_COLORS: Record<number, string> = {
  1: '#e8b923', // yellow
  2: '#1d4ed8', // blue
  3: '#c81e1e', // red
  4: '#5b21b6', // purple
  5: '#ea580c', // orange
  6: '#15803d', // green
  7: '#7f1d1d', // maroon
  8: '#111315', // black
  9: '#e8b923',
  10: '#1d4ed8',
  11: '#c81e1e',
  12: '#5b21b6',
  13: '#ea580c',
  14: '#15803d',
  15: '#7f1d1d',
};

/**
 * Procedural Simonis 860 Tournament Blue worsted cloth mapped to the **exact**
 * `L × W` (2.54 m × 1.27 m) playing surface so head string (`u=0.25`) and foot spot
 * (`u=0.75`) align with physics coordinates to 0.0 mm.
 * Uses fine pseudo-random micro-grain (ZERO diagonal moiré banding!).
 */
export function createClothTexture(): THREE.CanvasTexture {
  const w = 2048;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const img = ctx.createImageData(w, h);
  const data = img.data;
  // Base Simonis 860 Tournament Blue: #205c78 (32, 92, 120) with tight fine worsted wool grain
  // (~1.24 mm/texel, mild amplitude to prevent blocky/rippled close-up artifacts in Shot 10).
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let i = 0; i < data.length; i += 4) {
    const n = (rand() - 0.5) * 6;
    data[i] = Math.max(0, Math.min(255, 32 + n));
    data[i + 1] = Math.max(0, Math.min(255, 92 + n * 1.05));
    data[i + 2] = Math.max(0, Math.min(255, 120 + n * 1.05));
    data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  // Subtle head string (exact 25% of playing length L = -L/4).
  ctx.strokeStyle = 'rgba(232, 240, 246, 0.28)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(w * 0.25, 0);
  ctx.lineTo(w * 0.25, h);
  ctx.stroke();

  // Subtle head spot (25%), center spot (50%), and foot spot sticker (75%).
  const drawSpot = (px: number, py: number, r: number, fill: string) => {
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  drawSpot(w * 0.25, h * 0.5, 8.4, 'rgba(232, 240, 246, 0.52)');
  drawSpot(w * 0.5, h * 0.5, 6.0, 'rgba(232, 240, 246, 0.28)');
  drawSpot(w * 0.75, h * 0.5, 12.0, '#111417');
  drawSpot(w * 0.75, h * 0.5, 4.0, '#e5e9ee');

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Rich dark walnut wood grain texture for cabinet rails and cue butt.
 */
export function createWalnutTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#3b2418';
  ctx.fillRect(0, 0, w, h);

  for (let y = 0; y < h; y += 2) {
    const wave = Math.sin(y * 0.075) * 0.5 + Math.sin(y * 0.19 + 1.1) * 0.5;
    const alpha = 0.07 + 0.08 * Math.abs(wave);
    ctx.fillStyle = wave > 0 ? `rgba(98, 60, 38, ${alpha})` : `rgba(20, 11, 7, ${alpha})`;
    ctx.fillRect(0, y, w, 2);
  }
  ctx.fillStyle = 'rgba(15, 8, 5, 0.18)';
  for (let i = 0; i < 240; i++) {
    const px = (i * 73) % w;
    const py = (i * 41) % h;
    const len = 18 + (i % 34);
    ctx.fillRect(px, py, len, 1);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Subtle maple shaft wood grain texture for American pool cues.
 */
export function createMapleTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#dfc39a';
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 2) {
    const wave = Math.sin(x * 0.14) * 0.5 + Math.sin(x * 0.37) * 0.5;
    ctx.fillStyle = wave > 0 ? 'rgba(255,245,225,0.12)' : 'rgba(145,105,65,0.09)';
    ctx.fillRect(x, 0, 2, h);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Creates a glossy phenolic resin texture:
 * - Cue ball (`id = 0`): Aramith Pro-Cup 6 crimson measles dots computed by **exact 3D
 *   spherical angular distance** from `(±1,0,0), (0,±1,0), (0,0,±1)` — crisp undistorted
 *   circles everywhere including the exact poles, zero UV seam artifacts!
 * - Object balls (`1..15`): authentic tournament solids/stripes.
 */
export function createBallTexture(id: number): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const ivoryR = 243;
  const ivoryG = 238;
  const ivoryB = 226;

  if (id === 0) {
    const img = ctx.createImageData(w, h);
    const data = img.data;
    const dotCosThreshold = Math.cos(0.185); // ~10.6° angular radius per pro-cup dot
    const feather = 0.008;
    const axes: Array<[number, number, number]> = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];

    for (let py = 0; py < h; py++) {
      const v = (py + 0.5) / h;
      const phi = v * Math.PI; // 0 = north pole (+y), pi = south pole (-y)
      const sinPhi = Math.sin(phi);
      const y = Math.cos(phi);
      for (let px = 0; px < w; px++) {
        const u = (px + 0.5) / w;
        const theta = u * Math.PI * 2;
        const x = -sinPhi * Math.cos(theta);
        const z = sinPhi * Math.sin(theta);

        let maxDot = -1;
        for (let k = 0; k < 6; k++) {
          const ax = axes[k];
          const d = x * ax[0] + y * ax[1] + z * ax[2];
          if (d > maxDot) maxDot = d;
        }
        // Smooth anti-aliased edge around each orthogonal dot.
        const t = Math.max(0, Math.min(1, (maxDot - (dotCosThreshold - feather)) / (2 * feather)));
        const idx = (py * w + px) * 4;
        data[idx] = Math.round(ivoryR + (200 - ivoryR) * t);
        data[idx + 1] = Math.round(ivoryG + (28 - ivoryG) * t);
        data[idx + 2] = Math.round(ivoryB + (28 - ivoryB) * t);
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  } else {
    const ivory = '#f3eee2';
    ctx.fillStyle = ivory;
    ctx.fillRect(0, 0, w, h);

    const color = BALL_COLORS[id] ?? '#1d4ed8';
    const isStripe = id >= 9;
    if (isStripe) {
      ctx.fillStyle = color;
      ctx.fillRect(0, h * 0.25, w, h * 0.5);
    } else {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, w, h);
    }

    for (const cx of [w * 0.25, w * 0.75]) {
      ctx.beginPath();
      ctx.arc(cx, h * 0.5, 34, 0, Math.PI * 2);
      ctx.fillStyle = ivory;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#111315';
      ctx.font = '700 34px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(id), cx, h * 0.5 + 1);
      if (id === 6 || id === 9) {
        ctx.fillRect(cx - 10, h * 0.5 + 18, 20, 3.5);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
