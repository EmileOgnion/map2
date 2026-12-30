/**
 * map.json and dem.bin turned into the game's data. Nothing here needs a browser, so tools/ can use it too.
 */
import { laneWidth } from './lanes';
import type { Edge, WorldData } from './WorldData';

const dm = (a: number[]) => Float32Array.from(a, (v) => v / 10);

export function parseMap(raw: any, demBuf: ArrayBuffer): Omit<WorldData, 'stores' | 'ground' | 'far' | 'landmarks'> {
  const nodes = dm(raw.nodes);
  const adj: number[][] = Array.from({ length: nodes.length / 2 }, () => []);
  const edges: Edge[] = raw.edges.map((e: any[], id: number) => {
    const pts = dm(e[7]);
    let len = 0;
    for (let i = 2; i < pts.length; i += 2) len += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
    adj[e[0]].push(id);
    if (e[1] !== e[0]) adj[e[1]].push(id);
    const motorway = e[2] === 7; // drawn and driven like an arterial
    return { id, a: e[0], b: e[1], k: motorway ? 0 : e[2], motorway, lanes: e[9] ?? 0, w: e[9] ? laneWidth(e[9], !!e[6]) : e[3] / 10, car: !!e[4], ai: !!e[5], oneway: !!e[6], bridge: e[8] ?? 0, pts, len };
  });
  return {
    hx: raw.hx, hz: raw.hz, cell: raw.cell, nx: raw.nx, nz: raw.nz,
    dem: new Uint16Array(demBuf),
    farScale: raw.farScale,
    origin: raw.origin,
    nodes, edges, adj,
    buildings: raw.buildings.map((b: any[]) => ({ h: b[0] / 10, pts: dm(b[1]) })),
    named: (raw.named ?? []).map((n: any[]) => ({ name: n[0], x: n[1], z: n[2], h: n[3], area: n[4] })),
    green: raw.green.map(dm),
    water: (raw.water ?? []).map(dm),
    bare: (raw.bare ?? []).map(dm),
    trees: dm(raw.trees),
    rails: (raw.rails ?? []).map(dm),
  };
}

/** Bilinear terrain height in metres (clamped at the map edge, so it also works outside). */
export function terrainHeight(d: WorldData, x: number, z: number) {
  const u = Math.min(Math.max((x + d.hx) / d.cell, 0), d.nx - 1.001);
  const w = Math.min(Math.max((z + d.hz) / d.cell, 0), d.nz - 1.001);
  const i = Math.floor(u), j = Math.floor(w), fu = u - i, fw = w - j;
  const o = j * d.nx + i, m = d.dem;
  return ((m[o] * (1 - fu) + m[o + 1] * fu) * (1 - fw) + (m[o + d.nx] * (1 - fu) + m[o + d.nx + 1] * fu) * fw) * 0.01;
}
