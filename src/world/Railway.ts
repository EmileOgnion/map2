import * as THREE from '../engine';
import { mergeGeometries } from '../engine';
import type { WorldData } from './WorldData';
import type { City } from './City';

/**
 * The railway of the map cell, traced from the OpenStreetMap lines in map.json (tunnels are not in it):
 * ballasted track with rails, on a viaduct where the ground drops away. Trains (entities/Train.ts) run along `lines`.
 */

/** Quads between two rails of points, with u across and v along. `keep(i)` drops quads (openings at junctions). */
function strip(a: THREE.Vector3[], b: THREE.Vector3[], v: number[], keep: (i: number) => boolean = () => true, u0 = 0, u1 = 1) {
  const pos: number[] = [], uv: number[] = [];
  for (let i = 0; i < a.length - 1; i++) {
    if (!keep(i)) continue;
    const q = [a[i], b[i], b[i + 1], a[i], b[i + 1], a[i + 1]], t = [u0, v[i], u1, v[i], u1, v[i + 1], u0, v[i], u1, v[i + 1], u0, v[i + 1]];
    for (const p of q) pos.push(p.x, p.y, p.z);
    uv.push(...t);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals(); // not indexed, so every facet is flat
  return g;
}

const STEP = 4; // spacing of the samples along a line
const RAIL = 0.34; // rail head above the formation
const GAUGE = 1.067;

/** One running line, sampled every STEP metres in the direction of travel. */
export class Line {
  readonly x: number[] = [];
  readonly z: number[] = [];
  /** Height of the rail head. */
  readonly y: number[] = [];
  readonly length: number;
  /** Where the middle of a train calls; no stations are mapped yet. */
  stop = -Infinity;

  constructor(readonly name: string, pts: ArrayLike<number>) {
    const curve = new THREE.CatmullRomCurve3(Array.from({ length: pts.length / 2 }, (_v, i) => new THREE.Vector3(pts[i * 2], 0, pts[i * 2 + 1])), false, 'centripetal');
    const n = Math.round(curve.getLength() / STEP);
    for (const p of curve.getSpacedPoints(n)) {
      this.x.push(p.x);
      this.z.push(p.z);
    }
    this.length = n * STEP;
  }

  /** Position on the line at distance s (clamped to its ends). */
  at(s: number, out: THREE.Vector3) {
    const f = Math.max(0, Math.min(this.x.length - 1.001, s / STEP)), i = Math.floor(f), t = f - i;
    return out.set(this.x[i] + (this.x[i + 1] - this.x[i]) * t, this.y[i] + (this.y[i + 1] - this.y[i]) * t, this.z[i] + (this.z[i + 1] - this.z[i]) * t);
  }
}

function texture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 16;
  return t;
}
let seed = 5;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/** Ballast with concrete sleepers: 3.4 m across (u), four sleepers along (v). */
function trackBed() {
  return texture(256, 256, (ctx) => {
    ctx.fillStyle = '#6f675e';
    ctx.fillRect(0, 0, 256, 256);
    for (let k = 0; k < 16000; k++) {
      const v = 70 + Math.floor(rnd() * 80);
      ctx.fillStyle = `rgb(${v + 8},${v},${v - 8})`;
      ctx.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 2, 2 + rnd() * 2);
    }
    const x0 = (0.5 - 1.2 / 3.4) * 256, w = (2.4 / 3.4) * 256;
    for (let k = 0; k < 4; k++) {
      ctx.fillStyle = '#a9a69e';
      ctx.fillRect(x0, k * 64 + 20, w, 24);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(x0, k * 64 + 42, w, 2);
    }
    // rust staining under the rails
    ctx.fillStyle = 'rgba(96,58,34,0.35)';
    for (const s of [-1, 1]) ctx.fillRect(128 + (s * (GAUGE / 2) / 3.4) * 256 - 9, 0, 18, 256);
  });
}
function concrete() {
  return texture(256, 256, (ctx) => {
    ctx.fillStyle = '#aaa59c';
    ctx.fillRect(0, 0, 256, 256);
    for (let k = 0; k < 7000; k++) {
      const v = Math.floor(rnd() * 60);
      ctx.fillStyle = `rgba(${v},${v},${v},0.07)`;
      ctx.fillRect(rnd() * 256, rnd() * 256, 3, 3);
    }
    ctx.fillStyle = 'rgba(40,36,30,0.14)'; // water streaks
    for (let k = 0; k < 26; k++) ctx.fillRect(rnd() * 256, 0, 2 + rnd() * 5, 60 + rnd() * 196);
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillRect(0, 0, 256, 2);
  });
}
/** The mapped pieces of track joined end to end wherever one runs on straight into the next. */
function chains(rails: Float32Array[]) {
  const key = (x: number, z: number) => `${x.toFixed(1)},${z.toFixed(1)}`;
  const ends = new Map<string, { i: number; last: boolean }[]>();
  rails.forEach((r, i) => {
    for (const last of [false, true]) {
      const k = last ? key(r[r.length - 2], r[r.length - 1]) : key(r[0], r[1]);
      if (!ends.has(k)) ends.set(k, []);
      ends.get(k)!.push({ i, last });
    }
  });
  const used = new Set<number>(), out: number[][] = [];
  // longest first, so main lines are followed before the sidings that branch off them
  const order = rails.map((_r, i) => i).sort((a, b) => rails[b].length - rails[a].length);
  for (const first of order) {
    if (used.has(first)) continue;
    used.add(first);
    let pts = Array.from(rails[first]);
    for (let turn = 0; turn < 2; turn++) {
      for (;;) {
        const n = pts.length, hx = pts[n - 2] - pts[n - 4], hz = pts[n - 1] - pts[n - 3], hl = Math.hypot(hx, hz) || 1;
        let best: number[] | null = null, bi = -1, straight = 0.87; // no turn sharper than 30 degrees
        for (const { i, last } of ends.get(key(pts[n - 2], pts[n - 1])) ?? []) {
          if (used.has(i)) continue;
          const r = Array.from(rails[i]);
          if (last) {
            const back: number[] = [];
            for (let q = r.length - 2; q >= 0; q -= 2) back.push(r[q], r[q + 1]);
            r.splice(0, r.length, ...back);
          }
          const dx = r[2] - r[0], dz = r[3] - r[1], c = (dx * hx + dz * hz) / ((Math.hypot(dx, dz) || 1) * hl);
          if (c > straight) {
            straight = c;
            best = r;
            bi = i;
          }
        }
        if (!best) break;
        used.add(bi);
        pts = pts.concat(best.slice(2));
      }
      // now turn round and grow the other end (twice, so the chain keeps its mapped direction)
      const back: number[] = [];
      for (let q = pts.length - 2; q >= 0; q -= 2) back.push(pts[q], pts[q + 1]);
      pts = back;
    }
    out.push(pts);
  }
  return out;
}

/**
 * Where the lines run and how high. Separate from the drawing, because the buildings standing over the track
 * have to know before they are put up.
 */
export function layLines(data: WorldData, ground: (x: number, z: number) => number): Line[] {
  const lines = chains(data.rails)
    .map((pts, i) => new Line(`線路 ${i + 1}`, pts))
    .filter((l) => l.length >= 24);
  // rail level: the ground, evened out; dips are filled (and carried on a viaduct), never dug into
  for (const l of lines) {
    const g = l.x.map((x, i) => ground(x, l.z[i]));
    const smooth = (a: number[], r: number) => a.map((_v, i) => { const w = a.slice(Math.max(0, i - r), i + r + 1); return w.reduce((p, q) => p + q, 0) / w.length; });
    let y = smooth(g, 12).map((v, i) => Math.max(v, g[i]));
    y = smooth(y, 3).map((v, i) => Math.max(v, g[i]));
    l.y.push(...y.map((v) => v + RAIL));
  }
  return lines;
}

export class Railway {
  readonly group = new THREE.Group();

  constructor(readonly lines: Line[], private city: City) {
    if (!this.lines.length) return;
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const ground = (x: number, z: number) => city.groundHeight(x, z);

    // ---- geometry
    const bed: THREE.BufferGeometry[] = [], steel: THREE.BufferGeometry[] = [], deck: THREE.BufferGeometry[] = [];
    this.lines.forEach((l) => {
      const n = l.x.length;
      const nx: number[] = [], nz: number[] = [];
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), d = Math.hypot(l.x[b] - l.x[a], l.z[b] - l.z[a]) || 1;
        nx.push((l.z[b] - l.z[a]) / d); // to the left of travel
        nz.push(-(l.x[b] - l.x[a]) / d);
      }
      const side = (off: number, dy: number) => l.x.map((x, i) => V(x + nx[i] * off, l.y[i] + dy, l.z[i] + nz[i] * off));
      const along = l.x.map((_x, i) => (i * STEP) / 2.4);
      const metres = l.x.map((_x, i) => (i * STEP) / 6);
      bed.push(strip(side(1.7, -RAIL + 0.04), side(-1.7, -RAIL + 0.04), along));
      for (const s of [-1, 1]) {
        const c = (s * GAUGE) / 2;
        steel.push(strip(side(c + 0.035, 0), side(c - 0.035, 0), along));
        steel.push(strip(side(c + 0.035, 0), side(c + 0.06, -0.16), along), strip(side(c - 0.035, 0), side(c - 0.06, -0.16), along));
      }

      // viaduct wherever the formation stands clear of the ground
      const raised = l.x.map((x, i) => l.y[i] - RAIL - ground(x, l.z[i]) > 1.3);
      const up = (i: number) => raised[i] || raised[i + 1];
      if (raised.some(Boolean)) {
        const slab = -RAIL - 0.02;
        deck.push(strip(side(2.3, slab), side(-2.3, slab), metres, up));
        deck.push(strip(side(2.3, slab - 1.3), side(-2.3, slab - 1.3), metres, up));
        for (const s of [-1, 1]) {
          deck.push(strip(side(s * 2.3, slab + 1.0), side(s * 2.3, slab - 1.3), metres, up)); // parapet and girder face
          deck.push(strip(side(s * 2.3, slab + 1.0), side(s * 2.1, slab + 1.0), metres, up), strip(side(s * 2.1, slab + 1.0), side(s * 2.1, slab), metres, up));
        }
        for (let i = 2; i < n - 2; i += 4) {
          if (!raised[i]) continue;
          const x = l.x[i], z = l.z[i], road = city.nearestRoad(x, z, (e) => e.car, 24);
          if ((road && road.dist < road.edge.w / 2 + 1.4) || city.collision.pointBlocked(x, 0, z, 1)) continue; // roads run through under the spans
          const y0 = ground(x, z) - 0.5, y1 = l.y[i] - RAIL - 1.3;
          const pier = new THREE.BoxGeometry(1.5, y1 - y0, 3.4).toNonIndexed();
          pier.rotateY(Math.atan2(nx[i], nz[i]) + Math.PI / 2);
          pier.translate(x, (y0 + y1) / 2, z);
          deck.push(pier);
          city.collision.add({ x0: x - 0.9, z0: z - 0.9, x1: x + 0.9, z1: z + 0.9, top: y1 });
        }
      }

    });

    const both = THREE.DoubleSide;
    const add = (parts: THREE.BufferGeometry[], mat: THREE.Material, shadow: boolean) => {
      if (!parts.length) return;
      const mesh = new THREE.Mesh(mergeGeometries(parts), mat);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      for (const g of parts) g.dispose();
    };
    add(bed, new THREE.MeshStandardMaterial({ map: trackBed(), roughness: 0.95, side: both }), false);
    add(steel, new THREE.MeshStandardMaterial({ color: 0x8b8e92, roughness: 0.35, metalness: 0.85, side: both }), false);
    add(deck, new THREE.MeshStandardMaterial({ map: concrete(), roughness: 0.92, side: both }), true);
  }
}
