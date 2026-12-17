import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { TEAMS } from '../data/teamsAndCircuits';
import { computeTeamAdminDerivedSpecs } from '../data/teamAdminPresets';
import { TeamAdminConfig, TireCompound } from '../types/game';
import { createProceduralTextures } from '../engine/textures';
import { buildF1CarModel, F1CarRig } from '../engine/carModel';
import { detectSoftwareWebGL } from '../engine/RaceEngine';

interface GarageViewportProps {
  teamId: string;
  compound: TireCompound;
  driverNumber?: number;
  teamAdminConfig?: TeamAdminConfig;
  forceCustomPreview?: boolean;
}

export default function GarageViewport({
  teamId,
  compound,
  driverNumber,
  teamAdminConfig,
  forceCustomPreview = false,
}: GarageViewportProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const carRef = useRef<F1CarRig | null>(null);
  const texturesRef = useRef<ReturnType<typeof createProceduralTextures> | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.25));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.BasicShadowMap;
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0d11);
    scene.fog = new THREE.FogExp2(0x0b0d11, 0.032);
    sceneRef.current = scene;

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      42,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      120
    );
    camera.position.set(4.5, 1.85, 5.2);
    camera.lookAt(0, 0.45, -0.15);

    // 3-Point Studio Lighting
    const hemi = new THREE.HemisphereLight(0xb8d4ff, 0x161922, 0.68);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff4e0, 2.1);
    keyLight.position.set(5, 7, 5);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(512, 512);
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.15);
    rimLight.position.set(-5, 3, -6);
    scene.add(rimLight);

    // Showroom Floor & Turntable Pedestal
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0e1117,
      roughness: 0.45,
      metalness: 0.35,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const pedestalGeo = new THREE.CylinderGeometry(3.4, 3.6, 0.14, 48);
    const pedestalMat = new THREE.MeshStandardMaterial({
      color: 0x171c26,
      roughness: 0.28,
      metalness: 0.65,
    });
    const pedestal = new THREE.Mesh(pedestalGeo, pedestalMat);
    pedestal.position.y = 0.07;
    pedestal.receiveShadow = true;
    scene.add(pedestal);

    const ringGeo = new THREE.RingGeometry(3.32, 3.4, 64);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xe10600,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.145;
    scene.add(ring);

    const textures = createProceduralTextures(renderer.capabilities.getMaxAnisotropy());
    texturesRef.current = textures;

    const baseTeam = TEAMS.find((t) => t.id === teamId) ?? TEAMS[0];
    const effectiveAdmin =
      teamAdminConfig && (forceCustomPreview || teamAdminConfig.useCustomCarInRaces)
        ? teamAdminConfig
        : undefined;
    const derived = effectiveAdmin
      ? computeTeamAdminDerivedSpecs(
          forceCustomPreview ? { ...effectiveAdmin, useCustomCarInRaces: true } : effectiveAdmin,
          baseTeam
        )
      : null;
    const rig = buildF1CarModel(
      derived ? derived.effectiveTeam : baseTeam,
      textures,
      compound,
      driverNumber,
      effectiveAdmin?.build,
      effectiveAdmin?.setup
    );
    rig.root.position.y = 0.14;
    scene.add(rig.root);
    carRef.current = rig;

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const onResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / Math.max(1, container.clientHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener('resize', onResize);
    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(container);

    let frameId = 0;
    let disposed = false;
    let contextLost = false;
    let lastTime = performance.now();

    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
      lastTime = performance.now();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (!document.hidden && !contextLost) {
        if (carRef.current) {
          carRef.current.root.rotation.y += dt * 0.28;
          carRef.current.setDrsOpen(Math.sin(now * 0.0012) > 0.35, dt);
        }
        renderer.render(scene, camera);
      }

      if (isSoftwareGl && !document.hidden && !contextLost) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      window.removeEventListener('resize', onResize);
      resizeObserver.disconnect();
      carRef.current?.dispose();
      textures.dispose();
      floorMat.dispose();
      floor.geometry.dispose();
      pedestalGeo.dispose();
      pedestalMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Swap car livery or 3D aero build when team or Team Admin spec changes
  const adminVisualKey =
    teamAdminConfig && (forceCustomPreview || teamAdminConfig.useCustomCarInRaces)
      ? JSON.stringify({
          use: forceCustomPreview || teamAdminConfig.useCustomCarInRaces,
          short: teamAdminConfig.customShortName,
          p: teamAdminConfig.primaryColor,
          s: teamAdminConfig.secondaryColor,
          a: teamAdminConfig.accentColor,
          b: teamAdminConfig.build,
          fw: teamAdminConfig.setup.frontWingAngle,
          rw: teamAdminConfig.setup.rearWingAngle,
          frh: teamAdminConfig.setup.frontRideHeightMm,
          rrh: teamAdminConfig.setup.rearRideHeightMm,
        })
      : '';

  useEffect(() => {
    const scene = sceneRef.current;
    const textures = texturesRef.current;
    if (!scene || !textures) return;

    const prevRot = carRef.current ? carRef.current.root.rotation.y : 0;
    if (carRef.current) {
      scene.remove(carRef.current.root);
      carRef.current.dispose();
    }
    const nextBaseTeam = TEAMS.find((t) => t.id === teamId) ?? TEAMS[0];
    const effectiveAdmin =
      teamAdminConfig && (forceCustomPreview || teamAdminConfig.useCustomCarInRaces)
        ? teamAdminConfig
        : undefined;
    const derived = effectiveAdmin
      ? computeTeamAdminDerivedSpecs(
          forceCustomPreview ? { ...effectiveAdmin, useCustomCarInRaces: true } : effectiveAdmin,
          nextBaseTeam
        )
      : null;

    const nextRig = buildF1CarModel(
      derived ? derived.effectiveTeam : nextBaseTeam,
      textures,
      compound,
      driverNumber,
      effectiveAdmin?.build,
      effectiveAdmin?.setup
    );
    nextRig.root.position.y = 0.14;
    nextRig.root.rotation.y = prevRot;
    scene.add(nextRig.root);
    carRef.current = nextRig;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId, driverNumber, adminVisualKey]);

  useEffect(() => {
    carRef.current?.setTireCompound(compound);
  }, [compound]);

  return <div ref={mountRef} className="w-full h-full" />;
}
