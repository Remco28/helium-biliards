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
 * Procedural Simonis-style worsted cloth texture (tournament slate-blue)
 * with subtle diagonal twill weave, head string, and head/foot spots.
 */
export function createClothTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Base tournament slate-blue worsted cloth.
  ctx.fillStyle = '#1b4f68';
  ctx.fillRect(0, 0, w, h);

  // Subtle radial overhead pool-lamp illumination warmth.
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, h * 0.08, w * 0.5, h * 0.5, w * 0.62);
  grad.addColorStop(0, 'rgba(65, 138, 170, 0.24)');
  grad.addColorStop(0.65, 'rgba(20, 62, 82, 0.04)');
  grad.addColorStop(1, 'rgba(8, 24, 34, 0.32)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Fine deterministic diagonal weave noise.
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.025)';
  ctx.lineWidth = 1;
  for (let i = -h; i < w + h; i += 4) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + h, h);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.03)';
  for (let i = -h; i < w + h; i += 6) {
    ctx.beginPath();
    ctx.moveTo(i, h);
    ctx.lineTo(i + h, 0);
    ctx.stroke();
  }

  // Head string (25% from head / left edge = -L/4).
  ctx.strokeStyle = 'rgba(235, 242, 247, 0.32)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w * 0.25, 0);
  ctx.lineTo(w * 0.25, h);
  ctx.stroke();

  // Center line hairline (subtle educational landmark).
  ctx.strokeStyle = 'rgba(235, 242, 247, 0.10)';
  ctx.setLineDash([6, 8]);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.5);
  ctx.lineTo(w, h * 0.5);
  ctx.stroke();
  ctx.setLineDash([]);

  // Head spot (25%), center spot (50%), foot spot (75%).
  const drawSpot = (px: number, py: number, r: number, fill: string) => {
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  drawSpot(w * 0.25, h * 0.5, 4.5, 'rgba(235, 242, 247, 0.55)');
  drawSpot(w * 0.5, h * 0.5, 3.2, 'rgba(235, 242, 247, 0.32)');
  drawSpot(w * 0.75, h * 0.5, 6.2, '#111417');
  drawSpot(w * 0.75, h * 0.5, 2.2, '#e5e9ee');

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

  ctx.fillStyle = '#3a2318';
  ctx.fillRect(0, 0, w, h);

  for (let y = 0; y < h; y += 2) {
    const wave = Math.sin(y * 0.08) * 0.5 + Math.sin(y * 0.21 + 1.3) * 0.5;
    const alpha = 0.08 + 0.09 * Math.abs(wave);
    ctx.fillStyle = wave > 0 ? `rgba(92, 56, 36, ${alpha})` : `rgba(22, 12, 8, ${alpha})`;
    ctx.fillRect(0, y, w, 2);
  }
  // Subtle long pores.
  ctx.fillStyle = 'rgba(15, 8, 5, 0.2)';
  for (let i = 0; i < 240; i++) {
    const px = ((i * 73) % w);
    const py = ((i * 41) % h);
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
 * Creates a glossy phenolic resin texture for cue ball (id = 0, pro-cup measles dots
 * so every spin axis is visually unmistakable!) or numbered object ball (1..15).
 */
export function createBallTexture(id: number): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const ivory = '#f3eee2';
  ctx.fillStyle = ivory;
  ctx.fillRect(0, 0, w, h);

  if (id === 0) {
    // Aramith Pro-Cup style 6 crimson dots placed orthogonally (±x, ±y, ±z).
    const dots: Array<[number, number]> = [
      [w * 0.25, h * 0.5],
      [w * 0.75, h * 0.5],
      [w * 0.0, h * 0.5],
      [w * 0.5, h * 0.5],
      [w * 1.0, h * 0.5],
      [w * 0.5, h * 0.14],
      [w * 0.5, h * 0.86],
    ];
    for (const [dx, dy] of dots) {
      const rx = dy < h * 0.2 || dy > h * 0.8 ? 26 : 16;
      const ry = 16;
      ctx.beginPath();
      ctx.ellipse(dx, dy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#c81e1e';
      ctx.fill();
    }
  } else {
    const color = BALL_COLORS[id] ?? '#1d4ed8';
    const isStripe = id >= 9;
    if (isStripe) {
      ctx.fillStyle = color;
      ctx.fillRect(0, h * 0.25, w, h * 0.5);
    } else {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, w, h);
    }

    // Two opposing white number medallions on the equator.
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
