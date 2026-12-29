/**
 * 写真で見る: a picture of the finished town around the middle of the view. The game is loaded in a hidden frame,
 * takes it, and is thrown away again.
 */
import { CELL_ID } from '../world/cells';
import { $, canvas, ed, view, round, dirty } from './state';
import { status } from './panel';
import { save } from './file';

let camera: HTMLIFrameElement | null = null;
let photos: string[] = []; // seen from the south, west, north and east
const SIDES = ['南から', '西から', '北から', '東から'];
let side = 0;
// the photo can be magnified with the wheel and dragged about; turning keeps the same part in view
const zoom = { k: 1, x: 0, y: 0 };

/** Show the picture `side` (any whole number: it goes round). */
function showSide(to: number) {
  if ($('stage').classList.contains('busy')) return; // nothing to turn to yet
  side = (to + SIDES.length) % SIDES.length;
  $<HTMLImageElement>('photo').src = photos[side];
  $('side-name').textContent = SIDES[side];
}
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
function closePhoto() {
  camera?.remove();
  camera = null;
  $('stage').hidden = true;
  $('shoot').textContent = '写真で見る';
}
/** A key pressed while the photo is up. */
export function photoKey(key: string) {
  if (key === 'arrowleft') showSide(side + 1);
  else if (key === 'arrowright') showSide(side - 1);
  else if (key === 'escape') closePhoto();
}

async function shoot() {
  // the same button puts the photo away again (or gives up the one being taken)
  if (!$('stage').hidden) {
    closePhoto();
    status('');
    return;
  }
  if (!ed.loaded) return;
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
}

export function initPhoto() {
  // ▶ walks round to the right of the view (south, east, north, west), ◀ to the left
  $('prev-side').onclick = () => showSide(side + 1);
  $('next-side').onclick = () => showSide(side - 1);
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
  $('shoot').onclick = shoot;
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
}
