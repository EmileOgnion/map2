/** WebAudio: procedural engine, rain and SFX. */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engineOsc!: OscillatorNode;
  private engineOsc2!: OscillatorNode;
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private rainGain!: GainNode;
  private noiseBuf!: AudioBuffer;
  muted = false;

  blip(freq: number, duration = .2, type: OscillatorType = 'sine') {
    if (!this.ctx || this.muted) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(.12, this.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(.001, this.ctx.currentTime + duration);
    o.connect(g).connect(this.master); o.start(); o.stop(this.ctx.currentTime + duration);
  }

  shot(distance = 0) {
    if (!this.ctx || this.muted) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(170, this.ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(45, this.ctx.currentTime + .11);
    g.gain.setValueAtTime(Math.max(.025, .18 - distance * .0007), this.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(.001, this.ctx.currentTime + .12);
    o.connect(g).connect(this.master); o.start(); o.stop(this.ctx.currentTime + .13);
  }

  /** Must be called from a user gesture. Safe to call repeatedly. */
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const ctx = (this.ctx = new AudioContext());
      this.master = ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(ctx.destination);

      this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

      this.engineFilter = ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 400;
      this.engineGain = ctx.createGain();
      this.engineGain.gain.value = 0;
      this.engineOsc = ctx.createOscillator();
      this.engineOsc.type = 'sawtooth';
      this.engineOsc2 = ctx.createOscillator();
      this.engineOsc2.type = 'square';
      this.engineOsc.connect(this.engineFilter);
      this.engineOsc2.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain).connect(this.master);
      this.engineOsc.start();
      this.engineOsc2.start();

      const rain = ctx.createBufferSource();
      rain.buffer = this.noiseBuf;
      rain.loop = true;
      const rf = ctx.createBiquadFilter();
      rf.type = 'highpass';
      rf.frequency.value = 1800;
      this.rainGain = ctx.createGain();
      this.rainGain.gain.value = 0;
      rain.connect(rf).connect(this.rainGain).connect(this.master);
      rain.start();

    } catch {
      this.ctx = null; // audio unavailable: the game stays silent but playable
    }
  }

  setPaused(paused: boolean) {
    if (!this.ctx) return;
    if (paused) this.ctx.suspend().catch(() => {});
    else this.ctx.resume().catch(() => {});
  }

  /** Per-frame continuous sounds. */
  update(inCar: boolean, speed: number, throttle: number, rain: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const f = 48 + Math.abs(speed) * 3.2 + Math.abs(throttle) * 14;
    this.engineOsc.frequency.setTargetAtTime(f, t, 0.06);
    this.engineOsc2.frequency.setTargetAtTime(f * 0.5, t, 0.06);
    this.engineFilter.frequency.setTargetAtTime(300 + Math.abs(speed) * 22, t, 0.1);
    this.engineGain.gain.setTargetAtTime(inCar ? (0.1 + Math.abs(throttle) * 0.05) : 0, t, 0.1);

    this.rainGain.gain.setTargetAtTime(rain * 0.11, t, 0.5);

  }

  // A minor / F / C / G synth loop, scheduled slightly ahead of the audio clock.

  private tone(freq: number, at: number, dur: number, type: OscillatorType, vol: number, dest?: AudioNode, endFreq?: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, at);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, at + dur);
    g.gain.setValueAtTime(vol, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + dur);
    o.connect(g).connect(dest ?? this.master);
    o.start(at);
    o.stop(at + dur + 0.02);
  }
  private noise(at: number, dur: number, vol: number, freq: number, type: BiquadFilterType, dest?: AudioNode) {
    const ctx = this.ctx;
    if (!ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + dur);
    src.connect(f).connect(g).connect(dest ?? this.master);
    src.start(at, Math.random());
    src.stop(at + dur + 0.02);
  }
  private get now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  step() {
    this.noise(this.now, 0.05, 0.05, 900, 'lowpass');
  }
  jump() {
    this.tone(180, this.now, 0.12, 'sine', 0.06, undefined, 320);
  }
  crash(impact: number, dist = 0) {
    const v = Math.min(0.5, impact * 0.03) * Math.max(0, 1 - dist / 90);
    if (v < 0.01) return;
    this.noise(this.now, 0.3, v, 700 + impact * 30, 'lowpass');
    this.tone(90, this.now, 0.2, 'sine', v, undefined, 40);
  }
  door() {
    this.noise(this.now, 0.08, 0.14, 300, 'lowpass');
  }
}
