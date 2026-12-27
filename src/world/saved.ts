/** The maps that are here, and fetching another one through the dev server (see vite.config.ts). */
import type { Place } from './cells';

export const savedMaps = (): Promise<Place[]> =>
  fetch('maps/index.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : []))
    .catch(() => []);

export const waitingText = (seconds: number) => `ダウンロード中…少々お待ちください（${seconds}秒経過）`;

const LOCAL_ONLY = '地図のダウンロードは、このアプリをパソコンでローカルに起動したとき（npm run dev）だけできます。';

/** Downloads the square `id`; `waiting` is told how many seconds it has been taking, once a second. */
export async function downloadMap(id: string, waiting: (seconds: number) => void): Promise<Place> {
  // a built or published copy has no server that can fetch maps
  if (!import.meta.env.DEV) throw new Error(LOCAL_ONLY);
  const started = Date.now();
  const tick = () => waiting(Math.round((Date.now() - started) / 1000));
  tick();
  const timer = setInterval(tick, 1000);
  try {
    const r = await fetch('/__places/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
    if (r.status === 404) throw new Error(LOCAL_ONLY);
    if (!r.ok) throw new Error(await r.text());
    return (await r.json()) as Place;
  } finally {
    clearInterval(timer);
  }
}
