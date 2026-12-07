import * as THREE from 'three';
import type { Link } from '../../shared/engine/types';
import { RES_HEX } from '../ui/icons';

const vert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const frag = /* glsl */ `
uniform vec3 uColor;
uniform float uTime;
uniform float uOpacity;
uniform float uSpeed;
varying vec2 vUv;
void main() {
  float pulse = 0.5 + 0.5 * sin((vUv.x * 18.0 - uTime * uSpeed) * 3.14159);
  float edge = 1.0 - abs(vUv.y - 0.5) * 2.0;
  float a = (0.35 + 0.65 * pow(pulse, 3.0)) * smoothstep(0.0, 0.6, edge);
  gl_FragColor = vec4(uColor * (1.2 + pulse), a * uOpacity);
}`;

export type LinkEnd = { from: THREE.Vector3; to: THREE.Vector3 };

/** Glowing animated conduits for every resource link the simulation produced. */
export class LinkLayer {
  readonly group = new THREE.Group();
  private items: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; key: string; born: number; weak: boolean }[] = [];
  ghost = false;

  constructor(ghost = false) {
    this.ghost = ghost;
  }

  set(links: Link[], ends: (l: Link) => LinkEnd | null, now: number): string[] {
    const keep = new Set<string>();
    const added: string[] = [];
    for (const l of links) {
      const key = `${l.from}>${l.to}>${l.res}>${l.kind}`;
      keep.add(key);
      const existing = this.items.find((i) => i.key === key);
      const e = ends(l);
      if (!e) continue;
      if (existing) {
        this.group.remove(existing.mesh);
        existing.mesh.geometry.dispose();
        existing.mesh.geometry = this.geometry(l, e);
        existing.weak = !l.amount || !!l.stalled;
        this.group.add(existing.mesh);
        continue;
      }
      const mat = new THREE.ShaderMaterial({
        vertexShader: vert,
        fragmentShader: frag,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uColor: { value: new THREE.Color(RES_HEX[l.res === 'crystal' ? 'crystal' : l.res]) },
          uTime: { value: 0 },
          uOpacity: { value: 0 },
          uSpeed: { value: l.kind === 'bridge' || l.kind === 'quantum' ? 3.2 : l.kind === 'rift' ? 2.4 : 1.8 },
        },
      });
      const mesh = new THREE.Mesh(this.geometry(l, e), mat);
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.items.push({ mesh, mat, key, born: now, weak: !l.amount || !!l.stalled });
      added.push(key);
    }
    this.items = this.items.filter((i) => {
      if (keep.has(i.key)) return true;
      this.group.remove(i.mesh);
      i.mesh.geometry.dispose();
      i.mat.dispose();
      return false;
    });
    return added;
  }

  private geometry(l: Link, e: LinkEnd): THREE.BufferGeometry {
    const a = e.from;
    const b = e.to;
    const mid = a.clone().lerp(b, 0.5);
    let curve: THREE.Curve<THREE.Vector3>;
    let radius = 0.22;
    if (l.kind === 'bridge' || l.kind === 'quantum' || l.kind === 'rift') {
      // Rifts and quantum links leap between realities: a tall arc through the portal.
      mid.y += a.distanceTo(b) * (l.kind === 'bridge' ? 0.28 : 0.22) + (l.kind === 'bridge' ? 0 : 4);
      curve = new THREE.QuadraticBezierCurve3(a, mid, b);
      radius = 0.32;
    } else if (l.kind === 'cascade') {
      const c1 = a.clone();
      c1.y = (a.y + b.y) / 2;
      curve = new THREE.CubicBezierCurve3(a, c1, new THREE.Vector3(b.x, c1.y, b.z), b);
      radius = 0.3;
    } else {
      mid.y += 0.6;
      curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    }
    // Conduit thickness shows how many units flow (capacity model): 1 unit thin, 4+ thick.
    const flow = 0.7 + 0.2 * Math.min(5, Math.max(0, l.amount ?? 1));
    return new THREE.TubeGeometry(curve, 24, radius * flow * (this.ghost ? 0.8 : 1), 8, false);
  }

  update(dt: number, t: number, reduced: boolean) {
    for (const i of this.items) {
      i.mat.uniforms.uTime!.value = reduced ? 0 : t;
      const target = (this.ghost ? 0.45 : 1) * (i.weak ? 0.25 : 1);
      i.mat.uniforms.uOpacity!.value += (target - i.mat.uniforms.uOpacity!.value) * Math.min(1, dt * 4);
    }
  }

  clear() {
    this.set([], () => null, 0);
  }
}
