/**
 * The model chooser of the map editor (a dialog): a picture of each model, and a turning view of the chosen one. The editor is
 * a tool of the dev server only, so it can simply draw with three.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const WIDTH = 340, HEIGHT = 300;

export function modelViewer(view: HTMLElement, list: HTMLElement, confirm: () => void) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(WIDTH, HEIGHT);
  view.append(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, WIDTH / HEIGHT, 0.01, 100);
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(1, 2, 1.5);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x555566, 2), sun);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const loaded = new Map<string, Promise<THREE.Group>>(), pictures = new Map<string, string>();
  let current: THREE.Object3D | null = null, value = '', turn = 0.6, held: number | null = null;

  /** The model, centred and brought to a size of 1, so that one camera fits them all. */
  const load = (file: string) => {
    let model = loaded.get(file);
    if (!model) {
      model = loader.loadAsync('/models/' + encodeURIComponent(file)).then((gltf) => {
        const box = new THREE.Box3().setFromObject(gltf.scene), size = box.getSize(new THREE.Vector3());
        const s = 1 / (Math.max(size.x, size.y, size.z) || 1);
        gltf.scene.position.sub(box.getCenter(new THREE.Vector3())).multiplyScalar(s);
        gltf.scene.scale.multiplyScalar(s);
        const group = new THREE.Group();
        group.add(gltf.scene);
        return group;
      });
      loaded.set(file, model);
    }
    return model;
  };
  const render = (model: THREE.Object3D, angle: number) => {
    scene.add(model);
    model.rotation.y = angle;
    camera.position.set(0, 0.55, 2);
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
    scene.remove(model);
  };

  let last = 0;
  renderer.setAnimationLoop((t) => {
    if (held === null) turn += Math.min(0.1, (t - last) / 1000) * 0.6;
    last = t;
    if (current && view.offsetParent) render(current, turn); // only while the dialog is up
  });
  renderer.domElement.addEventListener('pointerdown', (e) => {
    held = e.clientX;
    renderer.domElement.setPointerCapture(e.pointerId);
  });
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (held === null) return;
    turn += (e.clientX - held) * 0.02;
    held = e.clientX;
  });
  renderer.domElement.addEventListener('pointerup', () => (held = null));

  async function choose(file: string) {
    value = file;
    for (const b of list.querySelectorAll('button')) b.classList.toggle('on', b.title === file);
    const model = await load(file).catch(() => null);
    if (value === file) current = model;
    view.hidden = !model;
  }

  return {
    /** The one highlighted. */
    get value() {
      return value;
    },
    choose,
    /** Shows these files; `pick` is chosen if given, else the one that was. */
    async show(files: string[], pick?: string) {
      const buttons = files.map((file) => {
        const b = document.createElement('button'), img = document.createElement('img');
        b.title = file;
        img.alt = file;
        img.src = pictures.get(file) ?? '';
        b.append(img);
        b.onclick = () => void choose(file);
        b.ondblclick = () => {
          void choose(file);
          confirm();
        };
        return b;
      });
      list.replaceChildren(...buttons);
      const first = pick ?? (files.includes(value) ? value : files[0]);
      if (first) void choose(first);
      else view.hidden = true;
      // one at a time: a picture of each
      for (const [i, file] of files.entries()) {
        if (pictures.has(file)) continue;
        const model = await load(file).catch(() => null);
        if (!model) continue;
        render(model, 0.6);
        pictures.set(file, renderer.domElement.toDataURL());
        buttons[i].querySelector('img')!.src = pictures.get(file)!;
      }
    },
  };
}
