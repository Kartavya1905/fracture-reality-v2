import * as THREE from 'three';
import { rotatedPorts } from '../../shared/engine/islands';
import type { IslandPlacement, IslandStatus, PortDef } from '../../shared/engine/types';
import { RES_HEX, drawGlyph, type IconKind } from '../ui/icons';

export const SPACING = 12;
/** Height between tiers: islands are up to ~7 tall, so 13 leaves a clear gap to see the lower tier through. */
export const LEVEL_HEIGHT = 13;
export const TOP = 2;

type Restorable = THREE.MeshStandardMaterial & { userData: { uRestore?: { value: number }; uScorch?: { value: number }; base?: THREE.Color; ownAlpha?: boolean } };

/** Inject a restoration uniform: 0 = drained, fractured grey; 1 = full colour. */
export function makeRestorable(m: THREE.MeshStandardMaterial): Restorable {
  const mat = m as Restorable;
  const uRestore = { value: 0 };
  const uScorch = { value: 0 };
  mat.userData.uRestore = uRestore;
  mat.userData.uScorch = uScorch;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRestore = uRestore;
    shader.uniforms.uScorch = uScorch;
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform float uRestore;\nuniform float uScorch;\nvoid main() {')
      .replace(
        '#include <dithering_fragment>',
        `float lum = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
        vec3 drained = mix(vec3(lum), vec3(lum) * vec3(0.78, 0.84, 1.0), 0.6) * 0.72;
        gl_FragColor.rgb = mix(drained, gl_FragColor.rgb, uRestore);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(lum * 0.35, lum * 0.16, lum * 0.12), uScorch * 0.75);
        #include <dithering_fragment>`
      );
  };
  mat.customProgramCacheKey = () => 'restorable';
  return mat;
}

let flowTex: THREE.CanvasTexture | null = null;
export function flowTexture(): THREE.CanvasTexture {
  if (flowTex) return flowTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#9fe6f7';
  ctx.fillRect(0, 0, 64, 256);
  for (let i = 0; i < 70; i++) {
    const x = (i * 37) % 64;
    const y = (i * 91) % 256;
    ctx.fillStyle = `rgba(255,255,255,${0.15 + ((i * 13) % 10) / 30})`;
    ctx.fillRect(x, y, 2 + (i % 3), 18 + ((i * 7) % 40));
  }
  flowTex = new THREE.CanvasTexture(c);
  flowTex.wrapS = flowTex.wrapT = THREE.RepeatWrapping;
  flowTex.colorSpace = THREE.SRGBColorSpace;
  return flowTex;
}

/** Planar UVs for water meshes exported without UVs; projects onto the plane facing away from the thinnest axis. */
function planarUV(geo: THREE.BufferGeometry) {
  geo.computeBoundingBox();
  const b = geo.boundingBox!;
  const size = new THREE.Vector3();
  b.getSize(size);
  const pos = geo.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  const vertical = size.y > Math.max(size.x, size.z) * 0.8;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (vertical) {
      uv[i * 2] = x / 3;
      uv[i * 2 + 1] = y / 3;
    } else {
      // Long axis carries the flow.
      const along = size.x > size.z ? x : z;
      const across = size.x > size.z ? z : x;
      uv[i * 2] = across / 3;
      uv[i * 2 + 1] = along / 3;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

const badgeCache = new Map<string, THREE.SpriteMaterial>();
function badgeMaterial(kind: IconKind, dir: 'in' | 'out', lit: boolean): THREE.SpriteMaterial {
  const key = `${kind}${dir}${lit}`;
  const hit = badgeCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const col = RES_HEX[kind];
  ctx.beginPath();
  ctx.arc(64, 64, 50, 0, Math.PI * 2);
  ctx.fillStyle = dir === 'out' || lit ? 'rgba(11,20,38,0.92)' : 'rgba(11,20,38,0.78)';
  ctx.fill();
  ctx.lineWidth = dir === 'in' ? 7 : 10;
  ctx.strokeStyle = col;
  if (dir === 'in' && !lit) ctx.setLineDash([14, 9]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = lit || dir === 'out' ? col : 'rgba(244,235,221,0.75)';
  drawGlyph(ctx, kind, 64, 62, 56);
  if (dir === 'out') {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(64, 2);
    ctx.lineTo(80, 22);
    ctx.lineTo(48, 22);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
  badgeCache.set(key, m);
  return m;
}

type Anim = {
  water: THREE.Mesh[];
  spin: { obj: THREE.Object3D; axis: THREE.Vector3; speed: number }[];
  grow: THREE.Object3D[];
  glow: { mat: THREE.MeshStandardMaterial; on: number; off: number }[];
  lava: THREE.MeshStandardMaterial[];
  float: { obj: THREE.Object3D; base: THREE.Vector3; spin: boolean }[];
  ice: THREE.Mesh[];
};

const GLOW_COLOR: Record<string, string> = {
  glow_windows: '#ffb347',
  glow_generator: '#ff9a4a',
  glow_thermal: '#ff6a1a',
};

export class IslandView {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly def: IslandPlacement;
  private mats: Restorable[] = [];
  private anim: Anim = { water: [], spin: [], grow: [], glow: [], lava: [], float: [], ice: [] };
  private badges: { sprite: THREE.Sprite; port: PortDef }[] = [];
  private badgeGroup = new THREE.Group();
  restore = 0;
  private restoreTarget = 0;
  private scorch = 0;
  private scorchTarget = 0;
  active = false;
  lift = 0;
  liftTarget = 0;
  yaw = 0;
  yawTarget = 0;
  private bobPhase: number;
  readonly targetPos = new THREE.Vector3();
  /** While dragged: where the pointer holds the island (it follows quickly and leans into the motion). */
  carry: THREE.Vector3 | null = null;
  /** 1 = solid; lower while this island hides a lower tier from the camera (see World.updateOcclusion). */
  fadeTarget = 1;
  private fade = 1;
  /** Climate from the reality's law: 1 normal, < 1 cooled (vents crust over), > 1 overheated (vents roar). */
  private heat = 1;
  private heatTarget = 1;
  /** A frozen spring: its water stands still as ice instead of flowing. */
  private frozen = false;
  private ghost = false;
  private tilt = new THREE.Vector2();
  private lastPos = new THREE.Vector3();
  /** Seconds since landing from a drag (squash and settle); < 0 waits, NaN is idle. */
  private landT = Number.NaN;

  constructor(def: IslandPlacement, template: THREE.Object3D, reducedMotion: () => boolean) {
    this.def = def;
    this.reducedMotion = reducedMotion;
    this.bobPhase = def.id.length * 1.7 + def.slot;
    const model = template.clone(true);
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const src = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const cloned = src.map((m) => makeRestorable((m as THREE.MeshStandardMaterial).clone()));
      for (const c of cloned) c.userData.base = c.color.clone();
      mesh.material = Array.isArray(mesh.material) ? cloned : cloned[0]!;
      this.mats.push(...cloned);
      this.classify(mesh, cloned);
    });
    for (const m of this.mats) m.userData.ownAlpha = m.transparent;
    this.body.add(model);
    this.root.add(this.body);
    this.root.add(this.badgeGroup);
    this.root.userData.islandId = def.id;
  }

  private reducedMotion: () => boolean;

  private classify(mesh: THREE.Mesh, mats: THREE.MeshStandardMaterial[]) {
    const n = mesh.name;
    if (n.startsWith('water_')) {
      planarUV(mesh.geometry);
      for (const m of mats) {
        m.map = flowTexture().clone();
        m.map.needsUpdate = true;
        m.transparent = true;
        m.opacity = 0;
        m.emissive.set('#1aa6d6');
        m.emissiveIntensity = 0.35;
        m.roughness = 0.1;
        m.metalness = 0.1;
      }
      mesh.castShadow = false;
      mesh.visible = false;
      this.anim.water.push(mesh);
    } else if (n.startsWith('spin_')) {
      const axis = n[5] === 'x' ? new THREE.Vector3(1, 0, 0) : n[5] === 'y' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
      const speed = n.includes('gear2') ? -1.9 : n.includes('gear1') ? 1.2 : n.includes('clockhand') ? 0.35 : 0.8;
      this.anim.spin.push({ obj: mesh, axis, speed });
    } else if (n.startsWith('grow_')) {
      mesh.scale.y = 0.2;
      this.anim.grow.push(mesh);
    } else if (n.startsWith('glow_')) {
      for (const m of mats) {
        const base = GLOW_COLOR[n.replace(/\d+$/, '')];
        const hasEmit = m.emissive.getHex() !== 0 && m.emissiveIntensity > 0;
        if (base) m.emissive.set(base);
        else if (!hasEmit) m.emissive.copy(m.color);
        const on = base ? 2.2 : Math.max(1, m.emissiveIntensity);
        this.anim.glow.push({ mat: m, on, off: 0.05 });
        m.emissiveIntensity = 0.05;
      }
    } else if (n.startsWith('lava_')) {
      for (const m of mats) {
        m.emissive.set('#ff4a00');
        this.anim.lava.push(m);
      }
    } else if (n.startsWith('float_')) {
      this.anim.float.push({ obj: mesh, base: mesh.position.clone(), spin: n.includes('spin') });
    } else if (n.startsWith('ice_')) {
      for (const m of mats) m.transparent = true;
      this.anim.ice.push(mesh);
    }
  }

  /** Port badges ride above each terminal so the rules are readable at a glance. */
  buildBadges(rot: number) {
    this.badgeGroup.clear();
    this.badges = [];
    for (const p of rotatedPorts(this.def.type, rot)) {
      const kind: IconKind = p.res === 'crystal' ? 'crystal' : p.res;
      const s = new THREE.Sprite(badgeMaterial(kind, p.dir, false));
      s.scale.setScalar(1.9);
      s.renderOrder = 10;
      if (p.side === 'D') s.position.set(0, -1.6, 0);
      else {
        const [dx, dz] = [[0, -1], [1, 0], [0, 1], [-1, 0]][p.side]!;
        s.position.set(dx! * 5.6, TOP + 1.0, dz! * 5.6);
      }
      this.badgeGroup.add(s);
      this.badges.push({ sprite: s, port: p });
    }
  }

  setTint(hex: string) {
    const t = new THREE.Color(hex);
    for (const m of this.mats) if (m.userData.base && !m.userData.ownAlpha) m.color.copy(m.userData.base).multiply(t);
  }

  setBadgeVisibility(v: number) {
    v *= 0.5 + 0.5 * this.fade;
    for (const b of this.badges) b.sprite.material.opacity = v;
    this.badgeGroup.visible = v > 0.01;
  }

  applyStatus(st: IslandStatus | undefined, sourceActive: boolean) {
    this.active = !!st?.active;
    this.restoreTarget = this.active || sourceActive ? 1 : 0;
    this.scorchTarget = st?.scorched ? 1 : 0;
    const supplied = [...(st?.supplied ?? [])];
    for (const b of this.badges) {
      if (b.port.dir !== 'in') {
        b.sprite.material = badgeMaterial(b.port.res === 'crystal' ? 'crystal' : b.port.res, 'out', true);
        continue;
      }
      const res = b.port.res;
      const idx = supplied.findIndex((r) => res === 'relay' || r === res);
      const lit = idx >= 0;
      if (lit) supplied.splice(idx, 1);
      b.sprite.material = badgeMaterial(res === 'relay' && lit ? 'relay' : res, 'in', lit);
    }
  }

  setRotation(rot: number, instant: boolean) {
    this.yawTarget = -rot * (Math.PI / 2);
    // Keep the shortest visual turn.
    while (this.yawTarget - this.yaw > Math.PI) this.yawTarget -= Math.PI * 2;
    while (this.yawTarget - this.yaw < -Math.PI) this.yawTarget += Math.PI * 2;
    if (instant) this.yaw = this.yawTarget;
    this.buildBadges(rot);
  }

  /** Squash-and-settle after a drop; `delay` lets the island finish its short fall first. */
  land(delay = 0.16) {
    if (!this.reducedMotion()) this.landT = -delay;
  }

  update(dt: number, t: number) {
    const rm = this.reducedMotion();
    const k = rm ? 1 : 1 - Math.exp(-dt * 3.2);
    this.restore += (this.restoreTarget - this.restore) * (rm ? 1 : 1 - Math.exp(-dt * 2.2));
    this.scorch += (this.scorchTarget - this.scorch) * k;
    for (const m of this.mats) {
      m.userData.uRestore!.value = this.restore;
      m.userData.uScorch!.value = this.scorch;
    }
    this.yaw += (this.yawTarget - this.yaw) * (rm ? 1 : 1 - Math.exp(-dt * 12));
    this.lift += (this.liftTarget - this.lift) * (rm ? 1 : 1 - Math.exp(-dt * 10));
    this.body.rotation.y = this.yaw;
    this.updateFade(dt, rm);
    this.badgeGroup.rotation.y = 0;
    // Badges stay in world-aligned side positions (ports are rebuilt on rotation), body animates.
    const bob = rm ? 0 : Math.sin(t * 0.8 + this.bobPhase) * 0.12;
    this.lastPos.copy(this.root.position);
    if (this.carry) this.root.position.lerp(this.carry, rm ? 1 : 1 - Math.exp(-dt * 16));
    else this.root.position.lerp(this.targetPos, rm ? 1 : 1 - Math.exp(-dt * 9));
    // Lean into the motion while carried (top leads, like a lantern on a string), settle back when let go.
    let tx = 0;
    let tz = 0;
    if (this.carry && !rm && dt > 0) {
      const vx = (this.root.position.x - this.lastPos.x) / dt;
      const vz = (this.root.position.z - this.lastPos.z) / dt;
      const clamp = (v: number) => Math.max(-0.38, Math.min(0.38, v));
      tx = clamp(vz * 0.014) + Math.sin(t * 3.1) * 0.025;
      tz = clamp(-vx * 0.014) + Math.cos(t * 2.7) * 0.025;
    }
    const kt = rm ? 1 : 1 - Math.exp(-dt * 8);
    this.tilt.x += (tx - this.tilt.x) * kt;
    this.tilt.y += (tz - this.tilt.y) * kt;
    this.root.rotation.x = this.tilt.x;
    this.root.rotation.z = this.tilt.y;
    let sq = 0;
    if (!Number.isNaN(this.landT)) {
      this.landT += dt;
      if (this.landT > 0) sq = Math.exp(-this.landT * 6) * Math.sin(this.landT * 20);
      if (this.landT > 1) this.landT = Number.NaN;
    }
    this.body.scale.set(1 + 0.06 * sq, 1 - 0.1 * sq, 1 + 0.06 * sq);
    this.body.position.y = this.lift + bob;
    this.badgeGroup.position.y = this.lift + bob;

    const on = this.active;
    const e = this.restore;
    this.heat += (this.heatTarget - this.heat) * (rm ? 1 : 1 - Math.exp(-dt * 2));
    for (const w of this.anim.water) {
      const m = w.material as THREE.MeshStandardMaterial;
      const target = (this.frozen ? 0.95 : on ? 0.88 : 0) * this.fade;
      m.opacity += (target - m.opacity) * k;
      w.visible = m.opacity > 0.02;
      if (m.map && !rm && !this.frozen) m.map.offset.y = (t * 0.45) % 1;
      if (w.name === 'water_fall' || w.name === 'water_down') w.scale.y = Math.max(0.01, Math.min(1, m.opacity / (0.88 * Math.max(this.fade, 0.05))));
    }
    for (const s of this.anim.spin) if (on && !rm) s.obj.rotateOnAxis(s.axis, dt * s.speed);
    for (const g of this.anim.grow) g.scale.y += ((on ? 1 : 0.22) - g.scale.y) * (rm ? 1 : 1 - Math.exp(-dt * 1.8));
    for (const g of this.anim.glow) g.mat.emissiveIntensity += ((on ? g.on : g.off) - g.mat.emissiveIntensity) * k;
    const hz = this.heat;
    for (const l of this.anim.lava) l.emissiveIntensity = (3.5 + (rm ? 0 : Math.sin(t * (2.3 + hz * 2) + this.bobPhase) * 1.2 * hz)) * (0.35 + 0.65 * e) * hz;
    for (const f of this.anim.float) {
      const amp = on && !rm ? 1 : 0;
      f.obj.position.y = f.base.y + Math.sin(t * 1.6) * 0.18 * amp;
      if (f.spin && on && !rm) f.obj.rotation.y += dt * 0.6;
    }
    for (const ice of this.anim.ice) {
      const m = ice.material as THREE.MeshStandardMaterial;
      const target = (on ? 0 : 1) * this.fade;
      m.opacity += (target - m.opacity) * (rm ? 1 : 1 - Math.exp(-dt * (this.fade < 1 ? 8 : 1.2)));
      ice.visible = m.opacity > 0.02;
    }
  }

  /** What the reality's law does to this island right now (see World.setClimate). */
  setClimate(frozen: boolean, heat: number) {
    this.heatTarget = heat;
    if (frozen === this.frozen) return;
    this.frozen = frozen;
    for (const w of this.anim.water) {
      const m = w.material as THREE.MeshStandardMaterial;
      m.color.set(frozen ? '#e9f7ff' : '#ffffff');
      m.emissive.set(frozen ? '#9fd8ff' : '#1aa6d6');
      m.emissiveIntensity = frozen ? 0.5 : 0.35;
      m.roughness = frozen ? 0.35 : 0.1;
    }
  }

  /** Ghosting: an upper-tier island turns see-through (no depth write, no shadow) while it hides what is below. */
  private updateFade(dt: number, rm: boolean) {
    this.fade += (this.fadeTarget - this.fade) * (rm ? 1 : 1 - Math.exp(-dt * 8));
    if (Math.abs(this.fade - this.fadeTarget) < 0.01) this.fade = this.fadeTarget;
    const ghost = this.fade < 0.995;
    if (ghost !== this.ghost) {
      this.ghost = ghost;
      for (const m of this.mats) {
        if (m.userData.ownAlpha) continue;
        m.transparent = ghost;
        m.depthWrite = !ghost;
        m.opacity = 1;
        m.needsUpdate = true;
      }
      this.body.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && !o.name.startsWith('water_')) o.castShadow = !ghost;
      });
    }
    if (ghost) for (const m of this.mats) if (!m.userData.ownAlpha) m.opacity = this.fade;
  }

  /** True while see-through: taps go to what is behind it first. */
  get ghosted() {
    return this.fade < 0.7;
  }

  dispose() {
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        const ms = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        ms.forEach((m) => m.dispose());
      }
    });
  }
}
