/**
 * Blackbody CIE 1931 -> sRGB lookup table (NT = 512)
 * Ported directly from flight_to_star.html for exact relativistic color & luminance rendering.
 */

const C2 = 1.4388e7; // hc/k, nm·K

function gf(l: number, m: number, s1: number, s2: number): number {
  const t = (l - m) / (l < m ? s1 : s2);
  return Math.exp(-0.5 * t * t);
}

function xb(l: number): number {
  return 1.056 * gf(l, 599.8, 37.9, 31) + 0.362 * gf(l, 442, 16, 26.7) - 0.065 * gf(l, 501.1, 20.4, 26.2);
}

function yb(l: number): number {
  return 0.821 * gf(l, 568.8, 46.9, 40.5) + 0.286 * gf(l, 530.9, 16.3, 31.1);
}

function zb(l: number): number {
  return 1.217 * gf(l, 437, 11.8, 36) + 0.681 * gf(l, 459, 26, 13.8);
}

export const NT = 512;
export const LT0 = Math.log(300);
export const LT1 = Math.log(3e6);
export const DLT = (LT1 - LT0) / (NT - 1);

export const bbL = new Float64Array(NT);
export const bbR = new Float32Array(NT);
export const bbG = new Float32Array(NT);
export const bbB = new Float32Array(NT);
export const bbS: string[] = [];

for (let i = 0; i < NT; i++) {
  const T = Math.exp(LT0 + i * DLT);
  let X = 0;
  let Y = 0;
  let Z = 0;
  for (let l = 380; l <= 780; l += 5) {
    const B = Math.pow(l, -5) / (Math.exp(C2 / (l * T)) - 1);
    X += B * xb(l);
    Y += B * yb(l);
    Z += B * zb(l);
  }
  bbL[i] = Math.log(Y);
  let r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z;
  let g = -0.9689 * X + 1.8758 * Y + 0.0415 * Z;
  let b = 0.0557 * X - 0.204 * Y + 1.057 * Z;
  r = Math.max(0, r);
  g = Math.max(0, g);
  b = Math.max(0, b);
  const m = Math.max(r, g, b) || 1;
  r /= m;
  g /= m;
  b /= m;
  const gm = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
  bbR[i] = Math.round(255 * gm(r));
  bbG[i] = Math.round(255 * gm(g));
  bbB[i] = Math.round(255 * gm(b));
  bbS.push(`rgb(${bbR[i]},${bbG[i]},${bbB[i]})`);
}

/**
 * Visible band log-luminance at table coordinate u = (ln(T) - LT0) / DLT
 */
export function lumAt(u: number): number {
  if (u <= 0) return bbL[0] + u * DLT * 87; // Wien tail
  if (u >= NT - 1) return bbL[NT - 1] + (u - NT + 1) * DLT; // Rayleigh-Jeans tail: Y ∝ T
  const i = u | 0;
  return bbL[i] + (bbL[i + 1] - bbL[i]) * (u - i);
}

export function colAt(u: number): string {
  return bbS[u <= 0.5 ? 0 : u >= NT - 1 ? NT - 1 : (u + 0.5) | 0];
}

export function tempToColor(T: number): string {
  const u = (Math.log(Math.max(300, T)) - LT0) / DLT;
  return colAt(u);
}

/**
 * 4th-root Reinhard tone mapping (wide dynamic range)
 */
export function tm(x: number): number {
  return Math.sqrt(Math.sqrt(x / (1 + x)));
}

export function f3(x: number): string {
  if (!Number.isFinite(x)) return '0';
  return x >= 1e4 || (x > 0 && x < 0.01) ? x.toExponential(1) : String(+x.toPrecision(3));
}
