import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { SIDE_VEC } from '../../shared/engine/islands';
import { LAWS } from '../../shared/engine/realities';
import type { GeneratedPuzzle, IslandType, Link, SimResult, Slot } from '../../shared/engine/types';
import { IslandView, LEVEL_HEIGHT, SPACING, TOP } from './islandView';
import { LinkLayer, type LinkEnd } from './links';

export type PickHandlers = {
  tap(slot: number | null): void;
  /** Can the island on this slot be picked up? If not, a drag from it orbits the camera. */
  grabbable(slot: number): boolean;
  dragStart(slot: number): boolean;
  dragHover(from: number, slot: number | null): void;
  drop(from: number, slot: number | null): void;
};

/** Gap between realities laid side by side, in slots. */
const REALITY_GAP = 2.2;
const ISLAND_TYPES: IslandType[] = ['forest', 'waterfall', 'village', 'desert', 'farmland', 'watermill', 'frozen', 'volcano', 'crystal'];

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 1, 600);
  readonly controls: OrbitControls;
  private templates = new Map<IslandType, THREE.Object3D>();
  private views = new Map<string, IslandView>();
  private slotMeshes = new Map<number, THREE.Mesh>();
  private slotMarkers = new Map<number, THREE.Mesh>();
  private pickLayer = 1;
  private links = new LinkLayer();
  private ghostLinks = new LinkLayer(true);
  private puzzle: GeneratedPuzzle | null = null;
  private clock = new THREE.Clock();
  private raycaster = new THREE.Raycaster();
  /** Hits the visible island models (layer 0), so a tap selects what is actually under the finger. */
  private islandRay = new THREE.Raycaster();
  private sun: THREE.DirectionalLight;
  private dust: THREE.Points;
  /** Drifting rock shards around the world: one InstancedMesh, one draw call. */
  private shards: THREE.InstancedMesh;
  private shardSeeds: { base: THREE.Vector3; spin: THREE.Euler; s: number; ph: number }[] = [];
  private burst: THREE.Points | null = null;
  private burstT = 0;
  /** Drag-and-drop: the carried island, its carry height and the drop-target beam and ring. */
  private carried: IslandView | null = null;
  private carryY = 0;
  /** The slot the carried island floats over, if any (where it lands on release). */
  private carryOver: number | null = null;
  private dropBeam: THREE.Mesh;
  private dropRing: THREE.Mesh;
  private landRings: { mesh: THREE.Mesh; t: number }[] = [];
  private center = new THREE.Vector3();
  private radius = 30;
  private bounds = new THREE.Box3();
  private userMovedCamera = false;
  reducedMotion = false;
  badgeOpacity = 1;
  private running = true;
  private frameTimes: number[] = [];
  private pixelRatio: number;
  onFrame: ((dt: number) => void) | null = null;
  fps = 60;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.raycaster.layers.set(this.pickLayer);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.35;
    pmrem.dispose();

    this.scene.add(new THREE.HemisphereLight('#a9bcff', '#3a2a1c', 1.25));
    this.sun = new THREE.DirectionalLight('#ffe0b5', 3.2);
    this.sun.castShadow = true;
    const small = Math.min(window.innerWidth, window.innerHeight) < 600;
    this.sun.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sun, this.sun.target);
    const rim = new THREE.DirectionalLight('#6f8dff', 0.9);
    rim.position.set(-30, 18, -25);
    this.scene.add(rim);

    this.dust = this.makeDust();
    this.scene.add(this.dust);
    const nShards = Math.min(window.innerWidth, window.innerHeight) < 600 ? 22 : 44;
    this.shards = new THREE.InstancedMesh(
      new THREE.DodecahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({ color: '#5b4a3c', roughness: 0.95, flatShading: true }),
      nShards
    );
    this.shards.castShadow = false;
    this.shards.receiveShadow = false;
    this.scene.add(this.shards);
    this.scene.add(this.links.group, this.ghostLinks.group);
    const glow = (o: number) => new THREE.MeshBasicMaterial({ color: '#3fd0f0', transparent: true, opacity: o, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    this.dropBeam = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 5.2, 1, 40, 1, true).translate(0, 0.5, 0), glow(0.13));
    this.dropRing = new THREE.Mesh(new THREE.RingGeometry(4.6, 5.6, 48).rotateX(-Math.PI / 2), glow(0.75));
    this.dropBeam.visible = this.dropRing.visible = false;
    this.dropBeam.renderOrder = this.dropRing.renderOrder = 2;
    this.scene.add(this.dropBeam, this.dropRing);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    // Once the player orbits or zooms, stop auto-refitting the camera on resize.
    this.controls.addEventListener('start', () => (this.userMovedCamera = true));
    this.controls.minPolarAngle = 0.35;
    this.controls.maxPolarAngle = 1.2;
    this.controls.rotateSpeed = 0.6;
    this.controls.zoomSpeed = 0.8;

    this.installInput();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      this.running = !document.hidden;
      if (this.running) this.clock.getDelta();
    });
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.running = false;
      document.body.classList.add('context-lost');
    });
    canvas.addEventListener('webglcontextrestored', () => {
      document.body.classList.remove('context-lost');
      this.running = true;
    });
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  async loadModels(onProgress: (p: number) => void): Promise<void> {
    const loader = new GLTFLoader();
    let done = 0;
    await Promise.all(
      ISLAND_TYPES.map(async (t) => {
        const gltf = await loader.loadAsync(`/models/${t}.glb`);
        this.templates.set(t, gltf.scene);
        done++;
        onProgress(done / ISLAND_TYPES.length);
      })
    );
  }

  private placeShards(box: THREE.Box3) {
    // Deterministic per board size so the backdrop does not jump between identical worlds.
    let a = Math.round(box.max.x * 7 + box.max.z * 13) || 1;
    const rnd = () => ((a = (a * 16807) % 2147483647) / 2147483647);
    const c = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const rx = size.x / 2 + 10;
    const rz = size.z / 2 + 10;
    this.shardSeeds = [];
    for (let i = 0; i < this.shards.count; i++) {
      const ang = rnd() * Math.PI * 2;
      const r = 1 + rnd() * 0.6;
      this.shardSeeds.push({
        base: new THREE.Vector3(c.x + Math.cos(ang) * rx * r, box.min.y - 6 + rnd() * 16, c.z + Math.sin(ang) * rz * r),
        spin: new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6),
        s: 0.5 + rnd() * rnd() * 2.6,
        ph: rnd() * 6.28,
      });
    }
    this.updateShards(0);
  }

  private updateShards(t: number) {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const sc = new THREE.Vector3();
    this.shardSeeds.forEach((d, i) => {
      p.copy(d.base);
      p.y += Math.sin(t * 0.35 + d.ph) * 0.8;
      q.setFromEuler(new THREE.Euler(d.spin.x + t * 0.05, d.spin.y + t * 0.07, d.spin.z));
      sc.set(d.s, d.s * 0.7, d.s);
      this.shards.setMatrixAt(i, m.compose(p, q, sc));
    });
    this.shards.instanceMatrix.needsUpdate = true;
  }

  private makeDust(): THREE.Points {
    const n = 160;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 140;
      pos[i * 3 + 1] = (Math.random() - 0.3) * 50;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 140;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    return new THREE.Points(g, new THREE.PointsMaterial({ color: '#cfd9ff', size: 0.22, transparent: true, opacity: 0.45, depthWrite: false }));
  }

  slotPosition(slot: Slot): THREE.Vector3 {
    return new THREE.Vector3(slot.x * SPACING + (this.realityX[slot.r ?? 0] ?? 0), slot.level * LEVEL_HEIGHT, slot.z * SPACING);
  }

  // ── Parallel realities ─────────────────────────────────────────────────
  /** World-space x offset of each reality (they float side by side, the active one framed by the camera). */
  private realityX: number[] = [0];
  private realityBoxes: THREE.Box3[] = [];
  private realityDecor = new THREE.Group();
  private portals: { mesh: THREE.Mesh; ph: number }[] = [];
  private twins: { line: THREE.Line; a: string; b: string }[] = [];
  private fullBounds = new THREE.Box3();
  private fullCenter = new THREE.Vector3();
  private fullRadius = 30;
  /** Which reality the camera frames (null: all of them). */
  activeReality: number | null = null;

  private layoutRealities(puzzle: GeneratedPuzzle) {
    const n = Math.max(1, puzzle.realities?.length ?? 1);
    this.realityX = [0];
    let x = 0;
    for (let r = 1; r < n; r++) {
      const prev = puzzle.slots.filter((s) => (s.r ?? 0) === r - 1);
      const cur = puzzle.slots.filter((s) => (s.r ?? 0) === r);
      const maxPrev = Math.max(0, ...prev.map((s) => s.x));
      const minCur = Math.min(0, ...cur.map((s) => s.x));
      x += (maxPrev - minCur + 1 + REALITY_GAP) * SPACING;
      this.realityX.push(x);
    }
  }

  /** Platforms, portals and entanglement threads for multi-reality puzzles. */
  private buildRealityDecor(puzzle: GeneratedPuzzle) {
    this.scene.remove(this.realityDecor);
    this.realityDecor.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose?.();
    });
    this.realityDecor = new THREE.Group();
    this.portals = [];
    this.twins = [];
    this.realityBoxes = [];
    const n = puzzle.realities?.length ?? 1;
    if (n < 2) return;
    for (let r = 0; r < n; r++) {
      const box = new THREE.Box3();
      for (const s of puzzle.slots.filter((x) => (x.r ?? 0) === r)) {
        const p = this.slotPosition(s);
        box.expandByPoint(p.clone().add(new THREE.Vector3(6, 6, 6)));
        box.expandByPoint(p.clone().add(new THREE.Vector3(-6, -2, -6)));
      }
      this.realityBoxes.push(box);
      const law = LAWS[puzzle.realities![r]!.law];
      const size = box.getSize(new THREE.Vector3());
      const c = box.getCenter(new THREE.Vector3());
      // A faint glowing plate under each reality, in its law's colour.
      const plate = new THREE.Mesh(
        new THREE.CylinderGeometry(1, 1, 0.3, 48),
        new THREE.MeshBasicMaterial({ color: law.color, transparent: true, opacity: 0.09, depthWrite: false })
      );
      plate.scale.set(size.x * 0.5 + 1, 1, size.z * 0.5 + 1);
      plate.position.set(c.x, -2.6, c.z);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(1, 0.012, 6, 96).rotateX(Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: law.color, transparent: true, opacity: 0.55, depthWrite: false })
      );
      ring.scale.set(size.x * 0.5 + 1, 1, size.z * 0.5 + 1);
      ring.position.set(c.x, -2.4, c.z);
      this.realityDecor.add(plate, ring);
    }
    // Portals: a ring standing on each rift side, glowing in the colour of the reality it opens onto.
    for (const rift of puzzle.rifts ?? []) {
      for (const [id, side, other] of [[rift.a, rift.sa, rift.b], [rift.b, rift.sb, rift.a]] as const) {
        const s = puzzle.slots.find((x) => x.id === id);
        const o = puzzle.slots.find((x) => x.id === other);
        if (!s || !o) continue;
        const law = LAWS[puzzle.realities![o.r ?? 0]?.law ?? 'prime'];
        const [dx, dz] = SIDE_VEC[side];
        const mesh = new THREE.Mesh(
          new THREE.TorusGeometry(2.4, 0.32, 10, 40),
          new THREE.MeshBasicMaterial({ color: law.color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        const disc = new THREE.Mesh(
          new THREE.CircleGeometry(2.3, 32),
          new THREE.MeshBasicMaterial({ color: law.color, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
        );
        mesh.add(disc);
        mesh.position.copy(this.slotPosition(s)).add(new THREE.Vector3(dx * 6.1, 2.6, dz * 6.1));
        mesh.rotation.y = dx !== 0 ? Math.PI / 2 : 0;
        mesh.userData.portal = true;
        this.realityDecor.add(mesh);
        this.portals.push({ mesh, ph: this.portals.length * 1.7 });
      }
    }
    // Entangled twins: a violet thread between the pair.
    for (const e of puzzle.entangled ?? []) {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const line = new THREE.Line(g, new THREE.LineDashedMaterial({ color: '#c58cff', dashSize: 1.2, gapSize: 0.8, transparent: true, opacity: 0.8 }));
      line.frustumCulled = false;
      this.realityDecor.add(line);
      this.twins.push({ line, a: e.a, b: e.b });
    }
    this.scene.add(this.realityDecor);
  }

  /** Frames one reality (or all with null) and remembers the choice; the camera glides there. */
  setActiveReality(r: number | null, instant = false) {
    this.glide = null;
    const n = this.puzzle?.realities?.length ?? 1;
    this.activeReality = n < 2 ? null : r;
    const box = this.activeReality === null ? this.fullBounds : (this.realityBoxes[this.activeReality] ?? this.fullBounds);
    this.bounds.copy(box);
    box.getCenter(this.center);
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    this.radius = sphere.radius;
    if (instant || this.reducedMotion) {
      this.userMovedCamera = false;
      this.fitCamera(true);
      return;
    }
    // Glide: move the orbit target and camera together over ~0.6 s (frame() eases toward the goal).
    const from = this.controls.target.clone();
    const camFrom = this.camera.position.clone();
    this.fitCamera(true);
    this.glide = { t: performance.now(), from, to: this.controls.target.clone(), camFrom, camTo: this.camera.position.clone() };
    this.controls.target.copy(from);
    this.camera.position.copy(camFrom);
  }
  /**
   * Reality Vision. normal: the world as it is. resource: alive islands bright, the rest greyed, every terminal
   * icon shown. hazard: scorched, flooded and doomed islands in red, the rest greyed. quantum: entangled twins,
   * crystals and islands on rift ends glow violet. Purely visual; re-applied whenever the simulation changes.
   */
  setVision(mode: 'normal' | 'resource' | 'hazard' | 'quantum', sim: SimResult, doomedSlots: ReadonlySet<number> = new Set()) {
    if (!this.puzzle) return;
    const p = this.puzzle;
    const twins = new Set((p.entangled ?? []).flatMap((e) => [e.a, e.b]));
    const riftSlots = new Set((p.rifts ?? []).flatMap((r) => [r.a, r.b]));
    for (const isl of p.islands) {
      const v = this.views.get(isl.id);
      const st = sim.islands[isl.id];
      if (!v) continue;
      const slot = v.body.userData.slot as number;
      let tint = '#ffffff';
      if (mode === 'resource') tint = st?.active ? '#ffffff' : '#5d6478';
      else if (mode === 'hazard') tint = st?.scorched || st?.flooded || doomedSlots.has(slot) ? '#ff5a3a' : '#6d7487';
      else if (mode === 'quantum') tint = twins.has(isl.id) || isl.type === 'crystal' || riftSlots.has(slot) ? '#d9b8ff' : '#5d6478';
      v.setTint(tint);
    }
    if (mode === 'resource') {
      this.visionBadges ??= this.badgeOpacity;
      this.badgeOpacity = 1;
    } else if (this.visionBadges !== null) {
      this.badgeOpacity = this.visionBadges;
      this.visionBadges = null;
    }
    for (const pt of this.portals) pt.mesh.scale.setScalar(mode === 'quantum' ? 1.35 : 1);
  }
  private visionBadges: number | null = null;

  /** The current view as an image (rendered now, so the drawing buffer is fresh). */
  snapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.canvas.toDataURL('image/jpeg', 0.88);
  }

  private glide: { t: number; from: THREE.Vector3; to: THREE.Vector3; camFrom: THREE.Vector3; camTo: THREE.Vector3 } | null = null;

  private updateRealityDecor(dt: number, t: number) {
    if (this.glide) {
      // Wall-clock timing: the glide lasts 0.6 s even when frames are slow.
      const u = Math.min(1, (performance.now() - this.glide.t) / 600);
      const k = u * u * (3 - 2 * u);
      this.controls.target.lerpVectors(this.glide.from, this.glide.to, k);
      this.camera.position.lerpVectors(this.glide.camFrom, this.glide.camTo, k);
      if (u >= 1) this.glide = null;
    }
    for (const p of this.portals) {
      const m = p.mesh.material as THREE.MeshBasicMaterial;
      m.opacity = this.reducedMotion ? 0.8 : 0.65 + 0.3 * Math.sin(t * 2.4 + p.ph);
      if (!this.reducedMotion) p.mesh.rotateZ(dt * 0.8);
    }
    for (const tw of this.twins) {
      const a = this.views.get(tw.a);
      const b = this.views.get(tw.b);
      if (!a || !b) continue;
      const pos = tw.line.geometry.getAttribute('position') as THREE.BufferAttribute;
      pos.setXYZ(0, a.root.position.x, a.root.position.y + TOP + 4, a.root.position.z);
      pos.setXYZ(1, b.root.position.x, b.root.position.y + TOP + 4, b.root.position.z);
      pos.needsUpdate = true;
      tw.line.computeLineDistances();
    }
  }

  setPuzzle(puzzle: GeneratedPuzzle, slotOf: (i: number) => number, rotOf: (i: number) => number) {
    this.userMovedCamera = false;
    this.endCarry(null);
    for (const t of this.chainTimers) window.clearTimeout(t);
    this.chainTimers = [];
    if (this.burst) {
      this.scene.remove(this.burst);
      this.burst.geometry.dispose();
      this.burst = null;
    }
    for (const v of this.views.values()) {
      this.scene.remove(v.root);
      v.dispose();
    }
    this.views.clear();
    for (const m of this.slotMeshes.values()) this.scene.remove(m);
    for (const m of this.slotMarkers.values()) this.scene.remove(m);
    this.slotMeshes.clear();
    this.slotMarkers.clear();
    this.links.clear();
    this.ghostLinks.clear();
    this.puzzle = puzzle;
    this.layoutRealities(puzzle);

    const box = new THREE.Box3();
    const markerGeo = new THREE.BoxGeometry(10.4, 0.25, 10.4);
    const pickGeo = new THREE.BoxGeometry(11, 7, 11);
    for (const s of puzzle.slots) {
      const p = this.slotPosition(s);
      const marker = new THREE.Mesh(
        markerGeo,
        new THREE.MeshBasicMaterial({ color: '#2b4a7a', transparent: true, opacity: 0.22, depthWrite: false })
      );
      marker.position.copy(p).add(new THREE.Vector3(0, -0.35, 0));
      marker.renderOrder = 1;
      this.scene.add(marker);
      this.slotMarkers.set(s.id, marker);
      const pick = new THREE.Mesh(pickGeo, new THREE.MeshBasicMaterial());
      pick.position.copy(p).add(new THREE.Vector3(0, 2.5, 0));
      pick.layers.set(this.pickLayer);
      pick.userData.slot = s.id;
      this.scene.add(pick);
      this.slotMeshes.set(s.id, pick);
      box.expandByPoint(p.clone().add(new THREE.Vector3(6, 6, 6)));
      box.expandByPoint(p.clone().add(new THREE.Vector3(-6, -2, -6)));
    }
    puzzle.islands.forEach((isl, i) => {
      const tpl = this.templates.get(isl.type);
      if (!tpl) return;
      const v = new IslandView(isl, tpl, () => this.reducedMotion);
      const slot = puzzle.slots.find((s) => s.id === slotOf(i));
      if (slot) v.targetPos.copy(this.slotPosition(slot));
      else v.targetPos.set(0, -400, 0); // fallen (survival)
      v.root.visible = !!slot;
      v.body.userData.slot = slot ? slot.id : -1;
      v.root.position.copy(v.targetPos);
      v.setRotation(rotOf(i), true);
      if (isl.fixed) this.addAnchor(v);
      this.scene.add(v.root);
      this.views.set(isl.id, v);
    });
    box.getCenter(this.center);
    this.bounds.copy(box);
    this.fullBounds.copy(box);
    this.placeShards(box);
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    this.radius = sphere.radius;
    this.fullCenter.copy(this.center);
    this.fullRadius = this.radius;
    this.buildRealityDecor(puzzle);
    this.glide = null;
    this.activeReality = null;
    this.fitCamera(true);

    const d = this.fullRadius + 10;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -d;
    sc.right = sc.top = d;
    sc.near = 1;
    sc.far = d * 4;
    sc.updateProjectionMatrix();
    this.sun.position.copy(this.fullCenter).add(new THREE.Vector3(22, 40, 18));
    this.sun.target.position.copy(this.fullCenter);
  }

  /** Small bronze chains under fixed islands mark them as anchored. */
  private addAnchor(v: IslandView) {
    const mat = new THREE.MeshStandardMaterial({ color: '#b0853d', metalness: 0.9, roughness: 0.35 });
    const g = new THREE.Group();
    for (const [x, z] of [[-4.2, -4.2], [4.2, -4.2], [-4.2, 4.2], [4.2, 4.2]]) {
      for (let k = 0; k < 3; k++) {
        const link = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.08, 6, 12), mat);
        link.position.set(x!, -0.4 - k * 0.42, z!);
        link.rotation.y = k % 2 ? Math.PI / 2 : 0;
        g.add(link);
      }
    }
    v.root.add(g);
  }

  fitCamera(reset = false) {
    const dir = reset ? new THREE.Vector3(0.62, 0.78, 0.95).normalize() : this.camera.position.clone().sub(this.center).normalize();
    // Find the closest distance at which every corner of the board's bounds stays inside a
    // safe frame (leaving room for the HUD above and the action bar below).
    const corners: THREE.Vector3[] = [];
    const b = this.bounds;
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) corners.push(new THREE.Vector3(x, y, z));
    const cam = this.camera.clone();
    cam.far = 1e6; // the probe must not be clipped by the live far plane
    cam.updateProjectionMatrix();
    const fits = (d: number) => {
      cam.position.copy(this.center).addScaledVector(dir, d);
      cam.lookAt(this.center);
      cam.updateMatrixWorld();
      return corners.every((c) => {
        const p = c.clone().project(cam);
        return p.z < 1 && Math.abs(p.x) < 0.92 && p.y < 0.62 && p.y > -0.68;
      });
    };
    let lo = 5;
    let hi = Math.max(60, this.radius * 40); // portrait phones need a long throw for wide boards
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    const dist = hi;
    const far = dist * 1.6 + this.radius * 3;
    if (this.camera.far < far) {
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }
    this.controls.minDistance = dist * 0.45;
    this.controls.maxDistance = dist * 1.6;
    this.controls.target.copy(this.center);
    if (reset) this.camera.position.copy(this.center).addScaledVector(dir, dist);
    this.controls.update();
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.puzzle) this.fitCamera(!this.userMovedCamera);
  }

  view(id: string) {
    return this.views.get(id);
  }

  syncState(slotOf: (i: number) => number, rotOf: (i: number) => number) {
    if (!this.puzzle) return;
    this.puzzle.islands.forEach((isl, i) => {
      const v = this.views.get(isl.id);
      if (!v) return;
      const slot = this.puzzle!.slots.find((s) => s.id === slotOf(i));
      if (!slot) {
        // Fell with crumbling ground: drop out of view.
        v.body.userData.slot = -1;
        v.targetPos.y = -260;
        return;
      }
      v.root.visible = true;
      v.body.userData.slot = slot.id;
      v.targetPos.copy(this.slotPosition(slot));
      v.setRotation(rotOf(i), false);
    });
  }

  /** Survival: crumbled slots vanish; doomed slots glow amber, red when they fall after the next move. */
  markSlots(crumbled: ReadonlySet<number>, warn: ReadonlySet<number>, doomed: ReadonlySet<number> = new Set()) {
    for (const [id, m] of this.slotMarkers) {
      const mat = m.material as THREE.MeshBasicMaterial;
      m.visible = !crumbled.has(id);
      this.slotMeshes.get(id)!.layers.set(crumbled.has(id) ? 31 : this.pickLayer); // not pickable
      if (warn.has(id)) {
        mat.color.set('#ff5a3a');
        mat.opacity = 0.6;
      } else if (doomed.has(id) && mat.opacity <= 0.3) {
        mat.color.set('#d08a2a');
        mat.opacity = 0.34;
      }
    }
  }

  /** Cosmetic colour variant (personal world). */
  tint(id: string, hex: string) {
    this.views.get(id)?.setTint(hex);
  }

  /** Pending staggered status changes (chain reactions); cleared when a newer state arrives. */
  private chainTimers: number[] = [];

  /** Shows a new simulation state. `delays` (seconds) lets a chain reaction bloom island by island. */
  applySim(sim: SimResult, delays: ReadonlyMap<string, number> = new Map()) {
    if (!this.puzzle) return [];
    for (const t of this.chainTimers) window.clearTimeout(t);
    this.chainTimers = [];
    for (const isl of this.puzzle.islands) {
      const st = sim.islands[isl.id];
      const v = this.views.get(isl.id);
      const d = delays.get(isl.id) ?? 0;
      if (d > 0 && !this.reducedMotion) this.chainTimers.push(window.setTimeout(() => v?.applyStatus(st, false), d * 1000));
      else v?.applyStatus(st, false);
    }
    this.ghostLinks.clear();
    return this.links.set(sim.links, (l) => this.linkEnds(l), this.clock.elapsedTime);
  }

  /** Ghost links for a hypothetical move; `placed` gives the island ids that would sit on other slots. */
  previewLinks(sim: SimResult | null, placed: [string, number][] = []) {
    if (!sim) return this.ghostLinks.clear();
    const at = new Map<string, THREE.Vector3>();
    for (const [id, slotId] of placed) {
      const slot = this.puzzle?.slots.find((x) => x.id === slotId);
      if (slot) at.set(id, this.slotPosition(slot));
    }
    this.ghostLinks.set(sim.links, (l) => this.linkEnds(l, at), this.clock.elapsedTime);
  }

  private linkEnds(l: Link, at?: Map<string, THREE.Vector3>): LinkEnd | null {
    const a = this.views.get(l.from);
    const b = this.views.get(l.to);
    if (!a || !b) return null;
    const pa = at?.get(l.from) ?? a.targetPos;
    const pb = at?.get(l.to) ?? b.targetPos;
    if (l.kind === 'bridge' || l.kind === 'quantum') {
      return { from: pa.clone().add(new THREE.Vector3(0, TOP + 3.0, 0)), to: pb.clone().add(new THREE.Vector3(0, TOP + 0.8, 0)) };
    }
    if (l.kind === 'rift' && l.fromSide !== 'D') {
      // Out through the source's portal, in through the portal at the other end.
      const [dx, dz] = SIDE_VEC[l.fromSide];
      const rift = this.puzzle?.rifts?.find((r) => (a.body.userData.slot === r.a && r.sa === l.fromSide) || (a.body.userData.slot === r.b && r.sb === l.fromSide));
      const enter = rift ? (a.body.userData.slot === rift.a ? rift.sb : rift.sa) : l.fromSide;
      const [ex, ez] = SIDE_VEC[enter];
      return { from: pa.clone().add(new THREE.Vector3(dx * 6.1, 2.6, dz * 6.1)), to: pb.clone().add(new THREE.Vector3(ex * 6.1, 2.6, ez * 6.1)) };
    }
    if (l.fromSide === 'D') {
      return { from: pa.clone().add(new THREE.Vector3(0, -0.2, 0)), to: pb.clone().add(new THREE.Vector3(0, TOP + 0.3, 0)) };
    }
    const [dx, dz] = SIDE_VEC[l.fromSide];
    const from = pa.clone().add(new THREE.Vector3(dx * 5.3, 1.2, dz * 5.3));
    const to = pb.clone().add(new THREE.Vector3(-dx * 5.3, 1.2, -dz * 5.3));
    if (l.kind === 'cascade') from.y = pa.y + TOP + 0.1;
    return { from, to };
  }

  highlight(selected: number | null, valid: (slot: number) => 'move' | 'blocked' | 'none', islandAt: (slot: number) => string | undefined) {
    for (const [id, m] of this.slotMarkers) {
      const mat = m.material as THREE.MeshBasicMaterial;
      const v = selected === null ? 'none' : id === selected ? 'self' : valid(id);
      mat.color.set(v === 'self' ? '#f4d27a' : v === 'move' ? '#3fd0f0' : v === 'blocked' ? '#7a3a3a' : '#2b4a7a');
      mat.opacity = v === 'none' ? 0.22 : v === 'self' ? 0.7 : v === 'move' ? 0.45 : 0.3;
    }
    for (const v of this.views.values()) v.liftTarget = 0;
    const id = selected === null ? undefined : islandAt(selected);
    const v = id ? this.views.get(id) : undefined;
    if (v) v.liftTarget = 1.1;
  }

  /** Turns the camera about the orbit target (test hook; players orbit by dragging). */
  orbitBy(rad: number) {
    const t = this.controls.target;
    const off = this.camera.position.clone().sub(t).applyAxisAngle(new THREE.Vector3(0, 1, 0), rad);
    this.camera.position.copy(t).add(off);
    this.camera.lookAt(t);
    this.userMovedCamera = true;
    this.controls.update();
  }

  /** QA: set the camera's elevation above the horizon (degrees), keeping its heading and distance. */
  tiltTo(deg: number) {
    const t = this.controls.target;
    const off = this.camera.position.clone().sub(t);
    const s = new THREE.Spherical().setFromVector3(off);
    s.phi = Math.min(this.controls.maxPolarAngle, Math.max(this.controls.minPolarAngle, Math.PI / 2 - (deg * Math.PI) / 180));
    this.camera.position.copy(t).add(new THREE.Vector3().setFromSpherical(s));
    this.camera.lookAt(t);
    this.userMovedCamera = true;
    this.controls.update();
  }

  /** Pick an island up: it rises above the board and follows the pointer until `endCarry`. */
  beginCarry(id: string) {
    const v = this.views.get(id);
    if (!v) return;
    this.carried = v;
    this.carryOver = null;
    this.carryY = v.targetPos.y + 3.2;
    v.carry = v.root.position.clone().setY(this.carryY);
    v.liftTarget = 0.6;
    this.canvas.style.cursor = 'grabbing';
  }

  /** Let go. With a landing slot the island squashes on arrival and a ring of light spreads out. */
  endCarry(landSlot: number | null) {
    const v = this.carried;
    this.carried = null;
    this.setDropTarget(null, false);
    this.canvas.style.cursor = '';
    if (!v) return;
    v.carry = null;
    if (landSlot === null) return;
    v.land();
    const slot = this.puzzle?.slots.find((x) => x.id === landSlot);
    if (!slot || this.reducedMotion) return;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(4.2, 5.0, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#bff3ff', transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })
    );
    ring.position.copy(this.slotPosition(slot)).add(new THREE.Vector3(0, -0.2, 0));
    this.scene.add(ring);
    this.landRings.push({ mesh: ring, t: -0.16 });
  }

  /** Beam and ring over the slot the carried island would land on (cyan: allowed, red: not). */
  setDropTarget(slotId: number | null, ok: boolean) {
    const slot = slotId === null ? undefined : this.puzzle?.slots.find((x) => x.id === slotId);
    this.dropBeam.visible = this.dropRing.visible = !!slot;
    if (!slot) return;
    const c = ok ? '#3fd0f0' : '#ff5a4a';
    (this.dropBeam.material as THREE.MeshBasicMaterial).color.set(c);
    (this.dropRing.material as THREE.MeshBasicMaterial).color.set(c);
    const p = this.slotPosition(slot);
    this.dropRing.position.copy(p).add(new THREE.Vector3(0, -0.25, 0));
    this.dropBeam.position.copy(p).add(new THREE.Vector3(0, -0.3, 0));
  }

  /**
   * Moves the carried island under the pointer. It floats a little above whichever level it is over
   * (ground or terrace), so the island stays under the finger and lands on the slot right below it.
   */
  private carryTo(ev: PointerEvent) {
    const v = this.carried;
    if (!v?.carry || !this.puzzle) return;
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const at = (y: number) => {
      // Aim at the island's top surface so the pointer stays on the island it holds.
      const hit = new THREE.Vector3();
      return this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -(y + TOP)), hit) ? hit : null;
    };
    let best: { slot: number; p: THREE.Vector3; y: number } | null = null;
    let bd = SPACING * 0.62;
    const planes = new Map<number, THREE.Vector3 | null>();
    for (const sl of this.puzzle.slots) {
      if (this.slotMeshes.get(sl.id)?.layers.mask !== 1 << this.pickLayer) continue; // crumbled
      const base = this.slotPosition(sl);
      const y = base.y + 3.2;
      if (!planes.has(y)) planes.set(y, at(y));
      const p = planes.get(y);
      if (!p) continue;
      const d = Math.hypot(p.x - base.x, p.z - base.z);
      if (d < bd) {
        bd = d;
        best = { slot: sl.id, p, y };
      }
    }
    this.carryOver = best?.slot ?? null;
    const y = best?.y ?? this.carryY;
    const p = best?.p ?? at(this.carryY);
    if (!p) return;
    const off = p.clone().sub(this.center).setY(0);
    if (off.length() > 70) off.setLength(70);
    v.carry.set(this.center.x + off.x, y, this.center.z + off.z);
  }

  celebrate() {
    if (this.burst) this.scene.remove(this.burst);
    const n = this.reducedMotion ? 0 : 260;
    const pos = new Float32Array(n * 3);
    const vel: THREE.Vector3[] = [];
    for (let i = 0; i < n; i++) {
      pos[i * 3] = this.center.x;
      pos[i * 3 + 1] = this.center.y + 2;
      pos[i * 3 + 2] = this.center.z;
      vel.push(new THREE.Vector3((Math.random() - 0.5) * 30, 12 + Math.random() * 18, (Math.random() - 0.5) * 30));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.burst = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffe6a6', size: 0.5, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.burst.userData.vel = vel;
    this.burstT = 0;
    this.scene.add(this.burst);
  }

  private installInput() {
    let downAt = { x: 0, y: 0 };
    /** The island pressed, if it can be picked up; otherwise the gesture orbits the camera. */
    let grab: number | null = null;
    let dragging = false;
    let pointers = 0;
    let multi = false;
    let hover: number | null = null;
    const el = this.canvas;

    const pick = (ev: PointerEvent): number | null => {
      const r = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      // The island model under the pointer wins; the slot boxes catch empty spots and near misses.
      this.islandRay.setFromCamera(ndc, this.camera);
      // A ghosted (see-through) upper island lets taps reach what is visible behind it first.
      const live = [...this.views.values()].filter((v) => v !== this.carried && v.root.visible && (v.body.userData.slot ?? -1) >= 0);
      const bodyHit = (vs: IslandView[]): number | null => {
        for (const h of this.islandRay.intersectObjects(vs.map((v) => v.body), true)) {
          let o: THREE.Object3D | null = h.object;
          while (o && o.userData.slot === undefined) o = o.parent;
          if (o && o.userData.slot >= 0) return o.userData.slot as number;
        }
        return null;
      };
      const solid = bodyHit(live.filter((v) => !v.ghosted));
      const ghost = bodyHit(live.filter((v) => v.ghosted));
      if (solid !== null && ghost !== null) {
        // Both under the pointer (one seen through the other): take the island whose top centre is nearer the tap.
        const d = (slot: number) => {
          const q = this.project(slot, 2.3);
          return q ? Math.hypot(q.x - ev.clientX, q.y - ev.clientY) : Infinity;
        };
        return d(ghost) < d(solid) ? ghost : solid;
      }
      if (solid !== null) return solid;
      this.raycaster.setFromCamera(ndc, this.camera);
      const ghostSlots = new Set(live.filter((v) => v.ghosted).map((v) => v.body.userData.slot as number));
      const hits = this.raycaster.intersectObjects([...this.slotMeshes.values()], false);
      const open = hits.find((h) => !ghostSlots.has(h.object.userData.slot as number));
      if (ghost !== null && open) {
        const q = this.project(ghost, 2.3);
        const o = this.project(open.object.userData.slot as number, 2.3);
        if (q && o) return Math.hypot(q.x - ev.clientX, q.y - ev.clientY) <= Math.hypot(o.x - ev.clientX, o.y - ev.clientY) ? ghost : (open.object.userData.slot as number);
      }
      if (ghost !== null) return ghost;
      if (open) return open.object.userData.slot as number;
      return hits.length ? (hits[0]!.object.userData.slot as number) : null;
    };
    /** While carrying: the slot the island floats over. */
    const below = (): number | null => (this.carried ? this.carryOver : null);
    const reset = () => {
      dragging = false;
      grab = null;
      hover = null;
      this.controls.enabled = true;
    };

    el.addEventListener(
      'pointerdown',
      (ev) => {
        pointers++;
        if (pointers > 1) {
          // A second finger turns the gesture into a pinch: put a carried island back.
          multi = true;
          if (dragging && grab !== null) this.handlers?.drop(grab, null);
          reset();
          return;
        }
        multi = false;
        downAt = { x: ev.clientX, y: ev.clientY };
        const s = pick(ev);
        grab = s !== null && this.handlers?.grabbable(s) ? s : null;
        this.controls.enabled = grab === null;
      },
      { capture: true }
    );
    el.addEventListener('pointermove', (ev) => {
      if (grab === null || pointers > 1) return;
      if (!dragging && Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y) > 10) {
        dragging = !!this.handlers?.dragStart(grab);
        if (!dragging) return reset();
      }
      if (!dragging) return;
      this.carryTo(ev);
      const s = below();
      if (s !== hover) {
        hover = s;
        this.handlers?.dragHover(grab, s);
      }
    });
    const up = (ev: PointerEvent) => {
      pointers = Math.max(0, pointers - 1);
      const moved = Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y);
      if (dragging && grab !== null) {
        this.carryTo(ev);
        this.handlers?.drop(grab, below());
      }
      // A tap only ever selects: never a move.
      else if (!multi && pointers === 0 && moved < 8) this.handlers?.tap(pick(ev));
      reset();
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', () => {
      pointers = 0;
      if (dragging && grab !== null) this.handlers?.drop(grab, null);
      reset();
    });
  }

  handlers: PickHandlers | null = null;

  /** Screen position of a point `height` above a slot's base (default: above the island, for HUD anchoring). */
  project(slot: number, height = 6.5): { x: number; y: number } | null {
    const m = this.slotMeshes.get(slot);
    if (!m) return null;
    const p = m.position.clone().add(new THREE.Vector3(0, height - 2.5, 0)).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: ((p.x + 1) / 2) * r.width + r.left, y: ((1 - p.y) / 2) * r.height + r.top };
  }

  /** Points on a lower island's top (centre, edge midpoints, corners) that must stay visible. */
  private static readonly OCC_SAMPLES = [-4, 0, 4].flatMap((dx) => [-4, 0, 4].map((dz) => [dx, dz] as const));
  private occRay = new THREE.Ray();
  private occBox = new THREE.Box3();
  private occHit = new THREE.Vector3();
  private occP = new THREE.Vector3();

  /**
   * No blind spots between tiers: an island on a higher level fades to a ghost whenever it stands between the
   * camera and a lower slot (an island or an empty drop spot), so both tiers stay readable from any angle.
   */
  private updateOcclusion() {
    const puzzle = this.puzzle;
    if (!puzzle || !puzzle.slots.some((s) => s.level > 0)) return;
    const cam = this.camera.position;
    const levelOf = (slot: number) => puzzle.slots.find((s) => s.id === slot)?.level ?? 0;
    for (const v of this.views.values()) {
      const lv = levelOf(v.body.userData.slot ?? -1);
      if (lv === 0 || !v.root.visible || v === this.carried) {
        v.fadeTarget = 1;
        continue;
      }
      const p = v.root.position;
      this.occBox.min.set(p.x - 5, p.y - 0.4, p.z - 5);
      this.occBox.max.set(p.x + 5, p.y + 6.5, p.z + 5);
      let hides = false;
      for (const s of puzzle.slots) {
        if (s.level >= lv) continue;
        const base = this.slotPosition(s);
        let blocked = 0;
        for (const [dx, dz] of World.OCC_SAMPLES) {
          this.occP.set(base.x + dx, base.y + TOP + 0.6, base.z + dz);
          const dist = cam.distanceTo(this.occP);
          this.occRay.origin.copy(cam);
          this.occRay.direction.copy(this.occP).sub(cam).normalize();
          if (this.occRay.intersectBox(this.occBox, this.occHit) && cam.distanceTo(this.occHit) < dist - 0.5) blocked++;
        }
        // Hysteresis: once ghosted, stay see-through until nothing below is covered (no flicker at the edge).
        if (blocked >= (v.fadeTarget < 1 ? 1 : 2)) {
          hides = true;
          break;
        }
      }
      v.fadeTarget = hides ? 0.26 : 1;
    }
  }

  /** QA: slots whose island is currently see-through, plus the camera elevation in degrees. */
  ghostInfo() {
    this.updateOcclusion();
    const c = this.camera.position.clone().sub(this.controls.target);
    const ghosts = [...this.views.values()].filter((v) => v.fadeTarget < 1).map((v) => v.body.userData.slot as number);
    return { ghosts, elevation: Math.round((Math.asin(c.y / c.length()) * 180) / Math.PI) };
  }

  private frame() {
    if (!this.running) return;
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    this.controls.update();
    this.updateOcclusion();
    for (const v of this.views.values()) {
      v.update(dt, t);
      v.setBadgeVisibility(this.badgeOpacity);
    }
    this.links.update(dt, t, this.reducedMotion);
    this.ghostLinks.update(dt, t, this.reducedMotion);
    if (this.realityBoxes.length) this.updateRealityDecor(dt, t);
    if (this.dropRing.visible) {
      const pulse = this.reducedMotion ? 1 : 1 + Math.sin(t * 6) * 0.06;
      this.dropRing.scale.setScalar(pulse);
      const top = this.carried ? this.carried.root.position.y - this.dropBeam.position.y : 4;
      this.dropBeam.scale.set(1, Math.max(0.5, top), 1);
    }
    for (let i = this.landRings.length - 1; i >= 0; i--) {
      const r = this.landRings[i]!;
      r.t += dt;
      r.mesh.visible = r.t > 0;
      const k = Math.max(0, r.t) / 0.7;
      r.mesh.scale.setScalar(1 + k * 1.6);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k);
      if (k >= 1) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
        this.landRings.splice(i, 1);
      }
    }
    if (!this.reducedMotion) {
      this.dust.rotation.y += dt * 0.01;
      this.updateShards(t);
    }
    if (this.burst) {
      this.burstT += dt;
      const pos = this.burst.geometry.getAttribute('position') as THREE.BufferAttribute;
      const vel = this.burst.userData.vel as THREE.Vector3[];
      for (let i = 0; i < vel.length; i++) {
        vel[i]!.y -= 18 * dt;
        pos.setXYZ(i, pos.getX(i) + vel[i]!.x * dt, pos.getY(i) + vel[i]!.y * dt, pos.getZ(i) + vel[i]!.z * dt);
      }
      pos.needsUpdate = true;
      (this.burst.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - this.burstT / 2.4);
      if (this.burstT > 2.5) {
        this.scene.remove(this.burst);
        this.burst.geometry.dispose();
        this.burst = null;
      }
    }
    this.onFrame?.(dt);
    this.renderer.render(this.scene, this.camera);
    this.adapt(dt);
  }

  /** Adaptive quality: drop pixel ratio, then shadows, if frames run long for a sustained period. */
  private adapt(dt: number) {
    this.frameTimes.push(dt);
    if (this.frameTimes.length < 90) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes = [];
    this.fps = Math.round(1 / avg);
    if (avg > 1 / 40 && this.pixelRatio > 1) {
      this.pixelRatio = Math.max(1, this.pixelRatio - 0.5);
      this.renderer.setPixelRatio(this.pixelRatio);
      this.resize();
    } else if (avg > 1 / 30 && this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.enabled = false;
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (m) m.needsUpdate = true;
      });
    }
  }
}
