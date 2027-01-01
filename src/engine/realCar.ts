// Car body from "Aston Martin F1 AMR23 2023" by Redgrund, CC BY 4.0 (modified). See public/models/CREDITS.txt
import * as THREE from 'three';
import type { F1CarRig } from './carModel';
import type { TeamSpecs } from '../types/game';

interface Part { name: string; centre: number[]; verts: number; indices: number; pos: number; uv: number; idx: number; }
type Lod = 'high' | 'low';
interface Assets { parts: Record<Lod, THREE.BufferGeometry[]>; centres: number[][]; }

const COMPOUND_COLORS: Record<string, string> = {
  soft: '#e10600', medium: '#ffd12e', hard: '#f0f0f0', inter: '#3bb44a', wet: '#0067ff',
};
const FLOOR_HEIGHT = 0.09; // height of the flat floor in the model file
let assets: Promise<Assets> | null = null;

async function load(): Promise<Assets> {
  const base = `${import.meta.env.BASE_URL}models/`;
  const res = await fetch(base + 'car.bin');
  if (!res.ok) throw new Error(`car.bin: ${res.status}`);
  const buf = await res.arrayBuffer();
  const headerLength = new DataView(buf).getUint32(0, true);
  const header: Record<Lod, Part[]> = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, headerLength)));
  const start = 4 + headerLength;
  const build = (p: Part) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, start + p.pos, p.verts * 3), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(buf, start + p.uv, p.verts * 2), 2));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, start + p.idx, p.indices), 1));
    geo.computeVertexNormals();
    return geo;
  };
  return {
    parts: { high: header.high.map(build), low: header.low.map(build) },
    centres: header.high.map((p) => p.centre),
  };
}

// Paint layouts inspired by modern cars, without real sponsor logos
interface Livery { upper: string; lower: string; nose: string; stripe: string; wing: string; flap: string; }
const LIVERIES: Record<string, Livery> = {
  cobalt_bull: { upper: '#14214a', lower: '#14214a', nose: '#ffc400', stripe: '#e10600', wing: '#14214a', flap: '#e10600' },
  scuderia_rosso: { upper: '#c80000', lower: '#0b0b0d', nose: '#c80000', stripe: '#f4f4f4', wing: '#c80000', flap: '#0b0b0d' },
  papaya_gp: { upper: '#ff7a00', lower: '#101012', nose: '#ff7a00', stripe: '#101012', wing: '#101012', flap: '#ff7a00' },
  silver_arrows: { upper: '#0d0f12', lower: '#0d0f12', nose: '#aeb6bd', stripe: '#00d2be', wing: '#0d0f12', flap: '#00d2be' },
  emerald_aston: { upper: '#00594f', lower: '#0a0f0e', nose: '#00594f', stripe: '#cedc00', wing: '#00594f', flap: '#0a0f0e' },
};

// Zones use the model's own coordinates: +z is the nose, y is height.
const BODY_PAINT = `
  vec3 p = vModel; float ax = abs(p.x);
  vec3 carbon = vec3(0.012, 0.013, 0.016);
  float line = 0.31 + 0.07 * p.z;
  vec3 c = uUpper;
  if (p.z > 1.62 && p.y < 0.38 && (ax > 0.13 || p.y < 0.17)) {
    c = ax > 0.57 ? uWing : (p.y > 0.19 ? uFlap : carbon); // front wing
  } else if (p.z < -1.08 && p.y > 0.46) {
    c = p.y > 0.63 ? uFlap : uWing; // rear wing
  } else {
    bool suspension = ax > 0.25 && p.y < 0.52 && (abs(p.z - 1.34) < 0.34 || abs(p.z + 1.02) < 0.30);
    bool halo = p.y > 0.55 && p.z > 0.14 && p.z < 0.9 && ax < 0.24;
    if (p.y < 0.17 || suspension || halo) c = carbon;
    else if (p.z > 1.72) c = uNose;
    else if (p.y > 0.73) c = uNose; // airbox
    else if (ax > 0.14 && p.z > -1.0 && p.z < 0.85) {
      if (abs(p.y - line) < 0.028) c = uStripe;
      else if (p.y < line) c = uLower;
    } else if (ax < 0.03 && p.y > 0.52 && p.z < -0.05) c = uStripe; // engine cover spine
  }
  diffuseColor.rgb = c;
`;
// Black tyre, dark rim, one clean compound ring (uTrim) on the sidewall
const WHEEL_PAINT = `
  float r = length(vModel.yz);
  vec3 c = vec3(0.008);
  float a = atan(vModel.y, vModel.z);
  float ax = abs(vModel.x);
  if (r > 0.236) {
    c = vec3(0.022); // tread face
    if (abs(ax - 0.03) < 0.007 || abs(ax - 0.085) < 0.007) c = vec3(0.0); // grooves
  }
  if (r > 0.214 && r < 0.228 && ax > 0.06 && sin(a * 26.0) > 0.0 && cos(a * 2.0) > 0.55) c = vec3(0.55);
  if (r < 0.165) c = cos(a * 10.0) > 0.75 ? vec3(0.11, 0.115, 0.125) : vec3(0.025, 0.027, 0.032);
  if (r < 0.05) c = uPaint;
  if (r > 0.188 && r < 0.204 && abs(vModel.x) > 0.06) c = uTrim;
  diffuseColor.rgb = c;
`;

function paintMaterial(colors: Record<string, THREE.Color>, code: string, key: string) {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.3, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    const names = Object.keys(colors);
    names.forEach((name) => (shader.uniforms[name] = { value: colors[name] }));
    shader.vertexShader = 'varying vec3 vModel;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvModel = position;'
    );
    shader.fragmentShader = 'varying vec3 vModel;\n' + names.map((n) => `uniform vec3 ${n};\n`).join('') +
      shader.fragmentShader.replace('#include <map_fragment>', code);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

/** Swaps the code-built bodywork for the loaded model. The old car stays if loading fails. */
export function attachRealCar(rig: F1CarRig, team: TeamSpecs, lod: Lod, castShadow: boolean) {
  const livery = LIVERIES[team.id] ?? {
    upper: team.primaryColor, lower: team.secondaryColor, nose: team.accentColor,
    stripe: team.accentColor, wing: team.primaryColor, flap: team.secondaryColor,
  };
  let disposed = false;
  let compound = 'medium';
  const ringColor = new THREE.Color(COMPOUND_COLORS.medium);
  const materials: THREE.Material[] = [];
  const oldMeshes: THREE.Object3D[] = [];
  const newMeshes: THREE.Object3D[] = [];
  let classic = false;
  const showCorrectCar = () => {
    if (!newMeshes.length) return; // model not loaded yet
    oldMeshes.forEach((m) => (classic ? m.layers.set(0) : m.layers.disableAll()));
    newMeshes.forEach((m) => (classic ? m.layers.disableAll() : m.layers.set(0)));
  };
  // Cockpit and T-cam were designed around the original bodywork, so they show it
  rig.root.userData.setClassicView = (on: boolean) => {
    if (on === classic) return;
    classic = on;
    showCorrectCar();
  };

  const originalDispose = rig.dispose.bind(rig);
  rig.dispose = () => {
    disposed = true;
    materials.forEach((m) => m.dispose());
    originalDispose();
  };
  const originalCompound = rig.setTireCompound.bind(rig);
  rig.setTireCompound = (next) => {
    compound = next;
    ringColor.set(COMPOUND_COLORS[compound] ?? COMPOUND_COLORS.medium);
    originalCompound(next);
  };

  assets ??= load();
  assets.then(({ parts, centres }) => {
    if (disposed) return;

    // Stop drawing the old meshes. Layers are used because damage code toggles `visible`.
    const hide = (o: THREE.Object3D) => {
      if (o.userData.keep || o === rig.helmetGroup || o === rig.steeringWheelMesh) return;
      if (o instanceof THREE.Mesh) {
        const m = o.material as THREE.Material;
        const isEffect = m.blending === THREE.AdditiveBlending || (m.transparent && o.position.y < 0.05);
        if (!isEffect) oldMeshes.push(o);
      }
      o.children.forEach(hide);
    };
    hide(rig.root);

    const color = (hex: string) => new THREE.Color(hex);
    const body = paintMaterial({
      uUpper: color(livery.upper), uLower: color(livery.lower), uNose: color(livery.nose),
      uStripe: color(livery.stripe), uWing: color(livery.wing), uFlap: color(livery.flap),
    }, BODY_PAINT, 'car-body');
    const wheel = paintMaterial({ uPaint: color(livery.stripe), uTrim: ringColor }, WHEEL_PAINT, 'car-wheel');
    materials.push(body, wheel);

    // Fit the model to the existing wheel positions so physics and cameras still line up
    const front = rig.wheelFL.position;
    const rear = rig.wheelRL.position;
    // The model's nose points to +z but the game drives toward -z, so it is turned 180 degrees.
    // Its wheels at +z (parts 3, 4) are therefore the game's front wheels, with left and right swapped.
    const modelFrontZ = centres[3][2];
    const modelRearZ = centres[1][2];
    const scale = (rear.z - front.z) / (modelFrontZ - modelRearZ);
    const widthScale = Math.abs(front.x / centres[3][0]);
    const add = (geo: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D) => {
      const mesh = new THREE.Mesh(geo, material);
      mesh.castShadow = castShadow;
      parent.add(mesh);
      newMeshes.push(mesh);
      return mesh;
    };

    const bodyMesh = add(parts[lod][0], body, rig.chassisGroup);
    // Flatter than the length scale, with the floor just above the road
    const heightScale = scale * 0.87;
    bodyMesh.scale.set(widthScale, heightScale, scale);
    bodyMesh.position.set(0, 0.015 - FLOOR_HEIGHT * heightScale - rig.chassisGroup.position.y, front.z + modelFrontZ * scale);
    bodyMesh.rotation.y = Math.PI;

    const partFor = [4, 3, 2, 1]; // FL, FR, RL, RR
    [rig.spinFL, rig.spinFR, rig.spinRL, rig.spinRR].forEach((spin, i) => {
      // Tyre bottom stays on the ground: radius equals the wheel pivot height
      const part = partFor[i];
      const radius = (i < 2 ? front : rear).y;
      const mesh = add(parts[lod][part], wheel, spin);
      mesh.scale.setScalar(radius / centres[part][1]);
      mesh.rotation.y = Math.PI;
    });
    showCorrectCar();
  }).catch((err) => console.warn('Car model not loaded, using built-in car', err));
}
