/**
 * Tree geometry, unbroken contour-following word garlands, continuous
 * left-to-right ribbon data, fiery ember assets, and interactive state.
 */
import { TAU, clamp, smoothstep, mulberry32, hexToRgb } from './math.js';

const GOLDEN = 2.399963229728653;

const fract = (v) => v - Math.floor(v);
const hash2 = (a, b) => fract(Math.sin(a * 127.1 + b * 311.7) * 43758.5453);

export const easeOutBack = (p) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const q = p - 1;
  return 1 + c3 * q * q * q + c1 * q * q;
};

export const easeOutBounce = (p) => {
  const n = 7.5625;
  const d = 2.75;
  if (p < 1 / d) return n * p * p;
  if (p < 2 / d) { p -= 1.5 / d; return n * p * p + 0.75; }
  if (p < 2.5 / d) { p -= 2.25 / d; return n * p * p + 0.9375; }
  p -= 2.625 / d;
  return n * p * p + 0.984375;
};

/* ------------------------------ text -------------------------------- */

function splitGraphemes(text) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return Array.from(segmenter.segment(text), (s) => s.segment);
  }
  return Array.from(text);
}

export function formatGreetingText(name, surname) {
  const n = String(name ?? '').trim().replace(/\s+/g, ' ');
  const s = String(surname ?? '').trim().replace(/\s+/g, ' ');
  const full = [n, s].filter(Boolean).join(' ');
  return full ? `merry christmas by ${full.toLowerCase()}` : 'merry christmas!';
}

export function buildSymbolStream(text) {
  let glyphs = splitGraphemes(String(text ?? '')).map((g) => (/^\s+$/.test(g) ? ' ' : g));
  if (!glyphs.some((g) => g !== ' ')) glyphs = splitGraphemes('merry christmas!');
  if (glyphs[glyphs.length - 1] !== ' ') glyphs.push(' ');
  return glyphs;
}

/** Splits `"merry christmas by {name}"` cleanly into two balanced halves if present. */
function splitStreamHalves(stream) {
  const joined = stream.join('');
  const idx = joined.toLowerCase().indexOf(' by ');
  if (idx <= 0) return { splitOffset: Math.floor(stream.length / 2), partA: stream, partB: stream };
  const partA = splitGraphemes(joined.slice(0, idx + 1));
  const partB = splitGraphemes(joined.slice(idx + 1));
  return {
    splitOffset: partA.length,
    partA: partA.length ? partA : stream,
    partB: partB.length ? partB : stream,
  };
}

/* ----------------------------- geometry ------------------------------ */

export function characterCountFor(config, viewportWidth, viewportHeight) {
  const perf = config.performance;
  const areaFactor = clamp(Math.sqrt((viewportWidth * viewportHeight) / (1440 * 900)), 0.68, 1);
  const coarse = typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(pointer: coarse)').matches
    : false;
  const compact = Math.min(viewportWidth, viewportHeight) < 560 || coarse;
  const raw = config.tree.characterCount * areaFactor * (compact ? perf.compactFactor : 1);
  const minChars = compact ? 950 : perf.minCharacters;
  return Math.round(clamp(raw, minChars, perf.maxCharacters));
}

const foliageTaper = (u) => 0.78 + 0.22 * Math.sqrt(Math.max(0, 1 - u));

function buildTiers(t) {
  const H = t.height;
  const halfH = H / 2;
  const rng = mulberry32(99173);
  const n = Math.max(4, Math.round(t.tiers));
  const u0 = t.foliageStart;
  const uEnd = t.foliageEnd ?? 0.964;
  const uTop = uEnd - 0.12;
  const tiers = [];

  for (let k = 0; k < n; k++) {
    const v = n > 1 ? k / (n - 1) : 0;
    const tipU = u0 + (uTop - u0) * Math.pow(v, 0.87);
    const cone = Math.pow(Math.max(0.02, 1 - (tipU - u0) / (uEnd + 0.05 - u0)), 0.92);
    const R = Math.max(32, t.baseRadius * cone * (1 - t.tierDepth * 0.5 + t.tierDepth * rng()));
    const droop = t.branchDroop * (1.12 - 0.34 * v) * (0.92 + 0.16 * rng());
    const yTip = tipU * H - halfH;
    const tipOffset = R * (0.14 - 0.30 * droop + 0.10);
    const innerRatio = 0.20 + 0.12 * v;

    tiers.push({
      k,
      v,
      R,
      droop,
      spire: false,
      nb: clamp(Math.round((R / 15.0) * t.boughs), 5, 16),
      theta0: k * GOLDEN + rng() * 0.45,
      yTip,
      yJoint: yTip - tipOffset,
      yTop: 0,
      rIn: Math.max(t.trunkRadius * 1.35, R * innerRatio),
      taper: foliageTaper(tipU),
      densityStep: 0.86 + 0.14 * (1 - v),
      u: tipU,
    });
  }

  const last = tiers[tiers.length - 1];
  const ySpireTop = uEnd * H - halfH;
  tiers.push({
    k: n,
    v: 1,
    R: Math.max(24, last.R * 0.72),
    droop: 0.36,
    spire: true,
    nb: 1,
    theta0: 0,
    yTip: last.yTip,
    yJoint: last.yTip + 3,
    yTop: ySpireTop,
    rIn: 1.2,
    taper: foliageTaper(uEnd - 0.03),
    densityStep: 0.94,
    u: uEnd - 0.02,
  });

  return tiers;
}

function edgeAt(T, th, out) {
  if (T.spire) {
    out.R = T.R;
    out.sc = 1;
    out.dSc = 0;
    return out;
  }
  const ph = ((th - T.theta0) * T.nb) / 2;
  const s = Math.abs(Math.sin(ph));
  const sc = 1 - Math.pow(s, 0.85);
  const amp = 0.88 + 0.24 * hash2(Math.round(ph / Math.PI), T.k);
  out.sc = sc;
  out.dSc = -Math.sign(Math.sin(ph)) * Math.cos(ph) * T.nb * 0.35;
  out.R = T.R * (0.76 + 0.24 * sc * amp);
  return out;
}

function surfaceY(T, E, rel) {
  if (T.spire) {
    return T.yJoint + (T.yTop - T.yJoint) * Math.pow(1 - rel, 1.28) - 2.5 * rel * rel;
  }
  const L = E.R;
  const arch = L * 0.045 * E.sc * (1 - rel * 0.55);
  const tipCurl = L * 0.095 * Math.pow(rel, 5);
  return T.yJoint + L * (0.14 * rel - 0.30 * T.droop * rel * rel) + tipCurl + arch - L * 0.065 * (1 - E.sc) * rel;
}

function surfaceSlope(T, E, rel) {
  if (T.spire) {
    return (-(T.yTop - T.yJoint) * 1.28 * Math.pow(1 - rel, 0.28) - 5 * rel) / E.R;
  }
  return 0.14 - 0.6 * T.droop * rel + 0.475 * Math.pow(rel, 4) - 0.025 * E.sc - 0.065 * (1 - E.sc);
}

const ROW_H = 0.88;

/**
 * Walks both:
 *   1) Dense inner pine-needle rings (`rel < 0.72`) for lush evergreen volume
 *   2) Outer contour-following word garlands (`rel = 0.78` and `rel = 0.94`)
 *      with wide letter spacing (`1.06`) and unbroken 360° word flow
 */
function eachSlot(tiers, t, spacing, cb, onWordRingStart) {
  const E = { R: 0, sc: 1, dSc: 0 };
  for (const T of tiers) {
    const step = t.fontSize * T.densityStep * spacing;

    if (T.spire) {
      const dr = step * ROW_H * 0.66;
      for (let ri = 0, r = T.rIn; r <= T.R * 0.98; r += dr, ri++) {
        const n = Math.max(1, Math.round((TAU * r) / (step * 0.92)));
        const dTh = TAU / n;
        if (onWordRingStart && ri % 2 === 0) onWordRingStart(T, r / T.R, ri % 4 === 0 ? 0 : t._splitOffset, t._partA);
        for (let j = 0; j < n; j++) {
          const th = Math.PI * 0.75 - j * dTh;
          edgeAt(T, th, E);
          cb(T, r, th, r / E.R, E, ri, r / E.R > 0.65);
        }
      }
      continue;
    }

    // 1. Dense inner pine-needle volume rings (organic needle texture)
    const dr = step * ROW_H * (0.84 + 0.10 * T.v);
    for (let ri = 0, r = T.rIn; r <= T.R * 0.72; r += dr, ri++) {
      const n = Math.max(1, Math.round((TAU * r) / (step * 0.60)));
      const dTh = TAU / n;
      const phase = (ri & 1) * 0.5 + ((ri * 0.37) % 1);
      for (let j = 0; j < n; j++) {
        const jitt = (hash2(j + ri * 17, T.k) - 0.5) * 0.38 * dTh;
        const th = T.theta0 - (j + phase) * dTh + jitt;
        edgeAt(T, th, E);
        if (r > E.R * 0.76) continue;
        cb(T, r, th, r / E.R, E, ri, false);
      }
    }

    // 2. Well-arranged, unbroken contour-following word garlands:
    //    - Arc-length parameterized so letter spacing is uniform across tips & valleys
    //    - Exact multiple of phrase length so words never cut off at the 360° seam
    //    - Vertical separation between rings so lines never collide visually
    const textRels = T.R > 142 ? [0.68, 0.93] : [0.89];
    const phraseLen = t._phraseLen || 17;
    const SAMP = 256;
    const cumArc = new Float64Array(SAMP + 1);

    for (let ti = 0; ti < textRels.length; ti++) {
      const rel = textRels[ti];
      const thStart = Math.PI * 0.78 + (T.k % 3) * 0.32 + ti * 0.48;

      let prevX = 0;
      let prevZ = 0;
      cumArc[0] = 0;
      for (let s = 0; s <= SAMP; s++) {
        const th = thStart - (s / SAMP) * TAU;
        edgeAt(T, th, E);
        const rr = rel * E.R;
        const px = rr * Math.cos(th);
        const pz = rr * Math.sin(th);
        if (s > 0) {
          cumArc[s] = cumArc[s - 1] + Math.hypot(px - prevX, pz - prevZ);
        }
        prevX = px;
        prevZ = pz;
      }

      const totalArc = cumArc[SAMP];
      const targetCharStep = step * 1.05;
      const altFlip = (T.k + ti) % 2 === 1;
      const canFitFull = totalArc / targetCharStep >= phraseLen * 0.88;
      let activeStream = t._fullStream;
      let startOffset = altFlip ? t._splitOffset : 0;

      if (!canFitFull && t._partA && t._partB) {
        activeStream = altFlip ? t._partB : t._partA;
        startOffset = 0;
      }

      const activeLen = activeStream ? activeStream.length : phraseLen;
      const repeats = Math.max(1, Math.round(totalArc / (activeLen * targetCharStep)));
      const n = repeats * activeLen;

      if (onWordRingStart) onWordRingStart(T, rel, startOffset, activeStream);
      let sIdx = 0;
      for (let j = 0; j < n; j++) {
        const targetS = (j / n) * totalArc;
        while (sIdx < SAMP - 1 && cumArc[sIdx + 1] < targetS) sIdx++;
        const segLen = Math.max(1e-6, cumArc[sIdx + 1] - cumArc[sIdx]);
        const frac = clamp((targetS - cumArc[sIdx]) / segLen, 0, 1);
        const th = thStart - ((sIdx + frac) / SAMP) * TAU;
        edgeAt(T, th, E);
        const r = rel * E.R;
        cb(T, r, th, rel, E, 10 + ti, true);
      }
    }
  }
}

export function createTree(config, timeline, characterCount) {
  const t = config.tree;
  const dec = config.decorations;
  const col = config.colors;
  const rng = mulberry32(20241225);
  const stream = buildSymbolStream(config.text);
  const nonSpaceStream = stream.filter((g) => g !== ' ');
  const H = t.height;
  const halfH = H / 2;
  const fontWorld = t.fontSize;
  const decorFactor = clamp(characterCount / t.characterCount, 0.55, 1);

  const target = Math.max(580, characterCount);

  const tiers = buildTiers(t);
  const mainTiers = tiers.filter((T) => !T.spire);
  const nT = mainTiers.length;
  const halves = splitStreamHalves(stream);
  const tWalk = {
    ...t,
    _phraseLen: stream.length,
    _fullStream: stream,
    _splitOffset: halves.splitOffset,
    _partA: halves.partA,
    _partB: halves.partB,
  };

  let spacing = 1;
  for (let it = 0; it < 6; it++) {
    let count = 0;
    eachSlot(tiers, tWalk, spacing, () => { count++; });
    const next = clamp(spacing * Math.sqrt(count / target), 0.78, 2.4);
    if (Math.abs(next - spacing) < 0.008) {
      spacing = next;
      break;
    }
    spacing = next;
  }

  const u0 = t.foliageStart;
  const uEnd = t.foliageEnd ?? 0.964;
  const ribbonJoin = timeline.growthStart + 1.25;
  const ribbonClimb = Math.max(1.8, timeline.growthDuration - 0.75);

  const chars = [];
  const E = { R: 0, sc: 1, dSc: 0 };
  const Eprev = { R: 0, sc: 1, dSc: 0 };
  const Enext = { R: 0, sc: 1, dSc: 0 };
  let cursor = 0;
  let ringStream = stream;

  /* ---------------------------- foliage ---------------------------- */
  eachSlot(
    tiers,
    tWalk,
    spacing,
    (T, r, th, rel, Ed, ri, isWord) => {
      const active = isWord ? ringStream : stream;
      const glyph = active[cursor % active.length];
      cursor++;
      if (glyph === ' ') return;

      const altGlyph = nonSpaceStream[Math.floor(rng() * nonSpaceStream.length)] || glyph;
      const cosT = Math.cos(th);
      const sinT = Math.sin(th);
      const slope = surfaceSlope(T, Ed, rel);
      const y = surfaceY(T, Ed, rel);

      const layerLift = isWord ? 0.6 : ((ri & 1) ? 1 : -1) * 1.9 * (0.35 + 0.65 * rel);
      const jitter = isWord ? 0.35 : 1.0;
      const fx = r * cosT + (rng() - 0.5) * jitter;
      const fy = y + layerLift + (rng() - 0.5) * jitter;
      const fz = r * sinT + (rng() - 0.5) * jitter;

      // Smooth circular-biased tangent & crisp upright orientation on word garlands
      let tx;
      let ty;
      let tz;
      if (isWord && !T.spire) {
        const d = 0.03;
        edgeAt(T, th + d, Eprev);
        edgeAt(T, th - d, Enext);
        const r1 = rel * Eprev.R;
        const r2 = rel * Enext.R;
        const cx = r2 * Math.cos(th - d) - r1 * Math.cos(th + d);
        const cz = r2 * Math.sin(th - d) - r1 * Math.sin(th + d);
        const cLen = Math.hypot(cx, cz) || 1;
        // Blend 65% smooth ring tangent + 35% scalloped contour so letters stay orderly in valleys
        tx = sinT * 0.65 + (cx / cLen) * 0.35;
        ty = 0;
        tz = -cosT * 0.65 + (cz / cLen) * 0.35;
      } else {
        tx = sinT;
        ty = 0;
        tz = -cosT;
      }
      const tLen = Math.hypot(tx, ty, tz) || 1;
      tx /= tLen; ty /= tLen; tz /= tLen;

      // Keep outer word garlands upright and orderly; inner needles tilt gently with the bough
      const lean = isWord ? -0.05 : (-0.18 - slope * 0.16);
      let ux = lean * cosT;
      let uy = 1;
      let uz = lean * sinT;
      const uLen = Math.hypot(ux, uy, uz);
      ux /= uLen; uy /= uLen; uz /= uLen;

      // 3D bough-ridge normal
      const ridgeTilt = Ed.dSc * 0.24 * rel;
      let nx = (0.38 - slope) * cosT - ridgeTilt * sinT;
      let ny = 1;
      let nz = (0.38 - slope) * sinT + ridgeTilt * cosT;
      const nLen = Math.hypot(nx, ny, nz);
      nx /= nLen; ny /= nLen; nz /= nLen;

      const uHeight = clamp((fy + halfH) / H, 0, 1);
      const uNorm = clamp((uHeight - u0) / Math.max(0.1, uEnd - u0), 0, 1);
      const unfurl = T.spire ? 1 - rel : rel;

      chars.push({
        glyph,
        altGlyph,
        tint: 0,
        tx, ty, tz,
        ux, uy, uz,
        nx, ny, nz,
        u: uHeight,
        bt: isWord ? Math.max(0.75, rel) : Math.min(0.45, rel),
        angle: th,
        phase: rng(),
        sparkFreq: 0.55 + rng() * 0.75,
        sparkles: rng() < (isWord ? 0.32 : 0.12) ? 1 : 0,
        tone: isWord ? (1.16 + 0.10 * rng()) : (0.48 + 0.14 * rng()),
        taper: T.taper * (isWord ? 1.12 : 0.78),
        fx, fy, fz,
        tAppear:
          ribbonJoin +
          ribbonClimb * uNorm +
          unfurl * timeline.branchGrowDuration * 0.4 +
          rng() * 0.03,
        flight: timeline.flightDuration * (0.85 + rng() * 0.25),
        lightIdx: -1,
        lightW: 0,
      });
    },
    (_T, _rel, startOffset = 0, activeStream = stream) => {
      // Uniformly alternate starting between "merry christmas" and "by {name} {surname}"
      ringStream = activeStream || stream;
      cursor = startOffset;
    },
  );

  /* ------------------ 3D wooden trunk & bough branches ------------------ */
  const woodList = [];
  const pushWoodTri = (ax, ay, az, anx, any, anz, arx, ary, arz, atA, toneA,
    bx, by, bz, bnx, bny, bnz, brx, bry, brz, btA, toneB,
    cx, cy, cz, cnx, cny, cnz, crx, cry, crz, ctA, toneC) => {
    woodList.push(
      ax, ay, az, anx, any, anz, arx, ary, arz, atA, toneA,
      bx, by, bz, bnx, bny, bnz, brx, bry, brz, btA, toneB,
      cx, cy, cz, cnx, cny, cnz, crx, cry, crz, ctA, toneC,
    );
  };

  // 1. Tapered 10-sided 3D wooden trunk from floor up to spire crown
  const trunkSegs = 22;
  const trunkSides = 10;
  const trunkTopY = (uEnd - 0.02) * H - halfH;
  const trunkRingsData = [];
  for (let s = 0; s <= trunkSegs; s++) {
    const f = s / trunkSegs;
    const y = -halfH + (trunkTopY + halfH) * f;
    const u = (y + halfH) / H;
    // Slight root flare at the floor, tapering cleanly up to a slender tip
    const flare = f < 0.14 ? 1 + 0.42 * Math.pow(1 - f / 0.14, 2) : 1;
    const rad = t.trunkRadius * flare * Math.max(0.14, 1.05 - 0.9 * Math.pow(f, 0.92));
    const uNorm = clamp((u - u0) / Math.max(0.1, uEnd - u0), 0, 1);
    const tApp = ribbonJoin + ribbonClimb * uNorm * 0.85;
    trunkRingsData.push({ y, rad, tApp });
  }

  for (let s = 0; s < trunkSegs; s++) {
    const r0 = trunkRingsData[s];
    const r1 = trunkRingsData[s + 1];
    for (let k = 0; k < trunkSides; k++) {
      const a0 = (k / trunkSides) * TAU;
      const a1 = ((k + 1) / trunkSides) * TAU;
      const c0 = Math.cos(a0); const s0 = Math.sin(a0);
      const c1 = Math.cos(a1); const s1 = Math.sin(a1);
      const bark0 = 0.72 + 0.28 * hash2(k, s);
      const bark1 = 0.72 + 0.28 * hash2((k + 1) % trunkSides, s);

      const x00 = r0.rad * c0; const z00 = r0.rad * s0;
      const x01 = r0.rad * c1; const z01 = r0.rad * s1;
      const x10 = r1.rad * c0; const z10 = r1.rad * s0;
      const x11 = r1.rad * c1; const z11 = r1.rad * s1;

      pushWoodTri(
        x00, r0.y, z00, c0, 0.12, s0, 0, r0.y, 0, r0.tApp, bark0,
        x01, r0.y, z01, c1, 0.12, s1, 0, r0.y, 0, r0.tApp, bark1,
        x11, r1.y, z11, c1, 0.12, s1, 0, r0.y, 0, r1.tApp, bark1,
      );
      pushWoodTri(
        x00, r0.y, z00, c0, 0.12, s0, 0, r0.y, 0, r0.tApp, bark0,
        x11, r1.y, z11, c1, 0.12, s1, 0, r0.y, 0, r1.tApp, bark1,
        x10, r1.y, z10, c0, 0.12, s0, 0, r0.y, 0, r1.tApp, bark0,
      );
    }
  }

  // 2. Restrained, thin dark-brown inner branch limbs (sparse & understated)
  const branchSides = 5;
  const branchSegs = 3;
  for (let ti = 0; ti < mainTiers.length; ti += 2) {
    const T = mainTiers[ti];
    const uNorm = clamp((T.u - u0) / Math.max(0.1, uEnd - u0), 0, 1);
    const tBase = ribbonJoin + ribbonClimb * uNorm * 0.92;
    const baseRad = clamp(T.R * 0.017, 1.1, 2.7);
    const nLimbs = Math.min(5, Math.max(3, Math.round(T.nb * 0.42)));

    for (let bi = 0; bi < nLimbs; bi++) {
      const th = T.theta0 + (bi * TAU) / nLimbs + ti * 0.35;
      edgeAt(T, th, E);
      const cosT = Math.cos(th);
      const sinT = Math.sin(th);
      const sx = -sinT;
      const sz = cosT;

      const pts = [];
      for (let sg = 0; sg <= branchSegs; sg++) {
        const f = sg / branchSegs;
        const rel = f * 0.45;
        const r = rel * E.R;
        const y = surfaceY(T, E, rel) - (2.2 + 1.5 * f);
        const rad = baseRad * (1 - 0.84 * f);
        pts.push({
          x: r * cosT, y, z: r * sinT,
          rad,
          tApp: tBase + f * 0.25,
          tone: 0.55 + 0.2 * (1 - f),
        });
      }

      const rx = 0; const ry = T.yJoint; const rz = 0;
      for (let sg = 0; sg < branchSegs; sg++) {
        const p0 = pts[sg];
        const p1 = pts[sg + 1];
        for (let k = 0; k < branchSides; k++) {
          const a0 = (k / branchSides) * TAU;
          const a1 = ((k + 1) / branchSides) * TAU;
          const ca0 = Math.cos(a0); const sa0 = Math.sin(a0);
          const ca1 = Math.cos(a1); const sa1 = Math.sin(a1);

          const ox0 = sx * ca0; const oy0 = sa0; const oz0 = sz * ca0;
          const ox1 = sx * ca1; const oy1 = sa1; const oz1 = sz * ca1;

          pushWoodTri(
            p0.x + ox0 * p0.rad, p0.y + oy0 * p0.rad, p0.z + oz0 * p0.rad, ox0, oy0, oz0, rx, ry, rz, p0.tApp, p0.tone,
            p0.x + ox1 * p0.rad, p0.y + oy1 * p0.rad, p0.z + oz1 * p0.rad, ox1, oy1, oz1, rx, ry, rz, p0.tApp, p0.tone,
            p1.x + ox1 * p1.rad, p1.y + oy1 * p1.rad, p1.z + oz1 * p1.rad, ox1, oy1, oz1, rx, ry, rz, p1.tApp, p1.tone,
          );
          pushWoodTri(
            p0.x + ox0 * p0.rad, p0.y + oy0 * p0.rad, p0.z + oz0 * p0.rad, ox0, oy0, oz0, rx, ry, rz, p0.tApp, p0.tone,
            p1.x + ox1 * p1.rad, p1.y + oy1 * p1.rad, p1.z + oz1 * p1.rad, ox1, oy1, oz1, rx, ry, rz, p1.tApp, p1.tone,
            p1.x + ox0 * p1.rad, p1.y + oy0 * p1.rad, p1.z + oz0 * p1.rad, ox0, oy0, oz0, rx, ry, rz, p1.tApp, p1.tone,
          );
        }
      }
    }
  }
  const woodVerts = new Float32Array(woodList);
  const woodVertCount = woodVerts.length / 11;

  /* -------------- light, airy flowing letter ribbon --------------------- */
  const nRibbon = Math.round((dec?.ribbonGlyphs ?? 88) * (0.75 + 0.25 * decorFactor));
  const ribbonChars = [];
  for (let i = 0; i < nRibbon; i++) {
    const g = stream[i % stream.length];
    if (g === ' ') continue; // preserves airy word spacing along the flowing ribbon
    const altG = nonSpaceStream[(i * 7 + 3) % nonSpaceStream.length];
    ribbonChars.push({
      glyph: g,
      altGlyph: altG,
      index: i,
      count: nRibbon,
      phase: rng(),
      tone: 0.90 + 0.22 * rng(),
    });
  }

  /* -------------------- helical fairy light pinpoints ------------------- */
  const bulbs = [];
  const nLights = Math.round((dec?.lights ?? 175) * decorFactor);
  const nGarland = Math.round(nLights * 0.76);
  const turns = nT * 0.88;

  const pickLightColor = () => {
    const roll = rng();
    return roll < 0.45 ? 0 : roll < 0.72 ? 1 : roll < 0.87 ? 2 : roll < 0.94 ? 3 : 4;
  };

  for (let l = 0; l < nLights; l++) {
    let T;
    let th;
    let rel;
    if (l < nGarland) {
      const s = (l + rng() * 0.55) / nGarland;
      T = mainTiers[clamp(Math.round(s * (nT - 1)), 0, nT - 1)];
      th = s * turns * TAU + (l % 3) * (TAU / 3);
      rel = 0.72 + 0.26 * rng();
    } else {
      T = mainTiers[Math.floor(rng() * nT)];
      th = rng() * TAU;
      rel = 0.50 + 0.46 * rng();
    }
    edgeAt(T, th, E);
    const r = rel * E.R;
    const y = surfaceY(T, E, rel);
    const hf = clamp((y + halfH) / H, 0, 1);

    bulbs.push({
      fx: r * Math.cos(th) * 1.02,
      fy: y - 1.2,
      fz: r * Math.sin(th) * 1.02,
      color: pickLightColor(),
      phase: rng(),
      phase2: rng(),
      freq: 0.7 + rng() * 1.35,
      freq2: 1.15 + rng() * 1.65,
      size: 1.75 + rng() * 0.85,
      hf,
      tOn: timeline.lightsStart + clamp(hf * 0.88 + rng() * 0.14, 0, 1) * timeline.lightsDuration,
      level: 0,
    });
  }

  const LIGHT_RADIUS = 24;
  for (let ci = 0; ci < chars.length; ci++) {
    const c = chars[ci];
    if (c.tint === 1) continue;
    let best = -1;
    let bestD = LIGHT_RADIUS;
    for (let i = 0; i < bulbs.length; i++) {
      const bu = bulbs[i];
      const dy = c.fy - bu.fy;
      if (dy > bestD || dy < -bestD) continue;
      const d = Math.hypot(c.fx - bu.fx, dy, c.fz - bu.fz);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      c.lightIdx = best;
      c.lightW = Math.pow(1 - bestD / LIGHT_RADIUS, 1.45);
    }
  }

  /* ------------------ glossy 3D baubles & star ornaments ---------------- */
  const ornaments = [];
  const ornRgb = col.ornaments.map((hex) => hexToRgb(hex).map((v) => v / 255));
  const nBaubles = Math.round((dec?.baubles ?? 64) * decorFactor);
  const nStars = Math.round((dec?.stars ?? 22) * decorFactor);
  const nOrn = nBaubles + nStars;

  for (let i = 0; i < nOrn; i++) {
    const frac = (i + rng() * 0.85) / nOrn;
    const tierIdx = Math.min(nT - 1, Math.floor(Math.pow(frac, 0.82) * nT));
    const T = mainTiers[tierIdx];
    const shape = rng() < nStars / nOrn ? 1 : 0;
    const th = rng() < 0.72
      ? T.theta0 + (TAU * Math.floor(rng() * T.nb)) / T.nb + (rng() - 0.5) * 0.14
      : rng() * TAU;
    const rel = shape === 0 ? 0.82 + 0.16 * rng() : 0.62 + 0.34 * rng();
    edgeAt(T, th, E);
    const r = rel * E.R;
    const y = surfaceY(T, E, rel);
    const hf = clamp((y + halfH) / H, 0, 1);
    const sizeScale = 0.84 + 0.18 * T.taper;
    const cIdx = Math.floor(rng() * ornRgb.length);

    ornaments.push({
      kind: 2,
      shape,
      rgb: ornRgb[cIdx],
      fx: r * Math.cos(th) * 1.03,
      fy: y + (shape === 1 ? 2.5 : -2.0),
      fz: r * Math.sin(th) * 1.03,
      x: 0, y: 0, z: 0,
      size: (shape === 1 ? 5.3 + 2.2 * rng() : 4.5 + 2.1 * rng()) * sizeScale,
      phase: rng(),
      tOn: timeline.ornamentStart + clamp(hf * 0.85 + rng() * 0.15, 0, 1) * timeline.ornamentDuration,
      visible: false,
      scale: 0,
      flash: 0,
      tw: 1,
      rot: 0,
      swing: 0,
      swingV: 0,
      hover: 0,
      hoverTarget: 0,
      hx: 0, hy: 0, hitPx: 0, depth: 0, face: 0, z1: 0,
    });
  }

  /* ----------------------- interactive 3D gift boxes -------------------- */
  const gifts = [];
  const nGifts = Math.max(6, Math.round((dec?.gifts ?? 10) * decorFactor));
  const groundRadius = t.baseRadius * 1.06;
  const floorY = -halfH;

  const addGift = (props) => {
    const pair = props.pair;
    const gift = {
      kind: 3,
      x: 0, y: floorY, z: 0, floorY,
      w: 30, h: 24, d: 30,
      lidH: 0.22,
      rot: 0, baseRot: 0,
      shape: 0,
      rgb: hexToRgb(pair[0]).map((v) => v / 255),
      rgbRibbon: hexToRgb(pair[1]).map((v) => v / 255),
      parent: null, offX: 0, offZ: 0,
      tOn: 0,
      visible: false, scale: 1, alpha: 0,
      drop: 0, hopY: 0, hopV: 0, hover: 0, hoverTarget: 0, flash: 0,
      wob: 0, wobV: 0,
      lift: 0, dragging: false, tx: 0, tz: 0,
      hx: 0, hy: 0, hitPx: 0, depth: 0,
      ...props,
    };
    delete gift.pair;
    gift.baseRot = gift.rot;
    gifts.push(gift);
    return gift;
  };

  for (let g = 0; g < nGifts; g++) {
    let spot = null;
    const size = g < 3 ? 1.18 : g < 6 ? 1.0 : 0.82;
    for (let attempt = 0; attempt < 40 && !spot; attempt++) {
      const ang = ((g + rng() * 0.85) / nGifts) * TAU + attempt * 0.41;
      const rad = clamp(t.baseRadius * (0.30 + 0.56 * rng()), 56, groundRadius * 0.90);
      const shape = rng() < 0.58 ? 0 : rng() < 0.5 ? 1 : 2;
      let w = (22 + rng() * 16) * size;
      let h = (17 + rng() * 18) * size;
      if (shape === 1) { w *= 0.78; h *= 1.32; }
      if (shape === 2) { w *= 1.24; h *= 0.62; }
      const d = w * (0.78 + 0.4 * rng());
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      let free = true;
      for (const o of gifts) {
        if (o.parent) continue;
        if (Math.hypot(o.x - x, o.z - z) < (Math.max(o.w, o.d) + Math.max(w, d)) * 0.62) {
          free = false;
          break;
        }
      }
      if (free) spot = { x, z, w, h, d, shape };
    }
    if (!spot) continue;
    const pair = col.gifts[(g * 3 + Math.floor(rng() * 3)) % col.gifts.length];
    const main = addGift({
      pair,
      x: spot.x, z: spot.z, w: spot.w, h: spot.h, d: spot.d,
      shape: spot.shape,
      lidH: 0.2 + 0.07 * rng(),
      rot: rng() * TAU,
      tx: spot.x, tz: spot.z,
      tOn: timeline.giftStart + (g / nGifts) * timeline.giftDuration * 0.85 + rng() * 0.12,
    });

    if (g % 3 === 0) {
      const pair2 = col.gifts[(g * 5 + 2 + Math.floor(rng() * 3)) % col.gifts.length];
      const sw = main.w * (0.56 + 0.14 * rng());
      const offX = (rng() - 0.5) * 4;
      const offZ = (rng() - 0.5) * 4;
      addGift({
        pair: pair2,
        parent: main,
        offX, offZ,
        x: main.x + offX, z: main.z + offZ,
        w: sw, h: 12 + rng() * 8, d: sw * (0.85 + 0.18 * rng()),
        lidH: 0.24,
        rot: main.rot + (rng() - 0.5) * 0.85,
        tOn: main.tOn + 0.12,
      });
    }
  }

  /* --------------- slowly kindling fiery golden-amber embers ------------ */
  const embers = [];
  const emberRgb = (col.embers ?? ['#FF6B2B', '#FF9F38', '#FFD166', '#FFE9A3']).map(
    (h) => hexToRgb(h).map((v) => v / 255),
  );
  const nEmbers = Math.round((dec?.embers ?? 110) * decorFactor);
  const emberStart = timeline.emberStart ?? 3.4;
  const emberSpan = timeline.emberIgniteSpan ?? 4.2;

  for (let i = 0; i < nEmbers; i++) {
    const u = rng() * 0.92;
    const maxR = t.baseRadius * (1.05 - u * 0.72) + 28;
    const rad = maxR * (0.35 + 0.75 * Math.sqrt(rng()));
    const th = rng() * TAU;
    const cIdx = Math.floor(rng() * emberRgb.length);
    embers.push({
      rad,
      yBase: u * H - halfH,
      theta: th,
      speedY: 9 + rng() * 16,
      swirlSpeed: (rng() < 0.5 ? 1 : -1) * (0.16 + rng() * 0.32),
      size: 1.8 + rng() * 2.4,
      phase: rng() * TAU,
      tIgnite: emberStart + Math.pow(i / nEmbers, 0.85) * emberSpan + rng() * 0.35,
      rgb: emberRgb[cIdx],
    });
  }

  return {
    chars,
    woodVerts,
    woodVertCount,
    ribbonChars,
    bulbs,
    ornaments,
    gifts,
    embers,
    fontWorld,
    groundRadius,
    floorY,
    requestedCount: characterCount,
    stream,
  };
}

/* ---------------------------- mouse API ------------------------------ */

const rootGift = (g) => { while (g.parent) g = g.parent; return g; };

export function pickItem(tree, x, y) {
  let best = null;
  let bestDepth = -Infinity;
  const test = (it) => {
    if (!it.visible || it.hitPx <= 0) return;
    if (Math.hypot(it.hx - x, it.hy - y) > it.hitPx) return;
    if (it.depth > bestDepth) { bestDepth = it.depth; best = it; }
  };
  for (const o of tree.ornaments) test(o);
  for (const g of tree.gifts) test(g);
  return best;
}

export function hopGift(g, strength = 330) {
  g.hopV = strength;
  g.hopY = Math.max(g.hopY, 0.01);
  g.wobV += (Math.random() < 0.5 ? -1 : 1) * 4;
  g.flash = 1;
}

export function grabGift(g) {
  const r = rootGift(g);
  r.dragging = true;
  r.tx = r.x;
  r.tz = r.z;
  return r;
}

export function dragGiftTo(tree, g, worldX, worldZ) {
  const r = rootGift(g);
  const dist = Math.hypot(worldX, worldZ) || 1e-6;
  const k = clamp(dist, 40, tree.groundRadius) / dist;
  r.tx = worldX * k;
  r.tz = worldZ * k;
}

export function releaseGift(g) {
  const r = rootGift(g);
  r.dragging = false;
  r.wobV += (Math.random() < 0.5 ? -1 : 1) * 3;
}

export function swingOrnament(o, impulse = 6) {
  o.swingV += impulse;
  o.flash = 1;
}

/* ------------------ lightweight ornament & gift update --------------- */

export function updateDecorations(tree, time, motion, dt = 1 / 60) {
  dt = clamp(dt, 1 / 240, 1 / 20);
  const radialAll = 1 + motion * 0.008 * Math.sin(time * 0.85);

  const ornaments = tree.ornaments;
  const decay = Math.exp(-dt * 2.4);
  const hoverK = Math.min(1, dt * 12);

  for (let i = 0; i < ornaments.length; i++) {
    const o = ornaments[i];
    const age = time - o.tOn;
    if (age <= 0) {
      o.visible = false;
      continue;
    }
    const phase = o.phase * TAU;
    o.visible = true;
    o.scale = easeOutBack(clamp(age / 0.4, 0, 1));
    o.flash = Math.max(Math.exp(-age / 0.6), o.flash * decay);
    o.hover += (o.hoverTarget - o.hover) * hoverK;
    o.swingV += (-o.swing * 38 - o.swingV * 2.6) * dt;
    o.swing = clamp(o.swing + o.swingV * dt, -1.2, 1.2);
    o.x = o.fx * radialAll;
    o.y = o.fy + motion * 0.85 * Math.sin(time * 1.15 + phase);
    o.z = o.fz * radialAll;
    o.tw = 0.4 + 0.6 * Math.sin(time * (1.8 + o.phase * 1.2) + phase * 3);
    o.rot = motion * 0.28 * Math.sin(time * 0.75 + phase) + o.swing * 0.45;
  }

  const gifts = tree.gifts;
  for (let i = 0; i < gifts.length; i++) {
    const g = gifts[i];
    const age = time - g.tOn;
    if (age <= 0) {
      g.visible = false;
      continue;
    }
    const p = clamp(age / 0.55, 0, 1);
    g.visible = true;
    g.alpha = smoothstep(0, 0.1, age);
    g.drop = 125 * (1 - easeOutBounce(p));
    g.flash = Math.max(age > 0.2 ? Math.exp(-(age - 0.2) / 0.45) : 0, g.flash * Math.exp(-dt * 4));
    g.hover += (g.hoverTarget - g.hover) * hoverK;

    if (g.hopV !== 0 || g.hopY > 0) {
      g.hopV -= 900 * dt;
      g.hopY += g.hopV * dt;
      if (g.hopY <= 0) {
        g.hopY = 0;
        g.hopV = g.hopV < -140 ? -g.hopV * 0.32 : 0;
        if (g.hopV !== 0) g.wobV += (Math.random() - 0.5) * 3;
      }
    }

    g.wobV += (-g.wob * 90 - g.wobV * 6) * dt;
    g.wob = clamp(g.wob + g.wobV * dt, -0.5, 0.5);
    g.rot = g.baseRot + g.wob;

    if (g.parent) {
      g.x = g.parent.x + g.offX;
      g.z = g.parent.z + g.offZ;
    } else if (g.dragging) {
      const k = Math.min(1, dt * 18);
      g.x += (g.tx - g.x) * k;
      g.z += (g.tz - g.z) * k;
    }
    g.lift += ((g.dragging ? 1 : 0) - g.lift) * Math.min(1, dt * 14);

    const base = g.parent ? g.parent.y + g.parent.h * g.parent.scale : g.floorY;
    g.y = base + g.drop + g.hopY + g.hover * 3 + g.lift * 14;
  }
}
