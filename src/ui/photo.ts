/**
 * A photo of the view, saved as a PNG with where and when it was taken written in its lower left corner. Only the
 * town is in it, not the minimap or the other things laid over the screen.
 */
export interface Shot {
  address: string;
  lat: number;
  lon: number;
  bearing: number; // where the camera looks, in degrees clockwise from north
  clock: string; // the hour in the game
  weather: string;
}

const COMPASS = ['北', '北北東', '北東', '東北東', '東', '東南東', '南東', '南南東', '南', '南南西', '南西', '西南西', '西', '西北西', '北西', '北北西'];
const two = (n: number) => String(n).padStart(2, '0');

/** Call in the same task as the frame was drawn, while the canvas can still be read. */
export function savePhoto(view: HTMLCanvasElement, shot: Shot) {
  const out = document.createElement('canvas');
  out.width = view.width;
  out.height = view.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(view, 0, 0);

  const d = new Date();
  const date = `${d.getFullYear()}/${two(d.getMonth() + 1)}/${two(d.getDate())}`, time = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  const bearing = ((Math.round(shot.bearing) % 360) + 360) % 360;
  const lines = [
    `撮影日時: ${date} ${time}`,
    `住所: ${shot.address}`,
    `緯度経度: ${shot.lat.toFixed(5)}, ${shot.lon.toFixed(5)}`,
    `方角: ${COMPASS[Math.round(bearing / 22.5) % 16]}（${bearing}°）`,
    `ゲーム内の時刻: ${shot.clock}　天気: ${shot.weather}`,
  ];
  const size = Math.max(12, Math.round(out.height / 45)), pad = Math.round(size * 0.7), row = Math.round(size * 1.45);
  ctx.font = `${size}px "Segoe UI", "Yu Gothic UI", Meiryo, sans-serif`;
  const width = Math.max(...lines.map((t) => ctx.measureText(t).width)) + pad * 2, height = lines.length * row + pad * 2;
  const top = out.height - height - pad;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.fillRect(pad, top, width, height);
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  lines.forEach((t, i) => ctx.fillText(t, pad * 2, top + pad + row * (i + 0.5)));

  out.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `citymap_${date.replace(/\//g, '')}_${time.replace(/:/g, '')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }, 'image/png');
}
