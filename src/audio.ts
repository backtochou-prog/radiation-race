/**
 * Web Audio synthesis only — no asset files.
 * Buses: master → { engine/sfx bus, ambient bus }. Per-ship engine voices, boost/scrape noise,
 * one-shots for impacts, checkpoints, abilities; per-sector ambient drone.
 */
type Voice = { gain: GainNode; oscs: OscillatorNode[]; filter: BiquadFilterNode; ratios: number[]; base: number; lfo?: OscillatorNode };

export class Sfx {
  ctx: AudioContext | null = null;
  master!: GainNode; sfxBus!: GainNode; ambBus!: GainNode;
  voices: Record<string, Voice> = {};
  noise!: AudioBuffer; boostGain!: GainNode; boostFilter!: BiquadFilterNode; scrapeGain!: GainNode; shieldGain!: GainNode;
  amb: { oscs: OscillatorNode[]; filter: BiquadFilterNode; noiseGain: GainNode } | null = null;
  vol = { master: 0.7, sfx: 0.8, ambient: 0.5 };

  start() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { return; }
    const c = this.ctx;
    this.master = c.createGain(); this.master.connect(c.destination);
    const comp = c.createDynamicsCompressor(); comp.connect(this.master);
    this.sfxBus = c.createGain(); this.sfxBus.connect(comp); this.ambBus = c.createGain(); this.ambBus.connect(comp);
    this.applyVolume();
    const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this.noise = buf;
    // Ark: deep detuned saws + sub sine. Nomade: bright square/saw whine with vibrato.
    this.voices.ark = this.voice(['sawtooth', 'sawtooth', 'sine', 'sawtooth'], [1, 1.007, 0.5, 2.01], 38, 'lowpass', 2);
    this.voices.nomade = this.voice(['square', 'sawtooth', 'triangle'], [1, 1.5, 3.01], 82, 'bandpass', 4);
    const lfo = c.createOscillator(); lfo.frequency.value = 7; const lg = c.createGain(); lg.gain.value = 3; lfo.connect(lg); this.voices.nomade.oscs.forEach((o) => lg.connect(o.frequency)); lfo.start();
    // boost roar & wall scrape (filtered noise loops)
    [this.boostGain, this.boostFilter] = this.noiseLoop('bandpass', 700, 1.2);
    [this.scrapeGain] = this.noiseLoop('highpass', 2500, 0.7);
    // shield hum
    const sh = c.createOscillator(); sh.type = 'sine'; sh.frequency.value = 110; const sh2 = c.createOscillator(); sh2.type = 'triangle'; sh2.frequency.value = 220.7;
    this.shieldGain = c.createGain(); this.shieldGain.gain.value = 0; sh.connect(this.shieldGain); sh2.connect(this.shieldGain); this.shieldGain.connect(this.sfxBus); sh.start(); sh2.start();
    this.startAmbient();
  }
  private voice(types: OscillatorType[], ratios: number[], base: number, ft: BiquadFilterType, q: number): Voice {
    const c = this.ctx!; const gain = c.createGain(); gain.gain.value = 0; const filter = c.createBiquadFilter(); filter.type = ft; filter.Q.value = q; filter.frequency.value = 400;
    filter.connect(gain); gain.connect(this.sfxBus);
    const oscs = types.map((t, i) => { const o = c.createOscillator(); o.type = t; o.frequency.value = base * ratios[i]; const g = c.createGain(); g.gain.value = 1 / types.length; o.connect(g); g.connect(filter); o.start(); return o; });
    return { gain, oscs, filter, ratios, base };
  }
  private noiseLoop(type: BiquadFilterType, f: number, q: number): [GainNode, BiquadFilterNode] {
    const c = this.ctx!; const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const filt = c.createBiquadFilter(); filt.type = type; filt.frequency.value = f; filt.Q.value = q; const g = c.createGain(); g.gain.value = 0;
    src.connect(filt); filt.connect(g); g.connect(this.sfxBus); src.start(); return [g, filt];
  }
  private startAmbient() {
    const c = this.ctx!; const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 500; filter.connect(this.ambBus);
    const oscs = [55, 82.4, 110.3, 164.8].map((f, i) => { const o = c.createOscillator(); o.type = i % 2 ? 'triangle' : 'sine'; o.frequency.value = f; const g = c.createGain(); g.gain.value = 0.12; o.connect(g); g.connect(filter); o.start(); return o; });
    const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true; const nf = c.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 300; nf.Q.value = 0.5;
    const noiseGain = c.createGain(); noiseGain.gain.value = 0.05; src.connect(nf); nf.connect(noiseGain); noiseGain.connect(filter); src.start();
    this.amb = { oscs, filter, noiseGain };
  }
  applyVolume() { if (!this.ctx) return; this.master.gain.value = this.vol.master; this.sfxBus.gain.value = this.vol.sfx; this.ambBus.gain.value = this.vol.ambient * 0.6; }
  setVolume(k: 'master' | 'sfx' | 'ambient', v: number) { this.vol[k] = v; this.applyVolume(); }

  /** Called every frame. */
  engine(ship: string, speed01: number, throttle: number, boost: number, on: boolean, scrape: boolean, shield: boolean, overdrive: boolean) {
    if (!this.ctx) return; const t = this.ctx.currentTime;
    for (const [id, v] of Object.entries(this.voices)) {
      const active = on && id === ship; const rev = speed01 * (id === 'ark' ? 1.6 : 2.2) + throttle * 0.15 + boost * 0.35 + (overdrive ? 0.6 : 0);
      v.oscs.forEach((o, i) => o.frequency.setTargetAtTime(v.base * v.ratios[i] * (1 + rev), t, id === 'ark' ? 0.25 : 0.08));
      v.filter.frequency.setTargetAtTime((id === 'ark' ? 220 : 500) + rev * (id === 'ark' ? 500 : 1300) + throttle * 300, t, 0.1);
      v.gain.gain.setTargetAtTime(active ? (id === 'ark' ? 0.32 : 0.2) * (0.55 + 0.45 * throttle) : 0, t, 0.12);
    }
    this.boostGain.gain.setTargetAtTime(on ? boost * 0.35 + (overdrive ? 0.3 : 0) : 0, t, 0.1);
    this.boostFilter.frequency.setTargetAtTime(500 + boost * 1200 + (overdrive ? 1500 : 0), t, 0.15);
    this.scrapeGain.gain.setTargetAtTime(on && scrape ? 0.25 : 0, t, 0.04);
    this.shieldGain.gain.setTargetAtTime(on && shield ? 0.12 : 0, t, 0.1);
  }
  /** Sector mood: 0 orbital (cold, wide), 1 industrial (low rumble), 2 biosphere (airy). */
  ambient(section: number, on: boolean) {
    if (!this.amb) return; const t = this.ctx!.currentTime;
    const sets = [[55, 82.4, 110.3, 164.8], [41.2, 43.6, 61.7, 87.3], [65.4, 98, 130.8, 196]];
    this.amb.oscs.forEach((o, i) => o.frequency.setTargetAtTime(sets[section][i], t, 1.5));
    this.amb.filter.frequency.setTargetAtTime([600, 300, 1400][section], t, 1);
    this.amb.noiseGain.gain.setTargetAtTime(on ? [0.04, 0.12, 0.06][section] : 0.02, t, 1);
  }
  tone(freq: number, dur = 0.12, type: OscillatorType = 'sine', vol = 0.25, slide = 0, delay = 0) {
    if (!this.ctx) return; const c = this.ctx; const t0 = c.currentTime + delay; const o = c.createOscillator(); const g = c.createGain(); o.type = type; o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur); o.connect(g); g.connect(this.sfxBus); o.start(t0); o.stop(t0 + dur + 0.05);
  }
  burst(dur: number, freq: number, vol: number, type: BiquadFilterType = 'lowpass') {
    if (!this.ctx) return; const c = this.ctx; const src = c.createBufferSource(); src.buffer = this.noise; const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; const g = c.createGain();
    g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur); src.connect(f); f.connect(g); g.connect(this.sfxBus); src.start(); src.stop(c.currentTime + dur + 0.05);
  }
  // named one-shots
  blip(freq: number, dur = 0.12, type: OscillatorType = 'sine', vol = 0.25) { this.tone(freq, dur, type, vol); }
  ui() { this.tone(660, 0.07, 'sine', 0.15); }
  countdown(go: boolean) { this.tone(go ? 880 : 440, go ? 0.5 : 0.22, 'square', 0.16); if (go) this.tone(1320, 0.5, 'sine', 0.1); }
  checkpoint() { this.tone(988, 0.15, 'sine', 0.2); this.tone(1319, 0.25, 'sine', 0.18, 0, 0.08); }
  lap(final: boolean) { [659, 831, 988].forEach((f, i) => this.tone(f * (final ? 1.12 : 1), 0.35, 'triangle', 0.18, 0, i * 0.09)); }
  gate() { this.tone(1500, 0.12, 'sine', 0.08, 1.4); }
  pad() { this.tone(400, 0.35, 'sawtooth', 0.12, 3); this.burst(0.4, 2000, 0.2, 'bandpass'); }
  boostStart(heavy: boolean) { this.burst(0.6, heavy ? 600 : 1500, 0.35, 'bandpass'); this.tone(heavy ? 90 : 220, 0.5, 'sawtooth', 0.12, 2.5); }
  hit(h: number, heavy: boolean) { this.burst(0.35 + h * 0.3, 900, 0.5 + h * 0.4); this.tone(heavy ? 55 : 90, 0.35, 'triangle', 0.6, 0.5); this.tone(2400, 0.08, 'square', 0.05 + h * 0.06); }
  wall() { this.burst(0.25, 1800, 0.35, 'bandpass'); this.tone(70, 0.2, 'triangle', 0.35); }
  smash() { this.burst(0.5, 400, 0.6); this.tone(160, 0.3, 'square', 0.15, 0.3); }
  shield() { this.tone(120, 0.8, 'sawtooth', 0.2, 4); this.tone(240, 0.9, 'sine', 0.18, 3, 0.1); }
  overdrive() { this.burst(0.9, 1200, 0.5, 'bandpass'); this.tone(150, 0.9, 'sawtooth', 0.22, 5); }
  result(win: boolean) { (win ? [523, 659, 784, 1047] : [392, 349, 311]).forEach((f, i) => this.tone(f, 0.6, 'triangle', 0.2, 0, i * 0.15)); }
}
