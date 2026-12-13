import * as THREE from 'three';

export interface PodiumWinnerInfo {
  position: 1 | 2 | 3;
  teamColor: string;
  accentColor: string;
  isPlayer: boolean;
}

export interface PodiumCeremonyRig {
  group: THREE.Group;
  activate: (winners: PodiumWinnerInfo[], anchorPos: THREE.Vector3, anchorYaw: number) => void;
  update: (dt: number, ceremonyTime: number) => void;
  getCameraPose: (ceremonyTime: number, posOut: THREE.Vector3, lookOut: THREE.Vector3) => void;
  dispose: () => void;
}

interface ConfettiParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  spin: number;
}

interface FireworkRocket {
  timer: number;
  period: number;
  originX: number;
  originZ: number;
  burstY: number;
  color: THREE.Color;
  vel: Float32Array;
  pos: Float32Array;
  active: boolean;
  age: number;
}

const _dummy = new THREE.Object3D();
const _worldOffset = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);

export function buildPodiumCeremonyRig(): PodiumCeremonyRig {
  const group = new THREE.Group();
  group.visible = false;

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

  // 1. Podium Stage & Three-Tiered Pedestals
  const stageMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.42, metalness: 0.38 })
  );
  const redTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe10600,
      emissive: new THREE.Color(0xe10600),
      emissiveIntensity: 0.75,
      roughness: 0.3,
    })
  );
  const goldTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: new THREE.Color(0xf59e0b),
      emissiveIntensity: 0.5,
      metalness: 0.85,
      roughness: 0.2,
    })
  );
  const silverTrimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.8, roughness: 0.25 })
  );
  const bronzeTrimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd97706, metalness: 0.78, roughness: 0.3 })
  );

  const stageBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(11.4, 0.45, 5.0)), stageMat);
  stageBase.position.set(0, 0.225, 0);
  stageBase.receiveShadow = true;
  group.add(stageBase);

  const frontStrip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(11.5, 0.14, 0.16)), redTrimMat);
  frontStrip.position.set(0, 0.42, 2.52);
  group.add(frontStrip);

  // Backdrop Wall with Illuminated Winner Crest & Pillars
  const backdrop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(11.0, 4.4, 0.35)), stageMat);
  backdrop.position.set(0, 2.45, -2.15);
  backdrop.castShadow = true;
  group.add(backdrop);

  const backdropBanner = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.6, 0.7, 0.42)), redTrimMat);
  backdropBanner.position.set(0, 4.15, -2.1);
  group.add(backdropBanner);

  // Dual Animated Podium Flood Spotlights
  const podiumSpotA = new THREE.PointLight(0xfffbeb, 18, 28, 1.35);
  podiumSpotA.position.set(-2.5, 5.5, 3.2);
  const podiumSpotB = new THREE.PointLight(0xe0f2fe, 15, 28, 1.35);
  podiumSpotB.position.set(2.5, 5.5, 3.2);
  group.add(podiumSpotA, podiumSpotB);

  const stepConfigs = [
    { pos: 1 as const, x: 0, h: 1.35, mat: goldTrimMat },
    { pos: 2 as const, x: -2.65, h: 0.92, mat: silverTrimMat },
    { pos: 3 as const, x: 2.65, h: 0.68, mat: bronzeTrimMat },
  ];

  // Driver Rigs, Champagne Bottles & Sculpted Gold Trophy
  const suitMats: Record<1 | 2 | 3, THREE.MeshStandardMaterial> = {
    1: trackMat(new THREE.MeshStandardMaterial({ color: 0xe10600, roughness: 0.55 })),
    2: trackMat(new THREE.MeshStandardMaterial({ color: 0x06b6d4, roughness: 0.55 })),
    3: trackMat(new THREE.MeshStandardMaterial({ color: 0xff8000, roughness: 0.55 })),
  };
  const helmetMats: Record<1 | 2 | 3, THREE.MeshPhysicalMaterial> = {
    1: trackMat(
      new THREE.MeshPhysicalMaterial({ color: 0xfacc15, metalness: 0.55, roughness: 0.18, clearcoat: 1 })
    ),
    2: trackMat(
      new THREE.MeshPhysicalMaterial({ color: 0xf8fafc, metalness: 0.35, roughness: 0.2, clearcoat: 1 })
    ),
    3: trackMat(
      new THREE.MeshPhysicalMaterial({ color: 0xe2e8f0, metalness: 0.35, roughness: 0.22, clearcoat: 1 })
    ),
  };
  const visorMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x090d16, metalness: 0.9, roughness: 0.1 })
  );
  const trouserMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7 }));
  const bottleGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({ color: 0x14532d, roughness: 0.18, metalness: 0.15, clearcoat: 1 })
  );
  const bottleNeckMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.85, roughness: 0.22 })
  );

  const goldTrophyMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xfacc15,
      emissive: new THREE.Color(0xb45309),
      emissiveIntensity: 0.28,
      metalness: 0.95,
      roughness: 0.14,
      clearcoat: 1.0,
    })
  );
  const trophyPoints = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.22, 0),
    new THREE.Vector2(0.2, 0.12),
    new THREE.Vector2(0.07, 0.22),
    new THREE.Vector2(0.06, 0.44),
    new THREE.Vector2(0.26, 0.58),
    new THREE.Vector2(0.32, 0.92),
    new THREE.Vector2(0.27, 0.94),
    new THREE.Vector2(0.21, 0.62),
    new THREE.Vector2(0, 0.56),
  ];
  const trophyGroup = new THREE.Group();
  const chalice = new THREE.Mesh(trackGeo(new THREE.LatheGeometry(trophyPoints, 24)), goldTrophyMat);
  trophyGroup.add(chalice);
  const handleGeo = trackGeo(new THREE.TorusGeometry(0.14, 0.025, 10, 18, Math.PI));
  [-1, 1].forEach((s) => {
    const h = new THREE.Mesh(handleGeo, goldTrophyMat);
    h.position.set(s * 0.27, 0.74, 0);
    h.rotation.z = s * -Math.PI * 0.5;
    trophyGroup.add(h);
  });

  const driverActors: Array<{
    pos: 1 | 2 | 3;
    x: number;
    root: THREE.Group;
    leftArmPivot: THREE.Group;
    rightArmPivot: THREE.Group;
    bottleGroup: THREE.Group;
    baseY: number;
  }> = [];

  const legGeo = trackGeo(new THREE.BoxGeometry(0.17, 0.75, 0.19));
  const torsoGeo = trackGeo(new THREE.BoxGeometry(0.48, 0.62, 0.26));
  const headGeo = trackGeo(new THREE.SphereGeometry(0.16, 14, 12));
  const visorGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.09, 0.13));
  const armGeo = trackGeo(new THREE.BoxGeometry(0.13, 0.52, 0.13));
  const bottleBodyGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.065, 0.26, 10));
  const bottleNeckGeo = trackGeo(new THREE.CylinderGeometry(0.024, 0.04, 0.14, 10));

  stepConfigs.forEach((sc) => {
    const pedestal = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.15, sc.h, 2.0)), stageMat);
    pedestal.position.set(sc.x, 0.45 + sc.h * 0.5, -0.35);
    pedestal.castShadow = true;
    group.add(pedestal);

    const rim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.22, 0.12, 2.06)), sc.mat);
    rim.position.set(sc.x, 0.45 + sc.h - 0.04, -0.35);
    group.add(rim);

    const driverRoot = new THREE.Group();
    const baseY = 0.45 + sc.h;
    driverRoot.position.set(sc.x, baseY, -0.25);

    const legL = new THREE.Mesh(legGeo, trouserMat);
    legL.position.set(-0.12, 0.375, 0);
    const legR = new THREE.Mesh(legGeo, trouserMat);
    legR.position.set(0.12, 0.375, 0);
    driverRoot.add(legL, legR);

    const torso = new THREE.Mesh(torsoGeo, suitMats[sc.pos]);
    torso.position.set(0, 1.05, 0);
    torso.castShadow = true;
    driverRoot.add(torso);

    const helmet = new THREE.Mesh(headGeo, helmetMats[sc.pos]);
    helmet.position.set(0, 1.52, 0);
    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, 1.52, 0.11);
    driverRoot.add(helmet, visor);

    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(-0.31, 1.3, 0);
    const leftArmMesh = new THREE.Mesh(armGeo, suitMats[sc.pos]);
    leftArmMesh.position.set(0, -0.22, 0);
    leftArmPivot.add(leftArmMesh);
    driverRoot.add(leftArmPivot);

    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.31, 1.3, 0);
    const rightArmMesh = new THREE.Mesh(armGeo, suitMats[sc.pos]);
    rightArmMesh.position.set(0, -0.22, 0);
    rightArmPivot.add(rightArmMesh);

    // Champagne bottle mounted to right hand
    const bottleGroup = new THREE.Group();
    bottleGroup.position.set(0, -0.46, 0.1);
    bottleGroup.rotation.x = Math.PI * 0.42;
    const bBody = new THREE.Mesh(bottleBodyGeo, bottleGlassMat);
    const bNeck = new THREE.Mesh(bottleNeckGeo, bottleNeckMat);
    bNeck.position.y = 0.19;
    bottleGroup.add(bBody, bNeck);
    bottleGroup.visible = false;
    rightArmPivot.add(bottleGroup);

    driverRoot.add(rightArmPivot);

    if (sc.pos === 1) {
      trophyGroup.position.set(0, 1.88, 0.26);
      driverRoot.add(trophyGroup);
    }

    group.add(driverRoot);
    driverActors.push({
      pos: sc.pos,
      x: sc.x,
      root: driverRoot,
      leftArmPivot,
      rightArmPivot,
      bottleGroup,
      baseY,
    });
  });

  // 2. Champagne Foam Spray Particle Streams (from all 3 drivers)
  const sprayCount = 240;
  const sprayPos = new Float32Array(sprayCount * 3);
  const sprayVel = new Float32Array(sprayCount * 3);
  const sprayAge = new Float32Array(sprayCount);
  for (let i = 0; i < sprayCount; i++) {
    sprayPos[i * 3 + 1] = -99;
    sprayAge[i] = 99;
  }
  const sprayGeo = trackGeo(new THREE.BufferGeometry());
  sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPos, 3));
  const sprayMat = trackMat(
    new THREE.PointsMaterial({
      color: 0xfef3c7,
      size: 0.22,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    })
  );
  const sprayPoints = new THREE.Points(sprayGeo, sprayMat);
  sprayPoints.frustumCulled = false;
  group.add(sprayPoints);
  let sprayCursor = 0;

  // 3. Cheering Team Crew Crowd on Track Below Podium Stage + Waving Flags
  const crewCount = 18;
  const crewActors: Array<{
    root: THREE.Group;
    leftArm: THREE.Group;
    rightArm: THREE.Group;
    phase: number;
    baseZ: number;
    baseX: number;
  }> = [];
  const crewPalette = [0xe10600, 0x06b6d4, 0xff8000, 0x10b981, 0x3b82f6];
  const crewLegGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.68, 0.15));
  const crewTorsoGeo = trackGeo(new THREE.BoxGeometry(0.4, 0.54, 0.22));
  const crewHeadGeo = trackGeo(new THREE.SphereGeometry(0.14, 10, 10));
  const crewCapMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7 }));
  const crewSkinMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.75 }));
  const crewSuitMats = crewPalette.map((col) =>
    trackMat(new THREE.MeshStandardMaterial({ color: col, roughness: 0.6 }))
  );

  for (let i = 0; i < crewCount; i++) {
    const row = Math.floor(i / 9);
    const col = i % 9;
    const cx = (col - 4) * 1.15 + (row === 1 ? 0.45 : -0.2);
    const cz = 4.25 + row * 1.35 + (Math.random() - 0.5) * 0.35;

    const crewRoot = new THREE.Group();
    crewRoot.position.set(cx, 0, cz);
    crewRoot.rotation.y = Math.PI + (Math.random() - 0.5) * 0.35; // face back toward podium

    const suitMat = crewSuitMats[i % crewSuitMats.length];
    const lLeg = new THREE.Mesh(crewLegGeo, trouserMat);
    lLeg.position.set(-0.1, 0.34, 0);
    const rLeg = new THREE.Mesh(crewLegGeo, trouserMat);
    rLeg.position.set(0.1, 0.34, 0);
    const cTorso = new THREE.Mesh(crewTorsoGeo, suitMat);
    cTorso.position.set(0, 0.94, 0);
    const cHead = new THREE.Mesh(crewHeadGeo, crewSkinMat);
    cHead.position.set(0, 1.35, 0);
    const cCap = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.15, 0.15, 0.08, 10)), crewCapMat);
    cCap.position.set(0, 1.44, 0);

    const lArm = new THREE.Group();
    lArm.position.set(-0.26, 1.16, 0);
    const lArmMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.11, 0.44, 0.11)), suitMat);
    lArmMesh.position.y = -0.18;
    lArm.add(lArmMesh);

    const rArm = new THREE.Group();
    rArm.position.set(0.26, 1.16, 0);
    const rArmMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.11, 0.44, 0.11)), suitMat);
    rArmMesh.position.y = -0.18;
    rArm.add(rArmMesh);

    crewRoot.add(lLeg, rLeg, cTorso, cHead, cCap, lArm, rArm);
    group.add(crewRoot);
    crewActors.push({
      root: crewRoot,
      leftArm: lArm,
      rightArm: rArm,
      phase: i * 0.72,
      baseX: cx,
      baseZ: cz,
    });
  }

  // Waving Constructor Flags held by trackside crew
  const flagPoles: Array<{ pivot: THREE.Group; phase: number }> = [];
  const poleMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.7, roughness: 0.3 }));
  [-3.8, 0.6, 4.1].forEach((fx, idx) => {
    const fPivot = new THREE.Group();
    fPivot.position.set(fx, 0.85, 5.15);
    const pole = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.03, 0.035, 2.8, 8)), poleMat);
    pole.position.y = 1.4;
    const flagBanner = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.15, 0.72, 0.04)),
      crewSuitMats[idx % crewSuitMats.length]
    );
    flagBanner.position.set(0.58, 2.42, 0);
    fPivot.add(pole, flagBanner);
    group.add(fPivot);
    flagPoles.push({ pivot: fPivot, phase: idx * 1.4 });
  });

  // 4. Instanced Confetti Shower (380 fluttering metallic/team ribbons)
  const confettiCount = 380;
  const confettiGeo = trackGeo(new THREE.PlaneGeometry(0.16, 0.08));
  const confettiMat = trackMat(
    new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
  );
  const confettiMesh = new THREE.InstancedMesh(confettiGeo, confettiMat, confettiCount);
  confettiMesh.frustumCulled = false;
  const confettiPalette = [
    new THREE.Color(0xfacc15),
    new THREE.Color(0xe10600),
    new THREE.Color(0x06b6d4),
    new THREE.Color(0xf8fafc),
    new THREE.Color(0x10b981),
  ];
  const confettiState: ConfettiParticle[] = [];
  for (let i = 0; i < confettiCount; i++) {
    confettiState.push({
      x: (Math.random() - 0.5) * 15,
      y: 2 + Math.random() * 9,
      z: (Math.random() - 0.5) * 10 + 1.5,
      vx: (Math.random() - 0.5) * 1.4,
      vy: -(1.4 + Math.random() * 1.8),
      vz: (Math.random() - 0.5) * 1.4,
      rx: Math.random() * Math.PI * 2,
      ry: Math.random() * Math.PI * 2,
      rz: Math.random() * Math.PI * 2,
      spin: 3 + Math.random() * 5,
    });
    confettiMesh.setColorAt(i, confettiPalette[i % confettiPalette.length]);
  }
  if (confettiMesh.instanceColor) confettiMesh.instanceColor.needsUpdate = true;
  group.add(confettiMesh);

  // 5. Multi-Burst Sky Fireworks (5 staggered rockets)
  const perRocketPts = 96;
  const fireworkPoints: THREE.Points[] = [];
  const rockets: FireworkRocket[] = [];
  const fwColors = [
    new THREE.Color(0xfacc15),
    new THREE.Color(0xef4444),
    new THREE.Color(0x22d3ee),
    new THREE.Color(0x34d399),
    new THREE.Color(0xf472b6),
  ];

  for (let r = 0; r < 5; r++) {
    const pos = new Float32Array(perRocketPts * 3);
    const vel = new Float32Array(perRocketPts * 3);
    const geo = trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = trackMat(
      new THREE.PointsMaterial({
        color: fwColors[r],
        size: 0.45,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    group.add(pts);
    fireworkPoints.push(pts);

    rockets.push({
      timer: r * 0.42,
      period: 2.0,
      originX: (r - 2) * 5.8,
      originZ: -10 - (r % 2) * 4,
      burstY: 11 + (r % 3) * 2.4,
      color: fwColors[r],
      vel,
      pos,
      active: false,
      age: 0,
    });
  }

  const resetRocket = (rk: FireworkRocket) => {
    rk.active = true;
    rk.age = 0;
    for (let i = 0; i < perRocketPts; i++) {
      rk.pos[i * 3] = rk.originX;
      rk.pos[i * 3 + 1] = rk.burstY;
      rk.pos[i * 3 + 2] = rk.originZ;

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = 4.8 + Math.random() * 8.5;
      rk.vel[i * 3] = Math.sin(phi) * Math.cos(theta) * spd;
      rk.vel[i * 3 + 1] = Math.cos(phi) * spd + 1.6;
      rk.vel[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * spd;
    }
  };

  return {
    group,
    activate: (winners, anchorPos, anchorYaw) => {
      group.position.copy(anchorPos);
      group.rotation.y = anchorYaw;
      group.visible = true;

      winners.forEach((w, idx) => {
        suitMats[w.position].color.set(w.teamColor);
        helmetMats[w.position].color.set(w.position === 1 ? '#facc15' : w.accentColor);
        if (crewSuitMats[idx]) {
          crewSuitMats[idx].color.set(w.teamColor);
        }
      });

      rockets.forEach((rk, i) => {
        rk.timer = i * 0.35;
        rk.active = false;
      });
      for (let i = 0; i < sprayCount; i++) {
        sprayPos[i * 3 + 1] = -99;
        sprayAge[i] = 99;
      }
    },
    update: (dt, ceremonyTime) => {
      if (!group.visible) return;

      const champagneActive = ceremonyTime > 2.2;

      // Animate Podium Spotlights Sweep
      podiumSpotA.intensity = 15 + Math.sin(ceremonyTime * 4.5) * 4;
      podiumSpotB.intensity = 14 + Math.cos(ceremonyTime * 4.2) * 4;

      // Animate drivers: Initial trophy hoist -> Champagne bottle spray celebration!
      driverActors.forEach((da) => {
        da.bottleGroup.visible = champagneActive;
        if (da.pos === 1 && !champagneActive) {
          trophyGroup.visible = true;
          const hoist = 0.5 + 0.5 * Math.sin(ceremonyTime * 2.4);
          da.leftArmPivot.rotation.x = -2.65 - hoist * 0.25;
          da.rightArmPivot.rotation.x = -2.65 - hoist * 0.25;
          da.leftArmPivot.rotation.z = 0.22;
          da.rightArmPivot.rotation.z = -0.22;
          trophyGroup.position.set(0, 1.85 + hoist * 0.26, 0.26);
          trophyGroup.rotation.y = Math.sin(ceremonyTime * 1.4) * 0.25;
          da.root.position.y = da.baseY + Math.abs(Math.sin(ceremonyTime * 3.8)) * 0.08;
        } else if (champagneActive) {
          if (da.pos === 1) {
            trophyGroup.visible = true;
            trophyGroup.position.set(-0.55, 1.35, 0.3);
            trophyGroup.rotation.y = 0;
          }
          const shake = Math.sin(ceremonyTime * 10 + da.pos * 1.3) * 0.28;
          da.rightArmPivot.rotation.x = -1.75 + shake;
          da.rightArmPivot.rotation.z = -0.18 + Math.cos(ceremonyTime * 4 + da.pos) * 0.22;
          da.leftArmPivot.rotation.x = -2.2 + Math.sin(ceremonyTime * 5 + da.pos) * 0.35;
          da.leftArmPivot.rotation.z = 0.24;
          da.root.position.y = da.baseY + Math.abs(Math.sin(ceremonyTime * 4.5 + da.pos)) * 0.09;

          // Emit pressurized champagne spray particles outward toward the crowd
          for (let e = 0; e < 2; e++) {
            const idx = sprayCursor * 3;
            const aimX = Math.sin(ceremonyTime * 3.2 + da.pos) * 2.8;
            sprayPos[idx] = da.x + 0.32;
            sprayPos[idx + 1] = da.baseY + 1.48;
            sprayPos[idx + 2] = 0.22;

            sprayVel[idx] = aimX + (Math.random() - 0.5) * 1.4;
            sprayVel[idx + 1] = 2.8 + Math.random() * 2.2;
            sprayVel[idx + 2] = 5.4 + Math.random() * 2.8;
            sprayAge[sprayCursor] = 0;
            sprayCursor = (sprayCursor + 1) % sprayCount;
          }
        } else {
          const wave = Math.sin(ceremonyTime * 6.5 + da.pos) * 0.45;
          da.leftArmPivot.rotation.x = -2.1 + wave;
          da.rightArmPivot.rotation.x = -2.1 - wave;
          da.root.position.y = da.baseY + Math.max(0, Math.sin(ceremonyTime * 5 + da.pos)) * 0.05;
        }
      });

      // Step Champagne Foam Spray Particles
      for (let i = 0; i < sprayCount; i++) {
        if (sprayAge[i] < 1.6) {
          sprayAge[i] += dt;
          const idx = i * 3;
          sprayVel[idx + 1] -= 6.8 * dt;
          sprayPos[idx] += sprayVel[idx] * dt;
          sprayPos[idx + 1] += sprayVel[idx + 1] * dt;
          sprayPos[idx + 2] += sprayVel[idx + 2] * dt;
          if (sprayPos[idx + 1] < 0.05) {
            sprayPos[idx + 1] = -99;
            sprayAge[i] = 99;
          }
        }
      }
      sprayGeo.attributes.position.needsUpdate = true;

      // Animate Cheering Team Crew Crowd & Waving Flags
      crewActors.forEach((ca) => {
        const jump = Math.max(0, Math.sin(ceremonyTime * 7.2 + ca.phase)) * 0.24;
        ca.root.position.y = jump;
        const armWave = Math.sin(ceremonyTime * 9.5 + ca.phase) * 0.48;
        ca.leftArm.rotation.x = -2.35 + armWave;
        ca.rightArm.rotation.x = -2.35 - armWave;
      });
      flagPoles.forEach((fp) => {
        fp.pivot.rotation.z = Math.sin(ceremonyTime * 5.0 + fp.phase) * 0.28;
        fp.pivot.rotation.x = Math.cos(ceremonyTime * 3.8 + fp.phase) * 0.14;
      });

      // Animate fluttering confetti
      for (let i = 0; i < confettiCount; i++) {
        const c = confettiState[i];
        c.x += (c.vx + Math.sin(ceremonyTime * 2.5 + i) * 0.65) * dt;
        c.y += c.vy * dt;
        c.z += (c.vz + Math.cos(ceremonyTime * 2.1 + i) * 0.65) * dt;
        c.rx += c.spin * dt;
        c.ry += c.spin * 0.8 * dt;
        if (c.y < 0.2) {
          c.y = 9.5 + Math.random() * 2.5;
          c.x = (Math.random() - 0.5) * 15;
          c.z = (Math.random() - 0.5) * 10 + 1.5;
        }
        _dummy.position.set(c.x, c.y, c.z);
        _dummy.rotation.set(c.rx, c.ry, c.rz);
        _dummy.updateMatrix();
        confettiMesh.setMatrixAt(i, _dummy.matrix);
      }
      confettiMesh.instanceMatrix.needsUpdate = true;

      // Animate Sky Fireworks
      rockets.forEach((rk, idx) => {
        rk.timer -= dt;
        if (rk.timer <= 0) {
          resetRocket(rk);
          rk.timer = rk.period;
        }
        const pts = fireworkPoints[idx];
        const mat = pts.material as THREE.PointsMaterial;
        if (rk.active) {
          rk.age += dt;
          for (let i = 0; i < perRocketPts; i++) {
            rk.vel[i * 3] *= 1 - 1.4 * dt;
            rk.vel[i * 3 + 1] = rk.vel[i * 3 + 1] * (1 - 1.2 * dt) - 5.2 * dt;
            rk.vel[i * 3 + 2] *= 1 - 1.4 * dt;

            rk.pos[i * 3] += rk.vel[i * 3] * dt;
            rk.pos[i * 3 + 1] += rk.vel[i * 3 + 1] * dt;
            rk.pos[i * 3 + 2] += rk.vel[i * 3 + 2] * dt;
          }
          pts.geometry.attributes.position.needsUpdate = true;
          mat.opacity = Math.max(0, 1 - rk.age / 1.9);
        }
      });
    },
    getCameraPose: (ceremonyTime, posOut, lookOut) => {
      const cutCycle = Math.floor(ceremonyTime / 5.5) % 3;
      const tInCut = (ceremonyTime % 5.5) / 5.5;

      if (cutCycle === 0) {
        // Wide Parc Fermé + Crowd + Podium Sweep
        const angle = -0.45 + tInCut * 0.9;
        const dist = 10.6;
        _worldOffset.set(Math.sin(angle) * dist, 3.6 + Math.sin(ceremonyTime * 0.6) * 0.4, Math.cos(angle) * dist + 1.5);
        lookOut.set(0, 2.0, 0.8);
      } else if (cutCycle === 1) {
        // Close-up Champagne Spray & Trophy Orbit
        const angle = 0.35 - tInCut * 0.7;
        const dist = 6.2;
        _worldOffset.set(Math.sin(angle) * dist, 2.8, Math.cos(angle) * dist + 0.5);
        lookOut.set(0, 2.5, -0.2);
      } else {
        // Low-Angle Fireworks & Crowd Hero Shot
        const angle = -0.2 + Math.sin(ceremonyTime * 0.4) * 0.35;
        _worldOffset.set(Math.sin(angle) * 9.5, 1.55, 9.8);
        lookOut.set(0, 4.2, -3.5);
      }

      _worldOffset.applyAxisAngle(_upAxis, group.rotation.y).add(group.position);
      posOut.copy(_worldOffset);

      lookOut.applyAxisAngle(_upAxis, group.rotation.y).add(group.position);
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
