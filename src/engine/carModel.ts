import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  DamageState,
  TeamAdminBuildSpecs,
  TeamAdminSetup,
  TeamSpecs,
  TireCompound,
} from '../types/game';
import { TextureBundle } from './textures';

export interface F1CarRig {
  root: THREE.Group;
  chassisGroup: THREE.Group;
  frontWingLeft: THREE.Group;
  frontWingRight: THREE.Group;
  rearWingGroup: THREE.Group;
  drsFlap: THREE.Mesh;
  floorGroup: THREE.Group;
  wheelFL: THREE.Group;
  wheelFR: THREE.Group;
  wheelRL: THREE.Group;
  wheelRR: THREE.Group;
  spinFL: THREE.Group;
  spinFR: THREE.Group;
  spinRL: THREE.Group;
  spinRR: THREE.Group;
  rainLightMat: THREE.MeshStandardMaterial;
  steeringWheelLedMat: THREE.MeshStandardMaterial;
  steeringWheelMesh: THREE.Group;
  helmetGroup: THREE.Group;
  tireSidewallMeshes: THREE.Mesh[];
  setTireCompound: (compound: TireCompound) => void;
  applyDamageVisuals: (damage: DamageState, timeSec: number) => void;
  setDrsOpen: (open: boolean, dt: number) => void;
  setBrakeGlow: (heat01: number) => void;
  setPitServiceState: (activeStop: boolean, progress01: number, dt: number) => void;
  setSteerAndSpin: (
    steerAngle: number,
    spinDelta: number,
    suspensionRoll: number,
    suspensionPitch: number,
    frontLockupFactor?: number
  ) => void;
  dispose: () => void;
}

export function buildF1CarModel(
  team: TeamSpecs,
  textures: TextureBundle,
  initialCompound: TireCompound = 'medium',
  driverNumber?: number,
  buildSpecs?: TeamAdminBuildSpecs,
  setup?: TeamAdminSetup
): F1CarRig {
  const root = new THREE.Group();
  const extraTextures: THREE.Texture[] = [];
  const frontRhMm = setup?.frontRideHeightMm ?? 26;
  const rearRhMm = setup?.rearRideHeightMm ?? 52;
  const baseChassisY = 0.28 + (frontRhMm - 26) * 0.0014;
  const baseRakePitch = THREE.MathUtils.clamp(((rearRhMm - frontRhMm) - 26) * 0.00055, -0.015, 0.015);
  const chassisGroup = new THREE.Group();
  chassisGroup.position.y = baseChassisY;
  root.add(chassisGroup);
  const chassisBodyAnchor = new THREE.Group();
  chassisBodyAnchor.position.y = -0.28;
  chassisGroup.add(chassisBodyAnchor);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const mergeNormalized = (geos: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    const normalized = geos.map((g) => {
      const nonIdx = g.index ? g.toNonIndexed() : g.clone();
      if (!nonIdx.getAttribute('normal')) nonIdx.computeVertexNormals();
      if (!nonIdx.getAttribute('uv')) {
        const count = nonIdx.getAttribute('position').count;
        nonIdx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      // Strip extra attributes like tangent/color if inconsistent across primitives
      for (const attr of Object.keys(nonIdx.attributes)) {
        if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') {
          nonIdx.deleteAttribute(attr);
        }
      }
      return nonIdx;
    });
    const merged = mergeGeometries(normalized, false);
    normalized.forEach((n) => n.dispose());
    geos.forEach((g) => g.dispose());
    return trackGeo(merged);
  };

  const _bakeMat = new THREE.Matrix4();
  const _bakePos = new THREE.Vector3();
  const _bakeQuat = new THREE.Quaternion();
  const _bakeEuler = new THREE.Euler();
  const _bakeScale = new THREE.Vector3(1, 1, 1);

  const bakeInto = (
    bucket: THREE.BufferGeometry[],
    geo: THREE.BufferGeometry,
    px = 0,
    py = 0,
    pz = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1
  ) => {
    const cloned = geo.clone();
    _bakePos.set(px, py, pz);
    _bakeEuler.set(rx, ry, rz);
    _bakeQuat.setFromEuler(_bakeEuler);
    _bakeScale.set(sx, sy, sz);
    _bakeMat.compose(_bakePos, _bakeQuat, _bakeScale);
    cloned.applyMatrix4(_bakeMat);
    bucket.push(cloned);
  };

  const primaryGeos: THREE.BufferGeometry[] = [];
  const secondaryGeos: THREE.BufferGeometry[] = [];
  const accentGeos: THREE.BufferGeometry[] = [];
  const carbonGeos: THREE.BufferGeometry[] = [];
  const matteCarbonGeos: THREE.BufferGeometry[] = [];
  const metalGeos: THREE.BufferGeometry[] = [];
  const visorGeos: THREE.BufferGeometry[] = [];
  const suspArmGeos: THREE.BufferGeometry[] = [];

  // PBR Materials with >= 0.25 roughness separation between glossy livery, matte carbon, and brushed metal
  const paintPrimary = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(team.primaryColor),
      metalness: 0.48,
      roughness: 0.17,
      envMapIntensity: 1.35,
    })
  );

  const paintSecondary = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(team.secondaryColor),
      metalness: 0.36,
      roughness: 0.24,
      envMapIntensity: 1.2,
    })
  );

  const paintAccent = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(team.accentColor),
      metalness: 0.28,
      roughness: 0.34,
    })
  );

  const carbonMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.carbon,
      color: 0x2f3542,
      metalness: 0.16,
      roughness: 0.72,
    })
  );

  const matteCarbonMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.carbon,
      color: 0x1a1e26,
      metalness: 0.12,
      roughness: 0.8,
    })
  );

  const metalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8dee9,
      metalness: 0.92,
      roughness: 0.22,
    })
  );

  const titaniumExhaustMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      emissive: new THREE.Color(0xf97316),
      emissiveIntensity: 0.28,
      metalness: 0.94,
      roughness: 0.24,
    })
  );

  const mirrorFaceMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.96,
      roughness: 0.08,
      envMapIntensity: 1.4,
    })
  );

  const rubberMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x14161b,
      metalness: 0.04,
      roughness: 0.88,
    })
  );

  const visorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x09111f,
      metalness: 0.88,
      roughness: 0.08,
      envMapIntensity: 1.35,
    })
  );

  const rainLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff1e00,
      emissive: new THREE.Color(0xff1100),
      emissiveIntensity: 0.35,
      roughness: 0.28,
    })
  );

  const steeringWheelLedMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.steeringDisplay,
      color: 0xffffff,
      emissive: new THREE.Color(0x22d3ee),
      emissiveMap: textures.steeringDisplay,
      emissiveIntensity: 1.35,
      roughness: 0.18,
    })
  );

  const brakeRotorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x252830,
      emissive: new THREE.Color(0xff3300),
      emissiveIntensity: 0,
      metalness: 0.45,
      roughness: 0.55,
    })
  );

  const caliperMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.88,
      roughness: 0.25,
    })
  );

  const aeroCoverMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.aeroWheelCover,
      color: 0xffffff,
      metalness: 0.42,
      roughness: 0.45,
    })
  );

  // Contact Shadow Plane grounded at y = 0.015
  const shadowPlane = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(2.8, 5.9)),
    trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.contactShadow,
        transparent: true,
        depthWrite: false,
        opacity: 0.76,
      })
    )
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.015;
  root.add(shadowPlane);

  // Car orientation: Forward = -Z, Rear = +Z, Left = -X, Right = +X
  // 1. Sculpted Venturi Ground-Effect Floor, Bargeboard Strakes & Diffuser
  const floorGroup = new THREE.Group();
  const floorShape = new THREE.Shape();
  // Planar X-Z footprint (Shape X -> world X, Shape Y -> world Z after +90deg X rotation)
  floorShape.moveTo(-0.34, -0.92);
  floorShape.lineTo(0.34, -0.92);
  floorShape.lineTo(0.84, -0.58);
  floorShape.lineTo(0.88, 0.25);
  floorShape.lineTo(0.74, 1.15);
  floorShape.lineTo(0.56, 1.98);
  floorShape.lineTo(-0.56, 1.98);
  floorShape.lineTo(-0.74, 1.15);
  floorShape.lineTo(-0.88, 0.25);
  floorShape.lineTo(-0.84, -0.58);
  floorShape.closePath();

  const floorDeckGeo = new THREE.ExtrudeGeometry(floorShape, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  floorDeckGeo.rotateX(Math.PI / 2);
  bakeInto(matteCarbonGeos, floorDeckGeo, 0, 0.1, 0);
  floorDeckGeo.dispose();

  // Venturi tunnel fences + floor-edge aero winglet trim
  const floorEdgeScale =
    buildSpecs?.floorSpec === 'extreme_seal'
      ? 1.07
      : buildSpecs?.floorSpec === 'high_clearance'
        ? 0.92
        : 1.0;
  const bargeGeo = new THREE.BoxGeometry(0.03, 0.17 * floorEdgeScale, 0.56);
  const edgeWingGeo = new THREE.BoxGeometry(0.055 * floorEdgeScale, 0.04, 1.68);
  const cutoutGeo = new THREE.BoxGeometry(0.06, 0.08 * floorEdgeScale, 0.65);
  [-1, 1].forEach((side) => {
    bakeInto(carbonGeos, bargeGeo, side * 0.62, 0.15, -0.74, 0, side * -0.18, 0);
    bakeInto(accentGeos, edgeWingGeo, side * (0.85 + 0.02 * floorEdgeScale), 0.115, 0.18, 0, side * 0.04, 0);
    bakeInto(carbonGeos, cutoutGeo, side * 0.66, 0.13, 1.38, 0, side * 0.16, 0);
  });
  bargeGeo.dispose();
  edgeWingGeo.dispose();
  cutoutGeo.dispose();

  // 5-Strake Rear Diffuser + Twin-Element Beam Wing
  const finGeo = new THREE.BoxGeometry(0.026, 0.16, 0.46);
  for (let i = -2; i <= 2; i++) {
    bakeInto(carbonGeos, finGeo, i * 0.21, 0.15, 1.98, -0.25, 0, 0);
  }
  finGeo.dispose();
  const beamGeo = new THREE.BoxGeometry(0.96, 0.03, 0.22);
  bakeInto(matteCarbonGeos, beamGeo, 0, 0.34, 2.02, 0.24, 0, 0);
  beamGeo.dispose();
  chassisBodyAnchor.add(floorGroup);

  // 2. Sculpted Monocoque Tub, Drooping Nose Cone & Pitot Tube
  const tubShape = new THREE.Shape();
  tubShape.moveTo(-0.27, -1.24);
  tubShape.lineTo(0.27, -1.24);
  tubShape.lineTo(0.34, -0.45);
  tubShape.lineTo(0.34, 0.35);
  tubShape.lineTo(0.24, 1.28);
  tubShape.lineTo(-0.24, 1.28);
  tubShape.lineTo(-0.34, 0.35);
  tubShape.lineTo(-0.34, -0.45);
  tubShape.closePath();

  const tubGeo = new THREE.ExtrudeGeometry(tubShape, {
    depth: 0.31,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  tubGeo.rotateX(Math.PI / 2);
  bakeInto(primaryGeos, tubGeo, 0, 0.51, 0);
  tubGeo.dispose();

  // Cockpit side coaming collar & headrest bolster
  const coamingGeo = new THREE.BoxGeometry(0.06, 0.11, 0.72);
  [-1, 1].forEach((side) => {
    bakeInto(matteCarbonGeos, coamingGeo, side * 0.28, 0.54, -0.14);
  });
  coamingGeo.dispose();
  const headrestGeo = new THREE.BoxGeometry(0.32, 0.12, 0.24);
  bakeInto(secondaryGeos, headrestGeo, 0, 0.55, 0.12);
  headrestGeo.dispose();

  // Drooping Tapered F1 Nose Cone
  const noseShape = new THREE.Shape();
  noseShape.moveTo(-0.25, 0);
  noseShape.lineTo(0.25, 0);
  noseShape.lineTo(0.085, 1.44);
  noseShape.lineTo(-0.085, 1.44);
  noseShape.closePath();
  const noseGeo = new THREE.ExtrudeGeometry(noseShape, {
    depth: 0.16,
    bevelEnabled: true,
    bevelThickness: 0.036,
    bevelSize: 0.028,
    bevelSegments: 2,
  });
  noseGeo.rotateX(Math.PI / 2);
  bakeInto(primaryGeos, noseGeo, 0, 0.38, -1.2, 0.09, 0, 0);
  noseGeo.dispose();

  // Nose vanity panel & tip accent stripe
  const noseStripeGeo = new THREE.BoxGeometry(0.14, 0.026, 1.38);
  bakeInto(accentGeos, noseStripeGeo, 0, 0.415, -1.82, 0.095, 0, 0);
  noseStripeGeo.dispose();

  // Metallic Nose-Tip Pitot Sensor Array + Aero Canard
  const pitotBaseGeo = new THREE.CylinderGeometry(0.012, 0.016, 0.08, 6);
  bakeInto(carbonGeos, pitotBaseGeo, 0, 0.43, -1.55, 0.2, 0, 0);
  pitotBaseGeo.dispose();
  const pitotNeedleGeo = new THREE.CylinderGeometry(0.004, 0.007, 0.14, 6);
  bakeInto(metalGeos, pitotNeedleGeo, 0, 0.465, -1.62, Math.PI / 2, 0, 0);
  pitotNeedleGeo.dispose();

  // 3. Sculpted Tapered Sidepods (Deep Lower Undercut + Overbite Inlet + Cooling Louvers)
  const sidepodSideProfile = new THREE.Shape();
  // Side X-Y shape -> mapped to Z-Y after Y-rotation
  sidepodSideProfile.moveTo(0.0, 0.14);
  sidepodSideProfile.lineTo(0.18, 0.38);
  sidepodSideProfile.lineTo(-0.55, 0.42);
  sidepodSideProfile.lineTo(-1.45, 0.31);
  sidepodSideProfile.lineTo(-1.95, 0.18);
  sidepodSideProfile.lineTo(-1.95, 0.08);
  sidepodSideProfile.lineTo(-1.15, 0.1);
  sidepodSideProfile.lineTo(-0.35, 0.15);
  sidepodSideProfile.lineTo(0.0, 0.14);
  sidepodSideProfile.closePath();

  const sidepodGeo = new THREE.ExtrudeGeometry(sidepodSideProfile, {
    depth: 0.38,
    bevelEnabled: true,
    bevelThickness: 0.055,
    bevelSize: 0.045,
    bevelSegments: 2,
  });
  sidepodGeo.rotateY(Math.PI / 2);

  // Bolder Procedural Team Sponsor & Wordmark Decal Texture (for Sidepods & Rear Wing)
  const sponsorCanvas = document.createElement('canvas');
  sponsorCanvas.width = 512;
  sponsorCanvas.height = 128;
  const spCtx = sponsorCanvas.getContext('2d')!;
  spCtx.fillStyle = team.primaryColor;
  spCtx.fillRect(0, 0, 512, 128);
  spCtx.fillStyle = team.secondaryColor;
  spCtx.fillRect(0, 96, 512, 32);
  spCtx.fillStyle = team.accentColor;
  spCtx.beginPath();
  spCtx.moveTo(0, 82);
  spCtx.lineTo(512, 66);
  spCtx.lineTo(512, 86);
  spCtx.lineTo(0, 102);
  spCtx.closePath();
  spCtx.fill();
  spCtx.fillStyle = '#ffffff';
  spCtx.font = 'italic 900 44px sans-serif';
  spCtx.textAlign = 'center';
  spCtx.textBaseline = 'middle';
  spCtx.shadowColor = 'rgba(0,0,0,0.6)';
  spCtx.shadowBlur = 6;
  spCtx.fillText(team.shortName + ' RACING', 256, 48);
  const sponsorTex = new THREE.CanvasTexture(sponsorCanvas);
  sponsorTex.colorSpace = THREE.SRGBColorSpace;
  extraTextures.push(sponsorTex);
  const sponsorMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: sponsorTex,
      roughness: 0.22,
      metalness: 0.35,
      envMapIntensity: 1.25,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );

  const sidepodWidthScale =
    buildSpecs?.sidepodSpec === 'slim_zero'
      ? 0.84
      : buildSpecs?.sidepodSpec === 'high_cooling'
        ? 1.15
        : 1.0;

  const intakeMouthGeo = new THREE.BoxGeometry(0.36 * sidepodWidthScale, 0.16, 0.08);
  const overbiteGeo = new THREE.BoxGeometry(0.42 * sidepodWidthScale, 0.032, 0.16);
  const louverGeo = new THREE.BoxGeometry(0.18 * sidepodWidthScale, 0.014, 0.042);

  [-1, 1].forEach((side) => {
    bakeInto(
      primaryGeos,
      sidepodGeo,
      side > 0 ? 0.25 : -0.25 - 0.38 * sidepodWidthScale,
      0.07,
      -0.58,
      0,
      side * -0.09,
      0,
      sidepodWidthScale,
      1,
      1
    );
    bakeInto(
      matteCarbonGeos,
      intakeMouthGeo,
      side * (0.28 + 0.2 * sidepodWidthScale),
      0.36,
      -0.56,
      0,
      side * -0.08,
      0
    );
    bakeInto(
      secondaryGeos,
      overbiteGeo,
      side * (0.28 + 0.2 * sidepodWidthScale),
      0.46,
      -0.6,
      0,
      side * -0.08,
      0
    );

    // Sponsor livery decal along sidepod flank
    const podDecal = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.48, 0.24)), sponsorMat);
    podDecal.position.set(side * (0.29 + 0.38 * sidepodWidthScale), 0.33, 0.35);
    podDecal.rotation.y = (side > 0 ? Math.PI / 2 : -Math.PI / 2) + side * -0.09;
    chassisBodyAnchor.add(podDecal);

    // Cooling gill louver slats on top of each sidepod shoulder
    const louverCount = buildSpecs?.sidepodSpec === 'high_cooling' ? 8 : buildSpecs?.sidepodSpec === 'slim_zero' ? 4 : 6;
    for (let l = 0; l < louverCount; l++) {
      bakeInto(
        matteCarbonGeos,
        louverGeo,
        side * (0.26 + 0.16 * sidepodWidthScale),
        0.485 - l * 0.014,
        -0.12 + l * 0.11,
        0.12,
        side * 0.22,
        0
      );
    }
  });
  sidepodGeo.dispose();
  intakeMouthGeo.dispose();
  overbiteGeo.dispose();
  louverGeo.dispose();

  // 4. Sculpted Engine Cover, Airbox Roll Hoop, T-Cam & Sharp Shark Fin
  const coverShape = new THREE.Shape();
  coverShape.moveTo(0, 0.18);
  coverShape.lineTo(-0.38, 0.72);
  coverShape.lineTo(-1.35, 0.46);
  coverShape.lineTo(-1.68, 0.24);
  coverShape.lineTo(-1.68, 0.06);
  coverShape.lineTo(0, 0.06);
  coverShape.closePath();

  const coverGeo = new THREE.ExtrudeGeometry(coverShape, {
    depth: 0.26,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.035,
    bevelSegments: 2,
  });
  coverGeo.rotateY(Math.PI / 2);
  bakeInto(secondaryGeos, coverGeo, -0.13, 0.2, 0.16);
  coverGeo.dispose();

  // Airbox intake cavity + T-Cam pod with dual broadcast camera lenses
  const airboxGeo = new THREE.BoxGeometry(0.22, 0.15, 0.1);
  bakeInto(matteCarbonGeos, airboxGeo, 0, 0.79, 0.14);
  airboxGeo.dispose();

  const sharkFinShape = new THREE.Shape();
  sharkFinShape.moveTo(0, 0.7);
  sharkFinShape.lineTo(-0.22, 0.9);
  sharkFinShape.lineTo(-1.12, 0.76);
  sharkFinShape.lineTo(-1.32, 0.56);
  sharkFinShape.lineTo(-0.1, 0.54);
  sharkFinShape.closePath();
  const sharkFinGeo = new THREE.ExtrudeGeometry(sharkFinShape, { depth: 0.022, bevelEnabled: false });
  sharkFinGeo.rotateY(Math.PI / 2);
  bakeInto(primaryGeos, sharkFinGeo, -0.011, 0.02, 0.34);
  sharkFinGeo.dispose();

  const tCamGeo = new THREE.BoxGeometry(0.28, 0.045, 0.11);
  bakeInto(carbonGeos, tCamGeo, 0, 0.95, 0.32);
  tCamGeo.dispose();
  const lensGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.03, 6);
  [-0.12, 0.12].forEach((lx) => {
    bakeInto(visorGeos, lensGeo, lx, 0.95, 0.26, Math.PI / 2, 0, 0);
  });
  lensGeo.dispose();

  // Driver Racing Number Decals (Nose Cone + Both Sides of Shark Fin)
  const displayNum =
    driverNumber !== undefined && Number.isFinite(driverNumber)
      ? Math.max(1, Math.min(99, Math.round(driverNumber)))
      : team.drivers[0].number;
  const numCanvas = document.createElement('canvas');
  numCanvas.width = 128;
  numCanvas.height = 128;
  const nCtx = numCanvas.getContext('2d')!;
  nCtx.clearRect(0, 0, 128, 128);
  nCtx.fillStyle = team.accentColor;
  nCtx.fillRect(12, 104, 104, 10);
  nCtx.font = 'italic 900 82px sans-serif';
  nCtx.textAlign = 'center';
  nCtx.textBaseline = 'middle';
  nCtx.lineWidth = 11;
  nCtx.strokeStyle = '#070a10';
  nCtx.strokeText(String(displayNum), 64, 56);
  nCtx.fillStyle = '#ffffff';
  nCtx.fillText(String(displayNum), 64, 56);

  const numTex = new THREE.CanvasTexture(numCanvas);
  numTex.colorSpace = THREE.SRGBColorSpace;
  extraTextures.push(numTex);

  const decalMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: numTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );

  const noseDecal = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.24, 0.24)), decalMat);
  noseDecal.position.set(0, 0.455, -1.66);
  noseDecal.rotation.x = -Math.PI / 2 + 0.095;
  chassisBodyAnchor.add(noseDecal);

  [-1, 1].forEach((side) => {
    const finDecal = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.3, 0.26)), decalMat);
    finDecal.position.set(side * 0.018, 0.76, 1.06);
    finDecal.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    chassisBodyAnchor.add(finDecal);
  });

  // Pre-attached transparent collision scuff/scrape overlays (opacity driven by damage)
  const makeScuffMat = () =>
    trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.scuffDecal,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    );
  const noseScuffMat = makeScuffMat();
  const noseScuffMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.34, 0.85)), noseScuffMat);
  noseScuffMesh.position.set(0, 0.462, -1.78);
  noseScuffMesh.rotation.x = -Math.PI / 2 + 0.095;
  noseScuffMesh.visible = false;
  chassisBodyAnchor.add(noseScuffMesh);

  const sideLeftScuffMat = makeScuffMat();
  const sideRightScuffMat = makeScuffMat();
  const sideLeftScuffMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.56, 0.28)), sideLeftScuffMat);
  sideLeftScuffMesh.position.set(-(0.298 + 0.38 * sidepodWidthScale), 0.33, 0.35);
  sideLeftScuffMesh.rotation.y = -Math.PI / 2 + 0.09;
  sideLeftScuffMesh.visible = false;
  chassisBodyAnchor.add(sideLeftScuffMesh);

  const sideRightScuffMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.56, 0.28)), sideRightScuffMat);
  sideRightScuffMesh.position.set(0.298 + 0.38 * sidepodWidthScale, 0.33, 0.35);
  sideRightScuffMesh.rotation.y = Math.PI / 2 - 0.09;
  sideRightScuffMesh.visible = false;
  chassisBodyAnchor.add(sideRightScuffMesh);

  const engineScuffMat = makeScuffMat();
  const engineScuffMeshes: THREE.Mesh[] = [];
  [-1, 1].forEach((side) => {
    const engScuff = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.95, 0.34)), engineScuffMat);
    engScuff.position.set(side * 0.145, 0.48, 0.82);
    engScuff.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    engScuff.visible = false;
    chassisBodyAnchor.add(engScuff);
    engineScuffMeshes.push(engScuff);
  });

  // 5. Halo Cockpit Safety Bar, Aerodynamic Wing Mirrors & Driver Helmet
  const haloCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.25, 0.57, 0.06),
    new THREE.Vector3(-0.23, 0.7, -0.25),
    new THREE.Vector3(0, 0.71, -0.55),
    new THREE.Vector3(0.23, 0.7, -0.25),
    new THREE.Vector3(0.25, 0.57, 0.06),
  ]);
  const haloGeo = new THREE.TubeGeometry(haloCurve, 18, 0.028, 8, false);
  bakeInto(carbonGeos, haloGeo);
  haloGeo.dispose();

  const haloPillarGeo = new THREE.CylinderGeometry(0.022, 0.028, 0.24, 6);
  bakeInto(carbonGeos, haloPillarGeo, 0, 0.59, -0.56, -0.45, 0, 0);
  haloPillarGeo.dispose();

  // Halo-mounted F1 Wing Mirrors + Aero Stays
  const mirrorStalkGeo = new THREE.BoxGeometry(0.18, 0.016, 0.035);
  const mirrorPodGeo = new THREE.BoxGeometry(0.13, 0.055, 0.085);
  [-1, 1].forEach((side) => {
    bakeInto(carbonGeos, mirrorStalkGeo, side * 0.34, 0.62, -0.34, 0, 0, side * -0.14);
    bakeInto(primaryGeos, mirrorPodGeo, side * 0.44, 0.61, -0.34, 0, side * -0.15, 0);

    const mirrorGlass = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.11, 0.042)), mirrorFaceMat);
    mirrorGlass.position.set(side * 0.44, 0.61, -0.295);
    mirrorGlass.rotation.y = side * -0.15;
    chassisBodyAnchor.add(mirrorGlass);
  });
  mirrorStalkGeo.dispose();
  mirrorPodGeo.dispose();

  // Sculpted Driver Helmet + Visor Strip
  const helmetGroup = new THREE.Group();
  const helmet = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.148, 14, 12)), paintAccent);
  helmet.position.set(0, 0.575, -0.05);
  helmetGroup.add(helmet);

  const helmetCrown = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.04, 0.2)), paintPrimary);
  helmetCrown.position.set(0, 0.71, -0.02);
  helmetGroup.add(helmetCrown);

  const visor = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.148, 0.148, 0.068, 14, 1, true, -0.9, 1.8)), visorMat);
  visor.position.set(0, 0.58, -0.054);
  visor.rotation.y = Math.PI;
  helmetGroup.add(visor);
  chassisBodyAnchor.add(helmetGroup);

  // 6. Cockpit Steering Wheel with Carbon Yoke Grips, Thumb Rotaries & Illuminated Telemetry Display
  const steeringWheelMesh = new THREE.Group();
  steeringWheelMesh.position.set(0, 0.49, -0.43);
  steeringWheelMesh.rotation.x = -0.34;
  const wheelBody = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.135, 0.03)), carbonMat);
  steeringWheelMesh.add(wheelBody);
  [-0.125, 0.125].forEach((gx) => {
    const grip = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.145, 8)), rubberMat);
    grip.position.set(gx, -0.005, 0.006);
    steeringWheelMesh.add(grip);
  });
  const wheelDisplay = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.14, 0.072)), steeringWheelLedMat);
  wheelDisplay.position.set(0, 0.014, 0.017);
  steeringWheelMesh.add(wheelDisplay);
  chassisBodyAnchor.add(steeringWheelMesh);

  // 7. Multi-Element Front Wing Assembly (Split Left / Right for physical damage)
  const fwCenterGeo = new THREE.BoxGeometry(0.4, 0.036, 0.44);
  bakeInto(carbonGeos, fwCenterGeo, 0, 0.125, -2.54);
  fwCenterGeo.dispose();

  const fwChordScale =
    buildSpecs?.frontWingSpec === 'high_downforce'
      ? 1.18
      : buildSpecs?.frontWingSpec === 'low_drag'
        ? 0.82
        : 1.0;
  const fwAnglePitch = ((setup?.frontWingAngle ?? 26) - 26) * 0.0055;

  const buildWingHalf = (side: -1 | 1) => {
    const g = new THREE.Group();
    g.position.set(side * 0.21, 0.135, -2.52);

    const mainPlaneGeo = new THREE.BoxGeometry(0.76, 0.032, 0.36 * fwChordScale);
    const wingPrimaryBucket: THREE.BufferGeometry[] = [];
    bakeInto(wingPrimaryBucket, mainPlaneGeo, side * 0.36, -0.01, -0.03, 0, side * 0.09, 0);
    mainPlaneGeo.dispose();

    const upperFlap = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.72, 0.024, 0.18 * fwChordScale)),
      paintSecondary
    );
    upperFlap.position.set(side * 0.35, 0.032, 0.07);
    upperFlap.rotation.x = THREE.MathUtils.clamp(0.24 + fwAnglePitch, 0.08, 0.46);
    upperFlap.rotation.y = side * 0.09;
    g.add(upperFlap);

    const upperCascade = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.64, 0.02, 0.13 * fwChordScale)),
      paintAccent
    );
    upperCascade.position.set(side * 0.36, 0.062, 0.14);
    upperCascade.rotation.x = THREE.MathUtils.clamp(0.36 + fwAnglePitch * 1.25, 0.12, 0.62);
    upperCascade.rotation.y = side * 0.09;
    g.add(upperCascade);

    // Swept outer F1 wing endplate + diveplane
    const endShape = new THREE.Shape();
    endShape.moveTo(0, 0);
    endShape.lineTo(0.48, 0);
    endShape.lineTo(0.44, 0.24);
    endShape.lineTo(0.08, 0.2);
    endShape.lineTo(0, 0.06);
    endShape.closePath();
    const endGeo = new THREE.ExtrudeGeometry(endShape, { depth: 0.03, bevelEnabled: false });
    endGeo.rotateY(Math.PI / 2);
    bakeInto(wingPrimaryBucket, endGeo, side * 0.74, -0.02, 0.22);
    endGeo.dispose();

    const mergedWingPrimary = new THREE.Mesh(mergeNormalized(wingPrimaryBucket), paintPrimary);
    g.add(mergedWingPrimary);

    const diveplane = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.07, 0.016, 0.16)), paintAccent);
    diveplane.position.set(side * 0.78, 0.08, -0.04);
    diveplane.rotation.x = 0.18;
    g.add(diveplane);

    return g;
  };

  const frontWingLeft = buildWingHalf(-1);
  const frontWingRight = buildWingHalf(1);
  chassisBodyAnchor.add(frontWingLeft, frontWingRight);

  // 8. Rear Wing Assembly with articulated trailing-edge DRS hinge, Swan-Neck Pylon & Sponsor Endplates
  const rwChordScale =
    buildSpecs?.rearWingSpec === 'max_downforce'
      ? 1.22
      : buildSpecs?.rearWingSpec === 'low_drag'
        ? 0.74
        : 1.0;
  const closedDrsAngle = THREE.MathUtils.clamp(
    0.26 + ((setup?.rearWingAngle ?? 25) - 25) * 0.006,
    0.08,
    0.48
  );

  const rearWingGroup = new THREE.Group();
  rearWingGroup.position.set(0, 0.67, 2.05);

  const rearPylon = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.052, 0.48, 0.24)), carbonMat);
  rearPylon.position.set(0, -0.18, -0.06);
  rearWingGroup.add(rearPylon);

  const mainRearPlane = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.16, 0.038, 0.26 * rwChordScale)),
    paintPrimary
  );
  mainRearPlane.position.set(0, 0.06, 0);
  mainRearPlane.castShadow = true;
  rearWingGroup.add(mainRearPlane);

  const drsActuatorPod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.078, 0.085, 0.24)), carbonMat);
  drsActuatorPod.position.set(0, 0.13, 0.01);
  rearWingGroup.add(drsActuatorPod);

  const drsPivot = new THREE.Group();
  drsPivot.position.set(0, 0.195, 0.135);
  drsPivot.rotation.x = closedDrsAngle;

  const drsFlap = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(1.14, 0.03, 0.19 * rwChordScale)),
    paintAccent
  );
  drsFlap.position.set(0, -0.025, -0.075);
  drsFlap.castShadow = true;
  drsPivot.add(drsFlap);
  rearWingGroup.add(drsPivot);

  [-0.59, 0.59].forEach((x) => {
    const rwEnd = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.032, 0.56, 0.44)), paintSecondary);
    rwEnd.position.set(x, -0.04, 0.02);
    rwEnd.castShadow = true;
    rearWingGroup.add(rwEnd);

    const endDecal = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.36, 0.16)), sponsorMat);
    endDecal.position.set(x + Math.sign(x) * 0.018, 0.04, 0.02);
    endDecal.rotation.y = x > 0 ? Math.PI / 2 : -Math.PI / 2;
    rearWingGroup.add(endDecal);
  });

  chassisBodyAnchor.add(rearWingGroup);

  // 9. Titanium Central Exhaust + Twin Wastegates & FIA Rear Rain/ERS Light
  const exhaust = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.056, 0.062, 0.26, 10)),
    titaniumExhaustMat
  );
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0, 0.34, 2.02);
  chassisBodyAnchor.add(exhaust);

  const exhaustBoreGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.04, 10);
  bakeInto(matteCarbonGeos, exhaustBoreGeo, 0, 0.34, 2.14, Math.PI / 2, 0, 0);
  exhaustBoreGeo.dispose();

  const wastegateGeo = new THREE.CylinderGeometry(0.022, 0.024, 0.2, 8);
  [-0.075, 0.075].forEach((wx) => {
    bakeInto(metalGeos, wastegateGeo, wx, 0.31, 2.01, Math.PI / 2, 0, 0);
  });
  wastegateGeo.dispose();

  const rainLight = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.075, 0.13, 0.05)), rainLightMat);
  rainLight.position.set(0, 0.23, 2.15);
  chassisBodyAnchor.add(rainLight);

  // Flush merged static chassis / floor / aero meshes (slashing draw calls!)
  if (primaryGeos.length > 0) {
    const primaryMesh = new THREE.Mesh(mergeNormalized(primaryGeos), paintPrimary);
    primaryMesh.castShadow = true;
    chassisBodyAnchor.add(primaryMesh);
  }
  if (secondaryGeos.length > 0) {
    const secondaryMesh = new THREE.Mesh(mergeNormalized(secondaryGeos), paintSecondary);
    secondaryMesh.castShadow = true;
    chassisBodyAnchor.add(secondaryMesh);
  }
  if (accentGeos.length > 0) {
    chassisBodyAnchor.add(new THREE.Mesh(mergeNormalized(accentGeos), paintAccent));
  }
  if (carbonGeos.length > 0) {
    chassisBodyAnchor.add(new THREE.Mesh(mergeNormalized(carbonGeos), carbonMat));
  }
  if (matteCarbonGeos.length > 0) {
    const matteFloorMesh = new THREE.Mesh(mergeNormalized(matteCarbonGeos), matteCarbonMat);
    matteFloorMesh.receiveShadow = true;
    chassisBodyAnchor.add(matteFloorMesh);
  }
  if (metalGeos.length > 0) {
    chassisBodyAnchor.add(new THREE.Mesh(mergeNormalized(metalGeos), metalMat));
  }
  if (visorGeos.length > 0) {
    chassisBodyAnchor.add(new THREE.Mesh(mergeNormalized(visorGeos), visorMat));
  }

  // 10. Double A-Arm Wishbone Suspension, Pushrods, Brake Ducts, Aero Covers & Pirelli Sidewalls
  const tireSidewallMeshes: THREE.Mesh[] = [];

  const createWheel = (x: number, z: number, width: number, radius: number, isFront: boolean) => {
    const signX = Math.sign(x);
    const span = Math.abs(x) - 0.28;
    const midX = signX * (0.26 + span * 0.5);

    const addArm = (yPos: number, zOff: number, rotY: number, rotZ: number, thickness = 0.024) => {
      const armGeo = new THREE.BoxGeometry(span * 1.04, thickness, 0.046);
      bakeInto(suspArmGeos, armGeo, midX, yPos, z + zOff, 0, rotY, rotZ);
      armGeo.dispose();
    };

    // Upper & Lower A-Arm Wishbones + Diagonal Pushrod/Pullrod
    addArm(radius + 0.08, -0.13, signX * -0.22, signX * -0.05);
    addArm(radius + 0.08, 0.13, signX * 0.22, signX * -0.05);
    addArm(radius - 0.07, -0.14, signX * -0.24, signX * 0.04);
    addArm(radius - 0.07, 0.14, signX * 0.24, signX * 0.04);
    addArm(
      radius + 0.02,
      0,
      0,
      isFront ? signX * -0.28 : signX * 0.26,
      0.022
    );

    const pivot = new THREE.Group();
    pivot.position.set(x, radius, z);

    // Carbon Brake-Duct Scoop + Hub Spindle + Glowing Carbon Rotor + Caliper
    const brakeDuct = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.065, radius * 0.62, radius * 0.55)),
      matteCarbonMat
    );
    brakeDuct.position.set(-signX * (width * 0.44), 0.02, 0.03);
    pivot.add(brakeDuct);

    const hubSpindle = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.052, 0.052, width * 0.72, 12)),
      metalMat
    );
    hubSpindle.rotation.z = Math.PI / 2;
    pivot.add(hubSpindle);

    const brakeRotor = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, 0.048, 20)),
      brakeRotorMat
    );
    brakeRotor.rotation.z = Math.PI / 2;
    brakeRotor.position.x = -signX * 0.025;
    pivot.add(brakeRotor);

    const caliper = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.085, radius * 0.42, radius * 0.32)),
      caliperMat
    );
    caliper.position.set(-signX * 0.025, 0.02, radius * 0.42);
    pivot.add(caliper);

    const spin = new THREE.Group();
    pivot.add(spin);

    const tireCyl = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(radius, radius, width, 22)),
      rubberMat
    );
    tireCyl.rotation.z = Math.PI / 2;
    spin.add(tireCyl);

    // Outer sidewall ring texture (swapped dynamically by compound)
    const sideMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.tireSidewalls[initialCompound],
        roughness: 0.65,
        metalness: 0.15,
      })
    );
    const sideOuter = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(radius * 0.96, 22)), sideMat);
    sideOuter.rotation.y = x > 0 ? Math.PI / 2 : -Math.PI / 2;
    sideOuter.position.x = signX * (width / 2 + 0.004);
    spin.add(sideOuter);
    tireSidewallMeshes.push(sideOuter);

    // Recessed F1 Aero Wheel Cover Disc + Anodized Center Lock Wheel Nut
    const coverDisc = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(radius * 0.56, 18)), aeroCoverMat);
    coverDisc.rotation.y = x > 0 ? Math.PI / 2 : -Math.PI / 2;
    coverDisc.position.x = signX * (width / 2 + 0.01);
    spin.add(coverDisc);

    const wheelNut = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.045, 0.052, 0.035, 8)),
      x < 0 ? paintAccent : metalMat
    );
    wheelNut.rotation.z = Math.PI / 2;
    wheelNut.position.x = signX * (width / 2 + 0.015);
    spin.add(wheelNut);

    const sideInner = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(radius * 0.96, 18)), sideMat);
    sideInner.rotation.y = x > 0 ? -Math.PI / 2 : Math.PI / 2;
    sideInner.position.x = -signX * (width / 2 + 0.004);
    spin.add(sideInner);
    tireSidewallMeshes.push(sideInner);

    root.add(pivot);
    return { pivot, spin, baseY: radius };
  };

  const fl = createWheel(-0.92, -1.68, 0.34, 0.33, true);
  const fr = createWheel(0.92, -1.68, 0.34, 0.33, true);
  const rl = createWheel(-0.94, 1.56, 0.42, 0.35, false);
  const rr = createWheel(0.94, 1.56, 0.42, 0.35, false);

  const suspArmsMesh = new THREE.Mesh(mergeNormalized(suspArmGeos), carbonMat);
  root.add(suspArmsMesh);

  let currentDrsAngle = closedDrsAngle;
  let currentJackLift = 0;
  let flToeOffset = 0;
  let frToeOffset = 0;

  return {
    root,
    chassisGroup,
    frontWingLeft,
    frontWingRight,
    rearWingGroup,
    drsFlap,
    floorGroup,
    wheelFL: fl.pivot,
    wheelFR: fr.pivot,
    wheelRL: rl.pivot,
    wheelRR: rr.pivot,
    spinFL: fl.spin,
    spinFR: fr.spin,
    spinRL: rl.spin,
    spinRR: rr.spin,
    rainLightMat,
    steeringWheelLedMat,
    steeringWheelMesh,
    helmetGroup,
    tireSidewallMeshes,
    setTireCompound: (compound: TireCompound) => {
      const tex = textures.tireSidewalls[compound];
      tireSidewallMeshes.forEach((m) => {
        const mat = m.material as THREE.MeshStandardMaterial;
        mat.map = tex;
        mat.needsUpdate = true;
      });
    },
    applyDamageVisuals: (damage: DamageState, timeSec: number) => {
      // Front Wing Left bend, twist, droop & detachment
      if (damage.frontWingLeft < 20) {
        frontWingLeft.visible = false;
      } else {
        frontWingLeft.visible = true;
        const dmgRatio = 1 - damage.frontWingLeft / 100;
        const flutter = dmgRatio > 0.25 ? Math.sin(timeSec * 24) * dmgRatio * 0.035 : 0;
        frontWingLeft.rotation.z = dmgRatio * 0.34 + flutter;
        frontWingLeft.rotation.x = dmgRatio * -0.22;
        frontWingLeft.rotation.y = dmgRatio * 0.16;
        frontWingLeft.position.y = 0.135 - dmgRatio * 0.065;
      }

      // Front Wing Right bend, twist, droop & detachment
      if (damage.frontWingRight < 20) {
        frontWingRight.visible = false;
      } else {
        frontWingRight.visible = true;
        const dmgRatio = 1 - damage.frontWingRight / 100;
        const flutter = dmgRatio > 0.25 ? Math.cos(timeSec * 23) * dmgRatio * 0.035 : 0;
        frontWingRight.rotation.z = -dmgRatio * 0.34 - flutter;
        frontWingRight.rotation.x = dmgRatio * -0.22;
        frontWingRight.rotation.y = -dmgRatio * 0.16;
        frontWingRight.position.y = 0.135 - dmgRatio * 0.065;
      }

      // Rear Wing bend, droop, rattle & detachment
      if (damage.rearWing < 18) {
        rearWingGroup.visible = false;
      } else {
        rearWingGroup.visible = true;
        const rDmg = 1 - damage.rearWing / 100;
        rearWingGroup.rotation.z = rDmg * (0.08 + 0.11 * Math.sin(timeSec * 18));
        rearWingGroup.rotation.x = rDmg * 0.26;
        rearWingGroup.rotation.y = rDmg * 0.12;
      }

      // Tilted & misaligned wheels (bent camber + toe misalignment + wobble)
      const suspDmg = 1 - damage.suspension / 100;
      if (suspDmg > 0.06) {
        const wobble = Math.sin(timeSec * 26) * suspDmg * 0.055;
        fl.pivot.rotation.z = suspDmg * 0.26 + wobble;
        fr.pivot.rotation.z = -suspDmg * 0.19 - wobble * 0.7;
        flToeOffset = suspDmg * 0.18 + Math.sin(timeSec * 21) * suspDmg * 0.035;
        frToeOffset = -suspDmg * 0.14;
        if (suspDmg > 0.3) {
          rl.pivot.rotation.z = (suspDmg - 0.3) * 0.16;
          rr.pivot.rotation.z = -(suspDmg - 0.3) * 0.14;
        } else {
          rl.pivot.rotation.z = 0;
          rr.pivot.rotation.z = 0;
        }
      } else {
        fl.pivot.rotation.z = 0;
        fr.pivot.rotation.z = 0;
        rl.pivot.rotation.z = 0;
        rr.pivot.rotation.z = 0;
        flToeOffset = 0;
        frToeOffset = 0;
      }

      // Collision scuffs, carbon scrapes & paint roughening
      const fwAvgDmg = 1 - (damage.frontWingLeft + damage.frontWingRight) * 0.005;
      const sideDmg = 1 - Math.min(damage.floor, damage.suspension) / 100;
      const puDmg = 1 - damage.powerUnit / 100;

      if (fwAvgDmg > 0.05) {
        noseScuffMesh.visible = true;
        noseScuffMat.opacity = THREE.MathUtils.clamp(fwAvgDmg * 1.15, 0, 0.92);
      } else {
        noseScuffMesh.visible = false;
      }

      if (sideDmg > 0.05) {
        const sideOp = THREE.MathUtils.clamp(sideDmg * 1.15, 0, 0.9);
        sideLeftScuffMesh.visible = true;
        sideRightScuffMesh.visible = true;
        sideLeftScuffMat.opacity = sideOp;
        sideRightScuffMat.opacity = sideOp;
      } else {
        sideLeftScuffMesh.visible = false;
        sideRightScuffMesh.visible = false;
      }

      if (puDmg > 0.08) {
        engineScuffMat.opacity = THREE.MathUtils.clamp(puDmg * 1.2, 0, 0.92);
        engineScuffMeshes.forEach((m) => {
          m.visible = true;
        });
      } else {
        engineScuffMeshes.forEach((m) => {
          m.visible = false;
        });
      }

      const overallDmg = Math.max(fwAvgDmg, sideDmg, puDmg);
      paintPrimary.roughness = 0.17 + overallDmg * 0.28;
    },
    setDrsOpen: (open: boolean, dt: number) => {
      const targetAngle = open ? -0.34 : closedDrsAngle;
      currentDrsAngle = THREE.MathUtils.damp(currentDrsAngle, targetAngle, 15, dt);
      drsPivot.rotation.x = currentDrsAngle;
    },
    setBrakeGlow: (heat01: number) => {
      const h = THREE.MathUtils.clamp(heat01, 0, 1);
      brakeRotorMat.color.setRGB(
        0.14 + h * 0.86,
        0.16 + Math.max(0, h - 0.15) * 0.32,
        0.19 - h * 0.15
      );
      brakeRotorMat.emissive.setRGB(
        h,
        Math.max(0, (h - 0.3) * 0.68),
        Math.max(0, (h - 0.78) * 0.32)
      );
      brakeRotorMat.emissiveIntensity = h > 0.07 ? h * h * 3.4 : 0;
    },
    setPitServiceState: (activeStop: boolean, progress01: number, dt: number) => {
      let targetLift = 0;
      if (activeStop) {
        if (progress01 < 0.12) targetLift = 0;
        else if (progress01 < 0.22) targetLift = (progress01 - 0.12) / 0.1;
        else if (progress01 <= 0.76) targetLift = 1;
        else if (progress01 < 0.85) targetLift = Math.max(0, 1 - (progress01 - 0.76) / 0.09);
        else targetLift = 0;
      }
      currentJackLift = THREE.MathUtils.damp(currentJackLift, targetLift, 16, dt);
      const liftY = currentJackLift * 0.18;
      chassisGroup.position.y = baseChassisY + liftY;
      fl.pivot.position.y = fl.baseY + liftY;
      fr.pivot.position.y = fr.baseY + liftY;
      rl.pivot.position.y = rl.baseY + liftY;
      rr.pivot.position.y = rr.baseY + liftY;
      suspArmsMesh.position.y = liftY * 0.9;

      const wheelsDetached = activeStop && progress01 >= 0.3 && progress01 < 0.6;
      fl.spin.visible = !wheelsDetached;
      fr.spin.visible = !wheelsDetached;
      rl.spin.visible = !wheelsDetached;
      rr.spin.visible = !wheelsDetached;
    },
    setSteerAndSpin: (
      steerAngle: number,
      spinDelta: number,
      suspensionRoll: number,
      suspensionPitch: number,
      frontLockupFactor = 0
    ) => {
      fl.pivot.rotation.y = steerAngle + flToeOffset;
      fr.pivot.rotation.y = steerAngle + frToeOffset;
      steeringWheelMesh.rotation.z = -steerAngle * 1.4;

      const frontSpinMult = 1 - THREE.MathUtils.clamp(frontLockupFactor, 0, 1) * 0.92;
      fl.spin.rotation.x -= spinDelta * frontSpinMult;
      fr.spin.rotation.x -= spinDelta * frontSpinMult;
      rl.spin.rotation.x -= spinDelta;
      rr.spin.rotation.x -= spinDelta;

      chassisGroup.rotation.z = THREE.MathUtils.clamp(suspensionRoll, -0.065, 0.065);
      chassisGroup.rotation.x = THREE.MathUtils.clamp(baseRakePitch + suspensionPitch, -0.065, 0.065);
    },
    dispose: () => {
      extraTextures.forEach((t) => t.dispose());
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
