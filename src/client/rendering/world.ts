import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { SIDE_VEC } from '../../shared/engine/islands';
import type { GeneratedPuzzle, IslandType, Link, SimResult, Slot } from '../../shared/engine/types';
import { IslandView, LEVEL_HEIGHT, SPACING, TOP } from './islandView';
import { LinkLayer, type LinkEnd } from './links';

export type PickHandlers = {
  tap(slot: number | null): void;
  dragStart(slot: number): boolean;
  dragHover(from: number, slot: number | null): void;
  drop(from: number, slot: number | null): void;
};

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
  private sun: THREE.DirectionalLight;
  private dust: THREE.Points;
  /** Drifting rock shards around the world: one InstancedMesh, one draw call. */
  private shards: THREE.InstancedMesh;
  private shardSeeds: { base: THREE.Vector3; spin: THREE.Euler; s: number; ph: number }[] = [];
  private burst: THREE.Points | null = null;
  private burstT = 0;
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
    return new THREE.Vector3(slot.x * SPACING, slot.level * LEVEL_HEIGHT, slot.z * SPACING);
  }

  setPuzzle(puzzle: GeneratedPuzzle, slotOf: (i: number) => number, rotOf: (i: number) => number) {
    this.userMovedCamera = false;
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
      v.root.position.copy(v.targetPos);
      v.setRotation(rotOf(i), true);
      if (isl.fixed) this.addAnchor(v);
      this.scene.add(v.root);
      this.views.set(isl.id, v);
    });
    box.getCenter(this.center);
    this.bounds.copy(box);
    this.placeShards(box);
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    this.radius = sphere.radius;
    this.fitCamera(true);

    const d = this.radius + 10;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -d;
    sc.right = sc.top = d;
    sc.near = 1;
    sc.far = d * 4;
    sc.updateProjectionMatrix();
    this.sun.position.copy(this.center).add(new THREE.Vector3(22, 40, 18));
    this.sun.target.position.copy(this.center);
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
        v.targetPos.y = -260;
        return;
      }
      v.root.visible = true;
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

  applySim(sim: SimResult) {
    if (!this.puzzle) return [];
    for (const isl of this.puzzle.islands) {
      const st = sim.islands[isl.id];
      this.views.get(isl.id)?.applyStatus(st, false);
    }
    this.ghostLinks.clear();
    return this.links.set(sim.links, (l) => this.linkEnds(l), this.clock.elapsedTime);
  }

  previewLinks(sim: SimResult | null) {
    if (!sim) return this.ghostLinks.clear();
    this.ghostLinks.set(sim.links, (l) => this.linkEnds(l, true), this.clock.elapsedTime);
  }

  private linkEnds(l: Link, ghost = false): LinkEnd | null {
    const a = this.views.get(l.from);
    const b = this.views.get(l.to);
    if (!a || !b) return null;
    const pa = ghost ? a.targetPos : a.targetPos;
    const pb = b.targetPos;
    if (l.kind === 'bridge') {
      return { from: pa.clone().add(new THREE.Vector3(0, TOP + 3.0, 0)), to: pb.clone().add(new THREE.Vector3(0, TOP + 0.8, 0)) };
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
    let downSlot: number | null = null;
    let downAt = { x: 0, y: 0 };
    let dragging = false;
    let pointers = 0;
    let hover: number | null = null;
    const el = this.canvas;

    const pick = (ev: PointerEvent): number | null => {
      const r = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      this.raycaster.setFromCamera(ndc, this.camera);
      const hits = this.raycaster.intersectObjects([...this.slotMeshes.values()], false);
      return hits.length ? (hits[0]!.object.userData.slot as number) : null;
    };

    el.addEventListener(
      'pointerdown',
      (ev) => {
        pointers++;
        if (pointers > 1) {
          if (dragging && downSlot !== null) this.handlers?.drop(downSlot, null);
          dragging = false;
          downSlot = null;
          this.controls.enabled = true;
          return;
        }
        downAt = { x: ev.clientX, y: ev.clientY };
        downSlot = pick(ev);
        // Pressing an island hands the gesture to the game; empty space orbits the camera.
        this.controls.enabled = downSlot === null;
      },
      { capture: true }
    );
    el.addEventListener('pointermove', (ev) => {
      if (downSlot === null || pointers > 1) return;
      const d = Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y);
      if (!dragging && d > 10) {
        dragging = !!this.handlers?.dragStart(downSlot);
        if (!dragging) {
          downSlot = null;
          this.controls.enabled = true;
        }
      }
      if (dragging) {
        const s = pick(ev);
        if (s !== hover) {
          hover = s;
          this.handlers?.dragHover(downSlot!, s);
        }
      }
    });
    const up = (ev: PointerEvent) => {
      pointers = Math.max(0, pointers - 1);
      if (downSlot !== null || !this.controls.enabled) {
        const moved = Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y);
        if (dragging && downSlot !== null) this.handlers?.drop(downSlot, pick(ev));
        else if (moved < 10) this.handlers?.tap(pick(ev));
      } else {
        const moved = Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y);
        if (moved < 6) this.handlers?.tap(null);
      }
      dragging = false;
      downSlot = null;
      hover = null;
      this.controls.enabled = true;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', () => {
      pointers = 0;
      dragging = false;
      downSlot = null;
      this.controls.enabled = true;
    });
  }

  handlers: PickHandlers | null = null;

  /** Screen position of a slot, for HUD anchoring. */
  project(slot: number): { x: number; y: number } | null {
    const m = this.slotMeshes.get(slot);
    if (!m) return null;
    const p = m.position.clone().add(new THREE.Vector3(0, 4, 0)).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: ((p.x + 1) / 2) * r.width + r.left, y: ((1 - p.y) / 2) * r.height + r.top };
  }

  private frame() {
    if (!this.running) return;
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    this.controls.update();
    for (const v of this.views.values()) {
      v.update(dt, t);
      v.setBadgeVisibility(this.badgeOpacity);
    }
    this.links.update(dt, t, this.reducedMotion);
    this.ghostLinks.update(dt, t, this.reducedMotion);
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
