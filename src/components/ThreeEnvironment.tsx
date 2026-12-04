import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CorridorInfo, Invoice, InvoiceStatus } from "../types";

export type CameraPreset = "overview" | "colombo" | "escrow" | "global";

interface ThreeEnvironmentProps {
  invoices: Invoice[];
  corridors: Record<string, CorridorInfo>;
  selectedId: string | null;
  onSelectInvoice: (id: string) => void;
  cameraPreset: CameraPreset;
  autoRotate: boolean;
  pulseCount: number;
}

const STATUS_COLORS: Record<InvoiceStatus, number> = {
  Draft: 0x94a3b8,
  Minted: 0x38bdf8,
  Funded: 0xf59e0b,
  Repaid: 0x10b981,
  Refunded: 0xf43f5e,
};

const COLOMBO = { lat: 6.9271, lng: 79.8612 };
const GLOBE_RADIUS = 2.6;

function latLngToVec3(lat: number, lng: number, radius: number): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lng + 180) * (Math.PI / 180);
  const x = -radius * Math.sin(phi) * Math.cos(theta);
  const z = radius * Math.sin(phi) * Math.sin(theta);
  const y = radius * Math.cos(phi);
  return new THREE.Vector3(x, y, z);
}

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  overview: { pos: [-3.4, 2.5, 6.4], target: [0.4, 0.1, 0] },
  colombo: { pos: [1.4, 1.4, 4.8], target: [0.3, 0.3, 1.5] },
  escrow: { pos: [-4.2, 2.2, 3.6], target: [-2.4, 0.8, 0.6] },
  global: { pos: [0, 5.2, 7.6], target: [0, 0, 0] },
};

export const ThreeEnvironment: React.FC<ThreeEnvironmentProps> = ({
  invoices,
  corridors,
  selectedId,
  onSelectInvoice,
  cameraPreset,
  autoRotate,
  pulseCount,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const invoiceGroupRef = useRef<THREE.Group | null>(null);
  const clickableMeshesRef = useRef<THREE.Mesh[]>([]);
  const pulseWavesRef = useRef<THREE.Mesh[]>([]);
  const arcTravelersRef = useRef<{ mesh: THREE.Mesh; curve: THREE.QuadraticBezierCurve3; speed: number; offset: number }[]>([]);
  const onSelectRef = useRef(onSelectInvoice);
  onSelectRef.current = onSelectInvoice;

  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;

  const targetCamRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);

  // Trigger camera transition on preset change
  useEffect(() => {
    const p = CAMERA_PRESETS[cameraPreset];
    targetCamRef.current = {
      pos: new THREE.Vector3(...p.pos),
      target: new THREE.Vector3(...p.target),
    };
  }, [cameraPreset]);

  // Trigger shockwave pulse on transaction events
  useEffect(() => {
    if (pulseCount === 0 || !invoiceGroupRef.current) return;
    const waveGeo = new THREE.RingGeometry(0.15, 0.24, 48);
    const waveMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
    });
    const wave = new THREE.Mesh(waveGeo, waveMat);
    wave.position.set(-2.4, 0.8, 0.6);
    wave.lookAt(0, 2, 5);
    wave.userData = { age: 0 };
    invoiceGroupRef.current.parent?.add(wave);
    pulseWavesRef.current.push(wave);
  }, [pulseCount]);

  // Initialize Three.js Scene once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x040814, 0.045);

    const camera = new THREE.PerspectiveCamera(48, container.clientWidth / container.clientHeight, 0.1, 100);
    camera.position.set(-3.4, 2.5, 6.4);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance = 3.2;
    controls.maxDistance = 13;
    controls.target.set(0.4, 0.1, 0);

    // Lighting
    const ambient = new THREE.AmbientLight(0x64748b, 1.3);
    scene.add(ambient);

    const keyLight = new THREE.PointLight(0x38bdf8, 4.5, 22);
    keyLight.position.set(4, 5, 6);
    scene.add(keyLight);

    const goldLight = new THREE.PointLight(0xf59e0b, 3.2, 18);
    goldLight.position.set(-4, 2.5, 3);
    scene.add(goldLight);

    const emeraldLight = new THREE.PointLight(0x10b981, 2.5, 16);
    emeraldLight.position.set(0, -4, 4);
    scene.add(emeraldLight);

    // Starfield particles
    const starCount = 1200;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      starPositions[i * 3] = (Math.random() - 0.5) * 42;
      starPositions[i * 3 + 1] = (Math.random() - 0.5) * 32;
      starPositions[i * 3 + 2] = (Math.random() - 0.5) * 42;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({ color: 0x7dd3fc, size: 0.055, transparent: true, opacity: 0.65 });
    const stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    // Cyber Floor Grid
    const grid = new THREE.GridHelper(24, 36, 0x1e3a8a, 0x0f172a);
    grid.position.y = -3.35;
    scene.add(grid);

    // World Group (Globe + Trade Arcs + Invoice Crystals)
    const worldGroup = new THREE.Group();
    // Orient globe so Sri Lanka faces toward the camera nicely
    worldGroup.rotation.y = -2.4;
    scene.add(worldGroup);

    // Inner dark ocean sphere
    const globeGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 48, 48);
    const globeMat = new THREE.MeshPhongMaterial({
      color: 0x071330,
      emissive: 0x040b1d,
      shininess: 35,
      transparent: true,
      opacity: 0.92,
    });
    const globe = new THREE.Mesh(globeGeo, globeMat);
    worldGroup.add(globe);

    // Holographic wireframe shell
    const wireGeo = new THREE.SphereGeometry(GLOBE_RADIUS + 0.015, 28, 28);
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x1d4ed8,
      wireframe: true,
      transparent: true,
      opacity: 0.22,
    });
    worldGroup.add(new THREE.Mesh(wireGeo, wireMat));

    // Atmosphere rim ring
    const haloGeo = new THREE.RingGeometry(GLOBE_RADIUS + 0.15, GLOBE_RADIUS + 0.22, 64);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.25,
      side: THREE.DoubleSide,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.rotation.x = Math.PI / 2.2;
    worldGroup.add(halo);

    // Colombo Beacon
    const colomboPos = latLngToVec3(COLOMBO.lat, COLOMBO.lng, GLOBE_RADIUS + 0.05);
    const beaconGeo = new THREE.SphereGeometry(0.11, 20, 20);
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
    const colomboBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    colomboBeacon.position.copy(colomboPos);
    worldGroup.add(colomboBeacon);

    const beaconRingGeo = new THREE.RingGeometry(0.15, 0.21, 32);
    const beaconRingMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const beaconRing = new THREE.Mesh(beaconRingGeo, beaconRingMat);
    beaconRing.position.copy(colomboPos);
    beaconRing.lookAt(colomboPos.clone().multiplyScalar(2));
    worldGroup.add(beaconRing);

    // Dynamic Invoice & Arcs Group inside worldGroup
    const invoiceGroup = new THREE.Group();
    worldGroup.add(invoiceGroup);
    invoiceGroupRef.current = invoiceGroup;

    // Cardano Aiken Escrow Core (left-side floating gyroscopic vault)
    const escrowCore = new THREE.Group();
    escrowCore.position.set(-2.4, 0.8, 0.6);
    scene.add(escrowCore);

    const coreCrystal = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.42, 0),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.8,
        metalness: 0.4,
        roughness: 0.15,
        flatShading: true,
      })
    );
    escrowCore.add(coreCrystal);

    const ring1 = new THREE.Mesh(
      new THREE.TorusGeometry(0.68, 0.022, 16, 64),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 })
    );
    const ring2 = new THREE.Mesh(
      new THREE.TorusGeometry(0.84, 0.018, 16, 64),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.75 })
    );
    const ring3 = new THREE.Mesh(
      new THREE.TorusGeometry(1.0, 0.014, 16, 64),
      new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.6 })
    );
    ring2.rotation.x = Math.PI / 3;
    ring3.rotation.y = Math.PI / 2.5;
    escrowCore.add(ring1, ring2, ring3);

    // Raycaster for clicking 3D Invoice Crystals
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let hoveredMesh: THREE.Mesh | null = null;

    const onPointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableMeshesRef.current, false);
      if (hits.length > 0) {
        hoveredMesh = hits[0].object as THREE.Mesh;
        renderer.domElement.style.cursor = "pointer";
      } else {
        hoveredMesh = null;
        renderer.domElement.style.cursor = "grab";
      }
    };

    const onClick = (e: MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableMeshesRef.current, false);
      if (hits.length > 0) {
        const invId = hits[0].object.userData.invoiceId;
        if (invId) onSelectRef.current(invId);
      }
    };

    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("click", onClick);

    const onResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener("resize", onResize);

    // Animation Loop
    let frameId = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      frameId = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();

      if (autoRotateRef.current) {
        worldGroup.rotation.y += 0.0018;
      }

      stars.rotation.y = t * 0.015;
      halo.rotation.z = t * 0.12;

      // Escrow core gyroscopic rotation
      coreCrystal.rotation.y = t * 0.8;
      coreCrystal.rotation.x = Math.sin(t * 0.5) * 0.25;
      ring1.rotation.x = t * 0.7;
      ring1.rotation.y = t * 0.4;
      ring2.rotation.y = -t * 0.6;
      ring2.rotation.z = t * 0.35;
      ring3.rotation.x = -t * 0.5;
      ring3.rotation.z = -t * 0.4;
      escrowCore.position.y = 0.8 + Math.sin(t * 1.4) * 0.08;

      // Pulse Colombo beacon ring
      const s = 1 + Math.sin(t * 3.2) * 0.25;
      beaconRing.scale.set(s, s, 1);

      // Animate invoice crystals
      for (const mesh of clickableMeshesRef.current) {
        mesh.rotation.y += 0.02;
        const isSelected = mesh.userData.selected;
        const isHovered = mesh === hoveredMesh;
        const targetScale = isSelected ? 1.55 : isHovered ? 1.35 : 1.0;
        mesh.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), 0.12);
      }

      // Animate travelers along trade arcs
      for (const tr of arcTravelersRef.current) {
        const u = (t * tr.speed + tr.offset) % 1;
        const pt = tr.curve.getPoint(u);
        tr.mesh.position.copy(pt);
      }

      // Animate shockwave rings
      for (let i = pulseWavesRef.current.length - 1; i >= 0; i--) {
        const w = pulseWavesRef.current[i];
        w.userData.age += 0.025;
        const scale = 1 + w.userData.age * 12;
        w.scale.set(scale, scale, 1);
        (w.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - w.userData.age);
        if (w.userData.age >= 1) {
          scene.remove(w);
          w.geometry.dispose();
          (w.material as THREE.Material).dispose();
          pulseWavesRef.current.splice(i, 1);
        }
      }

      // Smooth camera preset transition
      if (targetCamRef.current) {
        camera.position.lerp(targetCamRef.current.pos, 0.06);
        controls.target.lerp(targetCamRef.current.target, 0.06);
        if (camera.position.distanceTo(targetCamRef.current.pos) < 0.05) {
          targetCamRef.current = null;
        }
      }

      controls.update();
      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener("resize", onResize);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("click", onClick);
      controls.dispose();
      renderer.dispose();
      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Rebuild invoice arcs and 3D crystals whenever invoices or selection change
  useEffect(() => {
    const group = invoiceGroupRef.current;
    if (!group) return;

    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
    }
    clickableMeshesRef.current = [];
    arcTravelersRef.current = [];

    const startVec = latLngToVec3(COLOMBO.lat, COLOMBO.lng, GLOBE_RADIUS + 0.04);

    invoices.forEach((inv, idx) => {
      const corridor = corridors[inv.corridor] || { lat: 53.55, lng: 9.99 };
      const endVec = latLngToVec3(corridor.lat, corridor.lng, GLOBE_RADIUS + 0.04);

      const mid = startVec.clone().add(endVec).multiplyScalar(0.5);
      const dist = startVec.distanceTo(endVec);
      mid.normalize().multiplyScalar(GLOBE_RADIUS + 0.45 + dist * 0.32 + (idx % 3) * 0.14);

      const curve = new THREE.QuadraticBezierCurve3(startVec, mid, endVec);
      const color = STATUS_COLORS[inv.status] ?? 0x38bdf8;

      // Glowing arc tube
      const tubeGeo = new THREE.TubeGeometry(curve, 36, inv.id === selectedId ? 0.022 : 0.012, 8, false);
      const tubeMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: inv.id === selectedId ? 0.95 : 0.45,
      });
      group.add(new THREE.Mesh(tubeGeo, tubeMat));

      // Destination city marker
      const destDot = new THREE.Mesh(
        new THREE.SphereGeometry(0.06, 12, 12),
        new THREE.MeshBasicMaterial({ color })
      );
      destDot.position.copy(endVec);
      group.add(destDot);

      // Interactive 3D Invoice Crystal at peak of arc
      const peakPos = curve.getPoint(0.5);
      const crystal = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.14, 0),
        new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: inv.id === selectedId ? 0.95 : 0.45,
          metalness: 0.3,
          roughness: 0.2,
          flatShading: true,
        })
      );
      crystal.position.copy(peakPos);
      crystal.userData = { invoiceId: inv.id, selected: inv.id === selectedId };
      group.add(crystal);
      clickableMeshesRef.current.push(crystal);

      // Traveling data packet along the trade arc
      const traveler = new THREE.Mesh(
        new THREE.SphereGeometry(0.045, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      group.add(traveler);
      arcTravelersRef.current.push({
        mesh: traveler,
        curve,
        speed: inv.status === "Funded" ? 0.26 : inv.status === "Minted" ? 0.18 : 0.12,
        offset: (idx * 0.23) % 1,
      });
    });
  }, [invoices, corridors, selectedId]);

  return <div ref={mountRef} className="canvas-stage" />;
};
