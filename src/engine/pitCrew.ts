import * as THREE from 'three';
import type { TireCompound } from '../types/game';

const _tmpStageLerp = new THREE.Vector3();

export interface PitCrewRig {
  group: THREE.Group;
  updateAnimation: (
    activeStop: boolean,
    progress01: number,
    timeSec: number,
    oldCompound?: TireCompound,
    newCompound?: TireCompound
  ) => void;
  dispose: () => void;
}

interface WheelCrewStation {
  side: -1 | 1; // -1 = left (-X), +1 = right (+X)
  gunnerRoot: THREE.Group;
  gunnerHome: THREE.Vector3;
  gunnerWork: THREE.Vector3;
  gunnerLeftArm: THREE.Mesh;
  gunnerRightArm: THREE.Mesh;
  gunMesh: THREE.Mesh;
  gunLedMat: THREE.MeshStandardMaterial;
  offRoot: THREE.Group;
  offStandPos: THREE.Vector3;
  offPullPos: THREE.Vector3;
  offLeftArm: THREE.Mesh;
  offRightArm: THREE.Mesh;
  offTireGroup: THREE.Group;
  onRoot: THREE.Group;
  onStagePos: THREE.Vector3;
  onMountPos: THREE.Vector3;
  onLeftArm: THREE.Mesh;
  onRightArm: THREE.Mesh;
  onTireGroup: THREE.Group;
}

export function buildPitCrewRig(
  suitHex: string = '#e10600',
  accentHex: string = '#f8fafc',
  tireSidewalls?: Record<TireCompound, THREE.CanvasTexture>
): PitCrewRig {
  const group = new THREE.Group();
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

  const suitMat = trackMat(
    new THREE.MeshStandardMaterial({ color: new THREE.Color(suitHex), roughness: 0.55, metalness: 0.1 })
  );
  const trimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x2a3340, roughness: 0.68, metalness: 0.12 })
  );
  const helmetMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color(accentHex),
      roughness: 0.38,
      metalness: 0.2,
      envMapIntensity: 0.28,
    })
  );
  const visorMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x232b38, roughness: 0.24, metalness: 0.45, envMapIntensity: 0.25 })
  );
  const metalMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x9ea7b3, roughness: 0.52, metalness: 0.45, envMapIntensity: 0.25 })
  );
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x2e323a, roughness: 0.86 })
  );
  const oldSideMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: tireSidewalls?.medium ?? null,
      color: 0xb8bec8,
      roughness: 0.72,
      metalness: 0.1,
    })
  );
  const newSideMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: tireSidewalls?.soft ?? null,
      color: 0xffffff,
      roughness: 0.58,
      metalness: 0.15,
    })
  );
  const lollipopMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: new THREE.Color(0xf59e0b),
      emissiveIntensity: 0.5,
      roughness: 0.3,
    })
  );

  const torsoGeo = trackGeo(new THREE.BoxGeometry(0.42, 0.58, 0.24));
  const legGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.65, 0.18));
  const headGeo = trackGeo(new THREE.SphereGeometry(0.15, 12, 10));
  const visorGeo = trackGeo(new THREE.BoxGeometry(0.22, 0.08, 0.12));
  const armGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.44, 0.12));
  const gunGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.12, 0.34));
  const gunLedGeo = trackGeo(new THREE.BoxGeometry(0.065, 0.045, 0.08));
  const spareTireGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.3, 18));
  const sideRingGeo = trackGeo(new THREE.CircleGeometry(0.31, 18));

  const createHumanoid = (posX: number, posZ: number, facingY: number) => {
    const root = new THREE.Group();
    root.position.set(posX, 0, posZ);
    root.rotation.y = facingY;

    const legL = new THREE.Mesh(legGeo, trimMat);
    legL.position.set(-0.11, 0.33, 0);
    const legR = new THREE.Mesh(legGeo, trimMat);
    legR.position.set(0.11, 0.33, 0);
    root.add(legL, legR);

    const torso = new THREE.Mesh(torsoGeo, suitMat);
    torso.position.set(0, 0.92, 0);
    root.add(torso);

    const head = new THREE.Mesh(headGeo, helmetMat);
    head.position.set(0, 1.36, 0);
    root.add(head);

    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, 1.36, 0.11);
    root.add(visor);

    const leftArm = new THREE.Mesh(armGeo, suitMat);
    leftArm.position.set(-0.28, 0.94, 0.12);
    leftArm.rotation.x = -0.45;
    root.add(leftArm);

    const rightArm = new THREE.Mesh(armGeo, suitMat);
    rightArm.position.set(0.28, 0.94, 0.12);
    rightArm.rotation.x = -0.45;
    root.add(rightArm);

    group.add(root);
    return { root, leftArm, rightArm };
  };

  const createCarriedTire = (sideMat: THREE.MeshStandardMaterial) => {
    const tireGroup = new THREE.Group();
    const cyl = new THREE.Mesh(spareTireGeo, tireMat);
    cyl.rotation.z = Math.PI / 2;
    tireGroup.add(cyl);

    const sFront = new THREE.Mesh(sideRingGeo, sideMat);
    sFront.rotation.y = Math.PI / 2;
    sFront.position.x = 0.154;
    tireGroup.add(sFront);

    const sBack = new THREE.Mesh(sideRingGeo, sideMat);
    sBack.rotation.y = -Math.PI / 2;
    sBack.position.x = -0.154;
    tireGroup.add(sBack);

    // Orient wheel flat-faced along carrier's arms toward car hub
    tireGroup.rotation.y = Math.PI / 2;
    tireGroup.position.set(0, 0.52, 0.42);
    return tireGroup;
  };

  // 4 Wheel Corners (FL, FR, RL, RR) — each with Gunner + Tire-Off + Tire-On
  const corners: Array<{ side: -1 | 1; z: number; zShift: number }> = [
    { side: -1, z: -1.68, zShift: -0.62 }, // FL
    { side: 1, z: -1.68, zShift: -0.62 },  // FR
    { side: -1, z: 1.56, zShift: 0.62 },   // RL
    { side: 1, z: 1.56, zShift: 0.62 },    // RR
  ];

  const wheelStations: WheelCrewStation[] = corners.map(({ side, z, zShift }) => {
    const facingY = side === -1 ? Math.PI / 2 : -Math.PI / 2;

    // 1. Wheel Gunner
    const gHome = new THREE.Vector3(side * 2.25, 0, z);
    const gWork = new THREE.Vector3(side * 1.42, 0, z);
    const gunner = createHumanoid(gHome.x, gHome.z, facingY);
    const gunLedMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        emissive: new THREE.Color(0xf59e0b),
        emissiveIntensity: 0,
        roughness: 0.25,
      })
    );
    const gunMesh = new THREE.Mesh(gunGeo, metalMat);
    gunMesh.position.set(0.24, 0.68, 0.34);
    const gunLed = new THREE.Mesh(gunLedGeo, gunLedMat);
    gunLed.position.set(0, 0.08, -0.02);
    gunMesh.add(gunLed);
    gunner.root.add(gunMesh);

    // 2. Tire-Off Mechanic (pulls old tire straight out of hub and steps clear)
    const offStand = new THREE.Vector3(side * 1.55, 0, z - zShift * 0.72);
    const offPull = new THREE.Vector3(side * 2.58, 0, z - zShift * 0.92);
    const tireOff = createHumanoid(offPull.x, offPull.z, facingY);
    const offTireGroup = createCarriedTire(oldSideMat);
    offTireGroup.visible = false;
    tireOff.root.add(offTireGroup);

    // 3. Tire-On Carrier (waits behind box holding fresh tire, slides straight onto hub)
    const onStage = new THREE.Vector3(side * 2.48, 0, z + zShift * 0.96);
    const onMount = new THREE.Vector3(side * 1.38, 0, z);
    const tireOn = createHumanoid(onStage.x, onStage.z, facingY);
    const onTireGroup = createCarriedTire(newSideMat);
    tireOn.root.add(onTireGroup);

    return {
      side,
      gunnerRoot: gunner.root,
      gunnerHome: gHome,
      gunnerWork: gWork,
      gunnerLeftArm: gunner.leftArm,
      gunnerRightArm: gunner.rightArm,
      gunMesh,
      gunLedMat,
      offRoot: tireOff.root,
      offStandPos: offStand,
      offPullPos: offPull,
      offLeftArm: tireOff.leftArm,
      offRightArm: tireOff.rightArm,
      offTireGroup,
      onRoot: tireOn.root,
      onStagePos: onStage,
      onMountPos: onMount,
      onLeftArm: tireOn.leftArm,
      onRightArm: tireOn.rightArm,
      onTireGroup,
    };
  });

  // Front Jack Operator (stands ahead of nose at -Z)
  const frontJackHome = new THREE.Vector3(-0.75, 0, -3.55);
  const frontJackWork = new THREE.Vector3(0, 0, -2.92);
  const frontJack = createHumanoid(frontJackHome.x, frontJackHome.z, 0);
  const frontJackPivot = new THREE.Group();
  frontJackPivot.position.set(0, 0.34, 0.32);
  const frontJackPole = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.11, 0.09, 1.05)), metalMat);
  frontJackPole.position.set(0, 0, 0.45);
  const frontJackCradle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.38, 0.06, 0.16)), metalMat);
  frontJackCradle.position.set(0, -0.14, 0.96);
  frontJackPivot.add(frontJackPole, frontJackCradle);
  frontJack.root.add(frontJackPivot);

  // Rear Jack Operator (stands behind diffuser at +Z)
  const rearJackHome = new THREE.Vector3(0.75, 0, 3.45);
  const rearJackWork = new THREE.Vector3(0, 0, 2.86);
  const rearJack = createHumanoid(rearJackHome.x, rearJackHome.z, Math.PI);
  const rearJackPivot = new THREE.Group();
  rearJackPivot.position.set(0, 0.34, 0.32);
  const rearJackPole = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.11, 0.09, 1.02)), metalMat);
  rearJackPole.position.set(0, 0, 0.44);
  const rearJackCradle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.36, 0.06, 0.16)), metalMat);
  rearJackCradle.position.set(0, -0.12, 0.94);
  rearJackPivot.add(rearJackPole, rearJackCradle);
  rearJack.root.add(rearJackPivot);

  // Lollipop / Light Release Operator
  const lolliHome = new THREE.Vector3(-1.55, 0, -3.35);
  const lolliWork = new THREE.Vector3(-1.24, 0, -3.12);
  const lolliCrew = createHumanoid(lolliHome.x, lolliHome.z, 0.38);
  const lolliStick = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.03, 0.03, 1.65, 8)), metalMat);
  lolliStick.position.set(0.28, 1.35, 0.25);
  lolliStick.rotation.x = 0.25;
  const lolliDisc = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.28, 0.28, 0.04, 16)), lollipopMat);
  lolliDisc.rotation.x = Math.PI / 2;
  lolliDisc.position.set(0.28, 2.15, 0.45);
  lolliCrew.root.add(lolliStick, lolliDisc);

  let appliedOldComp: TireCompound | undefined;
  let appliedNewComp: TireCompound | undefined;
  let idleSettled = false;

  return {
    group,
    updateAnimation: (
      activeStop: boolean,
      progress01: number,
      timeSec: number,
      oldCompound?: TireCompound,
      newCompound?: TireCompound
    ) => {
      if (tireSidewalls) {
        if (oldCompound && oldCompound !== appliedOldComp) {
          appliedOldComp = oldCompound;
          oldSideMat.map = tireSidewalls[oldCompound];
          oldSideMat.needsUpdate = true;
          idleSettled = false;
        }
        if (newCompound && newCompound !== appliedNewComp) {
          appliedNewComp = newCompound;
          newSideMat.map = tireSidewalls[newCompound];
          newSideMat.needsUpdate = true;
          idleSettled = false;
        }
      }

      if (!activeStop) {
        if (idleSettled) return;
        idleSettled = true;
      } else {
        idleSettled = false;
      }

      // Overall approach & release envelope
      let engage = 0;
      if (activeStop) {
        if (progress01 < 0.15) engage = progress01 / 0.15;
        else if (progress01 > 0.85) engage = Math.max(0, (1 - progress01) / 0.15);
        else engage = 1;
      }

      // Jack lift phase (0.12..0.22 up, 0.22..0.76 hold, 0.76..0.85 drop)
      let jackLift = 0;
      if (activeStop) {
        if (progress01 >= 0.12 && progress01 < 0.22) {
          jackLift = (progress01 - 0.12) / 0.1;
        } else if (progress01 >= 0.22 && progress01 <= 0.76) {
          jackLift = 1;
        } else if (progress01 > 0.76 && progress01 < 0.85) {
          jackLift = Math.max(0, 1 - (progress01 - 0.76) / 0.09);
        }
      }

      frontJack.root.position.lerpVectors(frontJackHome, frontJackWork, engage);
      rearJack.root.position.lerpVectors(rearJackHome, rearJackWork, engage);
      frontJackPivot.rotation.x = -jackLift * 0.28;
      rearJackPivot.rotation.x = -jackLift * 0.28;
      frontJack.leftArm.rotation.x = -0.35 - jackLift * 0.38;
      frontJack.rightArm.rotation.x = -0.35 - jackLift * 0.38;
      rearJack.leftArm.rotation.x = -0.35 - jackLift * 0.38;
      rearJack.rightArm.rotation.x = -0.35 - jackLift * 0.38;

      lolliCrew.root.position.lerpVectors(lolliHome, lolliWork, engage);

      // Animate all 4 wheel corners
      wheelStations.forEach((st, idx) => {
        // 1. Wheel Gunner: steps in 0..0.15, backs slightly aside during tire swap 0.32..0.58, returns for bolt 0.60..0.75
        let gunnerEngage = engage;
        if (activeStop && progress01 >= 0.32 && progress01 < 0.58) {
          gunnerEngage = 0.52;
        }
        st.gunnerRoot.position.lerpVectors(st.gunnerHome, st.gunnerWork, gunnerEngage);

        const unbolting = activeStop && progress01 >= 0.18 && progress01 < 0.3;
        const torquing = activeStop && progress01 >= 0.6 && progress01 < 0.75;
        const torqueDone = activeStop && progress01 >= 0.75 && progress01 < 0.88;

        if (unbolting || torquing) {
          const buzz = Math.sin(timeSec * 16 + idx * 1.1) * 0.045;
          st.gunMesh.position.z = 0.36 + buzz * 0.5;
          st.gunnerLeftArm.rotation.x = -0.95 + buzz;
          st.gunnerRightArm.rotation.x = -0.95 - buzz;
          st.gunLedMat.emissive.setHex(0xf59e0b);
          st.gunLedMat.emissiveIntensity = 1.0 + 0.35 * Math.sin(timeSec * 4.5);
        } else if (torqueDone) {
          st.gunMesh.position.z = 0.32;
          st.gunnerLeftArm.rotation.x = -0.5;
          st.gunnerRightArm.rotation.x = -0.5;
          st.gunLedMat.emissive.setHex(0x10b981);
          st.gunLedMat.emissiveIntensity = 1.35;
        } else {
          st.gunMesh.position.z = 0.32;
          st.gunnerLeftArm.rotation.x = -0.35;
          st.gunnerRightArm.rotation.x = -0.35;
          st.gunLedMat.emissiveIntensity = 0;
        }

        // 2. Tire-Off Mechanic: approaches hub (0.12..0.30), unseats worn tire at 0.30, pulls tire away (0.30..0.54)
        if (!activeStop) {
          st.offRoot.position.copy(st.offPullPos);
          st.offTireGroup.visible = false;
          st.offLeftArm.rotation.x = -0.35;
          st.offRightArm.rotation.x = -0.35;
        } else if (progress01 < 0.3) {
          const reach = THREE.MathUtils.clamp((progress01 - 0.1) / 0.2, 0, 1);
          st.offRoot.position.lerpVectors(st.offPullPos, st.offStandPos, reach);
          st.offTireGroup.visible = false;
          st.offLeftArm.rotation.x = THREE.MathUtils.lerp(-0.35, -1.05, reach);
          st.offRightArm.rotation.x = THREE.MathUtils.lerp(-0.35, -1.05, reach);
        } else if (progress01 < 0.54) {
          const pullBack = (progress01 - 0.3) / 0.24;
          st.offRoot.position.lerpVectors(st.offStandPos, st.offPullPos, pullBack);
          st.offTireGroup.visible = true;
          st.offLeftArm.rotation.x = -0.85;
          st.offRightArm.rotation.x = -0.85;
        } else {
          st.offRoot.position.copy(st.offPullPos);
          st.offTireGroup.visible = progress01 < 0.94;
          st.offLeftArm.rotation.x = -0.65;
          st.offRightArm.rotation.x = -0.65;
        }

        // 3. Tire-On Carrier: holds fresh tire ready (0..0.38), slides onto hub (0.38..0.60), releases onto car at 0.60
        if (!activeStop) {
          st.onRoot.position.copy(st.onStagePos);
          st.onTireGroup.visible = true;
          st.onLeftArm.rotation.x = -0.7;
          st.onRightArm.rotation.x = -0.7;
        } else if (progress01 < 0.38) {
          const ready = THREE.MathUtils.clamp(progress01 / 0.24, 0, 1);
          st.onRoot.position.lerpVectors(st.onStagePos, st.onMountPos, ready * 0.32);
          st.onTireGroup.visible = true;
          st.onLeftArm.rotation.x = -0.82;
          st.onRightArm.rotation.x = -0.82;
        } else if (progress01 < 0.6) {
          const pushIn = (progress01 - 0.38) / 0.22;
          _tmpStageLerp.copy(st.onStagePos).lerp(st.onMountPos, 0.32);
          st.onRoot.position.lerpVectors(_tmpStageLerp, st.onMountPos, pushIn);
          st.onTireGroup.visible = true;
          st.onLeftArm.rotation.x = THREE.MathUtils.lerp(-0.82, -1.05, pushIn);
          st.onRightArm.rotation.x = THREE.MathUtils.lerp(-0.82, -1.05, pushIn);
        } else {
          const stepAway = THREE.MathUtils.clamp((progress01 - 0.6) / 0.25, 0, 1);
          st.onRoot.position.lerpVectors(st.onMountPos, st.onStagePos, stepAway);
          st.onTireGroup.visible = false;
          st.onLeftArm.rotation.x = THREE.MathUtils.lerp(-0.95, -0.35, stepAway);
          st.onRightArm.rotation.x = THREE.MathUtils.lerp(-0.95, -0.35, stepAway);
        }
      });

      // Lollipop color & lift: red while working, bright emerald GO at release
      if (activeStop && progress01 > 0.86) {
        lollipopMat.color.setHex(0x10b981);
        lollipopMat.emissive.setHex(0x10b981);
        lollipopMat.emissiveIntensity = 1.65;
        lolliStick.rotation.x = -0.35;
        lolliDisc.position.y = 2.48;
      } else if (activeStop) {
        lollipopMat.color.setHex(0xef4444);
        lollipopMat.emissive.setHex(0xef4444);
        lollipopMat.emissiveIntensity = 1.4;
        lolliStick.rotation.x = 0.25;
        lolliDisc.position.y = 2.15;
      } else {
        lollipopMat.color.setHex(0xf59e0b);
        lollipopMat.emissive.setHex(0xf59e0b);
        lollipopMat.emissiveIntensity = 0.5;
        lolliStick.rotation.x = 0.15;
        lolliDisc.position.y = 2.15;
      }
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
