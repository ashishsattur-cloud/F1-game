import * as THREE from 'three';
import { attachRealCar } from './realCar';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  DamageState,
  TeamAdminBuildSpecs,
  TeamAdminSetup,
  TeamSpecs,
  TireCompound,
} from '../types/game';
import { TextureBundle } from './textures';
import { attachTireWearShader, type TireWearUniforms } from './shaders';

export type CarDetailLevel = 'low' | 'medium' | 'high';

/** Shared +20% bigger hero car scale (upgraded from 1.1 -> 1.32) keeping tires flush at y = 0 */
export const CAR_VISUAL_SCALE = 1.32;
export const CAR_FRONT_WHEEL_RADIUS = 0.33 * CAR_VISUAL_SCALE;
export const CAR_REAR_WHEEL_RADIUS = 0.35 * CAR_VISUAL_SCALE;

function compoundToTreadKey(compound: TireCompound): 'slick' | 'inter' | 'wet' {
  if (compound === 'inter') return 'inter';
  if (compound === 'wet') return 'wet';
  return 'slick';
}

export type DetachableAeroPartKey =
  | 'fwLeftEndplate'
  | 'fwLeftCascade'
  | 'fwLeftFlap'
  | 'fwLeftMain'
  | 'fwRightEndplate'
  | 'fwRightCascade'
  | 'fwRightFlap'
  | 'fwRightMain'
  | 'rwLeftEndplate'
  | 'rwRightEndplate'
  | 'rwDrsFlap'
  | 'rwMain';

export interface F1CarRig {
  root: THREE.Group;
  chassisGroup: THREE.Group;
  frontWingLeft: THREE.Group;
  frontWingRight: THREE.Group;
  rearWingGroup: THREE.Group;
  drsFlap: THREE.Mesh;
  detachableParts: Record<DetachableAeroPartKey, THREE.Object3D>;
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
  haloGroup: THREE.Group;
  tireSidewallMeshes: THREE.Mesh[];
  setTireCompound: (compound: TireCompound) => void;
  setTireWearVisuals?: (wear01: number, wetness01: number) => void;
  applyDamageVisuals: (damage: DamageState, timeSec: number) => void;
  setDrsOpen: (open: boolean, dt: number) => void;
  setBrakeGlow: (heat01: number) => void;
  setExhaustFlame: (intensity01: number) => void;
  setPitServiceState: (activeStop: boolean, progress01: number, dt: number) => void;
  setSteerAndSpin: (
    steerAngle: number,
    spinDelta: number,
    suspensionRoll: number,
    suspensionPitch: number,
    frontLockupFactor?: number,
    rearSpinDelta?: number
  ) => void;
  dispose: () => void;
}

interface LoftStation {
  z: number;
  cx?: number;
  cy: number;
  rx: number;
  ryTop: number;
  ryBot: number;
  /** Superellipse exponent: 2 = perfect ellipse, 2.6–3.4 = taut sculpted shoulder, <2 = pinched crest */
  expTop?: number;
  expBot?: number;
}

/**
 * Generates a smooth closed lofted fuselage/pod BufferGeometry with continuous vertex normals.
 * Ideal for organic F1 noses, monocoque tubs, coke-bottle sidepods, and teardrop engine covers.
 */
function buildLoftedHull(
  stations: LoftStation[],
  ringSegs = 24,
  closeFront = true,
  closeRear = true
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const nStations = stations.length;
  const cols = ringSegs + 1;

  for (let i = 0; i < nStations; i++) {
    const s = stations[i];
    const cx = s.cx ?? 0;
    const expTop = s.expTop ?? 2.2;
    const expBot = s.expBot ?? 2.4;
    const v = i / Math.max(1, nStations - 1);

    for (let j = 0; j <= ringSegs; j++) {
      const u = j / ringSegs;
      const theta = u * Math.PI * 2;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      const isTop = st >= 0;
      const exp = isTop ? expTop : expBot;
      const ry = isTop ? s.ryTop : s.ryBot;
      const sx = Math.sign(ct) * Math.pow(Math.abs(ct), 2 / exp) * s.rx;
      const sy = Math.sign(st) * Math.pow(Math.abs(st), 2 / exp) * ry;
      positions.push(cx + sx, s.cy + sy, s.z);
      uvs.push(u, v);
    }
  }

  for (let i = 0; i < nStations - 1; i++) {
    for (let j = 0; j < ringSegs; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + j + 1;
      const d = i * cols + j + 1;
      indices.push(a, d, b, b, d, c);
    }
  }

  if (closeFront && stations.length > 0) {
    const s0 = stations[0];
    const centerIdx = positions.length / 3;
    positions.push(s0.cx ?? 0, s0.cy, s0.z);
    uvs.push(0.5, 0);
    for (let j = 0; j < ringSegs; j++) {
      indices.push(centerIdx, j + 1, j);
    }
  }

  if (closeRear && stations.length > 0) {
    const sLast = stations[nStations - 1];
    const base = (nStations - 1) * cols;
    const centerIdx = positions.length / 3;
    positions.push(sLast.cx ?? 0, sLast.cy, sLast.z);
    uvs.push(0.5, 1);
    for (let j = 0; j < ringSegs; j++) {
      indices.push(centerIdx, base + j, base + j + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a curved airfoil-section wing extruded along X from -span/2 to +span/2.
 */
function buildAirfoilWing(
  span: number,
  chord: number,
  thickness: number,
  camber: number,
  sweepZ = 0,
  curveSegs = 12
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(chord * 0.35, camber + thickness, chord, thickness * 0.15);
  shape.quadraticCurveTo(chord * 0.98, -thickness * 0.25, chord * 0.9, -thickness * 0.15);
  shape.quadraticCurveTo(chord * 0.35, camber * 0.55 - thickness * 0.45, 0, 0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: span,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.006,
    bevelSegments: 2,
    curveSegments: curveSegs,
  });
  // Rotate so extrusion span runs along X (-span/2..+span/2), chord along +Z, thickness along +Y
  geo.translate(0, 0, -span / 2);
  geo.rotateY(-Math.PI / 2);
  if (Math.abs(sweepZ) > 0.001) {
    const pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const frac = Math.abs(px) / Math.max(0.01, span * 0.5);
      pos.setZ(i, pos.getZ(i) + sweepZ * frac * frac);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  }
  return geo;
}

/**
 * Generates a smooth rounded Pirelli F1 slick tire with curved sidewall shoulders via LatheGeometry.
 */
function buildRoundedTireGeometry(
  radius: number,
  width: number,
  radialSegs = 48,
  arcSteps = 8
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const shoulderR = Math.min(0.055, width * 0.14);
  const innerR = radius * 0.54;
  const pts: THREE.Vector2[] = [];

  // Inner bead (left) -> sidewall -> rounded shoulder -> slightly crowned tread -> right shoulder -> bead
  pts.push(new THREE.Vector2(innerR, -hw * 0.98));
  pts.push(new THREE.Vector2(radius - shoulderR * 1.15, -hw));
  for (let i = 0; i <= arcSteps; i++) {
    const a = (i / arcSteps) * (Math.PI * 0.5);
    const rr = radius - shoulderR + Math.sin(a) * shoulderR;
    const yy = -hw + shoulderR - Math.cos(a) * shoulderR;
    pts.push(new THREE.Vector2(rr, yy));
  }
  // Subtle crowned contact patch with smooth intermediate shoulder rings
  pts.push(new THREE.Vector2(radius + 0.0025, -hw * 0.34));
  pts.push(new THREE.Vector2(radius + 0.004, 0));
  pts.push(new THREE.Vector2(radius + 0.0025, hw * 0.34));
  for (let i = arcSteps; i >= 0; i--) {
    const a = (i / arcSteps) * (Math.PI * 0.5);
    const rr = radius - shoulderR + Math.sin(a) * shoulderR;
    const yy = hw - shoulderR + Math.cos(a) * shoulderR;
    pts.push(new THREE.Vector2(rr, yy));
  }
  pts.push(new THREE.Vector2(radius - shoulderR * 1.15, hw));
  pts.push(new THREE.Vector2(innerR, hw * 0.98));

  const geo = new THREE.LatheGeometry(pts, radialSegs);
  // Assign uniform width-mapped cylindrical UVs so tread grooves & rubber grain wrap seamlessly
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute;
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    const y = posAttr.getY(i);
    const vNorm = THREE.MathUtils.clamp((y + hw) / Math.max(0.001, width), 0, 1);
    uvAttr.setY(i, vNorm);
  }
  uvAttr.needsUpdate = true;
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

const AI_FLAT_MATERIAL = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.5,
  metalness: 0.2,
});

/** Merges static meshes that share a parent and material, to cut draw calls. */
function mergeStaticMeshes(rig: object, root: THREE.Object3D, owned: THREE.BufferGeometry[], flat?: THREE.Material) {
  // Anything the rig exposes (wings, wheels, lights, tyre walls) must stay separate
  const keep = new Set<unknown>();
  const visit = (v: unknown) => {
    if (!v || typeof v !== 'object' || keep.has(v)) return;
    keep.add(v);
    if (v instanceof THREE.Object3D) return;
    Object.values(v).forEach(visit);
  };
  visit(rig);

  const buckets = new Map<string, THREE.Mesh[]>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o instanceof THREE.InstancedMesh) return;
    if (keep.has(o) || o.children.length > 0 || !o.visible || !o.parent) return;
    if (Array.isArray(o.material)) return;
    const attrs = Object.keys(o.geometry.attributes).sort().join();
    // AI cars: plain-coloured parts can share one material, with the colour stored per vertex
    const m = o.material as THREE.MeshStandardMaterial;
    const bake = !!flat && m.isMeshStandardMaterial && !m.map && !m.normalMap && !m.transparent &&
      (m.emissive.getHex() === 0 || m.emissiveIntensity === 0);
    const key = [o.parent.id, bake ? 'flat' : m.id, o.castShadow, o.receiveShadow, o.renderOrder, bake ? '' : attrs].join('|');
    const list = buckets.get(key);
    if (list) list.push(o);
    else buckets.set(key, [o]);
  });

  buckets.forEach((meshes, key) => {
    if (meshes.length < 2) return;
    const parts = meshes.map((m) => {
      m.updateMatrix();
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(m.matrix);
      if (flat && key.split('|')[1] === 'flat') {
        Object.keys(g.attributes).forEach((name) => {
          if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
        });
        const { r, g: green, b } = (m.material as THREE.MeshStandardMaterial).color;
        const colors = new Float32Array(g.attributes.position.count * 3);
        for (let i = 0; i < colors.length; i += 3) colors.set([r, green, b], i);
        g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      }
      // Mirrored parts need their triangle winding flipped back
      if (m.matrix.determinant() < 0) {
        Object.values(g.attributes).forEach((a) => {
          const attr = a as THREE.BufferAttribute;
          for (let i = 0; i < attr.count; i += 3) {
            for (let k = 0; k < attr.itemSize; k++) {
              const tmp = attr.array[(i + 1) * attr.itemSize + k];
              attr.array[(i + 1) * attr.itemSize + k] = attr.array[(i + 2) * attr.itemSize + k];
              attr.array[(i + 2) * attr.itemSize + k] = tmp;
            }
          }
        });
      }
      return g;
    });
    const merged = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
    if (!merged) return;
    owned.push(merged);
    const first = meshes[0];
    const mesh = new THREE.Mesh(merged, flat && key.split('|')[1] === 'flat' ? flat : first.material);
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.renderOrder = first.renderOrder;
    first.parent!.add(mesh);
    meshes.forEach((m) => m.removeFromParent());
  });
}

export function buildF1CarModel(
  team: TeamSpecs,
  textures: TextureBundle,
  initialCompound: TireCompound = 'medium',
  driverNumber?: number,
  buildSpecs?: TeamAdminBuildSpecs,
  setup?: TeamAdminSetup,
  detailLevel: CarDetailLevel = 'high',
  isPlayerCar = true
): F1CarRig {
  const isHigh = detailLevel === 'high';
  const isLow = detailLevel === 'low';
  const usePhysicalPaint = isHigh && isPlayerCar;
  const hullSegs = isHigh ? 36 : isLow ? 16 : 26;
  const podSegs = isHigh ? 30 : isLow ? 14 : 22;
  const tireRadialSegs = isHigh ? 44 : isLow ? 20 : 32;
  const tireArcSteps = isHigh ? 7 : isLow ? 3 : 6;
  const tubeSegs = isHigh ? 36 : isLow ? 16 : 26;
  const curveSegs = isHigh ? 18 : isLow ? 8 : 14;
  const castShadows = !isLow;
  const root = new THREE.Group();
  const extraTextures: THREE.Texture[] = [];
  const frontRhMm = setup?.frontRideHeightMm ?? 26;
  const rearRhMm = setup?.rearRideHeightMm ?? 52;
  const baseChassisY = 0.28 + (frontRhMm - 26) * 0.0014;
  const baseRakePitch = THREE.MathUtils.clamp(((rearRhMm - frontRhMm) - 26) * 0.00055, -0.015, 0.015);
  const chassisGroup = new THREE.Group();
  chassisGroup.position.y = baseChassisY;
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

  const mergeNormalized = (geos: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    const normalized = geos.map((g) => {
      const nonIdx = g.index ? g.toNonIndexed() : g.clone();
      if (!nonIdx.getAttribute('normal')) nonIdx.computeVertexNormals();
      if (!nonIdx.getAttribute('uv')) {
        const count = nonIdx.getAttribute('position').count;
        nonIdx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      for (const attr of Object.keys(nonIdx.attributes)) {
        if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') {
          nonIdx.deleteAttribute(attr);
        }
      }
      return nonIdx;
    });
    const merged = mergeGeometries(normalized, false);
    normalized.forEach((n) => n.dispose());
    geos.forEach((g) => g.dispose());
    return trackGeo(merged);
  };

  const _bakeMat = new THREE.Matrix4();
  const _bakePos = new THREE.Vector3();
  const _bakeQuat = new THREE.Quaternion();
  const _bakeEuler = new THREE.Euler();
  const _bakeScale = new THREE.Vector3(1, 1, 1);

  const bakeInto = (
    bucket: THREE.BufferGeometry[],
    geo: THREE.BufferGeometry,
    px = 0,
    py = 0,
    pz = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1
  ) => {
    const cloned = geo.clone();
    _bakePos.set(px, py, pz);
    _bakeEuler.set(rx, ry, rz);
    _bakeQuat.setFromEuler(_bakeEuler);
    _bakeScale.set(sx, sy, sz);
    _bakeMat.compose(_bakePos, _bakeQuat, _bakeScale);
    cloned.applyMatrix4(_bakeMat);
    bucket.push(cloned);
  };

  const primaryGeos: THREE.BufferGeometry[] = [];
  const secondaryGeos: THREE.BufferGeometry[] = [];
  const accentGeos: THREE.BufferGeometry[] = [];
  const carbonGeos: THREE.BufferGeometry[] = [];
  const matteCarbonGeos: THREE.BufferGeometry[] = [];
  const metalGeos: THREE.BufferGeometry[] = [];
  const visorGeos: THREE.BufferGeometry[] = [];
  const suspArmGeos: THREE.BufferGeometry[] = [];

  // Velvety satin F1 broadcast finish (clearcoat reserved for player High; matched satin sheen on rivals)
  const paintPrimary: THREE.MeshStandardMaterial = trackMat(
    usePhysicalPaint
      ? new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(team.primaryColor),
          metalness: 0.24,
          roughness: 0.36,
          clearcoat: 0.24,
          clearcoatRoughness: 0.36,
          envMapIntensity: 0.38,
        })
      : new THREE.MeshStandardMaterial({
          color: new THREE.Color(team.primaryColor),
          metalness: isLow ? 0.16 : 0.24,
          roughness: isLow ? 0.48 : 0.38,
          envMapIntensity: isLow ? 0.24 : 0.36,
        })
  );

  const paintSecondary: THREE.MeshStandardMaterial = trackMat(
    usePhysicalPaint
      ? new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(team.secondaryColor),
          metalness: 0.22,
          roughness: 0.40,
          clearcoat: 0.20,
          clearcoatRoughness: 0.38,
          envMapIntensity: 0.34,
        })
      : new THREE.MeshStandardMaterial({
          color: new THREE.Color(team.secondaryColor),
          metalness: isLow ? 0.14 : 0.22,
          roughness: isLow ? 0.50 : 0.42,
          envMapIntensity: isLow ? 0.22 : 0.32,
        })
  );

  const paintAccent: THREE.MeshStandardMaterial = trackMat(
    usePhysicalPaint
      ? new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(team.accentColor),
          metalness: 0.18,
          roughness: 0.44,
          clearcoat: 0.16,
          clearcoatRoughness: 0.42,
          envMapIntensity: 0.30,
        })
      : new THREE.MeshStandardMaterial({
          color: new THREE.Color(team.accentColor),
          metalness: isLow ? 0.12 : 0.18,
          roughness: isLow ? 0.52 : 0.46,
          envMapIntensity: isLow ? 0.20 : 0.28,
        })
  );

  const carbonMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: isLow ? undefined : textures.carbon,
      normalMap: isHigh ? textures.carbonNormal : undefined,
      normalScale: isHigh ? new THREE.Vector2(0.68, 0.68) : undefined,
      color: 0x565e6b,
      metalness: 0.22,
      roughness: 0.50,
      envMapIntensity: isLow ? 0.22 : 0.42,
    })
  );

  const matteCarbonMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: isLow ? undefined : textures.carbon,
      normalMap: isHigh ? textures.carbonNormal : undefined,
      normalScale: isHigh ? new THREE.Vector2(0.36, 0.36) : undefined,
      color: 0x343a45,
      metalness: 0.12,
      roughness: 0.78,
    })
  );

  const metalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8dee9,
      metalness: isLow ? 0.6 : 0.92,
      roughness: isLow ? 0.35 : 0.2,
    })
  );

  const titaniumExhaustMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      emissive: new THREE.Color(0xf97316),
      emissiveIntensity: 0.28,
      metalness: isLow ? 0.5 : 0.94,
      roughness: 0.22,
    })
  );

  const mirrorFaceMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xaab4c2,
      metalness: isLow ? 0.4 : 0.65,
      roughness: isLow ? 0.34 : 0.24,
      envMapIntensity: isHigh ? 0.52 : 0.38,
    })
  );

  const initialTreadKey = compoundToTreadKey(initialCompound);
  const rubberMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: isLow ? 0x2c3038 : 0xffffff,
      map: isLow ? undefined : textures.tireTreads[initialTreadKey],
      normalMap: isLow ? undefined : textures.tireTreadNormals[initialTreadKey],
      normalScale: isLow ? undefined : new THREE.Vector2(isHigh ? 0.85 : 0.6, isHigh ? 0.85 : 0.6),
      metalness: 0.06,
      roughness: isLow ? 0.86 : 0.64,
    })
  );
  const tireWearUniforms: TireWearUniforms | null = isHigh
    ? attachTireWearShader(rubberMat)
    : null;
  let lastWearSent = -1;
  let lastWetSent = -1;

  const visorMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x09111f,
      metalness: 0.65,
      roughness: 0.2,
      clearcoat: 0.45,
      clearcoatRoughness: 0.2,
      envMapIntensity: 0.42,
    })
  );

  const rainLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff1e00,
      emissive: new THREE.Color(0xff1100),
      emissiveIntensity: 0.35,
      roughness: 0.26,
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
      roughness: 0.24,
    })
  );

  const aeroCoverMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.aeroWheelCover,
      color: 0xffffff,
      metalness: 0.42,
      roughness: 0.42,
    })
  );

  // Contact Shadow Plane + 4 Wide Tire Contact Patch Shadows (rich charcoal-slate, firmly grounded)
  const shadowPlane = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(2.85, 5.95)),
    trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.contactShadow,
        color: 0x0d1016,
        transparent: true,
        depthWrite: false,
        opacity: 0.92,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    )
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.014;
  root.add(shadowPlane);

  const tirePatchGeo = trackGeo(new THREE.PlaneGeometry(0.64, 0.96));
  tirePatchGeo.rotateX(-Math.PI / 2);
  const tirePatchMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      color: 0x0d1016,
      transparent: true,
      depthWrite: false,
      opacity: 0.82,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
  );
  [
    [-0.92, -1.68, 1.04, 0.92],
    [0.92, -1.68, 1.04, 0.92],
    [-0.94, 1.56, 1.26, 1.0],
    [0.94, 1.56, 1.26, 1.0],
  ].forEach(([px, pz, sx, sz]) => {
    const patch = new THREE.Mesh(tirePatchGeo, tirePatchMat);
    patch.position.set(px, 0.016, pz);
    patch.scale.set(sx, 1, sz);
    root.add(patch);
  });

  // Car orientation: Forward = -Z, Rear = +Z, Left = -X, Right = +X
  // 1. Sculpted Venturi Ground-Effect Floor (smooth curved outline)
  const floorGroup = new THREE.Group();
  const floorShape = new THREE.Shape();
  floorShape.moveTo(-0.32, -0.94);
  floorShape.quadraticCurveTo(0, -1.0, 0.32, -0.94);
  floorShape.quadraticCurveTo(0.76, -0.78, 0.84, -0.45);
  floorShape.quadraticCurveTo(0.91, 0.1, 0.84, 0.75);
  floorShape.quadraticCurveTo(0.76, 1.38, 0.62, 1.88);
  floorShape.quadraticCurveTo(0.56, 2.02, 0.42, 2.0);
  floorShape.lineTo(-0.42, 2.0);
  floorShape.quadraticCurveTo(-0.56, 2.02, -0.62, 1.88);
  floorShape.quadraticCurveTo(-0.76, 1.38, -0.84, 0.75);
  floorShape.quadraticCurveTo(-0.91, 0.1, -0.84, -0.45);
  floorShape.quadraticCurveTo(-0.76, -0.78, -0.32, -0.94);
  floorShape.closePath();

  const floorDeckGeo = new THREE.ExtrudeGeometry(floorShape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.016,
    bevelSegments: isHigh ? 4 : isLow ? 1 : 3,
    curveSegments: curveSegs,
  });
  floorDeckGeo.rotateX(Math.PI / 2);
  bakeInto(matteCarbonGeos, floorDeckGeo, 0, 0.1, 0);
  floorDeckGeo.dispose();

  const floorEdgeScale =
    buildSpecs?.floorSpec === 'extreme_seal'
      ? 1.07
      : buildSpecs?.floorSpec === 'high_clearance'
        ? 0.92
        : 1.0;

  // Curved floor edge blades, multi-strake Venturi tunnel fences & hard-surface bargeboards
  const edgeBladeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, -0.65),
    new THREE.Vector3(0.03, 0.01, 0.12),
    new THREE.Vector3(-0.01, 0.015, 0.95),
  ]);
  const edgeBladeGeo = new THREE.TubeGeometry(edgeBladeCurve, 20, 0.02 * floorEdgeScale, 8, false);
  const bargeGeo = new THREE.BoxGeometry(0.018, 0.17 * floorEdgeScale, 0.62);
  const fenceGeo = new THREE.BoxGeometry(0.014, 0.12 * floorEdgeScale, 0.42);
  const scrollWingGeo = new THREE.BoxGeometry(0.075, 0.014, 0.46);
  [-1, 1].forEach((side) => {
    bakeInto(accentGeos, edgeBladeGeo, side * (0.84 + 0.02 * floorEdgeScale), 0.11, 0.05);
    // Outer floor-edge scroll winglet + titanium rub strip
    bakeInto(carbonGeos, scrollWingGeo, side * (0.82 + 0.02 * floorEdgeScale), 0.128, -0.18, 0.04, side * -0.06, side * 0.12);
    bakeInto(metalGeos, scrollWingGeo, side * (0.855 + 0.02 * floorEdgeScale), 0.095, 0.36, 0, 0, 0, 0.32, 0.7, 1.85);
    // Triple-strake Venturi floor inlet fences
    bakeInto(carbonGeos, bargeGeo, side * 0.62, 0.15, -0.72, 0, side * -0.18, 0);
    bakeInto(matteCarbonGeos, fenceGeo, side * 0.48, 0.135, -0.76, 0, side * -0.12, 0);
    bakeInto(matteCarbonGeos, fenceGeo, side * 0.35, 0.128, -0.79, 0, side * -0.07, 0);
  });
  edgeBladeGeo.dispose();
  bargeGeo.dispose();
  fenceGeo.dispose();
  scrollWingGeo.dispose();

  // Pronounced stacked rear diffuser strakes + flared outer walls + curved airfoil beam wing
  const finGeo = new THREE.BoxGeometry(0.024, 0.19, 0.52);
  for (let i = -2; i <= 2; i++) {
    bakeInto(carbonGeos, finGeo, i * 0.225, 0.16, 1.98, -0.28, 0, 0);
  }
  const diffOuterGeo = new THREE.BoxGeometry(0.028, 0.22, 0.54);
  [-0.58, 0.58].forEach((dx) => {
    bakeInto(carbonGeos, diffOuterGeo, dx, 0.175, 1.98, -0.24, Math.sign(dx) * 0.14, 0);
  });
  const diffRoofGeo = new THREE.BoxGeometry(1.16, 0.026, 0.34);
  bakeInto(matteCarbonGeos, diffRoofGeo, 0, 0.255, 2.02, -0.22, 0, 0);
  finGeo.dispose();
  diffOuterGeo.dispose();
  diffRoofGeo.dispose();
  const beamGeo = buildAirfoilWing(1.02, 0.24, 0.026, 0.024, 0.02, 10);
  bakeInto(carbonGeos, beamGeo, 0, 0.345, 1.95, 0.24, 0, 0);
  beamGeo.dispose();
  chassisBodyAnchor.add(floorGroup);

  // 2. Split Lofted Monocoque Tub (Open Recessed Cockpit between z = -0.58 and z = 0.16!)
  const frontHullGeo = buildLoftedHull(
    [
      { z: -2.62, cy: 0.225, rx: 0.052, ryTop: 0.036, ryBot: 0.022, expTop: 2.0, expBot: 2.2 },
      { z: -2.42, cy: 0.258, rx: 0.105, ryTop: 0.068, ryBot: 0.042, expTop: 2.1, expBot: 2.4 },
      { z: -2.02, cy: 0.315, rx: 0.165, ryTop: 0.095, ryBot: 0.068, expTop: 2.3, expBot: 2.6 },
      { z: -1.55, cy: 0.365, rx: 0.225, ryTop: 0.12, ryBot: 0.11, expTop: 2.5, expBot: 2.8 },
      { z: -1.08, cy: 0.39, rx: 0.29, ryTop: 0.142, ryBot: 0.16, expTop: 2.6, expBot: 2.9 },
      { z: -0.58, cy: 0.355, rx: 0.335, ryTop: 0.155, ryBot: 0.19, expTop: 2.7, expBot: 2.9 },
    ],
    hullSegs,
    true,
    true
  );
  bakeInto(primaryGeos, frontHullGeo);
  frontHullGeo.dispose();

  const rearHullGeo = buildLoftedHull(
    [
      { z: 0.16, cy: 0.37, rx: 0.33, ryTop: 0.175, ryBot: 0.2, expTop: 2.7, expBot: 2.8 },
      { z: 0.55, cy: 0.372, rx: 0.29, ryTop: 0.178, ryBot: 0.19, expTop: 2.6, expBot: 2.8 },
      { z: 0.92, cy: 0.362, rx: 0.24, ryTop: 0.162, ryBot: 0.178, expTop: 2.5, expBot: 2.7 },
      { z: 1.42, cy: 0.345, rx: 0.165, ryTop: 0.125, ryBot: 0.135, expTop: 2.3, expBot: 2.4 },
      { z: 1.88, cy: 0.34, rx: 0.095, ryTop: 0.088, ryBot: 0.088, expTop: 2.1, expBot: 2.1 },
    ],
    hullSegs,
    true,
    true
  );
  bakeInto(primaryGeos, rearHullGeo);
  rearHullGeo.dispose();

  // Recessed dark matte-carbon cockpit tub floor, side bolsters & front dashboard bulkhead
  const tubFloorGeo = new THREE.BoxGeometry(0.58, 0.12, 0.82);
  bakeInto(matteCarbonGeos, tubFloorGeo, 0, 0.21, -0.2);
  tubFloorGeo.dispose();

  const tubSideWallGeo = new THREE.BoxGeometry(0.068, 0.29, 0.8);
  [-1, 1].forEach((side) => {
    bakeInto(primaryGeos, tubSideWallGeo, side * 0.315, 0.39, -0.21, 0, 0, side * 0.09);
    bakeInto(matteCarbonGeos, tubSideWallGeo, side * 0.258, 0.375, -0.2, 0, 0, side * 0.06, 0.65, 0.94, 0.98);
  });
  tubSideWallGeo.dispose();

  const dashBulkheadGeo = new THREE.BoxGeometry(0.52, 0.28, 0.08);
  bakeInto(matteCarbonGeos, dashBulkheadGeo, 0, 0.37, -0.58, 0.18, 0, 0);
  dashBulkheadGeo.dispose();

  const seatBackGeo = new THREE.BoxGeometry(0.46, 0.26, 0.07);
  bakeInto(matteCarbonGeos, seatBackGeo, 0, 0.38, 0.13, -0.24, 0, 0);
  seatBackGeo.dispose();

  // Smooth sculpted cockpit collar rim & rounded headrest bolster
  const coamingCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.27, 0.54, 0.16),
    new THREE.Vector3(-0.295, 0.545, -0.18),
    new THREE.Vector3(-0.23, 0.535, -0.49),
    new THREE.Vector3(0, 0.528, -0.57),
    new THREE.Vector3(0.23, 0.535, -0.49),
    new THREE.Vector3(0.295, 0.545, -0.18),
    new THREE.Vector3(0.27, 0.54, 0.16),
  ]);
  const coamingGeo = new THREE.TubeGeometry(coamingCurve, tubeSegs, 0.036, isHigh ? 14 : 10, false);
  bakeInto(matteCarbonGeos, coamingGeo);
  coamingGeo.dispose();

  const headrestGeo = new THREE.CapsuleGeometry(0.11, 0.14, 8, 16);
  headrestGeo.rotateZ(Math.PI / 2);
  bakeInto(secondaryGeos, headrestGeo, 0, 0.545, 0.12, 0, 0, 0, 1.1, 0.65, 1.1);
  headrestGeo.dispose();

  // Smooth nose-top accent strip hugging the curved nose slope
  const noseStripeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.268, -2.56),
    new THREE.Vector3(0, 0.34, -2.26),
    new THREE.Vector3(0, 0.422, -1.85),
    new THREE.Vector3(0, 0.492, -1.42),
    new THREE.Vector3(0, 0.538, -1.06),
  ]);
  const noseStripeGeo = new THREE.TubeGeometry(noseStripeCurve, 20, 0.032, 10, false);
  bakeInto(accentGeos, noseStripeGeo, 0, 0, 0, 0, 0, 0, 1.65, 0.38, 1);
  noseStripeGeo.dispose();

  // Pitot Sensor Array + crisp vertical center aerial matching onboard sightline
  const pitotBaseGeo = new THREE.CylinderGeometry(0.011, 0.016, 0.08, 10);
  bakeInto(carbonGeos, pitotBaseGeo, 0, 0.47, -1.55, 0.2, 0, 0);
  pitotBaseGeo.dispose();
  const pitotNeedleGeo = new THREE.CylinderGeometry(0.004, 0.006, 0.14, 10);
  bakeInto(metalGeos, pitotNeedleGeo, 0, 0.505, -1.62, Math.PI / 2, 0, 0);
  pitotNeedleGeo.dispose();
  const noseAerialGeo = new THREE.CylinderGeometry(0.003, 0.006, 0.22, 8);
  bakeInto(carbonGeos, noseAerialGeo, 0, 0.625, -1.28, -0.06, 0, 0);
  noseAerialGeo.dispose();

  // 3. Smooth Lofted Coke-Bottle Sidepods (Deep Undercut + Rounded Overbite Intakes)
  const sidepodWidthScale =
    buildSpecs?.sidepodSpec === 'slim_zero'
      ? 0.85
      : buildSpecs?.sidepodSpec === 'high_cooling'
        ? 1.14
        : 1.0;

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
    new THREE.MeshStandardMaterial({
      map: sponsorTex,
      roughness: 0.34,
      metalness: 0.16,
      envMapIntensity: 0.38,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );

  const louverGeo = new THREE.CapsuleGeometry(0.008, 0.14 * sidepodWidthScale, 4, 8);
  louverGeo.rotateZ(Math.PI / 2);

  [-1, 1].forEach((side) => {
    const podStations: LoftStation[] = [
      {
        z: -0.64,
        cx: side * (0.43 * sidepodWidthScale + 0.08),
        cy: 0.37,
        rx: 0.21 * sidepodWidthScale,
        ryTop: 0.125,
        ryBot: 0.095,
        expTop: 2.8,
        expBot: 2.4,
      },
      {
        z: -0.35,
        cx: side * (0.47 * sidepodWidthScale + 0.08),
        cy: 0.365,
        rx: 0.245 * sidepodWidthScale,
        ryTop: 0.145,
        ryBot: 0.165,
        expTop: 2.7,
        expBot: 2.6,
      },
      {
        z: 0.12,
        cx: side * (0.46 * sidepodWidthScale + 0.08),
        cy: 0.335,
        rx: 0.245 * sidepodWidthScale,
        ryTop: 0.145,
        ryBot: 0.195,
        expTop: 2.6,
        expBot: 2.5,
      },
      {
        z: 0.68,
        cx: side * (0.37 * sidepodWidthScale + 0.07),
        cy: 0.285,
        rx: 0.205 * sidepodWidthScale,
        ryTop: 0.12,
        ryBot: 0.16,
        expTop: 2.4,
        expBot: 2.4,
      },
      {
        z: 1.18,
        cx: side * (0.24 * sidepodWidthScale + 0.05),
        cy: 0.245,
        rx: 0.135 * sidepodWidthScale,
        ryTop: 0.09,
        ryBot: 0.115,
        expTop: 2.2,
        expBot: 2.2,
      },
      {
        z: 1.56,
        cx: side * 0.16,
        cy: 0.225,
        rx: 0.075 * sidepodWidthScale,
        ryTop: 0.055,
        ryBot: 0.068,
        expTop: 2.0,
        expBot: 2.0,
      },
    ];
    if (isPlayerCar) {
      // Modern shape: tall wide inlet, deep undercut, then a long ramp down to the floor
      const shape = [
        // cy, ryTop, ryBot, rx scale
        [0.43, 0.125, 0.07, 1.12],
        [0.425, 0.15, 0.1, 1.15],
        [0.37, 0.155, 0.16, 1.05],
        [0.27, 0.11, 0.13, 0.95],
        [0.215, 0.075, 0.095, 0.9],
        [0.2, 0.045, 0.06, 0.9],
      ];
      podStations.forEach((st, i) => {
        const [cy, ryTop, ryBot, width] = shape[i];
        Object.assign(st, { cy, ryTop, ryBot, rx: st.rx * width, expTop: 3.2 });
      });

      // Bare carbon panel filling the undercut, so the paint sits above a dark lower body
      const underGeo = buildLoftedHull(
        [-0.5, -0.1, 0.4, 0.9, 1.3].map((z, i) => ({
          z,
          cx: side * [0.46, 0.46, 0.4, 0.3, 0.19][i] * sidepodWidthScale,
          cy: 0.17,
          rx: [0.14, 0.17, 0.15, 0.11, 0.07][i] * sidepodWidthScale,
          ryTop: 0.1,
          ryBot: 0.07,
          expTop: 3,
          expBot: 3,
        })),
        podSegs,
        true,
        true
      );
      bakeInto(matteCarbonGeos, underGeo);
      underGeo.dispose();
    }

    const podGeo = buildLoftedHull(podStations, podSegs, true, true);
    bakeInto(primaryGeos, podGeo);
    podGeo.dispose();

    // Recessed rounded dark intake cavity + sculpted overbite lip
    const intakeGeo = new THREE.CapsuleGeometry(0.068, 0.22 * sidepodWidthScale, 8, 14);
    intakeGeo.rotateZ(Math.PI / 2);
    bakeInto(
      matteCarbonGeos,
      intakeGeo,
      side * (0.43 * sidepodWidthScale + 0.08),
      0.355,
      -0.645,
      0,
      side * -0.09,
      0
    );
    intakeGeo.dispose();

    const lipGeo = new THREE.CapsuleGeometry(0.022, 0.31 * sidepodWidthScale, 6, 12);
    lipGeo.rotateZ(Math.PI / 2);
    bakeInto(
      secondaryGeos,
      lipGeo,
      side * (0.43 * sidepodWidthScale + 0.08),
      0.455,
      -0.67,
      0,
      side * -0.09,
      0,
      1,
      0.65,
      1.6
    );
    lipGeo.dispose();

    // Sponsor livery decal along smooth sidepod flank
    const podDecal = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.18, 0.2)), sponsorMat);
    podDecal.position.set(side * (0.715 * sidepodWidthScale + 0.08), 0.34, 0.24);
    podDecal.rotation.y = (side > 0 ? Math.PI / 2 : -Math.PI / 2) + side * -0.095;
    chassisBodyAnchor.add(podDecal);

    // Recessed cooling louver pod frame + crisp chamfered gill slats along sidepod shoulder
    const louverCount =
      buildSpecs?.sidepodSpec === 'high_cooling'
        ? 8
        : buildSpecs?.sidepodSpec === 'slim_zero'
          ? 4
          : 6;
    const louverFrameGeo = new THREE.BoxGeometry(0.18 * sidepodWidthScale, 0.018, louverCount * 0.12 + 0.08);
    bakeInto(
      carbonGeos,
      louverFrameGeo,
      side * (0.37 * sidepodWidthScale + 0.08),
      0.478 - louverCount * 0.008,
      -0.16 + (louverCount - 1) * 0.06,
      0.14,
      side * 0.22,
      0
    );
    louverFrameGeo.dispose();
    // Sidepod intake vertical vane splitter
    const vaneGeo = new THREE.BoxGeometry(0.014, 0.115, 0.14);
    bakeInto(
      carbonGeos,
      vaneGeo,
      side * (0.43 * sidepodWidthScale + 0.08),
      0.365,
      -0.665,
      0,
      side * -0.09,
      0
    );
    vaneGeo.dispose();

    for (let l = 0; l < louverCount; l++) {
      bakeInto(
        matteCarbonGeos,
        louverGeo,
        side * (0.37 * sidepodWidthScale + 0.08),
        0.486 - l * 0.017,
        -0.16 + l * 0.12,
        0.14,
        side * 0.22,
        0
      );
    }
  });
  louverGeo.dispose();

  // 4. Smooth Lofted Engine Cover Canopy, Airbox Roll Hoop, T-Cam & Curved Shark Fin
  const coverHeight = isPlayerCar ? 1.18 : 1;
  const coverGeo = buildLoftedHull(
    [
      { z: 0.06, cy: 0.65, rx: 0.17, ryTop: 0.21, ryBot: 0.14, expTop: 2.0, expBot: 2.4 },
      { z: 0.32, cy: 0.64, rx: 0.185, ryTop: 0.21, ryBot: 0.18, expTop: 2.1, expBot: 2.6 },
      { z: 0.72, cy: 0.56, rx: 0.165, ryTop: 0.185, ryBot: 0.19, expTop: 2.0, expBot: 2.5 },
      { z: 1.18, cy: 0.45, rx: 0.125, ryTop: 0.145, ryBot: 0.15, expTop: 1.9, expBot: 2.3 },
      { z: 1.62, cy: 0.365, rx: 0.082, ryTop: 0.095, ryBot: 0.095, expTop: 2.0, expBot: 2.1 },
      { z: 1.94, cy: 0.34, rx: 0.055, ryTop: 0.06, ryBot: 0.06, expTop: 2.0, expBot: 2.0 },
    ],
    podSegs,
    true,
    true
  );
  bakeInto(isPlayerCar ? primaryGeos : secondaryGeos, coverGeo, 0, isPlayerCar ? -0.08 : 0, 0, 0, 0, 0, 1, coverHeight, 1);
  coverGeo.dispose();

  // Rounded Airbox Intake Cavity
  const airboxGeo = new THREE.CylinderGeometry(0.115, 0.105, 0.08, 18);
  airboxGeo.rotateX(Math.PI / 2);
  bakeInto(matteCarbonGeos, airboxGeo, 0, 0.77, 0.065, 0, 0, 0, 1.05, 0.85, 1);
  airboxGeo.dispose();

  // Smooth Curved Shark Fin
  const sharkFinShape = new THREE.Shape();
  sharkFinShape.moveTo(0, 0.72);
  sharkFinShape.quadraticCurveTo(-0.18, 0.89, -0.34, 0.88);
  sharkFinShape.quadraticCurveTo(-0.88, 0.83, -1.24, 0.69);
  sharkFinShape.quadraticCurveTo(-1.38, 0.6, -1.32, 0.5);
  sharkFinShape.lineTo(-0.08, 0.54);
  sharkFinShape.closePath();
  const sharkFinGeo = new THREE.ExtrudeGeometry(sharkFinShape, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: isHigh ? 3 : 2,
    curveSegments: curveSegs,
  });
  sharkFinGeo.rotateY(Math.PI / 2);
  bakeInto(primaryGeos, sharkFinGeo, -0.009, 0.02, 0.34);
  sharkFinGeo.dispose();

  // Sculpted Rounded T-Cam Pod + Dual Broadcast Lenses
  const tCamGeo = new THREE.CapsuleGeometry(0.025, 0.25, 8, 14);
  tCamGeo.rotateZ(Math.PI / 2);
  bakeInto(carbonGeos, tCamGeo, 0, 0.94, 0.3, 0, 0, 0, 1, 0.85, 1.7);
  tCamGeo.dispose();
  const lensGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.032, 12);
  [-0.125, 0.125].forEach((lx) => {
    bakeInto(visorGeos, lensGeo, lx, 0.94, 0.245, Math.PI / 2, 0, 0);
  });
  lensGeo.dispose();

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
  noseDecal.position.set(0, 0.485, -1.58);
  noseDecal.rotation.x = -Math.PI / 2 + 0.14;
  chassisBodyAnchor.add(noseDecal);

  [-1, 1].forEach((side) => {
    const finDecal = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.3, 0.26)), decalMat);
    finDecal.position.set(side * 0.019, 0.76, 1.06);
    finDecal.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    chassisBodyAnchor.add(finDecal);
  });

  // Pre-attached transparent collision scuff/scrape overlays (opacity driven by damage)
  const makeScuffMat = () =>
    trackMat(
      new THREE.MeshBasicMaterial({
        map: textures.scuffDecal,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      })
    );
  const noseScuffMat = makeScuffMat();
  const noseScuffMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.46, 1.18)), noseScuffMat);
  noseScuffMesh.position.set(0, 0.47, -1.72);
  noseScuffMesh.rotation.x = -Math.PI / 2 + 0.14;
  noseScuffMesh.visible = false;
  chassisBodyAnchor.add(noseScuffMesh);

  const sideLeftScuffMat = makeScuffMat();
  const sideRightScuffMat = makeScuffMat();
  const sideLeftScuffMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.58, 0.34)), sideLeftScuffMat);
  sideLeftScuffMesh.position.set(-(0.72 * sidepodWidthScale + 0.088), 0.35, 0.22);
  sideLeftScuffMesh.rotation.y = -Math.PI / 2 + 0.095;
  sideLeftScuffMesh.visible = false;
  chassisBodyAnchor.add(sideLeftScuffMesh);

  const sideRightScuffMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.58, 0.34)), sideRightScuffMat);
  sideRightScuffMesh.position.set(0.72 * sidepodWidthScale + 0.088, 0.35, 0.22);
  sideRightScuffMesh.rotation.y = Math.PI / 2 - 0.095;
  sideRightScuffMesh.visible = false;
  chassisBodyAnchor.add(sideRightScuffMesh);

  const engineScuffMat = makeScuffMat();
  const engineScuffMeshes: THREE.Mesh[] = [];
  [-1, 1].forEach((side) => {
    const engScuff = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.22, 0.46)), engineScuffMat);
    engScuff.position.set(side * 0.18, 0.52, 0.85);
    engScuff.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    engScuff.visible = false;
    chassisBodyAnchor.add(engScuff);
    engineScuffMeshes.push(engScuff);
  });

  // Jagged exposed raw-carbon mounting stubs shown after full front/rear wing detachment
  const rawStubMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1b1d22,
      roughness: 0.92,
      metalness: 0.18,
    })
  );
  const shardGeo = trackGeo(new THREE.ConeGeometry(0.055, 0.24, 5));
  const fwLeftStub = new THREE.Group();
  fwLeftStub.position.set(-0.22, 0.15, -2.05);
  [-0.08, 0, 0.07].forEach((dx, i) => {
    const sh = new THREE.Mesh(shardGeo, rawStubMat);
    sh.position.set(dx, (i - 1) * 0.025, 0);
    sh.rotation.set(0.3 + i * 0.2, 0.4, Math.PI * 0.52 + (i - 1) * 0.25);
    fwLeftStub.add(sh);
  });
  fwLeftStub.visible = false;
  chassisBodyAnchor.add(fwLeftStub);

  const fwRightStub = new THREE.Group();
  fwRightStub.position.set(0.22, 0.15, -2.05);
  [-0.07, 0, 0.08].forEach((dx, i) => {
    const sh = new THREE.Mesh(shardGeo, rawStubMat);
    sh.position.set(dx, (i - 1) * 0.025, 0);
    sh.rotation.set(-0.25 + i * 0.2, -0.4, -Math.PI * 0.52 + (i - 1) * 0.25);
    fwRightStub.add(sh);
  });
  fwRightStub.visible = false;
  chassisBodyAnchor.add(fwRightStub);

  const rwStubGroup = new THREE.Group();
  rwStubGroup.position.set(0, 0.54, 1.94);
  [-0.05, 0.04].forEach((dx, i) => {
    const sh = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.05, 0.28, 5)), rawStubMat);
    sh.position.set(dx, 0.04 * i, 0.02);
    sh.rotation.set(-0.4 + i * 0.35, 0, (i === 0 ? 1 : -1) * 0.38);
    rwStubGroup.add(sh);
  });
  rwStubGroup.visible = false;
  chassisBodyAnchor.add(rwStubGroup);

  // 5. Bolder Sculpted Diagonal-Weave Carbon Halo Hoop (crisp hero framing in onboard T-cam)
  const haloGroup = new THREE.Group();
  const haloCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.305, 0.568, 0.05),
    new THREE.Vector3(-0.285, 0.735, -0.25),
    new THREE.Vector3(0, 0.752, -0.56),
    new THREE.Vector3(0.285, 0.735, -0.25),
    new THREE.Vector3(0.305, 0.568, 0.05),
  ]);
  const haloGeo = trackGeo(new THREE.TubeGeometry(haloCurve, tubeSegs, 0.036, isHigh ? 18 : 12, false));
  haloGroup.add(new THREE.Mesh(haloGeo, carbonMat));

  const haloPillarCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.495, -0.66),
    new THREE.Vector3(0, 0.625, -0.61),
    new THREE.Vector3(0, 0.748, -0.56),
  ]);
  const haloPillarGeo = trackGeo(new THREE.TubeGeometry(haloPillarCurve, 12, 0.024, 12, false));
  haloGroup.add(new THREE.Mesh(haloPillarGeo, carbonMat));

  // Titanium nose mounting collar + sleek halo aero side fins
  const haloCollarGeo = trackGeo(new THREE.CylinderGeometry(0.042, 0.052, 0.06, 14));
  const haloCollar = new THREE.Mesh(haloCollarGeo, metalMat);
  haloCollar.position.set(0, 0.505, -0.655);
  haloCollar.rotation.x = 0.42;
  haloGroup.add(haloCollar);

  const haloSideFinGeo = trackGeo(new THREE.BoxGeometry(0.016, 0.042, 0.30));
  [-0.295, 0.295].forEach((hx) => {
    const fin = new THREE.Mesh(haloSideFinGeo, carbonMat);
    fin.position.set(hx, 0.728, -0.19);
    fin.rotation.set(-0.1, hx > 0 ? 0.08 : -0.08, 0);
    haloGroup.add(fin);
  });
  chassisBodyAnchor.add(haloGroup);

  // Smooth aerodynamic teardrop mirrors + dual aero stays & vertical vortex stay fin
  const mirrorStalkGeo = new THREE.CapsuleGeometry(0.011, 0.18, 6, 10);
  mirrorStalkGeo.rotateZ(Math.PI / 2);
  const mirrorPodGeo = new THREE.SphereGeometry(0.062, 16, 12);
  const mirrorStayGeo = new THREE.BoxGeometry(0.012, 0.135, 0.08);
  [-1, 1].forEach((side) => {
    bakeInto(carbonGeos, mirrorStalkGeo, side * 0.36, 0.65, -0.34, 0, 0, side * -0.14);
    bakeInto(carbonGeos, mirrorStayGeo, side * 0.465, 0.568, -0.33, 0, side * -0.08, side * 0.08);
    bakeInto(
      primaryGeos,
      mirrorPodGeo,
      side * 0.465,
      0.645,
      -0.34,
      0,
      side * -0.14,
      0,
      1.42,
      0.62,
      0.85
    );

    const mirrorGlass = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(0.04, 16)),
      mirrorFaceMat
    );
    mirrorGlass.scale.set(1.68, 0.78, 1);
    mirrorGlass.position.set(side * 0.465, 0.645, -0.292);
    mirrorGlass.rotation.y = side * -0.14;
    chassisBodyAnchor.add(mirrorGlass);
  });
  mirrorStalkGeo.dispose();
  mirrorPodGeo.dispose();

  // Smooth Driver Helmet + Curved Aero Spoiler & Glossy Visor
  const helmetGroup = new THREE.Group();
  const helmet = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.148, 28, 20)), paintAccent);
  helmet.scale.set(0.96, 1.0, 1.06);
  helmet.position.set(0, 0.578, -0.05);
  helmetGroup.add(helmet);

  const helmetCrownGeo = new THREE.CapsuleGeometry(0.04, 0.12, 8, 12);
  helmetCrownGeo.rotateX(Math.PI / 2);
  const helmetCrown = new THREE.Mesh(trackGeo(helmetCrownGeo), paintPrimary);
  helmetCrown.scale.set(1.0, 0.42, 1.1);
  helmetCrown.position.set(0, 0.71, -0.01);
  helmetGroup.add(helmetCrown);

  const visor = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.146, 0.144, 0.068, 24, 1, true, -0.88, 1.76)),
    visorMat
  );
  visor.position.set(0, 0.584, -0.058);
  visor.rotation.y = Math.PI;
  helmetGroup.add(visor);
  chassisBodyAnchor.add(helmetGroup);

  // 6. Raised Cockpit Carbon Steering Wheel, Column Shaft, Shift LEDs & Telemetry Screen
  const steeringColumnGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.026, 0.2, 12));
  const steeringColumn = new THREE.Mesh(steeringColumnGeo, carbonMat);
  steeringColumn.position.set(0, 0.515, -0.54);
  steeringColumn.rotation.x = Math.PI / 2 - 0.24;
  chassisBodyAnchor.add(steeringColumn);

  const steeringWheelMesh = new THREE.Group();
  steeringWheelMesh.position.set(0, 0.545, -0.455);
  steeringWheelMesh.rotation.x = -0.22;
  steeringWheelMesh.scale.setScalar(1.12);
  const wheelShape = new THREE.Shape();
  wheelShape.moveTo(-0.095, -0.062);
  wheelShape.quadraticCurveTo(0, -0.072, 0.095, -0.062);
  wheelShape.quadraticCurveTo(0.128, 0, 0.095, 0.062);
  wheelShape.quadraticCurveTo(0, 0.074, -0.095, 0.062);
  wheelShape.quadraticCurveTo(-0.128, 0, -0.095, -0.062);
  wheelShape.closePath();
  const wheelBodyGeo = new THREE.ExtrudeGeometry(wheelShape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.005,
    bevelSegments: 2,
    curveSegments: 12,
  });
  wheelBodyGeo.translate(0, 0, -0.012);
  const wheelBody = new THREE.Mesh(trackGeo(wheelBodyGeo), carbonMat);
  steeringWheelMesh.add(wheelBody);
  [-0.122, 0.122].forEach((gx) => {
    const grip = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(0.022, 0.104, 6, 12)),
      rubberMat
    );
    grip.position.set(gx, -0.004, 0.006);
    steeringWheelMesh.add(grip);
  });
  const wheelDisplay = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(0.145, 0.074)),
    steeringWheelLedMat
  );
  wheelDisplay.position.set(0, 0.008, 0.019);
  steeringWheelMesh.add(wheelDisplay);

  // Colored top shift-light LED array + rotary dial accents visible clearly from cockpit view
  const ledColors = [0x22c55e, 0x22c55e, 0xfacc15, 0xfacc15, 0xef4444, 0xef4444, 0x3b82f6];
  const ledGeo = trackGeo(new THREE.BoxGeometry(0.012, 0.008, 0.006));
  ledColors.forEach((hex, idx) => {
    const ledMat = trackMat(
      new THREE.MeshBasicMaterial({ color: hex })
    );
    const led = new THREE.Mesh(ledGeo, ledMat);
    led.position.set((idx - 3) * 0.018, 0.056, 0.02);
    steeringWheelMesh.add(led);
  });
  const dialGeo = trackGeo(new THREE.CylinderGeometry(0.01, 0.01, 0.012, 10));
  dialGeo.rotateX(Math.PI / 2);
  [
    [-0.068, -0.042, 0xef4444],
    [0, -0.046, 0x3b82f6],
    [0.068, -0.042, 0xfacc15],
  ].forEach(([dx, dy, hex]) => {
    const dial = new THREE.Mesh(
      dialGeo,
      trackMat(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.35 }))
    );
    dial.position.set(dx as number, dy as number, 0.02);
    steeringWheelMesh.add(dial);
  });
  chassisBodyAnchor.add(steeringWheelMesh);

  // 7. Curved Multi-Element Front Wing Assembly (Split Left / Right for damage)
  const fwCenterGeo = buildAirfoilWing(0.42, 0.42, 0.024, 0.015, 0, 10);
  bakeInto(carbonGeos, fwCenterGeo, 0, 0.125, -2.74);
  fwCenterGeo.dispose();

  const fwChordScale =
    buildSpecs?.frontWingSpec === 'high_downforce'
      ? 1.18
      : buildSpecs?.frontWingSpec === 'low_drag'
        ? 0.82
        : 1.0;
  const fwAnglePitch = ((setup?.frontWingAngle ?? 26) - 26) * 0.0055;

  const buildWingHalf = (side: -1 | 1) => {
    const g = new THREE.Group();
    g.position.set(side * 0.21, 0.135, -2.52);

    const mainPlaneGeo = buildAirfoilWing(0.76, 0.34 * fwChordScale, 0.02, 0.02, 0.06, 12);
    const mainPlane = new THREE.Mesh(trackGeo(mainPlaneGeo), paintPrimary);
    mainPlane.position.set(side * 0.36, -0.01, -0.2);
    mainPlane.rotation.y = side * 0.09;
    mainPlane.castShadow = false;
    mainPlane.receiveShadow = false;
    g.add(mainPlane);

    const upperFlapGeo = buildAirfoilWing(0.72, 0.19 * fwChordScale, 0.016, 0.024, 0.04, 10);
    const upperFlap = new THREE.Mesh(trackGeo(upperFlapGeo), paintSecondary);
    upperFlap.position.set(side * 0.35, 0.03, -0.03);
    upperFlap.rotation.x = THREE.MathUtils.clamp(0.24 + fwAnglePitch, 0.08, 0.46);
    upperFlap.rotation.y = side * 0.09;
    upperFlap.castShadow = false;
    g.add(upperFlap);

    const upperCascadeGeo = buildAirfoilWing(0.64, 0.13 * fwChordScale, 0.013, 0.018, 0.03, 10);
    const upperCascade = new THREE.Mesh(trackGeo(upperCascadeGeo), paintAccent);
    upperCascade.position.set(side * 0.36, 0.064, 0.06);
    upperCascade.rotation.x = THREE.MathUtils.clamp(0.36 + fwAnglePitch * 1.25, 0.12, 0.62);
    upperCascade.rotation.y = side * 0.09;
    upperCascade.castShadow = false;
    g.add(upperCascade);

    if (isPlayerCar) {
      // Fourth wing element, stepped up toward the outer edge like a modern wing
      const topFlap = new THREE.Mesh(
        trackGeo(buildAirfoilWing(0.46, 0.09 * fwChordScale, 0.011, 0.014, 0.05, 10)),
        paintSecondary
      );
      topFlap.position.set(side * 0.47, 0.11, 0.13);
      topFlap.rotation.set(0.48 + fwAnglePitch, side * 0.09, side * 0.07);
      g.add(topFlap);
    }

    // Detachable sculpted outer F1 wing endplate + diveplane group
    const endplateGroup = new THREE.Group();
    endplateGroup.position.set(side * 0.74, -0.02, 0.22);

    const endShape = new THREE.Shape();
    endShape.moveTo(0, 0);
    endShape.lineTo(0.46, 0);
    endShape.quadraticCurveTo(0.5, 0.12, 0.42, 0.24);
    endShape.quadraticCurveTo(0.22, 0.27, 0.07, 0.18);
    endShape.quadraticCurveTo(-0.01, 0.1, 0, 0);
    endShape.closePath();
    const endGeo = trackGeo(
      new THREE.ExtrudeGeometry(endShape, {
        depth: 0.024,
        bevelEnabled: true,
        bevelThickness: 0.005,
        bevelSize: 0.005,
        bevelSegments: 2,
        curveSegments: 14,
      })
    );
    endGeo.rotateY(Math.PI / 2);
    const endMesh = new THREE.Mesh(endGeo, paintPrimary);
    endMesh.castShadow = false;
    endplateGroup.add(endMesh);

    const diveplaneGeo = buildAirfoilWing(0.06, 0.16, 0.009, 0.01, 0, 8);
    const diveplane = new THREE.Mesh(trackGeo(diveplaneGeo), paintAccent);
    diveplane.position.set(side * 0.04, 0.1, -0.34);
    diveplane.rotation.x = 0.18;
    endplateGroup.add(diveplane);

    g.add(endplateGroup);

    return { group: g, mainPlane, upperFlap, upperCascade, endplateGroup };
  };

  const fwLeft = buildWingHalf(-1);
  const fwRight = buildWingHalf(1);
  const frontWingLeft = fwLeft.group;
  const frontWingRight = fwRight.group;
  chassisBodyAnchor.add(frontWingLeft, frontWingRight);
  if (isPlayerCar) {
    // Span the full width of the car, like a real front wing
    [frontWingLeft, frontWingRight].forEach((wing) => (wing.scale.x = 1.12));
  }

  // 8. Sculpted Rear Wing Assembly with Airfoil Mainplane, DRS Flap, Swan-Neck Pylon & Curved Endplates
  const rwChordScale =
    buildSpecs?.rearWingSpec === 'max_downforce'
      ? 1.22
      : buildSpecs?.rearWingSpec === 'low_drag'
        ? 0.74
        : 1.0;
  const closedDrsAngle = THREE.MathUtils.clamp(
    0.26 + ((setup?.rearWingAngle ?? 25) - 25) * 0.006,
    0.08,
    0.48
  );

  const rearWingGroup = new THREE.Group();
  rearWingGroup.position.set(0, 0.67, 2.05);

  // Curved swan-neck central pylon
  const pylonCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.36, -0.14),
    new THREE.Vector3(0, -0.12, -0.11),
    new THREE.Vector3(0, 0.08, -0.02),
    new THREE.Vector3(0, 0.13, 0.04),
  ]);
  const rearPylon = new THREE.Mesh(
    trackGeo(new THREE.TubeGeometry(pylonCurve, 16, 0.026, 10, false)),
    carbonMat
  );
  rearPylon.scale.set(0.85, 1, 2.4);
  rearWingGroup.add(rearPylon);

  const mainRearPlane = new THREE.Mesh(
    trackGeo(buildAirfoilWing(1.16, 0.27 * rwChordScale, 0.028, 0.032, 0.02, 12)),
    paintPrimary
  );
  mainRearPlane.position.set(0, 0.055, -0.12);
  mainRearPlane.castShadow = castShadows && isPlayerCar;
  mainRearPlane.receiveShadow = false;
  rearWingGroup.add(mainRearPlane);

  const drsActuatorPod = new THREE.Mesh(
    trackGeo(new THREE.CapsuleGeometry(0.034, 0.18, 8, 12)),
    carbonMat
  );
  drsActuatorPod.rotation.x = Math.PI / 2;
  drsActuatorPod.position.set(0, 0.13, 0.01);
  rearWingGroup.add(drsActuatorPod);

  const drsPivot = new THREE.Group();
  drsPivot.position.set(0, 0.195, 0.135);
  drsPivot.rotation.x = closedDrsAngle;

  const drsFlap = new THREE.Mesh(
    trackGeo(buildAirfoilWing(1.14, 0.2 * rwChordScale, 0.02, 0.022, 0.015, 10)),
    paintAccent
  );
  drsFlap.position.set(0, -0.025, -0.175);
  drsFlap.castShadow = false;
  drsPivot.add(drsFlap);
  rearWingGroup.add(drsPivot);

  const rwEndShape = new THREE.Shape();
  rwEndShape.moveTo(-0.2, -0.32);
  rwEndShape.quadraticCurveTo(0.0, -0.34, 0.21, -0.27);
  rwEndShape.quadraticCurveTo(0.26, 0.0, 0.22, 0.23);
  rwEndShape.quadraticCurveTo(0.02, 0.28, -0.18, 0.22);
  rwEndShape.quadraticCurveTo(-0.25, -0.05, -0.2, -0.32);
  rwEndShape.closePath();
  const rwEndGeo = trackGeo(
    new THREE.ExtrudeGeometry(rwEndShape, {
      depth: 0.024,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.006,
      bevelSegments: isHigh ? 3 : 2,
      curveSegments: curveSegs,
    })
  );
  rwEndGeo.rotateY(Math.PI / 2);

  const rwEndGroupL = new THREE.Group();
  const rwEndGroupR = new THREE.Group();
  [-0.59, 0.59].forEach((x) => {
    const holder = x < 0 ? rwEndGroupL : rwEndGroupR;
    holder.position.set(x - 0.012, -0.02, 0.02);

    const rwEnd = new THREE.Mesh(rwEndGeo, paintSecondary);
    rwEnd.castShadow = false;
    holder.add(rwEnd);

    const endDecal = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.34, 0.14)), sponsorMat);
    endDecal.position.set(Math.sign(x) * 0.032, 0.06, 0);
    endDecal.rotation.y = x > 0 ? Math.PI / 2 : -Math.PI / 2;
    holder.add(endDecal);

    rearWingGroup.add(holder);
  });

  chassisBodyAnchor.add(rearWingGroup);

  // 9. Prominent Titanium Central Exhaust Bore + Twin Wastegates & Rounded FIA Rear Rain Light
  const exhaust = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.066, 0.072, 0.28, 20)),
    titaniumExhaustMat
  );
  exhaust.rotation.x = Math.PI / 2;
  exhaust.position.set(0, 0.345, 2.02);
  chassisBodyAnchor.add(exhaust);

  const exhaustBoreGeo = new THREE.CylinderGeometry(0.054, 0.054, 0.05, 18);
  bakeInto(matteCarbonGeos, exhaustBoreGeo, 0, 0.345, 2.145, Math.PI / 2, 0, 0);
  exhaustBoreGeo.dispose();

  const wastegateGeo = new THREE.CylinderGeometry(0.025, 0.027, 0.22, 12);
  [-0.088, 0.088].forEach((wx) => {
    bakeInto(metalGeos, wastegateGeo, wx, 0.31, 2.01, Math.PI / 2, 0, 0);
  });
  wastegateGeo.dispose();

  // Upshift additive exhaust flame pop (outer amber-orange cone + inner blue-white core)
  const exhaustFlameGroup = new THREE.Group();
  exhaustFlameGroup.position.set(0, 0.34, 2.15);
  exhaustFlameGroup.visible = false;
  const flameOuterMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xff7a1a,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const flameInnerMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x7fd8ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const outerConeGeo = trackGeo(new THREE.ConeGeometry(0.09, 0.62, 12, 1, true));
  outerConeGeo.rotateX(Math.PI / 2);
  outerConeGeo.translate(0, 0, 0.31);
  const innerConeGeo = trackGeo(new THREE.ConeGeometry(0.048, 0.36, 10, 1, true));
  innerConeGeo.rotateX(Math.PI / 2);
  innerConeGeo.translate(0, 0, 0.18);
  exhaustFlameGroup.add(new THREE.Mesh(outerConeGeo, flameOuterMat));
  exhaustFlameGroup.add(new THREE.Mesh(innerConeGeo, flameInnerMat));
  chassisBodyAnchor.add(exhaustFlameGroup);

  const rainLight = new THREE.Mesh(
    trackGeo(new THREE.CapsuleGeometry(0.032, 0.068, 6, 12)),
    rainLightMat
  );
  rainLight.scale.set(1.1, 1.0, 0.72);
  rainLight.position.set(0, 0.23, 2.15);
  chassisBodyAnchor.add(rainLight);

  // Player-car detail, baked into the existing merged meshes so it adds no draw calls
  if (isPlayerCar) {
    const noseTipGeo = new THREE.SphereGeometry(1, 16, 12);
    bakeInto(accentGeos, noseTipGeo, 0, 0.232, -2.6, 0, 0, 0, 0.074, 0.05, 0.2);
    noseTipGeo.dispose();

    const airboxRimGeo = new THREE.TorusGeometry(0.115, 0.02, 8, 20);
    bakeInto(accentGeos, airboxRimGeo, 0, 0.77, 0.02, 0, 0, 0, 1.05, 0.88, 1);
    airboxRimGeo.dispose();
  }

  // Flush merged static chassis / floor / aero meshes
  if (primaryGeos.length > 0) {
    const primaryMesh = new THREE.Mesh(mergeNormalized(primaryGeos), paintPrimary);
    primaryMesh.castShadow = castShadows;
    primaryMesh.receiveShadow = isHigh;
    chassisBodyAnchor.add(primaryMesh);
  }
  if (secondaryGeos.length > 0) {
    const secondaryMesh = new THREE.Mesh(mergeNormalized(secondaryGeos), paintSecondary);
    secondaryMesh.castShadow = false;
    secondaryMesh.receiveShadow = false;
    chassisBodyAnchor.add(secondaryMesh);
  }
  if (accentGeos.length > 0) {
    const accentMesh = new THREE.Mesh(mergeNormalized(accentGeos), paintAccent);
    accentMesh.receiveShadow = false;
    chassisBodyAnchor.add(accentMesh);
  }
  if (carbonGeos.length > 0) {
    const carbonMesh = new THREE.Mesh(mergeNormalized(carbonGeos), carbonMat);
    carbonMesh.castShadow = false;
    carbonMesh.receiveShadow = false;
    chassisBodyAnchor.add(carbonMesh);
  }
  if (matteCarbonGeos.length > 0) {
    const matteFloorMesh = new THREE.Mesh(mergeNormalized(matteCarbonGeos), matteCarbonMat);
    matteFloorMesh.receiveShadow = castShadows;
    chassisBodyAnchor.add(matteFloorMesh);
  }
  if (metalGeos.length > 0) {
    chassisBodyAnchor.add(new THREE.Mesh(mergeNormalized(metalGeos), metalMat));
  }
  if (visorGeos.length > 0) {
    chassisBodyAnchor.add(new THREE.Mesh(mergeNormalized(visorGeos), visorMat));
  }

  // 10. Sculpted Aero Wishbones, Rounded Brake Ducts, Lathe Pirelli Tires & Wheel Covers
  const tireSidewallMeshes: THREE.Mesh[] = [];

  const createWheel = (x: number, z: number, width: number, radius: number, isFront: boolean) => {
    const signX = Math.sign(x);
    const span = Math.abs(x) - 0.28;
    const midX = signX * (0.26 + span * 0.5);

    const addArm = (yPos: number, zOff: number, rotY: number, rotZ: number, thickness = 0.015) => {
      const armGeo = new THREE.CylinderGeometry(thickness, thickness, span * 1.04, 10);
      armGeo.rotateZ(Math.PI / 2);
      bakeInto(suspArmGeos, armGeo, midX, yPos, z + zOff, 0, rotY, rotZ, 1, 0.72, 1.55);
      armGeo.dispose();
    };

    // Upper & Lower A-Arm Wishbones + Diagonal Pushrod/Pullrod
    addArm(radius + 0.08, -0.13, signX * -0.22, signX * -0.05);
    addArm(radius + 0.08, 0.13, signX * 0.22, signX * -0.05);
    addArm(radius - 0.07, -0.14, signX * -0.24, signX * 0.04);
    addArm(radius - 0.07, 0.14, signX * 0.24, signX * 0.04);
    addArm(radius + 0.02, 0, 0, isFront ? signX * -0.28 : signX * 0.26, 0.012);

    const pivot = new THREE.Group();
    pivot.position.set(x, radius, z);

    // Hard-surface Carbon Brake-Duct Fairing + Intake Scoop Hood + Slotted Rotor + Multi-Piston Caliper + Wheel-Lock Nut
    const brakeDuct = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(radius * 0.35, 16, 12)),
      matteCarbonMat
    );
    brakeDuct.scale.set(0.32, 0.94, 0.88);
    brakeDuct.position.set(-signX * (width * 0.44), 0.02, 0.03);
    pivot.add(brakeDuct);

    const ductScoop = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.068, radius * 0.38, 0.11)),
      carbonMat
    );
    ductScoop.position.set(-signX * (width * 0.46), 0.05, -0.09);
    ductScoop.rotation.x = 0.12;
    pivot.add(ductScoop);

    const hubSpindle = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.052, 0.052, width * 0.72, 16)),
      metalMat
    );
    hubSpindle.rotation.z = Math.PI / 2;
    pivot.add(hubSpindle);

    const brakeRotor = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, 0.048, 28)),
      brakeRotorMat
    );
    brakeRotor.rotation.z = Math.PI / 2;
    brakeRotor.position.x = -signX * 0.025;
    pivot.add(brakeRotor);

    // Machined metallic rotor bell hub ring
    const rotorBell = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(radius * 0.28, radius * 0.28, 0.062, 18)),
      metalMat
    );
    rotorBell.rotation.z = Math.PI / 2;
    rotorBell.position.x = -signX * 0.025;
    pivot.add(rotorBell);

    // Sculpted 6-piston brake caliper block with twin cooling ribs
    const caliper = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.088, radius * 0.36, 0.095)),
      caliperMat
    );
    caliper.position.set(-signX * 0.025, 0.02, radius * 0.42);
    caliper.rotation.x = -0.18;
    pivot.add(caliper);

    const spin = new THREE.Group();
    pivot.add(spin);

    // Anodized hexagonal center-lock retaining wheel nut
    const lockNut = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.048, 0.056, 0.042, 6)),
      signX < 0 ? caliperMat : metalMat
    );
    lockNut.rotation.z = Math.PI / 2;
    lockNut.position.x = signX * (width * 0.495);
    spin.add(lockNut);

    // Smooth LatheGeometry Pirelli tire with rounded sidewalls & seamless tread UVs
    const tireMesh = new THREE.Mesh(
      trackGeo(buildRoundedTireGeometry(radius, width, tireRadialSegs, tireArcSteps)),
      rubberMat
    );
    tireMesh.castShadow = castShadows && isPlayerCar;
    tireMesh.receiveShadow = false;
    spin.add(tireMesh);

    const sideMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: textures.tireSidewalls[initialCompound],
        roughness: 0.62,
        metalness: 0.14,
      })
    );
    const sideOuter = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(radius * 0.89, 32)),
      sideMat
    );
    sideOuter.rotation.y = x > 0 ? Math.PI / 2 : -Math.PI / 2;
    sideOuter.position.x = signX * (width / 2 + 0.002);
    spin.add(sideOuter);
    tireSidewallMeshes.push(sideOuter);

    // Recessed F1 Aero Wheel Cover Disc + Anodized Center Lock Wheel Nut
    const coverDisc = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(radius * 0.56, 28)),
      aeroCoverMat
    );
    coverDisc.rotation.y = x > 0 ? Math.PI / 2 : -Math.PI / 2;
    coverDisc.position.x = signX * (width / 2 + 0.009);
    spin.add(coverDisc);

    const wheelNut = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.044, 0.052, 0.036, 12)),
      x < 0 ? paintAccent : metalMat
    );
    wheelNut.rotation.z = Math.PI / 2;
    wheelNut.position.x = signX * (width / 2 + 0.015);
    spin.add(wheelNut);

    if (isPlayerCar) {
      const rimRing = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(radius * 0.57, 0.012, 6, 28)),
        metalMat
      );
      rimRing.rotation.y = Math.PI / 2;
      rimRing.position.x = signX * (width / 2 + 0.012);
      spin.add(rimRing);
    }

    const sideInner = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(radius * 0.89, 28)),
      sideMat
    );
    sideInner.rotation.y = x > 0 ? -Math.PI / 2 : Math.PI / 2;
    sideInner.position.x = -signX * (width / 2 + 0.002);
    spin.add(sideInner);
    tireSidewallMeshes.push(sideInner);

    // Sculpted Front Over-Wheel Aero Brow / Wake Deflector (mounted to upright pivot so it steers naturally)
    if (isFront) {
      const browInnerR = radius + 0.022;
      const browOuterR = radius + 0.044;
      const browArcStart = Math.PI * 0.28;
      const browArcEnd = Math.PI * 0.78;
      const browShape = new THREE.Shape();
      browShape.absarc(0, 0, browOuterR, browArcStart, browArcEnd, false);
      browShape.absarc(0, 0, browInnerR, browArcEnd, browArcStart, true);
      browShape.closePath();

      const browBladeWidth = 0.088;
      const browGeo = trackGeo(
        new THREE.ExtrudeGeometry(browShape, {
          depth: browBladeWidth,
          bevelEnabled: false,
          curveSegments: isHigh ? 16 : 10,
        })
      );
      // Extrude runs along +Z; rotate so arc sweeps over +Y / Z of the wheel and width extends across X
      browGeo.translate(0, 0, -browBladeWidth * 0.5);
      browGeo.rotateY(Math.PI / 2);
      const browMesh = new THREE.Mesh(browGeo, carbonMat);
      browMesh.position.set(-signX * (width * 0.36), 0.01, -0.02);
      browMesh.rotation.z = signX * -0.14;
      pivot.add(browMesh);

      // Subtle original team-accent leading-edge trim on the upper brow crown
      const browTrimGeo = trackGeo(new THREE.BoxGeometry(0.082, 0.014, 0.19));
      const browTrim = new THREE.Mesh(browTrimGeo, paintAccent);
      browTrim.position.set(-signX * (width * 0.36), radius + 0.048, -0.045);
      browTrim.rotation.set(0.14, 0, signX * -0.14);
      pivot.add(browTrim);

      // Slim vertical mounting strut anchoring the brow cleanly into the inner brake-duct upright
      const browStrutGeo = trackGeo(new THREE.BoxGeometry(0.022, radius * 0.68, 0.082));
      const browStrut = new THREE.Mesh(browStrutGeo, carbonMat);
      browStrut.position.set(-signX * (width * 0.49), radius * 0.62, -0.07);
      browStrut.rotation.z = signX * -0.14;
      pivot.add(browStrut);
    }

    root.add(pivot);
    return { pivot, spin, baseY: radius };
  };

  const fl = createWheel(-0.92, -1.68, 0.39, 0.33, true);
  const fr = createWheel(0.92, -1.68, 0.39, 0.33, true);
  const rl = createWheel(-0.94, 1.56, 0.48, 0.35, false);
  const rr = createWheel(0.94, 1.56, 0.48, 0.35, false);

  const suspArmsMesh = new THREE.Mesh(mergeNormalized(suspArmGeos), carbonMat);
  root.add(suspArmsMesh);

  // +20% bigger hero visual car presence (1.1 -> 1.32) keeping tire bottoms flush at y = 0
  root.scale.setScalar(CAR_VISUAL_SCALE);

  let currentDrsAngle = closedDrsAngle;
  let currentJackLift = 0;
  let flToeOffset = 0;
  let frToeOffset = 0;
  let rlToeOffset = 0;
  let rrToeOffset = 0;
  let damageChassisTiltZ = 0;
  let damageChassisTiltX = 0;
  let flDropOffset = 0;
  let frDropOffset = 0;

  const rig = {
    root,
    chassisGroup,
    frontWingLeft,
    frontWingRight,
    rearWingGroup,
    drsFlap,
    detachableParts: {
      fwLeftEndplate: fwLeft.endplateGroup,
      fwLeftCascade: fwLeft.upperCascade,
      fwLeftFlap: fwLeft.upperFlap,
      fwLeftMain: fwLeft.mainPlane,
      fwRightEndplate: fwRight.endplateGroup,
      fwRightCascade: fwRight.upperCascade,
      fwRightFlap: fwRight.upperFlap,
      fwRightMain: fwRight.mainPlane,
      rwLeftEndplate: rwEndGroupL,
      rwRightEndplate: rwEndGroupR,
      rwDrsFlap: drsPivot,
      rwMain: mainRearPlane,
    },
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
    haloGroup,
    tireSidewallMeshes,
    setTireCompound: (compound: TireCompound) => {
      const tex = textures.tireSidewalls[compound];
      tireSidewallMeshes.forEach((m) => {
        const mat = m.material as THREE.MeshStandardMaterial;
        mat.map = tex;
        mat.needsUpdate = true;
      });
      if (!isLow) {
        const key = compoundToTreadKey(compound);
        rubberMat.map = textures.tireTreads[key];
        rubberMat.normalMap = textures.tireTreadNormals[key];
        rubberMat.needsUpdate = true;
      }
    },
    setTireWearVisuals: (wear01: number, wetness01: number) => {
      if (!tireWearUniforms) return;
      const w = THREE.MathUtils.clamp(wear01, 0, 1);
      const wet = THREE.MathUtils.clamp(wetness01, 0, 1);
      if (Math.abs(w - lastWearSent) >= 0.015 || Math.abs(wet - lastWetSent) >= 0.015) {
        lastWearSent = w;
        lastWetSent = wet;
        tireWearUniforms.uWear.value = w;
        tireWearUniforms.uWet.value = wet;
      }
    },
    applyDamageVisuals: (damage: DamageState, timeSec: number) => {
      // Staged heavy front wing break-off: endplate (<86) -> cascade (<70) -> flap (<52) -> mainplane (<28)
      const fwl = damage.frontWingLeft;
      fwLeft.endplateGroup.visible = fwl >= 86;
      fwLeft.upperCascade.visible = fwl >= 70;
      fwLeft.upperFlap.visible = fwl >= 52;
      fwLeft.mainPlane.visible = fwl >= 28;
      fwLeftStub.visible = fwl < 52;
      if (fwl < 28) {
        frontWingLeft.visible = false;
      } else {
        frontWingLeft.visible = true;
        const dmgRatio = 1 - fwl / 100;
        const flutter = dmgRatio > 0.22 ? Math.sin(timeSec * 18) * dmgRatio * 0.034 : 0;
        frontWingLeft.rotation.z = dmgRatio * 0.42 + flutter;
        frontWingLeft.rotation.x = dmgRatio * -0.28;
        frontWingLeft.rotation.y = dmgRatio * 0.24;
        frontWingLeft.position.y = 0.135 - dmgRatio * 0.082;
      }

      const fwr = damage.frontWingRight;
      fwRight.endplateGroup.visible = fwr >= 86;
      fwRight.upperCascade.visible = fwr >= 70;
      fwRight.upperFlap.visible = fwr >= 52;
      fwRight.mainPlane.visible = fwr >= 28;
      fwRightStub.visible = fwr < 52;
      if (fwr < 28) {
        frontWingRight.visible = false;
      } else {
        frontWingRight.visible = true;
        const dmgRatio = 1 - fwr / 100;
        const flutter = dmgRatio > 0.22 ? Math.cos(timeSec * 17) * dmgRatio * 0.034 : 0;
        frontWingRight.rotation.z = -dmgRatio * 0.42 - flutter;
        frontWingRight.rotation.x = dmgRatio * -0.28;
        frontWingRight.rotation.y = -dmgRatio * 0.24;
        frontWingRight.position.y = 0.135 - dmgRatio * 0.082;
      }

      // Staged heavy rear wing break-off: endplates (<78/<74) -> DRS flap (<56) -> mainplane (<30, exposes jagged pylon stub)
      const rw = damage.rearWing;
      rwEndGroupL.visible = rw >= 78;
      rwEndGroupR.visible = rw >= 74;
      drsPivot.visible = rw >= 56;
      drsActuatorPod.visible = rw >= 56;
      mainRearPlane.visible = rw >= 30;
      rwStubGroup.visible = rw < 42;
      if (rw < 30) {
        rearWingGroup.position.y = 0.67;
        rearWingGroup.rotation.set(0, 0, 0);
      } else {
        const rDmg = 1 - rw / 100;
        rearWingGroup.position.y = 0.67 - rDmg * 0.16;
        rearWingGroup.rotation.z = rDmg * (0.24 + 0.065 * Math.sin(timeSec * 14));
        rearWingGroup.rotation.x = rDmg * 0.34;
        rearWingGroup.rotation.y = rDmg * 0.16;
      }

      // Stark crooked front & rear wheels (camber + toe splay + suspension drop)
      const suspDmg = 1 - damage.suspension / 100;
      if (suspDmg > 0.08) {
        const wobble = Math.sin(timeSec * 16) * suspDmg * 0.042;
        fl.pivot.rotation.z = suspDmg * 0.38 + wobble;
        fr.pivot.rotation.z = -suspDmg * 0.3 - wobble * 0.78;
        flToeOffset = suspDmg * 0.26;
        frToeOffset = -suspDmg * 0.21;
        flDropOffset = suspDmg * 0.055;
        frDropOffset = suspDmg * 0.038;
        if (suspDmg > 0.18) {
          const rearRatio = (suspDmg - 0.18) / 0.82;
          rl.pivot.rotation.z = rearRatio * 0.28 + wobble * 0.55;
          rr.pivot.rotation.z = -rearRatio * 0.24 - wobble * 0.45;
          rlToeOffset = rearRatio * -0.17;
          rrToeOffset = rearRatio * 0.15;
        } else {
          rl.pivot.rotation.z = 0;
          rr.pivot.rotation.z = 0;
          rlToeOffset = 0;
          rrToeOffset = 0;
        }
      } else {
        fl.pivot.rotation.z = 0;
        fr.pivot.rotation.z = 0;
        rl.pivot.rotation.z = 0;
        rr.pivot.rotation.z = 0;
        flToeOffset = 0;
        frToeOffset = 0;
        rlToeOffset = 0;
        rrToeOffset = 0;
        flDropOffset = 0;
        frDropOffset = 0;
      }

      const fwAvgDmg = 1 - (damage.frontWingLeft + damage.frontWingRight) * 0.005;
      const sideDmg = 1 - Math.min(damage.floor, damage.suspension) / 100;
      const puDmg = 1 - damage.powerUnit / 100;
      const fwImbalance = (damage.frontWingRight - damage.frontWingLeft) / 100;
      damageChassisTiltZ = THREE.MathUtils.clamp(sideDmg * 0.042 + fwImbalance * 0.025, -0.06, 0.06);
      damageChassisTiltX = THREE.MathUtils.clamp(fwAvgDmg * 0.026, 0, 0.035);

      if (fwAvgDmg > 0.03) {
        noseScuffMesh.visible = true;
        noseScuffMat.opacity = THREE.MathUtils.clamp(fwAvgDmg * 1.45, 0, 0.98);
      } else {
        noseScuffMesh.visible = false;
      }

      if (sideDmg > 0.03) {
        const sideOp = THREE.MathUtils.clamp(sideDmg * 1.45, 0, 0.98);
        sideLeftScuffMesh.visible = true;
        sideRightScuffMesh.visible = true;
        sideLeftScuffMat.opacity = sideOp;
        sideRightScuffMat.opacity = sideOp;
      } else {
        sideLeftScuffMesh.visible = false;
        sideRightScuffMesh.visible = false;
      }

      if (puDmg > 0.04) {
        engineScuffMat.opacity = THREE.MathUtils.clamp(puDmg * 1.45, 0, 0.98);
        engineScuffMeshes.forEach((m) => {
          m.visible = true;
        });
      } else {
        engineScuffMeshes.forEach((m) => {
          m.visible = false;
        });
      }

      const overallDmg = Math.max(fwAvgDmg, sideDmg, puDmg);
      paintPrimary.roughness = 0.18 + overallDmg * 0.42;
      paintPrimary.metalness = Math.max(0.18, 0.52 - overallDmg * 0.28);
    },
    setDrsOpen: (open: boolean, dt: number) => {
      const targetAngle = open ? -0.34 : closedDrsAngle;
      currentDrsAngle = THREE.MathUtils.damp(currentDrsAngle, targetAngle, 15, dt);
      drsPivot.rotation.x = currentDrsAngle;
    },
    setBrakeGlow: (heat01: number) => {
      const h = THREE.MathUtils.clamp(heat01, 0, 1);
      brakeRotorMat.color.setRGB(
        0.14 + h * 0.86,
        0.16 + Math.max(0, h - 0.12) * 0.42,
        0.19 - h * 0.16
      );
      brakeRotorMat.emissive.setRGB(
        h,
        Math.max(0, (h - 0.22) * 0.76),
        Math.max(0, (h - 0.72) * 0.38)
      );
      brakeRotorMat.emissiveIntensity = h > 0.05 ? h * h * 4.4 : 0;
    },
    setExhaustFlame: (intensity01: number) => {
      const f = THREE.MathUtils.clamp(intensity01, 0, 1);
      if (f <= 0.02) {
        exhaustFlameGroup.visible = false;
        return;
      }
      exhaustFlameGroup.visible = true;
      const flicker = 0.88 + Math.sin(performance.now() * 0.095) * 0.16;
      exhaustFlameGroup.scale.set(0.8 + f * 0.45, 0.8 + f * 0.45, (0.45 + f * 1.15) * flicker);
      flameOuterMat.opacity = f * 0.82;
      flameInnerMat.opacity = f * 0.95;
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
      chassisGroup.position.y = baseChassisY + liftY - Math.max(flDropOffset, frDropOffset) * 0.55;
      fl.pivot.position.y = fl.baseY + liftY - flDropOffset;
      fr.pivot.position.y = fr.baseY + liftY - frDropOffset;
      rl.pivot.position.y = rl.baseY + liftY;
      rr.pivot.position.y = rr.baseY + liftY;
      suspArmsMesh.position.y = liftY * 0.9;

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
      suspensionPitch: number,
      frontLockupFactor = 0,
      rearSpinDelta?: number
    ) => {
      fl.pivot.rotation.y = steerAngle + flToeOffset;
      fr.pivot.rotation.y = steerAngle + frToeOffset;
      rl.pivot.rotation.y = rlToeOffset;
      rr.pivot.rotation.y = rrToeOffset;
      // Positive steerAngle turns nose left (-X); counter-clockwise +Z rotation turns wheel top left
      steeringWheelMesh.rotation.z = steerAngle * 1.65;

      const frontSpinMult = 1 - THREE.MathUtils.clamp(frontLockupFactor, 0, 1) * 0.92;
      const rearDelta = rearSpinDelta ?? spinDelta;
      fl.spin.rotation.x -= spinDelta * frontSpinMult;
      fr.spin.rotation.x -= spinDelta * frontSpinMult;
      rl.spin.rotation.x -= rearDelta;
      rr.spin.rotation.x -= rearDelta;

      chassisGroup.rotation.z = THREE.MathUtils.clamp(suspensionRoll + damageChassisTiltZ, -0.095, 0.095);
      chassisGroup.rotation.x = THREE.MathUtils.clamp(baseRakePitch + suspensionPitch + damageChassisTiltX, -0.095, 0.095);
    },
    dispose: () => {
      extraTextures.forEach((t) => t.dispose());
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
  mergeStaticMeshes(
    [rig, fwLeftStub, fwRightStub, drsActuatorPod, noseScuffMesh, sideLeftScuffMesh, sideRightScuffMesh, suspArmsMesh],
    root,
    geometries,
    isPlayerCar ? undefined : AI_FLAT_MATERIAL
  );
  attachRealCar(rig, team.primaryColor, team.accentColor, isPlayerCar ? 'high' : 'low', castShadows && isPlayerCar);
  return rig;
}
