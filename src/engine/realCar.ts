// Car body from "Aston Martin F1 AMR23 2023" by Redgrund, CC BY 4.0 (modified). See public/models/CREDITS.txt
import * as THREE from 'three';
import type { F1CarRig } from './carModel';

interface Part { name: string; centre: number[]; verts: number; indices: number; pos: number; uv: number; idx: number; }
type Lod = 'high' | 'low';
interface Assets { parts: Record<Lod, THREE.BufferGeometry[]>; centres: number[][]; }

const COMPOUND_COLORS: Record<string, string> = {
  soft: '#e10600', medium: '#ffd12e', hard: '#f0f0f0', inter: '#3bb44a', wet: '#0067ff',
};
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

// Zones use the model's own coordinates: +z is the nose, y is height. Lines stay sharp at any detail level.
const BODY_PAINT = `
  vec3 p = vModel; float ax = abs(p.x);
  vec3 carbon = vec3(0.012, 0.013, 0.016);
  vec3 c = uPaint;
  if (p.z > 1.62 && p.y < 0.38 && (ax > 0.13 || p.y < 0.17)) {
    // front wing: carbon main plane, coloured flaps and endplates
    c = ax > 0.57 ? uPaint : (p.y > 0.19 ? uTrim : carbon);
  } else if (p.z < -1.08 && p.y > 0.46) {
    c = p.y > 0.63 ? uTrim : uPaint; // rear wing
  } else {
    bool suspension = ax > 0.25 && p.y < 0.52 && (abs(p.z - 1.34) < 0.34 || abs(p.z + 1.02) < 0.30);
    bool halo = p.y > 0.55 && p.z > 0.14 && p.z < 0.9 && ax < 0.24;
    if (p.y < 0.17 || suspension || halo) c = carbon;
    else if (p.z > 1.9) c = uTrim; // nose tip
    else if (p.y > 0.73) c = uTrim; // airbox
    else if (ax > 0.16 && p.z > -0.95 && p.z < 0.75 && abs(p.y - 0.31 - 0.07 * p.z) < 0.018) c = uTrim; // side stripe
  }
  diffuseColor.rgb = c;
`;
// Black tyre, dark rim, one clean compound ring (uTrim) on the sidewall
const WHEEL_PAINT = `
  float r = length(vModel.yz);
  vec3 c = vec3(0.008);
  if (r < 0.165) c = vec3(0.035, 0.037, 0.042);
  if (r < 0.05) c = uPaint;
  if (r > 0.188 && r < 0.204 && abs(vModel.x) > 0.06) c = uTrim;
  diffuseColor.rgb = c;
`;

function paintMaterial(paint: THREE.Color, trim: THREE.Color, code: string, key: string) {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.38, metalness: 0.25, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPaint = { value: paint };
    shader.uniforms.uTrim = { value: trim };
    shader.vertexShader = 'varying vec3 vModel;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvModel = position;'
    );
    shader.fragmentShader = 'varying vec3 vModel;\nuniform vec3 uPaint;\nuniform vec3 uTrim;\n' +
      shader.fragmentShader.replace('#include <map_fragment>', code);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

/** Swaps the code-built bodywork for the loaded model. The old car stays if loading fails. */
export function attachRealCar(rig: F1CarRig, paintColor: string, trimColor: string, lod: Lod, castShadow: boolean) {
  let disposed = false;
  let compound = 'medium';
  const trim = new THREE.Color(trimColor);
  const ringColor = new THREE.Color(COMPOUND_COLORS.medium);
  const materials: THREE.Material[] = [];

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
        if (!isEffect) o.layers.disableAll();
      }
      o.children.forEach(hide);
    };
    hide(rig.root);

    const body = paintMaterial(new THREE.Color(paintColor), trim, BODY_PAINT, 'car-body');
    const wheel = paintMaterial(new THREE.Color(paintColor), ringColor, WHEEL_PAINT, 'car-wheel');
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
      return mesh;
    };

    const bodyMesh = add(parts[lod][0], body, rig.chassisGroup);
    bodyMesh.scale.set(widthScale, scale, scale);
    bodyMesh.position.set(0, front.y - centres[3][1] * scale, front.z + modelFrontZ * scale);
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
  }).catch((err) => console.warn('Car model not loaded, using built-in car', err));
}
