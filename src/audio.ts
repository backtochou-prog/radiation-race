/** Tiny synth: engine drone pitched by speed, boost roar, UI blips. No asset files needed. */
export class Sfx {
  ctx: AudioContext | null = null; master!: GainNode; eng!: OscillatorNode; eng2!: OscillatorNode; engGain!: GainNode; noiseGain!: GainNode; filt!: BiquadFilterNode;
  volume = 0.6;
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { return; }
    const c = this.ctx; this.master = c.createGain(); this.master.gain.value = this.volume; this.master.connect(c.destination);
    this.filt = c.createBiquadFilter(); this.filt.type = 'lowpass'; this.filt.frequency.value = 600; this.filt.connect(this.master);
    this.engGain = c.createGain(); this.engGain.gain.value = 0; this.engGain.connect(this.filt);
    this.eng = c.createOscillator(); this.eng.type = 'sawtooth'; this.eng.connect(this.engGain); this.eng.start();
    this.eng2 = c.createOscillator(); this.eng2.type = 'square'; this.eng2.connect(this.engGain); this.eng2.start();
    const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const n = c.createBufferSource(); n.buffer = buf; n.loop = true; this.noiseGain = c.createGain(); this.noiseGain.gain.value = 0;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; n.connect(bp); bp.connect(this.noiseGain); this.noiseGain.connect(this.master); n.start();
  }
  setVolume(v: number) { this.volume = v; if (this.ctx) this.master.gain.value = v; }
  engine(speed01: number, boost: boolean, heavy: boolean, on: boolean) {
    if (!this.ctx) return; const t = this.ctx.currentTime; const base = heavy ? 42 : 70;
    this.eng.frequency.setTargetAtTime(base + speed01 * base * 1.6, t, 0.08); this.eng2.frequency.setTargetAtTime((base + speed01 * base * 1.6) * 0.502, t, 0.08);
    this.engGain.gain.setTargetAtTime(on ? 0.08 + speed01 * 0.06 : 0, t, 0.1); this.filt.frequency.setTargetAtTime(300 + speed01 * 900 + (boost ? 800 : 0), t, 0.1);
    this.noiseGain.gain.setTargetAtTime(on ? (boost ? 0.12 : 0.02 + speed01 * 0.03) : 0, t, 0.1);
  }
  blip(freq: number, dur = 0.12, type: OscillatorType = 'sine', vol = 0.25) {
    if (!this.ctx) return; const c = this.ctx; const o = c.createOscillator(); const g = c.createGain(); o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur); o.connect(g); g.connect(this.master); o.start(); o.stop(c.currentTime + dur);
  }
  thud() { this.blip(70, 0.3, 'triangle', 0.5); this.blip(140, 0.15, 'square', 0.15); }
}
