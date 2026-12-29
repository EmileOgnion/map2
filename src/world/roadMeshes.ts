import * as THREE from '../engine';
import type { CollisionWorld } from './Collision';
import { deckY } from './decks';
import { LANE, SHOULDER } from './lanes';
import { GeoBuilder, canvasTexture } from './meshes';
import type { RoadIndex } from './RoadIndex';
import { WorldData, Edge, terrainHeight } from './WorldData';

/** Slab and side walls of the elevated roads; the walls also stop cars and people from dropping off. */
function buildDeckSides(data: WorldData, index: RoadIndex, collision: CollisionWorld, group: THREE.Group) {
  const b = new GeoBuilder(), white = new THREE.Color(1, 1, 1);
  type P = [number, number, number];
  // a flat quad seen from the side `n` points to
  const face = (p: P, q: P, r: P, t: P, n: P) => {
    const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
    const front = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2] > 0;
    const i = (front ? [p, q, r, t] : [t, r, q, p]).map((v) => b.vert(v[0], v[1], v[2], n[0], n[1], n[2], 0, 0, white));
    b.quad(i[0], i[1], i[2], i[3]);
  };
  const WALL = 2 / 3, THICK = 0.25; // wall height above the road and its width
  for (const e of data.edges) {
    if (!e.deck) continue;
    const slab = e.car ? 0.9 : 0.35, half = e.w / 2, lift = 0.07 + (6 - e.k) * 0.012, p = e.pts;
    // samples along the edge, each with its way outwards: mitred at bends so that neighbouring pieces meet
    const at: { x: number; z: number; s: number; ox: number; oz: number }[] = [];
    let run = 0, last: [number, number] | null = null;
    for (let i = 0; i < p.length - 2; i += 2) {
      const sx = p[i + 2] - p[i], sz = p[i + 3] - p[i + 1], len = Math.hypot(sx, sz);
      if (len < 0.01) continue;
      const ox = sz / len, oz = -sx / len, n = Math.ceil(len / 1.5); // short pieces, so that a wall stops close to a joining road
      if (last) {
        const k = at[at.length - 1], d = Math.max(0.4, 1 + last[0] * ox + last[1] * oz);
        k.ox = (last[0] + ox) / d;
        k.oz = (last[1] + oz) / d;
      } else at.push({ x: p[i], z: p[i + 1], s: 0, ox, oz });
      for (let k = 1; k <= n; k++) at.push({ x: p[i] + (sx * k) / n, z: p[i + 1] + (sz * k) / n, s: run + (len * k) / n, ox, oz });
      last = [ox, oz];
      run += len;
    }
    // where the road goes on as another edge, mitre the ends against it too, or a sliver stays open at the joint
    for (const [end, node] of [[at[0], e.a], [at[at.length - 1], e.b]] as const) {
      if (!end) continue;
      let best = 0.7, on: [number, number] | null = null; // the neighbour most nearly in line, within 45 degrees
      for (const id of data.adj[node]) {
        const o = data.edges[id];
        if (o === e || !o.deck || o.car !== e.car) continue;
        const q = o.pts, n = q.length;
        // its direction at the node, turned to run the same way as this edge does there
        const out = o.a === node ? [q[2] - q[0], q[3] - q[1]] : [q[n - 4] - q[n - 2], q[n - 3] - q[n - 1]];
        const sign = (node === e.a ? -1 : 1) / (Math.hypot(out[0], out[1]) || 1);
        const ox = out[1] * sign, oz = -out[0] * sign, dot = ox * end.ox + oz * end.oz;
        if (dot > best) {
          best = dot;
          on = [ox, oz];
        }
      }
      if (!on) continue;
      const d = 1 + end.ox * on[0] + end.oz * on[1];
      end.ox = (end.ox + on[0]) / d;
      end.oz = (end.oz + on[1]) / d;
    }
    for (let k = 0; k < at.length - 1; k++) {
      const u = at[k], v = at[k + 1];
      const y0 = deckY(e.deck, u.s) + lift, y1 = deckY(e.deck, v.s) + lift;
      const point = (q: typeof u, y: number, o: number): P => [q.x + q.ox * o, y, q.z + q.oz * o];
      // a low ramp of a path stops at a road, and so must its sides
      if (!e.car && index.onCarRoad((u.x + v.x) / 2, (u.z + v.z) / 2, (y0 + y1) / 2 - lift, half)) continue;
      // underside
      face(point(u, y0 - slab, -half), point(u, y0 - slab, half), point(v, y1 - slab, half), point(v, y1 - slab, -half), [0, -1, 0]);
      for (const side of [1, -1]) {
        const len = Math.hypot(v.x - u.x, v.z - u.z) || 1, ox = ((v.z - u.z) / len) * side, oz = (-(v.x - u.x) / len) * side;
        const inner = half * side, outer = (half + THICK) * side;
        const mx = (u.x + v.x) / 2 + ox * (half + THICK), mz = (u.z + v.z) / 2 + oz * (half + THICK), my = (y0 + y1) / 2;
        // no wall where another road joins at this height, nor at the foot of a ramp
        // both ends of the piece as well as its middle: none of it may reach across the other road
        const covered = [[u.x, u.z, y0], [(u.x + v.x) / 2, (u.z + v.z) / 2, my], [v.x, v.z, y1]].some(([x, z, y]) =>
          index.covers(x + ox * (half + THICK), z + oz * (half + THICK), y, e.id, false, -0.3, 2.5, true)); // well into it, not just alongside
        const open = covered || my - terrainHeight(data, mx, mz) < 1;
        const top0 = y0 + (open ? 0 : WALL), top1 = y1 + (open ? 0 : WALL);
        face(point(u, y0 - slab, outer), point(v, y1 - slab, outer), point(v, top1, outer), point(u, top0, outer), [ox, 0, oz]);
        // no kerb across the mouth of a joining road
        if (!covered) face(point(u, top0, inner), point(v, top1, inner), point(v, top1, outer), point(u, top0, outer), [0, 1, 0]);
        if (open) continue;
        face(point(u, y0 - 0.1, inner), point(v, y1 - 0.1, inner), point(v, top1, inner), point(u, top0, inner), [-ox, 0, -oz]);
        const ring = [point(u, 0, inner), point(v, 0, inner), point(v, 0, outer), point(u, 0, outer)].flatMap((q) => [q[0], q[2]]);
        // the collision world wants the outline wound one way
        let area = 0;
        for (let q = 0, j = 6; q < 8; j = q, q += 2) area += ring[j] * ring[q + 1] - ring[q] * ring[j + 1];
        if (area < 0) ring.splice(0, 8, ring[6], ring[7], ring[4], ring[5], ring[2], ring[3], ring[0], ring[1]);
        collision.addPoly(ring, Math.max(y0, y1) + WALL, Math.min(y0, y1) - 0.4);
      }
    }
  }
  if (!b.idx.length) return;
  const mesh = new THREE.Mesh(b.build(), new THREE.MeshStandardMaterial({ color: 0xa9abad, roughness: 0.95 }));
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
}

interface RoadSite {
  data: WorldData;
  index: RoadIndex;
  collision: CollisionWorld;
  group: THREE.Group;
  rng: () => number; // shared with the rest of the city, so the order of the calls matters
  /** Lowers the drawn ground at (x, z) to at most `max`. */
  cutTerrain: (x: number, z: number, max: number) => void;
}

/** Draws the roads: a textured ribbon along each, caps on the junctions, and the sides of the elevated ones. */
export function buildRoads({ data, index, collision, group, rng, cutTerrain }: RoadSite) {
  const H = (x: number, z: number) => terrainHeight(data, x, z);
  const white = new THREE.Color(1, 1, 1);
  // ---------- roads
  const asphalt = (marks: (ctx: CanvasRenderingContext2D, s: number) => void, base = '#5d6067') =>
    canvasTexture(256, (ctx, s) => {
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, s, s);
      for (let k = 0; k < 2600; k++) {
        const v = 70 + Math.floor(rng() * 60);
        ctx.fillStyle = `rgba(${v},${v},${v + 3},0.35)`;
        ctx.fillRect(rng() * s, rng() * s, 1.6, 1.6);
      }
      marks(ctx, s);
    });
  const line = 'rgba(238,238,232,0.92)';
  const roadMat = (tex: THREE.Texture, offset: number) => {
    const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset });
    return m;
  };
  const mats = [
    roadMat(asphalt((ctx, s) => { ctx.fillStyle = line; ctx.fillRect(6, 0, 4, s); ctx.fillRect(s - 10, 0, 4, s); ctx.fillRect(s / 2 - 2, 0, 4, s * 0.5); }), -4), // two-way
    roadMat(asphalt((ctx, s) => { ctx.fillStyle = line; ctx.fillRect(6, 0, 4, s); ctx.fillRect(s - 10, 0, 4, s); ctx.fillRect(s / 2 - 2, 0, 3, s * 0.45); }), -4), // one-way, two lanes
    roadMat(asphalt(() => {}), -3), // residential / service
    roadMat(asphalt((ctx, s) => { ctx.strokeStyle = 'rgba(90,80,70,0.5)'; for (let k = 0; k <= 8; k++) { ctx.strokeRect(k * 32, 0, 32, s); ctx.strokeRect(0, k * 32, s, 32); } }, '#b9aa98'), -2), // pedestrian street
    roadMat(asphalt(() => {}, '#a89f8f'), -1), // footpath
    roadMat(asphalt(() => {}), -5), // junction caps
  ];
  // roads with a set number of lanes get markings to match, one material per combination
  const laned = new Map<string, number>(); // -> index in mats
  const lanedMat = (e: Edge) => {
    const key = `${e.lanes},${e.oneway}`;
    let k = laned.get(key);
    if (k === undefined) {
      const count = e.oneway ? e.lanes : e.lanes * 2, width = e.w;
      k = mats.push(roadMat(asphalt((ctx, s) => {
        const px = s / width; // the texture spans the road
        ctx.fillStyle = line;
        for (let i = 0; i <= count; i++) {
          const x = (SHOULDER + i * LANE) * px, edge = i === 0 || i === count, centre = !e.oneway && i === e.lanes;
          const w = Math.max(1.5, (centre ? 0.2 : 0.14) * px);
          ctx.fillStyle = centre && e.lanes > 1 ? '#e8c33c' : line;
          ctx.fillRect(x - w / 2, 0, w, edge || (centre && e.lanes > 1) ? s : s * 0.5);
        }
      }), -4)) - 1;
      laned.set(key, k);
      rb.push(new GeoBuilder());
    }
    return k;
  };
  const rb = mats.map(() => new GeoBuilder());
  const tmp: number[] = [];
  for (const e of data.edges) {
    const b = rb[e.lanes ? lanedMat(e) : e.k >= 6 ? 4 : e.k === 5 ? 3 : e.k >= 3 ? 2 : e.oneway ? (e.w >= 6 ? 1 : 2) : 0];
    // resample so the ribbon follows the terrain
    tmp.length = 0;
    const p = e.pts;
    for (let i = 0; i < p.length - 2; i += 2) {
      const sx = p[i + 2] - p[i], sz = p[i + 3] - p[i + 1], n = Math.max(1, Math.ceil(Math.hypot(sx, sz) / (e.car ? 5 : 1.5))); // paths are cut where roads run
      for (let s = 0; s < n; s++) tmp.push(p[i] + (sx * s) / n, p[i + 1] + (sz * s) / n);
    }
    tmp.push(p[p.length - 2], p[p.length - 1]);
    const m = tmp.length / 2, half = e.w / 2, lift = 0.07 + (6 - e.k) * 0.012; // roadHeight() mirrors this
    let run = 0, prevL = -1, prevR = -1;
    let lastL = [0, 0, 0], lastR = [0, 0, 0];
    for (let i = 0; i < m; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(m - 1, i + 1);
      let dx = tmp[i1 * 2] - tmp[i0 * 2], dz = tmp[i1 * 2 + 1] - tmp[i0 * 2 + 1];
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      if (i > 0) run += Math.hypot(tmp[i * 2] - tmp[i * 2 - 2], tmp[i * 2 + 1] - tmp[i * 2 - 1]);
      const x = tmp[i * 2], z = tmp[i * 2 + 1];
      const lx = x + dz * half, lz = z - dx * half, rx = x - dz * half, rz = z + dx * half;
      // on the ground each kerb follows the terrain; a deck is level across
      const deck = e.deck ? deckY(e.deck, run) : null;
      const ly = (deck ?? H(lx, lz)) + lift, ry = (deck ?? H(rx, rz)) + lift;
      const L = b.vert(lx, ly, lz, 0, 1, 0, 0, run / 10, white);
      const R = b.vert(rx, ry, rz, 0, 1, 0, 1, run / 10, white);
      // a road has priority: no path is drawn on it (one well above or below it still is)
      const hidden = i > 0 && !e.car && index.onCarRoad((x + tmp[i * 2 - 2]) / 2, (z + tmp[i * 2 - 1]) / 2, (ly + ry) / 2 - lift, half);
      if (i > 0 && !hidden) b.quad(prevL, prevR, R, L);
      prevL = L; prevR = R;
      // keep the ground under this stretch of road below its surface
      const curL = [lx, ly, lz], curR = [rx, ry, rz];
      // a raised deck needs no cutting below it
      if (i > 0 && (deck === null || deck - H(x, z) < 1)) {
        const along = 4, across = Math.max(2, Math.ceil(e.w / 2));
        for (let s = 0; s <= along; s++)
          for (let t = 0; t <= across; t++) {
            const at = (k: number) => {
              const l0 = lastL[k] + (curL[k] - lastL[k]) * (s / along), r0 = lastR[k] + (curR[k] - lastR[k]) * (s / along);
              return l0 + (r0 - l0) * (t / across);
            };
            cutTerrain(at(0), at(2), at(1) - 0.05);
          }
      }
      lastL = curL; lastR = curR;
    }
  }
  // junction caps hide overlapping lane paint
  for (let n = 0; n < data.adj.length; n++) {
    const es = data.adj[n].map((id) => data.edges[id]).filter((e) => e.car);
    if (es.length < 3) continue;
    const r = Math.max(...es.map((e) => e.w)) * 0.56, x = data.nodes[n * 2], z = data.nodes[n * 2 + 1];
    const up = data.adj[n].map((id) => data.edges[id]).find((e) => e.deck);
    const deck = up ? deckY(up.deck!, up.a === n ? 0 : up.len) : null;
    const b = rb[5], c = b.vert(x, (deck ?? H(x, z)) + 0.16, z, 0, 1, 0, 0.5, 0.5, white);
    let prev = -1, first = -1;
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      const v = b.vert(px, (deck ?? H(px, pz)) + 0.16, pz, 0, 1, 0, 0.5 + Math.cos(a) * 0.4, 0.5 + Math.sin(a) * 0.4, white);
      if (prev >= 0) b.idx.push(c, v, prev);
      else first = v;
      prev = v;
    }
    b.idx.push(c, first, prev);
  }
  buildDeckSides(data, index, collision, group);
  rb.forEach((b, k) => {
    if (!b.idx.length) return;
    const mesh = new THREE.Mesh(b.build(), mats[k]);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    group.add(mesh);
  });
}
