/**
 * Water surfaces for the outlines in map.json (`water`: imported with the map, or drawn in the editor). To look at
 * only: nothing stops people or cars. The survey has no water levels, so each spot lies a little above the lowest
 * ground under water near it: flat on a pond, following a river downhill. The surface is cut to the outline, and the
 * ground is shaped to suit: survey points close to the outline are moved onto it, at the water's height, so that the
 * shore runs along the outline and not along the survey grid; those further in are dug down (not beside a car road).
 * Bare ground (`bare`, drawn in the editor) is land: it is cut out of any water it lies on.
 */
import * as THREE from '../engine';
import type { WorldData } from './WorldData';
import { segmentT } from '../segment';

const ABOVE = 0.3; // metres of water over the lowest ground nearby
const REACH = 5; // how far "nearby" goes, in survey cells
const BED = 0.3; // how far under the surface the dug ground lies
const DRY = 0.2; // how far above the surface bare ground within the water stands

type Point = [number, number];

/** Where the row at `z` crosses the outline, in order along x. */
function crossings(p: Float32Array, z: number) {
  const out: number[] = [];
  for (let i = 0, k = p.length - 2; i < p.length; k = i, i += 2)
    if (p[i + 1] > z !== p[k + 1] > z) out.push(p[i] + ((z - p[i + 1]) / (p[k + 1] - p[i + 1])) * (p[k] - p[i]));
  return out.sort((a, b) => a - b);
}

const boxes = new WeakMap<Float32Array, [number, number, number, number]>(); // x0, z0, x1, z1 of each outline

/** Whether (x, z) is within the outline. Asked for every survey point, so it rules out most by the box first. */
function contains(p: Float32Array, x: number, z: number) {
  let box = boxes.get(p);
  if (!box) {
    box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 2) {
      box = [Math.min(box[0], p[i]), Math.min(box[1], p[i + 1]), Math.max(box[2], p[i]), Math.max(box[3], p[i + 1])];
    }
    boxes.set(p, box);
  }
  if (x < box[0] || z < box[1] || x > box[2] || z > box[3]) return false;
  let odd = false;
  for (let i = 0, k = p.length - 2; i < p.length; k = i, i += 2)
    if (p[i + 1] > z !== p[k + 1] > z && p[i] + ((z - p[i + 1]) / (p[k + 1] - p[i + 1])) * (p[k] - p[i]) < x) odd = !odd;
  return odd;
}

/** The z of every place where the two outlines cross. */
function meetings(p: Float32Array, q: Float32Array) {
  const out: number[] = [];
  for (let i = 0, k = p.length - 2; i < p.length; k = i, i += 2) {
    const ax = p[i] - p[k], az = p[i + 1] - p[k + 1];
    for (let j = 0, m = q.length - 2; j < q.length; m = j, j += 2) {
      const bx = q[j] - q[m], bz = q[j + 1] - q[m + 1], det = ax * bz - az * bx;
      if (Math.abs(det) < 1e-6) continue;
      const t = ((q[m] - p[k]) * bz - (q[m + 1] - p[k + 1]) * bx) / det, u = ((q[m] - p[k]) * az - (q[m + 1] - p[k + 1]) * ax) / det;
      if (t > 0 && t < 1 && u > 0 && u < 1) out.push(p[k + 1] + az * t);
    }
  }
  return out;
}

/** The part of a convex shape on one side of x = `at` (`side` 1: right of it, -1: left of it). */
function clip(shape: Point[], at: number, side: 1 | -1) {
  const out: Point[] = [];
  shape.forEach((a, i) => {
    const b = shape[(i + 1) % shape.length], da = (a[0] - at) * side, db = (b[0] - at) * side;
    if (da >= 0) out.push(a);
    if (da * db < 0) out.push([at, a[1] + ((b[1] - a[1]) * da) / (da - db)]);
  });
  return out;
}

/** Call after the decks are built (it spares the roads that stay on the ground) and before the ground is drawn. */
export function waterMesh(data: WorldData) {
  const { nx, nz, cell, hx, hz, dem } = data;
  const bare = (x: number, z: number) => data.bare.some((g) => contains(g, x, z));
  const wetAt = (x: number, z: number) => data.water.some((p) => contains(p, x, z)) && !bare(x, z);
  const inside = new Uint8Array(nx * nz); // survey points under water
  const land = new Uint8Array(nx * nz); // survey points of bare ground within an outline
  for (const p of data.water)
    for (let j = 0; j < nz; j++) {
      const z = -hz + j * cell, cuts = crossings(p, z);
      for (let c = 0; c + 1 < cuts.length; c += 2)
        for (let i = Math.max(0, Math.ceil((cuts[c] + hx) / cell)); i < nx && -hx + i * cell <= cuts[c + 1]; i++) {
          const x = -hx + i * cell;
          (bare(x, z) ? land : inside)[j * nx + i] = 1;
        }
    }
  if (!inside.includes(1)) return null;

  // the lowest ground under water within reach of each point (along x, then along z)
  let low = new Float32Array(nx * nz).fill(Infinity);
  for (let v = 0; v < low.length; v++) if (inside[v]) low[v] = dem[v] * 0.01;
  for (const [step, count, stride, lines] of [[1, nx, nx, nz], [nx, nz, 1, nx]]) {
    const out = low.slice();
    for (let l = 0; l < lines; l++)
      for (let i = 0; i < count; i++)
        for (let d = -REACH; d <= REACH; d++)
          if (i + d >= 0 && i + d < count) out[l * stride + i * step] = Math.min(out[l * stride + i * step], low[l * stride + (i + d) * step]);
    low = out;
  }
  /** Height of the water surface at (x, z). */
  const level = (x: number, z: number) => {
    const u = Math.min(Math.max((x + hx) / cell, 0), nx - 1.001), w = Math.min(Math.max((z + hz) / cell, 0), nz - 1.001);
    const i = Math.floor(u), j = Math.floor(w), fu = u - i, fw = w - j, o = j * nx + i;
    let sum = 0, weight = 0;
    for (const [v, k] of [[o, (1 - fu) * (1 - fw)], [o + 1, fu * (1 - fw)], [o + nx, (1 - fu) * fw], [o + nx + 1, fu * fw]])
      if (low[v] < Infinity) {
        sum += low[v] * (k + 1e-6);
        weight += k + 1e-6;
      }
    return weight ? sum / weight + ABOVE : null;
  };

  // survey points beside a car road on the ground stay as they are, so that the road does not go under (paths along
  // the water give way, or the shore would be saw-toothed)
  const road = new Uint8Array(nx * nz);
  /** Calls `f` with every survey point within `reach` of the line, and the nearest point of the line to it. */
  const near = (p: ArrayLike<number>, closed: boolean, reach: number, f: (v: number, x: number, z: number, d: number) => void) => {
    for (let k = 0; k < p.length - (closed ? 0 : 2); k += 2) {
      const ax = p[k], az = p[k + 1], bx = p[(k + 2) % p.length] - ax, bz = p[(k + 3) % p.length] - az, len2 = bx * bx + bz * bz || 1;
      for (let j = Math.max(0, Math.ceil((Math.min(az, az + bz) - reach + hz) / cell)); j < nz && -hz + j * cell <= Math.max(az, az + bz) + reach; j++)
        for (let i = Math.max(0, Math.ceil((Math.min(ax, ax + bx) - reach + hx) / cell)); i < nx && -hx + i * cell <= Math.max(ax, ax + bx) + reach; i++) {
          const x = -hx + i * cell, z = -hz + j * cell, t = segmentT(x, z, ax, az, bx, bz);
          const d = Math.hypot(x - ax - bx * t, z - az - bz * t);
          if (d <= reach) f(j * nx + i, ax + bx * t, az + bz * t, d);
        }
    }
  };
  for (const e of data.edges) if (!e.deck && e.car) near(e.pts, false, e.w / 2 + 1, (v) => (road[v] = 1));

  // the shore: each point within half a cell's diagonal of an outline goes to the nearest place on it
  const moved = new Map<number, Point>(), from = new Float32Array(nx * nz).fill(Infinity);
  const shore = (p: Float32Array, is: (x: number, z: number) => boolean) =>
    near(p, true, cell * 0.72, (v, x, z, d) => {
      const i = v % nx, j = Math.floor(v / nx);
      if (road[v] || d >= from[v] || !i || !j || i === nx - 1 || j === nz - 1 || !is(x, z)) return; // the map's border stays put
      from[v] = d;
      moved.set(v, [x, z]);
    });
  for (const p of data.water) shore(p, (x, z) => !bare(x, z));
  // where bare ground reaches into the water, its own outline is the shore
  for (const g of data.bare) shore(g, (x, z) => data.water.some((p) => contains(p, x, z)));
  const set = (v: number, y: number) => (dem[v] = Math.max(0, Math.round(y * 100)));
  for (const [v, [x, z]] of moved) {
    const y = level(x, z);
    if (y === null) moved.delete(v);
    else set(v, y - 0.02);
  }
  for (let v = 0; v < dem.length; v++) {
    if (road[v] || moved.has(v)) continue;
    if (inside[v]) set(v, Math.min(dem[v] * 0.01, low[v] + ABOVE - BED));
    else if (land[v] && low[v] < Infinity) set(v, Math.max(dem[v] * 0.01, low[v] + ABOVE + DRY));
  }

  // the surface: cut into strips at every corner and grid line, then into pieces one cell wide
  const pos: number[] = [];
  const corner = ([x, z]: Point) => pos.push(x, level(x, z) ?? 0, z);
  for (const p of data.water) {
    let top = Infinity, bottom = -Infinity;
    for (let i = 1; i < p.length; i += 2) {
      top = Math.min(top, p[i]);
      bottom = Math.max(bottom, p[i]);
    }
    top = Math.max(top, -hz);
    bottom = Math.min(bottom, -hz + (nz - 1) * cell);
    const rows = [top, bottom];
    const add = (z: number) => z > top && z < bottom && rows.push(z);
    for (let i = 1; i < p.length; i += 2) add(p[i]);
    for (const g of data.bare) {
      for (let i = 1; i < g.length; i += 2) add(g[i]);
      meetings(p, g).forEach(add);
    }
    for (let z = -hz + Math.ceil((top + hz) / cell) * cell; z < bottom; z += cell) rows.push(z);
    rows.sort((a, b) => a - b);
    for (let r = 0; r + 1 < rows.length; r++) {
      const z0 = rows[r], z1 = rows[r + 1], zm = (z0 + z1) / 2;
      if (z1 - z0 < 1e-3) continue;
      type Side = [number, number, number]; // x of a side of an outline at z0, the middle and z1
      const spans = (q: Float32Array) => {
        const sides: Side[] = [];
        for (let i = 0, k = q.length - 2; i < q.length; k = i, i += 2) {
          if (q[i + 1] > zm === q[k + 1] > zm) continue;
          const at = (z: number) => q[i] + ((z - q[i + 1]) / (q[k + 1] - q[i + 1])) * (q[k] - q[i]);
          sides.push([at(z0), at(zm), at(z1)]);
        }
        sides.sort((a, b) => a[1] - b[1]);
        const out: [Side, Side][] = [];
        for (let s = 0; s + 1 < sides.length; s += 2) out.push([sides[s], sides[s + 1]]);
        return out;
      };
      let wet = spans(p);
      for (const g of data.bare)
        for (const [gl, gr] of spans(g))
          wet = wet.flatMap(([a, b]) => {
            if (gr[1] <= a[1] || gl[1] >= b[1]) return [[a, b] as [Side, Side]];
            const left: [Side, Side][] = gl[1] > a[1] ? [[a, gl]] : [];
            return gr[1] < b[1] ? [...left, [gr, b] as [Side, Side]] : left;
          });
      for (const [[l, , l1], [rt, , rt1]] of wet) {
        const shape: Point[] = [[l, z0], [rt, z0], [rt1, z1], [l1, z1]];
        const first = Math.max(0, Math.floor((Math.min(l, l1) + hx) / cell)), last = Math.min(nx - 2, Math.floor((Math.max(rt, rt1) + hx) / cell));
        const emit = (from: number, to: number) => {
          const piece = clip(clip(shape, from, 1), to, -1);
          for (let t = 1; t + 1 < piece.length; t++) [piece[0], piece[t + 1], piece[t]].forEach(corner);
        };
        // cells next to one another at one height (the open sea) become a single piece
        let start = 0, flat: number | null = null;
        for (let i = first; i <= last + 1; i++) {
          const x = -hx + i * cell;
          const heights = i <= last ? [level(x, z0), level(x + cell, z0), level(x, z1), level(x + cell, z1)] : [];
          const h = heights.length && heights.every((y) => y !== null && Math.abs(y - heights[0]!) < 0.01) ? heights[0] : null;
          if (flat !== null && h !== null && Math.abs(h - flat) < 0.01) continue;
          if (flat !== null) emit(start, x);
          flat = h;
          start = x;
          if (h === null && i <= last && level(x + cell / 2, zm) !== null) emit(x, x + cell);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(pos, (_v, i) => (i % 3 === 1 ? 1 : 0)), 3));
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x2e5a73, roughness: 0.12, metalness: 0.2 }));
  mesh.receiveShadow = true;
  return { mesh, moved, wet: wetAt };
}
