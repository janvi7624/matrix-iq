'use client';

import { useMemo, useRef, type MutableRefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

/**
 * The 3D stage behind the landing intro. Pure three.js primitives (no drei)
 * so the bundle stays small; loaded only via next/dynamic from LandingIntro.
 *
 * phase 0 — scattered: department nodes drift apart (the "spreadsheets &
 *           chats" chaos), no links, the core is dim.
 * phase 1 — converge: nodes fly into an orbit around the IQ core.
 * phase 2 — connected: spokes + ring links light up, data pulses travel.
 * phase 3 — exit: camera dives through the core.
 */
export interface IntroScene3DProps {
  phase: number;
  nodeCount: number;
  /** 'light' = the landing hero on a white page: no starfield/fog, darker nodes. */
  variant?: 'dark' | 'light';
  /**
   * Scroll-driven placement for the home page, where one scene runs behind
   * several sections: where the network sits (world x/y), how big it is,
   * and `burst` 0..1 — the 40+ module satellites flying out around it.
   * Read every frame (a ref, so scrolling never re-renders React).
   */
  rig?: MutableRefObject<SceneRig>;
}

export interface SceneRig {
  x: number;
  y: number;
  scale: number;
  burst: number;
}

const RED = new THREE.Color('#dc2626');
const RED_SOFT = new THREE.Color('#f87171');
const WHITE = new THREE.Color('#f8fafc');

function seeded(i: number) {
  const x = Math.sin(i * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

function Core({ phase, light = false }: { phase: number; light?: boolean }) {
  const mesh = useRef<THREE.Mesh>(null);
  const wire = useRef<THREE.Mesh>(null);
  const halo = useRef<THREE.Mesh>(null);
  useFrame((state, dt) => {
    const t = state.clock.elapsedTime;
    const target = phase >= 1 ? 1 : 0.35;
    if (mesh.current) {
      mesh.current.rotation.y += dt * 0.35;
      mesh.current.rotation.x = Math.sin(t * 0.4) * 0.25;
      const s = THREE.MathUtils.lerp(mesh.current.scale.x, target * (1 + Math.sin(t * 2) * 0.03), 0.06);
      mesh.current.scale.setScalar(s);
      const m = mesh.current.material as THREE.MeshStandardMaterial;
      m.emissiveIntensity = THREE.MathUtils.lerp(m.emissiveIntensity, phase >= 2 ? 0.9 : phase >= 1 ? 0.6 : 0.2, 0.05);
    }
    if (wire.current) {
      wire.current.rotation.y -= dt * 0.2;
      wire.current.rotation.z += dt * 0.1;
      wire.current.scale.setScalar(THREE.MathUtils.lerp(wire.current.scale.x, target * 1.55, 0.05));
    }
    if (halo.current) {
      const m = halo.current.material as THREE.MeshBasicMaterial;
      m.opacity = THREE.MathUtils.lerp(m.opacity, phase >= 2 ? 0.08 + Math.sin(t * 2.5) * 0.03 : 0.03, 0.05);
      halo.current.lookAt(state.camera.position);
    }
  });
  return (
    <group position={[0, light ? 0 : -1.1, 0]}>
      <mesh ref={mesh}>
        <icosahedronGeometry args={[1, 1]} />
        <meshStandardMaterial color="#7f1d1d" emissive={RED} emissiveIntensity={0.2} roughness={0.25} metalness={0.6} flatShading />
      </mesh>
      <mesh ref={wire}>
        <icosahedronGeometry args={[1, 1]} />
        <meshBasicMaterial color={RED_SOFT} wireframe transparent opacity={0.35} />
      </mesh>
      <mesh ref={halo}>
        <circleGeometry args={[3.2, 64]} />
        <meshBasicMaterial color={RED} transparent opacity={0.04} depthWrite={false} blending={light ? THREE.NormalBlending : THREE.AdditiveBlending} />
      </mesh>
    </group>
  );
}

function Network({ phase, nodeCount, variant = 'dark' }: IntroScene3DProps) {
  const light = variant === 'light';
  const nodes = useRef<(THREE.Mesh | null)[]>([]);
  const linesGeo = useMemo(() => new THREE.BufferGeometry(), []);
  const pulseGeo = useMemo(() => new THREE.BufferGeometry(), []);
  const linesMat = useRef<THREE.LineBasicMaterial>(null);

  // Scattered (chaos) and orbit (connected) positions per node.
  const { chaos, orbit } = useMemo(() => {
    const chaosPts: THREE.Vector3[] = [];
    const orbitPts: THREE.Vector3[] = [];
    for (let i = 0; i < nodeCount; i++) {
      chaosPts.push(new THREE.Vector3((seeded(i) - 0.5) * 22, (seeded(i + 31) - 0.5) * 12, (seeded(i + 77) - 0.5) * 10 - 3));
      const a = (i / nodeCount) * Math.PI * 2;
      orbitPts.push(new THREE.Vector3(Math.cos(a) * 4.2, Math.sin(a) * 1.4, Math.sin(a) * 3.2));
    }
    return { chaos: chaosPts, orbit: orbitPts };
  }, [nodeCount]);

  // Spokes (core→node) + ring (node→next) = 2 segments per node.
  const linePositions = useMemo(() => new Float32Array(nodeCount * 2 * 2 * 3), [nodeCount]);
  const pulsePositions = useMemo(() => new Float32Array(nodeCount * 3), [nodeCount]);
  useMemo(() => {
    linesGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
    pulseGeo.setAttribute('position', new THREE.BufferAttribute(pulsePositions, 3));
  }, [linesGeo, pulseGeo, linePositions, pulsePositions]);

  const group = useRef<THREE.Group>(null);
  useFrame((state, dt) => {
    const t = state.clock.elapsedTime;
    if (group.current) group.current.rotation.y += dt * (phase >= 1 ? 0.12 : 0.03);
    const current: THREE.Vector3[] = [];
    nodes.current.forEach((n, i) => {
      if (!n) return;
      const target = phase >= 1 ? orbit[i] : chaos[i].clone().add(new THREE.Vector3(Math.sin(t * 0.5 + i) * 0.6, Math.cos(t * 0.4 + i) * 0.4, 0));
      n.position.lerp(target, phase >= 1 ? 0.045 : 0.02);
      n.rotation.x += dt * 0.6;
      n.rotation.y += dt * 0.4;
      const m = n.material as THREE.MeshStandardMaterial;
      m.emissiveIntensity = THREE.MathUtils.lerp(m.emissiveIntensity, phase >= 2 ? 1.2 : 0.25, 0.05);
      current.push(n.position);
    });
    if (current.length !== nodeCount) return;
    let k = 0;
    for (let i = 0; i < nodeCount; i++) {
      const p = current[i];
      const q = current[(i + 1) % nodeCount];
      linePositions.set([0, 0, 0, p.x, p.y, p.z], k);
      k += 6;
      linePositions.set([p.x, p.y, p.z, q.x, q.y, q.z], k);
      k += 6;
      // Data pulse running core → node.
      const f = (t * 0.6 + i / nodeCount) % 1;
      pulsePositions.set([p.x * f, p.y * f, p.z * f], i * 3);
    }
    (linesGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (pulseGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    if (linesMat.current) linesMat.current.opacity = THREE.MathUtils.lerp(linesMat.current.opacity, phase >= 2 ? 0.55 : 0, 0.05);
  });

  return (
    <group ref={group} position={[0, light ? 0 : -1.1, 0]} rotation={[light ? 0.55 : 0, 0, light ? -0.18 : 0]}>
      {orbit.map((_, i) => (
        <mesh key={i} ref={(el) => { nodes.current[i] = el; }} position={chaos[i]}>
          <octahedronGeometry args={[0.32, 0]} />
          <meshStandardMaterial color={i % 3 === 0 ? '#ef4444' : light ? '#1e293b' : '#e2e8f0'} emissive={i % 3 === 0 ? RED : light ? new THREE.Color('#0f172a') : WHITE} emissiveIntensity={0.25} roughness={0.3} metalness={0.5} flatShading />
        </mesh>
      ))}
      <lineSegments geometry={linesGeo}>
        <lineBasicMaterial ref={linesMat} color={light ? RED : RED_SOFT} transparent opacity={0} />
      </lineSegments>
      {phase >= 2 && (
        <points geometry={pulseGeo}>
          <pointsMaterial color={light ? '#dc2626' : '#fecaca'} size={0.18} sizeAttenuation transparent opacity={0.95} blending={THREE.AdditiveBlending} depthWrite={false} />
        </points>
      )}
    </group>
  );
}

function Starfield() {
  const ref = useRef<THREE.Points>(null);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const n = 1400;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const r = 18 + seeded(i) * 30;
      const th = seeded(i + 500) * Math.PI * 2;
      const ph = Math.acos(2 * seeded(i + 900) - 1);
      pos.set([r * Math.sin(ph) * Math.cos(th), r * Math.sin(ph) * Math.sin(th), r * Math.cos(ph)], i * 3);
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return g;
  }, []);
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += dt * 0.01;
  });
  return (
    <points ref={ref} geometry={geo}>
      <pointsMaterial color="#94a3b8" size={0.06} sizeAttenuation transparent opacity={0.7} depthWrite={false} />
    </points>
  );
}

function CameraRig({ phase, light = false }: { phase: number; light?: boolean }) {
  const { camera, pointer } = useThree();
  useFrame(() => {
    const z = phase >= 3 ? 0.6 : light ? (phase >= 1 ? 11.5 : 15) : phase >= 1 ? 10 : 14;
    camera.position.x = THREE.MathUtils.lerp(camera.position.x, phase >= 3 ? 0 : pointer.x * 1.4, 0.04);
    camera.position.y = THREE.MathUtils.lerp(camera.position.y, phase >= 3 ? 0 : 1.2 + pointer.y * 0.8, 0.04);
    camera.position.z = THREE.MathUtils.lerp(camera.position.z, z, phase >= 3 ? 0.07 : 0.03);
    camera.lookAt(0, 0, 0);
  });
  return null;
}

/** Small module satellites on a sphere shell — the "40+ connected modules". */
function Satellites({ rig, light }: { rig: MutableRefObject<SceneRig>; light: boolean }) {
  const COUNT = 44;
  const mesh = useRef<THREE.InstancedMesh>(null);
  const dirs = useMemo(
    () =>
      Array.from({ length: COUNT }, (_, i) => {
        const y = 1 - (i / (COUNT - 1)) * 2;
        const r = Math.sqrt(1 - y * y);
        const th = i * 2.39996;
        return new THREE.Vector3(Math.cos(th) * r, y * 0.75, Math.sin(th) * r);
      }),
    []
  );
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const amount = useRef(0);
  useFrame((state, dt) => {
    if (!mesh.current) return;
    amount.current = THREE.MathUtils.lerp(amount.current, rig.current.burst, 0.06);
    const a = amount.current;
    const t = state.clock.elapsedTime;
    mesh.current.rotation.y += dt * 0.08;
    dirs.forEach((d, i) => {
      const radius = 1.2 + a * (5.2 + Math.sin(t * 0.8 + i) * 0.35);
      dummy.position.copy(d).multiplyScalar(radius);
      dummy.rotation.set(t * 0.7 + i, t * 0.5 + i, 0);
      dummy.scale.setScalar(Math.max(0.0001, a) * (i % 4 === 0 ? 0.2 : 0.13));
      dummy.updateMatrix();
      mesh.current!.setMatrixAt(i, dummy.matrix);
    });
    mesh.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, COUNT]}>
      <octahedronGeometry args={[1, 0]} />
      <meshStandardMaterial color={light ? '#dc2626' : '#f87171'} emissive={RED} emissiveIntensity={0.35} roughness={0.35} metalness={0.4} flatShading />
    </instancedMesh>
  );
}

/** Moves/scales the whole network to wherever the scroll rig says. */
function RigGroup({ rig, children }: { rig?: MutableRefObject<SceneRig>; children: React.ReactNode }) {
  const g = useRef<THREE.Group>(null);
  useFrame(() => {
    if (!g.current || !rig) return;
    const r = rig.current;
    g.current.position.x = THREE.MathUtils.lerp(g.current.position.x, r.x, 0.08);
    g.current.position.y = THREE.MathUtils.lerp(g.current.position.y, r.y, 0.08);
    g.current.scale.setScalar(THREE.MathUtils.lerp(g.current.scale.x, r.scale, 0.08));
  });
  return <group ref={g}>{children}</group>;
}

export default function IntroScene3D({ phase, nodeCount, variant = 'dark', rig }: IntroScene3DProps) {
  const light = variant === 'light';
  return (
    <Canvas camera={{ position: [0, 1.2, 16], fov: 50 }} dpr={[1, 1.75]} gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}>
      {!light && <fog attach="fog" args={['#05070d', 12, 40]} />}
      <ambientLight intensity={0.35} />
      <directionalLight position={[6, 8, 6]} intensity={1.1} />
      {!light && <Starfield />}
      <RigGroup rig={rig}>
        <pointLight position={[0, 0, 0]} intensity={phase >= 1 ? 18 : 5} color="#ef4444" distance={18} />
        <Core phase={phase} light={light} />
        <Network phase={phase} nodeCount={nodeCount} variant={variant} />
        {rig && <Satellites rig={rig} light={light} />}
      </RigGroup>
      <CameraRig phase={phase} light={light} />
    </Canvas>
  );
}
