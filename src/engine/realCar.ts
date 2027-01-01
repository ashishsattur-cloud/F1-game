// Car body from "Aston Martin F1 AMR23 2023" by Redgrund, CC BY 4.0 (modified). See public/models/CREDITS.txt
import * as THREE from 'three';
import type { F1CarRig } from './carModel';

interface Part { name: string; centre: number[]; verts: number; indices: number; pos: number; uv: number; idx: number; }
type Lod = 'high' | 'low';
interface Assets { parts: Record<Lod, THREE.BufferGeometry[]>; centres: number[][]; mask: THREE.Texture; }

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
  const mask = await new THREE.TextureLoader().loadAsync(base + 'mask.png');
  mask.flipY = false;
  mask.colorSpace = THREE.NoColorSpace;
  return {
    parts: { high: header.high.map(build), low: header.low.map(build) },
    centres: header.high.map((p) => p.centre),
    mask,
  };
}

/** One shared mask texture; each team only changes two colour uniforms. */
function paintMaterial(mask: THREE.Texture, paint: THREE.Color, trim: THREE.Color) {
  const material = new THREE.MeshStandardMaterial({ map: mask, roughness: 0.38, metalness: 0.25, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uPaint = { value: paint };
    shader.uniforms.uTrim = { value: trim };
    shader.fragmentShader = 'uniform vec3 uPaint;\nuniform vec3 uTrim;\n' + shader.fragmentShader.replace(
      '#include <map_fragment>',
      'vec3 m = texture2D(map, vMapUv).rgb;\ndiffuseColor.rgb = m.r * uPaint + m.g * uTrim + vec3(m.b * m.b);'
    );
  };
  material.customProgramCacheKey = () => 'team-paint';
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
  assets.then(({ parts, centres, mask }) => {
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

    const body = paintMaterial(mask, new THREE.Color(paintColor), trim);
    const wheel = paintMaterial(mask, new THREE.Color(paintColor), ringColor);
    materials.push(body, wheel);

    // Fit the model to the existing wheel positions so physics and cameras still line up
    const front = rig.wheelFL.position;
    const rear = rig.wheelRL.position;
    const [, fl, , rl] = centres;
    const scale = (rear.z - front.z) / (rl[2] - fl[2]);
    const widthScale = Math.abs(front.x / fl[0]);
    const add = (geo: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D) => {
      const mesh = new THREE.Mesh(geo, material);
      mesh.castShadow = castShadow;
      parent.add(mesh);
      return mesh;
    };

    const bodyMesh = add(parts[lod][0], body, rig.chassisGroup);
    bodyMesh.scale.set(widthScale, scale, scale);
    bodyMesh.position.set(0, front.y - fl[1] * scale, front.z - fl[2] * scale);

    [rig.spinFL, rig.spinFR, rig.spinRL, rig.spinRR].forEach((spin, i) => {
      // Tyre bottom stays on the ground: radius equals the wheel pivot height
      const radius = [front, front, rear, rear][i].y;
      add(parts[lod][i + 1], wheel, spin).scale.setScalar(radius / centres[i + 1][1]);
    });
  }).catch((err) => console.warn('Car model not loaded, using built-in car', err));
}
