/**
 * How far along the segment from (ax, az) by (dx, dz) its closest point to (x, z) lies: 0 at the start, 1 at the end.
 * A segment of no length gives 0.
 */
export function segmentT(x: number, z: number, ax: number, az: number, dx: number, dz: number) {
  return Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
}

const boxes = new WeakMap<Float32Array, [number, number, number, number]>(); // x0, z0, x1, z1 of each outline

/** Whether (x, z) is within the outline. Asked for every survey point, so it rules out most by the box first. */
export function contains(p: Float32Array, x: number, z: number) {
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
