import * as THREE from 'three';
import { DamageState, TeamSpecs, TireCompound } from '../types/game';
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
  setSteerAndSpin: (steerAngle: number, spinDelta: number, suspensionRoll: number, suspensionPitch: number) => void;
  dispose: () => void;
}

export function buildF1CarModel(
  team: TeamSpecs,
  textures: TextureBundle,
  initialCompound: TireCompound = 'medium',
  driverNumber?: number
): F1CarRig {
  const root = new THREE.Group();
  const extraTextures: THREE.Texture[] = [];
  const chassisGroup = new THREE.Group();
  chassisGroup.position.y = 0.28;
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

  // PBR Materials with >= 0.25 roughness separation between clearcoat body, matte carbon, and brushed metal
  const paintPrimary = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(team.primaryColor),
      metalness: 0.44,
      roughness: 0.19,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    })
  );

  const paintSecondary = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(team.secondaryColor),
      metalness: 0.32,
      roughness: 0.26,
      clearcoat: 0.88,
      clearcoatRoughness: 0.1,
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
    new THREE.MeshPhysicalMaterial({
      color: 0xe2e8f0,
      metalness: 0.98,
      roughness: 0.05,
      clearcoat: 1.0,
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
    new THREE.MeshPhysicalMaterial({
      color: 0x09111f,
      metalness: 0.88,
      roughness: 0.06,
      clearcoat: 1.0,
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

  const floorDeckGeo = trackGeo(
    new THREE.ExtrudeGeometry(floorShape, {
      depth: 0.036,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.015,
      bevelSegments: 2,
    })
  );
  floorDeckGeo.rotateX(Math.PI / 2);
  const floorDeck = new THREE.Mesh(floorDeckGeo, matteCarbonMat);
  floorDeck.position.set(0, 0.1, 0);
  floorDeck.castShadow = true;
  floorDeck.receiveShadow = true;
  floorGroup.add(floorDeck);

  // Venturi tunnel fences + floor-edge aero winglet trim
  [-1, 1].forEach((side) => {
    const bargeFence = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.03, 0.17, 0.56)), carbonMat);
    bargeFence.position.set(side * 0.62, 0.15, -0.74);
    bargeFence.rotation.y = side * -0.18;
    floorGroup.add(bargeFence);

    const floorEdgeWing = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.055, 0.04, 1.68)), paintAccent);
    floorEdgeWing.position.set(side * 0.87, 0.115, 0.18);
    floorEdgeWing.rotation.y = side * 0.04;
    floorGroup.add(floorEdgeWing);

    const rearFloorCutout = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.08, 0.65)), carbonMat);
    rearFloorCutout.position.set(side * 0.66, 0.13, 1.38);
    rearFloorCutout.rotation.y = side * 0.16;
    floorGroup.add(rearFloorCutout);
  });

  // 5-Strake Rear Diffuser + Twin-Element Beam Wing
  for (let i = -2; i <= 2; i++) {
    const fin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.026, 0.16, 0.46)), carbonMat);
    fin.position.set(i * 0.21, 0.15, 1.98);
    fin.rotation.x = -0.25;
    floorGroup.add(fin);
  }
  const beamWing = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.96, 0.03, 0.22)), matteCarbonMat);
  beamWing.position.set(0, 0.34, 2.02);
  beamWing.rotation.x = 0.24;
  floorGroup.add(beamWing);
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

  const tubGeo = trackGeo(
    new THREE.ExtrudeGeometry(tubShape, {
      depth: 0.31,
      bevelEnabled: true,
      bevelThickness: 0.045,
      bevelSize: 0.04,
      bevelSegments: 3,
    })
  );
  tubGeo.rotateX(Math.PI / 2);
  const tub = new THREE.Mesh(tubGeo, paintPrimary);
  tub.position.set(0, 0.51, 0);
  tub.castShadow = true;
  chassisBodyAnchor.add(tub);

  // Cockpit side coaming collar & headrest bolster
  [-1, 1].forEach((side) => {
    const coaming = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.11, 0.72)), matteCarbonMat);
    coaming.position.set(side * 0.28, 0.54, -0.14);
    chassisBodyAnchor.add(coaming);
  });
  const headrest = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.32, 0.12, 0.24)), paintSecondary);
  headrest.position.set(0, 0.55, 0.12);
  chassisBodyAnchor.add(headrest);

  // Drooping Tapered F1 Nose Cone
  const noseShape = new THREE.Shape();
  noseShape.moveTo(-0.25, 0);
  noseShape.lineTo(0.25, 0);
  noseShape.lineTo(0.085, 1.44);
  noseShape.lineTo(-0.085, 1.44);
  noseShape.closePath();
  const noseGeo = trackGeo(
    new THREE.ExtrudeGeometry(noseShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.036,
      bevelSize: 0.028,
      bevelSegments: 3,
    })
  );
  noseGeo.rotateX(Math.PI / 2);
  const noseMesh = new THREE.Mesh(noseGeo, paintPrimary);
  noseMesh.position.set(0, 0.38, -1.2);
  noseMesh.rotation.x = 0.09;
  noseMesh.castShadow = true;
  chassisBodyAnchor.add(noseMesh);

  // Nose vanity panel & tip accent stripe
  const noseStripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.026, 1.38)), paintAccent);
  noseStripe.position.set(0, 0.415, -1.82);
  noseStripe.rotation.x = 0.095;
  chassisBodyAnchor.add(noseStripe);

  // Metallic Nose-Tip Pitot Sensor Array + Aero Canard
  const pitotBase = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.012, 0.016, 0.08, 8)), carbonMat);
  pitotBase.position.set(0, 0.43, -1.55);
  pitotBase.rotation.x = 0.2;
  const pitotNeedle = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.004, 0.007, 0.14, 6)), metalMat);
  pitotNeedle.rotation.x = Math.PI / 2;
  pitotNeedle.position.set(0, 0.465, -1.62);
  chassisBodyAnchor.add(pitotBase, pitotNeedle);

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

  const sidepodGeo = trackGeo(
    new THREE.ExtrudeGeometry(sidepodSideProfile, {
      depth: 0.38,
      bevelEnabled: true,
      bevelThickness: 0.055,
      bevelSize: 0.045,
      bevelSegments: 3,
    })
  );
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
    new THREE.MeshPhysicalMaterial({
      map: sponsorTex,
      roughness: 0.24,
      metalness: 0.35,
      clearcoat: 0.9,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );

  [-1, 1].forEach((side) => {
    const pod = new THREE.Mesh(sidepodGeo, paintPrimary);
    pod.position.set(side > 0 ? 0.26 : -0.64, 0.07, -0.58);
    pod.rotation.y = side * -0.09;
    pod.castShadow = true;
    chassisBodyAnchor.add(pod);

    // Carbon radiator intake cavity + overbite aero lip
    const intakeMouth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.36, 0.16, 0.08)), matteCarbonMat);
    intakeMouth.position.set(side * 0.48, 0.36, -0.56);
    intakeMouth.rotation.y = side * -0.08;
    chassisBodyAnchor.add(intakeMouth);

    const overbiteLip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.032, 0.16)), paintSecondary);
    overbiteLip.position.set(side * 0.48, 0.46, -0.6);
    overbiteLip.rotation.y = side * -0.08;
    chassisBodyAnchor.add(overbiteLip);

    // Sponsor livery decal along sidepod flank
    const podDecal = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.48, 0.24)), sponsorMat);
    podDecal.position.set(side * 0.67, 0.33, 0.35);
    podDecal.rotation.y = (side > 0 ? Math.PI / 2 : -Math.PI / 2) + side * -0.09;
    chassisBodyAnchor.add(podDecal);

    // Cooling gill louver slats on top of each sidepod shoulder
    for (let l = 0; l < 6; l++) {
      const louver = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.014, 0.042)), matteCarbonMat);
      louver.position.set(side * 0.42, 0.485 - l * 0.015, -0.08 + l * 0.12);
      louver.rotation.y = side * 0.22;
      louver.rotation.x = 0.12;
      chassisBodyAnchor.add(louver);
    }
  });

  // 4. Sculpted Engine Cover, Airbox Roll Hoop, T-Cam & Sharp Shark Fin
  const coverShape = new THREE.Shape();
  coverShape.moveTo(0, 0.18);
  coverShape.lineTo(-0.38, 0.72);
  coverShape.lineTo(-1.35, 0.46);
  coverShape.lineTo(-1.68, 0.24);
  coverShape.lineTo(-1.68, 0.06);
  coverShape.lineTo(0, 0.06);
  coverShape.closePath();

  const coverGeo = trackGeo(
    new THREE.ExtrudeGeometry(coverShape, {
      depth: 0.26,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.035,
      bevelSegments: 2,
    })
  );
  coverGeo.rotateY(Math.PI / 2);
  const engineCover = new THREE.Mesh(coverGeo, paintSecondary);
  engineCover.position.set(-0.13, 0.2, 0.16);
  engineCover.castShadow = true;
  chassisBodyAnchor.add(engineCover);

  // Airbox intake cavity + T-Cam pod with dual broadcast camera lenses
  const airboxIntake = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.22, 0.15, 0.1)), matteCarbonMat);
  airboxIntake.position.set(0, 0.79, 0.14);
  chassisBodyAnchor.add(airboxIntake);

  const sharkFinShape = new THREE.Shape();
  sharkFinShape.moveTo(0, 0.7);
  sharkFinShape.lineTo(-0.22, 0.9);
  sharkFinShape.lineTo(-1.12, 0.76);
  sharkFinShape.lineTo(-1.32, 0.56);
  sharkFinShape.lineTo(-0.1, 0.54);
  sharkFinShape.closePath();
  const sharkFinGeo = trackGeo(
    new THREE.ExtrudeGeometry(sharkFinShape, { depth: 0.022, bevelEnabled: false })
  );
  sharkFinGeo.rotateY(Math.PI / 2);
  const sharkFin = new THREE.Mesh(sharkFinGeo, paintPrimary);
  sharkFin.position.set(-0.011, 0.02, 0.34);
  chassisBodyAnchor.add(sharkFin);

  const tCamPod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.045, 0.11)), carbonMat);
  tCamPod.position.set(0, 0.95, 0.32);
  chassisBodyAnchor.add(tCamPod);
  [-0.12, 0.12].forEach((lx) => {
    const lens = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 8)), visorMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(lx, 0.95, 0.26);
    chassisBodyAnchor.add(lens);
  });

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

  // 5. Halo Cockpit Safety Bar, Aerodynamic Wing Mirrors & Driver Helmet
  const haloCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.25, 0.57, 0.06),
    new THREE.Vector3(-0.23, 0.7, -0.25),
    new THREE.Vector3(0, 0.71, -0.55),
    new THREE.Vector3(0.23, 0.7, -0.25),
    new THREE.Vector3(0.25, 0.57, 0.06),
  ]);
  const haloBar = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(haloCurve, 22, 0.028, 10, false)), carbonMat);
  chassisBodyAnchor.add(haloBar);

  const haloCenterPillar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.022, 0.028, 0.24, 8)), carbonMat);
  haloCenterPillar.position.set(0, 0.59, -0.56);
  haloCenterPillar.rotation.x = -0.45;
  chassisBodyAnchor.add(haloCenterPillar);

  // Halo-mounted F1 Wing Mirrors + Aero Stays
  [-1, 1].forEach((side) => {
    const mirrorStalk = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.016, 0.035)), carbonMat);
    mirrorStalk.position.set(side * 0.34, 0.62, -0.34);
    mirrorStalk.rotation.z = side * -0.14;
    chassisBodyAnchor.add(mirrorStalk);

    const mirrorPod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.13, 0.055, 0.085)), paintPrimary);
    mirrorPod.position.set(side * 0.44, 0.61, -0.34);
    mirrorPod.rotation.y = side * -0.15;
    chassisBodyAnchor.add(mirrorPod);

    const mirrorGlass = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.11, 0.042)), mirrorFaceMat);
    mirrorGlass.position.set(side * 0.44, 0.61, -0.295);
    mirrorGlass.rotation.y = side * -0.15;
    chassisBodyAnchor.add(mirrorGlass);
  });

  // Sculpted Driver Helmet + Visor Strip
  const helmetGroup = new THREE.Group();
  const helmet = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.148, 18, 14)), paintAccent);
  helmet.position.set(0, 0.575, -0.05);
  helmetGroup.add(helmet);

  const helmetCrown = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.04, 0.2)), paintPrimary);
  helmetCrown.position.set(0, 0.71, -0.02);
  helmetGroup.add(helmetCrown);

  const visor = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.148, 0.148, 0.068, 16, 1, true, -0.9, 1.8)), visorMat);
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
    const grip = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.145, 10)), rubberMat);
    grip.position.set(gx, -0.005, 0.006);
    steeringWheelMesh.add(grip);
  });
  const wheelDisplay = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.14, 0.072)), steeringWheelLedMat);
  wheelDisplay.position.set(0, 0.014, 0.017);
  steeringWheelMesh.add(wheelDisplay);
  [-0.06, 0, 0.06].forEach((rx, idx) => {
    const rotary = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.012, 0.012, 0.018, 8)),
      idx === 1 ? paintAccent : metalMat
    );
    rotary.rotation.x = Math.PI / 2;
    rotary.position.set(rx, -0.042, 0.02);
    steeringWheelMesh.add(rotary);
  });
  chassisBodyAnchor.add(steeringWheelMesh);

  // 7. Multi-Element Front Wing Assembly (Split Left / Right for physical damage)
  const frontWingCenter = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.4, 0.036, 0.44)), carbonMat);
  frontWingCenter.position.set(0, 0.125, -2.54);
  chassisBodyAnchor.add(frontWingCenter);

  const buildWingHalf = (side: -1 | 1) => {
    const g = new THREE.Group();
    g.position.set(side * 0.21, 0.135, -2.52);

    const mainPlane = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.76, 0.032, 0.36)), paintPrimary);
    mainPlane.position.set(side * 0.36, -0.01, -0.03);
    mainPlane.rotation.y = side * 0.09;
    mainPlane.castShadow = true;
    g.add(mainPlane);

    const upperFlap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.72, 0.024, 0.18)), paintSecondary);
    upperFlap.position.set(side * 0.35, 0.032, 0.07);
    upperFlap.rotation.x = 0.24;
    upperFlap.rotation.y = side * 0.09;
    g.add(upperFlap);

    const upperCascade = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.64, 0.02, 0.13)), paintAccent);
    upperCascade.position.set(side * 0.36, 0.062, 0.14);
    upperCascade.rotation.x = 0.36;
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
    const endGeo = trackGeo(new THREE.ExtrudeGeometry(endShape, { depth: 0.03, bevelEnabled: false }));
    endGeo.rotateY(Math.PI / 2);
    const endplate = new THREE.Mesh(endGeo, paintPrimary);
    endplate.position.set(side * 0.74, -0.02, 0.22);
    endplate.castShadow = true;
    g.add(endplate);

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
  const rearWingGroup = new THREE.Group();
  rearWingGroup.position.set(0, 0.67, 2.05);

  const rearPylon = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.052, 0.48, 0.24)), carbonMat);
  rearPylon.position.set(0, -0.18, -0.06);
  rearWingGroup.add(rearPylon);

  const mainRearPlane = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.16, 0.038, 0.26)), paintPrimary);
  mainRearPlane.position.set(0, 0.06, 0);
  mainRearPlane.castShadow = true;
  rearWingGroup.add(mainRearPlane);

  const drsActuatorPod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.078, 0.085, 0.24)), carbonMat);
  drsActuatorPod.position.set(0, 0.13, 0.01);
  rearWingGroup.add(drsActuatorPod);

  const drsPivot = new THREE.Group();
  drsPivot.position.set(0, 0.195, 0.135);
  drsPivot.rotation.x = 0.26;

  const drsFlap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.14, 0.03, 0.19)), paintAccent);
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
    trackGeo(new THREE.CylinderGeometry(0.056, 0.062, 0.26, 14)),
    titaniumExhaustMat
  );
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0, 0.34, 2.02);
  chassisBodyAnchor.add(exhaust);

  const exhaustBore = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.04, 12)), matteCarbonMat);
  exhaustBore.rotation.x = Math.PI / 2;
  exhaustBore.position.set(0, 0.34, 2.14);
  chassisBodyAnchor.add(exhaustBore);

  [-0.075, 0.075].forEach((wx) => {
    const wastegate = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.022, 0.024, 0.2, 10)),
      metalMat
    );
    wastegate.rotation.x = Math.PI / 2;
    wastegate.position.set(wx, 0.31, 2.01);
    chassisBodyAnchor.add(wastegate);
  });

  const rainLight = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.075, 0.13, 0.05)), rainLightMat);
  rainLight.position.set(0, 0.23, 2.15);
  chassisBodyAnchor.add(rainLight);

  // 10. Double A-Arm Wishbone Suspension, Pushrods, Brake Ducts, Aero Covers & Pirelli Sidewalls
  const tireSidewallMeshes: THREE.Mesh[] = [];
  const suspLiftParts: Array<{ obj: THREE.Object3D; baseY: number }> = [];

  const createWheel = (x: number, z: number, width: number, radius: number, isFront: boolean) => {
    const signX = Math.sign(x);
    const span = Math.abs(x) - 0.28;
    const midX = signX * (0.26 + span * 0.5);

    const addArm = (yPos: number, zOff: number, rotY: number, rotZ: number, thickness = 0.024) => {
      const armMesh = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(span * 1.04, thickness, 0.046)),
        carbonMat
      );
      armMesh.position.set(midX, yPos, z + zOff);
      armMesh.rotation.y = rotY;
      armMesh.rotation.z = rotZ;
      root.add(armMesh);
      suspLiftParts.push({ obj: armMesh, baseY: yPos });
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
      trackGeo(new THREE.CylinderGeometry(radius, radius, width, 28)),
      rubberMat
    );
    tireCyl.rotation.z = Math.PI / 2;
    tireCyl.castShadow = true;
    spin.add(tireCyl);

    // Outer sidewall ring texture (swapped dynamically by compound)
    const sideMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.tireSidewalls[initialCompound],
        roughness: 0.65,
        metalness: 0.15,
      })
    );
    const sideOuter = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(radius * 0.96, 28)), sideMat);
    sideOuter.rotation.y = x > 0 ? Math.PI / 2 : -Math.PI / 2;
    sideOuter.position.x = signX * (width / 2 + 0.004);
    spin.add(sideOuter);
    tireSidewallMeshes.push(sideOuter);

    // Recessed F1 Aero Wheel Cover Disc + Anodized Center Lock Wheel Nut
    const coverDisc = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(radius * 0.56, 24)), aeroCoverMat);
    coverDisc.rotation.y = x > 0 ? Math.PI / 2 : -Math.PI / 2;
    coverDisc.position.x = signX * (width / 2 + 0.01);
    spin.add(coverDisc);

    const wheelNut = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.045, 0.052, 0.035, 10)),
      x < 0 ? paintAccent : metalMat
    );
    wheelNut.rotation.z = Math.PI / 2;
    wheelNut.position.x = signX * (width / 2 + 0.015);
    spin.add(wheelNut);

    const sideInner = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(radius * 0.96, 24)), sideMat);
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

  let currentDrsAngle = 0.26;
  let currentJackLift = 0;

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
      // Front Wing Left deformation / detachment
      if (damage.frontWingLeft < 20) {
        frontWingLeft.visible = false;
      } else {
        frontWingLeft.visible = true;
        const dmgRatio = 1 - damage.frontWingLeft / 100;
        frontWingLeft.rotation.z = dmgRatio * 0.24;
        frontWingLeft.rotation.x = dmgRatio * -0.15;
        frontWingLeft.position.y = 0.135 - dmgRatio * 0.05;
      }

      // Front Wing Right deformation / detachment
      if (damage.frontWingRight < 20) {
        frontWingRight.visible = false;
      } else {
        frontWingRight.visible = true;
        const dmgRatio = 1 - damage.frontWingRight / 100;
        frontWingRight.rotation.z = -dmgRatio * 0.24;
        frontWingRight.rotation.x = dmgRatio * -0.15;
        frontWingRight.position.y = 0.135 - dmgRatio * 0.05;
      }

      // Rear Wing droop / detachment
      if (damage.rearWing < 18) {
        rearWingGroup.visible = false;
      } else {
        rearWingGroup.visible = true;
        const rDmg = 1 - damage.rearWing / 100;
        rearWingGroup.rotation.z = rDmg * 0.14 * Math.sin(timeSec * 18);
        rearWingGroup.rotation.x = rDmg * 0.2;
      }

      // Suspension wobble on front wheel
      const suspDmg = 1 - damage.suspension / 100;
      if (suspDmg > 0.15) {
        fl.pivot.rotation.z = Math.sin(timeSec * 28) * suspDmg * 0.09;
      } else {
        fl.pivot.rotation.z = 0;
      }
    },
    setDrsOpen: (open: boolean, dt: number) => {
      const targetAngle = open ? -0.34 : 0.26;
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
      chassisGroup.position.y = 0.28 + liftY;
      fl.pivot.position.y = fl.baseY + liftY;
      fr.pivot.position.y = fr.baseY + liftY;
      rl.pivot.position.y = rl.baseY + liftY;
      rr.pivot.position.y = rr.baseY + liftY;
      suspLiftParts.forEach((p) => {
        p.obj.position.y = p.baseY + liftY * 0.9;
      });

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
      suspensionPitch: number
    ) => {
      fl.pivot.rotation.y = steerAngle;
      fr.pivot.rotation.y = steerAngle;
      steeringWheelMesh.rotation.z = -steerAngle * 1.4;

      fl.spin.rotation.x -= spinDelta;
      fr.spin.rotation.x -= spinDelta;
      rl.spin.rotation.x -= spinDelta;
      rr.spin.rotation.x -= spinDelta;

      chassisGroup.rotation.z = THREE.MathUtils.clamp(suspensionRoll, -0.045, 0.045);
      chassisGroup.rotation.x = THREE.MathUtils.clamp(suspensionPitch, -0.04, 0.04);
    },
    dispose: () => {
      extraTextures.forEach((t) => t.dispose());
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
