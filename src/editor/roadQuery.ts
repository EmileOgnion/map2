/** Questions about the roads: which one is under the pointer, and what a click there would do. Nothing is changed. */
import { segmentT } from '../segment';
import { items, view, round, type Road } from './state';

/** The road or footpath under the pointer, or -1. `car` limits the search to one of the two. */
export function roadAt(x: number, z: number, car?: boolean) {
  let best = -1, bd = Infinity;
  (items.road as Road[]).forEach((r, k) => {
    if (car !== undefined && r.car !== car) return;
    const p = r.pts, reach = Math.max(r.w / 2, 7 / view.scale);
    for (let i = 0; i < p.length - 2; i += 2) {
      const sx = p[i + 2] - p[i], sz = p[i + 3] - p[i + 1];
      const t = segmentT(x, z, p[i], p[i + 1], sx, sz);
      const d = Math.hypot(p[i] + sx * t - x, p[i + 1] + sz * t - z);
      if (d < reach && d < bd) {
        best = k;
        bd = d;
      }
    }
  });
  return best;
}

/** Where on road `k` the pointer is: the segment and the point, or null within 2 m of either end. */
export function cutPoint(k: number, x: number, z: number) {
  const p = (items.road[k] as Road).pts;
  let best = { i: 0, x: 0, z: 0, d: Infinity, along: 0 }, run = 0;
  for (let i = 0; i < p.length - 2; i += 2) {
    const sx = p[i + 2] - p[i], sz = p[i + 3] - p[i + 1], len = Math.hypot(sx, sz);
    const t = segmentT(x, z, p[i], p[i + 1], sx, sz);
    const qx = p[i] + sx * t, qz = p[i + 1] + sz * t, d = Math.hypot(qx - x, qz - z);
    if (d < best.d) best = { i, x: round(qx), z: round(qz), d, along: run + len * t };
    run += len;
  }
  return best.along > 2 && best.along < run - 2 ? best : null;
}

/** The road a new one would join at (x, z), and where on it: an existing end if one is close, else a new cut. */
export function joinAt(x: number, z: number) {
  const k = roadAt(x, z);
  if (k < 0) return null;
  const r = items.road[k] as Road, p = r.pts, snap = Math.max(3, 9 / view.scale);
  const toA = Math.hypot(p[0] - x, p[1] - z), toB = Math.hypot(p.at(-2)! - x, p.at(-1)! - z);
  if (Math.min(toA, toB) < snap) return toA <= toB ? { k, node: r.a, x: p[0], z: p[1] } : { k, node: r.b, x: p.at(-2)!, z: p.at(-1)! };
  const at = cutPoint(k, x, z);
  if (at) return { k, node: -1, x: at.x, z: at.z };
  // too close to an end to cut there: use the end
  return toA <= toB ? { k, node: r.a, x: p[0], z: p[1] } : { k, node: r.b, x: p.at(-2)!, z: p.at(-1)! };
}

/**
 * What a click at (x, z) would take out of a junction: the road under the pointer and, so that a street running
 * through stays in one piece, its straight continuation on the far side. Null where nothing is joined.
 */
export function detachAt(x: number, z: number) {
  const k = roadAt(x, z);
  if (k < 0) return null;
  const roads = items.road as Road[], r = roads[k];
  const node = Math.hypot(r.pts[0] - x, r.pts[1] - z) <= Math.hypot(r.pts.at(-2)! - x, r.pts.at(-1)! - z) ? r.a : r.b;
  const here = roads.flatMap((o, i) => (o.a === node || o.b === node ? [i] : []));
  if (here.length < 2) return null;
  // which way a road leaves the junction
  const away = (o: Road) => {
    const p = o.pts, n = p.length;
    const [dx, dz] = o.a === node ? [p[2] - p[0], p[3] - p[1]] : [p[n - 4] - p[n - 2], p[n - 3] - p[n - 1]];
    const len = Math.hypot(dx, dz) || 1;
    return [dx / len, dz / len];
  };
  const [ux, uz] = away(r);
  let next = -1, best = -0.82; // within 35 degrees of straight on
  for (const i of here) {
    const [vx, vz] = away(roads[i]), dot = ux * vx + uz * vz;
    if (i !== k && roads[i].car === r.car && dot < best) [next, best] = [i, dot];
  }
  // one street in two pieces is not a junction; two roads meeting at an angle can still be pulled apart
  if (here.length === 2 && next >= 0) return null;
  return { node, roads: next >= 0 ? [k, next] : [k] };
}
