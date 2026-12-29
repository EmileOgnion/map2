import { Input } from './Input';
import { clamp } from '../config';
import type { TouchMode } from '../ui/Touch';

const DEAD = 0.15; // stick travel ignored around the centre
const LOOK_X = 1150; // right stick at full tilt, in mouse pixels per second
const LOOK_Y = 700;
// car steering from the stick: up to STEER_KNEE of tilt the rudder rises only to STEER_AT_KNEE, then curves up to
// STEER_MAX at full tilt
const STEER_KNEE = 0.5; // as the stick reports it, 0..1
const STEER_AT_KNEE = 0.03;
const STEER_MAX = 1; // at full tilt when slow, as a share of full lock
const STEER_MAX_FAST = 0.65; // and at speed
const SLOW = 20, FAST = 50; // km/h: all of STEER_MAX up to SLOW, down to STEER_MAX_FAST at FAST

// button numbers of the browser's "standard" layout (Xbox naming)
const A = 0, B = 1, X = 2, Y = 3, LB = 4, RB = 5, LT = 6, RT = 7, BACK = 8, START = 9, R3 = 11, UP = 12;

/** Which key each button stands in for while playing. */
const KEYS: [number, string][] = [
  [A, 'Space'], // jump / handbrake / climb
  [B, 'ShiftLeft'], // run / descend
  [LB, 'KeyE'], // get in and out
  [Y, 'KeyR'], // shift up
  [X, 'KeyF'], // shift down
  [START, 'Escape'], // pause
  [BACK, 'KeyM'], // the whole map
  [R3, 'KeyC'], // first or third person
  [UP, 'KeyV'], // save a photo (d-pad up)
];

/**
 * Game controller support. Like the touch controls it only feeds Input, so the rest of the game does not know about it.
 * Browsers list a controller only after one of its buttons has been pressed on the page.
 */
export class GamepadControls {
  private was: boolean[] = [];
  private held = new Set<string>();
  /** Open the game with ?pad to see what the controller reports, for tuning. */
  private readout = new URLSearchParams(location.search).has('pad') ? document.body.appendChild(document.createElement('pre')) : null;

  constructor(private input: Input) {}

  private show(pad: Gamepad | null | undefined) {
    const el = this.readout!;
    el.style.cssText = 'position:fixed;top:40px;left:50%;transform:translateX(-50%);z-index:99;margin:0;padding:8px 12px;background:#000c;color:#fff;font:16px monospace;pointer-events:none';
    if (!pad) return void (el.textContent = 'no controller (press a button)');
    const lx = pad.axes[0] ?? 0;
    el.textContent = `${pad.id}\nmapping: ${pad.mapping || '(none)'}\nleft stick X: ${lx.toFixed(2)}\nsteering:     ${(this.input.padX * 100).toFixed(0)}%\nkeyboard A/D: ${this.input.isDown('KeyA') ? 'A ' : ''}${this.input.isDown('KeyD') ? 'D' : ''}\npressed: ${pad.buttons.flatMap((b, i) => (b.pressed ? [i] : [])).join(' ')}`;
  }

  /** Call at the start of every frame. Returns true when A or Start was just pressed outside play (title and pause screens). */
  update(dt: number, mode: TouchMode, playing: boolean, kmh = 0): boolean {
    const pads = Array.from(navigator.getGamepads?.() ?? []);
    const pad = pads.find((p) => p?.connected && p.mapping === 'standard') ?? pads.find((p) => p?.connected);
    const down = pad ? pad.buttons.map((b) => b.pressed) : [];
    if (this.readout) this.show(pad);
    const hit = (i: number) => !!down[i] && !this.was[i];
    const confirm = !playing && (hit(A) || hit(START));

    // only changes are passed on, so an idle controller never releases a key held on the keyboard
    const want = new Set<string>();
    for (const [button, code] of KEYS) if (playing && down[button] && (!this.was[button] || this.held.has(code))) want.add(code);
    for (const code of want) if (!this.held.has(code)) this.input.setKey(code, true);
    for (const code of this.held) if (!want.has(code)) this.input.setKey(code, false);
    this.held = want;
    this.was = down;

    this.input.padX = this.input.padY = this.input.padBrake = 0;
    if (!pad || !playing) return confirm;

    const stick = (x: number, y: number): [number, number] => {
      const d = Math.hypot(x, y);
      if (d < DEAD) return [0, 0];
      const k = Math.min(1, (d - DEAD) / (1 - DEAD)) / d;
      return [x * k, y * k];
    };
    const [lx, ly] = stick(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
    const [rx, ry] = stick(pad.axes[2] ?? 0, pad.axes[3] ?? 0);
    const gas = pad.buttons[RT]?.value ?? 0, back = pad.buttons[RB]?.value ?? 0, brake = pad.buttons[LT]?.value ?? 0;

    if (mode === 'car') {
      // lx starts counting at the dead zone, so the knee has to be measured the same way
      const tilt = Math.abs(lx), knee = (STEER_KNEE - DEAD) / (1 - DEAD);
      const fast = clamp((kmh - SLOW) / (FAST - SLOW), 0, 1), max = STEER_MAX + (STEER_MAX_FAST - STEER_MAX) * fast;
      const amount = tilt <= knee ? (STEER_AT_KNEE * tilt) / knee : STEER_AT_KNEE + (max - STEER_AT_KNEE) * ((tilt - knee) / (1 - knee)) ** 2;
      this.input.padX = Math.sign(lx) * amount;
    } else this.input.padX = lx;
    // in a car the stick only steers (RT drives, RB reverses, LT brakes), so steering with the stick never touches the throttle
    this.input.padY = mode === 'car' ? gas - back : mode === 'air' ? clamp(gas - brake - ly, -1, 1) : -ly;
    if (mode === 'car') this.input.padBrake = brake;
    if (rx || ry) this.input.look(rx * LOOK_X * dt, ry * LOOK_Y * dt);
    return confirm;
  }
}
