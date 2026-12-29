/** Changes to the items, each of which can be undone. */
import { ed, items, undoStack, redoStack, clone, round, type Item, type Layer, type Op } from './state';
import { KINDS } from './kinds';
import { refresh } from './panel';
import { draw } from './draw';

function apply(op: Op, forward: boolean) {
  if (!forward && op.also) apply(op.also, false);
  const from = forward ? op.before : op.after, to = forward ? op.after : op.before;
  const list = items[op.layer];
  if (from && to) list[op.index] = clone(to);
  else if (to) list.splice(op.index, 0, clone(to));
  else list.splice(op.index, 1);
  ed.selected = to && op.layer !== 'road' ? { layer: op.layer, index: op.index } : null;
  if (forward && op.also) apply(op.also, true);
}
export function commit(layer: Layer, index: number, before: Item | null, after: Item | null, also?: Op) {
  const op: Op = { layer, index, before: before && clone(before), after: after && clone(after), also };
  apply(op, true);
  undoStack.push(op);
  redoStack.length = 0;
  refresh();
}
export function record(layer: Layer, index: number, before: Item) {
  // the item was already changed in place (dragging); remember where it started
  undoStack.push({ layer, index, before, after: clone(items[layer][index]) });
  redoStack.length = 0;
  refresh();
}
export function undo() {
  const op = undoStack.pop();
  if (!op) return;
  apply(op, false);
  redoStack.push(op);
  refresh();
}
export function redo() {
  const op = redoStack.pop();
  if (!op) return;
  apply(op, true);
  undoStack.push(op);
  refresh();
}
export function removeSelected() {
  const it = ed.selected;
  if (it && KINDS[it.layer].removable) commit(it.layer, it.index, items[it.layer][it.index], null);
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
/** Close the outline being drawn and keep it. */
export function finishDraft() {
  const mode = ed.mode;
  if ((mode === 'building' || mode === 'green' || mode === 'water' || mode === 'bare') && ed.draft.length >= 6) {
    const pts = wound(ed.draft.map(round));
    commit(mode, items[mode].length, null, mode === 'building' ? { h: ed.newHeight, pts } : { pts });
  }
  ed.draft = [];
  draw();
}
