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

  // PBR Materials with >= 0.25 roughness separation
  const paintPrimary = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(team.primaryColor),
      metalness: 0.42,
      roughness: 0.2,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    })
  );

  const paintSecondary = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(team.secondaryColor),
      metalness: 0.3,
      roughness: 0.28,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    })
  );

  const paintAccent = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(team.accentColor),
      metalness: 0.25,
      roughness: 0.35,
    })
  );

  const carbonMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.carbon,
      color: 0x2a2f3a,
      metalness: 0.15,
      roughness: 0.68,
    })
  );

  const metalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd1d5db,
      metalness: 0.9,
      roughness: 0.24,
    })
  );

  const rubberMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x16181d,
      metalness: 0.04,
      roughness: 0.88,
    })
  );

  const visorMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b1220,
      metalness: 0.85,
      roughness: 0.08,
      clearcoat: 1.0,
    })
  );

  const rainLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff1e00,
      emissive: new THREE.Color(0xff1100),
      emissiveIntensity: 0.3,
      roughness: 0.3,
    })
  );

  const steeringWheelLedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x06b6d4,
      emissive: new THREE.Color(0x06b6d4),
      emissiveIntensity: 1.4,
      roughness: 0.2,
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
      color: 0x64748b,
      metalness: 0.85,
      roughness: 0.28,
    })
  );

  // Contact Shadow Plane grounded at y = 0.015
  const shadowPlane = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(2.7, 5.8)),
    trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.contactShadow,
        transparent: true,
        depthWrite: false,
        opacity: 0.72,
      })
    )
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.015;
  root.add(shadowPlane);

  // Car orientation: Forward = -Z, Rear = +Z, Left = -X, Right = +X
  // 1. Venturi Ground-Effect Floor & Diffuser
  const floorGroup = new THREE.Group();
  const floorDeck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.74, 0.045, 3.65)), carbonMat);
  floorDeck.position.set(0, 0.09, 0.15);
  floorDeck.castShadow = true;
  floorDeck.receiveShadow = true;
  floorGroup.add(floorDeck);

  // Floor edge aero strakes
  [-0.86, 0.86].forEach((x) => {
    const edge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.05, 0.07, 2.3)), paintAccent);
    edge.position.set(x, 0.12, 0.25);
    floorGroup.add(edge);
  });

  // Rear diffuser fins
  for (let i = -2; i <= 2; i++) {
    const fin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.03, 0.15, 0.45)), carbonMat);
    fin.position.set(i * 0.2, 0.14, 1.92);
    fin.rotation.x = -0.22;
    floorGroup.add(fin);
  }
  chassisBodyAnchor.add(floorGroup);

  // 2. Monocoque Chassis & Nose Cone
  const tub = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.62, 0.36, 2.35)), paintPrimary);
  tub.position.set(0, 0.34, -0.05);
  tub.castShadow = true;
  chassisBodyAnchor.add(tub);

  // Tapered F1 Nose Cone
  const noseShape = new THREE.Shape();
  noseShape.moveTo(-0.28, 0);
  noseShape.lineTo(0.28, 0);
  noseShape.lineTo(0.11, 1.42);
  noseShape.lineTo(-0.11, 1.42);
  noseShape.closePath();
  const noseGeo = trackGeo(
    new THREE.ExtrudeGeometry(noseShape, {
      depth: 0.18,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.03,
      bevelSegments: 2,
    })
  );
  noseGeo.rotateX(Math.PI / 2);
  const noseMesh = new THREE.Mesh(noseGeo, paintPrimary);
  noseMesh.position.set(0, 0.34, -1.2);
  noseMesh.rotation.x = 0.07;
  noseMesh.castShadow = true;
  chassisBodyAnchor.add(noseMesh);

  // Nose accent stripe
  const noseStripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.16, 0.03, 1.35)), paintAccent);
  noseStripe.position.set(0, 0.37, -1.78);
  noseStripe.rotation.x = 0.08;
  chassisBodyAnchor.add(noseStripe);

  // 3. Sculpted Sidepods & Radiators
  [-1, 1].forEach((side) => {
    const podMain = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.46, 0.34, 1.92)), paintPrimary);
    podMain.position.set(side * 0.48, 0.31, 0.36);
    podMain.rotation.y = side * -0.06;
    podMain.castShadow = true;
    chassisBodyAnchor.add(podMain);

    // Sidepod intake lip
    const intake = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.24, 0.14)), carbonMat);
    intake.position.set(side * 0.49, 0.34, -0.6);
    chassisBodyAnchor.add(intake);

    // Livery stripe along sidepod
    const podStripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.05, 0.1, 1.65)), paintSecondary);
    podStripe.position.set(side * 0.71, 0.33, 0.36);
    chassisBodyAnchor.add(podStripe);
  });

  // 4. Engine Cover, Airbox Roll Hoop & Shark Fin
  const engineCover = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.44, 0.38, 1.45)), paintSecondary);
  engineCover.position.set(0, 0.56, 0.92);
  engineCover.rotation.x = 0.09;
  engineCover.castShadow = true;
  chassisBodyAnchor.add(engineCover);

  const airbox = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.22, 0.42)), paintPrimary);
  airbox.position.set(0, 0.78, 0.35);
  chassisBodyAnchor.add(airbox);

  const sharkFin = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.03, 0.3, 1.1)), paintPrimary);
  sharkFin.position.set(0, 0.76, 1.15);
  chassisBodyAnchor.add(sharkFin);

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
  nCtx.fillRect(10, 108, 108, 10);
  nCtx.font = 'italic 900 78px sans-serif';
  nCtx.textAlign = 'center';
  nCtx.textBaseline = 'middle';
  nCtx.lineWidth = 10;
  nCtx.strokeStyle = '#090d14';
  nCtx.strokeText(String(displayNum), 64, 58);
  nCtx.fillStyle = '#ffffff';
  nCtx.fillText(String(displayNum), 64, 58);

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
  noseDecal.position.set(0, 0.445, -1.62);
  noseDecal.rotation.x = -Math.PI / 2 + 0.08;
  chassisBodyAnchor.add(noseDecal);

  [-1, 1].forEach((side) => {
    const finDecal = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.28, 0.24)), decalMat);
    finDecal.position.set(side * 0.019, 0.77, 1.16);
    finDecal.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    chassisBodyAnchor.add(finDecal);
  });

  // T-Cam pod on top of airbox
  const tCamPod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.24, 0.05, 0.1)), carbonMat);
  tCamPod.position.set(0, 0.92, 0.35);
  chassisBodyAnchor.add(tCamPod);

  // 5. Halo Cockpit Safety Bar & Driver Helmet
  const haloCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.24, 0.56, 0.06),
    new THREE.Vector3(-0.22, 0.68, -0.25),
    new THREE.Vector3(0, 0.69, -0.54),
    new THREE.Vector3(0.22, 0.68, -0.25),
    new THREE.Vector3(0.24, 0.56, 0.06),
  ]);
  const haloBar = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(haloCurve, 20, 0.028, 8, false)), carbonMat);
  chassisBodyAnchor.add(haloBar);

  const haloCenterPillar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.022, 0.026, 0.22, 8)), carbonMat);
  haloCenterPillar.position.set(0, 0.58, -0.55);
  haloCenterPillar.rotation.x = -0.45;
  chassisBodyAnchor.add(haloCenterPillar);

  // Driver Helmet
  const helmetGroup = new THREE.Group();
  const helmet = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.145, 16, 14)), paintAccent);
  helmet.position.set(0, 0.57, -0.05);
  helmetGroup.add(helmet);

  const visor = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.22, 0.07, 0.12)), visorMat);
  visor.position.set(0, 0.58, -0.15);
  helmetGroup.add(visor);
  chassisBodyAnchor.add(helmetGroup);

  // 6. Cockpit Steering Wheel with LED Shift Bar
  const steeringWheelMesh = new THREE.Group();
  steeringWheelMesh.position.set(0, 0.48, -0.42);
  steeringWheelMesh.rotation.x = -0.35;
  const wheelBody = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.26, 0.14, 0.035)), carbonMat);
  steeringWheelMesh.add(wheelBody);
  const wheelDisplay = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.12, 0.06, 0.04)), steeringWheelLedMat);
  wheelDisplay.position.y = 0.01;
  steeringWheelMesh.add(wheelDisplay);
  chassisBodyAnchor.add(steeringWheelMesh);

  // 7. Front Wing Assembly (Split Left / Right for physical damage)
  const frontWingCenter = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.04, 0.42)), carbonMat);
  frontWingCenter.position.set(0, 0.13, -2.52);
  chassisBodyAnchor.add(frontWingCenter);

  const buildWingHalf = (side: -1 | 1) => {
    const g = new THREE.Group();
    g.position.set(side * 0.22, 0.14, -2.5);
    const mainPlane = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.76, 0.035, 0.42)), paintPrimary);
    mainPlane.position.set(side * 0.36, 0, 0);
    mainPlane.castShadow = true;
    g.add(mainPlane);

    const upperFlap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.72, 0.025, 0.22)), paintSecondary);
    upperFlap.position.set(side * 0.35, 0.04, 0.08);
    upperFlap.rotation.x = 0.22;
    g.add(upperFlap);

    const endplate = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.035, 0.24, 0.48)), paintAccent);
    endplate.position.set(side * 0.74, 0.08, 0.02);
    endplate.castShadow = true;
    g.add(endplate);
    return g;
  };

  const frontWingLeft = buildWingHalf(-1);
  const frontWingRight = buildWingHalf(1);
  chassisBodyAnchor.add(frontWingLeft, frontWingRight);

  // 8. Rear Wing Assembly with articulated trailing-edge DRS hinge & central actuator pod
  const rearWingGroup = new THREE.Group();
  rearWingGroup.position.set(0, 0.65, 2.04);

  const rearPylon = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.06, 0.45, 0.22)), carbonMat);
  rearPylon.position.set(0, -0.18, -0.05);
  rearWingGroup.add(rearPylon);

  const mainRearPlane = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.18, 0.04, 0.28)), paintPrimary);
  mainRearPlane.position.set(0, 0.06, 0);
  mainRearPlane.castShadow = true;
  rearWingGroup.add(mainRearPlane);

  const drsActuatorPod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.085, 0.22)), carbonMat);
  drsActuatorPod.position.set(0, 0.125, 0.02);
  rearWingGroup.add(drsActuatorPod);

  const drsPivot = new THREE.Group();
  drsPivot.position.set(0, 0.19, 0.14);
  drsPivot.rotation.x = 0.26;

  const drsFlap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.16, 0.032, 0.19)), paintAccent);
  drsFlap.position.set(0, -0.025, -0.075);
  drsFlap.castShadow = true;
  drsPivot.add(drsFlap);
  rearWingGroup.add(drsPivot);

  [-0.6, 0.6].forEach((x) => {
    const rwEnd = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.035, 0.56, 0.42)), paintSecondary);
    rwEnd.position.set(x, -0.04, 0.02);
    rwEnd.castShadow = true;
    rearWingGroup.add(rwEnd);
  });

  chassisBodyAnchor.add(rearWingGroup);

  // 9. Rear Exhaust & Rain/ERS LED Light
  const exhaust = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.055, 0.06, 0.24, 12)), metalMat);
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0, 0.33, 2.02);
  chassisBodyAnchor.add(exhaust);

  const rainLight = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.08, 0.12, 0.05)), rainLightMat);
  rainLight.position.set(0, 0.24, 2.15);
  chassisBodyAnchor.add(rainLight);

  // 10. Articulated Wheels, Suspension Arms, Carbon Brake Rotors & Pirelli Compound Sidewalls
  const tireSidewallMeshes: THREE.Mesh[] = [];
  const createWheel = (x: number, z: number, width: number, radius: number) => {
    // Fixed suspension wishbone arm anchored between chassis tub and wheel hub
    const arm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(Math.abs(x) * 0.62, 0.035, 0.08)), carbonMat);
    arm.position.set(x - Math.sign(x) * Math.abs(x) * 0.35, radius, z);
    root.add(arm);

    const pivot = new THREE.Group();
    pivot.position.set(x, radius, z);

    // Hub spindle + glowing carbon brake rotor + caliper (visible even when wheels detach during pit stop!)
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
    brakeRotor.position.x = -Math.sign(x) * 0.025;
    pivot.add(brakeRotor);

    const caliper = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.085, radius * 0.42, radius * 0.32)),
      caliperMat
    );
    caliper.position.set(-Math.sign(x) * 0.025, 0.02, radius * 0.42);
    pivot.add(caliper);

    const spin = new THREE.Group();
    pivot.add(spin);

    const tireCyl = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(radius, radius, width, 24)),
      rubberMat
    );
    tireCyl.rotation.z = Math.PI / 2;
    tireCyl.castShadow = true;
    spin.add(tireCyl);

    // Outer sidewall ring texture
    const sideMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.tireSidewalls[initialCompound],
        roughness: 0.65,
        metalness: 0.15,
      })
    );
    const sideOuter = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(radius * 0.96, 24)), sideMat);
    sideOuter.rotation.y = x > 0 ? Math.PI / 2 : -Math.PI / 2;
    sideOuter.position.x = Math.sign(x) * (width / 2 + 0.004);
    spin.add(sideOuter);
    tireSidewallMeshes.push(sideOuter);

    const sideInner = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(radius * 0.96, 24)), sideMat);
    sideInner.rotation.y = x > 0 ? -Math.PI / 2 : Math.PI / 2;
    sideInner.position.x = -Math.sign(x) * (width / 2 + 0.004);
    spin.add(sideInner);
    tireSidewallMeshes.push(sideInner);

    root.add(pivot);
    return { pivot, spin, arm, baseY: radius };
  };

  const fl = createWheel(-0.92, -1.68, 0.34, 0.33);
  const fr = createWheel(0.92, -1.68, 0.34, 0.33);
  const rl = createWheel(-0.94, 1.56, 0.42, 0.35);
  const rr = createWheel(0.94, 1.56, 0.42, 0.35);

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
        frontWingLeft.position.y = 0.14 - dmgRatio * 0.05;
      }

      // Front Wing Right deformation / detachment
      if (damage.frontWingRight < 20) {
        frontWingRight.visible = false;
      } else {
        frontWingRight.visible = true;
        const dmgRatio = 1 - damage.frontWingRight / 100;
        frontWingRight.rotation.z = -dmgRatio * 0.24;
        frontWingRight.rotation.x = dmgRatio * -0.15;
        frontWingRight.position.y = 0.14 - dmgRatio * 0.05;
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
      fl.arm.position.y = fl.baseY + liftY * 0.9;
      fr.arm.position.y = fr.baseY + liftY * 0.9;
      rl.arm.position.y = rl.baseY + liftY * 0.9;
      rr.arm.position.y = rr.baseY + liftY * 0.9;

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
