import * as THREE from 'three';
import { TireCompound } from '../types/game';
import { TIRE_COMPOUND_SPECS } from '../data/teamsAndCircuits';

export interface TextureBundle {
  asphalt: THREE.CanvasTexture;
  asphaltNormal: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  gravel: THREE.CanvasTexture;
  curb: THREE.CanvasTexture;
  carbon: THREE.CanvasTexture;
  carbonNormal: THREE.CanvasTexture;
  startFinish: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  pitGantry: THREE.CanvasTexture;
  brake150: THREE.CanvasTexture;
  brake100: THREE.CanvasTexture;
  brake50: THREE.CanvasTexture;
  drsBoard: THREE.CanvasTexture;
  steeringDisplay: THREE.CanvasTexture;
  aeroWheelCover: THREE.CanvasTexture;
  scuffDecal: THREE.CanvasTexture;
  tireSidewalls: Record<TireCompound, THREE.CanvasTexture>;
  tireTreads: Record<'slick' | 'inter' | 'wet', THREE.CanvasTexture>;
  tireTreadNormals: Record<'slick' | 'inter' | 'wet', THREE.CanvasTexture>;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finishTexture(
  canvas: HTMLCanvasElement,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1,
  isColor = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

export function createProceduralTextures(maxAnisotropy: number): TextureBundle {
  const aniso = Math.min(maxAnisotropy || 4, 16);

  // 1. Asphalt with warm-neutral broadcast tarmac tone and subtle charcoal racing groove
  const [asphC, asphCtx] = makeCanvas(512, 512);
  asphCtx.fillStyle = '#5a5b57';
  asphCtx.fillRect(0, 0, 512, 512);

  // Gentle rubbered racing groove down the center
  const grooveGrad = asphCtx.createLinearGradient(0, 0, 512, 0);
  grooveGrad.addColorStop(0, 'rgba(64, 63, 58, 0.05)');
  grooveGrad.addColorStop(0.22, 'rgba(54, 53, 49, 0.20)');
  grooveGrad.addColorStop(0.5, 'rgba(44, 43, 40, 0.32)');
  grooveGrad.addColorStop(0.78, 'rgba(54, 53, 49, 0.20)');
  grooveGrad.addColorStop(1, 'rgba(64, 63, 58, 0.05)');
  asphCtx.fillStyle = grooveGrad;
  asphCtx.fillRect(0, 0, 512, 512);

  // Subtle warm-neutral mineral aggregate grain
  for (let i = 0; i < 16000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const shade = 74 + Math.floor(Math.random() * 38);
    asphCtx.fillStyle = `rgb(${shade + 2},${shade + 1},${shade - 2})`;
    asphCtx.fillRect(x, y, 2, 2);
  }

  // Crisp muted cream outer track edge lines + subtle warm ochre inner border line
  asphCtx.fillStyle = '#d4cfc4';
  asphCtx.fillRect(14, 0, 11, 512);
  asphCtx.fillRect(487, 0, 11, 512);
  asphCtx.fillStyle = 'rgba(202, 174, 108, 0.72)';
  asphCtx.fillRect(30, 0, 4, 512);
  asphCtx.fillRect(478, 0, 4, 512);

  const asphalt = finishTexture(asphC, aniso, 1, 1);

  // 1a. Asphalt Aggregate Micro-Grain Normal & Roughness Maps (linear space)
  const [anC, anCtx] = makeCanvas(256, 256);
  const anImg = anCtx.createImageData(256, 256);
  const hField = new Float32Array(256 * 256);
  for (let i = 0; i < hField.length; i++) {
    hField[i] = Math.random() * 0.72 + (i % 7 === 0 ? 0.28 : 0);
  }
  const nStrength = 2.0;
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const hL = hField[y * 256 + ((x + 255) & 255)];
      const hR = hField[y * 256 + ((x + 1) & 255)];
      const hD = hField[((y + 255) & 255) * 256 + x];
      const hU = hField[((y + 1) & 255) * 256 + x];
      const dx = (hL - hR) * nStrength;
      const dy = (hD - hU) * nStrength;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const p = (y * 256 + x) * 4;
      anImg.data[p] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      anImg.data[p + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      anImg.data[p + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      anImg.data[p + 3] = 255;
    }
  }
  anCtx.putImageData(anImg, 0, 0);
  const asphaltNormal = finishTexture(anC, aniso, 1, 1, false);

  const [arC, arCtx] = makeCanvas(256, 256);
  // Rubbered center racing line is slightly smoother than gritty off-line aggregate
  const arGrad = arCtx.createLinearGradient(0, 0, 256, 0);
  arGrad.addColorStop(0, '#dedede');
  arGrad.addColorStop(0.24, '#c8c8c8');
  arGrad.addColorStop(0.5, '#a8a8a8');
  arGrad.addColorStop(0.76, '#c8c8c8');
  arGrad.addColorStop(1, '#dedede');
  arCtx.fillStyle = arGrad;
  arCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 6500; i++) {
    const gx = Math.random() * 256;
    const gy = Math.random() * 256;
    const gv = 155 + Math.floor(Math.random() * 88);
    arCtx.fillStyle = `rgba(${gv},${gv},${gv},0.28)`;
    arCtx.fillRect(gx, gy, 2, 2);
  }
  const asphaltRoughness = finishTexture(arC, aniso, 1, 1, false);

  // 1b. Raked Golden-Tan F1 Gravel Trap with pebble aggregate & grooming ridges
  const [gravC, gravCtx] = makeCanvas(256, 256);
  gravCtx.fillStyle = '#c4a97d';
  gravCtx.fillRect(0, 0, 256, 256);
  // Subtle parallel FIA rake grooves running along the trap
  for (let x = 0; x < 256; x += 16) {
    gravCtx.fillStyle = 'rgba(130, 102, 62, 0.28)';
    gravCtx.fillRect(x, 0, 6, 256);
    gravCtx.fillStyle = 'rgba(232, 214, 178, 0.22)';
    gravCtx.fillRect(x + 6, 0, 5, 256);
  }
  // Multi-tone pebble grain
  for (let i = 0; i < 6500; i++) {
    const px = Math.random() * 256;
    const py = Math.random() * 256;
    const pr = 1 + Math.random() * 2.1;
    const tone = Math.random();
    gravCtx.fillStyle =
      tone < 0.3
        ? `rgba(110, 88, 56, ${(0.55 + Math.random() * 0.35).toFixed(2)})`
        : tone < 0.7
          ? `rgba(218, 198, 160, ${(0.55 + Math.random() * 0.35).toFixed(2)})`
          : `rgba(168, 142, 100, ${(0.5 + Math.random() * 0.4).toFixed(2)})`;
    gravCtx.beginPath();
    gravCtx.arc(px, py, pr, 0, Math.PI * 2);
    gravCtx.fill();
  }
  const gravel = finishTexture(gravC, aniso, 1, 1);

  // 2. Red & White FIA Curbs
  const [curbC, curbCtx] = makeCanvas(128, 256);
  curbCtx.fillStyle = '#e10600';
  curbCtx.fillRect(0, 0, 128, 128);
  curbCtx.fillStyle = '#f8fafc';
  curbCtx.fillRect(0, 128, 128, 128);
  curbCtx.fillStyle = 'rgba(0,0,0,0.18)';
  curbCtx.fillRect(0, 0, 18, 256);
  const curb = finishTexture(curbC, aniso, 1, 1);

  // 3. Crisp 2x2 Diagonal Carbon-Fiber Twill Weave (sharp readability on halo & aero)
  const [carbC, carbCtx] = makeCanvas(128, 128);
  carbCtx.fillStyle = '#323842';
  carbCtx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 8) {
    for (let x = 0; x < 128; x += 8) {
      const phase = ((x + y) >> 3) % 4;
      carbCtx.fillStyle =
        phase === 0 ? '#4d5564' : phase === 1 ? '#323845' : phase === 2 ? '#1a1f28' : '#252b35';
      carbCtx.fillRect(x, y, 7, 7);
    }
  }
  const carbon = finishTexture(carbC, aniso, 6, 6);

  // 3a. Carbon-Fiber 2x2 Twill Normal Map (linear space)
  const [cnC, cnCtx] = makeCanvas(128, 128);
  const cnImg = cnCtx.createImageData(128, 128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const cellX = x >> 3;
      const cellY = y >> 3;
      const localX = (x & 7) / 7;
      const localY = (y & 7) / 7;
      const diag = (cellX + cellY) % 4 < 2;
      const dx = diag ? (localX - 0.5) * 0.82 : (localY - 0.5) * 0.34;
      const dy = diag ? (localY - 0.5) * 0.34 : (localX - 0.5) * 0.82;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const p = (y * 128 + x) * 4;
      cnImg.data[p] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      cnImg.data[p + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      cnImg.data[p + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      cnImg.data[p + 3] = 255;
    }
  }
  cnCtx.putImageData(cnImg, 0, 0);
  const carbonNormal = finishTexture(cnC, aniso, 6, 6, false);

  // 4. Start/Finish Checkered Line & Grid Boxes
  const [sfC, sfCtx] = makeCanvas(512, 128);
  sfCtx.fillStyle = '#2e343e';
  sfCtx.fillRect(0, 0, 512, 128);
  const cell = 32;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 16; col++) {
      sfCtx.fillStyle = (row + col) % 2 === 0 ? '#d2cfc8' : '#2c3442';
      sfCtx.fillRect(col * cell, row * cell, cell, cell);
    }
  }
  const startFinish = finishTexture(sfC, aniso, 1, 1);

  // 5. Contact Shadow (radial soft blob under car)
  const [shC, shCtx] = makeCanvas(256, 256);
  const shGrad = shCtx.createRadialGradient(128, 128, 18, 128, 128, 122);
  shGrad.addColorStop(0, 'rgba(0,0,0,0.82)');
  shGrad.addColorStop(0.55, 'rgba(0,0,0,0.42)');
  shGrad.addColorStop(1, 'rgba(0,0,0,0)');
  shCtx.fillStyle = shGrad;
  shCtx.fillRect(0, 0, 256, 256);
  const contactShadow = finishTexture(shC, aniso, 1, 1);
  contactShadow.wrapS = THREE.ClampToEdgeWrapping;
  contactShadow.wrapT = THREE.ClampToEdgeWrapping;

  // 6. Pit Gantry Banner
  const [ganC, ganCtx] = makeCanvas(1024, 192);
  ganCtx.fillStyle = '#0f131a';
  ganCtx.fillRect(0, 0, 1024, 192);
  ganCtx.fillStyle = '#e10600';
  ganCtx.fillRect(0, 0, 1024, 18);
  ganCtx.fillRect(0, 174, 1024, 18);
  ganCtx.fillStyle = '#f8fafc';
  ganCtx.font = 'bold 64px sans-serif';
  ganCtx.textAlign = 'center';
  ganCtx.textBaseline = 'middle';
  ganCtx.fillText('APEX GRID GRAND PRIX', 512, 98);
  const pitGantry = finishTexture(ganC, aniso, 1, 1);

  // 7. Braking Boards
  const makeBoard = (label: string, bg: string, fg: string) => {
    const [bc, bctx] = makeCanvas(256, 128);
    bctx.fillStyle = bg;
    bctx.fillRect(0, 0, 256, 128);
    bctx.strokeStyle = fg;
    bctx.lineWidth = 8;
    bctx.strokeRect(8, 8, 240, 112);
    bctx.fillStyle = fg;
    bctx.font = 'bold 68px monospace';
    bctx.textAlign = 'center';
    bctx.textBaseline = 'middle';
    bctx.fillText(label, 128, 66);
    const t = finishTexture(bc, aniso, 1, 1);
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };

  const brake150 = makeBoard('150', '#111827', '#f8fafc');
  const brake100 = makeBoard('100', '#111827', '#f8fafc');
  const brake50 = makeBoard('50', '#e10600', '#f8fafc');
  const drsBoard = makeBoard('DRS', '#064e3b', '#10b981');

  // 8. Cockpit Steering Wheel Multi-LED OLED Display
  const [swC, swCtx] = makeCanvas(256, 128);
  swCtx.fillStyle = '#070a10';
  swCtx.fillRect(0, 0, 256, 128);
  swCtx.strokeStyle = '#334155';
  swCtx.lineWidth = 4;
  swCtx.strokeRect(4, 4, 248, 120);
  // 15 Shift LEDs across top bar
  for (let i = 0; i < 15; i++) {
    swCtx.fillStyle = i < 5 ? '#10b981' : i < 10 ? '#ef4444' : '#38bdf8';
    swCtx.fillRect(14 + i * 15.5, 10, 11, 11);
  }
  swCtx.fillStyle = '#10b981';
  swCtx.font = 'bold 20px monospace';
  swCtx.fillText('-0.14', 18, 52);
  swCtx.fillStyle = '#38bdf8';
  swCtx.fillText('ERS 88%', 156, 52);
  swCtx.fillStyle = '#f8fafc';
  swCtx.font = 'bold 54px monospace';
  swCtx.textAlign = 'center';
  swCtx.fillText('4', 128, 96);
  swCtx.textAlign = 'left';
  swCtx.fillStyle = '#f59e0b';
  swCtx.font = 'bold 16px monospace';
  swCtx.fillText('BB 56.5', 16, 112);
  swCtx.fillText('STR 3', 176, 112);
  const steeringDisplay = finishTexture(swC, aniso, 1, 1);
  steeringDisplay.wrapS = THREE.ClampToEdgeWrapping;
  steeringDisplay.wrapT = THREE.ClampToEdgeWrapping;

  // 9. Sculpted F1 Aero Wheel Cover Texture (carbon disc + radial aero vanes)
  const [wcC, wcCtx] = makeCanvas(256, 256);
  wcCtx.fillStyle = '#2a303b';
  wcCtx.fillRect(0, 0, 256, 256);
  const wGrad = wcCtx.createRadialGradient(128, 128, 16, 128, 128, 124);
  wGrad.addColorStop(0, '#2a303d');
  wGrad.addColorStop(0.6, '#151922');
  wGrad.addColorStop(1, '#0d1017');
  wcCtx.fillStyle = wGrad;
  wcCtx.beginPath();
  wcCtx.arc(128, 128, 124, 0, Math.PI * 2);
  wcCtx.fill();
  wcCtx.strokeStyle = '#475569';
  wcCtx.lineWidth = 4;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    wcCtx.beginPath();
    wcCtx.moveTo(128 + Math.cos(a) * 34, 128 + Math.sin(a) * 34);
    wcCtx.lineTo(128 + Math.cos(a + 0.18) * 114, 128 + Math.sin(a + 0.18) * 114);
    wcCtx.stroke();
  }
  wcCtx.strokeStyle = '#94a3b8';
  wcCtx.lineWidth = 3;
  wcCtx.beginPath();
  wcCtx.arc(128, 128, 92, 0, Math.PI * 2);
  wcCtx.stroke();
  const aeroWheelCover = finishTexture(wcC, aniso, 1, 1);
  aeroWheelCover.wrapS = THREE.ClampToEdgeWrapping;
  aeroWheelCover.wrapT = THREE.ClampToEdgeWrapping;

  // 10. Tire Sidewalls per Compound
  const tireSidewalls = {} as Record<TireCompound, THREE.CanvasTexture>;
  (Object.keys(TIRE_COMPOUND_SPECS) as TireCompound[]).forEach((comp) => {
    const spec = TIRE_COMPOUND_SPECS[comp];
    const [tc, tctx] = makeCanvas(256, 256);
    tctx.fillStyle = '#282b30';
    tctx.fillRect(0, 0, 256, 256);

    // Outer compound stripe ring (sleek thin F1 broadcast arcs)
    tctx.strokeStyle = spec.color;
    tctx.lineWidth = 10;
    tctx.beginPath();
    tctx.arc(128, 128, 103, 0.16, Math.PI - 0.16);
    tctx.stroke();
    tctx.beginPath();
    tctx.arc(128, 128, 103, Math.PI + 0.16, Math.PI * 2 - 0.16);
    tctx.stroke();

    // Inner aero rim ring
    tctx.fillStyle = '#2d333d';
    tctx.beginPath();
    tctx.arc(128, 128, 72, 0, Math.PI * 2);
    tctx.fill();

    // Radial aero cover louvers
    tctx.strokeStyle = '#475569';
    tctx.lineWidth = 4;
    for (let s = 0; s < 8; s++) {
      const ang = (s / 8) * Math.PI * 2;
      tctx.beginPath();
      tctx.moveTo(128 + Math.cos(ang) * 20, 128 + Math.sin(ang) * 20);
      tctx.lineTo(128 + Math.cos(ang + 0.14) * 66, 128 + Math.sin(ang + 0.14) * 66);
      tctx.stroke();
    }

    // Center wheel nut
    tctx.fillStyle = comp === 'soft' ? '#ef4444' : '#e2e8f0';
    tctx.beginPath();
    tctx.arc(128, 128, 14, 0, Math.PI * 2);
    tctx.fill();

    const tex = finishTexture(tc, aniso, 1, 1);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tireSidewalls[comp] = tex;
  });

  // 11. Collision Scuff, Carbon Scrape & Burn Mark Decal Texture (alpha-masked)
  const [scC, scCtx] = makeCanvas(256, 128);
  scCtx.clearRect(0, 0, 256, 128);
  for (let i = 0; i < 42; i++) {
    const sx = 12 + Math.random() * 140;
    const sy = 14 + Math.random() * 100;
    const len = 34 + Math.random() * 95;
    const thick = 1.5 + Math.random() * 5.5;
    const isLightScratch = i % 4 === 0;
    scCtx.strokeStyle = isLightScratch
      ? `rgba(203, 213, 225, ${(0.3 + Math.random() * 0.35).toFixed(2)})`
      : `rgba(12, 14, 18, ${(0.45 + Math.random() * 0.42).toFixed(2)})`;
    scCtx.lineWidth = thick;
    scCtx.lineCap = 'round';
    scCtx.beginPath();
    scCtx.moveTo(sx, sy);
    scCtx.lineTo(sx + len, sy + (Math.random() - 0.5) * 14);
    scCtx.stroke();
  }
  const scorchGrad = scCtx.createRadialGradient(128, 64, 12, 128, 64, 108);
  scorchGrad.addColorStop(0, 'rgba(10, 12, 16, 0.72)');
  scorchGrad.addColorStop(0.55, 'rgba(24, 28, 36, 0.35)');
  scorchGrad.addColorStop(1, 'rgba(10, 12, 16, 0)');
  scCtx.fillStyle = scorchGrad;
  scCtx.fillRect(0, 0, 256, 128);
  const scuffDecal = finishTexture(scC, aniso, 1, 1);
  scuffDecal.wrapS = THREE.ClampToEdgeWrapping;
  scuffDecal.wrapT = THREE.ClampToEdgeWrapping;

  // 12. Procedural Tire Tread Albedo & Normal Maps (subtle rubber grain, mold seams & wet grooves)
  const makeTreadPair = (mode: 'slick' | 'inter' | 'wet') => {
    const w = 256;
    const h = 256;
    const [tc, tctx] = makeCanvas(w, h);
    tctx.fillStyle = '#2d3035';
    tctx.fillRect(0, 0, w, h);

    // Subtle matte center contact sheen & fine circumferential grain bands
    for (let y = 0; y < h; y++) {
      const band = Math.sin(y * 0.45) * 3 + Math.sin(y * 1.9) * 1.5;
      const crown = Math.sin((y / h) * Math.PI);
      const shade = Math.round(30 + crown * 8 + band);
      tctx.fillStyle = `rgb(${shade},${shade + 1},${shade + 2})`;
      tctx.fillRect(0, y, w, 1);
    }

    // Subtle micro-rubber grain speckles & fine horizontal scrub marks
    for (let i = 0; i < 8200; i++) {
      const gx = Math.random() * w;
      const gy = Math.random() * h;
      const v = 22 + Math.floor(Math.random() * 24);
      tctx.fillStyle = `rgba(${v},${v + 1},${v + 1},0.42)`;
      tctx.fillRect(gx, gy, Math.random() < 0.72 ? 2 : 4, 1.2);
    }
    // Faint Pirelli factory circumferential mold lines on slicks
    if (mode === 'slick') {
      tctx.fillStyle = 'rgba(8, 9, 12, 0.45)';
      tctx.fillRect(0, Math.round(h * 0.25), w, 2);
      tctx.fillRect(0, Math.round(h * 0.5), w, 2);
      tctx.fillRect(0, Math.round(h * 0.75), w, 2);
    } else if (mode === 'inter') {
      // Intermediate chevron drainage sipes
      tctx.strokeStyle = 'rgba(5, 6, 8, 0.88)';
      tctx.lineWidth = 4.5;
      for (let x = -32; x < w + 32; x += 18) {
        tctx.beginPath();
        tctx.moveTo(x, h * 0.14);
        tctx.lineTo(x + 14, h * 0.44);
        tctx.moveTo(x, h * 0.86);
        tctx.lineTo(x + 14, h * 0.56);
        tctx.stroke();
      }
      tctx.fillStyle = 'rgba(5, 6, 8, 0.85)';
      tctx.fillRect(0, Math.round(h * 0.47), w, 6);
    } else {
      // Full Wet deep circumferential + angled sipes
      tctx.strokeStyle = 'rgba(4, 5, 7, 0.94)';
      tctx.lineWidth = 6.5;
      for (let x = -32; x < w + 32; x += 20) {
        tctx.beginPath();
        tctx.moveTo(x, h * 0.1);
        tctx.lineTo(x + 18, h * 0.42);
        tctx.moveTo(x, h * 0.9);
        tctx.lineTo(x + 18, h * 0.58);
        tctx.stroke();
      }
      tctx.fillStyle = 'rgba(4, 5, 7, 0.92)';
      tctx.fillRect(0, Math.round(h * 0.28), w, 7);
      tctx.fillRect(0, Math.round(h * 0.48), w, 8);
      tctx.fillRect(0, Math.round(h * 0.69), w, 7);
    }

    // Derive tangent-space normal map directly from tread canvas luminance
    const src = tctx.getImageData(0, 0, w, h).data;
    const [nc, nctx] = makeCanvas(w, h);
    const nImg = nctx.createImageData(w, h);
    const bumpGain = mode === 'slick' ? 0.11 : 0.2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const l = src[(y * w + ((x + w - 1) % w)) * 4];
        const r = src[(y * w + ((x + 1) % w)) * 4];
        const d = src[(((y + h - 1) % h) * w + x) * 4];
        const u = src[(((y + 1) % h) * w + x) * 4];
        const dx = (l - r) * bumpGain;
        const dy = (d - u) * bumpGain;
        const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        const p = (y * w + x) * 4;
        nImg.data[p] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
        nImg.data[p + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
        nImg.data[p + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
        nImg.data[p + 3] = 255;
      }
    }
    nctx.putImageData(nImg, 0, 0);

    return {
      albedo: finishTexture(tc, aniso, 2, 1, true),
      normal: finishTexture(nc, aniso, 2, 1, false),
    };
  };

  const treadSlick = makeTreadPair('slick');
  const treadInter = makeTreadPair('inter');
  const treadWet = makeTreadPair('wet');
  const tireTreads = {
    slick: treadSlick.albedo,
    inter: treadInter.albedo,
    wet: treadWet.albedo,
  };
  const tireTreadNormals = {
    slick: treadSlick.normal,
    inter: treadInter.normal,
    wet: treadWet.normal,
  };

  return {
    asphalt,
    asphaltNormal,
    asphaltRoughness,
    gravel,
    curb,
    carbon,
    carbonNormal,
    startFinish,
    contactShadow,
    pitGantry,
    brake150,
    brake100,
    brake50,
    drsBoard,
    steeringDisplay,
    aeroWheelCover,
    scuffDecal,
    tireSidewalls,
    tireTreads,
    tireTreadNormals,
    dispose: () => {
      asphalt.dispose();
      asphaltNormal.dispose();
      asphaltRoughness.dispose();
      gravel.dispose();
      curb.dispose();
      carbon.dispose();
      carbonNormal.dispose();
      startFinish.dispose();
      contactShadow.dispose();
      pitGantry.dispose();
      brake150.dispose();
      brake100.dispose();
      brake50.dispose();
      drsBoard.dispose();
      steeringDisplay.dispose();
      aeroWheelCover.dispose();
      scuffDecal.dispose();
      Object.values(tireSidewalls).forEach((t) => t.dispose());
      Object.values(tireTreads).forEach((t) => t.dispose());
      Object.values(tireTreadNormals).forEach((t) => t.dispose());
    },
  };
}
