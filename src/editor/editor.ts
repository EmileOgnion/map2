/**
 * Top-down map editor (editor.html). It edits buildings, green areas, water, bare ground and stores of public/maps/<id>/;
 * roads and terrain are shown or left alone. Saving goes through the dev server (see vite.config.ts).
 *
 * Coordinates here are metres (x = east, z = south). map.json stores them times ten, so values are
 * converted on load and on save; stores.json is already in metres.
 */

import { CELL_ID, CELL_NAME, cellDir, cellUrl } from '../world/cells';
import { LANDMARKS, LANDMARK_KINDS, type Landmark } from '../world/landmarks';
import { openJapanPicker } from '../ui/japanPicker';
import { laneWidth } from '../world/lanes';
import { savedMaps } from '../world/saved';
import { modelViewer } from './modelViewer';
import type { Placed } from '../world/Models';
import { segmentT } from '../segment';

// with no map at all, the game's first screen is where one is got
savedMaps().then((maps) => maps.length || location.replace('./'));

type Layer = 'building' | 'green' | 'water' | 'bare' | 'store' | 'road' | 'model' | 'landmark';
type Mode = 'pan' | 'select' | 'cut' | 'erase' | 'join' | 'detach' | 'lanes' | Layer;
interface Poly { pts: number[]; h?: number } // x,z pairs; h only on buildings
interface Store { x: number; z: number; kind: string; name: string; face?: number }
/**
 * A road segment between two nodes. It can be cut in two and made elevated (up = OSM layer, 0 on the ground);
 * `raw` is the rest of its map.json entry, carried through unchanged.
 */
interface Road { a: number; b: number; raw: number[]; w: number; lanes: number; car: boolean; up: number; pts: number[] }
type Item = Poly | Store | Road | Placed | Landmark;
/** One undoable change: the item at `index` went from `before` to `after` (null = did not exist). */
interface Op { layer: Layer; index: number; before: Item | null; after: Item | null; also?: Op }

const MIN_HEIGHT = 2, MAX_HEIGHT = 200; // metres; above 200 the game draws a glass tower instead
const STORE_KINDS: [string, string][] = [
  ['famima', 'ファミリーマート'], ['seven', 'セブン-イレブン'], ['lawson', 'ローソン'], ['lawson100', 'ローソンストア100'],
  ['daily', 'デイリーヤマザキ'], ['ministop', 'ミニストップ'], ['mcd','マクドナルド'], ['mos', 'モスバーガー'], ['yoshinoya', '吉野家'], ['matsuya', '松屋'],
  ['nakau', 'なか卯'], ['yayoi', 'やよい軒'], ['marugame', '丸亀製麺'], ['ohsho', '餃子の王将'], ['osakaohsho', '大阪王将'],
  ['tenichi', '天下一品'], ['ippudo', '一風堂'], ['daruma', '串かつだるま'], ['donkey', 'びっくりドンキー'],
  ['starbucks', 'スターバックス'], ['doutor', 'ドトール'], ['tullys', 'タリーズ'], ['stmarc', 'サンマルクカフェ'],
  ['tamade', 'スーパー玉出'], ['seijo', '成城石井'], ['donki', 'ドン・キホーテ'], ['daiso', 'ダイソー'], ['sugi', 'スギ薬局'],
  ['cocokara', 'ココカラファイン'], ['matsukiyo', 'マツモトキヨシ'], ['kokumin', 'コクミン'], ['daikoku', 'ダイコクドラッグ'],
  ['mufg', '三菱UFJ銀行'], ['resona', 'りそな銀行'], ['mizuho', 'みずほ銀行'], ['smbc', '三井住友銀行'],
  ['kansaimirai', '関西みらい銀行'], ['post', '郵便局'],
  ['yellowhat', 'イエローハット'], ['autobacs', 'オートバックス'],
];
const kindName = (k: string) => STORE_KINDS.find(([id]) => id === k)?.[1] ?? k;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('view');
const ctx = canvas.getContext('2d')!;
const kindSelect = $<HTMLSelectElement>('kind');
for (const [id, name] of STORE_KINDS) kindSelect.add(new Option(name, id));
const faceSelect = $<HTMLSelectElement>('face');
let newFace = ''; // '' = let the game choose from the roads
let newKind = kindSelect.value;
// choosing another map is another page load, so unsaved changes get the usual warning
$('japan').textContent = `マップ選択（今: ${CELL_NAME}）`;
$('japan').onclick = () => openJapanPicker((p) => (location.href = cellUrl(p.id, p.name)));

const items: Record<Layer, Item[]> = { building: [], green: [], water: [], bare: [], store: [], road: [], model: [], landmark: [] };
const show = { photo: true, roads: true, buildings: true, green: true, water: true, bare: true, stores: true };
let half = { x: 700, z: 700 };
const photo = new Image();

const view = { x: 0, z: 0, scale: 1 }; // world point at the centre of the canvas, and pixels per metre
let mode: Mode = 'pan';
let selected: { layer: Layer; index: number } | null = null;
let draft: number[] = []; // polygon being drawn
let link: number[] = []; // new road being drawn: it starts on a road, and ends on one unless Enter is pressed
let spaceHeld = false; // pans for as long as it is down, in any mode
let newHeight = 8; // height of the next building drawn: the last one typed
const heightInput = $<HTMLInputElement>('height');
const dialog = $<HTMLDialogElement>('models');
let placing = ''; // the model that a click on the map puts down
const chooser = modelViewer($('model-view'), $('model-list'), () => confirmModel());
function setPlacing(file: string) {
  placing = file;
  $('model-name').textContent = file ? `置くモデル: ${file}` : '';
}
function openModels() {
  if (!shapes.size) return status('先に「モデルを取り込む」で GLB ファイルを選んでください。');
  if (placing) void chooser.choose(placing);
  dialog.showModal();
}
function confirmModel() {
  if (!chooser.value) return;
  setPlacing(chooser.value);
  dialog.close();
  setMode('model');
}
const rotInput = $<HTMLInputElement>('rot'), widthInput = $<HTMLInputElement>('width');
let newRot = 0, newWidth = 14; // the next model placed gets the last values typed
const shapes = new Map<string, [number, number]>(); // model file -> width and depth in its own units
/** The footprint of a placed model on the ground, as x,z pairs (the same way the game turns it). */
function outline(m: Placed) {
  const [w, d] = shapes.get(m.file) ?? [1, 1], s = m.width / Math.max(w, d), hx = (w * s) / 2, hz = (d * s) / 2;
  const turn = ((m.rot ?? 0) * Math.PI) / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  return [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].flatMap(([x, z]) => [m.x + x * cos + z * sin, m.z - x * sin + z * cos]);
}
/** The tip of the arrow out of a model's front, which is also the handle that turns it. */
function modelHandle(m: Placed): [number, number] {
  const p = outline(m), fx = (p[4] + p[6]) / 2, fz = (p[5] + p[7]) / 2, out = 12 / view.scale;
  const len = Math.hypot(fx - m.x, fz - m.z) || 1;
  return [fx + ((fx - m.x) / len) * out, fz + ((fz - m.z) / len) * out];
}
const mouse = { x: 0, z: 0 };

const undoStack: Op[] = [];
const redoStack: Op[] = [];
let laning = false; // lane count being dragged onto roads
const laneSelect = $<HTMLSelectElement>('lanes');
let painting: number | null = null; // value being dragged onto roads in the elevated mode
let paintingCar = true; // a drag keeps to the kind it started on, so footpaths crossing a road are left alone
let savedAt: Op | null = null; // top of the undo stack at the last save
let loaded = false;
const nodes: number[] = []; // road junctions, x,z pairs as in map.json but in metres; cuts add to the end
let mapNodes = 0; // how many of them came from the file
let fileRoads = 0; // roads in the file as last read or written: a save from an out-of-date page is refused
let fileWater = 0; // water outlines in the file, to notice that it was changed under this page
let fileBare = 0; // and the pieces of bare ground
const dirty = () => (undoStack.at(-1) ?? null) !== savedAt;

// ------------------------------------------------------------------ geometry
const toScreen = (x: number, z: number): [number, number] => [(x - view.x) * view.scale + canvas.clientWidth / 2, (z - view.z) * view.scale + canvas.clientHeight / 2];
const toWorld = (sx: number, sy: number): [number, number] => [(sx - canvas.clientWidth / 2) / view.scale + view.x, (sy - canvas.clientHeight / 2) / view.scale + view.z];
const round = (v: number) => Math.round(v * 10) / 10;
const clone = <T>(v: T): T => structuredClone(v);

function inside(p: number[], x: number, z: number) {
  let hit = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
    if (p[i + 1] > z !== p[j + 1] > z && x < ((p[j] - p[i]) * (z - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) hit = !hit;
  return hit;
}
/** The game expects every outline wound the same way; reverse the ones drawn the other way round. */
function wound(p: number[]) {
  let a = 0;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1];
  if (a >= 0) return p;
  const out: number[] = [];
  for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i], p[i + 1]);
  return out;
}
const layerShown = (l: Layer) => (l === 'model' || l === 'landmark' ? true : l === 'building' ? show.buildings : l === 'green' ? show.green : l === 'water' ? show.water : l === 'bare' ? show.bare : show.stores);

const spanOf = (l: Landmark) => LANDMARK_KINDS[l.kind]?.span ?? 30;
/** Where the arrow of a landmark ends, which is also the handle that turns it (never too small to take hold of). */
function handleOf(l: Landmark): [number, number] {
  const turn = (l.dir * Math.PI) / 180, reach = Math.max(30, 40 / view.scale);
  return [l.x + Math.sin(turn) * reach, l.z - Math.cos(turn) * reach];
}
/** Whether the pointer is on the shape drawn for a landmark: the bar across it, not all the ground it sweeps. */
function onLandmark(l: Landmark, x: number, z: number) {
  const turn = (l.dir * Math.PI) / 180, ax = Math.cos(turn), az = Math.sin(turn), h = spanOf(l) / 2;
  const along = Math.max(-h, Math.min(h, (x - l.x) * ax + (z - l.z) * az));
  return Math.hypot(l.x + ax * along - x, l.z + az * along - z) < Math.max(8, 10 / view.scale);
}

/** Topmost item under the pointer: stores, then landmarks, then buildings, then green areas, then bare ground, then water. */
function pick(x: number, z: number): { layer: Layer; index: number } | null {
  for (let i = items.model.length - 1; i >= 0; i--) if (inside(outline(items.model[i] as Placed), x, z)) return { layer: 'model', index: i };
  if (show.stores) {
    const r = 9 / view.scale;
    for (let i = items.store.length - 1; i >= 0; i--) {
      const s = items.store[i] as Store;
      if (Math.hypot(s.x - x, s.z - z) < r) return { layer: 'store', index: i };
    }
  }
  for (let i = items.landmark.length - 1; i >= 0; i--) if (onLandmark(items.landmark[i] as Landmark, x, z)) return { layer: 'landmark', index: i };
  for (const layer of ['building', 'green', 'bare', 'water'] as const) {
    if (!layerShown(layer)) continue;
    for (let i = items[layer].length - 1; i >= 0; i--) if (inside((items[layer][i] as Poly).pts, x, z)) return { layer, index: i };
  }
  return null;
}
/** Vertex of the selected polygon under the pointer (as an offset into pts), or -1. */
function vertexAt(x: number, z: number) {
  if (!selected || selected.layer === 'store' || selected.layer === 'model' || selected.layer === 'landmark') return -1;
  const p = (items[selected.layer][selected.index] as Poly).pts, r = 7 / view.scale;
  for (let i = 0; i < p.length; i += 2) if (Math.hypot(p[i] - x, p[i + 1] - z) < r) return i;
  return -1;
}

/** Where on road `k` the pointer is: the segment and the point, or null within 2 m of either end. */
function cutPoint(k: number, x: number, z: number) {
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
/** Cut road `k` in two at the pointer: the first piece keeps its place, the second goes to the end of the list. */
function cut(k: number, x: number, z: number) {
  const r = items.road[k] as Road, at = cutPoint(k, x, z);
  if (!at) return status('端に近すぎるので区切れません。');
  const node = nodes.length / 2;
  nodes.push(at.x, at.z);
  const join = (head: number[], tail: number[]) => {
    // a cut on an existing bend must not leave the point twice
    if (Math.hypot(head.at(-2)! - tail[0], head.at(-1)! - tail[1]) < 0.15) head = head.slice(0, -2);
    return [...head, ...tail];
  };
  const first = { ...r, b: node, pts: join(r.pts.slice(0, at.i + 2), [at.x, at.z]) };
  const rest = r.pts.slice(at.i + 2);
  const second = { ...r, a: node, pts: Math.hypot(rest[0] - at.x, rest[1] - at.z) < 0.15 ? rest : [at.x, at.z, ...rest] };
  const also: Op = { layer: 'road', index: items.road.length, before: null, after: second };
  commit('road', k, r, first, also);
  status('道を区切りました。');
  return node;
}

/** The road a new one would join at (x, z), and where on it: an existing end if one is close, else a new cut. */
function joinAt(x: number, z: number) {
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
/** Build the drawn road, cutting the roads it meets; the whole thing is undone in one step. */
function finishLink() {
  const points = link;
  link = [];
  if (points.length < 4) return draw();
  const from = undoStack.length;
  const first = joinAt(points[0], points[1])!;
  // a road that meets an expressway at either end is built as one, so that it ramps up to it instead of
  // pulling it down to the ground
  const last = joinAt(points.at(-2)!, points.at(-1)!), ends = [first, last].flatMap((h) => (h ? [items.road[h.k] as Road] : []));
  const like = ends.find((r) => r.raw[0] === 7) ?? ends[0];
  const nodeAt = (x: number, z: number) => {
    const hit = joinAt(x, z);
    if (!hit) {
      nodes.push(round(x), round(z));
      return { node: nodes.length / 2 - 1, x: round(x), z: round(z) };
    }
    if (hit.node < 0) hit.node = cut(hit.k, x, z)!;
    return hit;
  };
  const start = nodeAt(points[0], points[1]), end = nodeAt(points.at(-2)!, points.at(-1)!);
  if (start.node !== end.node) {
    const pts = [start.x, start.z, ...points.slice(2, -2).map(round), end.x, end.z];
    // same kind and width as the road it starts from (or the expressway it meets), not designated as elevated
    commit('road', items.road.length, null, { ...clone(like), a: start.node, b: end.node, up: 0, pts });
    status('道を繋ぎました。');
  }
  // several changes, one step to undo
  const ops = undoStack.splice(from);
  for (let i = ops.length - 2; i >= 0; i--) {
    let tail = ops[i];
    while (tail.also) tail = tail.also;
    tail.also = ops[i + 1];
  }
  if (ops.length) undoStack.push(ops[0]);
  refresh();
}

/**
 * What a click at (x, z) would take out of a junction: the road under the pointer and, so that a street running
 * through stays in one piece, its straight continuation on the far side. Null where nothing is joined.
 */
function detachAt(x: number, z: number) {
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
/** Give those roads a junction of their own, in the same place: they no longer meet the others. */
function detach(x: number, z: number) {
  const hit = detachAt(x, z);
  if (!hit) return status('ここには、ほかの道との接続がありません。');
  const node = nodes.length / 2;
  nodes.push(nodes[hit.node * 2], nodes[hit.node * 2 + 1]);
  let op: Op | undefined;
  for (const i of hit.roads) {
    const r = items.road[i] as Road;
    op = { layer: 'road', index: i, before: r, after: { ...r, a: r.a === hit.node ? node : r.a, b: r.b === hit.node ? node : r.b }, also: op };
  }
  commit(op!.layer, op!.index, op!.before, op!.after, op!.also); // one step to undo
  status('接続を外しました。');
}

/** The road or footpath under the pointer, or -1. `car` limits the search to one of the two. */
function roadAt(x: number, z: number, car?: boolean) {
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
function paint(index: number) {
  const r = items.road[index] as Road;
  if (painting !== null && !!r.up !== !!painting) commit('road', index, r, { ...r, up: painting });
}

/** Give road `index` the chosen number of lanes (0 = back to the width it was imported with). */
function setLanes(index: number) {
  const r = items.road[index] as Road, lanes = Number(laneSelect.value);
  if (r.lanes !== lanes) commit('road', index, r, { ...r, lanes, w: lanes ? laneWidth(lanes, !!r.raw[4]) : r.raw[1] / 10 });
}

// ------------------------------------------------------------------ changes
function apply(op: Op, forward: boolean) {
  if (!forward && op.also) apply(op.also, false);
  const from = forward ? op.before : op.after, to = forward ? op.after : op.before;
  const list = items[op.layer];
  if (from && to) list[op.index] = clone(to);
  else if (to) list.splice(op.index, 0, clone(to));
  else list.splice(op.index, 1);
  selected = to && op.layer !== 'road' ? { layer: op.layer, index: op.index } : null;
  if (forward && op.also) apply(op.also, true);
}
function commit(layer: Layer, index: number, before: Item | null, after: Item | null, also?: Op) {
  const op: Op = { layer, index, before: before && clone(before), after: after && clone(after), also };
  apply(op, true);
  undoStack.push(op);
  redoStack.length = 0;
  refresh();
}
function record(layer: Layer, index: number, before: Item) {
  // the item was already changed in place (dragging); remember where it started
  undoStack.push({ layer, index, before, after: clone(items[layer][index]) });
  redoStack.length = 0;
  refresh();
}
function undo() {
  const op = undoStack.pop();
  if (!op) return;
  apply(op, false);
  redoStack.push(op);
  refresh();
}
function redo() {
  const op = redoStack.pop();
  if (!op) return;
  apply(op, true);
  undoStack.push(op);
  refresh();
}
function removeSelected() {
  // a landmark stays: there is nothing to put it back with
  if (selected && selected.layer !== 'landmark') commit(selected.layer, selected.index, items[selected.layer][selected.index], null);
}
function finishDraft() {
  if ((mode === 'building' || mode === 'green' || mode === 'water' || mode === 'bare') && draft.length >= 6) {
    const pts = wound(draft.map(round));
    commit(mode, items[mode].length, null, mode === 'building' ? { h: newHeight, pts } : { pts });
  }
  draft = [];
  draw();
}

// ------------------------------------------------------------------ drawing
function trace(p: number[], close: boolean) {
  ctx.beginPath();
  for (let i = 0; i < p.length; i += 2) {
    const [x, y] = toScreen(p[i], p[i + 1]);
    if (i) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  }
  if (close) ctx.closePath();
}
/** A cross over the middle of the view: where the photo looks. Dark under light, so it shows on any ground. */
function drawCentre(x: number, y: number) {
  for (const [colour, width] of [['rgba(0, 0, 0, 0.75)', 4], ['#ffd23c', 2]] as const) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(x + dx * 7, y + dy * 7);
      ctx.lineTo(x + dx * 15, y + dy * 15);
    }
    ctx.stroke();
  }
}

function draw() {
  const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const [left, top] = toScreen(-half.x, -half.z);
  if (show.photo && photo.complete && photo.naturalWidth) ctx.drawImage(photo, left, top, half.x * 2 * view.scale, half.z * 2 * view.scale);
  ctx.strokeStyle = '#8fa0c0';
  ctx.lineWidth = 1;
  ctx.strokeRect(left, top, half.x * 2 * view.scale, half.z * 2 * view.scale);

  if (show.water) {
    ctx.fillStyle = 'rgba(40, 130, 255, 0.35)';
    ctx.strokeStyle = '#4aa3ff';
    for (const g of items.water as Poly[]) { trace(g.pts, true); ctx.fill('evenodd'); ctx.stroke(); } // even-odd as in the game: islands stay land
  }
  if (show.bare) {
    ctx.fillStyle = 'rgba(165, 115, 60, 0.6)';
    ctx.strokeStyle = '#d9a066';
    for (const g of items.bare as Poly[]) { trace(g.pts, true); ctx.fill(); ctx.stroke(); }
  }
  if (show.green) {
    ctx.fillStyle = 'rgba(70, 200, 90, 0.3)';
    ctx.strokeStyle = '#57d46e';
    for (const g of items.green as Poly[]) { trace(g.pts, true); ctx.fill(); ctx.stroke(); }
  }
  if (show.roads) {
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const r of items.road as Road[]) {
      ctx.strokeStyle = r.up && mode === 'road' ? 'rgba(255, 130, 0, 0.95)' :mode === 'lanes' && r.lanes ? ['', 'rgba(80, 220, 120, 0.9)', 'rgba(60, 170, 255, 0.9)', 'rgba(220, 90, 255, 0.9)'][r.lanes] : r.car ? 'rgba(255, 255, 255, 0.45)' : 'rgba(255, 220, 150, 0.45)'; // orange: elevated
      ctx.lineWidth = Math.max(1, r.w * view.scale * 0.8);
      trace(r.pts, false);
      ctx.stroke();
    }
    // which roads are one-way, and which way: a street drawn as two of these has a line for each direction
    if (mode === 'lanes' || mode === 'join') {
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 2;
      for (const r of items.road as Road[]) {
        if (!r.car || !r.raw[4]) continue;
        let run = 0, next = 0;
        for (let i = 0; i + 2 < r.pts.length; i += 2) {
          const [ax, ay] = toScreen(r.pts[i], r.pts[i + 1]), [bx, by] = toScreen(r.pts[i + 2], r.pts[i + 3]);
          const len = Math.hypot(bx - ax, by - ay), dx = (bx - ax) / (len || 1), dy = (by - ay) / (len || 1);
          if (!next) next = 20;
          for (; next < run + len; next += 70) {
            const x = ax + dx * (next - run), y = ay + dy * (next - run);
            ctx.beginPath();
            ctx.moveTo(x - dx * 5 - dy * 4, y - dy * 5 + dx * 4);
            ctx.lineTo(x, y);
            ctx.lineTo(x - dx * 5 + dy * 4, y - dy * 5 - dx * 4);
            ctx.stroke();
          }
          run += len;
        }
      }
    }
    // the joints, so it shows where one piece ends and the next begins
    if (mode === 'road' || mode === 'cut' || mode === 'erase' || mode === 'join' || mode === 'detach') {
      ctx.fillStyle = '#20c8ff';
      for (const r of items.road as Road[])
        for (const i of [0, r.pts.length - 2]) {
          const [x, y] = toScreen(r.pts[i], r.pts[i + 1]);
          ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
        }
      if (mode === 'join') {
        if (link.length) {
          ctx.strokeStyle = '#ffd23c';
          ctx.lineWidth = 3;
          trace([...link, mouse.x, mouse.z], false);
          ctx.stroke();
        }
        const hit = joinAt(mouse.x, mouse.z);
        if (hit) {
          const [x, y] = toScreen(hit.x, hit.z);
          ctx.strokeStyle = '#ffd23c';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(x, y, 8, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      if (mode === 'detach') {
        const hit = detachAt(mouse.x, mouse.z);
        if (hit) {
          ctx.strokeStyle = 'rgba(255, 210, 60, 0.95)'; // what a click would separate from the rest
          for (const k of hit.roads) {
            const r = items.road[k] as Road;
            ctx.lineWidth = Math.max(3, r.w * view.scale * 0.8);
            trace(r.pts, false);
            ctx.stroke();
          }
          const [x, y] = toScreen(nodes[hit.node * 2], nodes[hit.node * 2 + 1]);
          ctx.strokeStyle = 'rgba(255, 40, 40, 0.95)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(x, y, 9, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      if (mode === 'erase') {
        const k = roadAt(mouse.x, mouse.z);
        if (k >= 0) {
          const r = items.road[k] as Road;
          ctx.strokeStyle = 'rgba(255, 40, 40, 0.9)'; // what a click would remove
          ctx.lineWidth = Math.max(3, r.w * view.scale * 0.8);
          trace(r.pts, false);
          ctx.stroke();
        }
      }
      if (mode === 'cut') {
        const k = roadAt(mouse.x, mouse.z), at = k < 0 ? null : cutPoint(k, mouse.x, mouse.z);
        if (at) {
          const [x, y] = toScreen(at.x, at.z);
          ctx.strokeStyle = '#ffd23c';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(x, y, 7, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
  }
  if (show.buildings) {
    ctx.lineWidth = 1;
    ctx.fillStyle = 'rgba(170, 80, 255, 0.35)';
    ctx.strokeStyle = '#c99bff';
    for (const b of items.building as Poly[]) { trace(b.pts, true); ctx.fill(); ctx.stroke(); }
  }
  if (show.stores) {
    ctx.font = '12px "Yu Gothic UI", Meiryo, sans-serif';
    for (const s of items.store as Store[]) {
      const [x, y] = toScreen(s.x, s.z);
      if (s.face !== undefined) {
        const a = (s.face * Math.PI) / 180, ux = Math.sin(a), uy = -Math.cos(a);
        ctx.strokeStyle = '#ff5aa5';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + ux * 18, y + uy * 18);
        ctx.moveTo(x + ux * 11 - uy * 5, y + uy * 11 + ux * 5);
        ctx.lineTo(x + ux * 18, y + uy * 18);
        ctx.lineTo(x + ux * 11 + uy * 5, y + uy * 11 - ux * 5);
        ctx.stroke();
      }
      ctx.fillStyle = '#ff5aa5';
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#000';
      // past the arrow when it points at the name
      const tx = x + (s.face !== undefined && Math.sin((s.face * Math.PI) / 180) > 0.5 ? 23 : 9);
      ctx.strokeText(kindName(s.kind), tx, y + 4);
      ctx.fillStyle = '#fff';
      ctx.fillText(kindName(s.kind), tx, y + 4);
    }
  }

  // models: the ground they cover, and an arrow out of their front
  ctx.font = '12px "Yu Gothic UI", Meiryo, sans-serif';
  items.model.forEach((item, i) => {
    const m = item as Placed, p = outline(m), on = selected?.layer === 'model' && selected.index === i;
    trace(p, true);
    ctx.fillStyle = 'rgba(255, 90, 60, 0.35)';
    ctx.fill();
    ctx.lineWidth = on ? 3 : 1.5;
    ctx.strokeStyle = on ? '#ffd23c' : '#ff7a5c';
    ctx.stroke();
    const [cx, cy] = toScreen(m.x, m.z), [fx, fy] = toScreen((p[4] + p[6]) / 2, (p[5] + p[7]) / 2);
    const dx = fx - cx, dy = fy - cy, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(fx + ux * 12, fy + uy * 12);
    ctx.moveTo(fx + ux * 4 - uy * 6, fy + uy * 4 + ux * 6);
    ctx.lineTo(fx + ux * 12, fy + uy * 12);
    ctx.lineTo(fx + ux * 4 + uy * 6, fy + uy * 4 - ux * 6);
    ctx.stroke();
    if (on) {
      const [hx, hy] = toScreen(...modelHandle(m));
      ctx.fillStyle = '#ffd23c';
      ctx.beginPath();
      ctx.arc(hx, hy, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000';
    ctx.strokeText(m.file, cx + 9, cy - 6);
    ctx.fillStyle = '#fff';
    ctx.fillText(m.file, cx + 9, cy - 6);
  });

  if (selected && selected.layer !== 'model' && selected.layer !== 'landmark') {
    const it = items[selected.layer][selected.index];
    ctx.strokeStyle = '#ffd23c';
    ctx.lineWidth = 2.5;
    if (selected.layer === 'store') {
      const [x, y] = toScreen((it as Store).x, (it as Store).z);
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const p = (it as Poly).pts;
      trace(p, true);
      ctx.stroke();
      ctx.fillStyle = '#ffd23c';
      for (let i = 0; i < p.length; i += 2) {
        const [x, y] = toScreen(p[i], p[i + 1]);
        ctx.fillRect(x - 4, y - 4, 8, 8);
      }
    }
  }
  if (draft.length) {
    ctx.strokeStyle = '#ffd23c';
    ctx.lineWidth = 2;
    trace([...draft, mouse.x, mouse.z], false);
    ctx.stroke();
    const [x, y] = toScreen(draft[0], draft[1]);
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.stroke();
  }
  drawLandmarks();
  drawCentre(w / 2, h / 2);
}
/** Landmarks from above: a bar across its width, and an arrow the way it faces; the picked one gets a handle. */
function drawLandmarks() {
  items.landmark.forEach((item, i) => {
    const l = item as Landmark, turn = (l.dir * Math.PI) / 180, fx = Math.sin(turn), fz = -Math.cos(turn), h = spanOf(l) / 2;
    const on = selected?.layer === 'landmark' && selected.index === i;
    ctx.strokeStyle = on ? '#ffd23c' : '#ff7ac8';
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(3, 5 * view.scale);
    trace([l.x + fz * h, l.z - fx * h, l.x - fz * h, l.z + fx * h], false);
    ctx.stroke();
    ctx.lineWidth = 2;
    const tip = handleOf(l);
    trace([l.x, l.z, tip[0], tip[1]], false);
    ctx.stroke();
    if (on) {
      const [x, y] = toScreen(tip[0], tip[1]);
      ctx.fillStyle = '#ffd23c';
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
    } else {
      trace([tip[0] - fx * 9 + fz * 6, tip[1] - fz * 9 - fx * 6, tip[0], tip[1], tip[0] - fx * 9 - fz * 6, tip[1] - fz * 9 + fx * 6], false);
      ctx.stroke();
    }
  });
}

// ------------------------------------------------------------------ panel
function status(text: string, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('err', error);
}
function refresh() {
  $<HTMLButtonElement>('save').disabled = !loaded || !dirty();
  $<HTMLButtonElement>('shoot').disabled = !loaded;
  $<HTMLButtonElement>('undo').disabled = !undoStack.length;
  $<HTMLButtonElement>('redo').disabled = !redoStack.length;
  $<HTMLButtonElement>('remove').disabled = !selected || selected.layer === 'landmark';
  for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-mode]')) b.classList.toggle('on', b.dataset.mode === mode);
  let info = 'なし';
  if (selected) {
    const it = items[selected.layer][selected.index];
    if (selected.layer === 'store') info = `店: ${kindName((it as Store).kind)}`;
    else if (selected.layer === 'model') info = `モデル: ${(it as Placed).file}`;
    else if (selected.layer === 'landmark') info = `ランドマーク: ${LANDMARK_KINDS[(it as Landmark).kind]?.name ?? (it as Landmark).kind}`;
    else {
      const n = (it as Poly).pts.length / 2;
      info = selected.layer === 'building' ? `建物 ・ 頂点 ${n}` : `${selected.layer === 'water' ? '水面' : selected.layer === 'bare' ? '更地' : '緑地'}\n頂点 ${n}`;
    }
  }
  $('info').textContent = info;
  // the height field edits the selected building, or sets what the next one will get
  const building = selected?.layer === 'building' ? (items.building[selected.index] as Poly) : null;
  $('height-row').hidden = !building && mode !== 'building';
  heightInput.value = String(building ? building.h : newHeight);
  // the ringed store: picked in select mode, or the one just placed
  const store = selected?.layer === 'store' ? (items.store[selected.index] as Store) : null;
  $('face-row').hidden = !store && mode !== 'store';
  // while placing, the kind list stays on what the next store will be
  kindSelect.value = store && mode === 'select' ? store.kind : newKind;
  faceSelect.value = store ? String(store.face ?? '') : newFace;
  const landmark = selected?.layer === 'landmark' ? (items.landmark[selected.index] as Landmark) : null;
  $('dir-row').hidden = !landmark;
  if (landmark) dirInput.value = String(landmark.dir);
  const model = selected?.layer === 'model' ? (items.model[selected.index] as Placed) : null;
  $('model-row').hidden = !model && mode !== 'model';
  rotInput.value = String(model ? model.rot ?? 0 : newRot);
  widthInput.value = String(model ? model.width : newWidth);
  document.title = (dirty() ? '● ' : '') + 'マップエディタ';
  showCursor();
  draw();
}
const dirInput = $<HTMLInputElement>('dir');
const bearing = (deg: number) => ((Math.round(deg) % 360) + 360) % 360;
/** Turn the picked landmark to the typed number of degrees, as one step to undo. */
dirInput.addEventListener('change', () => {
  if (selected?.layer !== 'landmark') return;
  const before = items.landmark[selected.index] as Landmark, dir = bearing(Number(dirInput.value));
  if (dirInput.value && Number.isFinite(dir) && dir !== before.dir) commit('landmark', selected.index, before, { ...before, dir });
  else refresh();
});

function setMode(m: Mode) {
  mode = m;
  draft = [];
  link = [];
  if (m !== 'select') selected = null;
  refresh();
}

// ------------------------------------------------------------------ pointer
type Drag =
  | { kind: 'pan'; sx: number; sy: number }
  | { kind: 'move' | 'vertex' | 'turn'; layer: Layer; index: number; before: Item; x: number; z: number; vertex: number; moved: boolean };
let drag: Drag | null = null;

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  if (!loaded) return;
  // take in a height still being typed before the click changes the selection
  (document.activeElement as HTMLElement | null)?.blur();
  const [x, z] = toWorld(e.offsetX, e.offsetY);
  canvas.setPointerCapture(e.pointerId);
  if (mode === 'pan' || spaceHeld) {
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY };
    return;
  }
  if (e.button === 2 && vertexAt(x, z) >= 0 && selected) {
    const { layer, index } = selected, before = items[layer][index] as Poly, v = vertexAt(x, z);
    if (before.pts.length > 6) commit(layer, index, before, { ...before, pts: before.pts.filter((_, i) => i !== v && i !== v + 1) });
    return;
  }
  if (e.button !== 0) {
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY };
    return;
  }
  if (mode === 'building' || mode === 'green' || mode === 'water' || mode === 'bare') {
    if (draft.length >= 6 && Math.hypot(draft[0] - x, draft[1] - z) < 9 / view.scale) return finishDraft();
    // the second press of a double click lands on the same spot
    if (!draft.length || Math.hypot(draft.at(-2)! - x, draft.at(-1)! - z) > 3 / view.scale) draft.push(x, z);
    return draw();
  }
  if (mode === 'road') {
    const k = roadAt(x, z);
    if (k < 0) {
      drag = { kind: 'pan', sx: e.clientX, sy: e.clientY };
      return;
    }
    painting = (items.road[k] as Road).up ? 0 : 1;
    paintingCar = (items.road[k] as Road).car;
    return paint(k);
  }
  if (mode === 'lanes') {
    const k = show.roads ? roadAt(x, z, true) : -1;
    if (k < 0) drag = { kind: 'pan', sx: e.clientX, sy: e.clientY };
    else {
      laning = true;
      setLanes(k);
      const r = items.road[k] as Road;
      status(`車線を指定しました。\n${r.raw[4] ? '一方通行（この向きの車線数）' : '両方向（片側ずつの車線数）'} ・ 幅 ${r.w.toFixed(1)}m`);
    }
    return;
  }
  if (mode === 'join') {
    const hit = show.roads ? joinAt(x, z) : null;
    if (!link.length) {
      if (!hit) drag = { kind: 'pan', sx: e.clientX, sy: e.clientY };
      else {
        link = [hit.x, hit.z];
        status('次の点をクリックします。\n道の上をクリックすると繋がって完成です。');
      }
    } else if (hit) {
      link.push(hit.x, hit.z);
      finishLink();
    } else link.push(x, z); // a bend on the way
    return draw();
  }
  if (mode === 'erase') {
    const k = show.roads ? roadAt(x, z) : -1;
    if (k < 0) drag = { kind: 'pan', sx: e.clientX, sy: e.clientY };
    else {
      commit('road', k, items.road[k], null);
      status('道を消しました。');
    }
    return;
  }
  if (mode === 'detach') {
    if (!show.roads || roadAt(x, z) < 0) drag = { kind: 'pan', sx: e.clientX, sy: e.clientY };
    else detach(x, z);
    return;
  }
  if (mode === 'cut') {
    const k = show.roads ? roadAt(x, z) : -1;
    if (k < 0) drag = { kind: 'pan', sx: e.clientX, sy: e.clientY };
    else cut(k, x, z);
    return;
  }
  // the handle of the picked landmark or model turns it (looked for first: beside a model, a click would put one down)
  if ((mode === 'select' || mode === 'model') && (selected?.layer === 'landmark' || selected?.layer === 'model')) {
    const { layer, index } = selected, at = items[layer][index];
    const [hx, hz] = layer === 'landmark' ? handleOf(at as Landmark) : modelHandle(at as Placed);
    if (Math.hypot(hx - x, hz - z) < 10 / view.scale) {
      drag = { kind: 'turn', layer, index, before: clone(at), x, z, vertex: -1, moved: false };
      return;
    }
  }
  if (mode === 'store') {
    const kind = kindSelect.value;
    commit('store', items.store.length, null, { kind, x: round(x), z: round(z), name: '', ...(newFace ? { face: Number(newFace) } : {}) });
    return;
  }
  if (mode === 'model' && pick(x, z)?.layer !== 'model') {
    if (!placing) return openModels();
    commit('model', items.model.length, null, { file: placing, x: round(x), z: round(z), rot: newRot, width: newWidth });
    return;
  }
  const v = vertexAt(x, z);
  const hit = v >= 0 ? selected : pick(x, z);
  if (!hit) {
    selected = null;
    drag = { kind: 'pan', sx: e.clientX, sy: e.clientY };
  } else {
    selected = hit;
    drag = { kind: v >= 0 ? 'vertex' : 'move', layer: hit.layer, index: hit.index, before: clone(items[hit.layer][hit.index]), x, z, vertex: v, moved: false };
  }
  refresh();
});

canvas.addEventListener('pointermove', (e) => {
  [mouse.x, mouse.z] = toWorld(e.offsetX, e.offsetY);
  if (laning) {
    const k = roadAt(mouse.x, mouse.z, true);
    if (k >= 0) setLanes(k);
    return;
  }
  if (painting !== null) {
    const k = roadAt(mouse.x, mouse.z, paintingCar);
    if (k >= 0) paint(k);
    return;
  }
  if (drag?.kind === 'pan') {
    view.x -= (e.clientX - drag.sx) / view.scale;
    view.z -= (e.clientY - drag.sy) / view.scale;
    drag.sx = e.clientX;
    drag.sy = e.clientY;
  } else if (drag) {
    const dx = mouse.x - drag.x, dz = mouse.z - drag.z;
    // a click with a shaky hand must not nudge the shape
    if (!drag.moved && Math.hypot(dx, dz) * view.scale < 3) return;
    drag.moved = true;
    const it = items[drag.layer][drag.index];
    if (drag.kind === 'turn') {
      // to the nearest 5 degrees; the number box takes anything finer
      const snap = (rad: number) => bearing(Math.round((rad * 180) / Math.PI / 5) * 5);
      if (drag.layer === 'landmark') {
        const l = it as Landmark;
        l.dir = snap(Math.atan2(mouse.x - l.x, l.z - mouse.z));
        dirInput.value = String(l.dir);
      } else {
        const m = it as Placed; // a model's front looks south at 0, and turns the other way round
        m.rot = snap(Math.atan2(mouse.x - m.x, mouse.z - m.z));
        rotInput.value = String(m.rot);
      }
    } else if (drag.layer === 'store' || drag.layer === 'model' || drag.layer === 'landmark') {
      const s = it as Store | Placed | Landmark, b = drag.before as Store | Placed | Landmark;
      s.x = round(b.x + dx);
      s.z = round(b.z + dz);
    } else {
      const p = (it as Poly).pts, b = (drag.before as Poly).pts;
      for (let i = 0; i < p.length; i += 2) {
        if (drag.kind === 'vertex' && i !== drag.vertex) continue;
        p[i] = round(b[i] + dx);
        p[i + 1] = round(b[i + 1] + dz);
      }
    }
  }
  if (drag || draft.length || mode === 'cut' || mode === 'erase' || mode === 'join' || mode === 'detach') draw();
});

const endDrag = () => {
  painting = null;
  laning = false;
  if (drag && drag.kind !== 'pan' && drag.moved) record(drag.layer, drag.index, drag.before);
  drag = null;
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

canvas.addEventListener('dblclick', (e) => {
  if (mode !== 'select' || !selected || selected.layer === 'store' || selected.layer === 'model' || selected.layer === 'landmark') return;
  const [x, z] = toWorld(e.offsetX, e.offsetY);
  const { layer, index } = selected, before = items[layer][index] as Poly, p = before.pts;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length, sx = p[j] - p[i], sz = p[j + 1] - p[i + 1];
    const t = segmentT(x, z, p[i], p[i + 1], sx, sz);
    if (Math.hypot(p[i] + sx * t - x, p[i + 1] + sz * t - z) < 6 / view.scale && t > 0.05 && t < 0.95) {
      const pts = [...p.slice(0, i + 2), round(x), round(z), ...p.slice(i + 2)];
      return commit(layer, index, before, { ...before, pts });
    }
  }
});

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const [x, z] = toWorld(e.offsetX, e.offsetY);
  view.scale = Math.max(0.2, Math.min(30, view.scale * Math.exp(-e.deltaY * 0.0015)));
  // keep the point under the pointer where it is
  view.x = x - (e.offsetX - canvas.clientWidth / 2) / view.scale;
  view.z = z - (e.offsetY - canvas.clientHeight / 2) / view.scale;
  draw();
}, { passive: false });

window.addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();
  // while a photo covers the map, the keys belong to it
  if (!$('stage').hidden) {
    if (key === 'arrowleft') showSide(side + 1);
    else if (key === 'arrowright') showSide(side - 1);
    else if (key === 'escape') closePhoto();
    e.preventDefault();
    return;
  }
  if (e.ctrlKey || e.metaKey) {
    if (key === 's') { e.preventDefault(); heightInput.blur(); save(); }
    else if (key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (key === 'y' || key === 'z') { e.preventDefault(); redo(); }
    return;
  }
  if (dialog.open || e.target instanceof HTMLSelectElement) return;
  if (e.code === 'Space') {
    e.preventDefault(); // not a press of the focused button, not a scroll
    spaceHeld = true;
    showCursor();
    return;
  }
  if (e.target instanceof HTMLInputElement && e.target.type === 'number') {
    if (key === 'enter') e.target.blur();
    return;
  }
  if (key === 'h') setMode('pan');
  else if (key === 'v') setMode('select');
  else if (key === 'b') setMode('building');
  else if (key === 'g') setMode('green');
  else if (key === 'w') setMode('water');
  else if (key === 'a') setMode('bare');
  else if (key === 's') setMode('store');
  else if (key === 'r') setMode('road');
  else if (key === 'c') setMode('cut');
  else if (key === 'x') setMode('erase');
  else if (key === 'j') setMode('join');
  else if (key === 'u') setMode('detach');
  else if (key === 'l') setMode('lanes');
  else if (key === 'm') openModels();
  else if (key === 'enter') { e.preventDefault(); if (link.length) finishLink(); else finishDraft(); }
  else if (key === 'escape') { draft = []; link = []; selected = null; refresh(); }
  else if (key === 'backspace' && draft.length) { draft.length -= 2; draw(); }
  else if (key === 'backspace' && link.length) { link.length -= 2; draw(); }
  else if (key === 'delete' || key === 'backspace') removeSelected();
});

const showCursor = () => (canvas.style.cursor = mode === 'pan' || spaceHeld ? 'grab' : '');
const releaseSpace = () => {
  spaceHeld = false;
  showCursor();
};
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') releaseSpace();
});
window.addEventListener('blur', releaseSpace);

for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-mode]')) b.onclick = () => (b.dataset.mode === 'model' ? openModels() : setMode(b.dataset.mode as Mode));
for (const c of document.querySelectorAll<HTMLInputElement>('[data-layer]'))
  c.onchange = () => {
    show[c.dataset.layer as keyof typeof show] = c.checked;
    if (selected && !layerShown(selected.layer)) selected = null;
    refresh();
  };
heightInput.onchange = () => {
  const typed = Number(heightInput.value);
  if (heightInput.value && Number.isFinite(typed)) {
    newHeight = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, round(typed)));
    if (selected?.layer === 'building') {
      const before = items.building[selected.index] as Poly;
      if (before.h !== newHeight) return commit('building', selected.index, before, { ...before, h: newHeight });
    }
  }
  refresh();
};
/** The direction and size of the selected model, or of the next one placed. */
const reshape = (field: 'rot' | 'width', value: number) => {
  if (selected?.layer === 'model') {
    const before = items.model[selected.index] as Placed;
    if (before[field] !== value) return commit('model', selected.index, before, { ...before, [field]: value });
  }
  refresh();
};
kindSelect.onchange = () => {
  const kind = kindSelect.value;
  kindSelect.blur();
  if (mode !== 'select' || selected?.layer !== 'store') return void (newKind = kind);
  const before = items.store[selected.index] as Store;
  // the branch name belonged to the old chain
  if (before.kind !== kind) commit('store', selected.index, before, { ...before, kind, name: '' });
};
faceSelect.onchange = () => {
  const value = faceSelect.value;
  faceSelect.blur(); // or the shortcut keys would go to the list
  // turning a picked store leaves alone what the next one will get
  if (mode === 'store') newFace = value;
  if (selected?.layer !== 'store') return;
  const before = items.store[selected.index] as Store, { face, ...rest } = before;
  if (String(face ?? '') !== value) commit('store', selected.index, before, value ? { ...rest, face: Number(value) } : rest);
};
rotInput.onchange = () => {
  const typed = Number(rotInput.value);
  if (rotInput.value && Number.isFinite(typed)) newRot = ((round(typed) % 360) + 360) % 360;
  reshape('rot', newRot);
};
widthInput.onchange = () => {
  const typed = Number(widthInput.value);
  if (widthInput.value && Number.isFinite(typed)) newWidth = Math.max(0.5, Math.min(300, round(typed)));
  reshape('width', newWidth);
};
async function listModels(choose?: string) {
  const list: { file: string; w: number; d: number }[] = await (await fetch('/__models/list', { cache: 'no-store' })).json();
  shapes.clear();
  for (const m of list) shapes.set(m.file, [m.w, m.d]);
  void chooser.show(list.map((m) => m.file), choose); // the pictures fill in as they are drawn
  draw();
}
$('model-ok').onclick = confirmModel;
$('model-cancel').onclick = () => dialog.close();
// the name under the pictures follows the one highlighted
$('model-list').addEventListener('click', () => ($('model-title').textContent = chooser.value));
dialog.addEventListener('toggle', () => ($('model-title').textContent = chooser.value));
const fileInput = $<HTMLInputElement>('model-input');
$('import').onclick = () => fileInput.click();
/**
 * Sends a file to the dev server. The bar fills while it is sent; while the server works on it there is nothing to
 * measure, so the bar just moves and the seconds are counted.
 */
function upload(file: File) {
  const bar = $<HTMLProgressElement>('bar'), text = $('progress-text'), button = $<HTMLButtonElement>('import');
  const started = Date.now();
  let sent = 0;
  const tell = () => {
    const seconds = Math.round((Date.now() - started) / 1000);
    text.textContent = sent < 1 ? `ファイルを送っています… ${Math.round(sent * 100)}%` : `軽くして圧縮しています…（${seconds}秒経過）`;
    if (sent < 1) bar.value = sent * 100;
    else bar.removeAttribute('value'); // a moving bar: no telling how far along
  };
  $('progress').hidden = false;
  button.disabled = true;
  tell();
  const timer = setInterval(tell, 500);
  return new Promise<{ file: string; before: number; after: number }>((done, failed) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/__models/import?name=${encodeURIComponent(file.name)}`);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = (e) => {
      if (e.lengthComputable) sent = e.loaded / e.total;
      tell();
    };
    x.upload.onload = () => {
      sent = 1;
      tell();
    };
    x.onload = () => (x.status === 200 ? done(JSON.parse(x.responseText)) : failed(new Error(x.responseText || x.statusText)));
    x.onerror = () => failed(new Error('開発サーバーに送れませんでした'));
    x.send(file);
  }).finally(() => {
    clearInterval(timer);
    $('progress').hidden = true;
    button.disabled = false;
  });
}
fileInput.onchange = async () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  status('');
  try {
    const done = await upload(file);
    await listModels(done.file);
    setPlacing(done.file);
    setMode('model');
    status(`取り込みました。\n三角形 ${done.before} → ${done.after}\n地図をクリックすると置きます。`);
  } catch (err) {
    status('取り込めませんでした: ' + (err as Error).message, true);
  }
};
$('undo').onclick = undo;
$('redo').onclick = redo;
$('remove').onclick = removeSelected;
$('save').onclick = () => save();
/**
 * A picture of the finished town around the middle of the view. The game is loaded in a hidden frame, takes it,
 * and is thrown away again.
 */
let camera: HTMLIFrameElement | null = null;
let photos: string[] = []; // seen from the south, west, north and east
const SIDES = ['南から', '西から', '北から', '東から'];
let side = 0;
/** Show the picture `side` (any whole number: it goes round). */
function showSide(to: number) {
  if ($('stage').classList.contains('busy')) return; // nothing to turn to yet
  side = (to + SIDES.length) % SIDES.length;
  $<HTMLImageElement>('photo').src = photos[side];
  $('side-name').textContent = SIDES[side];
}
// ▶ walks round to the right of the view (south, east, north, west), ◀ to the left
$('prev-side').onclick = () => showSide(side + 1);
$('next-side').onclick = () => showSide(side - 1);
// the photo can be magnified with the wheel and dragged about; turning keeps the same part in view
const zoom = { k: 1, x: 0, y: 0 };
function showZoom() {
  const { clientWidth: w, clientHeight: h } = $('stage');
  zoom.x = Math.min(0, Math.max(w * (1 - zoom.k), zoom.x)); // never past the edges of the picture
  zoom.y = Math.min(0, Math.max(h * (1 - zoom.k), zoom.y));
  $('photo').style.transform = `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.k})`;
}
function resetZoom() {
  Object.assign(zoom, { k: 1, x: 0, y: 0 });
  showZoom();
}
$('stage').addEventListener('wheel', (e) => {
  e.preventDefault();
  const box = $('stage').getBoundingClientRect(), mx = e.clientX - box.left, my = e.clientY - box.top;
  const k = Math.min(6, Math.max(1, zoom.k * Math.exp(-e.deltaY * 0.0015))), by = k / zoom.k;
  Object.assign(zoom, { k, x: mx - (mx - zoom.x) * by, y: my - (my - zoom.y) * by }); // about the pointer
  showZoom();
}, { passive: false });
$('photo').addEventListener('pointerdown', (e) => {
  e.preventDefault(); // or the browser drags the image itself
  $('photo').setPointerCapture(e.pointerId);
});
$('photo').addEventListener('pointermove', (e) => {
  if (!$('photo').hasPointerCapture(e.pointerId)) return;
  zoom.x += e.movementX;
  zoom.y += e.movementY;
  showZoom();
});
$('photo').addEventListener('dblclick', resetZoom);
function closePhoto() {
  camera?.remove();
  camera = null;
  $('stage').hidden = true;
  $('shoot').textContent = '写真で見る';
}
$('shoot').onclick = async () => {
  // the same button puts the photo away again (or gives up the one being taken)
  if (!$('stage').hidden) {
    closePhoto();
    status('');
    return;
  }
  if (!loaded) return;
  if (dirty()) await save();
  if (dirty()) return; // the save failed, and has said why
  closePhoto();
  // as wide as what is on screen, within what makes a readable picture
  const span = Math.max(60, Math.min(500, canvas.clientWidth / view.scale));
  camera = document.createElement('iframe');
  camera.id = 'camera';
  // twice the size shown, so that it stays sharp when magnified
  camera.style.cssText = `width:${canvas.clientWidth * 2}px;height:${canvas.clientHeight * 2}px`;
  resetZoom();
  camera.src = `/?cell=${CELL_ID}&shot=${round(view.x)},${round(view.z)},${Math.round(span)}`;
  document.body.append(camera);
  $('stage').classList.add('busy'); // until the pictures arrive
  $('stage').hidden = false;
  $('shoot').textContent = '写真を閉じる';
  status('撮影中…（10秒ほどかかります）');
};
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || !camera || e.source !== camera.contentWindow || !Array.isArray(e.data?.snapshots)) return;
  photos = e.data.snapshots;
  $('stage').classList.remove('busy');
  showSide(0);
  camera.remove();
  camera = null;
  $('stage').hidden = false;
  status('撮影しました。\nホイールで拡大・縮小、ドラッグで移動できます。');
});
$('close-photo').onclick = closePhoto;
window.addEventListener('beforeunload', (e) => {
  if (dirty()) e.preventDefault();
});
window.addEventListener('resize', draw);

// ------------------------------------------------------------------ load / save
let saving = false;
async function save() {
  if (!loaded || saving || !dirty()) return;
  saving = true;
  const top = undoStack.at(-1) ?? null;
  const ten = (p: number[]) => p.map((v) => Math.round(v * 10));
  // only the junctions some road still ends at; those made by cuts are numbered after the file's own
  const roads = items.road as Road[];
  const made = [...new Set(roads.flatMap((r) => [r.a, r.b]).filter((n) => n >= mapNodes))].sort((a, b) => a - b);
  const id = (n: number) => (n < mapNodes ? n : mapNodes + made.indexOf(n));
  const count = roads.length, water = items.water.length, bare = items.bare.length;
  const nodeList = [...nodes.slice(0, mapNodes * 2), ...made.flatMap((n) => [nodes[n * 2], nodes[n * 2 + 1]])];
  const body = JSON.stringify({
    base: fileRoads,
    waterBase: fileWater,
    bareBase: fileBare,
    buildings: (items.building as Poly[]).map((b) => [Math.round(b.h! * 10), ten(b.pts)]),
    green: (items.green as Poly[]).map((g) => ten(g.pts)),
    water: (items.water as Poly[]).map((g) => ten(g.pts)),
    bare: (items.bare as Poly[]).map((g) => ten(g.pts)),
    stores: (items.store as Store[]).map((s) => [s.kind, s.x, s.z, s.name, ...(s.face === undefined ? [] : [s.face])]),
    nodes: ten(nodeList),
    models: items.model,
    landmarks: items.landmark.length ? items.landmark : undefined,
    edges: roads.map((r) => [id(r.a), id(r.b), ...r.raw, ten(r.pts), r.up, ...(r.lanes ? [r.lanes] : [])]),
  });
  status('保存中…');
  try {
    const r = await fetch(`/__editor/save?cell=${CELL_ID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    if (r.status === 409) throw new Error('この画面を開いた後で、地図が変わっています。\nページを再読み込みしてから、もう一度編集してください。');
    if (!r.ok) throw new Error((await r.text()) || r.statusText);
    savedAt = top;
    fileRoads = count;
    fileWater = water;
    fileBare = bare;
    status('保存しました。\nゲームを再読み込みすると反映されます。');
  } catch (err) {
    status('保存できませんでした: ' + (err as Error).message, true);
  }
  saving = false;
  refresh();
}

async function load() {
  const get = async (name: string) => {
    const r = await fetch('/' + cellDir() + name, { cache: 'no-store' });
    if (!r.ok) throw new Error(`${name} を読み込めません（${r.status}）`);
    return r.json();
  };
  // a missing stores.json only means the map has no stores; a broken one must not be overwritten
  const [map, stores] = await Promise.all([get('map.json'), get('stores.json')]);
  const metres = (p: number[]) => p.map((v) => v / 10);
  half = { x: map.hx, z: map.hz };
  nodes.push(...metres(map.nodes));
  mapNodes = nodes.length / 2;
  // raw: class, width, car, ai, one way
  items.road = map.edges.map((e: any[]) => ({ a: e[0], b: e[1], raw: e.slice(2, 7), lanes: e[9] ?? 0, w: e[9] ? laneWidth(e[9], !!e[6]) : e[3] / 10, car: !!e[4], up: e[8] ?? 0, pts: metres(e[7]) }));
  items.building = map.buildings.map((b: any[]) => ({ h: b[0] / 10, pts: metres(b[1]) }));
  items.green = map.green.map((g: number[]) => ({ pts: metres(g) }));
  items.water = (map.water ?? []).map((g: number[]) => ({ pts: metres(g) }));
  items.bare = (map.bare ?? []).map((g: number[]) => ({ pts: metres(g) }));
  items.store = stores.map((s: any[]) => ({ kind: s[0], x: s[1], z: s[2], name: s[3] ?? '', ...(s[4] === undefined ? {} : { face: s[4] }) }));
  items.model = await fetch('/' + cellDir() + 'models.json', { cache: 'no-store' }).then((r) => r.json()).catch(() => []);
  await listModels();
  const marks: Landmark[] = (await fetch('/' + cellDir() + 'landmarks.json', { cache: 'no-store' }).then((r) => r.json()).catch(() => null)) ?? LANDMARKS[CELL_ID] ?? [];
  items.landmark = clone(marks);
  photo.onload = () => draw();
  photo.src = `/${cellDir()}ground.jpg`;
  fileRoads = items.road.length;
  fileWater = items.water.length;
  fileBare = items.bare.length;
  loaded = true;
  view.scale = Math.min(canvas.clientWidth / (half.x * 2), canvas.clientHeight / (half.z * 2)) * 0.95;
  status(`読み込みました。\n建物 ${items.building.length} ・ 緑地 ${items.green.length} ・ 水面 ${items.water.length} ・ 更地 ${items.bare.length} ・ 店 ${items.store.length}`);
  refresh();
}

refresh();
load().catch((err) => status(String(err.message ?? err), true));
