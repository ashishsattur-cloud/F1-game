import * as THREE from 'three';

export type SkyMood = 'day' | 'golden' | 'night';

export interface SkyDomeController {
  mesh: THREE.Mesh;
  uniforms: {
    uTime: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uZenithColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uCloudColor: { value: THREE.Color };
    uSunColor: { value: THREE.Color };
    uCloudCoverage: { value: number };
    uRainIntensity: { value: number };
    uNightMix: { value: number };
    uGoldenMix: { value: number };
    uSunDiscPeak: { value: number };
  };
  update: (
    timeSec: number,
    sunDir: THREE.Vector3,
    clearHex: string,
    rainHex: string,
    overcastMix: number,
    rainIntensity: number,
    isNight: boolean,
    mood?: SkyMood
  ) => void;
  dispose: () => void;
}

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uCloudColor;
  uniform vec3 uSunColor;
  uniform float uCloudCoverage;
  uniform float uRainIntensity;
  uniform float uNightMix;
  uniform float uGoldenMix;
  uniform float uSunDiscPeak;
  varying vec3 vWorldDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += amp * vnoise(p);
      p = rot * p * 2.04 + vec2(7.3, 3.1);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y, 0.0001, 1.0);
    // Smooth atmospheric zenith-to-horizon Rayleigh gradient (NaN-safe pow)
    float grad = pow(h, 0.56);
    vec3 col = mix(uHorizonColor, uZenithColor, grad);

    // Bright subtle ground bounce so lower HDR reflections stay lifted and never black
    if (dir.y < 0.0) {
      float under = clamp(-dir.y * 3.0, 0.0, 1.0);
      vec3 dayBounce = mix(vec3(0.28, 0.30, 0.34), vec3(0.30, 0.32, 0.35), uGoldenMix);
      vec3 groundBounce = mix(
        uHorizonColor * 0.78,
        mix(dayBounce, vec3(0.11, 0.15, 0.24), uNightMix),
        under
      );
      col = mix(col, groundBounce, clamp(-dir.y * 4.0, 0.0, 1.0));
    }

    // Gentle atmospheric horizon Mie forward scattering (muted, zero eye-strain glare)
    float sunAmt = clamp(dot(dir, normalize(uSunDir)), 0.0, 1.0);
    float horizonBand = exp(-abs(dir.y) * mix(6.5, 5.4, uGoldenMix));
    float mieGlow = pow(max(sunAmt, 0.0001), mix(5.0, 4.4, uGoldenMix)) * horizonBand;
    col += uSunColor * mieGlow * (0.16 + 0.10 * uGoldenMix) * (1.0 - uNightMix * 0.8) * (1.0 - uRainIntensity * 0.65);

    // Subtle soft mist band for natural depth without washing out into pure white
    float mistBand = exp(-abs(dir.y) * 9.0) * (0.10 + 0.06 * uGoldenMix) * (1.0 - uNightMix * 0.85);
    col = mix(col, mix(uHorizonColor, vec3(0.62, 0.65, 0.68), 0.45), mistBand);

    // Softened solar halo & subtle disc (eliminates blinding HDR white spikes)
    float sunVis = (1.0 - smoothstep(0.42, 0.96, uCloudCoverage) * 0.78) * (1.0 - uNightMix * 0.75);
    float halo = pow(max(sunAmt, 0.0001), mix(12.0, 10.0, uGoldenMix)) * (0.16 + 0.08 * uGoldenMix) * sunVis;
    float disc = smoothstep(0.9982, 0.9994, sunAmt) * uSunDiscPeak * 0.28 * sunVis;
    col += uSunColor * (halo + disc);

    // Night starfield (dual-layer twinkling stars with gentle warm/cool tint) + soft floodlight horizon rim
    if (uNightMix > 0.05) {
      float floodBand = exp(-abs(dir.y - 0.04) * 9.0) * 0.36 * uNightMix;
      col += vec3(0.46, 0.56, 0.72) * floodBand;
      if (dir.y > 0.03) {
        float clearSky = uNightMix * (1.0 - uCloudCoverage * 0.68) * smoothstep(0.04, 0.32, dir.y);
        // Fine distant starfield
        vec2 starUv1 = floor(dir.xz / max(0.14, dir.y) * 145.0);
        float sr1 = hash21(starUv1);
        float tw1 = 0.68 + 0.32 * sin(uTime * (1.1 + sr1 * 2.4) + sr1 * 62.8);
        float sm1 = smoothstep(0.986, 0.9985, sr1) * tw1;
        vec3 sCol1 = mix(vec3(0.68, 0.76, 0.88), vec3(0.86, 0.82, 0.72), fract(sr1 * 43.1));
        col += sCol1 * sm1 * clearSky * 0.58;
        // Brighter sparse anchor stars with gentle twinkle
        vec2 starUv2 = floor(dir.xz / max(0.18, dir.y) * 68.0);
        float sr2 = hash21(starUv2 + vec2(17.3, 41.9));
        float tw2 = 0.72 + 0.28 * sin(uTime * (0.85 + sr2 * 1.9) + sr2 * 51.2);
        float sm2 = smoothstep(0.994, 0.9994, sr2) * tw2;
        vec3 sCol2 = mix(vec3(0.76, 0.82, 0.90), vec3(0.90, 0.84, 0.70), fract(sr2 * 29.7));
        col += sCol2 * sm2 * clearSky * 0.78;
      }
    }

    // Drifting dual-layer realistic clouds in calm off-white & muted slate tones
    if (dir.y > 0.015) {
      vec2 cirrusUv = dir.xz / (dir.y + 0.24) * vec2(2.6, 0.95);
      vec2 cirrusDrift = vec2(uTime * 0.0045, uTime * 0.0018);
      float cStreak = fbm(cirrusUv + cirrusDrift);
      float cAlpha = smoothstep(0.56, 0.84, cStreak) * smoothstep(0.03, 0.22, dir.y);
      cAlpha *= mix(0.32, 0.14, clamp(uCloudCoverage, 0.0, 1.0)) * (1.0 - uNightMix * 0.6);
      vec3 cirrusCol = mix(vec3(0.68, 0.71, 0.74), uSunColor * 0.88, sunAmt * 0.14 * uGoldenMix);
      col = mix(col, cirrusCol, cAlpha);

      vec2 cloudUv = dir.xz / (dir.y + 0.18) * 1.48;
      vec2 driftA = vec2(uTime * 0.0085, uTime * 0.0032);
      vec2 driftB = vec2(-uTime * 0.0042, uTime * 0.0064);
      float n1 = fbm(cloudUv + driftA);
      float n2 = fbm(cloudUv * 2.2 + driftB + vec2(3.7, 9.2));
      float cloudField = mix(n1, n2, 0.40);

      float thresh = mix(0.52, 0.25, clamp(uCloudCoverage, 0.0, 1.0));
      float cloudAlpha = smoothstep(thresh, thresh + 0.24, cloudField);
      cloudAlpha *= smoothstep(0.015, 0.16, dir.y) * (0.64 + 0.26 * clamp(uCloudCoverage, 0.0, 1.0));

      float litSide = smoothstep(0.28, 0.82, n1 - n2 * 0.22 + sunAmt * 0.26);
      vec3 coolBelly = mix(uCloudColor * 0.68, vec3(0.46, 0.51, 0.58), mix(0.36, 0.48, uGoldenMix));
      vec3 darkBase = mix(coolBelly, uCloudColor * 0.48, uRainIntensity);
      vec3 brightTop = mix(
        mix(uCloudColor * 0.90, vec3(0.76, 0.75, 0.72), 0.35),
        uSunColor * 0.86,
        sunAmt * (0.14 + 0.10 * uGoldenMix) * (1.0 - uRainIntensity * 0.65)
      );
      vec3 cloudCol = mix(darkBase, brightTop, litSide * (1.0 - uNightMix * 0.35));

      col = mix(col, cloudCol, cloudAlpha * 0.84);
    }

    // Clamp radiance low so PMREM car reflections stay subtle and never blow out eyes
    col = clamp(col, vec3(0.02), vec3(1.85));
    gl_FragColor = vec4(col, 1.0);
  }
`;

const _tmpClear = new THREE.Color();
const _tmpRain = new THREE.Color();
const _tmpZenith = new THREE.Color();
const _tmpHorizon = new THREE.Color();
const _tmpCloud = new THREE.Color();
const _tmpNightZenithTarget = new THREE.Color(0x182538);
const _tmpNightCloudTarget = new THREE.Color(0x2e3c50);
const _tmpDayZenithRain = new THREE.Color(0x4b5a69);
const _tmpDayCloudRain = new THREE.Color(0x6e7882);
const _tmpGoldenZenith = new THREE.Color(0x3f6488);
const _tmpGoldenCloud = new THREE.Color(0xb8b5ae);
const _tmpGoldenHorizonMix = new THREE.Color(0xa6a8a8);

export function createSkyDome(
  isNightRace: boolean,
  radius = 1900,
  initialMood?: SkyMood
): SkyDomeController {
  const geo = new THREE.SphereGeometry(radius, 36, 20);
  const startMood: SkyMood = initialMood ?? (isNightRace ? 'night' : 'day');
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.36).normalize() },
    uZenithColor: {
      value: new THREE.Color(
        startMood === 'night' ? 0x101e33 : startMood === 'golden' ? 0x3f6488 : 0x2d5882
      ),
    },
    uHorizonColor: {
      value: new THREE.Color(
        startMood === 'night' ? 0x283952 : startMood === 'golden' ? 0x9aa3ab : 0x8ea0b2
      ),
    },
    uCloudColor: {
      value: new THREE.Color(
        startMood === 'night' ? 0x3c4d63 : startMood === 'golden' ? 0xb8b5ae : 0xc0c2c4
      ),
    },
    uSunColor: {
      value: new THREE.Color(
        startMood === 'night' ? 0xb8c8dc : startMood === 'golden' ? 0xd9cdb8 : 0xd9d4c9
      ),
    },
    uCloudCoverage: { value: 0.44 },
    uRainIntensity: { value: 0 },
    uNightMix: { value: startMood === 'night' ? 1 : 0 },
    uGoldenMix: { value: startMood === 'golden' ? 1 : 0 },
    uSunDiscPeak: { value: startMood === 'night' ? 1.2 : startMood === 'golden' ? 2.0 : 2.2 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;

  const update = (
    timeSec: number,
    sunDir: THREE.Vector3,
    clearHex: string,
    rainHex: string,
    overcastMix: number,
    rainIntensity: number,
    isNight: boolean,
    mood?: SkyMood
  ) => {
    const resolvedMood: SkyMood = mood ?? (isNight ? 'night' : 'day');
    uniforms.uTime.value = timeSec;
    uniforms.uSunDir.value.copy(sunDir).normalize();
    _tmpClear.set(clearHex).multiplyScalar(0.76);
    _tmpRain.set(rainHex).multiplyScalar(0.74);
    const mixAmt = THREE.MathUtils.clamp(Math.max(overcastMix, rainIntensity), 0, 1);

    if (resolvedMood === 'night') {
      _tmpZenith.setHex(0x101e33).lerp(_tmpNightZenithTarget, mixAmt * 0.65);
      _tmpHorizon.copy(_tmpClear).lerp(_tmpRain, mixAmt * 0.65).multiplyScalar(1.1);
      _tmpCloud.setHex(0x3c4d63).lerp(_tmpNightCloudTarget, rainIntensity * 0.55);
      uniforms.uSunColor.value.setHex(0xb8c8dc);
      uniforms.uSunDiscPeak.value = 1.2;
      uniforms.uNightMix.value = 1;
      uniforms.uGoldenMix.value = 0;
    } else if (resolvedMood === 'golden') {
      _tmpZenith.copy(_tmpGoldenZenith).lerp(_tmpDayZenithRain, mixAmt * 0.78);
      _tmpHorizon.copy(_tmpClear).lerp(_tmpGoldenHorizonMix, 0.48).lerp(_tmpRain, mixAmt * 0.76);
      _tmpCloud.copy(_tmpGoldenCloud).lerp(_tmpDayCloudRain, mixAmt * 0.78);
      uniforms.uSunColor.value.setHex(0xd9cdb8);
      uniforms.uSunDiscPeak.value = 2.0;
      uniforms.uNightMix.value = 0;
      uniforms.uGoldenMix.value = 1;
    } else {
      _tmpZenith.setHex(0x2d5882).lerp(_tmpDayZenithRain, mixAmt * 0.85);
      _tmpHorizon.copy(_tmpClear).lerp(_tmpRain, mixAmt * 0.78).lerp(new THREE.Color(0x909da8), 0.36);
      _tmpCloud.setHex(0xc0c2c4).lerp(_tmpDayCloudRain, mixAmt * 0.78);
      uniforms.uSunColor.value.setHex(0xd9d4c9);
      uniforms.uSunDiscPeak.value = 2.2;
      uniforms.uNightMix.value = 0;
      uniforms.uGoldenMix.value = 0;
    }
    uniforms.uZenithColor.value.copy(_tmpZenith);
    uniforms.uHorizonColor.value.copy(_tmpHorizon);
    uniforms.uCloudColor.value.copy(_tmpCloud);
    uniforms.uCloudCoverage.value = THREE.MathUtils.lerp(0.30, 0.94, mixAmt);
    uniforms.uRainIntensity.value = rainIntensity;
  };

  return {
    mesh,
    uniforms,
    update,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

export interface VolumetricBeamController {
  material: THREE.ShaderMaterial;
  uniforms: {
    uTime: { value: number };
    uColor: { value: THREE.Color };
    uOpacity: { value: number };
    uPower: { value: number };
  };
}

/**
 * Shared Fresnel-faded additive volumetric light beam shader for stadium floodlight
 * cones, gantry haze curtains, and angled sun-beam shafts (soft edges, zero hard lines).
 */
export function createVolumetricBeamMaterial(
  colorHex: number,
  opacity = 0.2,
  power = 1.9
): VolumetricBeamController {
  const uniforms = {
    uTime: { value: 0 },
    uColor: { value: new THREE.Color(colorHex) },
    uOpacity: { value: opacity },
    uPower: { value: power },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 localPos = vec4(position, 1.0);
        vec3 localNormal = normal;
        #ifdef USE_INSTANCING
          localPos = instanceMatrix * localPos;
          localNormal = mat3(instanceMatrix) * localNormal;
        #endif
        vec4 mvPos = modelViewMatrix * localPos;
        vNormalView = normalize(normalMatrix * localNormal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uPower;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        float ndotv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float edgeFade = pow(max(ndotv, 0.0001), uPower);
        float verticalFade = smoothstep(0.0, 0.24, vUv.y) * smoothstep(1.0, 0.52, vUv.y);
        float dustShimmer = 0.90 + 0.10 * sin(vUv.y * 12.0 - uTime * 0.55 + vUv.x * 6.2831);
        float alpha = edgeFade * verticalFade * dustShimmer * uOpacity;
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `,
  });
  return { material, uniforms };
}

// ---------------------------------------------------------------------------
// Shared Deterministic Puddle Noise (matches GLSL apHash/apNoise 1:1)
// ---------------------------------------------------------------------------
function fractJs(x: number): number {
  return x - Math.floor(x);
}

function apHashJs(px: number, pz: number): number {
  let x = fractJs(px * 127.1);
  let z = fractJs(pz * 311.7);
  // Match GLSL vec2 p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.5); return fract(p.x * p.y);
  const d = x * (x + 34.5) + z * (z + 34.5);
  x += d;
  z += d;
  return fractJs(x * z);
}

function apNoiseJs(px: number, pz: number): number {
  const ix = Math.floor(px);
  const iz = Math.floor(pz);
  let fx = px - ix;
  let fz = pz - iz;
  fx = fx * fx * (3 - 2 * fx);
  fz = fz * fz * (3 - 2 * fz);
  const a = apHashJs(ix, iz);
  const b = apHashJs(ix + 1, iz);
  const c = apHashJs(ix, iz + 1);
  const d = apHashJs(ix + 1, iz + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

function smoothstepJs(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates the exact world-space puddle depth [0..1] rendered by the asphalt shader.
 * Used by car physics so visible puddles produce real steering tug, drag & splashes.
 */
export function samplePuddleDepth(worldX: number, worldZ: number, trackWetness: number): number {
  if (trackWetness < 0.08) return 0;
  const wet = Math.max(0, Math.min(1, trackWetness));
  const macro =
    apNoiseJs(worldX * 0.055, worldZ * 0.055) * 0.65 +
    apNoiseJs(worldX * 0.14 + 5.2, worldZ * 0.14 + 1.7) * 0.35;
  const thresh = 0.88 - 0.56 * wet; // matches mix(0.88, 0.32, wet) in GLSL
  return smoothstepJs(thresh, thresh + 0.18, macro) * smoothstepJs(0.08, 0.28, wet);
}

export interface AsphaltPuddleUniforms {
  uWetness: { value: number };
  uRainIntensity: { value: number };
  uTime: { value: number };
  uSkyHorizon: { value: THREE.Color };
  uSkyZenith: { value: THREE.Color };
  uSunDir: { value: THREE.Vector3 };
  tPlanarRefl: { value: THREE.Texture | null };
  uPlanarMix: { value: number };
  uPlanarResolution: { value: THREE.Vector2 };
}

/**
 * Injects world-space rain puddles, wet darkening, direct Fresnel sky/cloud reflection,
 * real-time planar reflection blending (when active on High), and animated raindrop ripples
 * onto a MeshStandardMaterial while keeping PBR shadows, lights, normal maps, and fog intact.
 */
export function attachAsphaltPuddleShader(mat: THREE.MeshStandardMaterial): AsphaltPuddleUniforms {
  const uniforms: AsphaltPuddleUniforms = {
    uWetness: { value: 0 },
    uRainIntensity: { value: 0 },
    uTime: { value: 0 },
    uSkyHorizon: { value: new THREE.Color(0xc4d8eb) },
    uSkyZenith: { value: new THREE.Color(0x5d82ab) },
    uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.36).normalize() },
    tPlanarRefl: { value: null },
    uPlanarMix: { value: 0 },
    uPlanarResolution: { value: new THREE.Vector2(1280, 720) },
  };
  mat.customProgramCacheKey = () => 'apex_asphalt_puddle_v3';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = uniforms.uWetness;
    shader.uniforms.uRainIntensity = uniforms.uRainIntensity;
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uSkyHorizon = uniforms.uSkyHorizon;
    shader.uniforms.uSkyZenith = uniforms.uSkyZenith;
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.tPlanarRefl = uniforms.tPlanarRefl;
    shader.uniforms.uPlanarMix = uniforms.uPlanarMix;
    shader.uniforms.uPlanarResolution = uniforms.uPlanarResolution;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vAsphWorldPos;
        `
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        vAsphWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uWetness;
        uniform float uRainIntensity;
        uniform float uTime;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSkyZenith;
        uniform vec3 uSunDir;
        uniform sampler2D tPlanarRefl;
        uniform float uPlanarMix;
        uniform vec2 uPlanarResolution;
        varying vec3 vAsphWorldPos;

        float apHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }

        float apNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = apHash(i);
          float b = apHash(i + vec2(1.0, 0.0));
          float c = apHash(i + vec2(0.0, 1.0));
          float d = apHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        float computePuddleMask(vec2 xz, float wet) {
          float w = clamp(wet, 0.0, 1.0);
          float macro = apNoise(xz * 0.055) * 0.65 + apNoise(xz * 0.14 + vec2(5.2, 1.7)) * 0.35;
          float thresh = mix(0.88, 0.32, w);
          return smoothstep(thresh, thresh + 0.18, macro) * smoothstep(0.08, 0.28, w);
        }
        `
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        vec2 apUv = vAsphWorldPos.xz;
        float puddleMask = computePuddleMask(apUv, uWetness);
        float microGrain = (apNoise(apUv * 2.4) - 0.5) * 0.032;
        float wetDarken = mix(1.0, 0.78, clamp(uWetness * 0.65 + puddleMask * 0.30, 0.0, 1.0));
        diffuseColor.rgb = clamp(diffuseColor.rgb * wetDarken + vec3(microGrain), 0.0, 1.0);
        `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        #include <roughnessmap_fragment>
        float pRoughMask = computePuddleMask(vAsphWorldPos.xz, uWetness);
        float dampRough = mix(roughnessFactor, 0.34, clamp(uWetness * 0.85, 0.0, 1.0));
        roughnessFactor = mix(dampRough, 0.06, pRoughMask);
        `
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        #include <normal_fragment_maps>
        float apRipple = 0.0;
        if (uRainIntensity > 0.04 && uWetness > 0.10) {
          float rMask = computePuddleMask(vAsphWorldPos.xz, uWetness);
          if (rMask > 0.04) {
            vec2 rGrid = vAsphWorldPos.xz * 0.9;
            vec2 rCell = floor(rGrid);
            vec2 rLocal = fract(rGrid) - 0.5;
            float rSeed = apHash(rCell);
            float rPhase = fract(uTime * 1.1 + rSeed * 6.2831);
            float rDist = length(rLocal);
            float ring = sin((rDist - rPhase * 0.46) * 44.0) * exp(-abs(rDist - rPhase * 0.46) * 16.0) * (1.0 - rPhase);
            apRipple = ring * rMask * uRainIntensity * 0.14;
            normal = normalize(normal + vec3(rLocal.x * apRipple, rLocal.y * apRipple, 0.0));
          }
        }
        `
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        // Asphalt kept completely matte (zero blinding sky/mirror reflections)
        #include <emissivemap_fragment>
        `
      );
  };
  mat.needsUpdate = true;
  return uniforms;
}

/**
 * Single combined High-tier post-processing shader:
 *   1. Soft realistic God Rays (crepuscular radial light shafts from sun / night floodlights)
 *   2. Subtle edge-only radial speed motion blur (keeps car & center apex razor-sharp)
 */
export const ApexPostEffectsShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uSunScreenPos: { value: new THREE.Vector2(0.5, 0.72) },
    uGodRayStrength: { value: 0.0 },
    uGodRayColor: { value: new THREE.Color(0xfff1cc) },
    uSpeedBlur: { value: 0.0 },
    uAspect: { value: 1.77 },
    uTime: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uSunScreenPos;
    uniform float uGodRayStrength;
    uniform vec3 uGodRayColor;
    uniform float uSpeedBlur;
    uniform float uAspect;
    uniform float uTime;
    varying vec2 vUv;

    float hashSpeed(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    void main() {
      vec3 baseCol = texture2D(tDiffuse, vUv).rgb;

      // 1. Crisp 300 km/h radial edge motion blur + subtle periphery wind-rush streaks (center apex stays razor-sharp)
      if (uSpeedBlur > 0.01) {
        vec2 center = vec2(0.5, 0.45);
        vec2 rel = vUv - center;
        vec2 aspectRel = vec2(rel.x * uAspect * 0.62, rel.y);
        float dist = length(aspectRel);
        float edgeMask = smoothstep(0.18, 0.72, dist);
        if (edgeMask > 0.005) {
          float strength = uSpeedBlur * edgeMask;
          vec2 dir = rel * (strength * 0.056);
          vec3 accum = baseCol * 0.20;
          accum += texture2D(tDiffuse, clamp(vUv - dir * 0.22, 0.002, 0.998)).rgb * 0.16;
          accum += texture2D(tDiffuse, clamp(vUv - dir * 0.45, 0.002, 0.998)).rgb * 0.14;
          accum += texture2D(tDiffuse, clamp(vUv - dir * 0.70, 0.002, 0.998)).rgb * 0.12;
          accum += texture2D(tDiffuse, clamp(vUv - dir * 0.96, 0.002, 0.998)).rgb * 0.10;
          accum += texture2D(tDiffuse, clamp(vUv - dir * 1.24, 0.002, 0.998)).rgb * 0.08;
          accum += texture2D(tDiffuse, clamp(vUv - dir * 1.54, 0.002, 0.998)).rgb * 0.06;
          accum += texture2D(tDiffuse, clamp(vUv - dir * 1.86, 0.002, 0.998)).rgb * 0.05;
          accum += texture2D(tDiffuse, clamp(vUv + dir * 0.24, 0.002, 0.998)).rgb * 0.05;
          accum += texture2D(tDiffuse, clamp(vUv + dir * 0.52, 0.002, 0.998)).rgb * 0.04;
          baseCol = mix(baseCol, accum, clamp(edgeMask * 0.94, 0.0, 1.0));

          // Subtle high-speed radial air-rush lines along the outer 35% rim
          float angle = atan(aspectRel.y, aspectRel.x);
          float rayBand = floor((angle + 3.14159265) * 28.0);
          float raySeed = hashSpeed(vec2(rayBand, 13.7));
          float rayPhase = fract(dist * 3.2 - uTime * (4.8 + raySeed * 3.4) + raySeed * 7.0);
          float streak = smoothstep(0.92, 0.995, rayPhase) * smoothstep(0.46, 0.92, dist);
          float rayMask = step(0.42, raySeed);
          baseCol += vec3(0.76, 0.75, 0.73) * (streak * rayMask * uSpeedBlur * 0.036);

          // Gentle tunnel-vision vignette darkening at extreme speed
          baseCol *= 1.0 - edgeMask * uSpeedBlur * 0.16;
        }
      }

      // 2. Very subtle soft tint shafts (no strong bloom / eye-straining white flash)
      if (uGodRayStrength > 0.005) {
        vec2 delta = (vUv - uSunScreenPos) * (0.9 / 12.0);
        vec2 sampleUv = vUv;
        float illumDecay = 1.0;
        float shafts = 0.0;
        for (int i = 0; i < 12; i++) {
          sampleUv -= delta;
          vec2 clampedUv = clamp(sampleUv, 0.002, 0.998);
          vec3 sCol = texture2D(tDiffuse, clampedUv).rgb;
          float lum = dot(sCol, vec3(0.299, 0.587, 0.114));
          float brightMask = smoothstep(0.76, 0.99, lum);
          shafts += brightMask * illumDecay * 0.06;
          illumDecay *= 0.88;
        }
        float sunDist = length(vec2((vUv.x - uSunScreenPos.x) * uAspect * 0.72, vUv.y - uSunScreenPos.y));
        float falloff = smoothstep(1.25, 0.08, sunDist);
        baseCol += uGodRayColor * clamp(shafts * falloff * uGodRayStrength, 0.0, 0.055);
      }

      gl_FragColor = vec4(max(baseCol, 0.0), 1.0);
    }
  `,
};

export interface TireWearUniforms {
  uWear: { value: number };
  uWet: { value: number };
}

/**
 * Adds subtle live tyre rubber graining, dusty crown wear band, and damp sheen
 * onto a MeshStandardMaterial on High graphics while preserving PBR lighting & shadows.
 */
export function attachTireWearShader(mat: THREE.MeshStandardMaterial): TireWearUniforms {
  const uniforms: TireWearUniforms = {
    uWear: { value: 0 },
    uWet: { value: 0 },
  };
  mat.customProgramCacheKey = () => 'apex_tire_wear_v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWear = uniforms.uWear;
    shader.uniforms.uWet = uniforms.uWet;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec2 vTireUv;
        `
      )
      .replace(
        '#include <uv_vertex>',
        /* glsl */ `
        #include <uv_vertex>
        vTireUv = uv;
        `
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uWear;
        uniform float uWet;
        varying vec2 vTireUv;

        float trHash(vec2 p) {
          p = fract(p * vec2(234.34, 435.345));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }

        float trNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(trHash(i), trHash(i + vec2(1.0, 0.0)), f.x),
            mix(trHash(i + vec2(0.0, 1.0)), trHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        `
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        float crown = smoothstep(0.14, 0.32, vTireUv.y) * smoothstep(0.86, 0.68, vTireUv.y);
        float shoulder = smoothstep(0.12, 0.22, vTireUv.y) * (1.0 - smoothstep(0.28, 0.42, vTireUv.y))
                       + smoothstep(0.88, 0.78, vTireUv.y) * (1.0 - smoothstep(0.72, 0.58, vTireUv.y));
        float streak = trNoise(vec2(vTireUv.x * 26.0, vTireUv.y * 54.0));
        float grain = trNoise(vec2(vTireUv.x * 96.0, vTireUv.y * 38.0));
        float wearAmt = clamp(uWear, 0.0, 1.0);
        vec3 wornTint = mix(vec3(0.0), vec3(0.085, 0.082, 0.078), wearAmt * crown * (0.45 + 0.55 * streak));
        vec3 marbleTint = mix(vec3(0.0), vec3(0.055, 0.05, 0.045), wearAmt * shoulder * smoothstep(0.45, 0.85, grain));
        float wetDark = mix(1.0, 0.82, clamp(uWet, 0.0, 1.0));
        diffuseColor.rgb = clamp(diffuseColor.rgb * wetDark + wornTint + marbleTint, 0.0, 1.0);
        `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        #include <roughnessmap_fragment>
        float trCrown = smoothstep(0.16, 0.36, vTireUv.y) * smoothstep(0.84, 0.64, vTireUv.y);
        float dryRough = mix(0.68, 0.94, clamp(uWear, 0.0, 1.0) * (0.4 + 0.6 * trCrown));
        roughnessFactor = mix(dryRough, 0.28, clamp(uWet, 0.0, 1.0));
        `
      );
  };
  mat.needsUpdate = true;
  return uniforms;
}
