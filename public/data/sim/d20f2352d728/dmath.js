// Deterministic maths: the same bits on every JavaScript engine.
//
// IEEE 754 guarantees that + - * / and sqrt are correctly rounded, so they give identical results everywhere. Math.sin,
// cos, atan2, exp and the rest do not: each engine (and each version of V8) brings its own implementation, and they differ
// in the last bit. The difference is invisible until, thousands of ticks in, it tips a soldier's decision the other way,
// and the war diverges. That broke exact replay between Node (where wars are recorded headlessly) and browsers (where
// they are replayed), and would break it between Chrome, Firefox and Safari.
//
// So the simulation uses these instead: range reduction and polynomials built only from correctly rounded operations.
// Accuracy is about 1e-15 relative, far finer than anything the sim can notice.
const PI = 3.141592653589793, HALF_PI = 1.5707963267948966, QUARTER_PI = 0.7853981633974483, TWO_PI = 6.283185307179586;
// Cody–Waite split of pi/2, so reducing large angles keeps its precision.
const P1 = 1.5707963267341256, P2 = 6.077100506506192e-11, P3 = 2.0222662487959506e-21;
const sinPoly = (x) => { const z = x * x; return x + x * z * (-1 / 6 + z * (1 / 120 + z * (-1 / 5040 + z * (1 / 362880 + z * (-1 / 39916800 + z * (1 / 6227020800 + z * (-1 / 1307674368000 + z * (1 / 355687428096000)))))))); };
const cosPoly = (x) => { const z = x * x; return 1 + z * (-1 / 2 + z * (1 / 24 + z * (-1 / 720 + z * (1 / 40320 + z * (-1 / 3628800 + z * (1 / 479001600 + z * (-1 / 87178291200 + z * (1 / 20922789888000)))))))); };
const reduce = (x) => { const k = Math.round(x / HALF_PI), r = ((x - k * P1) - k * P2) - k * P3; return [r, ((k % 4) + 4) % 4]; };
export function sin(x) { if (!Number.isFinite(x)) return NaN; const [r, q] = reduce(x); return q === 0 ? sinPoly(r) : q === 1 ? cosPoly(r) : q === 2 ? -sinPoly(r) : -cosPoly(r); }
export function cos(x) { if (!Number.isFinite(x)) return NaN; const [r, q] = reduce(x); return q === 0 ? cosPoly(r) : q === 1 ? -sinPoly(r) : q === 2 ? -cosPoly(r) : sinPoly(r); }
// atan: fold to [0, 1], halve the angle twice (atan x = 2 atan(x / (1 + sqrt(1 + x^2)))) to get under ~0.2, then a series.
export function atan(x) {
  if (Number.isNaN(x)) return NaN; if (x === Infinity) return HALF_PI; if (x === -Infinity) return -HALF_PI;
  const neg = x < 0; let a = neg ? -x : x, inv = false; if (a > 1) { a = 1 / a; inv = true; }
  a = a / (1 + Math.sqrt(1 + a * a)); a = a / (1 + Math.sqrt(1 + a * a));
  const z = a * a; let s = 0; for (let k = 21; k >= 1; k -= 2) s = 1 / k - z * s; // 1 - z/3 + z^2/5 - ... (Horner, alternating)
  let r = 4 * a * s; if (inv) r = HALF_PI - r; return neg ? -r : r;
}
export function atan2(y, x) {
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  if (x === 0 && y === 0) return Object.is(x, -0) ? (Object.is(y, -0) ? -PI : PI) : (Object.is(y, -0) ? -0 : 0);
  if (x === 0) return y > 0 ? HALF_PI : -HALF_PI;
  const r = atan(y / x); if (x > 0) return r; return y > 0 || Object.is(y, 0) ? r + PI : r - PI;
}
export function asin(x) { if (x > 1 || x < -1 || Number.isNaN(x)) return NaN; if (x === 1) return HALF_PI; if (x === -1) return -HALF_PI; return atan(x / Math.sqrt((1 - x) * (1 + x))); }
const LN2_HI = 0.6931471803691238, LN2_LO = 1.9082149292705877e-10, INV_LN2 = 1.4426950408889634;
const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
const pow2 = (k) => { if (k < -1022) return pow2(k + 1000) * pow2(-1000); if (k > 1023) return Infinity; f64[0] = 0; u32[1] = (k + 1023) << 20; return f64[0]; }; // exact 2^k from the bits
export function exp(x) {
  if (Number.isNaN(x)) return NaN; if (x > 709.78) return Infinity; if (x < -745.2) return 0;
  const k = Math.round(x * INV_LN2), r = (x - k * LN2_HI) - k * LN2_LO; // |r| <= ln2/2
  let s = 1, t = 1; for (let n = 1; n <= 18; n++) { t = t * r / n; s += t; }
  return k >= -1021 ? s * pow2(k) : s * pow2(k + 1000) * pow2(-1000);
}
export function log(x) {
  if (Number.isNaN(x) || x < 0) return NaN; if (x === 0) return -Infinity; if (x === Infinity) return Infinity;
  f64[0] = x; let e = ((u32[1] >>> 20) & 0x7ff) - 1023; if (e === -1023) { f64[0] = x * pow2(64); e = ((u32[1] >>> 20) & 0x7ff) - 1023 - 64; }
  u32[1] = (u32[1] & 0x800fffff) | 0x3ff00000; let m = f64[0]; if (m > Math.SQRT2) { m /= 2; e++; } // m in [sqrt(1/2), sqrt(2)]
  const s = (m - 1) / (m + 1), z = s * s; let t = 0; for (let k = 25; k >= 1; k -= 2) t = 1 / k + z * t; // atanh series
  return 2 * s * t + e * LN2_HI + e * LN2_LO;
}
export function log1p(x) { if (x < -1 || Number.isNaN(x)) return NaN; if (Math.abs(x) < 1e-4) { const z = x; return z - z * z / 2 + z * z * z / 3 - z * z * z * z / 4; } return log(1 + x); }
export function tanh(x) { if (Number.isNaN(x)) return NaN; if (x > 20) return 1; if (x < -20) return -1; if (Math.abs(x) < 1e-5) return x; const e2 = exp(2 * x); return (e2 - 1) / (e2 + 1); }
export function hypot(...a) { let s = 0; for (const v of a) { const n = +v; if (n === Infinity || n === -Infinity) return Infinity; s += n * n; } return Math.sqrt(s); }
// A Math stand-in for the simulation: the deterministic functions, and everything else from Math (round, floor, min, max,
// abs, sqrt, sign... are exact on every engine).
export const DM = Object.freeze(Object.assign(Object.create(null), { E: Math.E, PI, SQRT2: Math.SQRT2, LN2: Math.LN2, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil, trunc: Math.trunc, min: Math.min, max: Math.max, sign: Math.sign, sqrt: Math.sqrt, imul: Math.imul, fround: Math.fround, clz32: Math.clz32, sin, cos, atan, atan2, asin, exp, log, log1p, tanh, hypot, random: () => { throw new Error('Math.random is not allowed in the simulation'); } }));
export { TWO_PI, QUARTER_PI };
