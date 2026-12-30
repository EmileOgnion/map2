import * as THREE from '../engine';
import type { Player } from '../entities/Player';
import type { City } from './City';
import type { WorldData } from './WorldData';

export type InteriorKind = 'building' | 'shop' | 'police' | 'home';
export interface InteriorDoor {
  x: number;
  z: number;
  kind: InteriorKind;
  building: WorldData['buildings'][number];
}

const ROOM_X = 10000, ROOM_Z = 10000;
const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: number) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: .7 }));
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
};
const areaOf = (pts: Float32Array) => {
  let a = 0;
  for (let i = 0; i < pts.length; i += 2) {
    const j = (i + 2) % pts.length;
    a += pts[i] * pts[j + 1] - pts[j] * pts[i + 1];
  }
  return Math.abs(a) / 2;
};

/** Procedural indoor rooms for every real building footprint; doors enter and the exit returns to the street. */
export class Interior {
  readonly group = new THREE.Group();
  active = false;
  private returnPos = new THREE.Vector3();
  private returnHeading = 0;
  private doors: InteriorDoor[] = [];
  private roomKind: InteriorKind = 'building';

  constructor(private scene: THREE.Scene, private data: WorldData, private city: City) {
    this.group.position.set(ROOM_X, 0, ROOM_Z);
    this.group.visible = false;
    scene.add(this.group);
    this.buildRoom('building');
    this.createDoors();
  }

  private createDoors() {
    for (const building of this.data.buildings) {
      const p = building.pts;
      const cx = p.reduce((s, v, i) => i % 2 ? s : s + v, 0) / (p.length / 2);
      const cz = p.reduce((s, v, i) => i % 2 ? s + v : s, 0) / (p.length / 2);
      let bestX = 0, bestZ = 0, bestD = Infinity;
      for (let i = 0; i < p.length; i += 2) {
        const j = (i + 2) % p.length;
        const mx = (p[i] + p[j]) / 2, mz = (p[i + 1] + p[j + 1]) / 2;
        const d = Math.hypot(mx - cx, mz - cz);
        if (d < bestD) { bestD = d; bestX = mx; bestZ = mz; }
      }
      let kind: InteriorKind = 'building';
      const store = this.data.stores.find((s) => Math.hypot(s.x - cx, s.z - cz) < 18);
      if (store) kind = 'shop';
      const named = this.data.named.find((n) => Math.hypot(n.x - cx, n.z - cz) < 22);
      if (named && /警察|交番/.test(named.name)) kind = 'police';
      else if (building.h < 12 && areaOf(p) < 400) kind = 'home';
      const door = { x: bestX, z: bestZ, kind, building };
      this.doors.push(door);
      const marker = box(.95, 2.15, .12, bestX, this.city.groundHeight(bestX, bestZ) + 1.075, bestZ, kind === 'police' ? 0x214f92 : 0x4b3428);
      const edge = this.nearestEdge(building, bestX, bestZ);
      marker.rotation.y = -Math.atan2(edge.dz, edge.dx);
      this.scene.add(marker);
    }
  }

  private nearestEdge(b: WorldData['buildings'][number], x: number, z: number) {
    const p = b.pts;
    let dx = 1, dz = 0, best = Infinity;
    for (let i = 0; i < p.length; i += 2) {
      const j = (i + 2) % p.length;
      const ex = p[j] - p[i], ez = p[j + 1] - p[i + 1], len = Math.hypot(ex, ez) || 1;
      const mx = (p[i] + p[j]) / 2, mz = (p[i + 1] + p[j + 1]) / 2;
      const d = Math.hypot(x - mx, z - mz);
      if (d < best) { best = d; dx = ex / len; dz = ez / len; }
    }
    return { dx, dz };
  }

  nearestDoor(pos: THREE.Vector3) {
    let best: InteriorDoor | null = null, bd = 2.3;
    for (const d of this.doors) {
      const dist = Math.hypot(d.x - pos.x, d.z - pos.z);
      if (dist < bd) { bd = dist; best = d; }
    }
    return best;
  }

  enter(door: InteriorDoor, player: Player) {
    this.returnPos.copy(player.pos);
    this.returnHeading = player.heading;
    this.roomKind = door.kind;
    while (this.group.children.length) this.group.remove(this.group.children[0]);
    this.buildRoom(door.kind);
    this.group.visible = true;
    this.active = true;
    player.interior = true;
    player.pos.set(ROOM_X, 0, ROOM_Z);
    player.vel.set(0, 0, 0);
    player.heading = 0;
    player.onGround = true;
    player.syncMesh();
  }

  exit(player: Player) {
    this.active = false;
    this.group.visible = false;
    player.interior = false;
    player.pos.copy(this.returnPos);
    player.heading = this.returnHeading;
    player.vel.set(0, 0, 0);
    player.onGround = true;
    player.syncMesh();
  }

  canExit(player: Player) {
    return Math.abs(player.pos.x - ROOM_X) < 1.5 && player.pos.z - ROOM_Z > 4.15;
  }

  private buildRoom(kind: InteriorKind) {
    const floor = box(12, .15, 10, 0, -.075, 0, 0xb9ad99);
    this.group.add(floor);
    this.group.add(box(.18, 3.2, 10, -6, 1.6, 0, 0xd8d2c6), box(.18, 3.2, 10, 6, 1.6, 0, 0xd8d2c6));
    this.group.add(box(12, 3.2, .18, 0, 1.6, -5, 0xd8d2c6), box(12, 3.2, .18, 0, 1.6, 5, 0xd8d2c6));
    this.group.add(box(1.2, 2.2, .12, 0, 1.1, 4.88, 0x4b3428));
    const add = (...m: THREE.Mesh[]) => this.group.add(...m);
    if (kind === 'home') {
      add(box(3.2, .45, 2.2, -3.2, .45, -2.8, 0x6f4a35), box(3.0, .18, 2.0, -3.2, .72, -2.8, 0xf0e5d2));
      add(box(3.4, .45, 1.2, 2.7, .45, 1.2, 0x7a553c), box(1.2, .6, 1.2, 2.7, .9, 1.2, 0x8d725e));
      add(box(2.8, .8, .6, 2.8, .4, -3.8, 0x4f7a69), box(1.2, .65, .65, -1.2, .32, 2.2, 0x8d725e));
    } else if (kind === 'shop') {
      for (let x = -4; x <= 4; x += 2) add(box(1.4, 2.2, .55, x, 1.1, -2.2, 0x7a4f32), box(1.2, .12, .45, x, 1.7, -1.85, 0xd5b35d));
      add(box(3.2, 1.05, .8, 3.7, .52, 2.8, 0x3f6d73), box(1.2, .12, .7, 3.7, 1.1, 2.8, 0xdddddd));
    } else if (kind === 'police') {
      for (let x = -4; x <= 4; x += 2) add(box(1.8, .75, .7, x, .38, -1.5, 0x6e6e68), box(.55, .7, .55, x, .95, -1.5, 0x2d4d6b));
      for (let x = -4; x <= 4; x += 1) add(box(.08, 2.2, .08, x, 1.1, 3.2, 0x555555));
      add(box(2.2, .15, .8, 0, 2.4, 3.2, 0x203f67));
    } else {
      for (let x = -4; x <= 4; x += 2) add(box(1.7, .75, .8, x, .38, -1.6, 0x4f6577), box(.55, .7, .55, x, .95, -1.6, 0x314d61));
      add(box(4.2, .12, 1.4, 0, .92, 1.8, 0x6b4d32), box(1.1, .65, 1.1, -1.5, .32, 1.8, 0x8d725e), box(1.1, .65, 1.1, 1.5, .32, 1.8, 0x8d725e));
      add(box(1.4, 2.2, .7, 4.5, 1.1, -3.8, 0x4f7a69));
    }
  }
}
