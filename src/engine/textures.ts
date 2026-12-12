import * as THREE from 'three';
import { TireCompound } from '../types/game';
import { TIRE_COMPOUND_SPECS } from '../data/teamsAndCircuits';

export interface TextureBundle {
  asphalt: THREE.CanvasTexture;
  curb: THREE.CanvasTexture;
  carbon: THREE.CanvasTexture;
  startFinish: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  pitGantry: THREE.CanvasTexture;
  brake150: THREE.CanvasTexture;
  brake100: THREE.CanvasTexture;
  brake50: THREE.CanvasTexture;
  drsBoard: THREE.CanvasTexture;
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

  // 2. Red & White FIA Curbs
  const [curbC, curbCtx] = makeCanvas(128, 256);
  curbCtx.fillStyle = '#e10600';
  curbCtx.fillRect(0, 0, 128, 128);
  curbCtx.fillStyle = '#f8fafc';
  curbCtx.fillRect(0, 128, 128, 128);
  curbCtx.fillStyle = 'rgba(0,0,0,0.18)';
  curbCtx.fillRect(0, 0, 18, 256);
  const curb = finishTexture(curbC, aniso, 1, 1);

  // 3. Carbon Fiber Weave
  const [carbC, carbCtx] = makeCanvas(128, 128);
  carbCtx.fillStyle = '#14171d';
  carbCtx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 8) {
    for (let x = 0; x < 128; x += 8) {
      carbCtx.fillStyle = (x + y) % 16 === 0 ? '#232833' : '#101217';
      carbCtx.fillRect(x, y, 7, 7);
    }
  }
  const carbon = finishTexture(carbC, aniso, 4, 4);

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

  // 8. Tire Sidewalls per Compound
  const tireSidewalls = {} as Record<TireCompound, THREE.CanvasTexture>;
  (Object.keys(TIRE_COMPOUND_SPECS) as TireCompound[]).forEach((comp) => {
    const spec = TIRE_COMPOUND_SPECS[comp];
    const [tc, tctx] = makeCanvas(256, 256);
    tctx.fillStyle = '#121316';
    tctx.fillRect(0, 0, 256, 256);

    // Outer compound stripe ring
    tctx.strokeStyle = spec.color;
    tctx.lineWidth = 14;
    tctx.beginPath();
    tctx.arc(128, 128, 96, 0, Math.PI * 2);
    tctx.stroke();

    // Inner wheel hub dark metallic ring
    tctx.fillStyle = '#1e222a';
    tctx.beginPath();
    tctx.arc(128, 128, 64, 0, Math.PI * 2);
    tctx.fill();

    // Spoke marks
    tctx.strokeStyle = '#64748b';
    tctx.lineWidth = 5;
    for (let s = 0; s < 5; s++) {
      const ang = (s / 5) * Math.PI * 2;
      tctx.beginPath();
      tctx.moveTo(128 + Math.cos(ang) * 16, 128 + Math.sin(ang) * 16);
      tctx.lineTo(128 + Math.cos(ang) * 58, 128 + Math.sin(ang) * 58);
      tctx.stroke();
    }

    // Center wheel nut
    tctx.fillStyle = comp === 'soft' ? '#ef4444' : '#cbd5e1';
    tctx.beginPath();
    tctx.arc(128, 128, 14, 0, Math.PI * 2);
    tctx.fill();

    const tex = finishTexture(tc, aniso, 1, 1);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tireSidewalls[comp] = tex;
  });

  return {
    asphalt,
    curb,
    carbon,
    startFinish,
    contactShadow,
    pitGantry,
    brake150,
    brake100,
    brake50,
    drsBoard,
    tireSidewalls,
    dispose: () => {
      asphalt.dispose();
      curb.dispose();
      carbon.dispose();
      startFinish.dispose();
      contactShadow.dispose();
      pitGantry.dispose();
      brake150.dispose();
      brake100.dispose();
      brake50.dispose();
      drsBoard.dispose();
      Object.values(tireSidewalls).forEach((t) => t.dispose());
    },
  };
}
