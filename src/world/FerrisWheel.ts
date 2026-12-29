/**
 * A big wheel by the harbour that can be ridden: get on at the bottom, go once round, get off. Made here from boxes.
 * Built standing in the x-y plane and then turned to face its own way; the gondolas always stay upright.
 */
import * as THREE from '../engine';
import type { CollisionWorld } from './Collision';

const HANG = 3; // the floor of a gondola below the point it hangs from
const HURRY = 4; // and this much faster while the rider asks for it
const EYE = 1.5; // of someone standing in a gondola, above its floor
const BOTTOM = -Math.PI / 2;
const OUT = -3.4; // the gondolas hang out on the side the rider faces, so that the view that way is clear of the steelwork
const WIDTH = 2.6, ROOF = 2.4; // a gondola
const COLORS = [0xd8434e, 0xf2a93b, 0xf4d94e, 0x57b56b, 0x3f8fd2, 0x8c63c4];

type V = [number, number, number];
const SHOW = 12; // seconds each pattern of the illumination plays
const UNLIT = [0.73, 0.77, 0.8]; // the lamps by day
const UP = new THREE.Vector3(0, 1, 0);

/** A square bar from a to b. */
function bar(a: V, b: V, thick: number) {
  const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = dir.length();
  const m = new THREE.Object3D();
  m.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  m.quaternion.setFromUnitVectors(UP, dir.normalize());
  m.updateMatrix();
  return new THREE.BoxGeometry(thick, len, thick).applyMatrix4(m.matrix);
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

export class FerrisWheel {
  readonly group = new THREE.Group();
  private rotor = new THREE.Group();
  private gondolas: THREE.Group[] = [];
  /** The lamps are one mesh, coloured corner by corner; of each lamp, where on the wheel it sits. */
  private colors!: THREE.BufferAttribute;
  private lamps: { round: number; out: number; from: number; count: number }[] = []; // round 0..1, out from the hub 0..1
  private paints: THREE.MeshStandardMaterial[];
  private lit = false;
  private shown = 0; // when the lamps were last repainted
  private angle = 0;
  private time = 0;
  /** The gondola the player is in, -1 when nobody is aboard, and how far round it has carried them. */
  private seat = -1;
  private turned = 0;
  private facing: number; // the turn about the vertical
  private hub: number; // height of the axle
  private count: number; // gondolas
  private period: number; // seconds for one revolution

  /** `dir`: see WheelPlace. */
  constructor(readonly x: number, readonly z: number, readonly y: number, dir: number, collision: CollisionWorld, readonly radius = 48) {
    // a smaller wheel has fewer gondolas of the same size, and goes round sooner
    const HUB = (this.hub = radius + HANG + 0.6); // high enough for the lowest gondola to clear the platform
    const GONDOLAS = (this.count = Math.max(10, Math.round((30 * radius) / 48)));
    const RADIUS = radius, size = radius / 48;
    this.period = Math.max(60, 150 * size);
    this.facing = (-dir * Math.PI) / 180;
    this.group.position.set(x, y, z);
    this.group.rotation.y = this.facing;
    this.rotor.position.y = HUB;
    const mesh = (parts: THREE.BufferGeometry[], material: THREE.Material, to: THREE.Object3D) => {
      const m = new THREE.Mesh(THREE.mergeGeometries(parts), material);
      m.castShadow = true;
      to.add(m);
    };
    const steel = new THREE.MeshStandardMaterial({ color: 0xe8ebee, roughness: 0.5, metalness: 0.4 });

    // the wheel: two rims, their spokes, and a strip of lamps along both
    const rims: THREE.BufferGeometry[] = [], lamps: THREE.BufferGeometry[] = [];
    let corners = 0;
    const lamp = (g: THREE.BufferGeometry, round: number, out: number) => {
      const count = g.attributes.position.count;
      this.lamps.push({ round, out, from: corners, count });
      corners += count;
      lamps.push(g);
    };
    const at = (k: number, r: number, z: number): V => [Math.cos((k / GONDOLAS) * Math.PI * 2) * r, Math.sin((k / GONDOLAS) * Math.PI * 2) * r, z];
    for (const side of [-1.8, 1.8])
      for (let k = 0; k < GONDOLAS; k++) {
        rims.push(bar(at(k, RADIUS, side), at(k + 1, RADIUS, side), 0.5), bar(at(k, RADIUS * 0.72, side), at(k + 1, RADIUS * 0.72, side), 0.25), bar([0, 0, side], at(k, RADIUS, side), 0.22));
        // lamps on the faces: along both circles, and in a string out along every spoke
        const face = side * 1.2;
        for (let i = 0; i < 4; i++) lamp(bar(at(k + i / 4, RADIUS + 0.1, face), at(k + (i + 0.6) / 4, RADIUS + 0.1, face), 0.55), (k + i / 4) / GONDOLAS, 1);
        for (let i = 0; i < 2; i++) lamp(bar(at(k + i / 2, RADIUS * 0.72, face), at(k + (i + 0.6) / 2, RADIUS * 0.72, face), 0.4), (k + i / 2) / GONDOLAS, 0.72);
        for (let r = 0.1; r < 0.98; r += 0.075) lamp(bar(at(k, RADIUS * r, face), at(k, RADIUS * r + 1.3, face), 0.38), k / GONDOLAS, r);
      }
    for (let k = 0; k < GONDOLAS; k++) rims.push(bar(at(k, RADIUS, OUT), at(k, RADIUS, 1.8), 0.25)); // what the gondolas hang from
    rims.push(box(4, 4, 6, 0, 0, 0));
    mesh(rims, steel, this.rotor);
    const bulbs = THREE.mergeGeometries(lamps);
    this.colors = new THREE.BufferAttribute(new Float32Array(corners * 3), 3);
    for (let i = 0; i < corners; i++) this.colors.array.set(UNLIT, i * 3);
    bulbs.setAttribute('color', this.colors);
    this.rotor.add(new THREE.Mesh(bulbs, new THREE.MeshBasicMaterial({ vertexColors: true })));

    // the legs and the platform under the lowest gondola
    const legs: THREE.BufferGeometry[] = [bar([0, HUB, -5], [0, HUB, 5], 1.2)];
    for (const side of [-1, 1])
      for (const foot of [-1, 1].map((i) => i * Math.max(7, 20 * size))) {
        legs.push(bar([foot, 0, side * 7], [0, HUB, side * 4], 1.4));
        const fx = foot, fz = side * 7;
        collision.addPoly([[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([i, j]) => this.turn(fx + i, fz + j)), y + 3);
      }
    mesh(legs, steel, this.group);
    mesh([box(12, 0.5, 9, 0, 0.25, -1)], new THREE.MeshStandardMaterial({ color: 0x8b9097, roughness: 0.9 }), this.group);

    // the gondolas: a floor, low walls and a roof on four posts, open all round to look out of
    const h = WIDTH / 2, shell: THREE.BufferGeometry[] = [box(WIDTH, 0.15, WIDTH, 0, 0, 0), box(WIDTH + 0.2, 0.18, WIDTH + 0.2, 0, ROOF, 0), bar([0, ROOF, 0], [0, HANG, 0], 0.18)];
    for (const i of [-1, 1]) {
      shell.push(box(WIDTH, 0.8, 0.08, 0, 0.45, i * h), box(0.08, 0.8, WIDTH, i * h, 0.45, 0));
      for (const j of [-1, 1]) shell.push(box(0.1, ROOF, 0.1, i * h, ROOF / 2, j * h));
    }
    const cabin = THREE.mergeGeometries(shell);
    const paints = COLORS.map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, emissive: color, emissiveIntensity: 0 }));
    this.paints = paints;
    for (let k = 0; k < GONDOLAS; k++) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(cabin, paints[k % paints.length]));
      this.gondolas.push(g);
      this.group.add(g);
    }
    this.group.add(this.rotor);
    this.place();
  }

  /** Where a point of the wheel's own ground plan lies in the map. */
  private turn(x: number, z: number): [number, number] {
    const c = Math.cos(this.facing), s = Math.sin(this.facing);
    return [this.x + x * c + z * s, this.z - x * s + z * c];
  }

  /** The way a rider faces on getting in: out over the gondola's open side (a camera yaw). */
  get outlook() {
    return this.facing;
  }

  get riding() {
    return this.seat >= 0;
  }

  /** Whether someone standing at `p` is at the foot of the wheel. */
  canBoard(p: THREE.Vector3) {
    return !this.riding && Math.hypot(p.x - this.x, p.z - this.z) < 8 && Math.abs(p.y - this.y) < 2.5;
  }

  /** Get into whichever gondola is nearest the bottom; the wheel is moved the little way that puts it right there. */
  board() {
    const GONDOLAS = this.count, step = (Math.PI * 2) / GONDOLAS;
    const k = Math.round((BOTTOM - this.angle) / step);
    this.angle = BOTTOM - k * step;
    this.seat = ((k % GONDOLAS) + GONDOLAS) % GONDOLAS;
    this.turned = 0;
    this.place();
  }

  /** Get off, at once, wherever the gondola is: `out` is set to the ground beside the platform. */
  leave(out: THREE.Vector3) {
    this.seat = -1;
    const [x, z] = this.turn(0, 5);
    out.set(x, this.y, z);
  }

  /** The floor the rider stands on, in the world. */
  floor(out: THREE.Vector3) {
    const g = this.gondolas[this.seat].position;
    const [x, z] = this.turn(g.x, g.z);
    return out.set(x, this.y + g.y + 0.1, z);
  }

  /** Where the rider looks from. */
  eye(out: THREE.Vector3) {
    this.floor(out).y += EYE;
    return out;
  }

  private place() {
    this.rotor.rotation.z = this.angle;
    this.gondolas.forEach((g, k) => {
      const a = this.angle + (k / this.count) * Math.PI * 2;
      g.position.set(Math.cos(a) * this.radius, this.hub + Math.sin(a) * this.radius - HANG, OUT);
    });
  }

  /** Returns true when the rider has been all the way round and is back at the bottom. */
  update(dt: number, night: number, hurry = false) {
    const turn = ((Math.PI * 2) / this.period) * dt * (hurry && this.riding ? HURRY : 1);
    this.angle = (this.angle + turn) % (Math.PI * 2);
    this.time += dt;
    this.place();
    this.illuminate(night > 0.3);
    if (!this.riding) return false;
    this.turned += turn;
    return this.turned >= Math.PI * 2;
  }

  /** By night the wheel is lit up: patterns of colour that move, each giving way to the next. */
  private illuminate(night: boolean) {
    if (night !== this.lit) {
      this.lit = night;
      for (const m of this.paints) m.emissiveIntensity = night ? 0.45 : 0;
      if (!night) {
        for (let i = 0; i < this.colors.count; i++) this.colors.array.set(UNLIT, i * 3);
        this.colors.needsUpdate = true;
      }
    }
    if (!night || Math.abs(this.time - this.shown) < 1 / 15) return;
    this.shown = this.time;
    const t = this.time, show = Math.floor(t / SHOW) % 4, c = new THREE.Color();
    for (const { round, out, from, count } of this.lamps) {
      if (show === 0) c.setHSL((round + t * 0.12) % 1, 1, 0.55); // a rainbow going round
      else if (show === 1) c.setHSL((t * 0.15 - out * 0.8 + 10) % 1, 1, 0.55); // rings spreading from the hub
      else if (show === 2) {
        // a pinwheel of blue and white
        const blade = (round * 6 + out * 1.5 - t * 0.7 + 100) % 1;
        c.setHSL(0.58, 1, blade < 0.5 ? 0.3 + blade : 0.08);
      } else c.setHSL(Math.floor(t * 0.8) % 2 === Math.floor(out * 6) % 2 ? 0.92 : 0.13, 1, 0.55); // pink and gold in turns
      for (let i = from; i < from + count; i++) this.colors.array.set([c.r * 1.5, c.g * 1.5, c.b * 1.5], i * 3);
    }
    this.colors.needsUpdate = true;
  }
}
