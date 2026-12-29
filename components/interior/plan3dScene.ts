import * as THREE from 'three';
import type { DxfDrawing, Path } from '@/lib/imd/dxf';
import { counts, isOriginal, type PlanPiece } from '@/lib/imd/plan';
import { backwards, findWalls, furniture, lookOf, roomLabels, type Finish, type Look, type Walls } from '@/lib/imd/plan3d';

// Builds the 3D floor plan with three.js, for the view (FloorPlan3D.tsx) and
// for the picture in the proposal PDF. In metres: a drawing point (x, y) is at
// (x, 0, -y).

const COLOURS: Record<Finish, number> = { wood: 0xb98a5e, dark: 0x4a3b31, fabric: 0x7d8fa3, cushion: 0x9fb0c1, white: 0xf1eee8, metal: 0xaab0b6, glass: 0xbfd9e6, plain: 0xc9b79c };
export const LOW = 1.1;
export const FULL = 2.7;

export interface PlanSource {
  drawing: DxfDrawing;
  mm: number;
  pieces: PlanPiece[];
  roomNames: Record<string, string>;
  /** Height of a module in mm, if the catalogue has it. */
  heightOf: (moduleId: string) => number | null | undefined;
  /** The finish text of a piece's price line. */
  specOf: (p: PlanPiece) => string | undefined;
}

export function dispose(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const x of [m.material].flat()) if (x) { (x as THREE.SpriteMaterial).map?.dispose(); x.dispose(); }
  });
}

function label(text: string): THREE.Sprite {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const font = '600 44px system-ui, sans-serif';
  g.font = font;
  c.width = Math.ceil(g.measureText(text).width) + 40;
  c.height = 72;
  g.font = font;
  g.fillStyle = 'rgba(255,255,255,0.88)';
  g.beginPath();
  g.roundRect(0, 0, c.width, c.height, 20);
  g.fill();
  g.fillStyle = '#334155';
  g.textBaseline = 'middle';
  g.fillText(text, 20, 38);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false }));
  s.scale.set((c.width / 72) * 0.32, 0.32, 1);
  s.renderOrder = 5;
  return s;
}

/** The middle of the plan and its longer side, in metres. */
export function extent({ bounds: b }: Pick<DxfDrawing, 'bounds'>, mm: number): { middle: THREE.Vector3; span: number } {
  const k = mm / 1000;
  return { middle: new THREE.Vector3(((b.minX + b.maxX) / 2) * k, 0, (-(b.minY + b.maxY) / 2) * k), span: Math.max(b.maxX - b.minX, b.maxY - b.minY) * k || 1 };
}

export function makeRenderer(): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.shadowMap.enabled = true;
  return renderer;
}

export function makeScene(middle: THREE.Vector3, span: number, background: number): { scene: THREE.Scene; camera: THREE.PerspectiveCamera } {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(background);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb8b2a6, 2));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(middle.x - span * 0.5, span * 1.1, middle.z + span * 0.35);
  sun.target.position.copy(middle);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, { left: -span * 0.8, right: span * 0.8, top: span * 0.8, bottom: -span * 0.8, near: 0.1, far: span * 4 });
  scene.add(sun, sun.target);
  return { scene, camera: new THREE.PerspectiveCamera(42, 1, span / 200, span * 20) };
}

/** Puts the camera where the whole plan is in view. */
export function look(camera: THREE.PerspectiveCamera, { bounds: b }: DxfDrawing, mm: number) {
  const k = mm / 1000;
  const { middle, span } = extent({ bounds: b }, mm);
  const corners = [b.minX, b.maxX].flatMap((x) => [b.minY, b.maxY].flatMap((y) => [0, LOW + 0.4].map((h) => new THREE.Vector3(x * k, h, -y * k))));
  // Step back until every corner of the plan is inside the picture.
  for (let far = span * 0.6; far < span * 12; far *= 1.04) {
    camera.position.set(middle.x - far * 0.25, far * 0.8, middle.z + far * 0.72);
    camera.lookAt(middle);
    camera.updateMatrixWorld();
    if (corners.every((c) => { const p = c.clone().project(camera); return p.z < 1 && Math.abs(p.x) < 0.95 && Math.abs(p.y) < 0.92; })) return;
  }
}

/** Floor, walls, room names and the drawing's other lines. `fromFile`: ids of the blocks shown as furniture. */
export function buildRooms({ drawing, mm, roomNames }: Pick<PlanSource, 'drawing' | 'mm' | 'roomNames'>, walls: Walls, fromFile: Set<string>, high: boolean, labels: boolean): THREE.Group {
  const group = new THREE.Group();
  const k = mm / 1000;
  const { bounds: b } = drawing;
  const flat = (p: Path) => p.map(([x, y]) => new THREE.Vector2(x * k, y * k));
  const height = high ? FULL : LOW;
  const lay = (g: THREE.BufferGeometry, m: THREE.Material) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.rotation.x = -Math.PI / 2;
    group.add(mesh);
    return mesh;
  };
  const floor = new THREE.MeshStandardMaterial({ color: 0xe3d5c0, roughness: 0.9, side: THREE.DoubleSide });
  const buildings = walls.solids.filter((s) => s.holes.length).map((s) => s.outer);
  for (const p of buildings.length ? buildings : [[[b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY]] as Path]) lay(new THREE.ShapeGeometry(new THREE.Shape(flat(p))), floor).receiveShadow = true;
  // Full-height walls are see-through, or they would hide the rooms.
  const wall = new THREE.MeshStandardMaterial({ color: 0xfaf8f4, roughness: 0.95, ...(high && { transparent: true, opacity: 0.32, depthWrite: false }) });
  // Clicks go through see-through walls too.
  wall.userData.through = high;
  const solid = (m: THREE.Mesh) => { m.castShadow = !high; m.receiveShadow = true; };
  for (const s of walls.solids) {
    const shape = new THREE.Shape(flat(s.outer));
    shape.holes = s.holes.map((h) => new THREE.Path(flat(h)));
    solid(lay(new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false }), wall));
  }
  for (const path of walls.lines) for (let i = 1; i < path.length; i++) {
    const [[x1, y1], [x2, y2]] = [path[i - 1], path[i]];
    const long = Math.hypot(x2 - x1, y2 - y1) * k;
    if (long < 0.02) continue;
    const m = new THREE.Mesh(new THREE.BoxGeometry(long, height, 0.04), wall);
    m.position.set(((x1 + x2) / 2) * k, height / 2, (-(y1 + y2) / 2) * k);
    m.rotation.y = Math.atan2(y2 - y1, x2 - x1);
    solid(m);
    group.add(m);
  }
  // The rest of the drawing (doors, windows) stays readable on the floor.
  const points: number[] = [];
  for (const p of [...drawing.paths, ...drawing.objects.filter((o) => !fromFile.has(o.id)).flatMap((o) => o.paths)])
    for (let i = 1; i < p.length; i++) points.push(p[i - 1][0] * k, 0.012, -p[i - 1][1] * k, p[i][0] * k, 0.012, -p[i][1] * k);
  group.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)), new THREE.LineBasicMaterial({ color: 0x9a917f })));
  if (labels) for (const r of roomLabels(drawing, mm, roomNames)) {
    const s = label(r.name);
    s.position.set(r.x * k, height + 0.25, -r.y * k);
    group.add(s);
  }
  return group;
}

function colour(f: Finish, look: Look): number {
  const lighter = (c: number, by: number) => new THREE.Color(c).lerp(new THREE.Color(0xffffff), by).getHex();
  if (f === 'fabric') return look.soft ?? COLOURS.fabric;
  if (f === 'cushion') return look.soft === undefined ? COLOURS.cushion : lighter(look.soft, 0.18);
  if (f === 'wood' || f === 'plain') return look.body ?? COLOURS[f];
  if (f === 'white') return look.front ?? COLOURS.white;
  return COLOURS[f];
}

export function buildFurniture({ pieces, mm, heightOf, specOf }: PlanSource, walls: Walls, selected: string[] = []): THREE.Group {
  const group = new THREE.Group();
  const k = mm / 1000;
  const box = new THREE.BoxGeometry(1, 1, 1);
  const paint = new Map<string, THREE.Material>();
  const material = (f: Finish, pale: boolean, look: Look) => {
    const c = pale ? 0xaeb6c1 : colour(f, look);
    const glossy = f === 'metal' || f === 'glass' || (f === 'white' && !!look.shine);
    const key = `${pale}${f === 'glass'}${glossy}${c}`;
    const m = paint.get(key) ?? new THREE.MeshStandardMaterial({ color: c, roughness: glossy ? 0.25 : 0.8, ...((pale || f === 'glass') && { transparent: true, opacity: pale ? 0.45 : 0.55 }) });
    paint.set(key, m);
    return m;
  };
  for (const p of pieces) {
    if (p.state === 'removed') continue;
    const one = new THREE.Group();
    one.userData.piece = p.id;
    const pale = p.state === 'declined' || !p.moduleId;
    const finish = pale ? {} : lookOf(specOf(p) ?? '');
    for (const q of furniture(p.name || p.block, p.w, p.d, p.moduleId ? heightOf(p.moduleId) : null)) {
      const m = new THREE.Mesh(box, material(q.finish, pale, finish));
      m.scale.set(q.w / 1000, q.h / 1000, q.d / 1000);
      m.position.set(q.x / 1000, (q.z + q.h / 2) / 1000, -q.y / 1000);
      m.castShadow = !pale;
      m.receiveShadow = true;
      one.add(m);
    }
    one.position.set(p.x * k, 0.005, -p.y * k);
    one.rotation.y = (p.rot * Math.PI) / 180 + (backwards(p, walls, mm) ? Math.PI : 0);
    if (selected.includes(p.id)) {
      const around = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: 0xdc2626, depthTest: false }));
      const top = Math.max(...one.children.map((c) => c.position.y + c.scale.y / 2));
      around.scale.set(p.w / 1000 + 0.06, top + 0.04, p.d / 1000 + 0.06);
      around.position.y = top / 2;
      around.renderOrder = 4;
      one.add(around);
    }
    group.add(one);
  }
  return group;
}

/** A picture of the furnished plan for the proposal: only what the design charges for. */
export function planPicture(plan: PlanSource, width: number, height: number): string {
  const renderer = makeRenderer();
  const { middle, span } = extent(plan.drawing, plan.mm);
  const { scene, camera } = makeScene(middle, span, 0xffffff);
  try {
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    look(camera, plan.drawing, plan.mm);
    const walls = findWalls(plan.drawing, plan.mm);
    scene.add(buildRooms(plan, walls, new Set(plan.pieces.filter(isOriginal).map((p) => p.id)), false, true), buildFurniture({ ...plan, pieces: plan.pieces.filter(counts) }, walls));
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL('image/jpeg', 0.9);
  } finally {
    dispose(scene);
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
