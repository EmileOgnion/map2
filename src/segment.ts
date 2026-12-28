/**
 * How far along the segment from (ax, az) by (dx, dz) its closest point to (x, z) lies: 0 at the start, 1 at the end.
 * A segment of no length gives 0.
 */
export function segmentT(x: number, z: number, ax: number, az: number, dx: number, dz: number) {
  return Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
}
