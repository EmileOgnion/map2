// Looks for roads and raised paths that do not meet what they join, or that hang in the air, in the downloaded maps.
// Run after changing how roads get their heights:  npm run check:roads  (or: node tools/check_roads.mjs <map id> ...)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const maps = join(root, 'public', 'maps');
const ids = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync(maps).filter((id) => existsSync(join(maps, id, 'map.json')));
const GAP = 0.6; // metres

const vite = await createServer({ root, server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
try {
  const { parseMap, terrainHeight } = await vite.ssrLoadModule('/src/world/mapData.ts');
  const { buildDecks, joinPaths, joinRoads } = await vite.ssrLoadModule('/src/world/decks.ts');
  const { waterMesh } = await vite.ssrLoadModule('/src/world/Water.ts');
  let total = 0;
  for (const id of ids) {
    const dem = readFileSync(join(maps, id, 'dem.bin'));
    const d = parseMap(JSON.parse(readFileSync(join(maps, id, 'map.json'), 'utf8')), dem.buffer.slice(dem.byteOffset, dem.byteOffset + dem.byteLength));
    const ground = (x, z) => terrainHeight(d, x, z);
    // the same order as City
    buildDecks(d, ground);
    waterMesh(d);
    joinRoads(d, ground);
    joinPaths(d, ground);

    const found = [], seen = new Set();
    for (const e of d.edges) {
      if (!e.deck) continue;
      for (const n of [e.a, e.b]) {
        if (seen.has(n)) continue;
        seen.add(n);
        const x = d.nodes[n * 2], z = d.nodes[n * 2 + 1], g = ground(x, z);
        if (Math.abs(x) > d.hx - 5 || Math.abs(z) > d.hz - 5) continue; // carries on into the next map
        const heights = d.adj[n].map((i) => d.edges[i]).map((o) => (o.deck ? o.deck.y[o.a === n ? 0 : o.deck.y.length - 1] : g));
        const gap = Math.max(...heights) - Math.min(...heights);
        if (gap > GAP) found.push(`  x ${x.toFixed(0)}, z ${z.toFixed(0)}: ${gap.toFixed(1)}m の段差`);
        else if (!e.car && heights.length === 1 && heights[0] - g > 1) found.push(`  x ${x.toFixed(0)}, z ${z.toFixed(0)}: 行き止まりが地面から ${(heights[0] - g).toFixed(1)}m`);
      }
    }
    total += found.length;
    console.log(`${id}: ${found.length} 件`);
    for (const line of found) console.log(line);
  }
  console.log(`合計 ${total} 件（${ids.length} 区画。x は東、z は南が正、単位は m）`);
} finally {
  await vite.close();
}
