'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Camera, Maximize2 } from 'lucide-react';
import { isOriginal } from '@/lib/imd/plan';
import { findWalls } from '@/lib/imd/plan3d';
import { buildFurniture, buildRooms, dispose, extent, look, makeRenderer, makeScene, type PlanSource } from './plan3dScene';
import styles from './floorPlan.module.css';

// The floor plan in 3D, to look around in and pick pieces from. Draws only
// when something changed, so it costs nothing while it is idle.

interface Stage { scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; renderer: THREE.WebGLRenderer; draw: () => void }

export default function FloorPlan3D({ drawing, mm, pieces, roomNames, heightOf, specOf, selected, onSelect, fileName }: PlanSource & {
  selected: string[];
  onSelect: (id: string | null) => void;
  fileName: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [failed, setFailed] = useState(false);
  const [high, setHigh] = useState(false);
  const [labels, setLabels] = useState(true);
  const walls = useMemo(() => findWalls(drawing, mm), [drawing, mm]);
  const { middle, span } = useMemo(() => extent(drawing, mm), [drawing, mm]);
  const pick = useRef(onSelect);
  useEffect(() => { pick.current = onSelect; });

  // The canvas, camera and lights.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = makeRenderer();
    } catch {
      queueMicrotask(() => setFailed(true));
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    el.prepend(renderer.domElement);
    const { scene, camera } = makeScene(middle, span, 0xeef1f5);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.maxPolarAngle = Math.PI / 2 - 0.03;
    controls.minDistance = Math.min(1, span / 10);
    controls.maxDistance = span * 5;

    let frame = 0;
    const draw = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; renderer.render(scene, camera); }); };
    controls.addEventListener('change', draw);
    const resize = () => {
      if (!el.clientWidth || !el.clientHeight) return;
      renderer.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      draw();
    };
    const watch = new ResizeObserver(resize);
    watch.observe(el);
    resize();
    look(camera, drawing, mm);
    controls.target.copy(middle);
    controls.update();

    // A click picks a piece; a drag looks around.
    let from: [number, number] | null = null;
    const down = (e: PointerEvent) => { from = e.button === 0 ? [e.clientX, e.clientY] : null; };
    const up = (e: PointerEvent) => {
      if (!from || Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 5) return;
      const r = renderer.domElement.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
      const hit = ray.intersectObjects(scene.children, true).find((h) => (h.object as THREE.Mesh).isMesh && !((h.object as THREE.Mesh).material as THREE.Material).userData.through);
      pick.current((hit?.object.parent?.userData.piece as string | undefined) ?? null);
    };
    renderer.domElement.addEventListener('pointerdown', down);
    renderer.domElement.addEventListener('pointerup', up);
    setStage({ scene, camera, controls, renderer, draw });
    return () => {
      cancelAnimationFrame(frame);
      frame = -1;
      watch.disconnect();
      controls.dispose();
      dispose(scene);
      renderer.dispose();
      renderer.domElement.remove();
      setStage(null);
    };
  }, [middle, span, drawing, mm]);

  // Floor and walls. A string, so that moving a piece does not rebuild them.
  const fromFile = pieces.filter(isOriginal).map((p) => p.id).join();
  useEffect(() => {
    if (!stage) return;
    const group = buildRooms({ drawing, mm, roomNames }, walls, new Set(fromFile.split(',')), high, labels);
    stage.scene.add(group);
    stage.draw();
    return () => { stage.scene.remove(group); dispose(group); };
  }, [stage, walls, high, labels, drawing, mm, roomNames, fromFile]);

  useEffect(() => {
    if (!stage) return;
    const group = buildFurniture({ drawing, mm, pieces, roomNames, heightOf, specOf }, walls, selected);
    stage.scene.add(group);
    stage.draw();
    return () => { stage.scene.remove(group); dispose(group); };
  }, [stage, drawing, mm, pieces, roomNames, heightOf, specOf, walls, selected]);

  function picture() {
    if (!stage) return;
    stage.renderer.render(stage.scene, stage.camera);
    const a = document.createElement('a');
    a.href = stage.renderer.domElement.toDataURL('image/png');
    a.download = `${fileName.replace(/\.dxf$/i, '')} - 3D.png`;
    a.click();
  }
  function whole() {
    if (!stage) return;
    look(stage.camera, drawing, mm);
    stage.controls.target.copy(middle);
    stage.controls.update();
  }

  if (failed) return <div className={styles.space}><p className={styles.warn}>This browser cannot show 3D. Turn on hardware acceleration in its settings, or use the plan view.</p></div>;
  return (
    <div ref={host} className={styles.space} role="group" aria-label="The floor plan in 3D. Drag to look around, scroll to zoom, right-drag to move.">
      <div className={styles.spaceTools}>
        <button type="button" aria-pressed={high} onClick={() => setHigh(!high)}>Full-height walls</button>
        <button type="button" aria-pressed={labels} onClick={() => setLabels(!labels)}>Room names</button>
        <button type="button" onClick={picture}><Camera size={14} aria-hidden="true" /> Save picture</button>
        <button type="button" aria-label="Show the whole plan" onClick={whole}><Maximize2 size={14} /></button>
      </div>
      <p className={styles.spaceNote}>{walls.solids.length || walls.lines.length ? 'Colours follow the chosen finishes and are indicative.' : 'No walls were found: the drawing has no layer with “wall” in its name.'}</p>
    </div>
  );
}
