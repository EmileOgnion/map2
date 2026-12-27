import * as THREE from '../engine';

/**
 * Photo-scanned people baked by tools/build_people.py: a skinned mesh in three levels of detail, a colour
 * atlas projected from the reference photographs, a clothing mask and an 18-bone rest skeleton.
 */
export type PersonName = 'man' | 'woman';

export interface PersonBone {
  name: string;
  parent: number;
  pos: [number, number, number];
}

export interface PersonAsset {
  name: PersonName;
  /** Stature in metres. */
  height: number;
  bones: PersonBone[];
  /** Finest first. */
  lods: THREE.BufferGeometry[];
  map: THREE.Texture;
  /** R = top, G = bottoms. */
  mask: THREE.Texture;
  /** Typical linear brightness of the top and the bottoms in the atlas; recolouring keeps the folds relative to it. */
  ref: [number, number];
}

interface Meta {
  height: number;
  posScale: number;
  ref: [number, number];
  bones: PersonBone[];
  lods: { verts: number; tris: number; pos: number; nor: number; uv: number; si: number; sw: number; idx: number; wide: boolean }[];
}

const assets = new Map<PersonName, PersonAsset>();
const url = (f: string) => new URL('people/' + f, document.baseURI).href;

function texture(file: string, colour: boolean) {
  return new Promise<THREE.Texture>((resolve, reject) => {
    new THREE.TextureLoader().load(
      url(file),
      (t) => {
        if (colour) t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        resolve(t);
      },
      undefined,
      () => reject(new Error('missing ' + file)),
    );
  });
}

async function loadPerson(name: PersonName): Promise<PersonAsset> {
  const [meta, bin, map, mask] = await Promise.all([
    fetch(url(name + '.json')).then((r) => r.json() as Promise<Meta>),
    fetch(url(name + '.bin')).then((r) => r.arrayBuffer()),
    texture(name + '.jpg', true),
    texture(name + '_mask.png', false),
  ]);
  const lods = meta.lods.map((l) => {
    const g = new THREE.BufferGeometry();
    const q = new Int16Array(bin, l.pos, l.verts * 3);
    const pos = new Float32Array(q.length);
    for (let i = 0; i < q.length; i++) pos[i] = q[i] / meta.posScale;
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(bin, l.nor, l.verts * 3), 3, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(bin, l.uv, l.verts * 2), 2, true));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(new Uint8Array(bin, l.si, l.verts * 4)), 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array(bin, l.sw, l.verts * 4), 4, true));
    g.setIndex(new THREE.BufferAttribute(l.wide ? new Uint32Array(bin, l.idx, l.tris * 3) : new Uint16Array(bin, l.idx, l.tris * 3), 1));
    // limbs swing well outside the rest pose
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, meta.height / 2, 0), meta.height * 0.95);
    return g;
  });
  const lin = (v: number) => Math.pow(v, 2.2);
  return { name, height: meta.height, bones: meta.bones, lods, map, mask, ref: [lin(meta.ref[0]), lin(meta.ref[1])] };
}

/** Fetch both models. Must finish before the first Character is created. */
export async function loadPeople() {
  for (const p of await Promise.all([loadPerson('man'), loadPerson('woman')])) assets.set(p.name, p);
}

export function person(name: PersonName): PersonAsset {
  const a = assets.get(name);
  if (!a) throw new Error('people are not loaded yet');
  return a;
}

// one material per outfit; they all compile to the same program
const materials = new Map<string, THREE.MeshStandardMaterial>();
let blank: THREE.Texture | null = null;

/**
 * The person's material. `top` / `bottom` recolour the photographed clothes (undefined keeps them);
 * `overlay` is a texture in atlas space painted over everything (a uniform).
 */
export function personMaterial(a: PersonAsset, top?: number, bottom?: number, overlay?: THREE.Texture) {
  const key = `${a.name}_${top ?? 'x'}_${bottom ?? 'x'}_${overlay ? overlay.id : 'x'}`;
  let m = materials.get(key);
  if (m) return m;
  const tint = (c: number | undefined) => {
    const col = new THREE.Color(c ?? 0);
    return new THREE.Vector4(col.r, col.g, col.b, c === undefined ? 0 : 1);
  };
  if (!blank) {
    blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    blank.needsUpdate = true;
  }
  m = new THREE.MeshStandardMaterial({
    map: a.map,
    roughness: 0.82,
    metalness: 0,
    personOutfit: {
      mask: a.mask,
      overlay: overlay ?? blank,
      top: tint(top),
      bottom: tint(bottom),
      ref: new THREE.Vector2(a.ref[0], a.ref[1]),
    },
  });
  materials.set(key, m);
  return m;
}
