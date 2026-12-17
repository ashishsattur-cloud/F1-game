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
  update: (dt: number, ceremonyTime: number, followPos?: THREE.Vector3) => void;
  dispose: () => void;
}

interface FireworkRocket {
  timer: number;
  period: number;
  offsetX: number;
  offsetZ: number;
  burstY: number;
  vel: Float32Array;
  pos: Float32Array;
  active: boolean;
  age: number;
}

/**
 * Overhead sky fireworks celebration rig that follows the winning/podium car
 * during the rolling cool-down lap (replacing static podium pedestals).
 */
export function buildPodiumCeremonyRig(): PodiumCeremonyRig {
  const group = new THREE.Group();
  group.visible = false;

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const perRocketPts = 88;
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
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometries.push(geo);

    const mat = new THREE.PointsMaterial({
      color: fwColors[r],
      size: 0.52,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    materials.push(mat);

    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    group.add(pts);
    fireworkPoints.push(pts);

    rockets.push({
      timer: r * 0.45,
      period: 2.2,
      offsetX: (r - 2) * 14,
      offsetZ: -18 + (r % 2) * 26,
      burstY: 16 + (r % 3) * 4.5,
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
      rk.pos[i * 3] = rk.offsetX;
      rk.pos[i * 3 + 1] = rk.burstY;
      rk.pos[i * 3 + 2] = rk.offsetZ;

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = 6.2 + Math.random() * 9.5;
      rk.vel[i * 3] = Math.sin(phi) * Math.cos(theta) * spd;
      rk.vel[i * 3 + 1] = Math.cos(phi) * spd + 2.0;
      rk.vel[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * spd;
    }
  };

  return {
    group,
    activate: (winners, anchorPos) => {
      group.position.copy(anchorPos);
      group.rotation.y = 0;
      group.visible = true;

      if (winners[0]) {
        fwColors[1].set(winners[0].teamColor);
        (fireworkPoints[1].material as THREE.PointsMaterial).color.set(winners[0].teamColor);
      }

      rockets.forEach((rk, i) => {
        rk.timer = i * 0.36;
        rk.active = false;
      });
    },
    update: (dt, _ceremonyTime, followPos) => {
      if (!group.visible) return;

      if (followPos) {
        group.position.lerp(followPos, 1 - Math.exp(-1.5 * dt));
      }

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
            rk.vel[i * 3] *= 1 - 1.35 * dt;
            rk.vel[i * 3 + 1] = rk.vel[i * 3 + 1] * (1 - 1.15 * dt) - 5.4 * dt;
            rk.vel[i * 3 + 2] *= 1 - 1.35 * dt;

            rk.pos[i * 3] += rk.vel[i * 3] * dt;
            rk.pos[i * 3 + 1] += rk.vel[i * 3 + 1] * dt;
            rk.pos[i * 3 + 2] += rk.vel[i * 3 + 2] * dt;
          }
          pts.geometry.attributes.position.needsUpdate = true;
          mat.opacity = Math.max(0, 1 - rk.age / 2.0);
        }
      });
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
