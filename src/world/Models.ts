/**
 * Models made elsewhere (GLB), stood in a map. maps/<id>/models.json lists them:
 *   [{ "file": "shrine.glb", "x": 0, "z": 0, "rot": 0, "width": 12 }]
 * x = east and z = south in metres, rot in degrees, width = the longer side of the footprint in metres. The files are
 * in models/, packed by gltfpack or not. three's GLTFLoader reads them (loaded only when a map has some); what it reads is handed to our engine.
 */
import * as THREE from '../engine';
import { cellDir } from './cells';
import type { City } from './City';

export interface Placed { file: string; x: number; z: number; rot?: number; width: number }

const url = (f: string) => new URL(f, document.baseURI).href;

export async function addModels(scene: THREE.Scene, city: City) {
  // a map with none has no file (and the dev server then answers with a page instead)
  const list: Placed[] = await fetch(url(cellDir() + 'models.json')).then((r) => r.json()).catch(() => []);
  if (!list.length) return;
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([import('three/examples/jsm/loaders/GLTFLoader.js'), import('three/examples/jsm/libs/meshopt_decoder.module.js')]);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  for (const at of list) {
    try {
      const gltf = await loader.loadAsync(url('models/' + at.file));
      stand(gltf.scene, at, scene, city);
    } catch (err) {
      console.warn(`モデル ${at.file} を読み込めません`, err);
    }
  }
}

/** `source` is three's object tree. */
function stand(source: any, at: Placed, scene: THREE.Scene, city: City) {
  const parts: { pos: Float32Array; nor: Float32Array; uv: Float32Array | null; index: Uint32Array | null; material: any }[] = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  source.updateMatrixWorld(true);
  source.traverse((o: any) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    if (!g.attributes.normal) g.computeVertexNormals();
    // packed files hold whole numbers, so read them out as fractions first, then bake the node's placement in
    const read = (a: any, size: number) => {
      const out = new Float32Array(a.count * size);
      for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) out[i * size + k] = a.getComponent(i, k);
      return out;
    };
    const pos = read(g.attributes.position, 3), nor = read(g.attributes.normal, 3);
    const m = o.matrixWorld.elements, n = o.normalMatrix.getNormalMatrix(o.matrixWorld).elements;
    for (let i = 0; i < pos.length; i += 3) {
      const [x, y, z] = pos.subarray(i, i + 3), [a, b, c] = nor.subarray(i, i + 3);
      for (let k = 0; k < 3; k++) {
        pos[i + k] = m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12];
        nor[i + k] = n[k] * a + n[k + 3] * b + n[k + 6] * c;
        lo[k] = Math.min(lo[k], pos[i + k]);
        hi[k] = Math.max(hi[k], pos[i + k]);
      }
      const len = Math.hypot(nor[i], nor[i + 1], nor[i + 2]) || 1;
      for (let k = 0; k < 3; k++) nor[i + k] /= len;
    }
    const material = [o.material].flat()[0];
    const uv = g.attributes.uv ? read(g.attributes.uv, 2) : null;
    // packed texture coordinates come with a stretch and a shift for the picture
    const t = material.map;
    if (uv && t) for (let i = 0; i < uv.length; i += 2) [uv[i], uv[i + 1]] = [uv[i] * t.repeat.x + t.offset.x, uv[i + 1] * t.repeat.y + t.offset.y];
    parts.push({ pos, nor, uv, index: g.index ? Uint32Array.from(g.index.array) : null, material });
  });
  if (!parts.length) return;

  // to the asked size, standing on its own base, centred
  const s = at.width / Math.max(hi[0] - lo[0], hi[2] - lo[2]);
  const centre = [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2];
  const group = new THREE.Group();
  for (const p of parts) {
    for (let i = 0; i < p.pos.length; i++) p.pos[i] = (p.pos[i] - centre[i % 3]) * s;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(p.nor, 3));
    if (p.uv) g.setAttribute('uv', new THREE.BufferAttribute(p.uv, 2));
    if (p.index) g.setIndex(new THREE.BufferAttribute(p.index, 1));
    const from = p.material, material = new THREE.MeshStandardMaterial({ color: from.color?.getHex() ?? 0xffffff, roughness: from.roughness ?? 0.9, metalness: from.metalness ?? 0 });
    if (from.map?.image) {
      const map = new THREE.Texture(from.map.image);
      map.flipY = false; // as glTF lays out its pictures
      map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.anisotropy = 8;
      material.map = map;
    }
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }

  // the footprint, turned: corners wound the way the collision world wants them
  const turn = ((at.rot ?? 0) * Math.PI) / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  const hx = ((hi[0] - lo[0]) * s) / 2, hz = ((hi[2] - lo[2]) * s) / 2;
  const corners = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([x, z]) => [at.x + x * cos + z * sin, at.z - x * sin + z * cos]);
  // on the lowest ground under it, so that no corner hangs in the air
  const y = Math.min(...corners.map(([x, z]) => city.groundHeight(x, z)));
  group.position.set(at.x, y, at.z);
  group.rotation.y = turn;
  scene.add(group);
  city.collision.addPoly(corners.flat(), y + (hi[1] - lo[1]) * s);
}
