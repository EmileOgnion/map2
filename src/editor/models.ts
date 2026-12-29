/** Models made outside: the dialog to choose one to place, and importing a GLB through the dev server. */
import { $, ed, shapes } from './state';
import { modelViewer } from './modelViewer';
import { setMode, status } from './panel';
import { draw } from './draw';

const dialog = () => $<HTMLDialogElement>('models');
let chooser: ReturnType<typeof modelViewer>;

export const modelsOpen = () => dialog().open;

function setPlacing(file: string) {
  ed.placing = file;
  $('model-name').textContent = file ? `置くモデル: ${file}` : '';
}
export function openModels() {
  if (!shapes.size) return status('先に「モデルを取り込む」で GLB ファイルを選んでください。');
  if (ed.placing) void chooser.choose(ed.placing);
  dialog().showModal();
}
function confirmModel() {
  if (!chooser.value) return;
  setPlacing(chooser.value);
  dialog().close();
  setMode('model');
}
export async function listModels(choose?: string) {
  const list: { file: string; w: number; d: number }[] = await (await fetch('/__models/list', { cache: 'no-store' })).json();
  shapes.clear();
  for (const m of list) shapes.set(m.file, [m.w, m.d]);
  void chooser.show(list.map((m) => m.file), choose); // the pictures fill in as they are drawn
  draw();
}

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

export function initModels() {
  chooser = modelViewer($('model-view'), $('model-list'), () => confirmModel());
  $('model-ok').onclick = confirmModel;
  $('model-cancel').onclick = () => dialog().close();
  // the name under the pictures follows the one highlighted
  $('model-list').addEventListener('click', () => ($('model-title').textContent = chooser.value));
  dialog().addEventListener('toggle', () => ($('model-title').textContent = chooser.value));
  const fileInput = $<HTMLInputElement>('model-input');
  $('import').onclick = () => fileInput.click();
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
}
