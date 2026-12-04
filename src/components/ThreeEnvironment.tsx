import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Invoice, InvoiceStatus } from "../types";

export type CameraPreset = "overview" | "colombo" | "escrow" | "global";
export type SceneTheme = "dark" | "light";

export interface CalloutScreenPos {
  x: number;
  y: number;
  visible: boolean;
}

interface ThreeEnvironmentProps {
  invoices: Invoice[];
  selectedId: string | null;
  onSelectInvoice: (id: string) => void;
  onCalloutMove?: (pos: CalloutScreenPos) => void;
  cameraPreset: CameraPreset;
  autoRotate: boolean;
  pulseCount: number;
  theme: SceneTheme;
}

const STATUS_COLORS: Record<InvoiceStatus, number> = {
  Draft: 0x94a3b8,
  Minted: 0x38bdf8,
  Funded: 0xf59e0b,
  Repaid: 0x10b981,
  Refunded: 0xf43f5e,
};

// Deterministic city block slots around the central Cardano Escrow Vault (0,0)
export const BUILDING_SLOTS: { x: number; z: number; w: number; d: number; baseH: number }[] = [
  { x: -3.6, z: 2.8, w: 1.5, d: 1.5, baseH: 3.2 },
  { x: 3.6, z: 2.8, w: 1.6, d: 1.4, baseH: 2.8 },
  { x: -3.8, z: -2.8, w: 1.7, d: 1.5, baseH: 3.8 },
  { x: 3.8, z: -2.8, w: 1.5, d: 1.6, baseH: 2.6 },
  { x: 0.0, z: 4.4, w: 1.8, d: 1.4, baseH: 3.0 },
  { x: -6.8, z: 0.2, w: 1.5, d: 1.7, baseH: 3.4 },
  { x: 6.8, z: -0.2, w: 1.6, d: 1.5, baseH: 3.1 },
  { x: 0.0, z: -4.6, w: 1.7, d: 1.5, baseH: 3.5 },
  { x: -6.8, z: 3.4, w: 1.4, d: 1.4, baseH: 2.4 },
  { x: 6.8, z: 3.4, w: 1.5, d: 1.4, baseH: 2.9 },
];

// Supports unlimited invoices by expanding into outer city grid rings beyond slot 10
export function getBuildingSlot(idx: number): { x: number; z: number; w: number; d: number; baseH: number } {
  if (idx < BUILDING_SLOTS.length) return BUILDING_SLOTS[idx];
  const extra = idx - BUILDING_SLOTS.length;
  const ring = Math.floor(extra / 12) + 1;
  const posInRing = extra % 12;
  const step = 3.2;
  const radius = 8.2 + ring * 2.8;
  const angle = (posInRing / 12) * Math.PI * 2;
  return {
    x: Math.round((Math.cos(angle) * radius) * 10) / 10,
    z: Math.round((Math.sin(angle) * radius) * 10) / 10,
    w: 1.45,
    d: 1.45,
    baseH: 2.3 + ((extra * 7) % 15) / 10,
  };
}

function disposeObjectTree(group: THREE.Group) {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      const mesh = obj as THREE.Mesh | THREE.LineSegments;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => {
          const std = m as THREE.MeshStandardMaterial;
          if (std.map) std.map.dispose();
          m.dispose();
        });
      } else if (mat) {
        const std = mat as THREE.MeshStandardMaterial;
        if (std.map) std.map.dispose();
        mat.dispose();
      }
    });
  }
}

const CAMERA_PRESETS: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  overview: { pos: [8.5, 7.2, 9.8], target: [0.5, 1.0, 0] },
  colombo: { pos: [-7.5, 4.2, 8.2], target: [0, 1.4, 0] },
  escrow: { pos: [3.8, 3.6, 4.6], target: [0, 1.8, 0] },
  global: { pos: [0.2, 13.5, 10.5], target: [0, 0, 0] },
};

function createWindowTexture(isDark: boolean, accentHex: number): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = isDark ? "#0b1630" : "#dbe4f0";
  ctx.fillRect(0, 0, 128, 256);

  const accentColor = "#" + new THREE.Color(accentHex).getHexString();
  const cols = 6;
  const rows = 14;
  const padX = 6;
  const padY = 5;
  const w = (128 - padX * (cols + 1)) / cols;
  const h = (256 - padY * (rows + 1)) / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const lit = Math.random() > 0.38;
      if (isDark) {
        ctx.fillStyle = lit ? (Math.random() > 0.72 ? accentColor : "#7dd3fc") : "#132347";
        ctx.globalAlpha = lit ? 0.78 : 0.85;
      } else {
        ctx.fillStyle = lit ? "#7496bd" : "#9db4cf";
        ctx.globalAlpha = 0.88;
      }
      ctx.fillRect(padX + c * (w + padX), padY + r * (h + padY), w, h);
    }
  }
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export const ThreeEnvironment: React.FC<ThreeEnvironmentProps> = ({
  invoices,
  selectedId,
  onSelectInvoice,
  onCalloutMove,
  cameraPreset,
  autoRotate,
  pulseCount,
  theme,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cityGroupRef = useRef<THREE.Group | null>(null);
  const invoiceGroupRef = useRef<THREE.Group | null>(null);
  const clickableMeshesRef = useRef<THREE.Mesh[]>([]);
  const pulseWavesRef = useRef<THREE.Mesh[]>([]);
  const selectedTopVecRef = useRef<THREE.Vector3 | null>(null);

  const onSelectRef = useRef(onSelectInvoice);
  onSelectRef.current = onSelectInvoice;

  const onCalloutMoveRef = useRef(onCalloutMove);
  onCalloutMoveRef.current = onCalloutMove;

  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;

  const targetCamRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);

  useEffect(() => {
    const p = CAMERA_PRESETS[cameraPreset];
    targetCamRef.current = {
      pos: new THREE.Vector3(...p.pos),
      target: new THREE.Vector3(...p.target),
    };
  }, [cameraPreset]);

  useEffect(() => {
    if (pulseCount === 0 || !sceneRef.current) return;
    const waveGeo = new THREE.RingGeometry(0.4, 0.58, 48);
    const waveMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
    });
    const wave = new THREE.Mesh(waveGeo, waveMat);
    wave.rotation.x = -Math.PI / 2;
    wave.position.set(0, 0.25, 0);
    wave.userData = { age: 0 };
    sceneRef.current.add(wave);
    pulseWavesRef.current.push(wave);
  }, [pulseCount]);

  // Rebuild static city environment when theme changes
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isDark = theme === "dark";
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(isDark ? 0x050b1a : 0xdde7f3);
    scene.fog = new THREE.FogExp2(isDark ? 0x050b1a : 0xdde7f3, isDark ? 0.024 : 0.016);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(44, container.clientWidth / container.clientHeight, 0.1, 120);
    camera.position.set(8.5, 7.2, 9.8);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = isDark ? 1.2 : 1.05;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance = 4.5;
    controls.maxDistance = 24;
    controls.maxPolarAngle = Math.PI / 2.12;
    controls.target.set(0.5, 1.0, 0);

    // Lighting
    const hemi = new THREE.HemisphereLight(isDark ? 0x38bdf8 : 0xffffff, isDark ? 0x091024 : 0x94a3b8, isDark ? 0.9 : 1.15);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(isDark ? 0x7dd3fc : 0xfff7ed, isDark ? 1.4 : 1.85);
    sun.position.set(12, 18, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 2048;
    sun.shadow.mapSize.height = 2048;
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 45;
    const d = 14;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    scene.add(sun);

    const coreLight = new THREE.PointLight(0x38bdf8, isDark ? 4.2 : 1.5, 16);
    coreLight.position.set(0, 3.6, 0);
    scene.add(coreLight);

    const cityGroup = new THREE.Group();
    scene.add(cityGroup);
    cityGroupRef.current = cityGroup;

    // Ground Base
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(46, 46),
      new THREE.MeshStandardMaterial({
        color: isDark ? 0x071024 : 0xc5d2e2,
        roughness: 0.85,
        metalness: isDark ? 0.25 : 0.05,
      })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    cityGroup.add(ground);

    // Subtle city grid lines
    const grid = new THREE.GridHelper(40, 40, isDark ? 0x1e3a8a : 0x94a3b8, isDark ? 0x0d1a38 : 0xb0c0d4);
    grid.position.y = 0.01;
    cityGroup.add(grid);

    // Major Avenues (X and Z roads)
    const roadMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x0b1736 : 0x475569,
      roughness: 0.7,
    });
    const roadPositions = [-5.3, -1.8, 1.8, 5.3];
    roadPositions.forEach((pos) => {
      const roadX = new THREE.Mesh(new THREE.BoxGeometry(32, 0.025, 1.05), roadMat);
      roadX.position.set(0, 0.012, pos);
      roadX.receiveShadow = true;
      cityGroup.add(roadX);

      const roadZ = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.025, 32), roadMat);
      roadZ.position.set(pos, 0.013, 0);
      roadZ.receiveShadow = true;
      cityGroup.add(roadZ);
    });

    // Moving liquidity light-streams along avenues
    const trafficPulses: { mesh: THREE.Mesh; axis: "x" | "z"; lane: number; speed: number; dir: number; offset: number }[] = [];
    const pulseGeo = new THREE.BoxGeometry(0.45, 0.05, 0.12);
    for (let i = 0; i < 18; i++) {
      const axis = i % 2 === 0 ? "x" : "z";
      const lane = roadPositions[i % roadPositions.length] + (i % 3 === 0 ? 0.22 : -0.22);
      const color = i % 3 === 0 ? 0xf59e0b : i % 2 === 0 ? 0x38bdf8 : 0x10b981;
      const m = new THREE.Mesh(pulseGeo, new THREE.MeshBasicMaterial({ color }));
      if (axis === "z") m.rotation.y = Math.PI / 2;
      m.position.y = 0.05;
      cityGroup.add(m);
      trafficPulses.push({
        mesh: m,
        axis,
        lane,
        speed: 2.4 + (i % 4) * 0.6,
        dir: i % 2 === 0 ? 1 : -1,
        offset: (i * 3.1) % 28,
      });
    }

    // Surrounding Architectural Skyline (filler city blocks)
    const fillerTex = createWindowTexture(isDark, 0x38bdf8);
    const fillerMat = new THREE.MeshStandardMaterial({
      map: fillerTex,
      color: isDark ? 0x64748b : 0xe2e8f0,
      roughness: 0.45,
      metalness: isDark ? 0.4 : 0.15,
    });

    const fillerCoords: [number, number, number, number, number][] = [
      [-9.5, -7.2, 2.2, 2.0, 4.5],
      [-9.5, -3.6, 1.9, 2.2, 3.1],
      [-9.5, 3.6, 2.1, 1.8, 3.9],
      [-9.5, 7.2, 2.0, 2.2, 2.5],
      [9.5, -7.2, 2.2, 2.0, 5.1],
      [9.5, -3.6, 1.8, 2.0, 3.6],
      [9.5, 3.6, 2.0, 2.2, 4.2],
      [9.5, 7.2, 2.2, 1.9, 2.8],
      [-3.6, -7.4, 2.0, 1.8, 4.8],
      [3.6, -7.4, 2.1, 1.9, 4.0],
      [-3.6, 7.4, 1.9, 1.8, 3.3],
      [3.6, 7.4, 2.0, 2.0, 3.7],
      [0, -8.5, 2.2, 1.8, 5.4],
      [0, 8.5, 2.1, 1.8, 3.2],
      [-12.5, 0, 2.2, 2.4, 4.7],
      [12.5, 0, 2.4, 2.2, 5.0],
    ];

    fillerCoords.forEach(([x, z, w, d, h]) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), fillerMat);
      b.position.set(x, h / 2, z);
      b.castShadow = true;
      b.receiveShadow = true;
      cityGroup.add(b);

      // Rooftop cap
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(w * 0.72, 0.25, d * 0.72),
        new THREE.MeshStandardMaterial({ color: isDark ? 0x1e293b : 0xcbd5e1 })
      );
      cap.position.set(x, h + 0.125, z);
      cityGroup.add(cap);
    });

    // Stylized Green Trees along plazas
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033 });
    const leafMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x059669 : 0x16a34a, roughness: 0.8 });
    const treeCoords: [number, number][] = [
      [-1.1, 1.1], [1.1, 1.1], [-1.1, -1.1], [1.1, -1.1],
      [-2.6, 4.2], [2.6, 4.2], [-4.8, 1.1], [4.8, -1.1],
    ];
    treeCoords.forEach(([tx, tz]) => {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.35, 6), trunkMat);
      trunk.position.set(tx, 0.175, tz);
      const crown = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.65, 7), leafMat);
      crown.position.set(tx, 0.62, tz);
      crown.castShadow = true;
      cityGroup.add(trunk, crown);
    });

    // Central Cardano Aiken Escrow Vault Tower (0, 0)
    const plaza = new THREE.Mesh(
      new THREE.CylinderGeometry(1.45, 1.55, 0.16, 8),
      new THREE.MeshStandardMaterial({
        color: isDark ? 0x0f172a : 0xe2e8f0,
        metalness: 0.4,
        roughness: 0.3,
      })
    );
    plaza.position.set(0, 0.08, 0);
    plaza.receiveShadow = true;
    cityGroup.add(plaza);

    const vaultTex = createWindowTexture(isDark, 0x38bdf8);
    const vaultTower = new THREE.Mesh(
      new THREE.CylinderGeometry(0.75, 0.95, 2.4, 8),
      new THREE.MeshStandardMaterial({
        map: vaultTex,
        color: isDark ? 0x38bdf8 : 0x93c5fd,
        emissive: isDark ? 0x0284c7 : 0x000000,
        emissiveIntensity: 0.35,
        metalness: 0.5,
        roughness: 0.2,
      })
    );
    vaultTower.position.set(0, 1.35, 0);
    vaultTower.castShadow = true;
    cityGroup.add(vaultTower);

    // Floating Cardano Gyro Core above the Vault Tower
    const escrowCore = new THREE.Group();
    escrowCore.position.set(0, 3.35, 0);
    cityGroup.add(escrowCore);

    const coreCrystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.38, 0),
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.85,
        metalness: 0.3,
        roughness: 0.15,
        flatShading: true,
      })
    );
    escrowCore.add(coreCrystal);

    const ring1 = new THREE.Mesh(
      new THREE.TorusGeometry(0.62, 0.025, 12, 48),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 })
    );
    const ring2 = new THREE.Mesh(
      new THREE.TorusGeometry(0.78, 0.02, 12, 48),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.75 })
    );
    ring2.rotation.x = Math.PI / 3;
    escrowCore.add(ring1, ring2);

    // Invoice Buildings Group
    const invoiceGroup = new THREE.Group();
    cityGroup.add(invoiceGroup);
    invoiceGroupRef.current = invoiceGroup;

    // Raycaster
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

    let frameId = 0;
    const clock = new THREE.Clock();
    const projVec = new THREE.Vector3();

    const animate = () => {
      frameId = requestAnimationFrame(animate);
      const dt = clock.getDelta();
      const t = clock.getElapsedTime();

      if (autoRotateRef.current) {
        cityGroup.rotation.y += 0.0012;
      }

      // Escrow core spin
      coreCrystal.rotation.y = t * 0.9;
      ring1.rotation.x = t * 0.8;
      ring1.rotation.y = t * 0.4;
      ring2.rotation.y = -t * 0.7;
      escrowCore.position.y = 3.35 + Math.sin(t * 1.6) * 0.08;

      // Traffic light pulses along roads
      for (const tr of trafficPulses) {
        const travel = ((t * tr.speed + tr.offset) % 28) - 14;
        const pos = travel * tr.dir;
        if (tr.axis === "x") {
          tr.mesh.position.x = pos;
          tr.mesh.position.z = tr.lane;
        } else {
          tr.mesh.position.z = pos;
          tr.mesh.position.x = tr.lane;
        }
      }

      // Hover highlight
      for (const m of clickableMeshesRef.current) {
        const s = m === hoveredMesh && !m.userData.selected ? 1.03 : 1.0;
        m.scale.lerp(new THREE.Vector3(s, 1, s), 0.15);
      }

      // Shockwaves
      for (let i = pulseWavesRef.current.length - 1; i >= 0; i--) {
        const w = pulseWavesRef.current[i];
        w.userData.age += dt * 0.9;
        const scale = 1 + w.userData.age * 16;
        w.scale.set(scale, scale, 1);
        (w.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - w.userData.age);
        if (w.userData.age >= 1) {
          scene.remove(w);
          w.geometry.dispose();
          (w.material as THREE.Material).dispose();
          pulseWavesRef.current.splice(i, 1);
        }
      }

      // Camera preset lerp
      if (targetCamRef.current) {
        camera.position.lerp(targetCamRef.current.pos, 0.06);
        controls.target.lerp(targetCamRef.current.target, 0.06);
        if (camera.position.distanceTo(targetCamRef.current.pos) < 0.06) {
          targetCamRef.current = null;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      // Project selected building top to 2D screen coordinates for floating callout
      if (selectedTopVecRef.current && onCalloutMoveRef.current) {
        projVec.copy(selectedTopVecRef.current);
        cityGroup.localToWorld(projVec);
        projVec.project(camera);
        const visible = projVec.z < 1 && projVec.x > -0.95 && projVec.x < 0.95 && projVec.y > -0.9 && projVec.y < 0.9;
        const x = (projVec.x * 0.5 + 0.5) * container.clientWidth;
        const y = (-projVec.y * 0.5 + 0.5) * container.clientHeight;
        onCalloutMoveRef.current({ x, y, visible });
      }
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
  }, [theme]);

  // Rebuild Invoice Towers when invoices, selection, or theme change
  useEffect(() => {
    const group = invoiceGroupRef.current;
    if (!group) return;

    disposeObjectTree(group);
    clickableMeshesRef.current = [];
    selectedTopVecRef.current = null;

    const isDark = theme === "dark";

    invoices.forEach((inv, idx) => {
      const slot = getBuildingSlot(idx);
      const color = STATUS_COLORS[inv.status] ?? 0x38bdf8;
      const height = Math.max(1.8, Math.min(5.2, slot.baseH + (inv.amountUsd / 25000) * 1.4));
      const isSelected = inv.id === selectedId;

      const tex = createWindowTexture(isDark, color);
      const bMat = new THREE.MeshStandardMaterial({
        map: tex,
        color: isSelected ? color : isDark ? 0x94a3b8 : 0xf1f5f9,
        emissive: isSelected ? color : 0x000000,
        emissiveIntensity: isSelected ? (isDark ? 0.45 : 0.25) : 0,
        roughness: 0.35,
        metalness: isDark ? 0.35 : 0.1,
      });

      const building = new THREE.Mesh(new THREE.BoxGeometry(slot.w, height, slot.d), bMat);
      building.position.set(slot.x, height / 2, slot.z);
      building.castShadow = true;
      building.receiveShadow = true;
      building.userData = { invoiceId: inv.id, selected: isSelected };
      group.add(building);
      clickableMeshesRef.current.push(building);

      // Status roof beacon strip
      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(slot.w * 0.86, 0.14, slot.d * 0.86),
        new THREE.MeshBasicMaterial({ color })
      );
      roof.position.set(slot.x, height + 0.07, slot.z);
      group.add(roof);

      // Glowing Holographic Wireframe Shell on Selected Building (matches reference images!)
      if (isSelected) {
        const holoGeo = new THREE.BoxGeometry(slot.w + 0.18, height + 0.22, slot.d + 0.18);
        const holoEdges = new THREE.EdgesGeometry(holoGeo);
        const holoLine = new THREE.LineSegments(
          holoEdges,
          new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.95 })
        );
        holoLine.position.set(slot.x, height / 2 + 0.05, slot.z);
        group.add(holoLine);

        const holoFill = new THREE.Mesh(
          holoGeo,
          new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.16,
            depthWrite: false,
          })
        );
        holoFill.position.copy(holoLine.position);
        group.add(holoFill);

        // Ground selection ring
        const selRing = new THREE.Mesh(
          new THREE.RingGeometry(slot.w * 0.78, slot.w * 0.92, 32),
          new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
        );
        selRing.rotation.x = -Math.PI / 2;
        selRing.position.set(slot.x, 0.04, slot.z);
        group.add(selRing);

        // Connection beam from building to Central Escrow Core
        const beamCurve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(slot.x, height + 0.2, slot.z),
          new THREE.Vector3(slot.x * 0.5, Math.max(height, 3.6) + 1.1, slot.z * 0.5),
          new THREE.Vector3(0, 3.35, 0)
        );
        const beam = new THREE.Mesh(
          new THREE.TubeGeometry(beamCurve, 28, 0.035, 8, false),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8 })
        );
        group.add(beam);

        selectedTopVecRef.current = new THREE.Vector3(slot.x, height + 0.45, slot.z);
      }
    });
  }, [invoices, selectedId, theme]);

  return <div ref={mountRef} className="canvas-stage" />;
};
