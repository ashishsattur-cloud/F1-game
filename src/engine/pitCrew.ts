import * as THREE from 'three';

export interface PitCrewRig {
  group: THREE.Group;
  updateAnimation: (activeStop: boolean, progress01: number, timeSec: number) => void;
  dispose: () => void;
}

interface CrewMember {
  root: THREE.Group;
  homePos: THREE.Vector3;
  workPos: THREE.Vector3;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  toolMesh?: THREE.Mesh;
}

export function buildPitCrewRig(
  suitHex: string = '#e10600',
  accentHex: string = '#f8fafc'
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
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65, metalness: 0.15 })
  );
  const helmetMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(accentHex),
      roughness: 0.2,
      metalness: 0.35,
      clearcoat: 0.9,
    })
  );
  const visorMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.1, metalness: 0.85 })
  );
  const metalMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.88 })
  );
  const tireMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x16181d, roughness: 0.85 })
  );
  const lollipopMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: new THREE.Color(0xef4444),
      emissiveIntensity: 0.8,
      roughness: 0.3,
    })
  );

  const torsoGeo = trackGeo(new THREE.BoxGeometry(0.42, 0.58, 0.24));
  const legGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.65, 0.18));
  const headGeo = trackGeo(new THREE.SphereGeometry(0.15, 12, 10));
  const visorGeo = trackGeo(new THREE.BoxGeometry(0.22, 0.08, 0.12));
  const armGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.44, 0.12));
  const gunGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.12, 0.32));
  const spareTireGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.28, 16));

  const members: CrewMember[] = [];

  const createMechanic = (
    homeX: number,
    homeZ: number,
    workX: number,
    workZ: number,
    facingY: number,
    hasGun: boolean,
    hasSpareTire: boolean
  ): CrewMember => {
    const root = new THREE.Group();
    root.position.set(homeX, 0, homeZ);
    root.rotation.y = facingY;

    const legL = new THREE.Mesh(legGeo, trimMat);
    legL.position.set(-0.11, 0.33, 0);
    legL.castShadow = true;
    const legR = new THREE.Mesh(legGeo, trimMat);
    legR.position.set(0.11, 0.33, 0);
    legR.castShadow = true;
    root.add(legL, legR);

    const torso = new THREE.Mesh(torsoGeo, suitMat);
    torso.position.set(0, 0.92, 0);
    torso.castShadow = true;
    root.add(torso);

    const head = new THREE.Mesh(headGeo, helmetMat);
    head.position.set(0, 1.36, 0);
    root.add(head);

    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, 1.36, 0.11);
    root.add(visor);

    const leftArm = new THREE.Mesh(armGeo, suitMat);
    leftArm.position.set(-0.28, 0.94, 0.12);
    leftArm.rotation.x = -0.5;
    root.add(leftArm);

    const rightArm = new THREE.Mesh(armGeo, suitMat);
    rightArm.position.set(0.28, 0.94, 0.12);
    rightArm.rotation.x = -0.5;
    root.add(rightArm);

    let toolMesh: THREE.Mesh | undefined;
    if (hasGun) {
      toolMesh = new THREE.Mesh(gunGeo, metalMat);
      toolMesh.position.set(0.28, 0.78, 0.32);
      root.add(toolMesh);
    } else if (hasSpareTire) {
      toolMesh = new THREE.Mesh(spareTireGeo, tireMat);
      toolMesh.rotation.z = Math.PI / 2;
      toolMesh.position.set(0, 0.75, 0.32);
      root.add(toolMesh);
    }

    group.add(root);
    return {
      root,
      homePos: new THREE.Vector3(homeX, 0, homeZ),
      workPos: new THREE.Vector3(workX, 0, workZ),
      leftArm,
      rightArm,
      toolMesh,
    };
  };

  // Car center in pit box faces -Z (front = -Z, rear = +Z)
  // 4 Wheel Gunners (FL, FR, RL, RR)
  members.push(createMechanic(-2.15, -1.68, -1.32, -1.68, Math.PI / 2, true, false));
  members.push(createMechanic(2.15, -1.68, 1.32, -1.68, -Math.PI / 2, true, false));
  members.push(createMechanic(-2.15, 1.56, -1.34, 1.56, Math.PI / 2, true, false));
  members.push(createMechanic(2.15, 1.56, 1.34, 1.56, -Math.PI / 2, true, false));

  // 4 Tire Carriers waiting slightly behind gunners
  members.push(createMechanic(-2.65, -2.25, -1.78, -2.05, Math.PI / 2, false, true));
  members.push(createMechanic(2.65, -2.25, 1.78, -2.05, -Math.PI / 2, false, true));
  members.push(createMechanic(-2.65, 2.15, -1.78, 1.95, Math.PI / 2, false, true));
  members.push(createMechanic(2.65, 2.15, 1.78, 1.95, -Math.PI / 2, false, true));

  // Front Jack Operator (stands ahead of nose cone at -Z)
  const frontJack = createMechanic(-0.85, -3.55, 0, -2.95, 0, false, false);
  const jackPole = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.1, 0.1, 1.2)), metalMat);
  jackPole.position.set(0, 0.42, 0.55);
  frontJack.root.add(jackPole);
  members.push(frontJack);

  // Lollipop Sign Operator (signals BOX / GO)
  const lollipopCrew = createMechanic(-1.5, -3.35, -1.25, -3.15, 0.35, false, false);
  const lolliStick = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.03, 0.03, 1.6, 8)), metalMat);
  lolliStick.position.set(0.28, 1.35, 0.25);
  lolliStick.rotation.x = 0.25;
  const lolliDisc = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.28, 0.28, 0.04, 16)), lollipopMat);
  lolliDisc.rotation.x = Math.PI / 2;
  lolliDisc.position.set(0.28, 2.15, 0.45);
  lollipopCrew.root.add(lolliStick, lolliDisc);
  members.push(lollipopCrew);

  return {
    group,
    updateAnimation: (activeStop: boolean, progress01: number, timeSec: number) => {
      // Phase 0..0.15 step in, 0.15..0.82 wrenching/swapping, 0.82..1.0 step back + GO sign
      let engage = 0;
      if (activeStop) {
        if (progress01 < 0.18) engage = progress01 / 0.18;
        else if (progress01 > 0.84) engage = Math.max(0, (1 - progress01) / 0.16);
        else engage = 1;
      }

      members.forEach((m, idx) => {
        m.root.position.lerpVectors(m.homePos, m.workPos, engage);
        if (activeStop && progress01 >= 0.15 && progress01 <= 0.85) {
          const buzz = Math.sin(timeSec * 22 + idx * 1.3) * 0.18;
          m.leftArm.rotation.x = -0.85 + buzz;
          m.rightArm.rotation.x = -0.85 - buzz;
        } else {
          m.leftArm.rotation.x = -0.35;
          m.rightArm.rotation.x = -0.35;
        }
      });

      // Lollipop color & lift: red while working, bright emerald GO at release
      if (activeStop && progress01 > 0.86) {
        lollipopMat.color.setHex(0x10b981);
        lollipopMat.emissive.setHex(0x10b981);
        lollipopMat.emissiveIntensity = 1.6;
        lolliStick.rotation.x = -0.35;
        lolliDisc.position.y = 2.45;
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
