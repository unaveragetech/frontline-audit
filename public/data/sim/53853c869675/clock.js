import { DM } from './dmath.js'; // deterministic on every JavaScript engine (see dmath.js)
// The calendar of a war. Simulated time maps onto days (DAY seconds long, starting just before dawn), the sun and the
// moon cross the sky, and the moon waxes and wanes over a 29.5-day cycle, so a war of several days has several moons.
// Both the simulation (how far can anyone see?) and the viewer (what does the sky look like?) read this one function.
export const DAY = 1200, START_HOUR = 5.2, SYNODIC = 29.53;
export const PHASE_NAMES = ['new moon', 'waxing crescent', 'first quarter', 'waxing gibbous', 'full moon', 'waning gibbous', 'last quarter', 'waning crescent'];
const hashUnit = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
export const clockAt = (t, seed = 'war', cycle = true) => {
  if (!cycle) return { day: 0, hour: 12, light: 1, sunEl: 1, sunAz: 0.25, moonEl: -1, moonAz: 0, phase: 0.5, illum: 1, phaseName: PHASE_NAMES[4], night: 0, label: 'Day 1 12:00' };
  const dayF = t / DAY + START_HOUR / 24, day = Math.floor(dayF), hour = (dayF - day) * 24, frac = dayF - day;
  // The sun is up from 06:00 to 18:00; elevation is a sine of the time of day.
  const sunAng = (frac - 0.25) * Math.PI * 2, sunEl = DM.sin(sunAng);
  const phase = ((hashUnit(`${seed}:moon`) + dayF / SYNODIC) % 1 + 1) % 1, illum = (1 - DM.cos(phase * Math.PI * 2)) / 2;
  // The moon trails the sun by its phase: opposite the sun at full, with the sun at new.
  const moonAng = sunAng - phase * Math.PI * 2 + Math.PI * 2 * 0.0, moonEl = DM.sin(moonAng + Math.PI * 0 - 0);
  const daylight = Math.min(1, Math.max(0, (sunEl + 0.12) / 0.32)), moonlight = Math.max(0, moonEl) * illum;
  const light = Math.max(daylight, 0.1 + 0.3 * moonlight);
  return { day, hour, frac, light, daylight, moonlight, sunEl, sunAng, moonAng, moonEl, phase, illum, phaseName: PHASE_NAMES[Math.round(phase * 8) % 8], night: 1 - daylight, label: `Day ${day + 1} ${String(Math.floor(hour)).padStart(2, '0')}:${String(Math.floor((hour % 1) * 60)).padStart(2, '0')}` };
};

// Weather changes every half day. Cold maps get snow and overcast; the rest get sun, cloud, rain, fog and the odd storm.
export const WEATHER_KINDS = ['clear', 'overcast', 'rain', 'fog', 'snow', 'storm'];
const wetOf = { clear: 0, overcast: 0, rain: 0.7, fog: 0, snow: 0, storm: 1 };
const pickWeather = (seed, i, cold) => { const r = hashUnit(`${seed}:wx${i}`); return cold ? (r < 0.4 ? 'snow' : r < 0.65 ? 'overcast' : r < 0.8 ? 'fog' : 'clear') : r < 0.32 ? 'clear' : r < 0.52 ? 'overcast' : r < 0.74 ? 'rain' : r < 0.87 ? 'fog' : 'storm'; };
export const weatherAt = (t, seed = 'war', cold = false) => {
  const seg = t / (DAY * 0.5), i = Math.floor(seg), f = seg - i, a = pickWeather(seed, i, cold), b = pickWeather(seed, i + 1, cold), k = Math.min(1, Math.max(0, (f - 0.75) / 0.25));
  return { kind: a, next: b, blend: k, wet: wetOf[a] + (wetOf[b] - wetOf[a]) * k };
};
