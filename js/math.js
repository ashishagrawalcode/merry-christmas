/**
 * Math utilities: easing, colour helpers, seeded random numbers, custom 3D camera
 * (Y-rotation → X-tilt → perspective projection) and O(N) zero-allocation depth sorting.
 */

export const TAU = Math.PI * 2;

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const fract = (v) => v - Math.floor(v);

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export const easeOutCubic = (t) => 1 - (1 - t) * (1 - t) * (1 - t);
export const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;

/** Small, fast, seedable PRNG so the tree is identical on every load. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------ colour -------------------------------- */

export function hexToRgb(hex) {
  const value = hex.replace('#', '');
  const n = parseInt(value, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Builds a lookup table of CSS colour strings from gradient stops.
 * stops: [[position 0..1, "#hex"], ...]
 */
export function buildGradientLUT(stops, size) {
  const parsed = stops.map(([pos, hex]) => [pos, hexToRgb(hex)]);
  const lut = new Array(size);
  for (let i = 0; i < size; i++) {
    const p = i / (size - 1);
    let k = 0;
    while (k < parsed.length - 2 && p > parsed[k + 1][0]) k++;
    const [p0, c0] = parsed[k];
    const [p1, c1] = parsed[k + 1];
    const t = clamp((p - p0) / (p1 - p0), 0, 1);
    lut[i] = `rgb(${Math.round(lerp(c0[0], c1[0], t))},${Math.round(lerp(c0[1], c1[1], t))},${Math.round(lerp(c0[2], c1[2], t))})`;
  }
  return lut;
}

/* ------------------------------ camera -------------------------------- */

export function makeCamera() {
  return {
    cosY: 1, sinY: 0,
    cosX: 1, sinX: 0,
    focal: 1180,
    scale: 1,
    baseScale: 1,
    cx: 0, cy: 0,
    yMid: 0,
  };
}

/** Updates the per-frame rotation terms (cheap: two sin/cos pairs). */
export function updateCamera(cam, yaw, tilt) {
  cam.cosY = Math.cos(yaw);
  cam.sinY = Math.sin(yaw);
  cam.cosX = Math.cos(tilt);
  cam.sinX = Math.sin(tilt);
}

/**
 * Rotates a direction vector (no translation, no perspective) into view space.
 */
export function rotateVector(cam, x, y, z, out) {
  const x1 = x * cam.cosY + z * cam.sinY;
  const z1 = -x * cam.sinY + z * cam.cosY;
  out.x = x1;
  out.y = y * cam.cosX - z1 * cam.sinX;
  out.z = y * cam.sinX + z1 * cam.cosX;
}

/**
 * Projects a world-space point into CSS pixel coordinates.
 */
export function projectPoint(cam, x, y, z, out) {
  const x1 = x * cam.cosY + z * cam.sinY;
  const z1 = -x * cam.sinY + z * cam.cosY;
  const y2 = y * cam.cosX - z1 * cam.sinX;
  const z2 = y * cam.sinX + z1 * cam.cosX;
  const s = cam.focal / (cam.focal - z2);
  out.x = cam.cx + x1 * s * cam.scale;
  out.y = cam.cy - (y2 - cam.yMid) * s * cam.scale;
  out.s = s;
  out.z1 = z1;
  out.z2 = z2;
}

/* ------------------------ O(N) depth bucket sort ---------------------- */

const BUCKETS = 1024;
const bucketCounts = new Int32Array(BUCKETS);
const bucketOffsets = new Int32Array(BUCKETS);

/**
 * Sorts `count` indices into `outOrder` (farthest → nearest by `depths[i]`)
 * in O(N) time with zero allocations.
 */
export function sortDepthIndices(depths, count, outOrder) {
  if (count <= 0) return;

  let minD = depths[0];
  let maxD = depths[0];
  for (let i = 1; i < count; i++) {
    const d = depths[i];
    if (d < minD) minD = d;
    if (d > maxD) maxD = d;
  }

  const range = maxD - minD;
  if (range < 1e-5) {
    for (let i = 0; i < count; i++) outOrder[i] = i;
    return;
  }

  bucketCounts.fill(0);
  const scale = (BUCKETS - 1) / range;

  for (let i = 0; i < count; i++) {
    const b = ((depths[i] - minD) * scale) | 0;
    bucketCounts[b]++;
  }

  let acc = 0;
  for (let b = 0; b < BUCKETS; b++) {
    bucketOffsets[b] = acc;
    acc += bucketCounts[b];
  }

  for (let i = 0; i < count; i++) {
    const b = ((depths[i] - minD) * scale) | 0;
    outOrder[bucketOffsets[b]++] = i;
  }
}
