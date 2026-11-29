export interface Settings { camera: 'chase' | 'cockpit'; volume: number; sfxVolume: number; ambientVolume: number; quality: 'high' | 'low'; season: 'Spring' | 'Summer' | 'Autumn' | 'Winter'; navAssist: boolean; }
const KEY = 'radiation-race:v1';
interface Data { settings: Settings; best: Record<string, { race?: number; lap?: number }>; }
const defaults: Data = { settings: { camera: 'chase', volume: 0.7, sfxVolume: 0.8, ambientVolume: 0.5, season: 'Summer', navAssist: matchMedia('(pointer:coarse)').matches, quality: matchMedia('(pointer:coarse)').matches ? 'low' : 'high' }, best: {} };
function load(): Data { try { const d = JSON.parse(localStorage.getItem(KEY) || ''); return { settings: { ...defaults.settings, ...d.settings }, best: d.best || {} }; } catch { return structuredClone(defaults); } }
export const store = {
  data: load(),
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* private mode */ } },
  /** Returns which records were beaten. */
  submit(ship: string, race: number, lap: number) {
    const b = (this.data.best[ship] ||= {}); const res = { race: false, lap: false };
    if (!b.race || race < b.race) { b.race = race; res.race = true; }
    if (!b.lap || lap < b.lap) { b.lap = lap; res.lap = true; }
    this.save(); return res;
  },
};
export const fmt = (t?: number) => { if (t == null || !isFinite(t)) return '--:--.--'; const m = Math.floor(t / 60); const s = t - m * 60; return `${m}:${s.toFixed(2).padStart(5, '0')}`; };
