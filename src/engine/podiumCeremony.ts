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
      emissiveIntensity: 0.7,
      roughness: 0.3,
    })
  );
  const goldTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: new THREE.Color(0xf59e0b),
      emissiveIntensity: 0.45,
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

  const stageBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(10.8, 0.45, 4.8)), stageMat);
  stageBase.position.set(0, 0.225, 0);
  stageBase.receiveShadow = true;
  group.add(stageBase);

  const frontStrip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(10.9, 0.12, 0.14)), redTrimMat);
  frontStrip.position.set(0, 0.42, 2.42);
  group.add(frontStrip);

  // Backdrop Wall with Constructor Light Pillars
  const backdrop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(10.6, 4.2, 0.35)), stageMat);
  backdrop.position.set(0, 2.35, -2.1);
  backdrop.castShadow = true;
  group.add(backdrop);

  const backdropBanner = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(9.2, 0.65, 0.42)), redTrimMat);
  backdropBanner.position.set(0, 4.0, -2.06);
  group.add(backdropBanner);

  // Podium Spotlight Rig
  const podiumSpot = new THREE.PointLight(0xfffbeb, 14, 24, 1.4);
  podiumSpot.position.set(0, 5.2, 2.6);
  group.add(podiumSpot);

  const stepConfigs = [
    { pos: 1 as const, x: 0, h: 1.35, mat: goldTrimMat },
    { pos: 2 as const, x: -2.55, h: 0.92, mat: silverTrimMat },
    { pos: 3 as const, x: 2.55, h: 0.68, mat: bronzeTrimMat },
  ];

  // Driver Rigs & Sculpted Gold Trophy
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

  // Sculpted Gold Trophy (Lathe chalice + Torus handles)
  const goldTrophyMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xfacc15,
      emissive: new THREE.Color(0xb45309),
      emissiveIntensity: 0.25,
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
    root: THREE.Group;
    leftArmPivot: THREE.Group;
    rightArmPivot: THREE.Group;
    baseY: number;
  }> = [];

  const legGeo = trackGeo(new THREE.BoxGeometry(0.17, 0.75, 0.19));
  const torsoGeo = trackGeo(new THREE.BoxGeometry(0.48, 0.62, 0.26));
  const headGeo = trackGeo(new THREE.SphereGeometry(0.16, 14, 12));
  const visorGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.09, 0.13));
  const armGeo = trackGeo(new THREE.BoxGeometry(0.13, 0.52, 0.13));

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
    driverRoot.add(rightArmPivot);

    if (sc.pos === 1) {
      // Mount Gold Trophy between P1 driver's raised hands
      trophyGroup.position.set(0, 1.88, 0.26);
      driverRoot.add(trophyGroup);
    }

    group.add(driverRoot);
    driverActors.push({
      pos: sc.pos,
      root: driverRoot,
      leftArmPivot,
      rightArmPivot,
      baseY,
    });
  });

  // 2. Instanced Confetti Shower (340 fluttering metallic/team ribbons)
  const confettiCount = 340;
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
      x: (Math.random() - 0.5) * 14,
      y: 2 + Math.random() * 9,
      z: (Math.random() - 0.5) * 9,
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

  // 3. Multi-Burst Sky Fireworks (4 staggered fireworks rockets above the backdrop)
  const perRocketPts = 90;
  const fireworkPoints: THREE.Points[] = [];
  const rockets: FireworkRocket[] = [];
  const fwColors = [
    new THREE.Color(0xfacc15),
    new THREE.Color(0xef4444),
    new THREE.Color(0x22d3ee),
    new THREE.Color(0x34d399),
  ];

  for (let r = 0; r < 4; r++) {
    const pos = new Float32Array(perRocketPts * 3);
    const vel = new Float32Array(perRocketPts * 3);
    const geo = trackGeo(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = trackMat(
      new THREE.PointsMaterial({
        color: fwColors[r],
        size: 0.42,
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
      timer: r * 0.55,
      period: 2.2,
      originX: (r - 1.5) * 6.5,
      originZ: -10 - (r % 2) * 4,
      burstY: 11 + (r % 3) * 2.5,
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
      const spd = 4.5 + Math.random() * 8.5;
      rk.vel[i * 3] = Math.sin(phi) * Math.cos(theta) * spd;
      rk.vel[i * 3 + 1] = Math.cos(phi) * spd + 1.5;
      rk.vel[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * spd;
    }
  };

  return {
    group,
    activate: (winners, anchorPos, anchorYaw) => {
      group.position.copy(anchorPos);
      group.rotation.y = anchorYaw;
      group.visible = true;

      winners.forEach((w) => {
        suitMats[w.position].color.set(w.teamColor);
        helmetMats[w.position].color.set(w.position === 1 ? '#facc15' : w.accentColor);
      });

      rockets.forEach((rk, i) => {
        rk.timer = i * 0.45;
        rk.active = false;
      });
    },
    update: (dt, ceremonyTime) => {
      if (!group.visible) return;

      // Animate drivers & Trophy hoist
      driverActors.forEach((da) => {
        if (da.pos === 1) {
          const hoist = 0.5 + 0.5 * Math.sin(ceremonyTime * 2.4);
          da.leftArmPivot.rotation.x = -2.65 - hoist * 0.25;
          da.rightArmPivot.rotation.x = -2.65 - hoist * 0.25;
          da.leftArmPivot.rotation.z = 0.22;
          da.rightArmPivot.rotation.z = -0.22;
          trophyGroup.position.y = 1.85 + hoist * 0.26;
          trophyGroup.rotation.y = Math.sin(ceremonyTime * 1.4) * 0.25;
          da.root.position.y = da.baseY + Math.abs(Math.sin(ceremonyTime * 3.8)) * 0.08;
        } else {
          const wave = Math.sin(ceremonyTime * 6.5 + da.pos) * 0.45;
          da.leftArmPivot.rotation.x = -2.1 + wave;
          da.rightArmPivot.rotation.x = -2.1 - wave;
          da.root.position.y = da.baseY + Math.max(0, Math.sin(ceremonyTime * 5 + da.pos)) * 0.05;
        }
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
          c.x = (Math.random() - 0.5) * 14;
          c.z = (Math.random() - 0.5) * 9;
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
      const orbitAngle = Math.sin(ceremonyTime * 0.35) * 0.55;
      const dist = 8.4 + Math.sin(ceremonyTime * 0.4) * 1.4;
      const localCam = _worldOffset.set(
        Math.sin(orbitAngle) * dist,
        3.2 + Math.sin(ceremonyTime * 0.5) * 0.75,
        Math.cos(orbitAngle) * dist + 1.2
      );
      localCam.applyAxisAngle(new THREE.Vector3(0, 1, 0), group.rotation.y).add(group.position);
      posOut.copy(localCam);

      lookOut.set(0, 2.25, -0.35);
      lookOut.applyAxisAngle(new THREE.Vector3(0, 1, 0), group.rotation.y).add(group.position);
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
