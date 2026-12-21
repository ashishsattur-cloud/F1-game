import * as THREE from 'three';
import { TireCompound } from '../types/game';
import { TIRE_COMPOUND_SPECS } from '../data/teamsAndCircuits';

export interface TextureBundle {
  asphalt: THREE.CanvasTexture;
  gravel: THREE.CanvasTexture;
  curb: THREE.CanvasTexture;
  carbon: THREE.CanvasTexture;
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

  // 1. Asphalt with dark racing groove and subtle aggregate speckle
  const [asphC, asphCtx] = makeCanvas(512, 512);
  asphCtx.fillStyle = '#23262d';
  asphCtx.fillRect(0, 0, 512, 512);

  // Racing line rubber darkening in the middle
  const grooveGrad = asphCtx.createLinearGradient(0, 0, 512, 0);
  grooveGrad.addColorStop(0, 'rgba(18, 20, 24, 0.05)');
  grooveGrad.addColorStop(0.2, 'rgba(14, 16, 20, 0.35)');
  grooveGrad.addColorStop(0.5, 'rgba(10, 11, 14, 0.55)');
  grooveGrad.addColorStop(0.8, 'rgba(14, 16, 20, 0.35)');
  grooveGrad.addColorStop(1, 'rgba(18, 20, 24, 0.05)');
  asphCtx.fillStyle = grooveGrad;
  asphCtx.fillRect(0, 0, 512, 512);

  // Aggregate grain
  for (let i = 0; i < 16000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const shade = 26 + Math.floor(Math.random() * 34);
    asphCtx.fillStyle = `rgb(${shade},${shade + 1},${shade + 4})`;
    asphCtx.fillRect(x, y, 2, 2);
  }

  // Crisp white track edge lines
  asphCtx.fillStyle = '#e2e8f0';
  asphCtx.fillRect(14, 0, 12, 512);
  asphCtx.fillRect(486, 0, 12, 512);

  const asphalt = finishTexture(asphC, aniso, 1, 1);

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

  // 3. 2x2 Diagonal Carbon-Fiber Twill Weave
  const [carbC, carbCtx] = makeCanvas(128, 128);
  carbCtx.fillStyle = '#11141a';
  carbCtx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 8) {
    for (let x = 0; x < 128; x += 8) {
      const phase = ((x + y) >> 3) % 4;
      carbCtx.fillStyle =
        phase === 0 ? '#2b3240' : phase === 1 ? '#1e232e' : phase === 2 ? '#12151c' : '#181c25';
      carbCtx.fillRect(x, y, 7, 7);
    }
  }
  const carbon = finishTexture(carbC, aniso, 6, 6);

  // 4. Start/Finish Checkered Line & Grid Boxes
  const [sfC, sfCtx] = makeCanvas(512, 128);
  sfCtx.fillStyle = '#1b1e25';
  sfCtx.fillRect(0, 0, 512, 128);
  const cell = 32;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 16; col++) {
      sfCtx.fillStyle = (row + col) % 2 === 0 ? '#f8fafc' : '#0f172a';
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
  wcCtx.fillStyle = '#141820';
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
    tctx.fillStyle = '#121316';
    tctx.fillRect(0, 0, 256, 256);

    // Outer compound stripe ring (dual F1 Pirelli-style arcs)
    tctx.strokeStyle = spec.color;
    tctx.lineWidth = 14;
    tctx.beginPath();
    tctx.arc(128, 128, 100, 0.18, Math.PI - 0.18);
    tctx.stroke();
    tctx.beginPath();
    tctx.arc(128, 128, 100, Math.PI + 0.18, Math.PI * 2 - 0.18);
    tctx.stroke();

    // Inner aero rim ring
    tctx.fillStyle = '#1a1e26';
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

  return {
    asphalt,
    gravel,
    curb,
    carbon,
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
    dispose: () => {
      asphalt.dispose();
      gravel.dispose();
      curb.dispose();
      carbon.dispose();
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
    },
  };
}
